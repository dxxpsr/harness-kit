// @ts-check
// Tests for the recipe loader, parameter validation, and hook group builder.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadRecipes, validateHookParams, buildHookGroup, hookScriptPath, HOOK_COMMAND_STYLE } from '../scripts/lib/recipes.mjs';
import { ENV_EXCEPTION_PATTERN, ENV_EXCEPTIONS_MAX } from '../scripts/lib/constants.mjs';
import { loadRecipesWithFakes } from './helpers.mjs';

const recipesDir = fileURLToPath(new URL('../recipes', import.meta.url));
const recipes = loadRecipes(recipesDir);
const envGuard = /** @type {import('../scripts/lib/types.mjs').Recipe} */ (recipes.get('env-guard'));
const outputCheck = /** @type {import('../scripts/lib/types.mjs').Recipe} */ (recipes.get('output-check'));

test('loads the six recipes', () => {
  assert.deepEqual([...recipes.keys()].sort(), ['auto-format', 'bash-confirm', 'env-guard', 'lint-feedback', 'output-check', 'protect-paths']);
  assert.equal(HOOK_COMMAND_STYLE, 'exec');
});

test('env-guard carries its script source and output-check does not', () => {
  assert.match(String(envGuard.scriptSource), /findSecretFileMention/);
  assert.equal(outputCheck.scriptSource, undefined);
  assert.equal(outputCheck.type, 'prompt');
  assert.equal(outputCheck.event, 'Stop');
});

test('hookScriptPath', () => {
  assert.equal(hookScriptPath('env-guard'), '.claude/hooks/harness-kit/env-guard.mjs');
});

test('env-guard is built in exec form (command/args) and uses the braced placeholder', () => {
  const g = buildHookGroup(envGuard, { allow: ['.env.example', '.env.sample'] });
  assert.equal(g.matcher, 'Bash');
  assert.equal(g.hooks.length, 1);
  assert.equal(g.hooks[0].type, 'command');
  assert.equal(g.hooks[0].command, 'node');
  assert.deepEqual(g.hooks[0].args, [
    '${CLAUDE_PROJECT_DIR}/.claude/hooks/harness-kit/env-guard.mjs',
    '--allow', '.env.example', '--allow', '.env.sample',
  ]);
});

test('the output-check prompt contains the checklist and the contract wording, and has no matcher', () => {
  const g = buildHookGroup(outputCheck, { checklist: ['Facts checked', 'Spelling corrected'] });
  assert.equal('matcher' in g, false);
  assert.equal(g.hooks[0].type, 'prompt');
  const p = String(g.hooks[0].prompt);
  assert.match(p, /- Facts checked\n- Spelling corrected/);
  assert.match(p, /\$ARGUMENTS/);
  assert.match(p, /last_assistant_message/);
  assert.match(p, /\{"ok": true\}/);
  assert.match(p, /\{"ok": false, "reason"/);
  assert.doesNotMatch(p, /impossible/);
  assert.doesNotMatch(p, /\{\{checklist\}\}/);
});

test('parameter validation', () => {
  assert.deepEqual(validateHookParams(envGuard, { allow: ['$(rm)'] }).map((i) => i.code), ['HOOK_PARAM_PATTERN']);
  assert.deepEqual(validateHookParams(outputCheck, {}).map((i) => i.code), ['HOOK_PARAM_MISSING']);
  assert.deepEqual(validateHookParams(outputCheck, { checklist: 'x' }).map((i) => i.code), ['HOOK_PARAM_TYPE']);
  assert.deepEqual(validateHookParams(outputCheck, { checklist: [1] }).map((i) => i.code), ['HOOK_PARAM_TYPE']);
  assert.deepEqual(validateHookParams(outputCheck, { checklist: Array(11).fill('a') }).map((i) => i.code), ['HOOK_PARAM_TYPE']);
  assert.deepEqual(validateHookParams(outputCheck, { checklist: ['ok'] }), []);
  assert.deepEqual(validateHookParams(envGuard, { allow: ['.env.example'] }), []);
});

test('building throws for parameters that fail validation', () => {
  assert.throws(() => buildHookGroup(envGuard, { allow: ['$(rm)'] }), /env-guard/);
});

test('an invalid recipe.json throws with the recipe id and the reason', () => {
  const dir = mkdtempSync(join(tmpdir(), 'hk-recipes-'));
  try {
    mkdirSync(join(dir, 'bad'));
    writeFileSync(join(dir, 'bad', 'recipe.json'), JSON.stringify({ id: 'bad', type: 'weird' }));
    assert.throws(() => loadRecipes(dir), /bad/);
    mkdirSync(join(dir, 'broken'));
    writeFileSync(join(dir, 'broken', 'recipe.json'), '{');
    assert.throws(() => loadRecipes(dir), /broken|bad/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// --- Final-review regressions ---

test('I3/I4: the env-guard allow parameter is optional and uses the same rules as the blueprint', () => {
  const allow = envGuard.params.allow;
  assert.equal(allow.required, false);
  assert.equal(allow.maxItems, ENV_EXCEPTIONS_MAX);
  assert.equal(allow.itemPattern, ENV_EXCEPTION_PATTERN.source);
  assert.deepEqual(validateHookParams(envGuard, { allow: [] }), []);
  // No exceptions: the hook runs without any --allow flag.
  assert.deepEqual(buildHookGroup(envGuard, { allow: [] }).hooks[0].args, ['${CLAUDE_PROJECT_DIR}/.claude/hooks/harness-kit/env-guard.mjs']);
  for (const bad of ['.env', '.envrc', '.env.local']) {
    assert.deepEqual(validateHookParams(envGuard, { allow: [bad] }).map((i) => i.code), ['HOOK_PARAM_PATTERN'], bad);
  }
});

test('I6: output-check accepts after one rework round (stop_hook_active) so it cannot loop forever', () => {
  const p = String(buildHookGroup(outputCheck, { checklist: ['Facts checked'] }).hooks[0].prompt);
  assert.match(p, /stop_hook_active/);
  assert.match(p, /If it is true[^\n]*reply exactly \{"ok": true\}/);
  // The rule comes before the checklist judgement, so the model applies it first.
  assert.ok(p.indexOf('stop_hook_active') < p.indexOf('Checklist:'));
  // The existing contract stays.
  assert.match(p, /\$ARGUMENTS/);
  assert.match(p, /last_assistant_message/);
  assert.match(p, /\{"ok": false, "reason"/);
});

// --- Parameter choices and detected tooling (phase 2) ---

/**
 * Writes one recipe folder with the given params into a fresh recipes folder and loads it.
 * @param {Record<string, unknown>} params
 */
function loadWithParams(params) {
  const dir = mkdtempSync(join(tmpdir(), 'hk-recipes-'));
  try {
    mkdirSync(join(dir, 'probe'));
    writeFileSync(join(dir, 'probe', 'recipe.json'), JSON.stringify({
      id: 'probe', title: 'Probe', summary: 'Probe recipe.', event: 'PostToolUse', matcher: 'Write',
      type: 'command', scopes: ['role'], runtime: 'node', script: 'script.mjs', params,
    }));
    writeFileSync(join(dir, 'probe', 'script.mjs'), 'process.exit(0);\n');
    return loadRecipes(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test('a parameter with valid choices and detected loads', () => {
  const r = loadWithParams({ tool: { type: 'string[]', required: true, choices: ['a', 'b'], detected: 'linters' } });
  assert.deepEqual(r.get('probe')?.params.tool, { type: 'string[]', required: true, choices: ['a', 'b'], detected: 'linters' });
  const fake = loadRecipesWithFakes().get('fake-format');
  assert.equal(fake?.params.formatter.detected, 'formatters');
  assert.deepEqual(fake?.params.formatter.choices, ['prettier', 'biome', 'black']);
});

test('parseRecipe rejects malformed choices and an unknown detected kind', () => {
  /** @type {Array<[unknown, unknown, RegExp]>} */
  const cases = [
    ['prettier', undefined, /choices of the parameter 'tool'/],
    [[], undefined, /choices of the parameter 'tool'/],
    [['prettier', 3], undefined, /choices of the parameter 'tool'/],
    [['prettier', ''], undefined, /choices of the parameter 'tool'/],
    [undefined, 'formatter', /detected of the parameter 'tool' must be one of formatters, linters/],
    [undefined, 'languages', /detected of the parameter 'tool'/],
    [undefined, ['formatters'], /detected of the parameter 'tool'/],
  ];
  for (const [choices, detected, re] of cases) {
    const tool = { type: 'string[]', required: true, ...(choices === undefined ? {} : { choices }), ...(detected === undefined ? {} : { detected }) };
    assert.throws(() => loadWithParams({ tool }), (e) => e instanceof Error && /The recipe 'probe' is invalid/.test(e.message) && re.test(e.message), JSON.stringify(tool));
  }
});

test('HOOK_PARAM_CHOICE: an item outside choices is reported at its index with the allowed values', () => {
  const fake = /** @type {import('../scripts/lib/types.mjs').Recipe} */ (loadRecipesWithFakes().get('fake-format'));
  assert.deepEqual(validateHookParams(fake, { formatter: ['prettier'] }), []);
  const issues = validateHookParams(fake, { formatter: ['gofmt'] });
  assert.deepEqual(issues.map((i) => [i.level, i.code, i.path]), [['error', 'HOOK_PARAM_CHOICE', 'params.formatter[0]']]);
  assert.match(issues[0].message, /"gofmt"/);
  assert.match(issues[0].message, /prettier, biome, black/);
  // The tooling check is not part of parameter validation: an undetected but allowed value passes here.
  assert.deepEqual(validateHookParams(fake, { formatter: ['black'] }), []);
  assert.throws(() => buildHookGroup(fake, { formatter: ['gofmt'] }), /fake-format/);
  assert.deepEqual(buildHookGroup(fake, { formatter: ['prettier'] }).hooks[0].args, [
    '${CLAUDE_PROJECT_DIR}/.claude/hooks/harness-kit/fake-format.mjs', '--formatter', 'prettier',
  ]);
});

// --- The four harness hook recipes (phase 2) ---

/** @param {string} id @returns {import('../scripts/lib/types.mjs').Recipe} */
const recipe = (id) => /** @type {import('../scripts/lib/types.mjs').Recipe} */ (recipes.get(id));

/** @type {Array<[string, string, string, string, string]>} id, event, matcher, param, flag */
const HARNESS_HOOKS = [
  ['bash-confirm', 'PreToolUse', 'Bash', 'extra', '--confirm'],
  ['auto-format', 'PostToolUse', 'Write|Edit|MultiEdit', 'formatter', '--formatter'],
  ['lint-feedback', 'PostToolUse', 'Write|Edit|MultiEdit', 'linter', '--linter'],
  ['protect-paths', 'PreToolUse', 'Write|Edit|MultiEdit|NotebookEdit', 'paths', '--path'],
];

test('the harness hook recipes are node command recipes for roles and the entry, with their script source', () => {
  for (const [id, event, matcher, param, flag] of HARNESS_HOOKS) {
    const r = recipe(id);
    assert.equal(r.type, 'command', id);
    assert.equal(r.runtime, 'node', id);
    assert.equal(r.script, 'script.mjs', id);
    assert.deepEqual(r.scopes, ['role', 'entry'], id);
    assert.equal(r.event, event, id);
    assert.equal(r.matcher, matcher, id);
    assert.deepEqual(r.argFlags, { [param]: flag }, id);
    assert.deepEqual(Object.keys(r.params), [param], id);
    assert.match(String(r.scriptSource), /^\/\/ @ts-check\n/, id);
    // Scripts are copied into the user's project alone, so they may import only Node built-ins.
    const imports = [...String(r.scriptSource).matchAll(/^import .* from '([^']+)';$/gm)].map((m) => m[1]);
    assert.ok(imports.length > 0 && imports.every((m) => m.startsWith('node:')), `${id}: ${imports.join(', ')}`);
  }
});

test('no hook script writes a control character in a regex literal', () => {
  // Measured in the phase 2 trial: the scripts are copied into `.claude/hooks/harness-kit/`, and a project whose
  // `eslint .` covers that folder failed ESLint's recommended `no-control-regex` rule on `/\u001b.../`.
  for (const [id, r] of recipes) {
    if (typeof r.scriptSource !== 'string') continue;
    assert.doesNotMatch(r.scriptSource, /\/[^/\n]*\\(?:u00[01][0-9A-Fa-f]|x[01][0-9A-Fa-f])[^/\n]*\/[dgimsuyv]*/, id);
  }
});

test('the titles and summaries are the plain words shown in the preview', () => {
  assert.equal(recipe('bash-confirm').title, 'Dangerous command check');
  assert.equal(recipe('bash-confirm').summary, 'Asks before a Bash command that deletes files recursively or by force, discards or rewrites git history, pushes to a remote, publishes a package, deploys, or drops data.');
  assert.equal(recipe('auto-format').title, 'Auto-format');
  assert.equal(recipe('auto-format').summary, "Right after a file is written or edited, formats it with the project's own formatter.");
  assert.equal(recipe('lint-feedback').title, 'Lint feedback');
  assert.equal(recipe('lint-feedback').summary, "Right after a file is written or edited, runs the project's linter on it and tells Claude about any problems so it fixes them.");
  assert.equal(recipe('protect-paths').title, 'Protected paths');
  assert.equal(recipe('protect-paths').summary, 'Asks before Claude writes or edits a protected path, such as a lockfile or a migration.');
});

test('the formatter and linter parameters: one required item from the choices, tied to the detected tooling', () => {
  assert.deepEqual(recipe('auto-format').params.formatter, {
    type: 'string[]', required: true, maxItems: 1, choices: ['prettier', 'biome', 'black', 'ruff', 'gofmt', 'rustfmt'], detected: 'formatters',
  });
  assert.deepEqual(recipe('lint-feedback').params.linter, {
    type: 'string[]', required: true, maxItems: 1, choices: ['eslint', 'biome', 'ruff'], detected: 'linters',
  });
  for (const [id, param, good, bad] of /** @type {Array<[string, string, string[], string]>} */ ([
    ['auto-format', 'formatter', ['prettier', 'biome', 'black', 'ruff', 'gofmt', 'rustfmt'], 'eslint'],
    ['lint-feedback', 'linter', ['eslint', 'biome', 'ruff'], 'prettier'],
  ])) {
    const r = recipe(id);
    for (const value of good) assert.deepEqual(validateHookParams(r, { [param]: [value] }), [], `${id} ${value}`);
    const codes = (/** @type {Record<string, unknown>} */ params) => validateHookParams(r, params).map((i) => i.code);
    assert.deepEqual(codes({ [param]: [bad] }), ['HOOK_PARAM_CHOICE'], id);
    assert.deepEqual(codes({ [param]: ['npx prettier'] }), ['HOOK_PARAM_CHOICE'], id);
    assert.deepEqual(codes({ [param]: [good[0], good[1]] }), ['HOOK_PARAM_TYPE'], id);
    assert.deepEqual(codes({ [param]: [] }), ['HOOK_PARAM_MISSING'], id);
    assert.deepEqual(codes({}), ['HOOK_PARAM_MISSING'], id);
    assert.deepEqual(codes({ [param]: good[0] }), ['HOOK_PARAM_TYPE'], id);
  }
});

test('bash-confirm extra: optional command prefixes, at most 20', () => {
  const r = recipe('bash-confirm');
  assert.deepEqual(r.params.extra, { type: 'string[]', required: false, maxItems: 20, itemPattern: '^[A-Za-z0-9][A-Za-z0-9 ._:/@+=-]{0,79}$' });
  assert.deepEqual(validateHookParams(r, {}), []);
  assert.deepEqual(validateHookParams(r, { extra: [] }), []);
  const good = ['make deploy', 'scripts/release.sh', 'rails db:drop', 'npm run release', 'terraform -chdir=infra apply', 'gh release create', 'x'.repeat(80)];
  assert.deepEqual(validateHookParams(r, { extra: good }), []);
  for (const bad of ['./deploy.sh', '-rf', ' make', '$(rm -rf /)', 'make; rm', 'a && b', 'a | b', 'echo "x"', 'a\nb', '`x`', 'x'.repeat(81), 'a\\b']) {
    assert.deepEqual(validateHookParams(r, { extra: [bad] }).map((i) => i.code), ['HOOK_PARAM_PATTERN'], JSON.stringify(bad));
  }
  assert.deepEqual(validateHookParams(r, { extra: Array(21).fill('make deploy') }).map((i) => i.code), ['HOOK_PARAM_TYPE']);
  assert.deepEqual(validateHookParams(r, { extra: Array(20).fill('make deploy') }), []);
});

test('protect-paths paths: required relative paths or globs, without .., a leading /, or a backslash, at most 30', () => {
  const r = recipe('protect-paths');
  assert.equal(r.params.paths.required, true);
  assert.equal(r.params.paths.maxItems, 30);
  const good = ['package-lock.json', 'migrations/', 'prisma/migrations/', 'db/schema.rb', '*.lock', 'src/**/generated/*.ts',
    '.github/workflows/', 'packages/*/CHANGELOG.md', '@scope/pkg+x_y-z.json', '**'];
  assert.deepEqual(validateHookParams(r, { paths: good }), []);
  for (const bad of ['../secrets', 'a/../b', 'a..b', '/etc/passwd', 'a\\b', 'C:\\x', './package.json', 'a/./b', '.', 'a//b',
    '$HOME/x', 'my file.txt', 'a?b', '{a,b}', '[ab]', '~/x', 'a;b', 'x'.repeat(201)]) {
    assert.deepEqual(validateHookParams(r, { paths: [bad] }).map((i) => i.code), ['HOOK_PARAM_PATTERN'], JSON.stringify(bad));
  }
  assert.deepEqual(validateHookParams(r, { paths: [] }).map((i) => i.code), ['HOOK_PARAM_MISSING']);
  assert.deepEqual(validateHookParams(r, {}).map((i) => i.code), ['HOOK_PARAM_MISSING']);
  assert.deepEqual(validateHookParams(r, { paths: Array(31).fill('a.json') }).map((i) => i.code), ['HOOK_PARAM_TYPE']);
  assert.deepEqual(validateHookParams(r, { paths: Array(30).fill('a.json') }), []);
});

test('the harness hook groups run the shared script with one flag pair per item', () => {
  const script = (/** @type {string} */ id) => `\${CLAUDE_PROJECT_DIR}/.claude/hooks/harness-kit/${id}.mjs`;
  /** @type {Array<[string, Record<string, unknown>, string, string[]]>} */
  const cases = [
    ['bash-confirm', { extra: ['make deploy', 'scripts/release.sh'] }, 'Bash', ['--confirm', 'make deploy', '--confirm', 'scripts/release.sh']],
    ['bash-confirm', {}, 'Bash', []],
    ['auto-format', { formatter: ['prettier'] }, 'Write|Edit|MultiEdit', ['--formatter', 'prettier']],
    ['lint-feedback', { linter: ['ruff'] }, 'Write|Edit|MultiEdit', ['--linter', 'ruff']],
    ['protect-paths', { paths: ['package-lock.json', 'migrations/'] }, 'Write|Edit|MultiEdit|NotebookEdit', ['--path', 'package-lock.json', '--path', 'migrations/']],
  ];
  for (const [id, params, matcher, flags] of cases) {
    const g = buildHookGroup(recipe(id), params);
    assert.equal(g.matcher, matcher, id);
    assert.deepEqual(g.hooks, [{ type: 'command', command: 'node', args: [script(id), ...flags] }], id);
  }
  assert.throws(() => buildHookGroup(recipe('auto-format'), { formatter: ['npx'] }), /auto-format/);
  assert.throws(() => buildHookGroup(recipe('protect-paths'), { paths: ['../x'] }), /protect-paths/);
});

test('the fake test recipes still load next to the real ones', () => {
  const all = loadRecipesWithFakes();
  assert.deepEqual([...all.keys()].sort(), ['auto-format', 'bash-confirm', 'env-guard', 'fake-format', 'fake-lint', 'lint-feedback', 'output-check', 'protect-paths']);
});
