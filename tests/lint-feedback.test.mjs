// @ts-check
// lint-feedback script tests: the linter table, the command for each file, the feedback built from a linter run, and
// real runs of the script against stand-in linter programs in a temporary project.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { delimiter, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { LINTERS, MAX_FEEDBACK_CHARS, buildLintCommand, buildLintFeedback } from '../recipes/lint-feedback/script.mjs';
import { makeTempProject, removeTempProject, writeFakeTool, makeNodeOnlyPathDir, readFakeToolLog } from './helpers.mjs';

const scriptPath = fileURLToPath(new URL('../recipes/lint-feedback/script.mjs', import.meta.url));
// The stand-in programs are Node scripts started through their `#!` line, which native Windows does not run.
const skipOnWindows = process.platform === 'win32' ? 'stand-in programs need a POSIX shebang' : false;

test('the linter table: extensions, arguments and lookup per linter', () => {
  assert.deepEqual(LINTERS, {
    eslint: { extensions: ['js', 'jsx', 'ts', 'tsx', 'mjs', 'cjs', 'vue'], args: ['--no-color'], lookup: 'node-modules' },
    biome: { extensions: ['js', 'jsx', 'ts', 'tsx', 'mjs', 'cjs', 'json', 'jsonc', 'css'], args: ['lint', '--colors=off'], lookup: 'node-modules' },
    ruff: { extensions: ['py', 'pyi'], args: ['check', '--output-format', 'concise'], lookup: 'venv-then-path' },
  });
  assert.ok(Object.isFrozen(LINTERS));
  assert.equal(MAX_FEEDBACK_CHARS, 3000);
});

test('buildLintCommand: the exact arguments, and null for files the linter does not handle', () => {
  /** @type {Array<[string, string, string[] | null]>} */
  const cases = [
    ['eslint', 'src/App.vue', ['--no-color', 'src/App.vue']], ['eslint', 'a.cjs', ['--no-color', 'a.cjs']],
    ['biome', 'styles/x.css', ['lint', '--colors=off', 'styles/x.css']], ['ruff', 'pkg/app.py', ['check', '--output-format', 'concise', 'pkg/app.py']],
    ['eslint', '-odd.ts', ['--no-color', './-odd.ts']],
    ['eslint', 'data.json', null], ['biome', 'App.vue', null], ['ruff', 'app.js', null], ['eslint', 'README.md', null],
    ['eslint', '.env.local.js', null], ['ruff', '.env/site.py', null], ['eslint', '.npmrc', null],
    ['prettier', 'a.js', null], ['__proto__', 'a.js', null],
  ];
  for (const [linter, rel, args] of cases) {
    const command = buildLintCommand(linter, rel);
    assert.deepEqual(command?.args ?? null, args, `${linter} ${rel}`);
    if (command !== null) assert.equal(command.tool, linter);
  }
});

test('buildLintFeedback: exit code 1 with output becomes a block decision whose reason carries the report', () => {
  assert.deepEqual(buildLintFeedback('src/app.js', { status: 1, stdout: 'src/app.js:1:1 error no-unused-vars\n', stderr: '' }), {
    decision: 'block', reason: 'Lint problems in src/app.js:\nsrc/app.js:1:1 error no-unused-vars\nFix them before you continue.',
  });
  // Both streams are used, color codes are removed.
  assert.equal(buildLintFeedback('a.ts', { status: 1, stdout: '\u001b[31mout\u001b[39m\n', stderr: '  err  ' })?.reason,
    'Lint problems in a.ts:\nout\nerr\nFix them before you continue.');
  assert.equal(buildLintFeedback('a.ts', { status: 1, stdout: null, stderr: 'only stderr' })?.reason,
    'Lint problems in a.ts:\nonly stderr\nFix them before you continue.');
});

test('buildLintFeedback: anything but exit code 1 with output gives nothing', () => {
  for (const result of [
    { status: 0, stdout: 'warning only', stderr: '' }, { status: 2, stdout: '', stderr: 'config error' }, { status: null, stdout: 'x', stderr: '' },
    { status: 1, stdout: '', stderr: '' }, { status: 1, stdout: '  \n', stderr: '\u001b[0m' }, { status: 1 },
  ]) {
    assert.equal(buildLintFeedback('a.js', result), null, JSON.stringify(result));
  }
});

test('buildLintFeedback: long output is cut to MAX_FEEDBACK_CHARS with a note', () => {
  const feedback = buildLintFeedback('a.js', { status: 1, stdout: 'x'.repeat(10000), stderr: '' });
  const reason = String(feedback?.reason);
  const body = reason.slice('Lint problems in a.js:\n'.length, -'\nFix them before you continue.'.length);
  assert.equal(body.length, MAX_FEEDBACK_CHARS);
  assert.ok(body.endsWith('\n... (output cut)'));
  assert.ok(reason.startsWith('Lint problems in a.js:\nxxx'));
  // Exactly at the limit nothing is cut.
  const exact = buildLintFeedback('a.js', { status: 1, stdout: 'y'.repeat(MAX_FEEDBACK_CHARS), stderr: '' });
  assert.ok(!String(exact?.reason).includes('output cut'));
});

/**
 * Runs the script in a fresh temporary project with stand-in linters. PATH holds only a folder for PATH programs and a
 * `node` link, so real linters on the machine cannot interfere.
 * @param {{ files?: Record<string, string>, setup?: (dir: string, pathDir: string, log: string) => void,
 *   input: (dir: string) => unknown, args?: string[] }} options
 */
function runInProject({ files = {}, setup = () => {}, input, args = ['--linter', 'eslint'] }) {
  const dir = makeTempProject(files);
  const pathDir = makeTempProject({});
  const nodeDir = makeNodeOnlyPathDir();
  try {
    const log = join(pathDir, 'tool-runs.log');
    setup(dir, pathDir, log);
    const env = { ...process.env, PATH: [pathDir, nodeDir].join(delimiter), CLAUDE_PROJECT_DIR: dir };
    const raw = input(dir);
    const r = spawnSync(process.execPath, [scriptPath, ...args], { input: typeof raw === 'string' ? raw : JSON.stringify(raw), encoding: 'utf8', env });
    return { status: r.status, stdout: r.stdout, stderr: r.stderr, runs: readFakeToolLog(log), realDir: realpathSync(dir) };
  } finally {
    removeTempProject(dir);
    removeTempProject(pathDir);
    removeTempProject(nodeDir);
  }
}

/** @param {string} filePath */
const edit = (filePath) => ({ tool_name: 'Edit', tool_input: { file_path: filePath, old_string: 'a', new_string: 'b' } });
/** @param {string} dir @param {string} _pathDir @param {string} log */
const withEslint = (dir, _pathDir, log) => writeFakeTool(join(dir, 'node_modules', '.bin', 'eslint'), 'eslint', log, { lint: true });

test('lint problems reach Claude as a block decision with the linter report', { skip: skipOnWindows }, () => {
  const r = runInProject({ files: { 'src/app.js': 'LINT_ERROR\n' }, setup: withEslint, input: (dir) => edit(join(dir, 'src', 'app.js')) });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stderr, '');
  assert.deepEqual(r.runs, [{ tool: 'eslint', args: ['--no-color', 'src/app.js'], cwd: r.realDir }]);
  assert.equal(r.stdout, JSON.stringify({
    decision: 'block',
    reason: 'Lint problems in src/app.js:\nsrc/app.js:1:1: error fake-rule LINT_ERROR found\nFix them before you continue.',
  }));
});

test('a clean file and a crashing linter print nothing', { skip: skipOnWindows }, () => {
  for (const content of ['const ok = 1;\n', 'LINT_CRASH\n']) {
    const r = runInProject({ files: { 'a.js': content }, setup: withEslint, input: (dir) => edit(join(dir, 'a.js')) });
    assert.equal(r.status, 0, content);
    assert.equal(r.stdout, '', content);
    assert.equal(r.stderr, '', content);
    assert.equal(r.runs.length, 1, content);
  }
});

test('biome and ruff run with their exact arguments from their lookup places', { skip: skipOnWindows }, () => {
  /** @type {Array<[string, string, (dir: string, pathDir: string) => string, string[]]>} */
  const cases = [
    ['biome', 'src/a.ts', (dir) => join(dir, 'node_modules', '.bin', 'biome'), ['lint', '--colors=off', 'src/a.ts']],
    ['ruff', 'pkg/app.py', (dir) => join(dir, '.venv', 'bin', 'ruff'), ['check', '--output-format', 'concise', 'pkg/app.py']],
    ['ruff', 'pkg/app.py', (_dir, pathDir) => join(pathDir, 'ruff'), ['check', '--output-format', 'concise', 'pkg/app.py']],
  ];
  for (const [linter, file, where, args] of cases) {
    const r = runInProject({
      files: { [file]: 'LINT_ERROR\n' },
      setup: (dir, pathDir, log) => writeFakeTool(where(dir, pathDir), linter, log, { lint: true }),
      input: () => ({ tool_name: 'Write', tool_input: { file_path: file, content: 'x' } }),
      args: ['--linter', linter],
    });
    assert.equal(r.status, 0, `${linter}: ${r.stderr}`);
    assert.deepEqual(r.runs, [{ tool: linter, args, cwd: r.realDir }], linter);
    assert.equal(JSON.parse(r.stdout).reason, `Lint problems in ${file}:\n${file}:1:1: error fake-rule LINT_ERROR found\nFix them before you continue.`, linter);
  }
});

test('nothing runs for a secret file, an unsupported extension, a file outside the project or a missing program', { skip: skipOnWindows }, () => {
  const outside = makeTempProject({ 'other.js': 'LINT_ERROR\n' });
  try {
    /** @type {Array<[string, Parameters<typeof runInProject>[0]]>} */
    const cases = [
      ['env-named js', { files: { '.env.local.js': 'LINT_ERROR\n' }, setup: withEslint, input: (dir) => edit(join(dir, '.env.local.js')) }],
      ['.env', { files: { '.env': 'FAKE=1\n' }, setup: withEslint, input: (dir) => edit(join(dir, '.env')) }],
      ['unsupported extension', { files: { 'data.json': 'LINT_ERROR\n' }, setup: withEslint, input: (dir) => edit(join(dir, 'data.json')) }],
      ['outside the project', { setup: withEslint, input: () => edit(join(outside, 'other.js')) }],
      ['missing file', { setup: withEslint, input: (dir) => edit(join(dir, 'gone.js')) }],
      ['eslint only on PATH', { files: { 'a.js': 'LINT_ERROR\n' }, setup: (_dir, pathDir, log) => writeFakeTool(join(pathDir, 'eslint'), 'eslint', log, { lint: true }), input: (dir) => edit(join(dir, 'a.js')) }],
      ['ruff not installed', { files: { 'a.py': 'LINT_ERROR\n' }, input: (dir) => edit(join(dir, 'a.py')), args: ['--linter', 'ruff'] }],
      ['unknown linter', { files: { 'a.js': 'LINT_ERROR\n' }, setup: withEslint, input: (dir) => edit(join(dir, 'a.js')), args: ['--linter', 'prettier'] }],
      ['no file path', { files: { 'a.js': 'LINT_ERROR\n' }, setup: withEslint, input: () => ({ tool_name: 'Edit', tool_input: {} }) }],
    ];
    for (const [name, options] of cases) {
      const r = runInProject(options);
      assert.equal(r.status, 0, name);
      assert.equal(r.stdout, '', name);
      assert.equal(r.stderr, '', name);
      assert.deepEqual(r.runs, [], name);
    }
  } finally {
    removeTempProject(outside);
  }
});

test('broken stdin exits 0 with a note on stderr only', { skip: skipOnWindows }, () => {
  const r = runInProject({ input: () => '{' });
  assert.equal(r.status, 0);
  assert.equal(r.stdout, '');
  assert.match(r.stderr, /lint-feedback/);
});

test('a file in the worktree of a task is linted there, with the worktree\'s own linter when it has one', { skip: skipOnWindows }, () => {
  const file = '.claude/worktrees/pay/src/app.js';
  const input = (/** @type {string} */ dir) => edit(join(dir, file));
  const shared = runInProject({ files: { [file]: 'LINT_ERROR\n' }, setup: withEslint, input });
  assert.deepEqual(shared.runs, [{ tool: 'eslint', args: ['--no-color', 'src/app.js'], cwd: join(shared.realDir, '.claude/worktrees/pay') }]);
  assert.match(JSON.parse(shared.stdout).reason, /^Lint problems in \.claude\/worktrees\/pay\/src\/app\.js:/);
  const own = runInProject({
    files: { [file]: 'LINT_ERROR\n' }, input,
    setup: (dir, _pathDir, log) => writeFakeTool(join(dir, '.claude/worktrees/pay/node_modules/.bin/eslint'), 'eslint', log, { lint: true }),
  });
  assert.equal(own.runs.length, 1);
});
