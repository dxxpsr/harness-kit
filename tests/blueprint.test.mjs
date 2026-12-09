// @ts-check
// Tests for blueprint validation (validateBlueprint) and the name helpers.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { validateBlueprint, agentNameOf, playbookNameOf, isSafeRelativePath } from '../scripts/lib/blueprint.mjs';
import { loadRecipes } from '../scripts/lib/recipes.mjs';
import { ENV_DENY_RULES, envExceptionRule, HOOK_EVENTS, PATHS } from '../scripts/lib/constants.mjs';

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
  assert.ok(codes(validateBlueprint({ ...load(), schemaVersion: 2 }, ctx)).includes('BP_SCHEMA_VERSION'));
});

test('name rules', () => {
  assert.ok(codes(validateBlueprint({ ...load(), name: 'Feature Team' }, ctx)).includes('BP_NAME_INVALID'));
  assert.ok(codes(validateBlueprint({ ...load(), name: 'a' }, ctx)).includes('BP_NAME_INVALID'));
  assert.ok(codes(validateBlueprint({ ...load(), name: 'a'.repeat(41) }, ctx)).includes('BP_NAME_INVALID'));
  assert.ok(codes(validateBlueprint({ ...load(), name: 'feature--x' }, ctx)).includes('BP_NAME_INVALID'));
});

test('kind and language value checks', () => {
  assert.ok(codes(validateBlueprint({ ...load(), kind: 'weird' }, ctx)).includes('BP_KIND_INVALID'));
  assert.ok(codes(validateBlueprint({ ...load(), language: 'fr' }, ctx)).includes('BP_LANGUAGE_INVALID'));
});

/** Clones the role up to count roles (only the id differs). */
function withRoles(count) {
  const bp = load();
  const base = bp.roles[0];
  bp.roles = Array.from({ length: count }, (_, i) => ({ ...base, id: `role${i}` }));
  bp.flow = bp.roles.map((r, i) => ({ step: i + 1, role: r.id, input: 'x', output: `o${i}.md` }));
  bp.hooks = [];
  return bp;
}

test('any number of roles is allowed: no role-count warning or error', () => {
  // Why: a large project may need a large team, so the role count is the designer's call, not a validation rule.
  for (const n of [1, 6, 9, 20]) {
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

test('the planning kind and conventions are not supported yet', () => {
  assert.ok(codes(validateBlueprint({ ...load(), kind: 'planning' }, ctx)).includes('NOT_SUPPORTED_YET'));
  assert.ok(codes(validateBlueprint({ ...load(), conventions: { rules: [] } }, ctx)).includes('NOT_SUPPORTED_YET'));
  assert.ok(codes(validateBlueprint({ ...load(), links: ['a'] }, ctx)).includes('NOT_SUPPORTED_YET'));
  assert.ok(codes(validateBlueprint({ ...load(), sharedSkills: [{}] }, ctx)).includes('NOT_SUPPORTED_YET'));
  // Empty values are allowed.
  assert.ok(!codes(validateBlueprint({ ...load(), links: [], sharedSkills: [] }, ctx)).includes('NOT_SUPPORTED_YET'));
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
