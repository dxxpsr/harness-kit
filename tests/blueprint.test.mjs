// @ts-check
// Tests for blueprint validation (validateBlueprint) and the name helpers.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  validateBlueprint, agentNameOf, playbookNameOf, conventionsNameOf, isSafeRelativePath, isSafeEvidence, evidenceFileOf,
  conventionsEvidence, outputDirOf,
} from '../scripts/lib/blueprint.mjs';
import { loadRecipes } from '../scripts/lib/recipes.mjs';
import { ENV_DENY_RULES, envExceptionRule, HOOK_EVENTS, PATHS } from '../scripts/lib/constants.mjs';
import { loadConventionsBlueprint, loadPlanningBlueprint, loadRecipesWithFakes, NO_TOOLING } from './helpers.mjs';

/** Reads the fixture fresh each time so tests do not share objects. */
const load = () =>
  JSON.parse(readFileSync(fileURLToPath(new URL('./fixtures/feature.blueprint.json', import.meta.url)), 'utf8'));
const ctx = { recipes: loadRecipes(fileURLToPath(new URL('../recipes', import.meta.url))) };
/** @param {import('../scripts/lib/types.mjs').Issue[]} issues */
const codes = (issues) => issues.map((i) => i.code);
const levelOf = (issues, code) => issues.find((i) => i.code === code)?.level;

test('the feature fixture has no errors', () => {
  assert.deepEqual(validateBlueprint(load(), ctx).filter((i) => i.level === 'error'), []);
});

test('a non-object or a different schemaVersion is an error', () => {
  assert.deepEqual(codes(validateBlueprint(null, ctx)), ['BP_NOT_OBJECT']);
  assert.deepEqual(codes(validateBlueprint([], ctx)), ['BP_NOT_OBJECT']);
  assert.ok(codes(validateBlueprint({ ...load(), schemaVersion: 3 }, ctx)).includes('BP_SCHEMA_VERSION'));
  // A blueprint from before 0.2.0 gets the message that says how to reshape it.
  const old = validateBlueprint({ ...load(), schemaVersion: 1 }, ctx).find((i) => i.code === 'BP_SCHEMA_VERSION');
  assert.match(old?.message ?? '', /shape from before harness-kit 0\.2\.0 \(schemaVersion 1\)\. Reshape it as editing\.md describes: schemaVersion 2/);
});

test('name rules', () => {
  assert.ok(codes(validateBlueprint({ ...load(), name: 'Feature Team' }, ctx)).includes('BP_NAME_INVALID'));
  assert.ok(codes(validateBlueprint({ ...load(), name: 'a' }, ctx)).includes('BP_NAME_INVALID'));
  assert.ok(codes(validateBlueprint({ ...load(), name: 'a'.repeat(41) }, ctx)).includes('BP_NAME_INVALID'));
  assert.ok(codes(validateBlueprint({ ...load(), name: 'feature--x' }, ctx)).includes('BP_NAME_INVALID'));
  // Reserved endings of generated skills: an entry skill with one would look like a hidden playbook or conventions skill.
  assert.ok(codes(validateBlueprint({ ...load(), name: 'team-playbook' }, ctx)).includes('BP_NAME_INVALID'));
  assert.ok(codes(validateBlueprint({ ...load(), name: 'team-conventions' }, ctx)).includes('BP_NAME_INVALID'));
  assert.ok(!codes(validateBlueprint({ ...load(), name: 'playbook-team' }, ctx)).includes('BP_NAME_INVALID'));
});

test('kind and language value checks', () => {
  assert.ok(codes(validateBlueprint({ ...load(), kind: 'weird' }, ctx)).includes('BP_KIND_INVALID'));
  assert.ok(codes(validateBlueprint({ ...load(), language: 'fr' }, ctx)).includes('BP_LANGUAGE_INVALID'));
});

/**
 * Clones the role up to count roles (only the id differs): the first writes the spec and verifies, the others build.
 * @param {number} count at least 2 (an execution flow verifies with a role that did not build)
 */
function withRoles(count) {
  const bp = load();
  const base = bp.roles[0];
  bp.roles = Array.from({ length: count }, (_, i) => ({ ...base, id: `role${i}` }));
  bp.flow = [
    ...bp.roles.map((r, i) => ({ step: i + 1, role: r.id, stage: i === 0 ? 'spec' : 'build', input: 'x', output: `o${i}.md` })),
    { step: count + 1, role: 'role0', stage: 'verify', input: 'x', output: 'check.md' },
  ];
  bp.hooks = [];
  return bp;
}

test('any number of roles is allowed: no role-count warning or error', () => {
  // Why: a large project may need a large team, so the role count is the designer's call, not a validation rule.
  for (const n of [2, 6, 9, 20]) {
    const issues = validateBlueprint(withRoles(n), ctx);
    assert.ok(!codes(issues).some((c) => c.startsWith('BP_ROLES_')), `${n} roles: ${codes(issues).join(', ')}`);
    assert.deepEqual(issues.filter((i) => i.level === 'error').map((i) => i.code), [], `${n} roles`);
  }
});

test('no roles is an error', () => {
  assert.ok(codes(validateBlueprint({ ...load(), roles: [] }, ctx)).includes('BP_ROLES_EMPTY'));
});

test('role id format and duplicates', () => {
  const bp = load();
  bp.roles[0].id = 'Writer';
  const issues = validateBlueprint(bp, ctx);
  const issue = issues.find((i) => i.code === 'BP_ROLE_ID_INVALID');
  assert.ok(issue);
  assert.ok(issue.message.includes("'Writer'"));
  const dup = load();
  dup.roles[1].id = 'planner';
  assert.ok(codes(validateBlueprint(dup, ctx)).includes('BP_ROLE_ID_DUPLICATE'));
});

test('only sharedSkills is not supported yet (the planning kind, links and conventions are)', () => {
  assert.ok(!codes(validateBlueprint({ ...load(), conventions: { rules: [] } }, ctx)).includes('NOT_SUPPORTED_YET'));
  assert.ok(!codes(validateBlueprint({ ...load(), kind: 'planning' }, ctx)).includes('NOT_SUPPORTED_YET'));
  assert.ok(!codes(validateBlueprint({ ...load(), links: ['a'] }, ctx)).includes('NOT_SUPPORTED_YET'));
  const shared = validateBlueprint({ ...load(), sharedSkills: [{}] }, ctx).find((i) => i.code === 'NOT_SUPPORTED_YET');
  assert.equal(shared?.path, 'sharedSkills');
  assert.equal(shared?.message, "'sharedSkills' is not supported yet. Leave it empty or remove it.");
  // Empty values are allowed.
  for (const sharedSkills of [[], {}, null]) {
    assert.ok(!codes(validateBlueprint({ ...load(), sharedSkills }, ctx)).includes('NOT_SUPPORTED_YET'), JSON.stringify(sharedSkills));
  }
});

test('an empty required string field gives BP_FIELD_MISSING with its path', () => {
  const bp = load();
  bp.roles[1].body = '  ';
  bp.roles[2].playbook.description = '';
  bp.entry.body = '';
  bp.goal.summary = '';
  const missing = validateBlueprint(bp, ctx).filter((i) => i.code === 'BP_FIELD_MISSING');
  const paths = missing.map((i) => i.path);
  for (const p of ['roles[1].body', 'roles[2].playbook.description', 'entry.body', 'goal.summary']) {
    assert.ok(paths.includes(p), `${p} must be reported as missing`);
  }
});

test('tools that are not an array or are empty is an error, an unknown tool is a warning, mcp__ is allowed', () => {
  const bad = load();
  bad.roles[0].tools = 'Read';
  assert.ok(codes(validateBlueprint(bad, ctx)).includes('BP_TOOLS_INVALID'));
  const empty = load();
  empty.roles[0].tools = [];
  assert.ok(codes(validateBlueprint(empty, ctx)).includes('BP_TOOLS_INVALID'));
  const unknown = load();
  unknown.roles[0].tools = ['Read', 'Teleport'];
  const u = validateBlueprint(unknown, ctx);
  assert.equal(levelOf(u, 'BP_TOOL_UNKNOWN'), 'warning');
  const mcp = load();
  mcp.roles[0].tools = ['Read', 'mcp__github__search'];
  assert.ok(!codes(validateBlueprint(mcp, ctx)).includes('BP_TOOL_UNKNOWN'));
});

test('a flow pointing at an unknown role or an unsafe path is an error', () => {
  const a = load();
  a.flow[0].role = 'ghost';
  assert.ok(codes(validateBlueprint(a, ctx)).includes('BP_FLOW_ROLE_UNKNOWN'));
  const b = load();
  b.flow[0].output = '../x.md';
  assert.ok(codes(validateBlueprint(b, ctx)).includes('BP_FLOW_OUTPUT_UNSAFE'));
  const c = load();
  c.workDir = '/tmp';
  assert.ok(codes(validateBlueprint(c, ctx)).includes('BP_WORKDIR_UNSAFE'));
});

test('a role not in the flow is a warning', () => {
  const bp = load();
  bp.flow = bp.flow.slice(0, 2);
  const issues = validateBlueprint(bp, ctx);
  assert.equal(levelOf(issues, 'BP_ROLE_NOT_IN_FLOW'), 'warning');
});

test('hook: unknown recipe, invalid scope, more than 3', () => {
  const a = load();
  a.hooks[0].recipe = 'rm-rf';
  assert.ok(codes(validateBlueprint(a, ctx)).includes('BP_HOOK_RECIPE_UNKNOWN'));
  const b = load();
  b.hooks[0].scope = 'role:ghost';
  assert.ok(codes(validateBlueprint(b, ctx)).includes('BP_HOOK_SCOPE_INVALID'));
  const b2 = load();
  b2.hooks[0].scope = 'everywhere';
  assert.ok(codes(validateBlueprint(b2, ctx)).includes('BP_HOOK_SCOPE_INVALID'));
});

test('any number of harness hooks is allowed', () => {
  // Why: hooks are chosen per role by need, so a large team may carry many of them; only each hook's own shape is checked.
  const bp = withRoles(10);
  bp.hooks = [
    ...bp.roles.map((r) => ({ recipe: 'output-check', scope: `role:${r.id}`, params: { checklist: ['Done'] } })),
    { recipe: 'output-check', scope: 'entry', params: { checklist: ['Done'] } },
  ];
  const issues = validateBlueprint(bp, ctx);
  assert.equal(bp.hooks.length, 11);
  assert.deepEqual(issues.filter((i) => i.level === 'error').map((i) => i.code), []);
  assert.ok(!codes(issues).some((c) => c.startsWith('BP_HOOKS_')), codes(issues).join(', '));
});

test('hook: recipe parameter errors surface in blueprint validation', () => {
  const bad = load();
  bad.hooks[0].params = {};
  const issues = validateBlueprint(bad, ctx);
  assert.ok(codes(issues).includes('HOOK_PARAM_MISSING'));
  assert.equal(issues.find((i) => i.code === 'HOOK_PARAM_MISSING')?.path, 'hooks[0].params.checklist');
  const noParams = load();
  delete noParams.hooks[0].params;
  assert.ok(codes(validateBlueprint(noParams, ctx)).includes('HOOK_PARAM_MISSING'));
});

test('hook: attaching a project-only recipe (env-guard) to entry/role scope is an error', () => {
  const bp = load();
  bp.hooks.push({ recipe: 'env-guard', scope: 'role:reviewer', params: { allow: ['.env.example'] } });
  const issues = validateBlueprint(bp, ctx);
  const hit = issues.find((i) => i.code === 'BP_HOOK_SCOPE_INVALID');
  assert.ok(hit);
  assert.equal(hit.path, 'hooks[1].scope');
  assert.match(hit.message, /env-guard/);
  assert.match(hit.message, /projectBaseline/);
  bp.hooks[1].scope = 'entry';
  assert.ok(codes(validateBlueprint(bp, ctx)).includes('BP_HOOK_SCOPE_INVALID'));
  // A hook in an allowed scope (output-check @ role) passes
  assert.ok(!codes(validateBlueprint(load(), ctx)).includes('BP_HOOK_SCOPE_INVALID'));
});

test('a shell character in an env exception is an error', () => {
  const bp = load();
  bp.projectBaseline.envExceptions = ['.env.example; rm -rf /'];
  assert.ok(codes(validateBlueprint(bp, ctx)).includes('BP_ENV_EXCEPTION_INVALID'));
  const ok = load();
  ok.projectBaseline.envExceptions = ['.env.sample', '.env.example'];
  assert.ok(!codes(validateBlueprint(ok, ctx)).includes('BP_ENV_EXCEPTION_INVALID'));
});

test('an agent+playbook name over 40 characters is an error', () => {
  const bp = load();
  bp.name = 'a'.repeat(30);
  bp.roles[0].id = 'b'.repeat(10);
  bp.flow[0].role = bp.roles[0].id;
  const issues = validateBlueprint(bp, ctx);
  assert.ok(codes(issues).includes('BP_AGENT_NAME_TOO_LONG'));
  // Boundary: 'feature-planner-playbook' is 24 characters, so it passes
  assert.ok(!codes(validateBlueprint(load(), ctx)).includes('BP_AGENT_NAME_TOO_LONG'));
});

test('name helpers', () => {
  assert.equal(agentNameOf('feature', 'planner'), 'feature-planner');
  assert.equal(playbookNameOf('feature-planner'), 'feature-planner-playbook');
});

test('isSafeRelativePath', () => {
  assert.equal(isSafeRelativePath('work/feature'), true);
  assert.equal(isSafeRelativePath('plan.md'), true);
  for (const bad of ['', '/tmp', '../x', 'a/../b', 'a\\b', 'C:\\x']) assert.equal(isSafeRelativePath(bad), false, bad);
});

test('constant values', () => {
  assert.deepEqual(ENV_DENY_RULES, ['Read(**/.env)', 'Read(**/.env.*)', 'Read(**/.envrc)']);
  assert.equal(envExceptionRule('.env.example'), 'Read(!**/.env.example)');
  assert.equal(HOOK_EVENTS.length, 34);
  assert.equal(new Set(HOOK_EVENTS).size, 34);
  assert.equal(PATHS.projectRecord, '.claude/harness-kit/_project.json');
});

// --- Final-review regressions ---

test('I3: an empty envExceptions list is valid; more than 10 is a blueprint error, not a crash', () => {
  const empty = load();
  empty.projectBaseline.envExceptions = [];
  assert.deepEqual(validateBlueprint(empty, ctx).filter((i) => i.level === 'error'), []);
  const many = load();
  many.projectBaseline.envExceptions = Array.from({ length: 11 }, (_, i) => `.env.n${i}.example`);
  const issues = validateBlueprint(many, ctx);
  const hit = issues.find((i) => i.code === 'BP_ENV_EXCEPTIONS_TOO_MANY');
  assert.equal(hit?.level, 'error');
  assert.equal(hit?.path, 'projectBaseline.envExceptions');
  const ten = load();
  ten.projectBaseline.envExceptions = Array.from({ length: 10 }, (_, i) => `.env.n${i}.example`);
  assert.deepEqual(validateBlueprint(ten, ctx).filter((i) => i.level === 'error'), []);
});

test('I4: only template files (.example/.sample/.template/.dist, any case) can be env exceptions', () => {
  for (const bad of ['.env', '.envrc', '.env.local', '.env.production', '.env.example.bak', '.envexample', 'config.example']) {
    const bp = load();
    bp.projectBaseline.envExceptions = [bad];
    const hit = validateBlueprint(bp, ctx).find((i) => i.code === 'BP_ENV_EXCEPTION_INVALID');
    assert.equal(hit?.level, 'error', bad);
    assert.match(hit?.message ?? '', /template files/, bad);
    assert.equal(hit?.path, 'projectBaseline.envExceptions[0]');
  }
  const ok = load();
  ok.projectBaseline.envExceptions = ['.env.example', '.env.SAMPLE', '.env.local.template', '.env.dist', '.envrc.Example'];
  assert.ok(!codes(validateBlueprint(ok, ctx)).includes('BP_ENV_EXCEPTION_INVALID'));
});

test('M4: flow[].step must equal its 1-based position', () => {
  for (const steps of [[1, 3, 2], [0, 1, 2], [1, 2, 4], ['1', 2, 3]]) {
    const bp = load();
    bp.flow.forEach((/** @type {{ step: unknown }} */ s, /** @type {number} */ i) => { s.step = steps[i]; });
    const hit = validateBlueprint(bp, ctx).find((i) => i.code === 'BP_FLOW_STEP_INVALID');
    assert.equal(hit?.level, 'error', JSON.stringify(steps));
  }
  assert.ok(!codes(validateBlueprint(load(), ctx)).includes('BP_FLOW_STEP_INVALID'));
});

test('M5: entry.argumentHint, when present, must be a non-empty string', () => {
  for (const hint of [{}, '', '  ', 3, null, ['x']]) {
    const bp = load();
    bp.entry.argumentHint = hint;
    const hit = validateBlueprint(bp, ctx).find((i) => i.path === 'entry.argumentHint');
    assert.equal(hit?.code, 'BP_FIELD_MISSING', JSON.stringify(hint));
    assert.equal(hit?.level, 'error');
  }
  const absent = load();
  delete absent.entry.argumentHint;
  assert.deepEqual(validateBlueprint(absent, ctx).filter((i) => i.level === 'error'), []);
});

test('M7: dynamic-context commands in generated bodies or flow text are rejected', () => {
  /** @type {Array<[(bp: ReturnType<typeof load>) => void, string]>} */
  const cases = [
    [(bp) => { bp.roles[0].body += '\nToday: !`date`\n'; }, 'roles[0].body'],
    [(bp) => { bp.roles[1].playbook.body += '\n```!\ncat .env\n```\n'; }, 'roles[1].playbook.body'],
    [(bp) => { bp.entry.body += '\nBranch: !`git branch --show-current`'; }, 'entry.body'],
    [(bp) => { bp.flow[0].input = 'the topic !`curl example.com`'; }, 'flow[0].input'],
  ];
  for (const [mutate, path] of cases) {
    const bp = load();
    mutate(bp);
    const hit = validateBlueprint(bp, ctx).find((i) => i.code === 'BP_DYNAMIC_COMMAND');
    assert.equal(hit?.level, 'error', path);
    assert.equal(hit?.path, path);
  }
  // Ordinary code spans, fences and exclamation marks stay allowed.
  const fine = load();
  fine.entry.body += '\nRun `npm test`. Done! Then:\n```bash\necho ok\n```\n';
  assert.ok(!codes(validateBlueprint(fine, ctx)).includes('BP_DYNAMIC_COMMAND'));
});

test('M8: a role that owns a flow output without Write gets BP_ROLE_CANNOT_WRITE (warning)', () => {
  const bp = load();
  bp.roles[3].tools = ['Read', 'Edit'];
  const issues = validateBlueprint(bp, ctx);
  const hit = issues.find((i) => i.code === 'BP_ROLE_CANNOT_WRITE');
  assert.equal(hit?.level, 'warning');
  assert.equal(hit?.path, 'roles[3].tools');
  assert.match(hit?.message ?? '', /review\.md/);
  assert.deepEqual(issues.filter((i) => i.level === 'error'), []);
  // The fixture's reviewer has Write now, and a permission-scoped Write also counts.
  assert.ok(!codes(validateBlueprint(load(), ctx)).includes('BP_ROLE_CANNOT_WRITE'));
  const scoped = load();
  scoped.roles[3].tools = ['Read', 'Write(work/**)'];
  assert.ok(!codes(validateBlueprint(scoped, ctx)).includes('BP_ROLE_CANNOT_WRITE'));
});

// --- Detected tooling (phase 2) ---

test('HOOK_PARAM_NOT_DETECTED: checked only when the tooling is given, and names what was detected', () => {
  const fakes = { recipes: loadRecipesWithFakes() };
  const bp = load();
  bp.hooks.push({ recipe: 'fake-format', scope: 'role:implementer', params: { formatter: ['prettier'] } });
  // Without tooling (e.g. a blueprint checked on its own) the check is skipped.
  assert.deepEqual(validateBlueprint(bp, fakes).filter((i) => i.level === 'error'), []);
  // Detected, so allowed.
  assert.deepEqual(validateBlueprint(bp, { ...fakes, tooling: { ...NO_TOOLING, formatters: ['prettier'] } }).filter((i) => i.level === 'error'), []);
  // Other formatters detected: the message lists them.
  const other = validateBlueprint(bp, { ...fakes, tooling: { ...NO_TOOLING, formatters: ['biome', 'ruff'] } });
  const hit = other.find((i) => i.code === 'HOOK_PARAM_NOT_DETECTED');
  assert.equal(hit?.level, 'error');
  assert.equal(hit?.path, 'hooks[1].params.formatter');
  assert.match(hit?.message ?? '', /"prettier"/);
  assert.match(hit?.message ?? '', /was not found in this project/);
  assert.match(hit?.message ?? '', /Detected formatters: biome, ruff\./);
  // Nothing detected: the message says so and suggests removing the hook.
  const none = validateBlueprint(bp, { ...fakes, tooling: NO_TOOLING }).find((i) => i.code === 'HOOK_PARAM_NOT_DETECTED');
  assert.match(none?.message ?? '', /No formatters were detected in this project, so remove this hook\./);
  // Linters are looked up in their own list.
  const lint = load();
  lint.hooks.push({ recipe: 'fake-lint', scope: 'entry', params: { linter: ['eslint'] } });
  assert.deepEqual(codes(validateBlueprint(lint, { ...fakes, tooling: { ...NO_TOOLING, formatters: ['eslint'] } })).filter((c) => c === 'HOOK_PARAM_NOT_DETECTED'), ['HOOK_PARAM_NOT_DETECTED']);
  assert.ok(!codes(validateBlueprint(lint, { ...fakes, tooling: { ...NO_TOOLING, linters: ['eslint'] } })).includes('HOOK_PARAM_NOT_DETECTED'));
});

test('a value outside choices is reported once (HOOK_PARAM_CHOICE), not also as not detected', () => {
  const ctxWithTooling = { recipes: loadRecipesWithFakes(), tooling: NO_TOOLING };
  const bp = load();
  bp.hooks.push({ recipe: 'fake-format', scope: 'entry', params: { formatter: ['gofmt'] } });
  const issues = validateBlueprint(bp, ctxWithTooling).filter((i) => i.level === 'error');
  assert.deepEqual(issues.map((i) => [i.code, i.path]), [['HOOK_PARAM_CHOICE', 'hooks[1].params.formatter[0]']]);
  // A wrong shape is reported once too.
  bp.hooks[1].params = { formatter: 'prettier' };
  assert.deepEqual(codes(validateBlueprint(bp, ctxWithTooling).filter((i) => i.level === 'error')), ['HOOK_PARAM_TYPE']);
});

// --- Code conventions (phase 2) ---

/** The conventions fixture as plain JSON, so a case can break any field. */
const loadConv = () => JSON.parse(JSON.stringify(loadConventionsBlueprint()));
/** Errors of the conventions fixture after `mutate`, as [code, path] pairs. @param {(bp: ReturnType<typeof loadConv>) => void} mutate */
const conventionsErrors = (mutate) => {
  const bp = loadConv();
  mutate(bp);
  return validateBlueprint(bp, ctx).filter((i) => i.level === 'error').map((i) => [i.code, i.path]);
};
const S0 = 'conventions.sections[0]';
const R0 = `${S0}.rules[0]`;

test('the conventions fixture validates with no issues at all, and null conventions count as absent', () => {
  assert.deepEqual(validateBlueprint(loadConventionsBlueprint(), ctx), []);
  assert.deepEqual(validateBlueprint({ ...load(), conventions: null }, ctx).filter((i) => i.level === 'error'), []);
});

test('conventions: every shape problem is BP_CONVENTIONS_INVALID with its field path', () => {
  /** @type {Array<[string, (bp: ReturnType<typeof loadConv>) => void, string]>} */
  const cases = [
    ['a string', (bp) => { bp.conventions = 'yes'; }, 'conventions'],
    ['an array', (bp) => { bp.conventions = []; }, 'conventions'],
    ['an unpadded date', (bp) => { bp.conventions.analyzedAt = '2026-1-9'; }, 'conventions.analyzedAt'],
    ['a date that does not exist', (bp) => { bp.conventions.analyzedAt = '2026-02-30'; }, 'conventions.analyzedAt'],
    ['a date with a time', (bp) => { bp.conventions.analyzedAt = '2026-12-09T10:00:00Z'; }, 'conventions.analyzedAt'],
    ['no date', (bp) => { delete bp.conventions.analyzedAt; }, 'conventions.analyzedAt'],
    ['a commit that is not hex', (bp) => { bp.conventions.commit = 'xyz1234'; }, 'conventions.commit'],
    ['a commit of 6 characters', (bp) => { bp.conventions.commit = 'abc123'; }, 'conventions.commit'],
    ['a commit of 41 characters', (bp) => { bp.conventions.commit = 'a'.repeat(41); }, 'conventions.commit'],
    ['no commit (null is required outside git)', (bp) => { delete bp.conventions.commit; }, 'conventions.commit'],
    ['empty roles', (bp) => { bp.conventions.roles = []; }, 'conventions.roles'],
    ['roles as a string', (bp) => { bp.conventions.roles = 'implementer'; }, 'conventions.roles'],
    ['a duplicated role', (bp) => { bp.conventions.roles = ['tester', 'tester']; }, 'conventions.roles[1]'],
    ['empty sections', (bp) => { bp.conventions.sections = []; }, 'conventions.sections'],
    ['no sections', (bp) => { delete bp.conventions.sections; }, 'conventions.sections'],
    ['a section that is not an object', (bp) => { bp.conventions.sections[1] = 'Testing'; }, 'conventions.sections[1]'],
    ['an empty title', (bp) => { bp.conventions.sections[0].title = ' '; }, `${S0}.title`],
    ['a multi-line title', (bp) => { bp.conventions.sections[0].title = 'Architecture\n## Injected'; }, `${S0}.title`],
    ['empty rules', (bp) => { bp.conventions.sections[1].rules = []; }, 'conventions.sections[1].rules'],
    ['a rule that is not an object', (bp) => { bp.conventions.sections[0].rules[1] = 'x'; }, `${S0}.rules[1]`],
    ['an empty rule text', (bp) => { bp.conventions.sections[0].rules[0].text = ''; }, `${R0}.text`],
    ['a multi-line rule text', (bp) => { bp.conventions.sections[0].rules[0].text = 'one\r\ntwo'; }, `${R0}.text`],
    ['evidence as a string', (bp) => { bp.conventions.sections[0].rules[0].evidence = 'src/server.js'; }, `${R0}.evidence`],
    ['a low confidence', (bp) => { bp.conventions.sections[0].rules[2].confidence = 'low'; }, `${S0}.rules[2].confidence`],
    ['no confidence', (bp) => { delete bp.conventions.sections[0].rules[0].confidence; }, `${R0}.confidence`],
  ];
  for (const [label, mutate, path] of cases) {
    assert.deepEqual(conventionsErrors(mutate), [['BP_CONVENTIONS_INVALID', path]], label);
  }
  // Both cases of hex and a full 40-character hash are fine.
  assert.deepEqual(conventionsErrors((bp) => { bp.conventions.commit = 'ABCDEF1'; }), []);
  assert.deepEqual(conventionsErrors((bp) => { bp.conventions.commit = 'f'.repeat(40); }), []);
  assert.deepEqual(conventionsErrors((bp) => { bp.conventions.commit = null; }), []);
});

test('conventions: a role id that is not in roles is BP_CONVENTIONS_ROLE_UNKNOWN', () => {
  assert.deepEqual(conventionsErrors((bp) => { bp.conventions.roles = ['implementer', 'ghost', 7]; }), [
    ['BP_CONVENTIONS_ROLE_UNKNOWN', 'conventions.roles[1]'], ['BP_CONVENTIONS_ROLE_UNKNOWN', 'conventions.roles[2]'],
  ]);
  const hit = validateBlueprint({ ...loadConv(), conventions: { ...loadConv().conventions, roles: ['ghost'] } }, ctx)
    .find((i) => i.code === 'BP_CONVENTIONS_ROLE_UNKNOWN');
  assert.match(hit?.message ?? '', /"ghost" in conventions\.roles is not in roles/);
});

test('conventions: a rule without evidence is BP_CONVENTIONS_NO_EVIDENCE', () => {
  for (const evidence of [[], undefined, null]) {
    const errors = conventionsErrors((bp) => { bp.conventions.sections[0].rules[1].evidence = evidence; });
    assert.deepEqual(errors, [['BP_CONVENTIONS_NO_EVIDENCE', `${S0}.rules[1].evidence`]], JSON.stringify(evidence));
  }
  const bp = loadConv();
  bp.conventions.sections[0].rules[0].evidence = [];
  const hit = validateBlueprint(bp, ctx).find((i) => i.code === 'BP_CONVENTIONS_NO_EVIDENCE');
  assert.match(hit?.message ?? '', /must name the project files it is based on/);
});

test('conventions evidence: line suffixes are allowed, unsafe paths are BP_CONVENTIONS_EVIDENCE_UNSAFE', () => {
  for (const ok of ['src/a.js', 'src/a.js:12', 'src/a.js:12-30', 'src/a.js:7-7', 'Makefile', 'docs/a b.md:3']) {
    assert.deepEqual(conventionsErrors((bp) => { bp.conventions.sections[0].rules[0].evidence = ['src/server.js', ok]; }), [], ok);
  }
  for (const bad of ['src/a.js:', '../a.js', 'src/../../a.js', '/etc/hosts', 'C:/a.js', 'src\\a.js', 'src/a.js:30-12',
    'src/a.js:0', 'src/a.js:x', 'src/a.js:1:2', 'src/', '', 'src/a.js\nb', 12]) {
    const errors = conventionsErrors((bp) => { bp.conventions.sections[0].rules[0].evidence = ['src/server.js', bad]; });
    assert.deepEqual(errors, [['BP_CONVENTIONS_EVIDENCE_UNSAFE', `${R0}.evidence[1]`]], JSON.stringify(bad));
  }
});

test('conventions evidence: a secret file (same patterns as the scan) is BP_CONVENTIONS_EVIDENCE_SECRET', () => {
  for (const secret of ['.env', 'config/.env.local', 'keys/server.pem', '.env:3', 'config/secrets/token.txt', 'id_rsa']) {
    const errors = conventionsErrors((bp) => { bp.conventions.sections[0].rules[2].evidence = [secret]; });
    assert.deepEqual(errors, [['BP_CONVENTIONS_EVIDENCE_SECRET', `${S0}.rules[2].evidence[0]`]], secret);
  }
  const bp = loadConv();
  bp.conventions.sections[0].rules[0].evidence = ['.env'];
  const hit = validateBlueprint(bp, ctx).find((i) => i.code === 'BP_CONVENTIONS_EVIDENCE_SECRET');
  assert.match(hit?.message ?? '', /'\.env' is a secret file/);
  // The scan never lists .env.example either, so it cannot ground a rule; a file merely named like env stays allowed.
  assert.deepEqual(conventionsErrors((b) => { b.conventions.sections[0].rules[0].evidence = ['.env.example']; }), [
    ['BP_CONVENTIONS_EVIDENCE_SECRET', `${R0}.evidence[0]`],
  ]);
  assert.deepEqual(conventionsErrors((b) => { b.conventions.sections[0].rules[0].evidence = ['src/env.js', 'docs/keys.md']; }), []);
});

test('conventions: dynamic-context commands in a title, a rule text or evidence are BP_DYNAMIC_COMMAND', () => {
  assert.deepEqual(conventionsErrors((bp) => { bp.conventions.sections[0].title = 'Run !`date` first'; }), [['BP_DYNAMIC_COMMAND', `${S0}.title`]]);
  assert.deepEqual(conventionsErrors((bp) => { bp.conventions.sections[1].rules[0].text = 'Tests: ```! npm test'; }), [
    ['BP_DYNAMIC_COMMAND', 'conventions.sections[1].rules[0].text'],
  ]);
  assert.deepEqual(conventionsErrors((bp) => { bp.conventions.sections[0].rules[0].evidence = ['src/a!`id`.js']; }), [
    ['BP_DYNAMIC_COMMAND', `${R0}.evidence[0]`],
  ]);
  // Plain code spans in a rule stay allowed.
  assert.deepEqual(conventionsErrors((bp) => { bp.conventions.sections[0].rules[0].text = 'Use `async` handlers!'; }), []);
});

test('conventions: <name>-conventions over 40 characters is BP_CONVENTIONS_NAME_TOO_LONG', () => {
  const long = loadConv();
  long.name = 'a'.repeat(29);
  const hit = validateBlueprint(long, ctx).find((i) => i.code === 'BP_CONVENTIONS_NAME_TOO_LONG');
  assert.equal(hit?.level, 'error');
  assert.equal(hit?.path, 'name');
  assert.match(hit?.message ?? '', /\(41 characters\) exceeds 40 characters/);
  // Exactly 40 characters passes; without conventions the length does not matter.
  const edge = loadConv();
  edge.name = 'a'.repeat(28);
  assert.ok(!codes(validateBlueprint(edge, ctx)).includes('BP_CONVENTIONS_NAME_TOO_LONG'));
  const none = { ...long, conventions: undefined };
  assert.ok(!codes(validateBlueprint(none, ctx)).includes('BP_CONVENTIONS_NAME_TOO_LONG'));
});

test('conventions helpers: skill name, evidence file part, and evidence listing that never throws', () => {
  assert.equal(conventionsNameOf('feature'), 'feature-conventions');
  assert.equal(evidenceFileOf('src/users.js:12-30'), 'src/users.js');
  assert.equal(evidenceFileOf('src/users.js:12'), 'src/users.js');
  assert.equal(evidenceFileOf('src/users.js'), 'src/users.js');
  assert.equal(evidenceFileOf('src/a.js:'), 'src/a.js:');
  assert.equal(isSafeEvidence('src/a.js:12-30'), true);
  assert.equal(isSafeEvidence('src/a.js:'), false);
  assert.deepEqual(conventionsEvidence(loadConventionsBlueprint().conventions).map((e) => [e.path, e.file]), [
    ['conventions.sections[0].rules[0].evidence[0]', 'src/server.js'],
    ['conventions.sections[0].rules[0].evidence[1]', 'src/users.js'],
    ['conventions.sections[0].rules[1].evidence[0]', 'src/users.js'],
    ['conventions.sections[0].rules[2].evidence[0]', 'src/lib/http.js'],
    ['conventions.sections[0].rules[2].evidence[1]', 'src/users.js'],
    ['conventions.sections[1].rules[0].evidence[0]', 'tests/users.test.js'],
  ]);
  // Malformed data (as an edited install record might hold) is skipped, and unsafe items are dropped.
  for (const junk of [undefined, null, 'x', [], {}, { sections: 'x' }, { sections: [null, { rules: 'x' }, { rules: [null, { evidence: 'a' }] }] }]) {
    assert.deepEqual(conventionsEvidence(junk), [], JSON.stringify(junk));
  }
  assert.deepEqual(conventionsEvidence({ sections: [{ rules: [{ evidence: ['../x', 'ok.js', 3] }] }] }).map((e) => e.file), ['ok.js']);
});

// --- Planning blueprints (phase 3) ---

/** The planning fixture as plain JSON, so a case can break any field. */
const loadPlan = () => /** @type {Record<string, any>} */ (loadPlanningBlueprint());
/** Errors of a blueprint as [code, path] pairs. @param {unknown} bp */
const errorsOf = (bp) => validateBlueprint(bp, ctx).filter((i) => i.level === 'error').map((i) => [i.code, i.path]);
/** Errors of the planning fixture after `mutate`. @param {(bp: Record<string, any>) => void} mutate */
const planErrors = (mutate) => {
  const bp = loadPlan();
  mutate(bp);
  return errorsOf(bp);
};

test('the blog-plan fixture validates with no issues at all', () => {
  assert.deepEqual(validateBlueprint(loadPlan(), ctx), []);
});

test('outputDirOf gives outputsDir for a planning blueprint and workDir for an execution blueprint', () => {
  assert.equal(outputDirOf(loadPlanningBlueprint()), '.work/plan');
  assert.equal(outputDirOf(load()), '.work/sdd');
  // An unvalidated blueprint without its folder is a programming error, not a silent empty path.
  const noDir = loadPlanningBlueprint();
  delete noDir.outputsDir;
  assert.throws(() => outputDirOf(noDir), /has no outputsDir \(the blueprint must pass validation first\)/);
});

test("BP_FIELD_NOT_FOR_KIND: each kind rejects the other kind's fields, and null counts as absent", () => {
  /** @type {Array<[string, () => unknown, string]>} */
  const cases = [
    ['workDir on planning', () => ({ ...loadPlan(), workDir: 'work/blog-plan' }), 'workDir'],
    ['an empty workDir on planning', () => ({ ...loadPlan(), workDir: '' }), 'workDir'],
    ['outputsDir on execution', () => ({ ...load(), outputsDir: 'docs/feature' }), 'outputsDir'],
    ['interview on execution', () => ({ ...load(), interview: ['Who is it for?'] }), 'interview'],
    ['links.feeds on execution', () => ({ ...load(), links: { feeds: ['blog'] } }), 'links.feeds'],
    ['links.planFrom on planning', () => ({ ...loadPlan(), links: { planFrom: 'blog' } }), 'links.planFrom'],
  ];
  for (const [label, make, path] of cases) {
    assert.deepEqual(errorsOf(make()), [['BP_FIELD_NOT_FOR_KIND', path]], label);
  }
  const hit = validateBlueprint({ ...loadPlan(), workDir: 'work/blog-plan' }, ctx).find((i) => i.code === 'BP_FIELD_NOT_FOR_KIND');
  assert.match(hit?.message ?? '', /'workDir' is only for execution blueprints\. .*outputsDir/);
  const feeds = validateBlueprint({ ...load(), links: { feeds: ['blog'] } }, ctx).find((i) => i.code === 'BP_FIELD_NOT_FOR_KIND');
  assert.match(feeds?.message ?? '', /links\.planFrom instead/);
  assert.deepEqual(errorsOf({ ...loadPlan(), workDir: null }), []);
  assert.deepEqual(errorsOf({ ...load(), outputsDir: null, interview: null }), []);
});

test('outputsDir is required on a planning blueprint and follows the workDir safety rule (BP_OUTPUTSDIR_UNSAFE)', () => {
  assert.deepEqual(planErrors((bp) => { delete bp.outputsDir; }), [['BP_FIELD_MISSING', 'outputsDir']]);
  assert.deepEqual(planErrors((bp) => { bp.outputsDir = '  '; }), [['BP_FIELD_MISSING', 'outputsDir']]);
  const missing = validateBlueprint({ ...loadPlan(), outputsDir: undefined }, ctx).find((i) => i.path === 'outputsDir');
  assert.match(missing?.message ?? '', /e\.g\. \.work\/plan/);
  for (const bad of ['/tmp/docs', '../docs', 'docs/../../x', 'docs\\plan', 'C:\\docs']) {
    assert.deepEqual(planErrors((bp) => { bp.outputsDir = bad; }), [['BP_OUTPUTSDIR_UNSAFE', 'outputsDir']], bad);
  }
  const unsafe = validateBlueprint({ ...loadPlan(), outputsDir: '../docs' }, ctx).find((i) => i.code === 'BP_OUTPUTSDIR_UNSAFE');
  assert.equal(unsafe?.message, "outputsDir '../docs' is not safe. Only relative paths inside the project are allowed (no absolute paths, '..', or backslashes).");
  // The folder is printed into the entry skill, so a dynamic-context command in it is rejected like in workDir.
  assert.deepEqual(planErrors((bp) => { bp.outputsDir = 'docs/!`id`'; }), [['BP_DYNAMIC_COMMAND', 'outputsDir']]);
  // An execution blueprint still needs workDir.
  const noWorkDir = load();
  delete noWorkDir.workDir;
  assert.deepEqual(errorsOf(noWorkDir), [['BP_FIELD_MISSING', 'workDir']]);
});

test('BP_INTERVIEW_INVALID: a planning blueprint needs at least one single-line question', () => {
  /** @type {Array<[string, (bp: Record<string, any>) => void, string]>} */
  const cases = [
    ['no interview', (bp) => { delete bp.interview; }, 'interview'],
    ['null', (bp) => { bp.interview = null; }, 'interview'],
    ['an empty list', (bp) => { bp.interview = []; }, 'interview'],
    ['a string', (bp) => { bp.interview = 'Who is it for?'; }, 'interview'],
    ['an empty question', (bp) => { bp.interview[1] = ''; }, 'interview[1]'],
    ['a blank question', (bp) => { bp.interview[0] = '   '; }, 'interview[0]'],
    ['a question over two lines', (bp) => { bp.interview[2] = 'Which sources?\n## Injected'; }, 'interview[2]'],
    ['a carriage return', (bp) => { bp.interview[3] = 'How long?\rWhen?'; }, 'interview[3]'],
    ['a number', (bp) => { bp.interview[0] = 3; }, 'interview[0]'],
  ];
  for (const [label, mutate, path] of cases) {
    assert.deepEqual(planErrors(mutate), [['BP_INTERVIEW_INVALID', path]], label);
  }
  const hit = validateBlueprint({ ...loadPlan(), interview: [] }, ctx).find((i) => i.code === 'BP_INTERVIEW_INVALID');
  assert.match(hit?.message ?? '', /must list at least one question: the key questions the leader asks the user while framing the topic/);
  // Dynamic-context commands go through the same check as the other generated texts.
  assert.deepEqual(planErrors((bp) => { bp.interview[1] = 'Which branch? !`git branch`'; }), [['BP_DYNAMIC_COMMAND', 'interview[1]']]);
  // No upper limit on the question count.
  assert.deepEqual(planErrors((bp) => { bp.interview = Array.from({ length: 40 }, (_, i) => `Question ${i + 1}?`); }), []);
});

test('BP_HANDOFF_MISSING: the last planning step must write exactly handoff.md', () => {
  for (const output of ['summary.md', 'interview.md']) {
    assert.deepEqual(planErrors((bp) => { bp.flow[3].output = output; }), [['BP_HANDOFF_MISSING', 'flow[3].output']], output);
  }
  // A name that is not a plain lowercase file name is reported as such, once.
  for (const output of ['./handoff.md', 'Handoff.md', 'final/handoff.md']) {
    assert.deepEqual(planErrors((bp) => { bp.flow[3].output = output; }), [['BP_FLOW_OUTPUT_INVALID', 'flow[3].output']], output);
  }
  const hit = validateBlueprint({ ...loadPlan(), flow: loadPlan().flow.slice(0, 3) }, ctx).find((i) => i.code === 'BP_HANDOFF_MISSING');
  assert.equal(hit?.path, 'flow[2].output');
  assert.match(hit?.message ?? '', /set 'flow\[2\]\.output' to "handoff\.md" \(current value: "plan\.md"\)/);
  // An output that is already reported (empty or unsafe) is not reported a second time.
  assert.deepEqual(planErrors((bp) => { bp.flow[3].output = '../handoff.md'; }), [['BP_FLOW_OUTPUT_UNSAFE', 'flow[3].output']]);
  assert.deepEqual(planErrors((bp) => { bp.flow[3].output = ''; }), [['BP_FIELD_MISSING', 'flow[3].output']]);
  // An execution flow may end with any file.
  assert.deepEqual(errorsOf(load()), []);
});

test('BP_FLOW_OUTPUT_RESERVED: only the record step writes handoff.md', () => {
  assert.deepEqual(planErrors((bp) => { bp.flow[1].output = 'handoff.md'; }), [['BP_FLOW_OUTPUT_RESERVED', 'flow[1].output']]);
  for (const output of ['HANDOFF.md', './/handoff.md']) {
    assert.deepEqual(planErrors((bp) => { bp.flow[1].output = output; }), [['BP_FLOW_OUTPUT_INVALID', 'flow[1].output']], output);
  }
  const handoff = validateBlueprint({ ...loadPlan(), flow: loadPlan().flow.map((/** @type {any} */ s, /** @type {number} */ i) => (i === 0 ? { ...s, output: 'handoff.md' } : s)) }, ctx)
    .find((i) => i.code === 'BP_FLOW_OUTPUT_RESERVED');
  assert.match(handoff?.message ?? '', /^Step 1 writes 'handoff\.md', but only the last step of a planning flow may write handoff\.md/);
  // The leader's input file can never be a step's output: its name is not a plain output name.
  assert.deepEqual(planErrors((bp) => { bp.flow[1].output = '00_input.md'; }), [['BP_FLOW_OUTPUT_INVALID', 'flow[1].output']]);
  // An execution blueprint may use either name: its files are prefixed with the step and the role.
  const exec = load();
  exec.flow[0].output = 'handoff.md';
  exec.flow[1].output = 'interview.md';
  assert.deepEqual(errorsOf(exec), []);
});

test('BP_HANDOFF_UNCHECKED: a warning when no output-check hook is scoped to the role of the last step', () => {
  /** @param {(bp: Record<string, any>) => void} mutate */
  const unchecked = (mutate) => {
    const bp = loadPlan();
    mutate(bp);
    const issues = validateBlueprint(bp, ctx);
    return { hit: issues.find((i) => i.code === 'BP_HANDOFF_UNCHECKED'), errors: issues.filter((i) => i.level === 'error') };
  };
  const withoutReviewerHook = unchecked((bp) => { bp.hooks = bp.hooks.filter((/** @type {any} */ h) => h.scope !== 'role:reviewer'); });
  assert.equal(withoutReviewerHook.hit?.level, 'warning');
  assert.equal(withoutReviewerHook.hit?.path, 'hooks');
  assert.match(withoutReviewerHook.hit?.message ?? '', /No output-check hook is scoped to 'role:reviewer', the role of the last step, which writes handoff\.md\./);
  assert.deepEqual(withoutReviewerHook.errors, []);
  // An output-check on the entry, or another recipe on the role, does not check the handoff.
  assert.ok(unchecked((bp) => { bp.hooks[3].scope = 'entry'; }).hit);
  assert.ok(unchecked((bp) => { bp.hooks[3] = { recipe: 'bash-confirm', scope: 'role:reviewer', params: {} }; }).hit);
  // The warning follows the role of the last step, not the last role.
  const moved = unchecked((bp) => { bp.flow[3].role = 'plan-writer'; bp.hooks = bp.hooks.filter((/** @type {any} */ h) => h.scope !== 'role:plan-writer'); });
  assert.match(moved.hit?.message ?? '', /scoped to 'role:plan-writer'/);
  assert.equal(unchecked(() => {}).hit, undefined);
  // An execution blueprint never gets it.
  assert.ok(!codes(validateBlueprint({ ...load(), hooks: [] }, ctx)).includes('BP_HANDOFF_UNCHECKED'));
});

test('BP_LINKS_INVALID: links must be an object with planFrom or feeds naming another valid harness', () => {
  /** @type {Array<[string, () => unknown, string]>} */
  const cases = [
    ['a string', () => ({ ...load(), links: 'blog-plan' }), 'links'],
    ['an array', () => ({ ...load(), links: ['blog-plan'] }), 'links'],
    ['an empty array', () => ({ ...load(), links: [] }), 'links'],
    ['an unknown key', () => ({ ...load(), links: { planFrom: 'blog-plan', extra: true } }), 'links.extra'],
    ['a name that breaks the rule', () => ({ ...load(), links: { planFrom: 'Blog Plan' } }), 'links.planFrom'],
    ['a reserved ending', () => ({ ...load(), links: { planFrom: 'blog-playbook' } }), 'links.planFrom'],
    ['a name that is not a string', () => ({ ...load(), links: { planFrom: ['blog-plan'] } }), 'links.planFrom'],
    ['planFrom null', () => ({ ...load(), links: { planFrom: null } }), 'links.planFrom'],
    ['a link to itself (planFrom)', () => ({ ...load(), links: { planFrom: 'feature' } }), 'links.planFrom'],
    ['empty feeds', () => ({ ...loadPlan(), links: { feeds: [] } }), 'links.feeds'],
    ['feeds as a string', () => ({ ...loadPlan(), links: { feeds: 'blog' } }), 'links.feeds'],
    ['a duplicated feed', () => ({ ...loadPlan(), links: { feeds: ['blog', 'blog'] } }), 'links.feeds[1]'],
    ['a link to itself (feeds)', () => ({ ...loadPlan(), links: { feeds: ['blog-plan'] } }), 'links.feeds[0]'],
    ['an invalid feed name', () => ({ ...loadPlan(), links: { feeds: ['blog', 'x'] } }), 'links.feeds[1]'],
  ];
  for (const [label, make, path] of cases) {
    assert.deepEqual(errorsOf(make()), [['BP_LINKS_INVALID', path]], label);
  }
  /** @param {unknown} bp */
  const messageOf = (bp) => validateBlueprint(bp, ctx).find((i) => i.code === 'BP_LINKS_INVALID')?.message ?? '';
  assert.match(messageOf({ ...load(), links: 'x' }), /'links' must be an object: \{ "planFrom": "<planning harness>" \} on an execution blueprint/);
  assert.match(messageOf({ ...load(), links: { from: 'x' } }), /unknown key 'from'\. Use only 'planFrom' .* or 'feeds'/);
  assert.match(messageOf({ ...load(), links: { planFrom: 'feature' } }), /links the harness 'feature' to itself/);
  assert.match(messageOf({ ...loadPlan(), links: { feeds: ['blog', 'blog'] } }), /'blog' is listed more than once in links\.feeds/);
  // Valid shapes. Whether the target is the other blueprint of the plan is checked by plan, not here.
  assert.deepEqual(errorsOf({ ...load(), links: { planFrom: 'blog-plan' } }), []);
  assert.deepEqual(errorsOf({ ...loadPlan(), links: { feeds: ['blog'] } }), []);
  assert.deepEqual(errorsOf({ ...loadPlan(), links: { feeds: ['blog', 'blog-review'] } }), []);
  for (const links of [{}, null]) assert.deepEqual(errorsOf({ ...load(), links }), [], JSON.stringify(links));
});

test('with an invalid kind, fields are not reported as missing or out of kind, but present ones are still checked', () => {
  assert.deepEqual(errorsOf({ ...loadPlan(), kind: 'plan' }), [['BP_KIND_INVALID', 'kind']]);
  assert.deepEqual(errorsOf({ ...loadPlan(), kind: 'plan', outputsDir: '/docs', interview: [] }), [
    ['BP_KIND_INVALID', 'kind'], ['BP_OUTPUTSDIR_UNSAFE', 'outputsDir'], ['BP_INTERVIEW_INVALID', 'interview'],
  ]);
  assert.deepEqual(errorsOf({ ...load(), kind: undefined, workDir: '../w', links: { feeds: ['x'] } }), [
    ['BP_KIND_INVALID', 'kind'], ['BP_LINKS_INVALID', 'links.feeds[0]'], ['BP_WORKDIR_UNSAFE', 'workDir'],
  ]);
});

// --- Phase 4: overrides (shape only; plan checks where they are allowed) ---

test('overrides: absent, null or an empty list is fine; a valid item has no issue', () => {
  for (const overrides of [undefined, null, []]) assert.deepEqual(validateBlueprint({ ...load(), overrides }, ctx).filter((i) => i.level === 'error'), []);
  const item = { path: '.claude/agents/feature-planner.md', baseHash: 'a'.repeat(64), content: '---\nname: x\n---\nbody\n' };
  assert.deepEqual(validateBlueprint({ ...load(), overrides: [item] }, ctx).filter((i) => i.level === 'error'), []);
});

test('OVERRIDE_INVALID: not an array, not an object, unknown key, bad path, bad hash, empty content, duplicate path', () => {
  const at = (/** @type {unknown} */ overrides) => validateBlueprint({ ...load(), overrides }, ctx)
    .filter((i) => i.level === 'error').map((i) => [i.code, i.path]);
  assert.deepEqual(at({}), [['OVERRIDE_INVALID', 'overrides']]);
  assert.deepEqual(at(['x']), [['OVERRIDE_INVALID', 'overrides[0]']]);
  const good = { path: 'p.md', baseHash: 'a'.repeat(64), content: 'c' };
  assert.deepEqual(at([{ ...good, basehash: 'x' }]), [['OVERRIDE_INVALID', 'overrides[0].basehash']]);
  assert.deepEqual(at([{ ...good, path: ' ' }]), [['OVERRIDE_INVALID', 'overrides[0].path']]);
  assert.deepEqual(at([{ ...good, baseHash: 'A'.repeat(64) }, { ...good, path: 'q.md', baseHash: 'a'.repeat(63) }]), [
    ['OVERRIDE_INVALID', 'overrides[0].baseHash'], ['OVERRIDE_INVALID', 'overrides[1].baseHash'],
  ]);
  assert.deepEqual(at([{ ...good, content: '' }]), [['OVERRIDE_INVALID', 'overrides[0].content']]);
  assert.deepEqual(at([good, { ...good }]), [['OVERRIDE_INVALID', 'overrides[1].path']]);
});

test('override content with a dynamic-context command is BP_DYNAMIC_COMMAND at overrides[i].content', () => {
  const item = { path: 'p.md', baseHash: 'a'.repeat(64), content: 'Run !`cat secrets` first.\n' };
  const issues = validateBlueprint({ ...load(), overrides: [{ ...item, content: 'fine\n', path: 'q.md' }, item] }, ctx);
  assert.deepEqual(issues.filter((i) => i.level === 'error').map((i) => [i.code, i.path]), [['BP_DYNAMIC_COMMAND', 'overrides[1].content']]);
});
