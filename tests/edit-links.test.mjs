// @ts-check
// Removal and links between installed harnesses (computePlan with deps.remove, and the edit-mode link checks): removing
// a whole harness (its files and record to the backup, script users updated, protection kept), the removal checks
// (HARNESS_NOT_FOUND, EDIT_DUPLICATE), and the links of the state after the plan (LINK_TARGET_UNKNOWN, LINK_NOT_MUTUAL,
// LINKED_PEER_NOT_IN_PLAN, LINK_FOLDERS_OVERLAP): linking and unlinking installed harnesses, a new planning harness for
// an installed execution harness, and a planning output folder change. Installs go through applyPlan like the CLI.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync, renameSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { computePlan } from '../scripts/lib/plan.mjs';
import { applyPlan } from '../scripts/lib/apply.mjs';
import { validateProject } from '../scripts/lib/validate.mjs';
import { loadRecipes } from '../scripts/lib/recipes.mjs';
import { hashContent } from '../scripts/lib/fsutil.mjs';
import { readRecords } from '../scripts/lib/records.mjs';
import {
  loadBlogPair, loadFeatureBlueprint, loadPlanningBlueprint, makeTempProject, readText, removeTempProject, withRole,
} from './helpers.mjs';

/** @typedef {import('../scripts/lib/types.mjs').Blueprint} Blueprint */
/** @typedef {import('../scripts/lib/types.mjs').PlanResult} PlanResult */

const recipes = loadRecipes(fileURLToPath(new URL('../recipes', import.meta.url)));
const INSTALLED_AT = '2026-12-09T00:00:00Z';
const EDITED_AT = '2026-12-10T08:30:00Z';
const home = makeTempProject({});
const PROJECT_RECORD = '.claude/harness-kit/_project.json';
const ENV_GUARD = '.claude/hooks/harness-kit/env-guard.mjs';
const BASH_CONFIRM = '.claude/hooks/harness-kit/bash-confirm.mjs';
const BLOG_ENTRY = '.claude/skills/blog/SKILL.md';
const BLOG_PLAN_ENTRY = '.claude/skills/blog-plan/SKILL.md';

/** @param {Record<string, unknown>} [over] */
const deps = (over = {}) => ({ recipes, homeDir: home, now: EDITED_AT, kitVersion: '0.1.0', edit: true, ...over });

/**
 * A temporary project with the blueprints installed one plan after another (each item: one blueprint or a pair).
 * @param {Array<Blueprint | Blueprint[]>} installs
 * @returns {string}
 */
function installed(...installs) {
  const dir = makeTempProject({});
  for (const bps of installs) {
    const plan = computePlan(dir, bps, { recipes, homeDir: home, now: INSTALLED_AT, kitVersion: '0.1.0' });
    assert.equal(plan.ok, true, JSON.stringify(plan.issues));
    assert.equal(applyPlan(dir, plan).ok, true);
  }
  return dir;
}

/** @param {PlanResult} plan @param {string} p */
const entryOf = (plan, p) => plan.entries.find((e) => e.path === p);
/** @param {PlanResult} plan @returns {string[]} the codes of the errors */
const errorCodes = (plan) => plan.issues.filter((i) => i.level === 'error').map((i) => i.code);
/** @param {Blueprint} bp @param {import('../scripts/lib/types.mjs').BlueprintLinks | null} links @returns {Blueprint} */
const withLinks = (bp, links) => {
  const copy = structuredClone(bp);
  if (links === null) delete copy.links;
  else copy.links = links;
  return copy;
};
/** @param {Blueprint} bp @param {string} scope @returns {Blueprint} */
const withBashConfirm = (bp, scope = 'role:implementer') => ({ ...structuredClone(bp), hooks: [...bp.hooks, { recipe: 'bash-confirm', scope, params: {} }] });

// --- Removing a whole harness ---

test('removing an unlinked harness: every file and its record are delete with the reason, the protection stays', () => {
  const feature = loadFeatureBlueprint();
  const dir = installed(feature);
  const recorded = JSON.parse(readText(dir, '.claude/harness-kit/feature.json')).files.map((/** @type {{ path: string }} */ f) => f.path);
  const plan = computePlan(dir, [], deps({ remove: ['feature'] }));
  assert.equal(plan.ok, true, JSON.stringify(plan.issues));
  assert.equal(plan.edit, true);
  const deleted = plan.entries.filter((e) => e.status === 'delete');
  assert.deepEqual(deleted.map((e) => e.path).sort(), [...recorded, '.claude/harness-kit/feature.json'].sort());
  for (const e of deleted) {
    assert.equal(e.owner, 'harness');
    assert.equal(e.diskSha256, hashContent(readText(dir, e.path)));
    assert.equal(e.reason, e.kind === 'record'
      ? "The harness 'feature' is removed, so its install record moves to the backup."
      : "The harness 'feature' is removed, so this file moves to the backup.");
  }
  // The record entry comes after the files, right before the project record, which stays as it is.
  assert.deepEqual(plan.entries.slice(-2).map((e) => [e.path, e.status]), [['.claude/harness-kit/feature.json', 'delete'], [PROJECT_RECORD, 'same']]);
  assert.equal(entryOf(plan, ENV_GUARD), undefined);
  assert.equal(plan.settings, null);
  assert.deepEqual(plan.editContext?.removed, [{ name: 'feature', kind: 'execution', files: recorded.length }]);

  const result = applyPlan(dir, plan, { now: EDITED_AT });
  assert.equal(result.ok, true, JSON.stringify(result.issues));
  for (const p of [...recorded, '.claude/harness-kit/feature.json']) {
    assert.equal(existsSync(join(dir, p)), false, p);
    assert.equal(existsSync(join(dir, '.claude/harness-kit/backups/20261210-083000', p.slice('.claude/'.length))), true, p);
  }
  // Empty skill folders go too; the protection (settings and env-guard) and the project record stay.
  assert.equal(existsSync(join(dir, '.claude/skills/feature')), false);
  for (const p of [ENV_GUARD, PROJECT_RECORD, '.claude/settings.json']) assert.equal(existsSync(join(dir, p)), true, p);
  assert.equal(readRecords(dir).harnesses.size, 0);
  assert.equal(JSON.parse(readText(dir, PROJECT_RECORD)).envProtection.enabled, true);
  assert.deepEqual(validateProject(dir, undefined, { recipes }), []);
  removeTempProject(dir);
});

test('a removed file the user edited says the backup keeps it; a file already gone gets no entry', () => {
  const dir = installed(loadFeatureBlueprint());
  const planner = '.claude/agents/feature-planner.md';
  writeFileSync(join(dir, planner), `${readText(dir, planner)}\nMine.\n`);
  const tester = '.claude/agents/feature-tester.md';
  writeFileSync(join(dir, tester), '');
  renameSync(join(dir, tester), join(dir, 'moved-away.md'));
  const plan = computePlan(dir, [], deps({ remove: ['feature'] }));
  assert.equal(plan.ok, true, JSON.stringify(plan.issues));
  assert.equal(entryOf(plan, planner)?.reason, "The harness 'feature' is removed, so this file moves to the backup. You edited it after it was installed; the backup keeps your version.");
  assert.equal(entryOf(plan, tester), undefined);
  assert.equal(plan.editContext?.removed[0].files, 10);
  removeTempProject(dir);
});

test('removal updates the script users: a script another harness uses stays, the last user takes it to the backup', () => {
  const feature = withBashConfirm(loadFeatureBlueprint());
  const other = { ...withBashConfirm(loadFeatureBlueprint()), name: 'other' };
  const dir = installed(feature, other);
  const first = computePlan(dir, [], deps({ remove: ['feature'] }));
  assert.equal(first.ok, true, JSON.stringify(first.issues));
  assert.equal(entryOf(first, BASH_CONFIRM), undefined);
  assert.deepEqual(JSON.parse(/** @type {string} */ (entryOf(first, PROJECT_RECORD)?.content)).scriptUsers, { [BASH_CONFIRM]: ['other'] });
  // Both removed: no harness uses the script any more.
  const both = computePlan(dir, [], deps({ remove: ['feature', 'other'] }));
  assert.equal(both.ok, true, JSON.stringify(both.issues));
  assert.equal(entryOf(both, BASH_CONFIRM)?.status, 'delete');
  const project = JSON.parse(/** @type {string} */ (entryOf(both, PROJECT_RECORD)?.content));
  assert.equal(project.scriptUsers, undefined);
  assert.equal(project.files.some((/** @type {{ path: string }} */ f) => f.path === BASH_CONFIRM), false);
  assert.ok(project.files.some((/** @type {{ path: string }} */ f) => f.path === ENV_GUARD), 'the protection script stays recorded');
  assert.equal(applyPlan(dir, both, { now: EDITED_AT }).ok, true);
  assert.equal(existsSync(join(dir, BASH_CONFIRM)), false);
  assert.equal(existsSync(join(dir, ENV_GUARD)), true);
  removeTempProject(dir);
});

test('HARNESS_NOT_FOUND: --remove of a harness that is not installed names the installed ones; an unreadable record says so', () => {
  const dir = installed(loadFeatureBlueprint());
  const plan = computePlan(dir, [], deps({ remove: ['nope'] }));
  assert.deepEqual([plan.ok, plan.digest], [false, '']);
  assert.deepEqual(plan.issues.map((i) => [i.code, i.message]), [
    ['HARNESS_NOT_FOUND', "--remove names 'nope', but no harness of that name is installed in this project. Installed harnesses: feature."],
  ]);
  writeFileSync(join(dir, '.claude/harness-kit/feature.json'), '{ broken');
  const broken = computePlan(dir, [], deps({ remove: ['feature'] }));
  assert.deepEqual(broken.issues.map((i) => i.code), ['HARNESS_NOT_FOUND']);
  assert.match(broken.issues[0].message, /^The install record of 'feature' could not be read \(The install record could not be parsed \(JSON error\)/);
  removeTempProject(dir);
});

test('EDIT_DUPLICATE: a harness removed twice, or removed and given as a blueprint, stops the plan', () => {
  const feature = loadFeatureBlueprint();
  const dir = installed(feature);
  const twice = computePlan(dir, [], deps({ remove: ['feature', 'feature', 'feature'] }));
  assert.deepEqual(twice.issues.map((i) => [i.code, i.message]), [['EDIT_DUPLICATE', "The harness 'feature' is given more than once with --remove. Name each harness once."]]);
  const both = computePlan(dir, [feature], deps({ remove: ['feature'] }));
  assert.deepEqual([both.ok, both.digest], [false, '']);
  assert.deepEqual(both.issues.map((i) => i.code), ['EDIT_DUPLICATE']);
  assert.match(both.issues[0].message, /both removed \(--remove\) and given as a blueprint/);
  removeTempProject(dir);
});

test('PROJECT_BASELINE_MISMATCH: the blueprints of an edit plan must ask for the same project protection, whatever their order', () => {
  const dir = installed(loadFeatureBlueprint());
  const feature = loadFeatureBlueprint();
  const planning = loadPlanningBlueprint();
  planning.projectBaseline = { envProtection: true, envExceptions: ['.env.sample'] };
  const noProtection = { ...loadPlanningBlueprint(), name: 'notes-plan', outputsDir: 'docs/notes-plan', projectBaseline: { envProtection: false, envExceptions: [] } };
  const plan = computePlan(dir, [feature, planning, noProtection], deps());
  assert.deepEqual([plan.ok, plan.digest], [false, '']);
  assert.deepEqual(plan.issues.map((i) => [i.level, i.code, i.path, i.message]), [[
    'error', 'PROJECT_BASELINE_MISMATCH', undefined,
    "The projectBaseline of 'blog-plan', 'notes-plan' differs from the projectBaseline of 'feature'. The project protection is shared by every harness, so give every blueprint of the plan the same projectBaseline.",
  ]]);
  // The other order gives the same refusal (named from its first blueprint), so the result never depends on it.
  assert.deepEqual(computePlan(dir, [planning, feature], deps()).issues.map((i) => i.code), ['PROJECT_BASELINE_MISMATCH']);
  // Equal baselines plan as before; an install pair keeps its own rule (PAIR_INVALID).
  assert.equal(computePlan(dir, [feature, loadPlanningBlueprint()], deps()).ok, true);
  const fresh = makeTempProject({});
  const pairCodes = computePlan(fresh, [feature, planning], deps({ edit: false })).issues.map((i) => i.code);
  assert.ok(pairCodes.includes('PAIR_INVALID') && !pairCodes.includes('PROJECT_BASELINE_MISMATCH'), pairCodes.join());
  removeTempProject(fresh);
  removeTempProject(dir);
});

test('a removal makes an edit plan even without deps.edit; an edit with neither blueprint nor removal is a programming error', () => {
  const dir = installed(loadFeatureBlueprint());
  assert.equal(computePlan(dir, [], deps({ edit: false, remove: ['feature'] })).edit, true);
  assert.throws(() => computePlan(dir, [], deps()), /needs a blueprint or a harness to remove/);
  // Without edit, an empty list stays the phase 3 PAIR_INVALID.
  assert.deepEqual(computePlan(dir, [], deps({ edit: false })).issues.map((i) => i.code), ['PAIR_INVALID']);
  removeTempProject(dir);
});

test('a removed harness\'s record that is not stored under its name is a conflict, never another file deleted', () => {
  const dir = installed(loadFeatureBlueprint());
  renameSync(join(dir, '.claude/harness-kit/feature.json'), join(dir, '.claude/harness-kit/renamed.json'));
  const plan = computePlan(dir, [], deps({ remove: ['feature'] }));
  assert.equal(plan.ok, false);
  const e = entryOf(plan, '.claude/harness-kit/feature.json');
  assert.equal(e?.status, 'conflict');
  assert.match(/** @type {string} */ (e?.reason), /is not stored at \.claude\/harness-kit\/feature\.json/);
  assert.equal(entryOf(plan, '.claude/harness-kit/renamed.json'), undefined);
  removeTempProject(dir);
});

test('name checks ignore the files a removal deletes: a new harness may take a name a removed file had', () => {
  const dir = installed(loadFeatureBlueprint());
  // The user renamed the feature tester in its frontmatter to the agent name the new harness installs.
  const tester = '.claude/agents/feature-tester.md';
  writeFileSync(join(dir, tester), readText(dir, tester).replace('name: feature-tester', 'name: blog-plan-analyst'));
  const planning = loadPlanningBlueprint();
  assert.ok(computePlan(dir, planning, deps()).issues.some((i) => i.code === 'NAME_COLLISION'), 'without the removal it collides');
  const plan = computePlan(dir, [planning], deps({ remove: ['feature'] }));
  assert.equal(plan.issues.some((i) => i.code === 'NAME_COLLISION'), false, JSON.stringify(plan.issues));
  assert.equal(entryOf(plan, tester)?.status, 'delete');
  removeTempProject(dir);
});

// --- Pairs: removing one side ---

test('removing one side of a pair needs the other side\'s blueprint without the link (completion criterion 4)', () => {
  const [planning, execution] = loadBlogPair();
  const dir = installed([planning, execution]);
  // Without the planning blueprint: the planning harness would announce a removed /blog.
  const alone = computePlan(dir, [], deps({ remove: ['blog'] }));
  assert.deepEqual([alone.ok, alone.digest], [false, '']);
  assert.deepEqual(alone.issues.map((i) => [i.code, i.path]), [['LINKED_PEER_NOT_IN_PLAN', undefined]]);
  assert.equal(alone.issues[0].message, "The installed harness 'blog-plan' links to 'blog' (links.feeds), which this plan removes. To keep 'blog-plan' working, add the blueprint of 'blog-plan' to this plan (kit.mjs show blog-plan prints its current one) without that link, or do not remove 'blog'.");
  // With it, but still linking: the link names a harness the plan removes.
  const stillLinked = computePlan(dir, [planning], deps({ remove: ['blog'] }));
  assert.deepEqual(stillLinked.issues.map((i) => [i.code, i.path]), [['LINK_TARGET_UNKNOWN', 'links.feeds[0]']]);
  assert.match(stillLinked.issues[0].message, /links to 'blog', which this plan removes/);
  // With it and unlinked: passes; the planning entry no longer announces /blog, the protection stays.
  const plan = computePlan(dir, [withLinks(planning, null)], deps({ remove: ['blog'] }));
  assert.equal(plan.ok, true, JSON.stringify(plan.issues));
  assert.equal(entryOf(plan, BLOG_PLAN_ENTRY)?.status, 'update');
  assert.equal(entryOf(plan, BLOG_ENTRY)?.status, 'delete');
  assert.equal(entryOf(plan, ENV_GUARD)?.status, 'same');
  assert.equal(plan.settings, null);
  assert.equal(applyPlan(dir, plan, { now: EDITED_AT }).ok, true);
  assert.doesNotMatch(readText(dir, BLOG_PLAN_ENTRY), /\/blog\b(?!-)/);
  assert.deepEqual([...readRecords(dir).harnesses.keys()], ['blog-plan']);
  assert.deepEqual(validateProject(dir, undefined, { recipes }).filter((i) => i.level === 'error'), []);
  removeTempProject(dir);
});

test('removing both sides of a pair needs no blueprint', () => {
  const dir = installed(loadBlogPair());
  const plan = computePlan(dir, [], deps({ remove: ['blog', 'blog-plan'] }));
  assert.equal(plan.ok, true, JSON.stringify(plan.issues));
  assert.deepEqual(plan.editContext?.removed.map((r) => [r.name, r.kind]), [['blog', 'execution'], ['blog-plan', 'planning']]);
  removeTempProject(dir);
});

// --- Linking and unlinking installed harnesses ---

test('linking two installed harnesses: one side alone is LINK_NOT_MUTUAL saying what to change on the other; both pass', () => {
  const dir = installed(loadFeatureBlueprint(), loadPlanningBlueprint());
  const planning = withLinks(loadPlanningBlueprint(), { feeds: ['feature'] });
  const execution = withLinks(loadFeatureBlueprint(), { planFrom: 'blog-plan' });
  const planningOnly = computePlan(dir, planning, deps());
  assert.deepEqual([planningOnly.ok, planningOnly.digest], [false, '']);
  assert.deepEqual(planningOnly.issues.map((i) => [i.code, i.path]), [['LINK_NOT_MUTUAL', 'links.feeds[0]']]);
  assert.equal(planningOnly.issues[0].message, `'links.feeds[0]' of 'blog-plan' links to the installed harness 'feature', but 'feature' does not link back: its links.planFrom does not name 'blog-plan'. To link them, add the blueprint of 'feature' to this plan (kit.mjs show feature prints it) and set links.planFrom to "blog-plan" there; otherwise remove the link from 'blog-plan'.`);
  const executionOnly = computePlan(dir, execution, deps());
  assert.deepEqual(executionOnly.issues.map((i) => [i.code, i.path]), [['LINK_NOT_MUTUAL', 'links.planFrom']]);
  assert.match(executionOnly.issues[0].message, /add "feature" to links\.feeds there/);
  // Both in the plan, the execution side still not linking back: the fix is in the other blueprint of the plan.
  const halfPair = computePlan(dir, [planning, loadFeatureBlueprint()], deps());
  assert.deepEqual(halfPair.issues.map((i) => [i.code, i.path]), [['LINK_NOT_MUTUAL', '[blog-plan] links.feeds[0]']]);
  assert.match(halfPair.issues[0].message, /its links\.planFrom in this plan does not name 'blog-plan'\. To link them, set links\.planFrom to "blog-plan" in the blueprint of 'feature'/);

  const plan = computePlan(dir, [planning, execution], deps());
  assert.equal(plan.ok, true, JSON.stringify(plan.issues));
  assert.equal(entryOf(plan, '.claude/skills/feature/SKILL.md')?.status, 'update');
  assert.equal(entryOf(plan, BLOG_PLAN_ENTRY)?.status, 'update');
  assert.equal(applyPlan(dir, plan, { now: EDITED_AT }).ok, true);
  assert.match(readText(dir, '.claude/skills/feature/SKILL.md'), /## Plan handoff \(generated by harness-kit\)/);
  assert.match(readText(dir, BLOG_PLAN_ENTRY), /`\/feature` builds from it/);
  assert.deepEqual(validateProject(dir, undefined, { recipes }).filter((i) => i.code.startsWith('LINK_')), []);
  removeTempProject(dir);
});

test('unlinking an installed pair: one side alone is LINKED_PEER_NOT_IN_PLAN naming the other; both pass', () => {
  const [planning, execution] = loadBlogPair();
  const dir = installed([planning, execution]);
  const planningOnly = computePlan(dir, withLinks(planning, null), deps());
  assert.deepEqual(planningOnly.issues.map((i) => i.code), ['LINKED_PEER_NOT_IN_PLAN']);
  assert.equal(planningOnly.issues[0].message, `The installed harness 'blog' links to 'blog-plan' (links.planFrom), but the blueprint of 'blog-plan' in this plan no longer links back (its links.feeds does not name 'blog'). Add the blueprint of 'blog' to this plan (kit.mjs show blog prints its current one) without that link, or keep the link in the blueprint of 'blog-plan' (add "blog" to links.feeds).`);
  const executionOnly = computePlan(dir, withLinks(execution, null), deps());
  assert.deepEqual(executionOnly.issues.map((i) => i.code), ['LINKED_PEER_NOT_IN_PLAN']);
  assert.match(executionOnly.issues[0].message, /^The installed harness 'blog-plan' links to 'blog' \(links\.feeds\), but the blueprint of 'blog' in this plan no longer links back \(its links\.planFrom does not name 'blog-plan'\)/);

  const plan = computePlan(dir, [withLinks(planning, null), withLinks(execution, null)], deps());
  assert.equal(plan.ok, true, JSON.stringify(plan.issues));
  assert.equal(applyPlan(dir, plan, { now: EDITED_AT }).ok, true);
  assert.doesNotMatch(readText(dir, BLOG_ENTRY), /Plan handoff/);
  assert.doesNotMatch(readText(dir, BLOG_PLAN_ENTRY), /After the handoff/);
  assert.deepEqual(validateProject(dir, undefined, { recipes }).filter((i) => i.code.startsWith('LINK_')), []);
  removeTempProject(dir);
});

test('a kind change of a linked harness: the plan side is LINK_NOT_MUTUAL, the installed side LINKED_PEER_NOT_IN_PLAN', () => {
  const dir = installed(loadFeatureBlueprint(), loadPlanningBlueprint());
  // An execution blueprint whose planFrom names an execution harness.
  const wrong = withLinks({ ...loadFeatureBlueprint(), name: 'other', workDir: 'work/other' }, { planFrom: 'feature' });
  const plan = computePlan(dir, wrong, deps());
  assert.deepEqual(plan.issues.map((i) => [i.code, i.path]), [['LINK_NOT_MUTUAL', 'links.planFrom']]);
  assert.equal(plan.issues[0].message, "'links.planFrom' of 'other' links to 'feature', which is installed as an execution harness, but links.planFrom must name a planning harness. Change or remove the link of 'other'.");
  removeTempProject(dir);

  const [planning, execution] = loadBlogPair();
  const pair = installed([planning, execution]);
  // The planning harness becomes an execution harness: the installed blog can no longer build from it.
  const { interview: _interview, outputsDir: _outputsDir, links: _links, ...rest } = structuredClone(planning);
  const stages = ['spec', 'build', 'build', 'verify'];
  const flow = rest.flow.map((f, i) => ({ ...f, stage: stages[i] }));
  const asExecution = /** @type {Blueprint} */ ({ ...rest, flow, kind: 'execution', workDir: 'work/blog-plan' });
  const changed = computePlan(pair, asExecution, deps());
  assert.ok(changed.issues.some((i) => i.code === 'LINKED_PEER_NOT_IN_PLAN' && /makes it an execution harness, and links\.planFrom must name a planning harness/.test(i.message)), JSON.stringify(changed.issues));
  removeTempProject(pair);
});

// --- A new planning harness for an installed execution harness ---

test('a new planning harness linked to an installed execution harness needs that harness\'s blueprint with planFrom', () => {
  const dir = installed(loadFeatureBlueprint());
  const planning = withLinks({ ...loadPlanningBlueprint(), name: 'feature-plan', outputsDir: 'docs/feature-plan' }, { feeds: ['feature'] });
  const alone = computePlan(dir, planning, deps());
  assert.deepEqual(alone.issues.map((i) => [i.code, i.path]), [['LINK_NOT_MUTUAL', 'links.feeds[0]']]);
  const execution = withLinks(loadFeatureBlueprint(), { planFrom: 'feature-plan' });
  const plan = computePlan(dir, [planning, execution], deps());
  assert.equal(plan.ok, true, JSON.stringify(plan.issues));
  // The planning harness is new, the execution harness is updated in place (its entry and agents get the handoff).
  assert.equal(entryOf(plan, '.claude/harness-kit/feature-plan.json')?.status, 'new');
  assert.equal(entryOf(plan, '.claude/skills/feature/SKILL.md')?.status, 'update');
  assert.equal(entryOf(plan, '.claude/agents/feature-planner.md')?.status, 'update');
  assert.equal(applyPlan(dir, plan, { now: EDITED_AT }).ok, true);
  assert.match(readText(dir, '.claude/skills/feature/SKILL.md'), /docs\/feature-plan\/\*\/handoff\.md/);
  assert.deepEqual(validateProject(dir, undefined, { recipes }).filter((i) => i.level === 'error' || i.code.startsWith('LINK_')), []);
  removeTempProject(dir);
});

test('LINK_FOLDERS_OVERLAP: linked harnesses with the same or nested output folders, compared by segments and case', () => {
  const dir = installed(loadFeatureBlueprint());
  const execution = withLinks(loadFeatureBlueprint(), { planFrom: 'feature-plan' });
  for (const outputsDir of ['.work/sdd', '.Work/SDD/plans', '.work']) {
    const planning = withLinks({ ...loadPlanningBlueprint(), name: 'feature-plan', outputsDir }, { feeds: ['feature'] });
    const plan = computePlan(dir, [planning, execution], deps());
    assert.deepEqual([plan.ok, plan.digest], [false, ''], outputsDir);
    assert.deepEqual(plan.issues.map((i) => [i.code, i.path]), [['LINK_FOLDERS_OVERLAP', undefined]], outputsDir);
    assert.equal(plan.issues[0].message, `The output folders of the linked harnesses 'feature-plan' and 'feature' overlap: '${outputsDir}' (outputsDir of 'feature-plan') and '.work/sdd' (workDir of 'feature'). Give each harness its own folder, neither inside the other, such as .work/plan for the planning harness and .work/sdd for the execution harness.`);
  }
  // A sibling folder with a shared prefix does not overlap.
  const sibling = withLinks({ ...loadPlanningBlueprint(), name: 'feature-plan', outputsDir: '.work/sdd-plan' }, { feeds: ['feature'] });
  assert.equal(computePlan(dir, [sibling, execution], deps()).ok, true);
  removeTempProject(dir);
});

test('LINK_FOLDERS_OVERLAP also holds between a plan blueprint and an installed harness it stays linked to', () => {
  const [planning, execution] = loadBlogPair();
  const dir = installed([planning, execution]);
  // The execution harness moves into the planning harness's folder while the installed planning harness stays as it is.
  const plan = computePlan(dir, { ...structuredClone(execution), workDir: '.work/plan/written' }, deps());
  assert.deepEqual(plan.issues.map((i) => i.code), ['LINK_FOLDERS_OVERLAP']);
  removeTempProject(dir);
});

// --- An installed harness whose files change with the plan ---

test('a planning output folder change needs the execution side in the plan: its link sections name that folder', () => {
  const [planning, execution] = loadBlogPair();
  const dir = installed([planning, execution]);
  const moved = { ...structuredClone(planning), outputsDir: 'docs/plans' };
  const alone = computePlan(dir, moved, deps());
  assert.deepEqual([alone.ok, alone.digest], [false, '']);
  assert.deepEqual(alone.issues.map((i) => i.code), ['LINKED_PEER_NOT_IN_PLAN']);
  assert.equal(alone.issues[0].message, "The installed harness 'blog' is not in this plan, but its files would change: their link sections name 'blog-plan', and the blueprint of 'blog-plan' in this plan changes what they say (such as its output folder). Add the blueprint of 'blog' to this plan (kit.mjs show blog prints its current one), even unchanged, so its files are planned with it.");
  // With the unchanged execution blueprint: its entry and agents are updated to the new folder.
  const plan = computePlan(dir, [moved, execution], deps());
  assert.equal(plan.ok, true, JSON.stringify(plan.issues));
  assert.equal(entryOf(plan, BLOG_ENTRY)?.status, 'update');
  assert.match(/** @type {string} */ (entryOf(plan, BLOG_ENTRY)?.content), /docs\/plans\/\*\/handoff\.md/);
  removeTempProject(dir);
});

test('a change of a linked harness that its peer\'s files do not show needs no peer in the plan', () => {
  const [planning, execution] = loadBlogPair();
  const dir = installed([planning, execution]);
  // A new interview question changes only the planning harness's own files.
  const asked = structuredClone(planning);
  asked.interview = [...(asked.interview ?? []), 'Who reviews the post before it is published?'];
  const plan = computePlan(dir, asked, deps());
  assert.equal(plan.ok, true, JSON.stringify(plan.issues));
  assert.deepEqual(plan.entries.filter((e) => e.path.includes('/blog/') || e.path.includes('blog-writer') || e.path.includes('blog-editor')), []);
  // And the execution side alone: the planning harness's after-the-handoff section only names /blog.
  const moved = { ...structuredClone(execution), workDir: 'work/posts' };
  assert.equal(computePlan(dir, moved, deps()).ok, true);
  removeTempProject(dir);
});

test('an installed harness whose record holds no valid blueprint cannot be checked, so it must be in the plan', () => {
  const [planning, execution] = loadBlogPair();
  const dir = installed([planning, execution]);
  const record = JSON.parse(readText(dir, '.claude/harness-kit/blog.json'));
  record.blueprint.roles = 'broken';
  writeFileSync(join(dir, '.claude/harness-kit/blog.json'), `${JSON.stringify(record, null, 2)}\n`);
  const plan = computePlan(dir, { ...structuredClone(planning), outputsDir: 'docs/plans' }, deps());
  // Both ends say so: the plan's link cannot be checked against it, and it cannot be checked against the plan.
  assert.deepEqual(plan.issues.map((i) => [i.code, i.path]), [['LINK_TARGET_UNKNOWN', 'links.feeds[0]'], ['LINKED_PEER_NOT_IN_PLAN', undefined]]);
  assert.match(plan.issues[1].message, /the install record of 'blog' does not hold a valid blueprint/);
  // With a valid blueprint of blog in the plan, both are resolved.
  assert.equal(computePlan(dir, [{ ...structuredClone(planning), outputsDir: 'docs/plans' }, execution], deps()).ok, true);
  removeTempProject(dir);
});

test('links among installed harnesses the plan does not touch are not reported (validate covers them)', () => {
  const [planning, execution] = loadBlogPair();
  const dir = installed([planning, execution], loadFeatureBlueprint());
  // An older inconsistency: blog no longer links back, by hand.
  const record = JSON.parse(readText(dir, '.claude/harness-kit/blog.json'));
  delete record.blueprint.links;
  writeFileSync(join(dir, '.claude/harness-kit/blog.json'), `${JSON.stringify(record, null, 2)}\n`);
  assert.ok(validateProject(dir).some((i) => i.code === 'LINK_ONE_SIDED'));
  const feature = loadFeatureBlueprint();
  feature.roles[0].body += '\nName the risks too.\n';
  const plan = computePlan(dir, feature, deps());
  assert.equal(plan.ok, true, JSON.stringify(plan.issues));
  removeTempProject(dir);
});

test('several blueprints and a removal in one plan: issue paths carry the blueprint labels', () => {
  const [planning, execution] = loadBlogPair();
  const dir = installed([planning, execution], loadFeatureBlueprint());
  const broken = withLinks(loadFeatureBlueprint(), { planFrom: 'nope' });
  const plan = computePlan(dir, [withLinks(planning, null), broken], deps({ remove: ['blog'] }));
  assert.deepEqual(plan.issues.map((i) => [i.code, i.path]), [['LINK_TARGET_UNKNOWN', '[feature] links.planFrom']]);
  const good = computePlan(dir, [withLinks(planning, null), loadFeatureBlueprint()], deps({ remove: ['blog'] }));
  assert.equal(good.ok, true, JSON.stringify(good.issues));
  removeTempProject(dir);
});

test('a removal plan\'s approval code covers the disk: a removed file that changes gives another code', () => {
  const dir = installed(loadFeatureBlueprint());
  const first = computePlan(dir, [], deps({ remove: ['feature'] }));
  const planner = '.claude/agents/feature-planner.md';
  writeFileSync(join(dir, planner), `${readText(dir, planner)}\nMine.\n`);
  const second = computePlan(dir, [], deps({ remove: ['feature'] }));
  assert.notEqual(second.digest, first.digest);
  // apply refuses the first plan: the file changed after it was made.
  const refused = applyPlan(dir, first, { now: EDITED_AT });
  assert.deepEqual([refused.ok, refused.issues.map((i) => i.code)], [false, ['APPLY_DISK_CHANGED']]);
  assert.equal(readFileSync(join(dir, planner), 'utf8').endsWith('Mine.\n'), true);
  removeTempProject(dir);
});

test('a removed harness\'s file that a new harness of the plan renders at the same path is never deleted and written', () => {
  // 'feature' role 'ab-cd' and 'feature-ab' role 'cd' both name the agent feature-ab-cd.
  const dir = installed(withRole(loadFeatureBlueprint(), 'ab-cd'));
  const agent = '.claude/agents/feature-ab-cd.md';
  const next = { ...withRole(loadFeatureBlueprint(), 'cd'), name: 'feature-ab', workDir: 'work/feature-ab' };
  const plan = computePlan(dir, [next], deps({ remove: ['feature'] }));
  assert.equal(plan.ok, false);
  assert.deepEqual(plan.entries.filter((e) => e.path === agent).map((e) => [e.status, e.reason]), [['conflict', 'This file already exists. Change the harness name or role id.']]);
  // Every other file of the removed harness is still deleted.
  assert.equal(entryOf(plan, '.claude/agents/feature-planner.md')?.status, 'delete');
  removeTempProject(dir);
});
