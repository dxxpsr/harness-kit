// @ts-check
// `show` tests: the recorded blueprint and the state of each harness file (unchanged, edited, missing, custom), and the
// errors for an unknown or unreadable harness. show never writes.
// `show --file` (renderRecordedFile) and `render --file` (plannedFileOf): one agent or skill file as harness-kit wrote
// it before and as a plan renders it now, the two renders an override is merged from.
// `renderChanged` and the show --file warning: after a harness-kit update (simulated by giving a file and its record
// entry the content an older renderer would have written), the files whose render changed are marked, the others not.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { collectShow, plannedFileOf, renderRecordedFile } from '../scripts/lib/show.mjs';
import { computePlan } from '../scripts/lib/plan.mjs';
import { applyPlan } from '../scripts/lib/apply.mjs';
import { hashContent } from '../scripts/lib/fsutil.mjs';
import { loadRecipes } from '../scripts/lib/recipes.mjs';
import { t } from '../scripts/lib/messages.mjs';
import { main } from '../scripts/kit.mjs';
import { loadBlogPair, loadFeatureBlueprint, makeTempProject, readText, removeTempProject, withoutRole } from './helpers.mjs';

const recipes = loadRecipes(fileURLToPath(new URL('../recipes', import.meta.url)));
const home = makeTempProject({});
const NOW = '2026-12-09T00:00:00Z';
const PLANNER = '.claude/agents/feature-planner.md';
const TESTER = '.claude/agents/feature-tester.md';
const ENTRY = '.claude/skills/feature/SKILL.md';

/** @param {string} dir @param {unknown} bps @param {boolean} [edit] @returns {string} */
function installInto(dir, bps, edit = false) {
  const plan = computePlan(dir, bps, { recipes, homeDir: home, now: NOW, kitVersion: '0.1.0', edit });
  assert.equal(applyPlan(dir, plan, { now: NOW }).ok, true, JSON.stringify(plan.issues));
  return dir;
}

test('show reports the record and every harness file as unchanged right after an install', () => {
  const bp = loadFeatureBlueprint();
  const dir = installInto(makeTempProject({}), bp);
  const r = collectShow(dir, 'feature', recipes);
  assert.equal(r.ok, true);
  if (!r.ok) return;
  assert.deepEqual([r.report.name, r.report.kind, r.report.createdAt, r.report.updatedAt, r.report.links], ['feature', 'execution', NOW, NOW, null]);
  assert.deepEqual(r.report.blueprint, bp);
  assert.equal(r.report.files.length, 11);
  for (const f of r.report.files) {
    assert.deepEqual([f.state, f.custom, f.currentSha256, f.renderChanged], ['unchanged', false, hashContent(readText(dir, f.path)), false]);
  }
  assert.deepEqual(Object.keys(r.report), ['name', 'kind', 'createdAt', 'updatedAt', 'links', 'blueprint', 'files']);
  assert.deepEqual(Object.keys(r.report.files[0]), ['path', 'kind', 'state', 'currentSha256', 'custom', 'renderChanged']);
  removeTempProject(dir);
});

test('show: edited files carry their current hash, missing files null, and a file an override wrote is custom', () => {
  const bp = loadFeatureBlueprint();
  const dir = installInto(makeTempProject({}), bp);
  writeFileSync(join(dir, PLANNER), `${readText(dir, PLANNER)}\nMine.\n`);
  rmSync(join(dir, TESTER));
  const before = collectShow(dir, 'feature', recipes);
  assert.ok(before.ok);
  if (!before.ok) return;
  const byPath = new Map(before.report.files.map((f) => [f.path, f]));
  assert.deepEqual(byPath.get(PLANNER), {
    path: PLANNER, kind: 'agent', state: 'edited', currentSha256: hashContent(readText(dir, PLANNER)), custom: false, renderChanged: false,
  });
  assert.deepEqual(byPath.get(TESTER), { path: TESTER, kind: 'agent', state: 'missing', currentSha256: null, custom: false, renderChanged: false });
  // The override takes the planner's current hash from show, as the edit skill will.
  const current = readText(dir, PLANNER);
  const baseHash = /** @type {string} */ (byPath.get(PLANNER)?.currentSha256);
  installInto(dir, { ...bp, overrides: [{ path: PLANNER, baseHash, content: `${current}More.\n` }] }, true);
  const after = collectShow(dir, 'feature', recipes);
  assert.ok(after.ok);
  if (!after.ok) return;
  const planner = after.report.files.find((f) => f.path === PLANNER);
  // The same harness-kit renders the override's base as it did: a custom file's render did not change either.
  assert.deepEqual([planner?.state, planner?.custom, planner?.renderChanged], ['unchanged', true, false]);
  assert.equal(after.report.files.find((f) => f.path === TESTER)?.state, 'unchanged');
  assert.equal(after.report.files.find((f) => f.path === ENTRY)?.custom, false);
  removeTempProject(dir);
});

test('show reports the links of a linked harness', () => {
  const dir = installInto(makeTempProject({}), loadBlogPair());
  const r = collectShow(dir, 'blog', recipes);
  assert.ok(r.ok);
  if (r.ok) assert.deepEqual(r.report.links, { planFrom: 'blog-plan' });
  removeTempProject(dir);
});

test('show: an unknown name is HARNESS_NOT_FOUND naming the installed harnesses; an unreadable record gives its own issue', () => {
  const dir = installInto(makeTempProject({}), loadFeatureBlueprint());
  const missing = collectShow(dir, 'nope', recipes);
  assert.equal(missing.ok, false);
  if (!missing.ok) {
    assert.deepEqual(missing.issues.map((i) => [i.level, i.code]), [['error', 'HARNESS_NOT_FOUND']]);
    assert.match(missing.issues[0].message, /No harness named 'nope' is installed in this project\. Installed harnesses: feature\./);
  }
  const empty = makeTempProject({});
  const none = collectShow(empty, 'feature', recipes);
  assert.ok(!none.ok && none.issues[0].message.endsWith('No harness is installed in this project.'));
  const recordPath = join(dir, '.claude/harness-kit/feature.json');
  writeFileSync(recordPath, JSON.stringify({ ...JSON.parse(readFileSync(recordPath, 'utf8')), schemaVersion: 3 }));
  const tooNew = collectShow(dir, 'feature', recipes);
  assert.ok(!tooNew.ok && tooNew.issues[0].code === 'RECORD_TOO_NEW');
  removeTempProject(dir);
  removeTempProject(empty);
});

test('show never reads outside the project: a record path that escapes it counts as missing', () => {
  const dir = installInto(makeTempProject({}), loadFeatureBlueprint());
  const recordPath = join(dir, '.claude/harness-kit/feature.json');
  const rec = JSON.parse(readFileSync(recordPath, 'utf8'));
  rec.files.push({ path: '../outside.md', kind: 'agent', sha256: 'x' });
  writeFileSync(recordPath, JSON.stringify(rec));
  const r = collectShow(dir, 'feature', recipes);
  assert.ok(r.ok);
  if (r.ok) assert.deepEqual(r.report.files.at(-1), { path: '../outside.md', kind: 'agent', state: 'missing', currentSha256: null, custom: false, renderChanged: false });
  removeTempProject(dir);
});

// --- show --file and render --file: the renders an override is merged from ---

const deps = { recipes, homeDir: home, now: NOW, kitVersion: '0.1.0' };

/** @param {ReturnType<typeof renderRecordedFile>} r @returns {string} */
const contentOf = (r) => {
  assert.ok(r.ok, JSON.stringify(r));
  return r.ok ? r.content : '';
};

test('show --file: an untouched file renders exactly as installed; an edited file differs from the disk by the user\'s change only', () => {
  const bp = loadFeatureBlueprint();
  const dir = installInto(makeTempProject({}), bp);
  const r = collectShow(dir, 'feature', recipes);
  assert.ok(r.ok);
  if (!r.ok) return;
  // Every harness file the record lists renders byte for byte as it was written.
  for (const f of r.report.files) assert.equal(contentOf(renderRecordedFile(dir, 'feature', f.path, recipes)), readText(dir, f.path), f.path);
  const installedPlanner = readText(dir, PLANNER);
  writeFileSync(join(dir, PLANNER), `${installedPlanner}\nMine.\n`);
  const before = contentOf(renderRecordedFile(dir, 'feature', PLANNER, recipes));
  assert.equal(before, installedPlanner);
  assert.notEqual(before, readText(dir, PLANNER));
  assert.equal(readText(dir, PLANNER), `${before}\nMine.\n`);
  // Read-only: the disk is as the test left it.
  assert.equal(readText(dir, PLANNER), `${installedPlanner}\nMine.\n`);
  removeTempProject(dir);
});

test('show --file of a file an override wrote prints the render the override was made from; render --file prints the new render', () => {
  const bp = loadFeatureBlueprint();
  const dir = installInto(makeTempProject({}), bp);
  const installedPlanner = readText(dir, PLANNER);
  writeFileSync(join(dir, PLANNER), `${installedPlanner}Mine.\n`);
  const current = readText(dir, PLANNER);
  installInto(dir, { ...bp, overrides: [{ path: PLANNER, baseHash: hashContent(current), content: `${current}More.\n` }] }, true);
  // The recorded blueprint did not change, so the earlier render is still the installed one, not the override.
  assert.equal(contentOf(renderRecordedFile(dir, 'feature', PLANNER, recipes)), installedPlanner);

  // A draft that changes the planner's body: the plan has a conflict for it, and render prints the new render anyway.
  const next = structuredClone(bp);
  next.roles[0].body += '\nName the risks too.\n';
  const plan = computePlan(dir, next, { ...deps, edit: true, withRendered: true });
  assert.equal(plan.entries.find((e) => e.path === PLANNER)?.status, 'conflict');
  const rendered = contentOf(plannedFileOf(plan, PLANNER));
  assert.match(rendered, /Name the risks too\./);
  assert.doesNotMatch(rendered, /Mine\.|More\./);
  // With an accepted override, the plan entry carries the override, but render still prints the render.
  const disk = readText(dir, PLANNER);
  const merged = rendered.replace('## Procedure', 'Mine.\nMore.\n\n## Procedure');
  const withOverride = computePlan(dir, { ...next, overrides: [{ path: PLANNER, baseHash: hashContent(disk), content: merged }] }, { ...deps, edit: true, withRendered: true });
  assert.equal(withOverride.entries.find((e) => e.path === PLANNER)?.content, merged);
  assert.equal(contentOf(plannedFileOf(withOverride, PLANNER)), rendered);
  // Without withRendered the result has no `rendered` key (plan --json keeps its shape).
  assert.equal('rendered' in computePlan(dir, next, { ...deps, edit: true }), false);
  removeTempProject(dir);
});

test('show --file renders a linked harness with its linked harness from the records', () => {
  const dir = installInto(makeTempProject({}), loadBlogPair());
  for (const [name, path] of [['blog', '.claude/skills/blog/SKILL.md'], ['blog-plan', '.claude/skills/blog-plan/SKILL.md'], ['blog', '.claude/agents/blog-writer.md']]) {
    const before = contentOf(renderRecordedFile(dir, name, path, recipes));
    assert.equal(before, readText(dir, path), path);
  }
  assert.match(contentOf(renderRecordedFile(dir, 'blog', '.claude/skills/blog/SKILL.md', recipes)), /## Plan handoff \(generated by harness-kit\)/);
  removeTempProject(dir);
});

test('show --file errors: HARNESS_NOT_FOUND, FILE_NOT_RENDERED with the files it renders, RENDER_UNAVAILABLE for a changed record', () => {
  const dir = installInto(makeTempProject({}), loadBlogPair());
  const unknown = renderRecordedFile(dir, 'nope', PLANNER, recipes);
  assert.ok(!unknown.ok && unknown.issues[0].code === 'HARNESS_NOT_FOUND');
  // A hook script, a file of another harness, or no file at all: not one of this harness's agent or skill files.
  for (const p of ['.claude/hooks/harness-kit/env-guard.mjs', '.claude/skills/blog/SKILL.md', '.claude/agents/nope.md']) {
    const r = renderRecordedFile(dir, 'blog-plan', p, recipes);
    assert.ok(!r.ok);
    if (r.ok) continue;
    assert.deepEqual(r.issues.map((i) => [i.level, i.code, i.path]), [['error', 'FILE_NOT_RENDERED', p]]);
    assert.match(r.issues[0].message, /is not an agent or skill file of the 'blog-plan' harness, so there is nothing to print\. .*The files it renders: .*\.claude\/skills\/blog-plan\/SKILL\.md\.$/);
  }
  // The linked harness's record no longer holds a valid blueprint: its link sections cannot be rendered as written.
  const peerRecord = join(dir, '.claude/harness-kit/blog-plan.json');
  const peer = JSON.parse(readFileSync(peerRecord, 'utf8'));
  writeFileSync(peerRecord, JSON.stringify({ ...peer, blueprint: { ...peer.blueprint, roles: 'none' } }));
  const noPeer = renderRecordedFile(dir, 'blog', '.claude/skills/blog/SKILL.md', recipes);
  assert.ok(!noPeer.ok && noPeer.issues[0].code === 'RENDER_UNAVAILABLE');
  if (!noPeer.ok) assert.match(noPeer.issues[0].message, /^'blog' links to 'blog-plan', but no readable install record of 'blog-plan' holds a valid blueprint/);
  // The harness's own record no longer holds a valid blueprint.
  const own = renderRecordedFile(dir, 'blog-plan', '.claude/skills/blog-plan/SKILL.md', recipes);
  assert.ok(!own.ok && own.issues[0].code === 'RENDER_UNAVAILABLE');
  if (!own.ok) assert.match(own.issues[0].message, /^The install record of 'blog-plan' does not hold a valid blueprint \(BP_[A-Z_]+ at roles\)/);
  removeTempProject(dir);
});

test('render --file of a plan that renders no harness file, or not that path, is FILE_NOT_RENDERED', () => {
  const dir = installInto(makeTempProject({}), loadFeatureBlueprint());
  const removal = computePlan(dir, [], { ...deps, remove: ['feature'], withRendered: true });
  const r = plannedFileOf(removal, PLANNER);
  assert.ok(!r.ok);
  if (!r.ok) assert.match(r.issues[0].message, /This plan renders no agent or skill file \(it only removes harnesses\)\.$/);
  const edit = computePlan(dir, withoutRole(loadFeatureBlueprint(), 'tester'), { ...deps, edit: true, withRendered: true });
  // The tester's agent is deleted by this plan, so it is not rendered.
  assert.equal(edit.entries.find((e) => e.path === TESTER)?.status, 'delete');
  const deleted = plannedFileOf(edit, TESTER);
  assert.ok(!deleted.ok && deleted.issues[0].code === 'FILE_NOT_RENDERED');
  removeTempProject(dir);
});

// --- renderChanged: files whose render changed after a harness-kit update ---

const RECORD = '.claude/harness-kit/feature.json';

/**
 * Changes an install record the way a test needs.
 * @param {string} dir @param {string} rel the record's project path @param {(record: any) => void} change
 */
function editRecord(dir, rel, change) {
  const record = JSON.parse(readText(dir, rel));
  change(record);
  writeFileSync(join(dir, rel), `${JSON.stringify(record, null, 2)}\n`);
}

/**
 * Simulates a harness-kit update for one file: the file on disk and its record entry become what an older renderer wrote
 * (this render with a generated heading worded differently), while the recorded blueprint stays the same. So the user
 * changed nothing (the file is `unchanged`), but this harness-kit's render of the recorded blueprint is not what was
 * written. Why this way and no stand-in renderer: the record and the disk are all an update leaves behind.
 * @param {string} dir @param {string} rel @returns {string} the older render, now on disk
 */
function writtenByOlderKit(dir, rel) {
  const current = readText(dir, rel);
  assert.ok(current.includes('\n## Procedure\n'), rel);
  const older = current.replace('\n## Procedure\n', '\n## Steps\n');
  writeFileSync(join(dir, rel), older);
  editRecord(dir, RECORD, (r) => { r.files.find((/** @type {{ path: string }} */ f) => f.path === rel).sha256 = hashContent(older); });
  return older;
}

/** @param {string} dir @param {string} name @returns {Map<string, { state: string, custom: boolean, renderChanged: boolean }>} */
function showFiles(dir, name) {
  const r = collectShow(dir, name, recipes);
  assert.ok(r.ok, JSON.stringify(r));
  return r.ok ? new Map(r.report.files.map((f) => [f.path, f])) : new Map();
}

test('show: after a harness-kit update, only the files whose render changed have renderChanged; the user\'s own edits do not count', () => {
  const dir = installInto(makeTempProject({}), loadFeatureBlueprint());
  const older = writtenByOlderKit(dir, PLANNER);
  // A file the user edited is `edited`, but the same harness-kit renders it as it did: its render did not change.
  writeFileSync(join(dir, TESTER), `${readText(dir, TESTER)}\nMine.\n`);
  const files = showFiles(dir, 'feature');
  assert.deepEqual([files.get(PLANNER)?.state, files.get(PLANNER)?.renderChanged], ['unchanged', true]);
  assert.deepEqual([files.get(TESTER)?.state, files.get(TESTER)?.renderChanged], ['edited', false]);
  assert.deepEqual([...files].filter(([, f]) => f.renderChanged).map(([p]) => p), [PLANNER]);
  // show --file prints the render of this harness-kit, which is not what is on disk although nobody edited the file.
  const now = renderRecordedFile(dir, 'feature', PLANNER, recipes);
  assert.ok(now.ok);
  if (now.ok) {
    assert.equal(now.renderChanged, true);
    assert.notEqual(now.content, older);
    assert.equal(now.content, older.replace('\n## Steps\n', '\n## Procedure\n'));
  }
  const tester = renderRecordedFile(dir, 'feature', TESTER, recipes);
  assert.ok(tester.ok && tester.renderChanged === false);
  // Only patching the recorded hash (the disk untouched) is the same for the flag: it compares the render with the record.
  editRecord(dir, RECORD, (r) => { r.files.find((/** @type {{ path: string }} */ f) => f.path === ENTRY).sha256 = 'f'.repeat(64); });
  assert.deepEqual([...showFiles(dir, 'feature')].filter(([, f]) => f.renderChanged).map(([p]) => p), [PLANNER, ENTRY]);
  removeTempProject(dir);
});

test('show: a file an override wrote compares its recorded render (renderedSha256), not what the override wrote', () => {
  const bp = loadFeatureBlueprint();
  const dir = installInto(makeTempProject({}), bp);
  const current = `${readText(dir, PLANNER)}Mine.\n`;
  writeFileSync(join(dir, PLANNER), current);
  installInto(dir, { ...bp, overrides: [{ path: PLANNER, baseHash: hashContent(current), content: `${current}More.\n` }] }, true);
  // The override's content differs from the render, but the render is what renderedSha256 holds: not changed.
  let planner = showFiles(dir, 'feature').get(PLANNER);
  assert.deepEqual([planner?.custom, planner?.renderChanged], [true, false]);
  // An update that changes the planner's render: the recorded render no longer matches, whatever the override wrote.
  editRecord(dir, RECORD, (r) => { r.files.find((/** @type {{ path: string }} */ f) => f.path === PLANNER).renderedSha256 = 'e'.repeat(64); });
  planner = showFiles(dir, 'feature').get(PLANNER);
  assert.deepEqual([planner?.state, planner?.custom, planner?.renderChanged], ['unchanged', true, true]);
  const shown = renderRecordedFile(dir, 'feature', PLANNER, recipes);
  assert.ok(shown.ok && shown.renderChanged === true);
  removeTempProject(dir);
});

test('show: a file the recorded blueprint no longer renders, or a record that cannot be rendered, gives renderChanged false', () => {
  const dir = installInto(makeTempProject({}), loadBlogPair());
  // A record entry for a file the blueprint does not render: nothing to compare, and show --file says FILE_NOT_RENDERED.
  const old = '.claude/agents/blog-old.md';
  editRecord(dir, '.claude/harness-kit/blog.json', (r) => { r.files.push({ path: old, kind: 'agent', sha256: 'a'.repeat(64) }); });
  assert.equal(showFiles(dir, 'blog').get(old)?.renderChanged, false);
  const notRendered = renderRecordedFile(dir, 'blog', old, recipes);
  assert.ok(!notRendered.ok && notRendered.issues[0].code === 'FILE_NOT_RENDERED');
  // The linked harness's record cannot be rendered from (RENDER_UNAVAILABLE for show --file): show still reports every
  // file, none marked, even one whose recorded hash no longer matches anything.
  editRecord(dir, '.claude/harness-kit/blog.json', (r) => { r.files[0].sha256 = 'b'.repeat(64); });
  assert.equal(showFiles(dir, 'blog').get(readRecordPath(dir, 'blog', 0))?.renderChanged, true);
  editRecord(dir, '.claude/harness-kit/blog-plan.json', (r) => { r.blueprint.roles = 'none'; });
  for (const name of ['blog', 'blog-plan']) {
    const files = showFiles(dir, name);
    assert.ok(files.size > 0);
    assert.deepEqual([...files.values()].filter((f) => f.renderChanged), [], name);
    const r = renderRecordedFile(dir, name, [...files.keys()][0], recipes);
    assert.ok(!r.ok && r.issues[0].code === 'RENDER_UNAVAILABLE', name);
  }
  removeTempProject(dir);
});

/** @param {string} dir @param {string} name @param {number} i @returns {string} the path of the i-th file the record lists */
function readRecordPath(dir, name, i) {
  return JSON.parse(readText(dir, `.claude/harness-kit/${name}.json`)).files[i].path;
}

/**
 * Runs the CLI with a `write` that keeps the printed file exactly as it is.
 * @param {string[]} args @param {string} cwd
 */
async function runCli(args, cwd) {
  /** @type {string[]} */ const out = [];
  /** @type {string[]} */ const err = [];
  /** @type {string[]} */ const written = [];
  const code = await main(args, { cwd, homeDir: home, now: NOW, out: (s) => out.push(s), err: (s) => err.push(s), write: (s) => written.push(s) });
  return { code, out: out.join('\n'), err: err.join('\n'), file: written.join('') };
}

test('show --file of a file whose render changed prints one warning line to stderr, in the chosen language; stdout is the file', async () => {
  const dir = installInto(makeTempProject({}), loadFeatureBlueprint());
  writtenByOlderKit(dir, PLANNER);
  const render = renderRecordedFile(dir, 'feature', PLANNER, recipes);
  assert.ok(render.ok);
  const content = render.ok ? render.content : '';
  const en = await runCli(['show', 'feature', '--file', PLANNER], dir);
  assert.deepEqual([en.code, en.out, en.file], [0, '', content]);
  assert.equal(en.err, t('en', 'show.renderChanged', { path: PLANNER }));
  assert.equal(en.err.split('\n').length, 1);
  assert.match(en.err, /^Warning: harness-kit was updated after \.claude\/agents\/feature-planner\.md was written, and the recorded blueprint now renders differently/);
  assert.ok(en.err.includes('take the frontmatter and the generated sections from the new render'), en.err);
  // Korean: the same file on stdout, the Korean line on stderr (with the path as it is).
  const ko = await runCli(['show', 'feature', '--file', PLANNER, '--lang', 'ko'], dir);
  assert.deepEqual([ko.code, ko.out, ko.file], [0, '', content]);
  assert.equal(ko.err, t('ko', 'show.renderChanged', { path: PLANNER }));
  assert.match(ko.err, /[가-힯]/);
  assert.ok(ko.err.startsWith('경고: ') && ko.err.includes(PLANNER) && ko.err.includes('frontmatter'), ko.err);
  // A file whose render did not change: no warning at all. show prints the flag in its JSON, the same in both languages.
  const tester = await runCli(['show', 'feature', '--file', TESTER], dir);
  assert.deepEqual([tester.code, tester.err], [0, '']);
  const json = await runCli(['show', 'feature'], dir);
  const report = JSON.parse(json.out);
  assert.deepEqual(report.files.filter((/** @type {{ renderChanged: boolean }} */ f) => f.renderChanged).map((/** @type {{ path: string }} */ f) => f.path), [PLANNER]);
  assert.deepEqual(await runCli(['show', 'feature', '--lang', 'ko'], dir), json);
  removeTempProject(dir);
});

test.after(() => removeTempProject(home));
