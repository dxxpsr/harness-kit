// @ts-check
// Tests of the spec-first and test-first shape (harness-kit 0.2.0): the stage rules, the test-first commands, models,
// areas and rounds of a blueprint; the .work/.gitignore the install writes once; and reshaping a harness from before 0.2.0.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildGroupsOf, stepFileOf, validateBlueprint } from '../scripts/lib/blueprint.mjs';
import { loadRecipes } from '../scripts/lib/recipes.mjs';
import { computePlan } from '../scripts/lib/plan.mjs';
import { applyPlan } from '../scripts/lib/apply.mjs';
import { loadFeatureBlueprint, loadPlanningBlueprint, makeTempProject, readText, removeTempProject } from './helpers.mjs';

/** @typedef {import('../scripts/lib/types.mjs').Blueprint} Blueprint */

const recipes = loadRecipes(fileURLToPath(new URL('../recipes', import.meta.url)));
const home = makeTempProject({});
const NOW = '2026-12-11T00:00:00Z';
/** @param {Record<string, unknown>} [extra] */
const deps = (extra = {}) => ({ recipes, homeDir: home, now: NOW, kitVersion: '0.2.0', ...extra });
const CODE = { languages: ['javascript'], packageManager: 'npm', formatters: [], linters: [], migrationDirs: [], lockfiles: [] };

/** @param {unknown} bp @param {import('../scripts/lib/types.mjs').Tooling} [tooling] @returns {string[][]} */
const codesOf = (bp, tooling) => validateBlueprint(bp, { recipes, tooling }).map((i) => [i.level, i.code, i.path ?? '']);
/** @param {(bp: any) => void} change @param {() => Blueprint} [load] @returns {Blueprint} */
const variant = (change, load = loadFeatureBlueprint) => { const bp = load(); change(bp); return bp; };

/** The feature fixture as a test-first harness (spec, tests, build, verify), every role of the last three with Bash. */
function testFirst() {
  return variant((bp) => {
    bp.tdd = { testCommand: 'npm test' };
    bp.flow = [
      { ...bp.flow[0] },
      { ...bp.flow[2], step: 2, stage: 'tests' },
      { ...bp.flow[1], step: 3 },
      { ...bp.flow[3] },
    ];
    bp.roles[3].tools.push('Bash');
  });
}

test('a test-first execution blueprint and the fixtures validate cleanly', () => {
  assert.deepEqual(codesOf(testFirst()), []);
  assert.deepEqual(codesOf(loadFeatureBlueprint()), []);
  assert.deepEqual(codesOf(loadPlanningBlueprint()), []);
});

test('stages: every step needs one of its kind, required stages once, in order', () => {
  assert.deepEqual(codesOf(variant((bp) => { delete bp.flow[0].stage; })), [['error', 'BP_STAGE_INVALID', 'flow[0].stage']]);
  assert.deepEqual(codesOf(variant((bp) => { bp.flow[0].stage = 'options'; })), [['error', 'BP_STAGE_INVALID', 'flow[0].stage']]);
  assert.deepEqual(codesOf(variant((bp) => { bp.flow[0].stage = 'spec'; }, loadPlanningBlueprint)), [['error', 'BP_STAGE_INVALID', 'flow[0].stage']]);
  // No verification: missing. Two specs: twice. A build before the spec: out of order.
  assert.deepEqual(codesOf(variant((bp) => { bp.flow[3].stage = 'build'; })), [['error', 'BP_STAGE_MISSING', 'flow']]);
  assert.deepEqual(codesOf(variant((bp) => { bp.flow[1].stage = 'spec'; })), [['error', 'BP_STAGE_TWICE', 'flow[1].stage']]);
  assert.deepEqual(codesOf(variant((bp) => { bp.flow[0].stage = 'build'; bp.flow[1].stage = 'spec'; })), [['error', 'BP_STAGE_ORDER', 'flow[1].stage']]);
  // Research steps come before the spec, any number of them.
  const research = variant((bp) => {
    bp.flow = [{ step: 1, role: 'reviewer', stage: 'research', input: 'x', output: 'scope.md' }, ...bp.flow.map((f) => ({ ...f, step: f.step + 1 }))];
  });
  assert.deepEqual(codesOf(research), []);
  // Planning: options and record once, a review at most once and not by the options role.
  // (The plan writer, now without a step, is also reported as unused.)
  assert.deepEqual(codesOf(variant((bp) => { bp.flow[2].role = 'planner'; }, loadPlanningBlueprint)), [
    ['error', 'BP_VERIFY_NOT_INDEPENDENT', 'flow[2].role'], ['warning', 'BP_ROLE_NOT_IN_FLOW', 'flow'],
  ]);
  assert.deepEqual(codesOf(variant((bp) => { bp.flow[1].stage = 'review'; }, loadPlanningBlueprint)), [
    ['error', 'BP_STAGE_MISSING', 'flow'], ['error', 'BP_STAGE_TWICE', 'flow[2].stage'],
  ]);
});

test('the verification is done by a role that did not build', () => {
  const issues = validateBlueprint(variant((bp) => { bp.flow[3].role = 'tester'; }), { recipes });
  assert.deepEqual(issues.map((i) => [i.code, i.path]), [['BP_VERIFY_NOT_INDEPENDENT', 'flow[3].role'], ['BP_ROLE_NOT_IN_FLOW', 'flow']]);
  assert.match(issues[0].message, /^The role 'tester' verifies the work in step 4, but it also does a build step\./);
  // The spec role verifying its own criteria is fine.
  assert.deepEqual(codesOf(variant((bp) => { bp.flow[3].role = 'planner'; })), [['warning', 'BP_ROLE_NOT_IN_FLOW', 'flow']]);
});

test('tdd: a tests step exactly with tdd, Bash on its roles, plain one-line commands without watch mode', () => {
  // (The reviewer verifies without Bash, which a test-first harness also reports.)
  assert.deepEqual(codesOf(variant((bp) => { bp.tdd = { testCommand: 'npm test' }; })), [['error', 'BP_STAGE_MISSING', 'flow'], ['error', 'BP_TDD_ROLE_NO_BASH', 'roles[3].tools']]);
  assert.deepEqual(codesOf({ ...testFirst(), tdd: undefined }), [['error', 'BP_STAGE_INVALID', 'flow[1].stage']]);
  const noBash = testFirst();
  noBash.roles[3].tools = ['Read', 'Write'];
  assert.deepEqual(codesOf(noBash), [['error', 'BP_TDD_ROLE_NO_BASH', 'roles[3].tools']]);
  for (const testCommand of ['npm test && rm -rf /', 'npm test; ls', 'npm run "x"', 'npm  test', '$(x)', 'npm test --watch', 'a'.repeat(201)]) {
    assert.deepEqual(codesOf({ ...testFirst(), tdd: { testCommand } }), [['error', 'BP_TDD_INVALID', 'tdd.testCommand']], testCommand);
  }
  for (const ok of ['npm test', 'pnpm test -- --runInBand', 'go test ./...', 'python -m pytest tests/acceptance', 'npm run test:unit']) {
    assert.deepEqual(codesOf({ ...testFirst(), tdd: { testCommand: ok, verifyCommands: ['npm run lint', ok] } }), [], ok);
  }
  assert.deepEqual(codesOf({ ...testFirst(), tdd: { testCommand: 'npm test', verifyCommands: [] } }), [['error', 'BP_TDD_INVALID', 'tdd.verifyCommands']]);
  assert.deepEqual(codesOf({ ...testFirst(), tdd: { testCommand: 'npm test', extra: 1 } }), [['error', 'BP_TDD_INVALID', 'tdd.extra']]);
  assert.deepEqual(codesOf({ ...loadPlanningBlueprint(), tdd: { testCommand: 'npm test' } }), [['error', 'BP_FIELD_NOT_FOR_KIND', 'tdd']]);
  // null counts as absent.
  assert.deepEqual(codesOf({ ...loadFeatureBlueprint(), tdd: null }), []);
});

test('BP_TDD_SUGGESTED: only in a project with code, when a build role changes code and runs commands', () => {
  assert.deepEqual(codesOf(loadFeatureBlueprint(), CODE), [['warning', 'BP_TDD_SUGGESTED', 'tdd']]);
  assert.deepEqual(codesOf(loadFeatureBlueprint()), []);
  assert.deepEqual(codesOf(loadFeatureBlueprint(), { ...CODE, languages: [] }), []);
  assert.deepEqual(codesOf(testFirst(), CODE), []);
});

test('fixRounds, models and areas', () => {
  for (const fixRounds of [0, -1, 1.5, '2', true]) {
    assert.deepEqual(codesOf({ ...loadFeatureBlueprint(), fixRounds }), [['error', 'BP_FIX_ROUNDS_INVALID', 'fixRounds']], String(fixRounds));
  }
  for (const fixRounds of [1, 2, 10, null]) assert.deepEqual(codesOf({ ...loadFeatureBlueprint(), fixRounds }), [], String(fixRounds));
  for (const model of ['opus', 'sonnet', 'haiku', 'inherit', 'claude-opus-5-5', 'claude-sonnet-4-5-20250929']) {
    assert.deepEqual(codesOf(variant((bp) => { bp.roles[0].model = model; })), [], model);
  }
  for (const model of ['gpt-4', 'Opus', '', 3]) {
    assert.deepEqual(codesOf(variant((bp) => { bp.roles[0].model = model; })), [['error', 'BP_MODEL_INVALID', 'roles[0].model']], String(model));
  }
  assert.deepEqual(codesOf(variant((bp) => { bp.roles[1].area = 'Back End'; })), [['error', 'BP_AREA_INVALID', 'roles[1].area']]);
  assert.deepEqual(codesOf(variant((bp) => { bp.roles[1].area = 'api'; bp.roles[2].area = 'api'; })), [['error', 'BP_AREA_INVALID', 'flow[2].role']]);
  assert.deepEqual(codesOf(variant((bp) => { bp.roles[1].area = 'api'; bp.roles[2].area = 'web'; })), []);
  assert.deepEqual(codesOf(variant((bp) => { bp.roles[0].area = 'x'; }, loadPlanningBlueprint)), [['error', 'BP_FIELD_NOT_FOR_KIND', 'roles[0].area']]);
});

test('build groups: consecutive build roles with an area run together; one without an area runs alone', () => {
  const groups = (/** @type {Blueprint} */ bp) => buildGroupsOf(bp).map((g) => g.map((f) => f.step));
  assert.deepEqual(groups(loadFeatureBlueprint()), [[2], [3]]);
  assert.deepEqual(groups(variant((bp) => { bp.roles[1].area = 'api'; bp.roles[2].area = 'web'; })), [[2, 3]]);
  assert.deepEqual(groups(variant((bp) => { bp.roles[1].area = 'api'; })), [[2], [3]]);
});

test('the task-folder file of a step: the step, the role and the output; the record step writes handoff.md', () => {
  const bp = loadFeatureBlueprint();
  assert.deepEqual(bp.flow.map(stepFileOf), ['01_planner_plan.md', '02_implementer_changes.md', '03_tester_test-report.md', '04_reviewer_review.md']);
  assert.equal(stepFileOf(loadPlanningBlueprint().flow[3]), 'handoff.md');
});

test('the old shape: a version 1 blueprint gets the reshape message', () => {
  const issues = validateBlueprint({ ...loadFeatureBlueprint(), schemaVersion: 1 }, { recipes });
  assert.deepEqual(issues.map((i) => i.code), ['BP_SCHEMA_VERSION']);
  assert.match(issues[0].message, /from before harness-kit 0\.2\.0 .* Reshape it as editing\.md describes/);
});

// --- .work/.gitignore ---

test('.work/.gitignore is written once; a second harness shares it; deleted or changed by the user, it stays that way', () => {
  const dir = makeTempProject({});
  try {
    const first = computePlan(dir, loadFeatureBlueprint(), deps());
    assert.equal(first.entries.find((e) => e.path === '.work/.gitignore')?.status, 'new');
    assert.equal(applyPlan(dir, first, { now: NOW }).ok, true);
    assert.equal(readText(dir, '.work/.gitignore'), '*\n');
    // A second harness finds it as it is.
    const other = { ...loadFeatureBlueprint(), name: 'other' };
    assert.equal(computePlan(dir, other, deps()).entries.find((e) => e.path === '.work/.gitignore')?.status, 'same');
    // The user deletes it to commit the notes: later plans leave it deleted and keep it in the record.
    rmSync(join(dir, '.work/.gitignore'));
    const afterDelete = computePlan(dir, other, deps());
    assert.equal(afterDelete.entries.some((e) => e.path === '.work/.gitignore'), false);
    assert.equal(applyPlan(dir, afterDelete, { now: NOW }).ok, true);
    assert.equal(existsSync(join(dir, '.work/.gitignore')), false);
    assert.ok(JSON.parse(readText(dir, '.claude/harness-kit/_project.json')).files.some((/** @type {{ path: string }} */ f) => f.path === '.work/.gitignore'));
  } finally {
    removeTempProject(dir);
  }
  // A .gitignore of the user's own at that path is never overwritten.
  const own = makeTempProject({ '.work/.gitignore': 'notes/\n' });
  try {
    const plan = computePlan(own, loadFeatureBlueprint(), deps());
    assert.equal(plan.entries.some((e) => e.path === '.work/.gitignore'), false);
    assert.equal(applyPlan(own, plan, { now: NOW }).ok, true);
    assert.equal(readText(own, '.work/.gitignore'), 'notes/\n');
  } finally {
    removeTempProject(own);
  }
});

// --- Reshaping a harness from before 0.2.0 ---

test('a harness installed with a version 1 blueprint is reshaped by an edit with a version 2 draft', () => {
  const dir = makeTempProject({});
  try {
    assert.equal(applyPlan(dir, computePlan(dir, loadFeatureBlueprint(), deps()), { now: NOW }).ok, true);
    // Make the record look like an install of harness-kit 0.1.x: schema 1, no stages, the old folder.
    const recordPath = join(dir, '.claude/harness-kit/feature.json');
    const record = JSON.parse(readText(dir, '.claude/harness-kit/feature.json'));
    record.blueprint.schemaVersion = 1;
    record.blueprint.workDir = 'work/feature';
    for (const f of record.blueprint.flow) delete f.stage;
    writeFileSync(recordPath, `${JSON.stringify(record, null, 2)}\n`);
    // The old blueprint as a draft is refused with the reshape message.
    const old = computePlan(dir, record.blueprint, deps({ edit: true }));
    assert.equal(old.ok, false);
    assert.deepEqual(old.issues.map((i) => i.code), ['BP_SCHEMA_VERSION']);
    // The reshaped draft plans; the change summary cannot compare with the old record, and nothing conflicts.
    const reshaped = computePlan(dir, loadFeatureBlueprint(), deps({ edit: true }));
    assert.equal(reshaped.ok, true, JSON.stringify(reshaped.issues));
    assert.equal(reshaped.editContext?.previous.feature, null);
    assert.ok(reshaped.entries.every((e) => e.status !== 'conflict'));
  } finally {
    removeTempProject(dir);
  }
});
