// @ts-check
// protect-paths script tests: project-relative paths, rule matching, and the stdin/stdout contract.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { rmSync, symlinkSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { toProjectRelative, matchesProtectedPath, findProtectedRule, buildAskOutput } from '../recipes/protect-paths/script.mjs';
import { toProjectRelative as formatRelative } from '../recipes/auto-format/script.mjs';
import { toProjectRelative as lintRelative } from '../recipes/lint-feedback/script.mjs';
import { makeTempDir, makeTempProject, removeTempProject } from './helpers.mjs';

const scriptPath = fileURLToPath(new URL('../recipes/protect-paths/script.mjs', import.meta.url));

/** @type {Array<[unknown, unknown, string | null]>} file path, project root, expected */
const relativeCases = [
  ['/proj/src/app.js', '/proj', 'src/app.js'], ['src/app.js', '/proj', 'src/app.js'], ['./src/app.js', '/proj', 'src/app.js'],
  ['/proj/src/../package.json', '/proj', 'package.json'], ['/proj/./a//b.js', '/proj', 'a/b.js'], ['/proj/src/app.js', '/proj/', 'src/app.js'],
  ['/proj/dir/', '/proj', 'dir'], ['/other/app.js', '/proj', null], ['/project-b/app.js', '/proj', null], ['../app.js', '/proj', null],
  ['src/../../app.js', '/proj', null], ['/proj', '/proj', null], ['/proj/', '/proj', null], ['.', '/proj', null],
  ['C:\\proj\\src\\app.js', 'C:\\proj', 'src/app.js'], ['c:\\proj\\package-lock.json', 'C:\\proj', 'package-lock.json'],
  ['src\\app.js', 'C:\\proj', 'src/app.js'], ['C:/proj/src/app.js', 'C:\\proj\\', 'src/app.js'], ['D:\\proj\\a.js', 'C:\\proj', null],
  ['/etc/passwd', '/', 'etc/passwd'], ['C:\\a.js', 'C:\\', 'a.js'],
  ['', '/proj', null], ['a.js', '', null], ['a.js', 'relative/root', null], [42, '/proj', null], ['a.js', undefined, null], ['a\0b', '/proj', null],
  ['/Proj/src/app.js', '/proj', null],
];

test('toProjectRelative: absolute, relative, backslash and drive-letter paths; outside paths give null', () => {
  for (const [file, root, want] of relativeCases) {
    assert.equal(toProjectRelative(file, root), want, `${JSON.stringify(file)} in ${JSON.stringify(root)}`);
  }
});

test('the three scripts carry the same toProjectRelative (each script must work alone, so it is copied)', () => {
  for (const [file, root, want] of relativeCases) {
    assert.equal(formatRelative(file, root), want, `auto-format: ${JSON.stringify(file)}`);
    assert.equal(lintRelative(file, root), want, `lint-feedback: ${JSON.stringify(file)}`);
  }
  assert.equal(formatRelative('/Proj/a.js', '/proj', { ignoreCase: true }), 'a.js');
  assert.equal(lintRelative('/Proj/a.js', '/proj', { ignoreCase: true }), 'a.js');
});

test('toProjectRelative with ignoreCase compares the root without case and keeps the file name as written', () => {
  assert.equal(toProjectRelative('/Proj/Src/App.js', '/proj', { ignoreCase: true }), 'Src/App.js');
  assert.equal(toProjectRelative('c:\\PROJ\\x.js', 'C:\\proj', { ignoreCase: true }), 'x.js');
  assert.equal(toProjectRelative('/projx/a.js', '/proj', { ignoreCase: true }), null);
});

/** @type {Array<[string, string, boolean]>} rel, rule, expected */
const matchCases = [
  // A rule without `/` matches the base name at any depth.
  ['package-lock.json', 'package-lock.json', true], ['apps/web/package-lock.json', 'package-lock.json', true],
  ['package-lock.json.bak', 'package-lock.json', false], ['my-package-lock.json', 'package-lock.json', false],
  ['Package-Lock.JSON', 'package-lock.json', true],
  // A rule ending in `/` covers the folder and everything below it; without another `/` the folder may be at any depth.
  ['migrations/001_init.sql', 'migrations/', true], ['db/migrations/2024/001.sql', 'migrations/', true], ['migrations', 'migrations/', false],
  ['migrations-old/a.sql', 'migrations/', false], ['prisma/migrations/x/migration.sql', 'prisma/migrations/', true],
  ['other/prisma/migrations/x.sql', 'prisma/migrations/', false], ['.github/workflows/ci.yml', '.github/workflows/', true],
  // An exact path is anchored at the project root.
  ['db/schema.rb', 'db/schema.rb', true], ['engines/db/schema.rb', 'db/schema.rb', false], ['db/schema.rb.orig', 'db/schema.rb', false],
  // Globs: `*` within a segment, `**` across folders.
  ['yarn.lock', '*.lock', true], ['sub/dir/Cargo.lock', '*.lock', true], ['lock', '*.lock', false],
  ['packages/a/CHANGELOG.md', 'packages/*/CHANGELOG.md', true], ['packages/a/b/CHANGELOG.md', 'packages/*/CHANGELOG.md', false],
  ['src/generated/x.ts', 'src/**/generated/*.ts', true], ['src/a/b/generated/x.ts', 'src/**/generated/*.ts', true],
  ['src/generated/sub/x.ts', 'src/**/generated/*.ts', false], ['lib/generated/x.ts', 'src/**/generated/*.ts', false],
  ['vendor/a/b/c.go', 'vendor/**', true], ['vendor', 'vendor/**', false], ['anything/at/all.txt', '**', true],
  ['config/a.prod.yml', 'config/*.prod.yml', true], ['config/a.dev.yml', 'config/*.prod.yml', false],
  // Regex characters in a rule are literal.
  ['a+b.json', 'a+b.json', true], ['aab.json', 'a+b.json', false], ['axjson', 'a.json', false],
  // Bad input never matches.
  ['', 'a', false], ['a', '', false], ['a', '/', false],
];

test('matchesProtectedPath', () => {
  for (const [rel, rule, want] of matchCases) {
    assert.equal(matchesProtectedPath(rel, rule), want, `${rel} vs ${rule}`);
  }
  assert.equal(matchesProtectedPath(/** @type {string} */ (/** @type {unknown} */ (null)), 'a'), false);
  assert.equal(matchesProtectedPath('a', /** @type {string} */ (/** @type {unknown} */ (7))), false);
});

test('findProtectedRule returns the first covering rule in the given order', () => {
  assert.equal(findProtectedRule('db/migrations/1.sql', ['*.lock', 'migrations/', 'db/']), 'migrations/');
  assert.equal(findProtectedRule('src/app.js', ['*.lock', 'migrations/']), null);
  assert.equal(findProtectedRule('src/app.js', []), null);
});

test('buildAskOutput names the path and the rule', () => {
  assert.deepEqual(buildAskOutput('package-lock.json', 'package-lock.json'), { hookSpecificOutput: {
    hookEventName: 'PreToolUse', permissionDecision: 'ask',
    permissionDecisionReason: 'This edit touches a protected path (package-lock.json, rule: package-lock.json). Please confirm before it runs.',
  } });
});

/**
 * Runs the script with the given hook input and project folder (CLAUDE_PROJECT_DIR unset when `projectDir` is null, so
 * an outer Claude Code session cannot leak its own value into the test).
 * @param {unknown} input
 * @param {string | null} projectDir
 * @param {string[]} [args]
 */
function run(input, projectDir, args = ['--path', 'package-lock.json', '--path', 'migrations/']) {
  const env = { ...process.env };
  delete env.CLAUDE_PROJECT_DIR;
  if (projectDir !== null) env.CLAUDE_PROJECT_DIR = projectDir;
  return spawnSync(process.execPath, [scriptPath, ...args], { input: typeof input === 'string' ? input : JSON.stringify(input), encoding: 'utf8', env });
}

test('a write to a protected path produces ask JSON (absolute, relative, notebook, cwd fallback)', () => {
  const dir = makeTempProject({ 'package-lock.json': '{}\n' });
  try {
    const reason = (/** @type {string} */ stdout) => JSON.parse(stdout).hookSpecificOutput.permissionDecisionReason;
    const abs = run({ tool_name: 'Write', tool_input: { file_path: join(dir, 'package-lock.json'), content: '{}' } }, dir);
    assert.equal(abs.status, 0, abs.stderr);
    assert.equal(JSON.parse(abs.stdout).hookSpecificOutput.permissionDecision, 'ask');
    assert.equal(reason(abs.stdout), 'This edit touches a protected path (package-lock.json, rule: package-lock.json). Please confirm before it runs.');
    const rel = run({ tool_name: 'Edit', tool_input: { file_path: 'db/migrations/001.sql' } }, dir);
    assert.equal(reason(rel.stdout), 'This edit touches a protected path (db/migrations/001.sql, rule: migrations/). Please confirm before it runs.');
    const notebook = run({ tool_name: 'NotebookEdit', tool_input: { notebook_path: join(dir, 'migrations', 'a.ipynb') } }, dir);
    assert.match(reason(notebook.stdout), /\(migrations\/a\.ipynb, rule: migrations\/\)/);
    const fallback = run({ tool_name: 'MultiEdit', cwd: dir, tool_input: { file_path: join(dir, 'apps', 'package-lock.json') } }, null);
    assert.match(reason(fallback.stdout), /\(apps\/package-lock\.json, rule: package-lock\.json\)/);
  } finally {
    removeTempProject(dir);
  }
});

test('a protected path is protected in the worktree of a task too', () => {
  const dir = makeTempProject({});
  try {
    const args = ['--path', 'prisma/migrations/', '--path', 'package-lock.json'];
    const ask = (/** @type {string} */ rel) => run({ tool_name: 'Write', tool_input: { file_path: join(dir, rel) } }, dir, args).stdout;
    assert.match(ask('.claude/worktrees/pay/prisma/migrations/1.sql'), /\(\.claude\/worktrees\/pay\/prisma\/migrations\/1\.sql, rule: prisma\/migrations\/\)/);
    assert.match(ask('.claude/worktrees/pay/package-lock.json'), /rule: package-lock\.json/);
    assert.equal(ask('.claude/worktrees/pay/src/a.js'), '');
    // A rule for `.claude/` protects that folder of the project and of the worktree, not every file of the worktree.
    const own = (/** @type {string} */ rel) => run({ tool_name: 'Write', tool_input: { file_path: join(dir, rel) } }, dir, ['--path', '.claude/']).stdout;
    assert.equal(own('.claude/worktrees/pay/src/a.js'), '');
    assert.match(own('.claude/worktrees/pay/.claude/settings.json'), /rule: \.claude\//);
    assert.match(own('.claude/settings.json'), /rule: \.claude\//);
    assert.equal(ask('other/pay/prisma/migrations/1.sql'), '', 'a rule with a folder stays anchored outside worktrees');
  } finally {
    removeTempProject(dir);
  }
});

test('an unprotected path, a path outside the project, no rules or broken input exit 0 quietly', () => {
  const dir = makeTempProject({ 'src/app.js': '' });
  const outside = makeTempProject({ 'package-lock.json': '{}\n' });
  try {
    /** @type {Array<[unknown, string | null, string[] | undefined]>} */
    const quiet = [
      [{ tool_name: 'Write', tool_input: { file_path: join(dir, 'src', 'app.js') } }, dir, undefined],
      [{ tool_name: 'Write', tool_input: { file_path: join(outside, 'package-lock.json') } }, dir, undefined],
      [{ tool_name: 'Write', tool_input: { file_path: '../package-lock.json' } }, dir, undefined],
      [{ tool_name: 'Write', tool_input: { file_path: join(dir, 'package-lock.json') } }, dir, []],
      [{ tool_name: 'Write', tool_input: {} }, dir, undefined],
      [{ tool_name: 'Write' }, dir, undefined],
      [{ tool_name: 'Write', tool_input: { file_path: 'package-lock.json' } }, null, undefined],
      ['null', dir, undefined],
    ];
    for (const [input, projectDir, args] of quiet) {
      const r = run(input, projectDir, args);
      assert.equal(r.status, 0, JSON.stringify(input));
      assert.equal(r.stdout, '', JSON.stringify(input));
      assert.equal(r.stderr, '', JSON.stringify(input));
    }
    const broken = run('{', dir);
    assert.equal(broken.status, 0);
    assert.equal(broken.stdout, '');
    assert.match(broken.stderr, /protect-paths/);
  } finally {
    removeTempProject(dir);
    removeTempProject(outside);
  }
});

test('a project reached through a symlink still matches when the file path uses the real path', () => {
  const real = makeTempProject({ 'package-lock.json': '{}\n' });
  const tmp = makeTempDir('hk-protect-link-');
  try {
    const link = join(tmp, 'project');
    symlinkSync(real, link, 'dir');
    const r = run({ tool_name: 'Write', tool_input: { file_path: join(real, 'package-lock.json') } }, link);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(JSON.parse(r.stdout).hookSpecificOutput.permissionDecision, 'ask');
    // The script itself run through a symlinked folder still answers (no silent no-op).
    const hooks = join(tmp, 'linked-hooks');
    symlinkSync(dirname(scriptPath), hooks, 'dir');
    const env = { ...process.env, CLAUDE_PROJECT_DIR: real };
    const viaLink = spawnSync(process.execPath, [join(hooks, 'script.mjs'), '--path', 'package-lock.json'], {
      input: JSON.stringify({ tool_name: 'Write', tool_input: { file_path: 'package-lock.json' } }), encoding: 'utf8', env,
    });
    assert.equal(JSON.parse(viaLink.stdout).hookSpecificOutput.permissionDecision, 'ask');
  } finally {
    rmSync(tmp, { recursive: true, force: true });
    removeTempProject(real);
  }
});
