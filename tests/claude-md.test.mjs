// @ts-check
// The project's CLAUDE.md (0.4.0): the optional `claudeMd` field creates it once, for a project that has no instructions
// for Claude. These tests cover the checks of the field, the rendered file, the projects that never get one, the preview,
// and that the file is the user's from then on (no record, no validation, no later change, kept by removal and undo).
// Why: the file is read in every conversation of the project. A line without a basis, an unwanted import, or a file
// written over the user's own would do harm far outside the harness.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { validateBlueprint } from '../scripts/lib/blueprint.mjs';
import { computePlan } from '../scripts/lib/plan.mjs';
import { computeRestorePlan } from '../scripts/lib/restore.mjs';
import { applyPlan } from '../scripts/lib/apply.mjs';
import { formatPreview } from '../scripts/lib/preview.mjs';
import { renderClaudeMd } from '../scripts/lib/render.mjs';
import { readRecords } from '../scripts/lib/records.mjs';
import { validateProject } from '../scripts/lib/validate.mjs';
import { defaultIo, listInstructionFiles } from '../scripts/lib/fsutil.mjs';
import { loadRecipes } from '../scripts/lib/recipes.mjs';
import { loadBlogPair, loadFeatureBlueprint, makeTempProject, readText, removeTempProject } from './helpers.mjs';

/** @typedef {import('../scripts/lib/types.mjs').Blueprint} Blueprint */
/** @typedef {import('../scripts/lib/types.mjs').ClaudeMd} ClaudeMd */

const recipes = loadRecipes(fileURLToPath(new URL('../recipes', import.meta.url)));
const home = makeTempProject({});
const INSTALLED_AT = '2026-12-09T00:00:00Z';
const EDITED_AT = '2026-12-10T08:30:05Z';
const EDIT_STAMP = '20261210-083005';
const FILE = 'CLAUDE.md';

/** @type {ClaudeMd} */
const CLAUDE_MD = {
  commands: [{ text: 'Run one test file: `node --test tests/users.test.js`', evidence: ['package.json'] }],
  gotchas: [{ text: 'The integration tests need `DATABASE_URL`', evidence: ['README.md:3', 'package.json'] }],
};
const CONTENT = `# Commands
- Run one test file: \`node --test tests/users.test.js\`

# Gotchas
- The integration tests need \`DATABASE_URL\`
`;
const EVIDENCE = { 'package.json': '{}\n', 'README.md': '# x\n' };

/** @param {string} now @param {Record<string, unknown>} [extra] */
const deps = (now, extra = {}) => ({ recipes, homeDir: home, now, kitVersion: '0.4.0', ...extra });
/** @param {unknown} [claudeMd] @returns {Blueprint} */
const withClaudeMd = (claudeMd = CLAUDE_MD) => ({ ...loadFeatureBlueprint(), claudeMd: /** @type {ClaudeMd} */ (claudeMd) });
/** @param {unknown} claudeMd @returns {string[]} */
const codesOf = (claudeMd) => validateBlueprint(withClaudeMd(claudeMd), { recipes }).map((i) => `${i.code} ${i.path}`);
/** @param {string} dir @param {Blueprint | Blueprint[]} bps @param {string} now @param {Record<string, unknown>} [extra] */
function run(dir, bps, now, extra) {
  const plan = computePlan(dir, bps, deps(now, extra));
  assert.equal(plan.ok, true, JSON.stringify(plan.issues));
  const result = applyPlan(dir, plan, { now });
  assert.equal(result.ok, true, JSON.stringify(result.issues));
  return plan;
}

test('claudeMd: only the three sections, one-line texts that import nothing, each with safe evidence', () => {
  assert.deepEqual(codesOf(CLAUDE_MD), []);
  assert.deepEqual(codesOf(null), [], 'null counts as absent');
  const line = CLAUDE_MD.commands?.[0];
  const cases = /** @type {Array<[unknown, string[]]>} */ ([
    ['x', ['BP_CLAUDEMD_INVALID claudeMd']],
    [{}, ['BP_CLAUDEMD_INVALID claudeMd']],
    [{ commands: [], gotchas: [] }, ['BP_CLAUDEMD_INVALID claudeMd']],
    [{ architecture: [line] }, ['BP_CLAUDEMD_INVALID claudeMd.architecture']],
    [{ commands: 'npm test' }, ['BP_CLAUDEMD_INVALID claudeMd.commands']],
    [{ commands: ['npm test'] }, ['BP_CLAUDEMD_INVALID claudeMd.commands[0]']],
    [{ commands: [{ ...line, text: 'a\nb' }] }, ['BP_CLAUDEMD_INVALID claudeMd.commands[0].text']],
    [{ commands: [{ ...line, text: '!`ls`' }] }, ['BP_DYNAMIC_COMMAND claudeMd.commands[0].text']],
    [{ commands: [{ ...line, evidence: [] }] }, ['BP_CLAUDEMD_EVIDENCE claudeMd.commands[0].evidence']],
    [{ commands: [{ ...line, evidence: ['../x'] }] }, ['BP_CLAUDEMD_EVIDENCE claudeMd.commands[0].evidence[0]']],
    [{ commands: [{ ...line, evidence: ['package.json', '.env'] }] }, ['BP_CLAUDEMD_EVIDENCE claudeMd.commands[0].evidence[1]']],
  ]);
  for (const [value, codes] of cases) assert.deepEqual(codesOf(value), codes, JSON.stringify(value));
  // An `@` that starts a word imports a file, except in backquotes; an address is no import.
  for (const [text, bad] of /** @type {Array<[string, boolean]>} */ ([
    ['See @README.md', true], ['@docs/x.md', true], ['Use (@types/node)', true],
    ['Use `@types/node`', false], ['Write to ops@example.com', false], ['A lone @ sign', false],
  ])) assert.deepEqual(codesOf({ commands: [{ ...line, text }] }), bad ? ['BP_CLAUDEMD_IMPORT claudeMd.commands[0].text'] : [], text);
});

test('the file has only the sections with lines, in a fixed order, and no evidence', () => {
  assert.equal(renderClaudeMd(CLAUDE_MD), CONTENT);
  assert.equal(renderClaudeMd({ gotchas: CLAUDE_MD.gotchas, commands: CLAUDE_MD.commands, conventions: [] }), CONTENT);
});

test('an install creates CLAUDE.md, shows it with its evidence, and leaves it to the user', () => {
  const dir = makeTempProject(EVIDENCE);
  const bp = withClaudeMd();
  const plan = run(dir, bp, INSTALLED_AT);
  assert.equal(readText(dir, FILE), CONTENT);
  const preview = formatPreview(bp, plan, recipes);
  assert.ok(preview.includes([
    '[CLAUDE.md · new · read in every conversation of this project, not only by the harness]',
    '# Commands', '- Run one test file: `node --test tests/users.test.js`', '  evidence: package.json',
    '# Gotchas', '- The integration tests need `DATABASE_URL`', '  evidence: README.md:3, package.json',
  ].join('\n')), preview);
  assert.match(preview, /^ \[new\] CLAUDE\.md$/m);
  // No record knows the file or the field, so nothing reports a change of the user's own file.
  const records = readRecords(dir);
  assert.equal('claudeMd' in (records.harnesses.get('feature')?.blueprint ?? {}), false);
  assert.equal(readText(dir, '.claude/harness-kit/_project.json').includes(FILE), false);
  assert.equal(readText(dir, '.claude/harness-kit/feature.json').includes(FILE), false);
  const clean = validateProject(dir, defaultIo, { recipes });
  writeFileSync(join(dir, FILE), 'mine\n');
  assert.deepEqual(validateProject(dir, defaultIo, { recipes }), clean, 'changed by hand');
  // Removing the harness keeps the file as the user left it.
  run(dir, [], EDITED_AT, { edit: true, remove: ['feature'] });
  assert.equal(readText(dir, FILE), 'mine\n');
  removeTempProject(dir);
});

test('a project with instructions for Claude never gets a CLAUDE.md, wherever they are', () => {
  for (const rel of ['CLAUDE.md', '.claude/CLAUDE.md', 'AGENTS.md', '.claude/AGENTS.md']) {
    const dir = makeTempProject({ ...EVIDENCE, [rel]: 'mine\n' });
    const plan = computePlan(dir, withClaudeMd(), deps(INSTALLED_AT));
    assert.equal(plan.ok, false, rel);
    const found = plan.issues.filter((i) => i.code === 'CLAUDEMD_EXISTS');
    assert.equal(found.length, 1, rel);
    assert.ok(found[0].message.includes(rel));
    assert.equal(plan.entries.some((e) => e.path === FILE), false);
    // Without the field the same project installs as before.
    assert.equal(computePlan(dir, loadFeatureBlueprint(), deps(INSTALLED_AT)).ok, true, rel);
    removeTempProject(dir);
  }
  // In a folder above the project, and a link whose target is gone.
  const parent = makeTempProject({ 'AGENTS.md': 'mine\n', 'app/package.json': '{}\n', 'app/README.md': '# x\n' });
  assert.deepEqual(listInstructionFiles(join(parent, 'app'), home), [join(parent, 'AGENTS.md')]);
  assert.ok(computePlan(join(parent, 'app'), withClaudeMd(), deps(INSTALLED_AT)).issues.some((i) => i.code === 'CLAUDEMD_EXISTS'));
  rmSync(join(parent, 'AGENTS.md'));
  symlinkSync(join(parent, 'gone.md'), join(parent, 'app/CLAUDE.md'));
  assert.deepEqual(listInstructionFiles(join(parent, 'app'), home), [FILE]);
  removeTempProject(parent);
});

test("the user's own ~/.claude/CLAUDE.md is no instruction file of the project", () => {
  const fakeHome = makeTempProject({ '.claude/CLAUDE.md': 'mine\n', 'app/package.json': '{}\n', 'app/README.md': '# x\n' });
  assert.deepEqual(listInstructionFiles(join(fakeHome, 'app'), fakeHome), []);
  assert.equal(computePlan(join(fakeHome, 'app'), withClaudeMd(), deps(INSTALLED_AT, { homeDir: fakeHome })).ok, true);
  removeTempProject(fakeHome);
});

test('evidence that does not exist, and two blueprints with claudeMd, stop the plan', () => {
  const dir = makeTempProject({ 'package.json': '{}\n' });
  assert.deepEqual(
    computePlan(dir, withClaudeMd(), deps(INSTALLED_AT)).issues.filter((i) => i.level === 'error').map((i) => `${i.code} ${i.path}`),
    ['CLAUDEMD_EVIDENCE_MISSING claudeMd.gotchas[0].evidence[0]'],
  );
  writeFileSync(join(dir, 'README.md'), '# x\n');
  const [planning, execution] = loadBlogPair();
  const twice = computePlan(dir, [{ ...planning, claudeMd: CLAUDE_MD }, { ...execution, claudeMd: CLAUDE_MD }], deps(INSTALLED_AT));
  assert.equal(twice.ok, false);
  assert.equal(twice.issues.filter((i) => i.code === 'CLAUDEMD_TWICE').length, 1);
  assert.equal(computePlan(dir, [planning, { ...execution, claudeMd: CLAUDE_MD }], deps(INSTALLED_AT)).ok, true);
  removeTempProject(dir);
});

test('a CLAUDE.md that appears after the preview is never overwritten', () => {
  const dir = makeTempProject(EVIDENCE);
  const plan = computePlan(dir, withClaudeMd(), deps(INSTALLED_AT));
  assert.equal(plan.ok, true);
  writeFileSync(join(dir, FILE), 'mine\n');
  const result = applyPlan(dir, plan, { now: INSTALLED_AT });
  assert.deepEqual(result.issues.map((i) => `${i.code} ${i.path}`), ['APPLY_DISK_CHANGED CLAUDE.md']);
  assert.equal(readText(dir, FILE), 'mine\n');
  assert.equal(existsSync(join(dir, '.claude/skills/feature/SKILL.md')), false, 'nothing else stays either');
  removeTempProject(dir);
});

test('an apply that fails later takes the new CLAUDE.md back', () => {
  const dir = makeTempProject(EVIDENCE);
  const plan = computePlan(dir, withClaudeMd(), deps(INSTALLED_AT));
  // The record of the harness is written last; a folder in its place makes that write fail.
  mkdirSync(join(dir, '.claude/harness-kit/feature.json/x'), { recursive: true });
  assert.equal(applyPlan(dir, plan, { now: INSTALLED_AT }).ok, false);
  assert.equal(existsSync(join(dir, FILE)), false);
  removeTempProject(dir);
});

test('an edit whose only change is claudeMd creates the file and nothing else', () => {
  const dir = makeTempProject(EVIDENCE);
  run(dir, loadFeatureBlueprint(), INSTALLED_AT);
  const bp = withClaudeMd();
  const plan = run(dir, bp, EDITED_AT, { edit: true });
  assert.ok(formatPreview(bp, plan, recipes).includes('+ CLAUDE.md created with 2 lines'), formatPreview(bp, plan, recipes));
  assert.deepEqual(plan.entries.filter((e) => e.status !== 'same').map((e) => [e.path, e.status]), [[FILE, 'new']]);
  assert.equal(readText(dir, FILE), CONTENT);
  // Nothing was replaced or deleted, so there is no backup, as after an install.
  assert.equal(existsSync(join(dir, '.claude/harness-kit/backups')), false);
  removeTempProject(dir);
});

test('undoing an edit that also created CLAUDE.md keeps the file', () => {
  const dir = makeTempProject(EVIDENCE);
  run(dir, loadFeatureBlueprint(), INSTALLED_AT);
  run(dir, { ...withClaudeMd(), fixRounds: 3 }, EDITED_AT, { edit: true });
  const restore = computeRestorePlan(dir, EDIT_STAMP);
  assert.equal(restore.ok, true, JSON.stringify(restore.issues));
  assert.deepEqual(restore.restore?.kept, [FILE]);
  assert.equal(restore.entries.some((e) => e.path === FILE), false);
  const text = formatPreview([], restore, recipes);
  assert.ok(text.includes('CLAUDE.md: created by that change, but yours since then, so it stays as it is.'), text);
  assert.equal(applyPlan(dir, restore, { now: '2026-12-10T09:00:00Z' }).ok, true);
  assert.equal(readText(dir, FILE), CONTENT);
  // The next edit starts from the record, which no longer asks for the file.
  const next = /** @type {Blueprint} */ (readRecords(dir).harnesses.get('feature')?.blueprint);
  assert.equal('claudeMd' in next, false);
  assert.equal(computePlan(dir, next, deps(EDITED_AT, { edit: true })).ok, true);
  removeTempProject(dir);
});
