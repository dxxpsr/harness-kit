// @ts-check
// env-guard script tests: the detection regex and the stdin/stdout contract.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { findSecretFileMention, buildAskOutput } from '../recipes/env-guard/script.mjs';

const scriptPath = fileURLToPath(new URL('../recipes/env-guard/script.mjs', import.meta.url));

/** @type {Array<[string, string | null]>} */
const cases = [
  ['cat .env', '.env'], ['cat ./.env', '.env'], ['cat apps/web/.env.local', '.env.local'],
  ['source .envrc', '.envrc'], ['docker run --env-file .env app', '.env'], ['cat ".env.production"', '.env.production'],
  ['FOO=.env cat x', '.env'], ['cat .env;ls', '.env'], ['cat <.env', '.env'],
  ['cat .env.example', null], ['node -e "console.log(process.env.HOME)"', null], ['echo $ENV_HOME', null],
  ['cat .env.*', '.env.*'], ['cat .env*', '.env*'], ['cat .env?', '.env?'], ['cat .env{,.local}', '.env{'],
  ['cat .env,', '.env'], ['cat .env}', '.env'], ['cat `echo .env`', '.env'], ['cat .env\\', '.env'],
  ['cat .env#x', '.env'], ['cat .env.local.', '.env.local'], ['head -c9 .env.', '.env'],
  ['cat .ENV', '.ENV'], ['cat .Env.Local', '.Env.Local'], ['cat .ENV.EXAMPLE', null], ['cat .env.example*', '.env.example*'],
  ['echo process.env.X', null], ['cat .environment', null],
  ['grep -r KEY .', null], ['cat foo.env', null], ['cat .environment', null], ['', null],
];
for (const [cmd, want] of cases) {
  test(`verdict: ${cmd}`, () => assert.equal(findSecretFileMention(cmd, ['.env.example']), want));
}

test('names on the allow list are skipped and the next candidate is found', () => {
  assert.equal(findSecretFileMention('cat .env.example .env', ['.env.example']), '.env');
  assert.equal(findSecretFileMention('cat .env.example', []), '.env.example');
});

test('buildAskOutput format', () => {
  const o = buildAskOutput('.env');
  assert.equal(o.hookSpecificOutput.hookEventName, 'PreToolUse');
  assert.equal(o.hookSpecificOutput.permissionDecision, 'ask');
  assert.match(o.hookSpecificOutput.permissionDecisionReason, /\.env/);
});

/** @param {string} input @param {string[]} [args] */
const run = (input, args = ['--allow', '.env.example']) =>
  spawnSync('node', [scriptPath, ...args], { input, encoding: 'utf8' });

test('Bash input on stdin produces ask JSON', () => {
  const r = run(JSON.stringify({ tool_name: 'Bash', tool_input: { command: 'cat .env' } }));
  assert.equal(r.status, 0);
  assert.equal(JSON.parse(r.stdout).hookSpecificOutput.permissionDecision, 'ask');
});

test('touching only an allowed name exits 0 with no output', () => {
  const r = run(JSON.stringify({ tool_name: 'Bash', tool_input: { command: 'cat .env.example' } }));
  assert.equal(r.status, 0);
  assert.equal(r.stdout, '');
});

test('a non-Bash tool or broken stdin exits 0 quietly', () => {
  const read = run(JSON.stringify({ tool_name: 'Read', tool_input: { file_path: '.env' } }));
  assert.equal(read.status, 0);
  assert.equal(read.stdout, '');
  const broken = run('{');
  assert.equal(broken.status, 0);
  assert.equal(broken.stdout, '');
  assert.match(broken.stderr, /env-guard/);
  const noCmd = run(JSON.stringify({ tool_name: 'Bash', tool_input: {} }));
  assert.equal(noCmd.status, 0);
  assert.equal(noCmd.stdout, '');
});

test('never prints secret file contents', () => {
  const r = run(JSON.stringify({ tool_name: 'Bash', tool_input: { command: 'cat .env' } }));
  assert.ok(!r.stdout.includes('SECRET='));
});

test('I2: run through a symlinked folder, the hook still answers (no silent no-op)', () => {
  const tmp = mkdtempSync(join(tmpdir(), 'hk-guard-link-'));
  try {
    const link = join(tmp, 'linked-hooks');
    symlinkSync(dirname(scriptPath), link, 'dir');
    const input = JSON.stringify({ tool_name: 'Bash', tool_input: { command: 'cat .env' } });
    const r = spawnSync(process.execPath, [join(link, 'script.mjs'), '--allow', '.env.example'], { input, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(JSON.parse(r.stdout).hookSpecificOutput.permissionDecision, 'ask');
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});
