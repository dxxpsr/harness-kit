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

const recipesDir = fileURLToPath(new URL('../recipes', import.meta.url));
const recipes = loadRecipes(recipesDir);
const envGuard = /** @type {import('../scripts/lib/types.mjs').Recipe} */ (recipes.get('env-guard'));
const outputCheck = /** @type {import('../scripts/lib/types.mjs').Recipe} */ (recipes.get('output-check'));

test('loads the two recipes', () => {
  assert.deepEqual([...recipes.keys()].sort(), ['env-guard', 'output-check']);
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
