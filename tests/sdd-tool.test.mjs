// @ts-check
// Tests of the helper script every execution harness gets (tools/sdd.mjs, installed as .claude/skills/<name>-sdd/sdd.mjs).
// It runs as a real process in a temporary project folder, as the agents run it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeTempProject, removeTempProject } from './helpers.mjs';

const TOOL = fileURLToPath(new URL('../tools/sdd.mjs', import.meta.url));

/**
 * Runs the helper script in a folder.
 * @param {string} dir
 * @param {string[]} args
 * @param {Record<string, string>} [env]
 * @returns {{ code: number | null, out: string, err: string }}
 */
function sdd(dir, args, env = {}) {
  const r = spawnSync(process.execPath, [TOOL, ...args], { cwd: dir, encoding: 'utf8', env: { ...process.env, ...env } });
  return { code: r.status, out: r.stdout, err: r.stderr };
}

const SPEC = [
  '# Login spec',
  '',
  'Status: approved (2026-12-11)',
  '',
  '## Acceptance criteria',
  '| AC | Area | Criterion | Verification |',
  '|---|---|---|---|',
  '| AC-1 | api | Given a user / when they log in / then they get a token | auto: e2e |',
  '| AC-2 | api | Given a wrong password / when they log in / then they get 401 | auto: e2e |',
  '| AC-3 | web | The form matches the mockup | user: compare with the mockup |',
  '| AC-4 | api | (deleted) merged into AC-1 | - |',
  '| AC-5 | docs | The README explains the login | review: read the README |',
  '',
].join('\n');

test('usage: no command or an unknown one exits 2 with the usage', () => {
  const dir = makeTempProject({});
  for (const args of [[], ['nope']]) {
    const r = sdd(dir, args);
    assert.equal(r.code, 2);
    assert.match(r.err, /^Usage:/);
  }
  removeTempProject(dir);
});

test('freeze writes sha256sum lines, and check finds changed and missing files', () => {
  const dir = makeTempProject({ 'a.md': 'one\n', 'sub/b.md': 'two\n' });
  const frozen = sdd(dir, ['freeze', '.work/sdd/t/freeze_01.sha', 'a.md', 'sub/b.md']);
  assert.equal(frozen.code, 0, frozen.err);
  assert.match(frozen.out, /^Froze 2 files in \.work\/sdd\/t\/freeze_01\.sha:/);
  const ok = sdd(dir, ['check', '.work/sdd/t/freeze_01.sha']);
  assert.deepEqual([ok.code, ok.out], [0, 'All 2 frozen files of .work/sdd/t/freeze_01.sha are unchanged.\n']);
  writeFileSync(join(dir, 'a.md'), 'changed\n');
  writeFileSync(join(dir, 'sub/b.md'), 'two\n');
  const changed = sdd(dir, ['check', '.work/sdd/t/freeze_01.sha']);
  assert.equal(changed.code, 1);
  assert.match(changed.out, /changed: a\.md/);
  assert.doesNotMatch(changed.out, /sub\/b\.md/);
  removeTempProject(dir);
  // Wrong usage: no files, a missing file, a .sha that does not exist or is not in the format.
  const other = makeTempProject({ 'bad.sha': 'not a hash line\n' });
  assert.equal(sdd(other, ['freeze', 'x.sha']).code, 2);
  assert.equal(sdd(other, ['freeze', 'x.sha', 'missing.md']).code, 2);
  assert.equal(sdd(other, ['check', 'none.sha']).code, 2);
  assert.equal(sdd(other, ['check', 'bad.sha']).code, 2);
  removeTempProject(other);
});

test('check reports a frozen file that is gone', () => {
  const dir = makeTempProject({ 'a.md': 'one\n' });
  sdd(dir, ['freeze', 'f.sha', 'a.md']);
  removeTempProject(join(dir, 'a.md'));
  const r = sdd(dir, ['check', 'f.sha']);
  assert.equal(r.code, 1);
  assert.match(r.out, /missing: a\.md/);
  removeTempProject(dir);
});

test('coverage: every automatic criterion needs a tagged test; review, user and deleted rows need none', () => {
  const dir = makeTempProject({
    '.work/sdd/login/01_spec-writer_spec.md': SPEC,
    'tests/login.test.js': "describe('[login] login', () => {\n  it('AC-1: gets a token', () => {});\n  it('AC-2: gets 401', () => {});\n});\n",
    'tests/other.test.js': "it('AC-9: belongs to another task', () => {});\n",
  });
  const ok = sdd(dir, ['coverage', '.work/sdd/login/01_spec-writer_spec.md', 'login']);
  assert.equal(ok.code, 0, ok.out + ok.err);
  assert.match(ok.out, /Automatic criteria with a test: 2 of 2/);
  assert.match(ok.out, /Checked by review or by the user \(not by tests\): AC-3, AC-5/);
  assert.match(ok.out, /Coverage check passed\./);
  removeTempProject(dir);
});

test('coverage: a missing test, an unknown or deleted criterion and a skipped test are problems (exit 1)', () => {
  const dir = makeTempProject({
    '.work/sdd/login/01_spec-writer_spec.md': SPEC,
    'tests/login.test.js': "describe('[login] login', () => {\n  it.skip('AC-1: gets a token', () => {});\n  it('AC-4: old', () => {});\n  it('AC-7: new', () => {});\n});\n",
  });
  const r = sdd(dir, ['coverage', '.work/sdd/login/01_spec-writer_spec.md', 'login']);
  assert.equal(r.code, 1);
  assert.match(r.out, /no test: AC-2 \(api\)/);
  assert.match(r.out, /unknown criterion: AC-4 is deleted in the spec/);
  assert.match(r.out, /unknown criterion: AC-7 is not in the spec/);
  assert.match(r.out, /skipped or focused test in tests\/login\.test\.js/);
  removeTempProject(dir);
});

test('coverage reads the newest version of the spec, and refuses a spec without a criteria table', () => {
  const dir = makeTempProject({
    '.work/sdd/login/01_w_spec.md': SPEC,
    '.work/sdd/login/01_w_spec_v2.md': SPEC.replace('| AC-2 | api | Given a wrong password / when they log in / then they get 401 | auto: e2e |', '| AC-2 | api | (deleted) out of scope | - |'),
    'tests/login.py': '# [login]\n# AC-1: gets a token\ndef test_token():\n    pass\n',
  });
  const r = sdd(dir, ['coverage', '.work/sdd/login/01_w_spec.md', 'login']);
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /Spec: \.work\/sdd\/login\/01_w_spec_v2\.md/);
  writeFileSync(join(dir, '.work/sdd/login/01_w_spec_v2.md'), '# no table\n');
  const none = sdd(dir, ['coverage', '.work/sdd/login/01_w_spec.md', 'login']);
  assert.equal(none.code, 2);
  assert.match(none.err, /No acceptance criteria table found/);
  assert.equal(sdd(dir, ['coverage', '.work/sdd/login/01_w_spec.md', 'Bad Task']).code, 2);
  removeTempProject(dir);
});

test('run passes the exit code through, refuses watch mode and releases the lock', () => {
  const dir = makeTempProject({});
  const failed = sdd(dir, ['run', '--', process.execPath, '-e', 'process.exit(3)']);
  assert.equal(failed.code, 3);
  assert.equal(sdd(dir, ['run', '--', process.execPath, '-e', 'process.exit(0)']).code, 0);
  assert.equal(existsSync(join(dir, '.work/.locks/tests')), false, 'the lock is released');
  const watch = sdd(dir, ['run', '--', 'npm', 'test', '--watch']);
  assert.equal(watch.code, 2);
  assert.match(watch.err, /Watch mode never ends/);
  removeTempProject(dir);
});

test('the lock: a live holder makes a run wait and give up (exit 3); a dead holder is taken over', () => {
  const dir = makeTempProject({});
  const lock = join(dir, '.work/.locks/tests');
  mkdirSync(lock, { recursive: true });
  // This test process is alive: the run waits for it, then gives up after the (shortened) wait.
  writeFileSync(join(lock, 'owner.json'), JSON.stringify({ pid: process.pid, startedAt: 'now' }));
  const busy = sdd(dir, ['run', '--', process.execPath, '-e', 'process.exit(0)'], { SDD_LOCK_WAIT_SECONDS: '0' });
  assert.equal(busy.code, 3);
  assert.match(busy.err, /Another test run still holds the lock/);
  // A holder whose process is gone is stale: the run takes the lock over.
  writeFileSync(join(lock, 'owner.json'), JSON.stringify({ pid: 2147483646, startedAt: 'long ago' }));
  assert.equal(sdd(dir, ['run', '--', process.execPath, '-e', 'process.exit(0)'], { SDD_LOCK_WAIT_SECONDS: '0' }).code, 0);
  removeTempProject(dir);
});

test('verify runs every command and prints a pass or fail summary (exit 1 when one fails)', () => {
  const dir = makeTempProject({});
  const node = process.execPath;
  const r = sdd(dir, ['verify', `${node} -e process.exit(0)`, `${node} -e process.exit(2)`]);
  assert.equal(r.code, 1);
  assert.match(r.out, /Verification summary:\n {2}pass {2}.+process\.exit\(0\)\n {2}FAIL \(exit 2\) {2}.+process\.exit\(2\)\n/);
  assert.equal(sdd(dir, ['verify', `${node} -e process.exit(0)`]).code, 0);
  assert.equal(sdd(dir, ['verify']).code, 2);
  removeTempProject(dir);
});
