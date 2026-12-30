// @ts-check
// auto-format script tests: the formatter table, the command for each file, program lookup, and real runs of the script
// against stand-in formatter programs in a temporary project.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, realpathSync, writeFileSync } from 'node:fs';
import { delimiter, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { FORMATTERS, buildFormatCommand, findBinary, isSecretFile } from '../recipes/auto-format/script.mjs';
import { isSecretFile as lintIsSecretFile, findBinary as lintFindBinary } from '../recipes/lint-feedback/script.mjs';
import { makeTempProject, removeTempProject, readText, writeFakeTool, makeNodeOnlyPathDir, readFakeToolLog } from './helpers.mjs';

const scriptPath = fileURLToPath(new URL('../recipes/auto-format/script.mjs', import.meta.url));
// The stand-in programs are Node scripts started through their `#!` line, which native Windows does not run.
const skipOnWindows = process.platform === 'win32' ? 'stand-in programs need a POSIX shebang' : false;

test('the formatter table: extensions, arguments and lookup per formatter', () => {
  const js = ['js', 'jsx', 'ts', 'tsx', 'mjs', 'cjs'];
  assert.deepEqual(FORMATTERS, {
    prettier: { extensions: [...js, 'json', 'css', 'scss', 'less', 'html', 'vue', 'md', 'mdx', 'yaml', 'yml', 'graphql'], args: ['--write'], lookup: 'node-modules' },
    biome: { extensions: [...js, 'json', 'jsonc', 'css'], args: ['format', '--write'], lookup: 'node-modules' },
    black: { extensions: ['py', 'pyi'], args: ['-q'], lookup: 'venv-then-path' },
    ruff: { extensions: ['py', 'pyi'], args: ['format'], lookup: 'venv-then-path' },
    gofmt: { extensions: ['go'], args: ['-w'], lookup: 'path' },
    rustfmt: { extensions: ['rs'], args: [], lookup: 'path' },
  });
  assert.ok(Object.isFrozen(FORMATTERS));
});

test('buildFormatCommand: the exact arguments, and null for files the formatter does not handle', () => {
  /** @type {Array<[string, string, string[] | null]>} */
  const cases = [
    ['prettier', 'src/app.tsx', ['--write', 'src/app.tsx']], ['prettier', 'README.md', ['--write', 'README.md']],
    ['prettier', 'Docs/A.YML', ['--write', 'Docs/A.YML']], ['biome', 'tsconfig.jsonc', ['format', '--write', 'tsconfig.jsonc']],
    ['black', 'pkg/mod.py', ['-q', 'pkg/mod.py']], ['ruff', 'stubs/x.pyi', ['format', 'stubs/x.pyi']],
    ['gofmt', 'cmd/main.go', ['-w', 'cmd/main.go']], ['rustfmt', 'src/lib.rs', ['src/lib.rs']],
    ['prettier', '-odd.js', ['--write', './-odd.js']],
    ['prettier', 'app.py', null], ['biome', 'README.md', null], ['black', 'app.js', null], ['gofmt', 'main.rs', null],
    ['prettier', 'Makefile', null], ['prettier', '.prettierrc', null],
    ['prettier', '.env', null], ['prettier', '.env.production.js', null], ['prettier', 'config/.env.local.json', null],
    ['black', '.env/lib/site.py', null], ['prettier', 'certs/server.pem.json', ['--write', 'certs/server.pem.json']],
    ['npx', 'app.js', null], ['__proto__', 'app.js', null], ['toString', 'app.js', null],
  ];
  for (const [formatter, rel, args] of cases) {
    const command = buildFormatCommand(formatter, rel);
    assert.deepEqual(command?.args ?? null, args, `${formatter} ${rel}`);
    if (command !== null) {
      assert.equal(command.tool, formatter);
      assert.equal(command.lookup, FORMATTERS[formatter].lookup);
    }
  }
});

test('isSecretFile: env, key and credential names in any segment', () => {
  /** @type {Array<[string, boolean]>} */
  const cases = [
    ['.env', true], ['apps/web/.env.local', true], ['.envrc', true], ['.ENV', true], ['certs/server.pem', true], ['tls.key', true],
    ['.ssh/id_rsa', true], ['id_ed25519.pub', true], ['id_ecdsa', true], ['id_dsa', true], ['.npmrc', true], ['.pypirc', true],
    ['.netrc', true], ['.git-credentials', true], ['prod.tfvars', true], ['.env/x.py', true],
    ['src/env.js', false], ['environment.ts', false], ['src/keys.js', false], ['monkey.py', false], ['.env-example.md', false],
  ];
  for (const [rel, want] of cases) {
    assert.equal(isSecretFile(rel), want, rel);
    assert.equal(lintIsSecretFile(rel), want, `lint-feedback: ${rel}`);
  }
});

test('findBinary: node tools only from node_modules/.bin; Python tools from .venv, venv, then PATH; toolchain tools from PATH', { skip: skipOnWindows }, () => {
  const dir = makeTempProject({});
  const pathA = makeTempProject({});
  const pathB = makeTempProject({});
  try {
    const exe = (/** @type {string} */ file) => { mkdirSync(join(file, '..'), { recursive: true }); writeFileSync(file, '#!/bin/sh\n'); chmodSync(file, 0o755); };
    const pathEnv = [pathA, pathB].join(delimiter);
    // Node tools: a program on PATH does not count.
    exe(join(pathA, 'prettier'));
    assert.equal(findBinary('prettier', 'node-modules', dir, pathEnv), null);
    exe(join(dir, 'node_modules', '.bin', 'prettier'));
    assert.equal(findBinary('prettier', 'node-modules', dir, pathEnv), join(dir, 'node_modules', '.bin', 'prettier'));
    // A file that is not executable, or a folder with the tool's name, is not a program.
    writeFileSync(join(dir, 'node_modules', '.bin', 'biome'), '#!/bin/sh\n');
    assert.equal(findBinary('biome', 'node-modules', dir, pathEnv), null);
    mkdirSync(join(dir, 'node_modules', '.bin', 'eslint'));
    assert.equal(findBinary('eslint', 'node-modules', dir, pathEnv), null);
    // Python tools: .venv first, then venv, then PATH (in PATH order).
    exe(join(pathB, 'black'));
    assert.equal(findBinary('black', 'venv-then-path', dir, pathEnv), join(pathB, 'black'));
    exe(join(pathA, 'black'));
    assert.equal(findBinary('black', 'venv-then-path', dir, pathEnv), join(pathA, 'black'));
    exe(join(dir, 'venv', 'bin', 'black'));
    assert.equal(findBinary('black', 'venv-then-path', dir, pathEnv), join(dir, 'venv', 'bin', 'black'));
    exe(join(dir, '.venv', 'bin', 'black'));
    assert.equal(findBinary('black', 'venv-then-path', dir, pathEnv), join(dir, '.venv', 'bin', 'black'));
    // Toolchain tools: PATH only, never the project's virtual environment.
    exe(join(dir, '.venv', 'bin', 'gofmt'));
    assert.equal(findBinary('gofmt', 'path', dir, pathEnv), null);
    exe(join(pathB, 'gofmt'));
    assert.equal(findBinary('gofmt', 'path', dir, pathEnv), join(pathB, 'gofmt'));
    // Relative and empty PATH entries are skipped, so a program in the project folder is not picked up through `.`.
    exe(join(dir, 'rustfmt'));
    assert.equal(findBinary('rustfmt', 'path', dir, ['.', '', 'node_modules'].join(delimiter)), null);
    assert.equal(findBinary('rustfmt', 'path', dir, undefined), null);
    // The lint-feedback copy behaves the same.
    assert.equal(lintFindBinary('black', 'venv-then-path', dir, pathEnv), join(dir, '.venv', 'bin', 'black'));
    assert.equal(lintFindBinary('prettier', 'node-modules', dir, pathEnv), join(dir, 'node_modules', '.bin', 'prettier'));
  } finally {
    removeTempProject(dir);
    removeTempProject(pathA);
    removeTempProject(pathB);
  }
});

/**
 * Runs the script in a fresh temporary project. `setup` receives the project folder, a folder for PATH programs and the
 * stand-in log path; PATH holds only that folder and a `node` link, so real formatters on the machine cannot interfere.
 * @param {{ files?: Record<string, string>, setup?: (dir: string, pathDir: string, log: string) => void,
 *   input: (dir: string) => unknown, args?: string[], projectDirEnv?: boolean }} options
 */
function runInProject({ files = {}, setup = () => {}, input, args = ['--formatter', 'prettier'], projectDirEnv = true }) {
  const dir = makeTempProject(files);
  const pathDir = makeTempProject({});
  const nodeDir = makeNodeOnlyPathDir();
  try {
    const log = join(pathDir, 'tool-runs.log');
    setup(dir, pathDir, log);
    const env = { ...process.env, PATH: [pathDir, nodeDir].join(delimiter) };
    // Never inherit an outer Claude Code session's project folder.
    delete env.CLAUDE_PROJECT_DIR;
    if (projectDirEnv) env.CLAUDE_PROJECT_DIR = dir;
    const raw = input(dir);
    const r = spawnSync(process.execPath, [scriptPath, ...args], { input: typeof raw === 'string' ? raw : JSON.stringify(raw), encoding: 'utf8', env });
    /** @type {Record<string, string>} */
    const after = {};
    for (const rel of Object.keys(files)) after[rel] = readText(dir, rel);
    return { status: r.status, stdout: r.stdout, stderr: r.stderr, runs: readFakeToolLog(log), after, realDir: realpathSync(dir) };
  } finally {
    removeTempProject(dir);
    removeTempProject(pathDir);
    removeTempProject(nodeDir);
  }
}

/** @param {string} filePath */
const write = (filePath) => ({ tool_name: 'Write', tool_input: { file_path: filePath, content: 'x' } });

test('prettier from node_modules/.bin formats the written file with --write and the project-relative path', { skip: skipOnWindows }, () => {
  const r = runInProject({
    files: { 'src/app.js': 'const a=1\n' },
    setup: (dir, _pathDir, log) => writeFakeTool(join(dir, 'node_modules', '.bin', 'prettier'), 'prettier', log),
    input: (dir) => write(join(dir, 'src', 'app.js')),
  });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, '');
  assert.equal(r.stderr, '');
  assert.deepEqual(r.runs, [{ tool: 'prettier', args: ['--write', 'src/app.js'], cwd: r.realDir }]);
  assert.equal(r.after['src/app.js'], 'formatted by prettier\n');
});

test('every formatter runs with its exact arguments from its lookup place', { skip: skipOnWindows }, () => {
  /** @type {Array<[string, string, (dir: string, pathDir: string) => string, string[]]>} formatter, file, program location, args */
  const cases = [
    ['prettier', 'web/index.html', (dir) => join(dir, 'node_modules', '.bin', 'prettier'), ['--write', 'web/index.html']],
    ['biome', 'src/a.ts', (dir) => join(dir, 'node_modules', '.bin', 'biome'), ['format', '--write', 'src/a.ts']],
    ['black', 'pkg/app.py', (dir) => join(dir, '.venv', 'bin', 'black'), ['-q', 'pkg/app.py']],
    ['ruff', 'pkg/app.py', (dir) => join(dir, 'venv', 'bin', 'ruff'), ['format', 'pkg/app.py']],
    ['ruff', 'pkg/types.pyi', (_dir, pathDir) => join(pathDir, 'ruff'), ['format', 'pkg/types.pyi']],
    ['gofmt', 'cmd/main.go', (_dir, pathDir) => join(pathDir, 'gofmt'), ['-w', 'cmd/main.go']],
    ['rustfmt', 'src/lib.rs', (_dir, pathDir) => join(pathDir, 'rustfmt'), ['src/lib.rs']],
  ];
  for (const [formatter, file, where, args] of cases) {
    const r = runInProject({
      files: { [file]: 'code\n' },
      setup: (dir, pathDir, log) => writeFakeTool(where(dir, pathDir), formatter, log),
      input: () => ({ tool_name: 'Edit', tool_input: { file_path: file, old_string: 'a', new_string: 'b' } }),
      args: ['--formatter', formatter],
    });
    assert.equal(r.status, 0, `${formatter}: ${r.stderr}`);
    assert.equal(r.stdout, '', formatter);
    assert.deepEqual(r.runs, [{ tool: formatter, args, cwd: r.realDir }], formatter);
    assert.equal(r.after[file], `formatted by ${formatter}\n`, formatter);
  }
});

test('nothing runs for a secret file, an unsupported extension, a file outside the project, a missing file or a missing program', { skip: skipOnWindows }, () => {
  const withPrettier = (/** @type {string} */ dir, /** @type {string} */ pathDir, /** @type {string} */ log) => {
    writeFakeTool(join(dir, 'node_modules', '.bin', 'prettier'), 'prettier', log);
    // A prettier on PATH must not be used either.
    writeFakeTool(join(pathDir, 'prettier'), 'prettier-on-path', log);
  };
  const outside = makeTempProject({ 'other.js': 'x\n' });
  try {
    /** @type {Array<[string, Parameters<typeof runInProject>[0]]>} */
    const cases = [
      ['.env', { files: { '.env': 'FAKE=1\n' }, setup: withPrettier, input: (dir) => write(join(dir, '.env')) }],
      ['env-named js', { files: { '.env.production.js': 'x\n' }, setup: withPrettier, input: (dir) => write(join(dir, '.env.production.js')) }],
      ['key file', { files: { 'certs/tls.key': 'x\n' }, setup: withPrettier, input: (dir) => write(join(dir, 'certs', 'tls.key')) }],
      ['unsupported extension', { files: { 'app.py': 'x\n' }, setup: withPrettier, input: (dir) => write(join(dir, 'app.py')) }],
      ['outside the project', { setup: withPrettier, input: () => write(join(outside, 'other.js')) }],
      ['outside through ..', { setup: withPrettier, input: () => write('../other.js') }],
      ['missing file', { setup: withPrettier, input: (dir) => write(join(dir, 'gone.js')) }],
      ['a folder, not a file', { files: { 'dir.js/a.txt': '' }, setup: withPrettier, input: (dir) => write(join(dir, 'dir.js')) }],
      ['prettier only on PATH', { files: { 'a.js': 'x\n' }, setup: (_dir, pathDir, log) => writeFakeTool(join(pathDir, 'prettier'), 'prettier', log), input: (dir) => write(join(dir, 'a.js')) }],
      ['black not installed', { files: { 'a.py': 'x\n' }, input: (dir) => write(join(dir, 'a.py')), args: ['--formatter', 'black'] }],
      ['gofmt not on PATH', { files: { 'main.go': 'x\n' }, setup: (dir, _pathDir, log) => writeFakeTool(join(dir, '.venv', 'bin', 'gofmt'), 'gofmt', log), input: (dir) => write(join(dir, 'main.go')), args: ['--formatter', 'gofmt'] }],
      ['unknown formatter', { files: { 'a.js': 'x\n' }, setup: withPrettier, input: (dir) => write(join(dir, 'a.js')), args: ['--formatter', 'npx'] }],
      ['no formatter argument', { files: { 'a.js': 'x\n' }, setup: withPrettier, input: (dir) => write(join(dir, 'a.js')), args: [] }],
      ['no file path', { files: { 'a.js': 'x\n' }, setup: withPrettier, input: () => ({ tool_name: 'Write', tool_input: {} }) }],
      ['no tool input', { files: { 'a.js': 'x\n' }, setup: withPrettier, input: () => ({ tool_name: 'Write' }) }],
      ['JSON null', { files: { 'a.js': 'x\n' }, setup: withPrettier, input: () => 'null' }],
      ['no project folder at all', { files: { 'a.js': 'x\n' }, setup: withPrettier, input: () => write('a.js'), projectDirEnv: false }],
    ];
    for (const [name, options] of cases) {
      const r = runInProject(options);
      assert.equal(r.status, 0, name);
      assert.equal(r.stdout, '', name);
      assert.equal(r.stderr, '', name);
      assert.deepEqual(r.runs, [], name);
      for (const [rel, before] of Object.entries(options.files ?? {})) assert.equal(r.after[rel], before, `${name}: ${rel} changed`);
    }
  } finally {
    removeTempProject(outside);
  }
});

test('the hook input cwd is the fallback project folder', { skip: skipOnWindows }, () => {
  const r = runInProject({
    files: { 'a.js': 'x\n' },
    setup: (dir, _pathDir, log) => writeFakeTool(join(dir, 'node_modules', '.bin', 'prettier'), 'prettier', log),
    input: (dir) => ({ ...write('a.js'), cwd: dir }),
    projectDirEnv: false,
  });
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(r.runs.map((run) => run.args), [['--write', 'a.js']]);
});

test('a failing formatter is silent and leaves the file as it was', { skip: skipOnWindows }, () => {
  const r = runInProject({
    files: { 'a.js': 'FORMAT_CRASH\n' },
    setup: (dir, _pathDir, log) => writeFakeTool(join(dir, 'node_modules', '.bin', 'prettier'), 'prettier', log),
    input: (dir) => write(join(dir, 'a.js')),
  });
  assert.equal(r.status, 0);
  assert.equal(r.stdout, '');
  assert.equal(r.stderr, '');
  assert.equal(r.runs.length, 1);
  assert.equal(r.after['a.js'], 'FORMAT_CRASH\n');
});

test('broken stdin exits 0 with a note on stderr only', { skip: skipOnWindows }, () => {
  const r = runInProject({ input: () => '{' });
  assert.equal(r.status, 0);
  assert.equal(r.stdout, '');
  assert.match(r.stderr, /auto-format/);
});

test('a file in the worktree of a task is formatted there, with the project\'s formatter when it has none of its own', { skip: skipOnWindows }, () => {
  const file = '.claude/worktrees/pay/src/app.js';
  const r = runInProject({
    files: { [file]: 'const a=1\n' },
    setup: (dir, _pathDir, log) => writeFakeTool(join(dir, 'node_modules', '.bin', 'prettier'), 'prettier', log),
    input: (dir) => write(join(dir, file)),
  });
  assert.deepEqual(r.runs, [{ tool: 'prettier', args: ['--write', 'src/app.js'], cwd: join(r.realDir, '.claude/worktrees/pay') }]);
  assert.equal(r.after[file], 'formatted by prettier\n');
});
