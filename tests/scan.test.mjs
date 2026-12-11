// @ts-check
// Scan tests: the exact report for a small project, secret files and their contents never appearing anywhere, skipped
// folders, symlinks, binary/minified/lockfile exclusion, the size limit, the 400/200/30/20 caps, candidate priority order,
// and git present or absent (through an injected runGit, so the machine's git never matters).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, symlinkSync } from 'node:fs';
import { join, relative } from 'node:path';
import { collectScan } from '../scripts/lib/scan.mjs';
import { defaultIo } from '../scripts/lib/fsutil.mjs';
import { makeTempProject, removeTempProject } from './helpers.mjs';

/** @typedef {import('../scripts/lib/types.mjs').Io} Io */
/** @typedef {import('../scripts/lib/scan.mjs').RunGit} RunGit */

/** A git that is not installed or not a repository: every call throws. @type {RunGit} */
const noGit = () => { throw new Error('fatal: not a git repository'); };

/**
 * A fake git answering `rev-parse` and `log` with fixed output and recording every call.
 * @param {{ head?: string, log?: string }} [answers]
 * @returns {{ runGit: RunGit, calls: Array<{ args: string[], cwd: string }> }}
 */
function fakeGit(answers = {}) {
  /** @type {Array<{ args: string[], cwd: string }>} */
  const calls = [];
  /** @type {RunGit} */
  const runGit = (args, cwd) => {
    calls.push({ args, cwd });
    if (args[0] === 'rev-parse') return answers.head ?? 'a1b2c3d\n';
    if (args[0] === 'log') return answers.log ?? 'feat: add user search\nfix: handle an empty query\n';
    throw new Error(`unexpected git call: ${args.join(' ')}`);
  };
  return { runGit, calls };
}

/**
 * Scans a temp project made from `files` (git absent), then removes it.
 * @param {Record<string, string>} files
 */
function scanFiles(files) {
  const dir = makeTempProject(files);
  try {
    return collectScan(dir, { runGit: noGit });
  } finally {
    removeTempProject(dir);
  }
}

test('the full report for a small project', () => {
  const dir = makeTempProject({
    'package.json': JSON.stringify({ name: 'app', devDependencies: { prettier: '3', eslint: '9' } }),
    'package-lock.json': '{}',
    'tsconfig.json': '{}',
    '.prettierrc': '{}',
    'eslint.config.js': 'export default [];\n',
    '.github/workflows/ci.yml': 'on: push\n',
    'README.md': '# app\n',
    'CLAUDE.md': '# rules\n',
    'CHANGELOG.md': '',
    'docs/design.md': '', 'docs/api.md': '', 'docs/notes.txt': '', 'docs/img/flow.md': '',
    'src/index.ts': '', 'src/users/service.ts': '', 'src/users/service.test.ts': '',
    'tests/e2e/login.spec.ts': '',
    'migrations/001_init.sql': '',
    'node_modules/left-pad/index.js': '',
  });
  try {
    const git = fakeGit();
    const report = collectScan(dir, { runGit: git.runGit });
    assert.deepEqual(report, {
      projectDir: dir,
      tooling: {
        languages: ['javascript', 'typescript'], packageManager: 'npm', lockfiles: ['package-lock.json'],
        formatters: ['prettier'], linters: ['eslint'], migrationDirs: ['migrations'],
      },
      tree: ['.github/', '.github/workflows/', 'docs/', 'docs/img/', 'migrations/', 'src/', 'src/users/', 'tests/', 'tests/e2e/'],
      docs: ['CLAUDE.md', 'README.md', 'docs/api.md', 'docs/design.md'],
      git: { head: 'a1b2c3d', recentSubjects: ['feat: add user search', 'fix: handle an empty query'] },
      candidates: [
        // manifests and tool configs
        '.github/workflows/ci.yml', '.prettierrc', 'eslint.config.js', 'package.json', 'tsconfig.json',
        // entry points
        'src/index.ts',
        // tests
        'src/users/service.test.ts', 'tests/e2e/login.spec.ts',
        // the rest, by path
        'CHANGELOG.md', 'CLAUDE.md', 'README.md', 'docs/api.md', 'docs/design.md', 'docs/img/flow.md', 'docs/notes.txt',
        'migrations/001_init.sql', 'src/users/service.ts',
      ],
      candidatesTruncated: false,
    });
    // Exactly these two git calls, run in the project folder.
    assert.deepEqual(git.calls, [
      { args: ['rev-parse', '--short', 'HEAD'], cwd: dir },
      { args: ['log', '-n', '20', '--format=%s'], cwd: dir },
    ]);
  } finally {
    removeTempProject(dir);
  }
});

test('secret files never appear in any list, and their contents are never read', () => {
  const dir = makeTempProject({
    '.env': 'MARKER_ENV_ONE', '.env.local': 'MARKER_ENV_TWO', 'id_rsa': 'MARKER_SSH_KEY', 'server.pem': 'MARKER_PEM',
    'secrets/token.txt': 'MARKER_TOKEN', 'config/secrets/db.yml': 'MARKER_DB', '.npmrc': '//registry/:_authToken=MARKER_NPM',
    'certs/site.key': 'MARKER_KEY', 'infra/prod.tfvars': 'MARKER_TF', 'credentials.json': 'MARKER_CRED',
    'apps/web/.env.production': 'MARKER_WEB', '.envrc': 'MARKER_ENVRC', 'docs/.env.md': 'MARKER_DOC',
    'package.json': '{}', 'src/app.ts': 'export {};\n', 'config/settings.yml': 'port: 3000\n',
  });
  try {
    /** @type {string[]} */
    const opened = [];
    /** @type {Io} */
    const io = {
      ...defaultIo,
      readFileSync: /** @type {Io['readFileSync']} */ ((/** @type {string} */ p, /** @type {any} */ opts) => {
        opened.push(relative(dir, String(p)));
        return defaultIo.readFileSync(p, opts);
      }),
    };
    const report = collectScan(dir, { io, runGit: noGit });
    // projectDir is left out so the temp folder's own name can never cause a false match.
    const json = JSON.stringify({ ...report, projectDir: '' });
    for (const secretPath of ['.env', 'id_rsa', 'server.pem', 'secrets', 'token.txt', 'db.yml', '.npmrc', 'site.key', 'prod.tfvars', 'credentials.json']) {
      assert.ok(!json.includes(secretPath), `${secretPath} must not appear in the report`);
    }
    assert.ok(!json.includes('MARKER'), 'no secret file content may appear in the report');
    assert.deepEqual(report.candidates, ['package.json', 'src/app.ts', 'config/settings.yml']);
    assert.deepEqual(report.tree, ['apps/', 'apps/web/', 'certs/', 'config/', 'docs/', 'infra/', 'src/']);
    // Only the two manifests detectTooling needs were opened (pyproject.toml does not exist here).
    assert.deepEqual(opened, ['package.json']);
  } finally {
    removeTempProject(dir);
  }
});

test('skipped folders are neither listed nor entered, at any depth', () => {
  const skipped = ['node_modules', '.git', 'dist', 'build', 'out', 'coverage', '.next', '.venv', 'venv', '__pycache__', 'vendor', 'target', '.claude', '.work',
    '.pytest_cache', '.mypy_cache', '.ruff_cache', '.tox', '.turbo', '.cache', '.gradle', '.nuxt', '.svelte-kit', '.parcel-cache'];
  /** @type {Record<string, string>} */
  const files = { 'src/a.js': '', 'packages/p/src/c.js': '' };
  for (const name of skipped) {
    files[`${name}/a.js`] = '';
    files[`src/${name}/b.js`] = '';
    files[`packages/p/${name}/c.js`] = '';
  }
  const report = scanFiles(files);
  assert.deepEqual(report.tree, ['packages/', 'packages/p/', 'src/']);
  assert.deepEqual(report.candidates, ['packages/p/src/c.js', 'src/a.js']);
});

test('symlinked folders and files are not followed or listed', () => {
  const dir = makeTempProject({ 'src/a.js': '' });
  const outside = makeTempProject({ 'b.js': '', 'README.md': '# outside', '.env': 'SECRET=outside' });
  try {
    symlinkSync(outside, join(dir, 'linked'));
    symlinkSync(dir, join(dir, 'src', 'loop'));
    symlinkSync(join(dir, 'src', 'a.js'), join(dir, 'src', 'alias.js'));
    symlinkSync(join(outside, 'README.md'), join(dir, 'README.md'));
    symlinkSync(join(outside, '.env'), join(dir, 'config.js'));
    const report = collectScan(dir, { runGit: noGit });
    assert.deepEqual(report.tree, ['src/']);
    assert.deepEqual(report.candidates, ['src/a.js']);
    assert.deepEqual(report.docs, []);
  } finally {
    removeTempProject(dir); removeTempProject(outside);
  }
});

test('binary, media, minified, source map and lockfiles are left out', () => {
  const report = scanFiles({
    'logo.png': '', 'assets/photo.JPG': '', 'icon.svg': '', 'font.woff2': '', 'video.mp4': '', 'archive.zip': '',
    'lib/native.so': '', 'pkg/mod.pyc': '', 'data.sqlite': '', 'manual.pdf': '', '.DS_Store': '',
    'app.min.js': '', 'site.min.css': '', 'app.js.map': '',
    'package-lock.json': '', 'packages/a/yarn.lock': '', 'Cargo.lock': '', 'go.sum': '', 'poetry.lock': '',
    'src/main.js': '', 'notes.txt': '', 'Makefile': '', '.gitignore': '', 'minimal.js': '', 'sitemap.xml': '',
  });
  assert.deepEqual(report.candidates, ['Makefile', 'src/main.js', '.gitignore', 'minimal.js', 'notes.txt', 'sitemap.xml']);
});

test('files over 200 KB are left out and do not count toward the cap', () => {
  const limit = 200 * 1024;
  const report = scanFiles({ 'at-limit.txt': 'x'.repeat(limit), 'over-limit.txt': 'x'.repeat(limit + 1) });
  assert.deepEqual(report.candidates, ['at-limit.txt']);
  assert.equal(report.candidatesTruncated, false);
});

test('candidates stop at 400 in priority order and report the cut', () => {
  /** @type {Record<string, string>} */
  const files = { 'package.json': '{}' };
  for (let i = 0; i < 401; i++) files[`src/f${String(i).padStart(3, '0')}.js`] = '';
  const report = scanFiles(files);
  assert.equal(report.candidates.length, 400);
  assert.equal(report.candidates[0], 'package.json');
  assert.equal(report.candidates[399], 'src/f398.js');
  assert.equal(report.candidatesTruncated, true);

  // Exactly 400 files, or 400 plus one file over the size limit, is not a cut.
  /** @type {Record<string, string>} */
  const exact = {};
  for (let i = 0; i < 400; i++) exact[`src/f${String(i).padStart(3, '0')}.js`] = '';
  const full = scanFiles(exact);
  assert.deepEqual([full.candidates.length, full.candidatesTruncated], [400, false]);
  const withLarge = scanFiles({ ...exact, 'src/zz-large.js': 'x'.repeat(200 * 1024 + 1) });
  assert.deepEqual([withLarge.candidates.length, withLarge.candidatesTruncated], [400, false]);
});

test('candidate priority: configs, then entry points, then tests, then the rest, each by path', () => {
  const report = scanFiles({
    'src/users.js': '', 'README.md': '', 'docs/guide.md': '', 'lib/index.js': '', 'z.js': '', 'apps/main.py': '',
    'package.json': '{}', 'packages/api/package.json': '{}', 'pyproject.toml': '', 'tsconfig.base.json': '{}',
    '.eslintrc.json': '{}', 'vitest.config.ts': '', '.github/workflows/test.yml': '', 'Dockerfile': '',
    'src/index.ts': '', 'src/App.tsx': '', 'main.go': '', 'cmd/tool/main.go': '', 'app.py': '', 'web/server.js': '',
    'index.js': '', 'pkg/__main__.py': '', 'src/main.rs': '',
    'tests/test_users.py': '', 'src/users.test.js': '', 'src/server.test.js': '', 'pkg/users_test.go': '',
    '__tests__/a.js': '', 'spec/models/user_spec.rb': '', 'test_api.py': '', 'tests/fixtures/data.json': '',
  });
  assert.deepEqual(report.candidates, [
    '.eslintrc.json', '.github/workflows/test.yml', 'Dockerfile', 'package.json', 'packages/api/package.json', 'pyproject.toml',
    'tsconfig.base.json', 'vitest.config.ts',
    'app.py', 'cmd/tool/main.go', 'index.js', 'main.go', 'pkg/__main__.py', 'src/App.tsx', 'src/index.ts', 'src/main.rs',
    'web/server.js',
    '__tests__/a.js', 'pkg/users_test.go', 'spec/models/user_spec.rb', 'src/server.test.js', 'src/users.test.js', 'test_api.py',
    'tests/fixtures/data.json', 'tests/test_users.py',
    'README.md', 'apps/main.py', 'docs/guide.md', 'lib/index.js', 'src/users.js', 'z.js',
  ]);
});

test('the tree lists folders to depth 2 and stops at 200', () => {
  const deep = scanFiles({ 'a/b/c/d.txt': '', 'a/e.txt': '' });
  assert.deepEqual(deep.tree, ['a/', 'a/b/']);

  const dir = makeTempProject({});
  try {
    for (let i = 0; i < 210; i++) mkdirSync(join(dir, `d${String(i).padStart(3, '0')}`));
    const report = collectScan(dir, { runGit: noGit });
    assert.equal(report.tree.length, 200);
    assert.equal(report.tree[0], 'd000/');
    assert.equal(report.tree[199], 'd199/');
  } finally {
    removeTempProject(dir);
  }
});

test('docs: known root docs and at most 30 first-level docs/*.md', () => {
  /** @type {Record<string, string>} */
  const files = {
    'AGENTS.md': '', 'ARCHITECTURE.md': '', 'CLAUDE.md': '', 'CONTRIBUTING.md': '', 'README.md': '',
    'CHANGELOG.md': '', 'docs/guide.txt': '', 'docs/sub/deep.md': '', 'sub/README.md': '',
  };
  for (let i = 0; i < 35; i++) files[`docs/n${String(i).padStart(2, '0')}.md`] = '';
  const report = scanFiles(files);
  const expectedDocsFolder = Array.from({ length: 30 }, (_, i) => `docs/n${String(i).padStart(2, '0')}.md`);
  assert.deepEqual(report.docs, ['AGENTS.md', 'ARCHITECTURE.md', 'CLAUDE.md', 'CONTRIBUTING.md', 'README.md', ...expectedDocsFolder]);
  // A file named docs is not a docs folder.
  assert.deepEqual(scanFiles({ 'docs': 'a file', 'README.md': '' }).docs, ['README.md']);
});

test('git: at most 20 subjects, blank lines dropped, CRLF handled', () => {
  const subjects = Array.from({ length: 25 }, (_, i) => `commit ${i}`);
  const git = fakeGit({ head: 'deadbeef1234\r\n', log: `${subjects.slice(0, 3).join('\r\n')}\r\n\r\n${subjects.slice(3).join('\n')}\n` });
  const dir = makeTempProject({});
  try {
    const report = collectScan(dir, { runGit: git.runGit });
    assert.equal(report.git.head, 'deadbeef1234');
    assert.deepEqual(report.git.recentSubjects, subjects.slice(0, 20));
  } finally {
    removeTempProject(dir);
  }
});

test('git absent or failing gives null and an empty list, never an error', () => {
  const dir = makeTempProject({ 'src/a.js': '' });
  try {
    assert.deepEqual(collectScan(dir, { runGit: noGit }).git, { head: null, recentSubjects: [] });
    // Output that is not a commit hash never passes for one; a non-string answer counts as a failure.
    const odd = fakeGit({ head: 'fatal: ambiguous argument HEAD\n', log: '' });
    assert.deepEqual(collectScan(dir, { runGit: odd.runGit }).git, { head: null, recentSubjects: [] });
    const notText = /** @type {RunGit} */ (/** @type {unknown} */ (() => Buffer.from('a1b2c3d')));
    assert.deepEqual(collectScan(dir, { runGit: notText }).git, { head: null, recentSubjects: [] });
    // The two calls fail independently: a repository without commits can still answer neither, a broken log only loses subjects.
    /** @type {RunGit} */
    const headOnly = (args) => { if (args[0] === 'rev-parse') return 'abc1234\n'; throw new Error('log failed'); };
    assert.deepEqual(collectScan(dir, { runGit: headOnly }).git, { head: 'abc1234', recentSubjects: [] });
  } finally {
    removeTempProject(dir);
  }
});

test('file system failures give an empty report instead of an error', () => {
  const dir = makeTempProject({ 'package.json': '{}', 'src/a.js': '', 'README.md': '' });
  const fail = () => { throw new Error('EACCES: permission denied'); };
  try {
    /** @type {Io} */
    const broken = { ...defaultIo, existsSync: fail, readFileSync: fail, readdirSync: fail, statSync: fail };
    const report = collectScan(dir, { io: broken, runGit: noGit });
    assert.deepEqual({ ...report, tooling: null }, {
      projectDir: dir, tooling: null, tree: [], docs: [], git: { head: null, recentSubjects: [] }, candidates: [], candidatesTruncated: false,
    });
    // Listing works but stat fails: no file can be size-checked, so none is offered.
    const noStat = collectScan(dir, { io: { ...defaultIo, statSync: fail }, runGit: noGit });
    assert.deepEqual([noStat.tree, noStat.candidates, noStat.docs], [['src/'], [], ['README.md']]);
  } finally {
    removeTempProject(dir);
  }
});
