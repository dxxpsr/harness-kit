// @ts-check
// Message catalog tests: the English catalog (scripts/lib/messages.mjs) and the Korean one (locales/ko.json) have the
// same keys and the same placeholders, every key the code names exists and every key is used, recipe texts equal
// recipe.json, the lookup fills placeholders in one pass, and a missing or broken Korean catalog falls back to English.
// Why: a Korean key that is missing or drops a placeholder would print English or lose a path in the middle of a
// Korean preview; a broken catalog file must never stop a plan or an apply.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { copyFileSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { join } from 'node:path';
import {
  EN, KO_CATALOG_URL, LANGS, hasMessage, kindText, placeholdersOf, readCatalog, reasonOf, recipeText, t,
} from '../scripts/lib/messages.mjs';
import { loadRecipes } from '../scripts/lib/recipes.mjs';
import { EXECUTION_STAGES, PLANNING_STAGES } from '../scripts/lib/constants.mjs';
import { loadRecipesWithFakes, makeTempProject, removeTempProject } from './helpers.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const recipes = loadRecipes(join(ROOT, 'recipes'));
/** @type {Record<string, unknown>} the Korean catalog exactly as the file holds it */
const KO_RAW = JSON.parse(readFileSync(join(ROOT, 'locales', 'ko.json'), 'utf8'));
// Hangul syllables and jamo, as in docs.test.mjs.
const HANGUL = /[ᄀ-ᇿ㄰-㆏가-힯]/;

test('the Korean catalog is a JSON object of non-empty strings with exactly the English keys', () => {
  assert.equal(typeof KO_RAW === 'object' && KO_RAW !== null && !Array.isArray(KO_RAW), true);
  for (const [key, value] of Object.entries(KO_RAW)) assert.ok(typeof value === 'string' && value.trim() !== '', key);
  const en = Object.keys(EN).sort();
  const ko = Object.keys(KO_RAW).sort();
  assert.deepEqual(en.filter((k) => !Object.hasOwn(KO_RAW, k)), [], 'English keys missing in ko.json');
  assert.deepEqual(ko.filter((k) => !hasMessage(k)), [], 'ko.json keys the English catalog does not have');
  // The file the module reads is the file checked here, read the same way.
  assert.deepEqual(readCatalog(KO_CATALOG_URL), KO_RAW);
});

test('every key has the same placeholders in English and Korean, and English values are non-empty single lines', () => {
  for (const [key, english] of Object.entries(EN)) {
    assert.ok(english.trim() !== '' && !english.includes('\n'), key);
    assert.deepEqual(placeholdersOf(String(KO_RAW[key])), placeholdersOf(english), key);
  }
  // Korean lines stay one line each too: the preview and the result text are line-based.
  for (const [key, korean] of Object.entries(KO_RAW)) assert.ok(!String(korean).includes('\n'), key);
});

test('the Korean catalog is in Korean, with the anchors and commands the skills act on unchanged', () => {
  // Most values must actually be translated (a few are only placeholders and tokens, such as "{title} ({scope})").
  const untranslated = Object.entries(KO_RAW).filter(([, v]) => !HANGUL.test(String(v))).map(([k]) => k);
  assert.ok(untranslated.length <= 3, `values without Korean text: ${untranslated.join(', ')}`);
  // The conflict reasons name the two read-only commands, the JSON keys and the hash exactly as in English.
  for (const key of ['reason.ownContentEdited', 'reason.ownContentOverride']) {
    const text = t('ko', key, { harness: 'feature', path: '.claude/agents/feature-planner.md', hash: 'abc123' });
    for (const anchor of [
      'kit.mjs show feature --file .claude/agents/feature-planner.md ',
      'kit.mjs render <your drafts> --edit --file .claude/agents/feature-planner.md ',
      'overrides', 'baseHash abc123', 'plan',
    ]) assert.ok(text.includes(anchor), `${key}: ${anchor}`);
  }
  // The protection levels are the values of --protection: each Korean line starts with its level as in English.
  for (const level of ['full', 'deny-only', 'off']) assert.ok(t('ko', `protection.level.${level}`).startsWith(`${level}: `), level);
  assert.ok(t('ko', 'protection.settingsParse').includes('SETTINGS_PARSE'));
  assert.ok(t('ko', 'result.backup', { dir: 'x' }).includes('backup.json'));
});

test('t fills every placeholder in one pass, and a value holding braces is never expanded again', () => {
  assert.equal(t('en', 'result.backup', { dir: '.claude/harness-kit/backups/x' }), 'Backup: .claude/harness-kit/backups/x/ (backup.json lists what changed)');
  // `{dir}` inside a value stays as written; only the template's own placeholders are filled.
  assert.equal(t('en', 'preview.header.partEdit', { names: '{names} {dir}' }), 'edit {names} {dir}');
  assert.equal(t('en', 'reason.recordNotStored', { name: '{path}', path: 'p.json' }).match(/p\.json/g)?.length, 1);
  // Numbers are printed as they are; a placeholder without a value stays visible rather than turning into "undefined".
  assert.equal(t('en', 'changes.interview', { before: 0, after: 3 }), 'interview: 0 questions ⇒ 3');
  assert.equal(t('en', 'changes.interview', { before: 1 }), 'interview: 1 questions ⇒ {after}');
  // `$&` and other replacement patterns in a value are inserted literally.
  assert.equal(t('en', 'changes.role', { id: '$&$1' }), 'role $&$1');
});

test('t throws for a key the English catalog does not have, in every language; any other language prints English', () => {
  for (const lang of [...LANGS, 'fr']) assert.throws(() => t(lang, 'no.such.key'), /Unknown message key: no\.such\.key/);
  assert.equal(t('fr', 'result.installed'), 'Installed.');
  assert.equal(t('ko', 'result.installed'), KO_RAW['result.installed']);
});

test('a key missing only in Korean, and a missing or broken Korean catalog, fall back to English without throwing', async () => {
  // The real module, copied next to a catalog of the test's choosing: it finds locales/ko.json from its own location.
  const messagesSource = join(ROOT, 'scripts', 'lib', 'messages.mjs');
  /**
   * Imports a copy of messages.mjs whose locales/ko.json holds `catalog` (no file when null) and runs `check` with it
   * while the copy's folder exists.
   * @param {string | null} catalog
   * @param {(m: typeof import('../scripts/lib/messages.mjs')) => void} check
   */
  const withCatalog = async (catalog, check) => {
    const dir = makeTempProject({});
    try {
      mkdirSync(join(dir, 'scripts', 'lib'), { recursive: true });
      copyFileSync(messagesSource, join(dir, 'scripts', 'lib', 'messages.mjs'));
      if (catalog !== null) {
        mkdirSync(join(dir, 'locales'));
        writeFileSync(join(dir, 'locales', 'ko.json'), catalog);
      }
      check(await import(pathToFileURL(join(dir, 'scripts', 'lib', 'messages.mjs')).href));
    } finally {
      removeTempProject(dir);
    }
  };
  await withCatalog(JSON.stringify({ 'result.installed': 'KO installed', 'result.updated': 7 }), (m) => {
    assert.equal(m.t('ko', 'result.installed'), 'KO installed');
    // A missing key and a value that is not a string print the English text.
    assert.equal(m.t('ko', 'result.rolledBack'), 'Everything was rolled back.');
    assert.equal(m.t('ko', 'result.updated'), 'Updated.');
  });
  for (const broken of [null, '{ not json', '["an", "array"]', '"a string"']) {
    await withCatalog(broken, (m) => {
      assert.equal(m.t('ko', 'result.backup', { dir: 'd' }), 'Backup: d/ (backup.json lists what changed)', String(broken));
    });
  }
  // Read once: after the first Korean lookup the module keeps the catalog it read (here, the partial one).
  await withCatalog(JSON.stringify({ 'result.installed': 'first' }), (m) => {
    assert.equal(m.t('ko', 'result.installed'), 'first');
    writeFileSync(fileURLToPath(m.KO_CATALOG_URL), JSON.stringify({ 'result.installed': 'second' }));
    assert.equal(m.t('ko', 'result.installed'), 'first');
  });
  const empty = makeTempProject({});
  assert.deepEqual(readCatalog(join(empty, 'missing.json')), {});
  removeTempProject(empty);
});

test('recipe titles and summaries in the English catalog equal recipe.json, and every recipe has them', () => {
  const recipeKeys = Object.keys(EN).filter((k) => k.startsWith('recipe.'));
  const expected = [...recipes.values()].flatMap((r) => [`recipe.${r.id}.title`, `recipe.${r.id}.summary`]).sort();
  assert.deepEqual(recipeKeys.sort(), expected);
  for (const r of recipes.values()) {
    assert.equal(EN[`recipe.${r.id}.title`], r.title, r.id);
    assert.equal(EN[`recipe.${r.id}.summary`], r.summary, r.id);
    assert.equal(recipeText('en', r, 'title'), r.title);
    assert.equal(recipeText('ko', r, 'summary'), KO_RAW[`recipe.${r.id}.summary`]);
  }
  // A recipe the catalogs do not know (a test stand-in here) keeps its own text in every language.
  const fake = loadRecipesWithFakes().get('fake-format');
  assert.ok(fake);
  assert.equal(recipeText('ko', fake, 'title'), fake.title);
});

test('kindText and reasonOf: known kinds are translated, others shown as they are; a reason keeps its English text', () => {
  assert.equal(kindText('en', 'planning'), 'planning');
  assert.equal(kindText('ko', 'planning'), KO_RAW['kind.planning']);
  assert.equal(kindText('ko', 'something-else'), 'something-else');
  assert.deepEqual(reasonOf('reason.exists'), { reason: 'This file already exists. Change the harness name or role id.', reasonKey: 'reason.exists' });
  assert.deepEqual(reasonOf('reason.removedRecord', { name: 'blog' }), {
    reason: "The harness 'blog' is removed, so its install record moves to the backup.", reasonKey: 'reason.removedRecord', reasonParams: { name: 'blog' },
  });
});

// Families of keys the code builds from a value (`kind.${kind}`, `protection.level.${level}`, ...).
const DYNAMIC_FAMILIES = ['kind.', 'changes.field.', 'protection.level.', 'recipe.', 'stage.'];

/** @returns {string} the source of every script module except the catalog itself */
function scriptSources() {
  const files = ['kit.mjs', ...readdirSync(join(ROOT, 'scripts', 'lib')).filter((f) => f.endsWith('.mjs') && f !== 'messages.mjs').map((f) => `lib/${f}`)];
  return files.map((f) => readFileSync(join(ROOT, 'scripts', f), 'utf8')).join('\n');
}

test('every key the code names exists, and every key is used by the code', () => {
  const source = scriptSources();
  // A key in the code is a quoted literal (passed to t(...) or reasonOf(...), or chosen in a conditional such as
  // `cond ? 'a.b' : 'c.d'`) that starts with the first segment of a catalog key; file names such as 'recipe.json' are
  // not keys. Why the prefixes come from the catalog: a new family of keys is checked without changing this test.
  const prefixes = [...new Set(Object.keys(EN).map((k) => k.split('.')[0]))];
  const literal = new RegExp(`['"]((?:${prefixes.join('|')})\\.[A-Za-z0-9._-]+)['"]`, 'g');
  const named = new Set([...source.matchAll(literal)].map((m) => m[1]).filter((k) => !/\.(?:json|mjs|md)$/.test(k)));
  assert.ok(named.size > 50, `only ${named.size} keys found in the code`);
  assert.deepEqual([...named].filter((k) => !hasMessage(k)), [], 'keys the code names that the catalog does not have');
  const unused = Object.keys(EN).filter((k) => !DYNAMIC_FAMILIES.some((p) => k.startsWith(p)) && !named.has(k));
  assert.deepEqual(unused, [], 'catalog keys no code uses');
  // The families the code builds: each member is one the code can produce.
  for (const field of ['title', 'description', 'responsibility', 'tools', 'body', 'playbook', 'model', 'area', 'argumentHint', 'stage', 'input', 'output']) {
    assert.ok(hasMessage(`changes.field.${field}`), field);
  }
  assert.equal(Object.keys(EN).filter((k) => k.startsWith('changes.field.')).length, 12);
  assert.deepEqual(Object.keys(EN).filter((k) => k.startsWith('protection.level.')).sort(), ['protection.level.deny-only', 'protection.level.full', 'protection.level.off']);
  // The preview names every flow stage of both kinds, and only those.
  assert.deepEqual(Object.keys(EN).filter((k) => k.startsWith('stage.')).sort(), [...new Set([...EXECUTION_STAGES, ...PLANNING_STAGES])].map((st) => `stage.${st}`).sort());
});
