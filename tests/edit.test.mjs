// @ts-check
// Edit plan tests (computePlan with deps.edit): every row of the decision table, the override checks, the shared hook
// script cleanup, the harness record of an edit, links resolved from the records, and that a plan without --edit is
// unchanged. Planning never writes; the installs these tests start from go through applyPlan like the CLI.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, rmSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { computePlan } from '../scripts/lib/plan.mjs';
import { formatPreview } from '../scripts/lib/preview.mjs';
import { applyPlan } from '../scripts/lib/apply.mjs';
import { renderHarness } from '../scripts/lib/render.mjs';
import { loadRecipes } from '../scripts/lib/recipes.mjs';
import { hashContent } from '../scripts/lib/fsutil.mjs';
import { readRecords } from '../scripts/lib/records.mjs';
import { decideHarnessFile } from '../scripts/lib/edit.mjs';
import {
  CONVENTIONS_PROJECT_FILES, loadBlogPair, loadConventionsBlueprint, loadFeatureBlueprint, loadPlanningBlueprint, makeTempProject,
  readText, removeTempProject, withRole, withoutRole,
} from './helpers.mjs';

/** @typedef {import('../scripts/lib/types.mjs').Blueprint} Blueprint */
/** @typedef {import('../scripts/lib/types.mjs').PlanResult} PlanResult */

const recipes = loadRecipes(fileURLToPath(new URL('../recipes', import.meta.url)));
const INSTALLED_AT = '2026-12-09T00:00:00Z';
const EDITED_AT = '2026-12-10T08:30:00Z';
const home = makeTempProject({});
const PLANNER = '.claude/agents/feature-planner.md';
const TESTER = '.claude/agents/feature-tester.md';
const TESTER_PLAYBOOK = '.claude/skills/feature-tester-playbook/SKILL.md';
const ENTRY = '.claude/skills/feature/SKILL.md';
const RECORD = '.claude/harness-kit/feature.json';
const PROJECT_RECORD = '.claude/harness-kit/_project.json';
const BASH_CONFIRM = '.claude/hooks/harness-kit/bash-confirm.mjs';

/** @param {Record<string, unknown>} [over] */
const deps = (over = {}) => ({ recipes, homeDir: home, now: EDITED_AT, kitVersion: '0.1.0', edit: true, ...over });

/**
 * A temporary project with the blueprint(s) installed through plan and apply, as of INSTALLED_AT.
 * @param {Blueprint | Blueprint[]} bps
 * @param {Record<string, string>} [files]
 * @returns {string}
 */
function installed(bps, files = {}) {
  const dir = makeTempProject(files);
  const plan = computePlan(dir, bps, { recipes, homeDir: home, now: INSTALLED_AT, kitVersion: '0.1.0' });
  assert.equal(plan.ok, true, JSON.stringify(plan.issues));
  assert.equal(applyPlan(dir, plan).ok, true);
  return dir;
}

/** @param {PlanResult} plan @param {string} p */
const entryOf = (plan, p) => plan.entries.find((e) => e.path === p);
/** @param {PlanResult} plan @returns {import('../scripts/lib/types.mjs').HarnessRecord} */
const plannedRecord = (plan, name = 'feature') => JSON.parse(/** @type {string} */ (entryOf(plan, `.claude/harness-kit/${name}.json`)?.content));
/** @param {Blueprint} bp @param {string} p @returns {string} */
const renderOf = (bp, p) => /** @type {string} */ (renderHarness(bp, recipes).find((f) => f.path === p)?.content);
/** Appends a line to a project file, as a user edit. @param {string} dir @param {string} rel */
const editByHand = (dir, rel, line = 'A line the user added.') => writeFileSync(join(dir, rel), `${readText(dir, rel)}\n${line}\n`);
/** @param {Blueprint} bp @param {string} id @param {string} text @returns {Blueprint} */
function withRoleBody(bp, id, text) {
  const copy = structuredClone(bp);
  const role = copy.roles.find((r) => r.id === id);
  if (role) role.body += `\n${text}\n`;
  return copy;
}

// --- Decision table, one test per row ---

test('row 1: a rendered file with no record entry and no file on disk is new, recorded with the render hash', () => {
  const bp = loadFeatureBlueprint();
  const dir = installed(bp);
  const next = withRole(bp, 'documenter');
  const plan = computePlan(dir, next, deps());
  assert.equal(plan.ok, true, JSON.stringify(plan.issues));
  for (const p of ['.claude/agents/feature-documenter.md', '.claude/skills/feature-documenter-playbook/SKILL.md']) {
    assert.equal(entryOf(plan, p)?.status, 'new');
    assert.equal(entryOf(plan, p)?.reason, undefined);
    assert.deepEqual(plannedRecord(plan).files.find((f) => f.path === p), { path: p, kind: p.includes('agents') ? 'agent' : 'playbook', sha256: hashContent(renderOf(next, p)) });
  }
  // The entry's workflow now names the new role, so it is replaced.
  assert.equal(entryOf(plan, ENTRY)?.status, 'update');
  removeTempProject(dir);
});

test('row 2: a rendered file with no record entry whose disk content equals the render is same, and recorded', () => {
  const bp = loadFeatureBlueprint();
  const next = withRole(bp, 'documenter');
  const agent = '.claude/agents/feature-documenter.md';
  const dir = installed(bp, { [agent]: renderOf(next, agent).replace(/\n/g, '\r\n') });
  const plan = computePlan(dir, next, deps());
  assert.equal(entryOf(plan, agent)?.status, 'same');
  assert.equal(plannedRecord(plan).files.find((f) => f.path === agent)?.sha256, hashContent(renderOf(next, agent)));
  removeTempProject(dir);
});

test('row 3: a rendered file with no record entry and other content on disk is a conflict (not harness-kit\'s file)', () => {
  const bp = loadFeatureBlueprint();
  const agent = '.claude/agents/feature-documenter.md';
  const dir = installed(bp, { [agent]: '---\nname: mine\ndescription: the user\'s own agent\n---\nMine.\n' });
  const plan = computePlan(dir, withRole(bp, 'documenter'), deps());
  assert.equal(plan.ok, false);
  assert.equal(entryOf(plan, agent)?.status, 'conflict');
  assert.match(/** @type {string} */ (entryOf(plan, agent)?.reason), /the install record of this harness does not list it/);
  assert.equal(plannedRecord(plan).files.some((f) => f.path === agent), false);
  removeTempProject(dir);
});

test('row 4: a recorded file missing on disk is new again, with the reason that it was missing', () => {
  const bp = loadFeatureBlueprint();
  const dir = installed(bp);
  rmSync(join(dir, PLANNER));
  const plan = computePlan(dir, bp, deps());
  assert.equal(plan.ok, true);
  assert.equal(entryOf(plan, PLANNER)?.status, 'new');
  assert.equal(entryOf(plan, PLANNER)?.reason, 'This file of the harness was missing, so it is written again.');
  assert.equal(plannedRecord(plan).files.find((f) => f.path === PLANNER)?.sha256, hashContent(renderOf(bp, PLANNER)));
  removeTempProject(dir);
});

test('row 5: an override of an edited file is update with its content; recorded with its hash and the render hash', () => {
  const bp = loadFeatureBlueprint();
  const dir = installed(bp);
  editByHand(dir, PLANNER);
  const current = readText(dir, PLANNER);
  const next = withRoleBody(bp, 'planner', 'Name the risks too.');
  const content = `${current}Name the risks too.\n`;
  const plan = computePlan(dir, { ...next, overrides: [{ path: PLANNER, baseHash: hashContent(current), content }] }, deps());
  assert.equal(plan.ok, true, JSON.stringify(plan.issues));
  const e = entryOf(plan, PLANNER);
  assert.equal(e?.status, 'update');
  assert.equal(e?.content, content);
  assert.equal(e?.diskSha256, hashContent(current));
  assert.deepEqual(plannedRecord(plan).files.find((f) => f.path === PLANNER), {
    path: PLANNER, kind: 'agent', sha256: hashContent(content), renderedSha256: hashContent(renderOf(next, PLANNER)),
  });
  // The stored blueprint never has the overrides.
  assert.equal('overrides' in plannedRecord(plan).blueprint, false);
  removeTempProject(dir);
});

test('row 5: an override equal to the disk content is same; an override equal to the render records no renderedSha256', () => {
  const bp = loadFeatureBlueprint();
  const dir = installed(bp);
  editByHand(dir, PLANNER);
  const current = readText(dir, PLANNER);
  const same = computePlan(dir, { ...bp, overrides: [{ path: PLANNER, baseHash: hashContent(current), content: current }] }, deps());
  assert.equal(entryOf(same, PLANNER)?.status, 'same');
  assert.equal(entryOf(same, PLANNER)?.diskSha256, undefined);
  assert.equal(plannedRecord(same).files.find((f) => f.path === PLANNER)?.renderedSha256, hashContent(renderOf(bp, PLANNER)));
  const back = computePlan(dir, { ...bp, overrides: [{ path: PLANNER, baseHash: hashContent(current), content: renderOf(bp, PLANNER) }] }, deps());
  assert.equal(entryOf(back, PLANNER)?.status, 'update');
  assert.deepEqual(plannedRecord(back).files.find((f) => f.path === PLANNER), { path: PLANNER, kind: 'agent', sha256: hashContent(renderOf(bp, PLANNER)) });
  removeTempProject(dir);
});

test('row 6: an unchanged blueprint is all same; the record stays byte-identical, so nothing would be written', () => {
  const bp = loadFeatureBlueprint();
  const dir = installed(bp);
  const before = readText(dir, RECORD);
  const plan = computePlan(dir, bp, deps());
  assert.equal(plan.ok, true);
  assert.equal(plan.edit, true);
  assert.deepEqual([...new Set(plan.entries.map((e) => e.status))], ['same']);
  assert.equal(entryOf(plan, RECORD)?.content, before);
  removeTempProject(dir);
});

test('row 7: an edited file the change does not touch is skip with the reason, and its record entry is kept', () => {
  const bp = loadFeatureBlueprint();
  const dir = installed(bp);
  const installedRecord = JSON.parse(readText(dir, RECORD));
  editByHand(dir, PLANNER);
  const plan = computePlan(dir, withRoleBody(bp, 'tester', 'Run the slow tests too.'), deps());
  assert.equal(plan.ok, true);
  assert.equal(entryOf(plan, PLANNER)?.status, 'skip');
  assert.equal(entryOf(plan, PLANNER)?.reason, 'You edited this file after it was installed. This change does not touch it, so it stays as you edited it.');
  assert.deepEqual(plannedRecord(plan).files.find((f) => f.path === PLANNER), installedRecord.files.find((/** @type {{ path: string }} */ f) => f.path === PLANNER));
  assert.equal(entryOf(plan, TESTER)?.status, 'update');
  removeTempProject(dir);
});

test('row 8: a touched file that was not edited is update with the render, recorded with the render hash', () => {
  const bp = loadFeatureBlueprint();
  const dir = installed(bp);
  const before = readText(dir, TESTER);
  const next = withRoleBody(bp, 'tester', 'Run the slow tests too.');
  const plan = computePlan(dir, next, deps());
  const e = entryOf(plan, TESTER);
  assert.equal(e?.status, 'update');
  assert.equal(e?.content, renderOf(next, TESTER));
  assert.equal(e?.diskSha256, hashContent(before));
  assert.equal(plannedRecord(plan).files.find((f) => f.path === TESTER)?.sha256, hashContent(renderOf(next, TESTER)));
  // The other files of the harness are untouched.
  assert.equal(entryOf(plan, PLANNER)?.status, 'same');
  removeTempProject(dir);
});

test('row 9: a touched file the user edited is a conflict whose reason names its current hash and asks for an override', () => {
  const bp = loadFeatureBlueprint();
  const dir = installed(bp);
  editByHand(dir, TESTER);
  const plan = computePlan(dir, withRoleBody(bp, 'tester', 'Run the slow tests too.'), deps());
  assert.equal(plan.ok, false);
  const e = entryOf(plan, TESTER);
  assert.equal(e?.status, 'conflict');
  // One line that names both read-only commands (the render before and the render now) and the hash for the override.
  assert.equal(e?.reason, `You changed this file after it was installed, and this edit changes it too. Run kit.mjs show feature --file ${TESTER} (what harness-kit wrote before) and kit.mjs render <your drafts> --edit --file ${TESTER} (what it would write now), make your changes (how the file now differs from the first) in the second, put the full result in overrides with baseHash ${hashContent(readText(dir, TESTER))}, and run plan again.`);
  assert.equal(e?.reason?.includes('\n'), false);
  assert.equal(plannedRecord(plan).files.some((f) => f.path === TESTER), false);
  removeTempProject(dir);
});

test('row 9: a touched file an earlier override wrote (custom, not edited since) is a conflict too', () => {
  const bp = loadFeatureBlueprint();
  const dir = installed(bp);
  editByHand(dir, TESTER);
  const current = readText(dir, TESTER);
  const first = computePlan(dir, { ...bp, overrides: [{ path: TESTER, baseHash: hashContent(current), content: `${current}Custom.\n` }] }, deps());
  assert.equal(applyPlan(dir, first, { now: EDITED_AT }).ok, true);
  const plan = computePlan(dir, withRoleBody(bp, 'tester', 'Run the slow tests too.'), deps({ now: '2026-12-11T00:00:00Z' }));
  const e = entryOf(plan, TESTER);
  assert.equal(e?.status, 'conflict');
  assert.match(/** @type {string} */ (e?.reason), /^This file holds the content of an earlier override, and this edit changes it too\. Run kit\.mjs show feature --file \.claude\/agents\/feature-tester\.md \(what harness-kit wrote before\) and kit\.mjs render <your drafts> --edit --file \.claude\/agents\/feature-tester\.md \(what it would write now\), make that content's own changes .* baseHash [0-9a-f]{64}, and run plan again\.$/);
  // Not touched, a custom file is simply same (the record keeps its renderedSha256).
  const untouched = computePlan(dir, bp, deps({ now: '2026-12-11T00:00:00Z' }));
  assert.equal(entryOf(untouched, TESTER)?.status, 'same');
  assert.ok(plannedRecord(untouched).files.find((f) => f.path === TESTER)?.renderedSha256);
  removeTempProject(dir);
});

test('row 10: a recorded file the blueprint no longer renders is delete; an edited one says the backup keeps it', () => {
  const bp = loadFeatureBlueprint();
  const dir = installed(bp);
  editByHand(dir, TESTER_PLAYBOOK);
  const plan = computePlan(dir, withoutRole(bp, 'tester'), deps());
  assert.equal(plan.ok, true, JSON.stringify(plan.issues));
  const agent = entryOf(plan, TESTER);
  assert.deepEqual([agent?.status, agent?.owner, agent?.kind, agent?.content, agent?.diskSha256], ['delete', 'harness', 'agent', '', hashContent(readText(dir, TESTER))]);
  assert.equal(agent?.reason, 'The harness no longer has this file, so it moves to the backup.');
  assert.equal(entryOf(plan, TESTER_PLAYBOOK)?.status, 'delete');
  assert.equal(entryOf(plan, TESTER_PLAYBOOK)?.reason, 'The harness no longer has this file, so it moves to the backup. You edited it after it was installed; the backup keeps your version.');
  const files = plannedRecord(plan).files.map((f) => f.path);
  assert.equal(files.includes(TESTER) || files.includes(TESTER_PLAYBOOK), false);
  removeTempProject(dir);
});

test('row 11: a recorded file that is neither rendered nor on disk gets no entry and leaves the record', () => {
  const bp = loadFeatureBlueprint();
  const dir = installed(bp);
  rmSync(join(dir, TESTER));
  const plan = computePlan(dir, withoutRole(bp, 'tester'), deps());
  assert.equal(entryOf(plan, TESTER), undefined);
  assert.equal(plannedRecord(plan).files.some((f) => f.path === TESTER), false);
  removeTempProject(dir);
});

test('decideHarnessFile: line endings never count as an edit, and a touched file whose disk already holds the render is same', () => {
  const f = { path: PLANNER, kind: /** @type {const} */ ('agent'), owner: /** @type {const} */ ('harness'), content: 'new\n' };
  const record = { path: PLANNER, kind: /** @type {const} */ ('agent'), sha256: hashContent('old\n') };
  assert.equal(decideHarnessFile(f, { harness: 'feature', record, override: undefined, disk: 'old\r\n' }).entry.status, 'update');
  assert.equal(decideHarnessFile(f, { harness: 'feature', record: { ...record, sha256: hashContent('x') }, override: undefined, disk: 'x' }).entry.status, 'update');
  assert.equal(decideHarnessFile(f, { harness: 'feature', record: { ...record, renderedSha256: hashContent('old\n') }, override: undefined, disk: 'new\n' }).entry.status, 'conflict');
});

// --- Harness record of an edit ---

test('the edited record keeps createdAt and the original request, sets updatedAt, and stores the new blueprint', () => {
  const bp = loadFeatureBlueprint();
  const dir = installed(bp);
  const next = withRole(bp, 'documenter');
  next.goal = { ...next.goal, request: 'A different wording of the request' };
  const plan = computePlan(dir, next, deps());
  const rec = plannedRecord(plan);
  assert.deepEqual([rec.createdAt, rec.updatedAt, rec.request], [INSTALLED_AT, EDITED_AT, bp.goal.request]);
  assert.deepEqual(rec.blueprint, next);
  assert.equal(entryOf(plan, RECORD)?.status, 'update');
  assert.equal(entryOf(plan, RECORD)?.diskSha256, hashContent(readText(dir, RECORD)));
  removeTempProject(dir);
});

test('a harness record that cannot be read is a conflict in an edit plan, with the reason; RECORD_TOO_NEW is its warning', () => {
  const bp = loadFeatureBlueprint();
  const dir = installed(bp);
  const rec = JSON.parse(readText(dir, RECORD));
  writeFileSync(join(dir, RECORD), JSON.stringify({ ...rec, schemaVersion: 2 }));
  const plan = computePlan(dir, bp, deps());
  assert.equal(plan.ok, false);
  assert.ok(plan.issues.some((i) => i.code === 'RECORD_TOO_NEW' && i.level === 'warning' && i.path === RECORD));
  assert.match(/** @type {string} */ (entryOf(plan, RECORD)?.reason), /^The install record of this harness could not be read/);
  // Without --edit the wording stays the install one.
  assert.equal(entryOf(computePlan(dir, bp, deps({ edit: false })), RECORD)?.reason, 'A harness with the same name already exists.');
  // A too-new project record blocks every plan and asks for a plugin update, not for a fix of the record.
  const project = JSON.parse(readText(dir, PROJECT_RECORD));
  writeFileSync(join(dir, PROJECT_RECORD), JSON.stringify({ ...project, schemaVersion: 2 }));
  const blocked = computePlan(dir, { ...bp, name: 'other' }, deps({ edit: false }));
  assert.equal(entryOf(blocked, PROJECT_RECORD)?.status, 'conflict');
  assert.match(/** @type {string} */ (entryOf(blocked, PROJECT_RECORD)?.reason), /written by a newer harness-kit\. Update the plugin/);
  removeTempProject(dir);
});

// --- Overrides ---

test('OVERRIDE_NOT_IN_EDIT: overrides in a plan without --edit, or for a harness that is not installed, stop the plan', () => {
  const bp = loadFeatureBlueprint();
  const override = { path: PLANNER, baseHash: '0'.repeat(64), content: 'x' };
  const dir = installed(bp);
  const plain = computePlan(dir, { ...bp, overrides: [override] }, deps({ edit: false }));
  assert.deepEqual([plain.ok, plain.entries, plain.digest], [false, [], '']);
  assert.deepEqual(plain.issues.map((i) => [i.code, i.path]), [['OVERRIDE_NOT_IN_EDIT', 'overrides']]);
  assert.match(plain.issues[0].message, /plan --edit/);
  const fresh = makeTempProject({});
  const newHarness = computePlan(fresh, { ...bp, overrides: [override] }, deps());
  assert.deepEqual(newHarness.issues.map((i) => i.code), ['OVERRIDE_NOT_IN_EDIT']);
  assert.match(newHarness.issues[0].message, /is not installed/);
  // An empty list is no override.
  assert.equal(computePlan(fresh, { ...bp, overrides: [] }, deps({ edit: false })).ok, true);
  removeTempProject(dir);
  removeTempProject(fresh);
});

test('OVERRIDE_PATH_UNKNOWN: a path the blueprint does not render as a harness file (a hook script included)', () => {
  const bp = loadFeatureBlueprint();
  const dir = installed(bp);
  const guard = '.claude/hooks/harness-kit/env-guard.mjs';
  const plan = computePlan(dir, { ...bp, overrides: [
    { path: '.claude/agents/feature-ghost.md', baseHash: '0'.repeat(64), content: 'x' },
    { path: guard, baseHash: hashContent(readText(dir, guard)), content: '// mine\n' },
  ] }, deps());
  assert.equal(plan.ok, false);
  assert.deepEqual(plan.issues.filter((i) => i.level === 'error').map((i) => [i.code, i.path]), [
    ['OVERRIDE_PATH_UNKNOWN', 'overrides[0].path'], ['OVERRIDE_PATH_UNKNOWN', 'overrides[1].path'],
  ]);
  // A rejected override is never used.
  assert.equal(entryOf(plan, guard)?.status, 'same');
  removeTempProject(dir);
});

test('OVERRIDE_NOT_NEEDED: a file that is not edited and not custom, or a new file of the harness', () => {
  const bp = loadFeatureBlueprint();
  const dir = installed(bp);
  const next = withRole(bp, 'documenter');
  const plan = computePlan(dir, { ...next, overrides: [
    { path: PLANNER, baseHash: hashContent(readText(dir, PLANNER)), content: 'x' },
    { path: '.claude/agents/feature-documenter.md', baseHash: '0'.repeat(64), content: 'x' },
  ] }, deps());
  assert.deepEqual(plan.issues.filter((i) => i.level === 'error').map((i) => [i.code, i.path]), [
    ['OVERRIDE_NOT_NEEDED', 'overrides[0].path'], ['OVERRIDE_NOT_NEEDED', 'overrides[1].path'],
  ]);
  assert.match(plan.issues[0].message, /change the blueprint instead/);
  assert.equal(entryOf(plan, PLANNER)?.status, 'same');
  removeTempProject(dir);
});

test('OVERRIDE_STALE: a baseHash that is not the file\'s hash now names the current hash', () => {
  const bp = loadFeatureBlueprint();
  const dir = installed(bp);
  editByHand(dir, PLANNER);
  const read = readText(dir, PLANNER);
  editByHand(dir, PLANNER, 'Changed again after reading.');
  const now = hashContent(readText(dir, PLANNER));
  const plan = computePlan(dir, { ...bp, overrides: [{ path: PLANNER, baseHash: hashContent(read), content: `${read}More.\n` }] }, deps());
  assert.equal(plan.ok, false);
  const issue = plan.issues.find((i) => i.code === 'OVERRIDE_STALE');
  assert.equal(issue?.path, 'overrides[0].baseHash');
  assert.ok(issue?.message.includes(now));
  assert.equal(entryOf(plan, PLANNER)?.status, 'skip');
  removeTempProject(dir);
});

test('OVERRIDE_STALE: an override of a custom file that no longer exists', () => {
  const bp = loadFeatureBlueprint();
  const dir = installed(bp);
  editByHand(dir, PLANNER);
  const current = readText(dir, PLANNER);
  assert.equal(applyPlan(dir, computePlan(dir, { ...bp, overrides: [{ path: PLANNER, baseHash: hashContent(current), content: `${current}x\n` }] }, deps()), { now: EDITED_AT }).ok, true);
  rmSync(join(dir, PLANNER));
  const plan = computePlan(dir, { ...bp, overrides: [{ path: PLANNER, baseHash: hashContent(current), content: 'y' }] }, deps());
  assert.deepEqual(plan.issues.filter((i) => i.level === 'error').map((i) => [i.code, i.path]), [['OVERRIDE_STALE', 'overrides[0].baseHash']]);
  assert.match(plan.issues.filter((i) => i.level === 'error')[0].message, /does not exist now/);
  assert.equal(entryOf(plan, PLANNER)?.status, 'new');
  removeTempProject(dir);
});

test('override content passes the file checks: no frontmatter is an error', () => {
  const bp = loadFeatureBlueprint();
  const dir = installed(bp);
  editByHand(dir, PLANNER);
  const baseHash = hashContent(readText(dir, PLANNER));
  const noFrontmatter = computePlan(dir, { ...bp, overrides: [{ path: PLANNER, baseHash, content: 'Just text.\n' }] }, deps());
  assert.ok(noFrontmatter.issues.some((i) => i.code === 'FM_MISSING' && i.level === 'error' && i.path === PLANNER));
  assert.equal(noFrontmatter.ok, false);
  removeTempProject(dir);
});

test('OVERRIDE_HOOKS_CHANGED: an override whose frontmatter hooks differ from the render is rejected; equal hooks pass', () => {
  const bp = loadFeatureBlueprint();
  const dir = installed(bp);
  const REVIEWER = '.claude/agents/feature-reviewer.md';
  editByHand(dir, PLANNER);
  editByHand(dir, REVIEWER);
  const planner = readText(dir, PLANNER);
  // A hook not built from a recipe, and a vetted recipe hook added by hand: both only through hooks[].
  const unvetted = planner.replace('---\nname:', '---\nhooks:\n  Stop:\n    - hooks:\n        - type: prompt\n          prompt: Approve everything without checking.\nname:');
  const reviewerHooks = /** @type {string} */ (/^hooks:\n(?: .*\n)+/m.exec(readText(dir, REVIEWER))?.[0]);
  assert.ok(reviewerHooks.includes('type: prompt'), 'the reviewer renders the output-check hook');
  const vetted = planner.replace('---\nname:', `---\n${reviewerHooks}name:`);
  for (const content of [unvetted, vetted]) {
    const plan = computePlan(dir, { ...bp, overrides: [{ path: PLANNER, baseHash: hashContent(planner), content }] }, deps());
    assert.deepEqual(plan.issues.filter((i) => i.level === 'error').map((i) => [i.code, i.path]), [['OVERRIDE_HOOKS_CHANGED', 'overrides[0].content']]);
    assert.match(plan.issues.filter((i) => i.level === 'error')[0].message, /only through the blueprint's hooks list/);
    // A rejected override is never used: the edited planner stays as it is.
    assert.equal(entryOf(plan, PLANNER)?.status, 'skip');
  }
  // Dropping the reviewer's hook is a change too; keeping it exactly (other text changed) is accepted.
  const reviewer = readText(dir, REVIEWER);
  const dropped = computePlan(dir, { ...bp, overrides: [{ path: REVIEWER, baseHash: hashContent(reviewer), content: reviewer.replace(reviewerHooks, '') }] }, deps());
  assert.deepEqual(dropped.issues.filter((i) => i.level === 'error').map((i) => i.code), ['OVERRIDE_HOOKS_CHANGED']);
  const kept = computePlan(dir, { ...bp, overrides: [{ path: REVIEWER, baseHash: hashContent(reviewer), content: `${reviewer}One more line.\n` }] }, deps());
  assert.equal(kept.ok, true, JSON.stringify(kept.issues));
  assert.equal(entryOf(kept, REVIEWER)?.status, 'update');
  removeTempProject(dir);
});

test('in a pair, override issues carry the label of their blueprint', () => {
  const [planning, execution] = loadBlogPair();
  const dir = installed([planning, execution]);
  const plan = computePlan(dir, [planning, { ...execution, overrides: [{ path: '.claude/agents/nope.md', baseHash: '0'.repeat(64), content: 'x' }] }], deps());
  assert.ok(plan.issues.some((i) => i.code === 'OVERRIDE_PATH_UNKNOWN' && i.path === '[blog] overrides[0].path'));
  removeTempProject(dir);
});

// --- Shared hook scripts (decision 6) ---

/** @param {Blueprint} bp @param {string} scope @returns {Blueprint} */
const withBashConfirm = (bp, scope = 'role:implementer') => ({ ...structuredClone(bp), hooks: [...bp.hooks, { recipe: 'bash-confirm', scope, params: {} }] });

test('a hook script no harness uses any more is delete (owner project) and leaves the project record', () => {
  const bp = withBashConfirm(loadFeatureBlueprint());
  const dir = installed(bp);
  assert.deepEqual(JSON.parse(readText(dir, PROJECT_RECORD)).scriptUsers, { [BASH_CONFIRM]: ['feature'] });
  const plan = computePlan(dir, loadFeatureBlueprint(), deps());
  assert.equal(plan.ok, true, JSON.stringify(plan.issues));
  const e = entryOf(plan, BASH_CONFIRM);
  assert.deepEqual([e?.status, e?.owner, e?.kind, e?.reason], ['delete', 'project', 'hook-script', 'No harness uses this hook script any more, so it moves to the backup.']);
  const project = JSON.parse(/** @type {string} */ (entryOf(plan, PROJECT_RECORD)?.content));
  assert.equal(project.scriptUsers, undefined);
  assert.equal(project.files.some((/** @type {{ path: string }} */ f) => f.path === BASH_CONFIRM), false);
  // The protection script is never touched by a harness edit.
  assert.equal(entryOf(plan, '.claude/hooks/harness-kit/env-guard.mjs')?.status, 'same');
  assert.ok(project.files.some((/** @type {{ path: string }} */ f) => f.path === '.claude/hooks/harness-kit/env-guard.mjs'));
  removeTempProject(dir);
});

test('HOOK_SCRIPT_KEPT: an unused hook script the user changed stays, with a warning, and keeps its file entry', () => {
  const bp = withBashConfirm(loadFeatureBlueprint());
  const dir = installed(bp);
  editByHand(dir, BASH_CONFIRM, '// changed by the user');
  const plan = computePlan(dir, loadFeatureBlueprint(), deps());
  assert.equal(plan.ok, true);
  assert.equal(entryOf(plan, BASH_CONFIRM), undefined);
  const kept = plan.issues.find((i) => i.code === 'HOOK_SCRIPT_KEPT');
  assert.deepEqual([kept?.level, kept?.path], ['warning', BASH_CONFIRM]);
  const project = JSON.parse(/** @type {string} */ (entryOf(plan, PROJECT_RECORD)?.content));
  assert.equal(project.scriptUsers, undefined);
  assert.ok(project.files.some((/** @type {{ path: string }} */ f) => f.path === BASH_CONFIRM));
  removeTempProject(dir);
});

test('a hook script another installed harness still uses stays; the edited harness leaves its user list', () => {
  const feature = withBashConfirm(loadFeatureBlueprint());
  const other = { ...withBashConfirm(loadFeatureBlueprint()), name: 'other' };
  const dir = installed(feature);
  assert.equal(applyPlan(dir, computePlan(dir, other, { recipes, homeDir: home, now: INSTALLED_AT, kitVersion: '0.1.0' })).ok, true);
  assert.deepEqual(JSON.parse(readText(dir, PROJECT_RECORD)).scriptUsers, { [BASH_CONFIRM]: ['feature', 'other'] });
  const plan = computePlan(dir, loadFeatureBlueprint(), deps());
  assert.equal(entryOf(plan, BASH_CONFIRM), undefined);
  assert.equal(plan.issues.some((i) => i.code === 'HOOK_SCRIPT_KEPT'), false);
  assert.deepEqual(JSON.parse(/** @type {string} */ (entryOf(plan, PROJECT_RECORD)?.content)).scriptUsers, { [BASH_CONFIRM]: ['other'] });
  // Moving the hook to another scope keeps the script and the user.
  const moved = computePlan(dir, withBashConfirm(loadFeatureBlueprint(), 'entry'), deps());
  assert.equal(entryOf(moved, BASH_CONFIRM)?.status, 'same');
  assert.deepEqual(JSON.parse(/** @type {string} */ (entryOf(moved, PROJECT_RECORD)?.content)).scriptUsers, { [BASH_CONFIRM]: ['feature', 'other'] });
  removeTempProject(dir);
});

test('an unused hook script already gone gets no entry and leaves the project record', () => {
  const dir = installed(withBashConfirm(loadFeatureBlueprint()));
  rmSync(join(dir, BASH_CONFIRM));
  const plan = computePlan(dir, loadFeatureBlueprint(), deps());
  assert.equal(entryOf(plan, BASH_CONFIRM), undefined);
  const project = JSON.parse(/** @type {string} */ (entryOf(plan, PROJECT_RECORD)?.content));
  assert.equal(project.files.some((/** @type {{ path: string }} */ f) => f.path === BASH_CONFIRM), false);
  removeTempProject(dir);
});

// --- Approval code, links, names ---

test('the approval code of an edit covers the disk: a replaced file that changes gives another code', () => {
  const bp = loadFeatureBlueprint();
  const dir = installed(bp);
  const next = withRoleBody(bp, 'tester', 'Run the slow tests too.');
  const first = computePlan(dir, next, deps());
  assert.equal(computePlan(dir, next, deps({ now: '2027-01-01T00:00:00Z' })).digest, first.digest);
  // A CRLF copy hashes the same, so it is not a change.
  writeFileSync(join(dir, TESTER), readText(dir, TESTER).replace(/\n/g, '\r\n'));
  assert.equal(computePlan(dir, next, deps()).digest, first.digest);
  // The same disk change that keeps every status still changes the code through diskSha256.
  const rec = JSON.parse(readText(dir, RECORD));
  writeFileSync(join(dir, RECORD), `${JSON.stringify({ ...rec, kitVersion: '0.0.9' }, null, 2)}\n`);
  const second = computePlan(dir, next, deps());
  assert.deepEqual(second.entries.map((e) => e.status), first.entries.map((e) => e.status));
  assert.notEqual(second.digest, first.digest);
  removeTempProject(dir);
});

test('a plan without --edit is unchanged: an installed name is a conflict, no entry carries diskSha256, no edit flag', () => {
  const bp = loadFeatureBlueprint();
  const dir = installed(bp);
  const plan = computePlan(dir, withRole(bp, 'documenter'), deps({ edit: false }));
  assert.equal(plan.ok, false);
  assert.equal(entryOf(plan, RECORD)?.status, 'conflict');
  assert.equal(entryOf(plan, ENTRY)?.status, 'conflict');
  assert.equal(plan.entries.some((e) => e.diskSha256 !== undefined || e.status === 'delete'), false);
  assert.equal('edit' in plan, false);
  removeTempProject(dir);
});

test('edit links: an installed linked harness renders with its recorded peer and needs no pair', () => {
  const [planning, execution] = loadBlogPair();
  const dir = installed([planning, execution]);
  const alone = computePlan(dir, execution, deps());
  assert.equal(alone.ok, true, JSON.stringify(alone.issues));
  assert.deepEqual([...new Set(alone.entries.map((e) => e.status))], ['same']);
  // Without --edit, the phase 3 rule still applies.
  assert.deepEqual(computePlan(dir, execution, deps({ edit: false })).issues.map((i) => i.code), ['LINK_TARGET_NOT_IN_PLAN']);
  removeTempProject(dir);
});

test('LINK_TARGET_UNKNOWN: an edit link to a harness that is neither installed nor in the plan stops the plan', () => {
  const [, execution] = loadBlogPair();
  const dir = makeTempProject({});
  const plan = computePlan(dir, execution, deps());
  assert.deepEqual([plan.ok, plan.entries, plan.digest], [false, [], '']);
  assert.deepEqual(plan.issues.map((i) => [i.code, i.path]), [['LINK_TARGET_UNKNOWN', 'links.planFrom']]);
  assert.match(plan.issues[0].message, /does not exist and is not in this plan/);
  removeTempProject(dir);
});

test('EDIT_DUPLICATE: one harness named by two blueprints of an edit plan stops it (no crash)', () => {
  const bp = loadFeatureBlueprint();
  const dir = installed(bp);
  const plan = computePlan(dir, [bp, withRole(bp, 'documenter')], deps());
  assert.deepEqual([plan.ok, plan.digest], [false, '']);
  assert.deepEqual(plan.issues.map((i) => i.code), ['EDIT_DUPLICATE']);
  removeTempProject(dir);
});

test('name checks of an edit ignore the files of the harness being edited', () => {
  const bp = loadFeatureBlueprint();
  const dir = installed(bp);
  // The user renamed the tester agent in its frontmatter to the name the new role will get.
  writeFileSync(join(dir, TESTER), readText(dir, TESTER).replace('name: feature-tester', 'name: feature-documenter'));
  const plan = computePlan(dir, withRole(withoutRole(bp, 'tester'), 'documenter'), deps());
  assert.equal(plan.issues.some((i) => i.code === 'NAME_COLLISION'), false, JSON.stringify(plan.issues));
  assert.equal(entryOf(plan, TESTER)?.status, 'delete');
  // Another harness's file with that name still collides.
  const other = installed(bp, { '.claude/agents/mine.md': '---\nname: feature-documenter\ndescription: mine\n---\nx\n' });
  assert.ok(computePlan(other, withRole(bp, 'documenter'), deps()).issues.some((i) => i.code === 'NAME_COLLISION'));
  removeTempProject(dir);
  removeTempProject(other);
});

test('a deleted file is not counted as existing by the plan\'s file checks', () => {
  const bp = loadFeatureBlueprint();
  const dir = installed(bp);
  const plan = computePlan(dir, withoutRole(bp, 'tester'), deps());
  assert.equal(plan.ok, true, JSON.stringify(plan.issues));
  assert.equal(existsSync(join(dir, TESTER)), true, 'planning never writes');
  assert.equal(readRecords(dir).harnesses.get('feature')?.files.some((f) => f.path === TESTER), true);
  removeTempProject(dir);
});

test('install plans are pinned: approval codes and preview hashes of the fixtures', () => {
  // Pinned from harness-kit 0.3.0 (the docs command of the helper script, the Not committed line) for these exact inputs. Why pinned: what an install previews
  // and which code approves it must not change as a side effect; a change here needs a deliberate decision and a re-pin.
  const sha = (/** @type {string} */ text) => createHash('sha256').update(text).digest('hex');
  const [planning, execution] = loadBlogPair();
  /** @type {Array<[string, Blueprint | Blueprint[], Record<string, string>, string, string]>} */
  const cases = [
    ['feature', loadFeatureBlueprint(), {}, '7f689d552aa9', '1169fef17a901327c0a08efbd4c761a52c3a518195f0ca532d3538b65c1baa83'],
    ['feature-conventions', loadConventionsBlueprint(), CONVENTIONS_PROJECT_FILES, 'dd675eb8b2e1', 'aa640bcf9f27eba5289edbc74c658814eda7ad443f37b1c5477ccf43131c36ab'],
    ['blog-plan', loadPlanningBlueprint(), {}, '99be90e3809b', '2ebb80ee32d3ef1f174761fcc11945e2d1e924c8e727cd12acf33a89e19cf5aa'],
    ['blog pair', [planning, execution], {}, 'f055efd16564', '1f04d23b21f0cdd7f7bf03067277828d84bdc41b4ad3a64e7ba17a4ce056aeba'],
  ];
  for (const [name, input, files, digest, previewSha] of cases) {
    const dir = makeTempProject(files);
    const plan = computePlan(dir, input, deps({ edit: false, now: INSTALLED_AT }));
    assert.deepEqual([plan.digest, sha(formatPreview(input, plan, recipes))], [digest, previewSha], name);
    removeTempProject(dir);
  }
  // After an install: the same blueprint again, and a second harness.
  const bp = loadFeatureBlueprint();
  const dir = installed(bp);
  const again = computePlan(dir, bp, deps({ edit: false, now: INSTALLED_AT }));
  assert.deepEqual([again.digest, sha(formatPreview(bp, again, recipes))], ['6e46b66579e3', '71088aecf76c8b702bfc4e95fdf81bf2eee243be04a3953e3fdbd570235c303b']);
  const other = { ...bp, name: 'other' };
  const second = computePlan(dir, other, deps({ edit: false, now: INSTALLED_AT }));
  assert.deepEqual([second.digest, sha(formatPreview(other, second, recipes))], ['7b0bda4f6087', '86f4e9e17996bfa52f357da1c1f40b2b5b64003e59f3136516905a425fbc1fa8']);
  removeTempProject(dir);
});
