// @ts-check
// Tooling detection tests: every formatter, linter, lockfile, package manager, language and migration folder rule, the
// "root names only" scope, malformed manifests, and the promise that only package.json and pyproject.toml are opened.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import { detectTooling } from '../scripts/lib/tooling.mjs';
import { defaultIo } from '../scripts/lib/fsutil.mjs';
import { makeTempProject, removeTempProject } from './helpers.mjs';

/** @typedef {import('../scripts/lib/types.mjs').Io} Io */
/** @typedef {import('../scripts/lib/types.mjs').Tooling} Tooling */

/** @type {Tooling} */
const EMPTY = { languages: [], packageManager: null, lockfiles: [], formatters: [], linters: [], migrationDirs: [] };

/** @param {object} pkg @returns {string} */
const pkgJson = (pkg) => JSON.stringify(pkg);

/**
 * Detects the tooling of a temp project made from `files`, then removes it.
 * @param {Record<string, string>} files
 * @returns {Tooling}
 */
function detectIn(files) {
  const dir = makeTempProject(files);
  try {
    return detectTooling(dir);
  } finally {
    removeTempProject(dir);
  }
}

test('an empty project has no tooling', () => {
  assert.deepEqual(detectIn({}), EMPTY);
});

test('each formatter and linter rule is detected', () => {
  /** @type {Array<[Record<string, string>, string[], string[]]>} files, formatters, linters */
  const cases = [
    [{ '.prettierrc': '{}' }, ['prettier'], []],
    [{ '.prettierrc.json': '{}' }, ['prettier'], []],
    [{ '.prettierrc.yaml': 'semi: false\n' }, ['prettier'], []],
    [{ 'prettier.config.js': 'export default {};\n' }, ['prettier'], []],
    [{ 'prettier.config.mjs': 'export default {};\n' }, ['prettier'], []],
    [{ 'package.json': pkgJson({ prettier: '@company/prettier-config' }) }, ['prettier'], []],
    [{ 'package.json': pkgJson({ devDependencies: { prettier: '^3.3.0' } }) }, ['prettier'], []],
    [{ 'package.json': pkgJson({ dependencies: { prettier: '^3.3.0' } }) }, ['prettier'], []],
    [{ 'biome.json': '{}' }, ['biome'], ['biome']],
    [{ 'biome.jsonc': '{}' }, ['biome'], ['biome']],
    [{ 'package.json': pkgJson({ devDependencies: { '@biomejs/biome': '1.9.4' } }) }, ['biome'], ['biome']],
    [{ 'pyproject.toml': '[tool.black]\nline-length = 100\n' }, ['black'], []],
    [{ 'pyproject.toml': '[tool.ruff]\nline-length = 100\n' }, ['ruff'], ['ruff']],
    [{ 'pyproject.toml': '[project]\nname = "app"\n\n[tool.ruff.lint]\nselect = ["E"]\n' }, ['ruff'], ['ruff']],
    [{ 'pyproject.toml': '[ tool.black ]\n\n  [tool.ruff.format]\nquote-style = "single"\n' }, ['black', 'ruff'], ['ruff']],
    [{ 'ruff.toml': 'line-length = 100\n' }, ['ruff'], ['ruff']],
    [{ '.ruff.toml': 'line-length = 100\n' }, ['ruff'], ['ruff']],
    [{ 'go.mod': 'module example.com/app\n' }, ['gofmt'], []],
    [{ 'Cargo.toml': '[package]\nname = "app"\n' }, ['rustfmt'], []],
    [{ 'eslint.config.js': 'export default [];\n' }, [], ['eslint']],
    [{ 'eslint.config.mjs': 'export default [];\n' }, [], ['eslint']],
    [{ '.eslintrc': '{}' }, [], ['eslint']],
    [{ '.eslintrc.json': '{}' }, [], ['eslint']],
    [{ '.eslintrc.cjs': 'module.exports = {};\n' }, [], ['eslint']],
    [{ 'package.json': pkgJson({ eslintConfig: { extends: 'eslint:recommended' } }) }, [], ['eslint']],
    [{ 'package.json': pkgJson({ devDependencies: { eslint: '^9.0.0' } }) }, [], ['eslint']],
  ];
  for (const [files, formatters, linters] of cases) {
    const t = detectIn(files);
    const label = Object.keys(files).join(', ');
    assert.deepEqual(t.formatters, formatters, label);
    assert.deepEqual(t.linters, linters, label);
  }
});

test('all tools together are reported once each, sorted', () => {
  const t = detectIn({
    'package.json': pkgJson({ prettier: {}, devDependencies: { prettier: '3', eslint: '9', '@biomejs/biome': '1' } }),
    '.prettierrc': '{}', 'biome.json': '{}', 'eslint.config.js': '', 'ruff.toml': '',
    'pyproject.toml': '[tool.black]\n[tool.ruff]\n', 'go.mod': '', 'Cargo.toml': '',
  });
  assert.deepEqual(t.formatters, ['biome', 'black', 'gofmt', 'prettier', 'ruff', 'rustfmt']);
  assert.deepEqual(t.linters, ['biome', 'eslint', 'ruff']);
});

test('look-alike names, plugins, peer dependencies and commented headers are not tools', () => {
  /** @type {Array<Record<string, string>>} */
  const cases = [
    { '.prettierignore': 'dist\n', '.eslintignore': 'dist\n', 'prettier.md': '', 'eslint.md': '' },
    { 'package.json': pkgJson({ devDependencies: { 'prettier-plugin-tailwindcss': '1', 'eslint-plugin-react': '7', '@biomejs/cli-linux-x64': '1' } }) },
    { 'package.json': pkgJson({ peerDependencies: { prettier: '3', eslint: '9', '@biomejs/biome': '1' } }) },
    { 'package.json': pkgJson({ name: 'app', scripts: { format: 'prettier --write .', lint: 'eslint .' } }) },
    { 'pyproject.toml': '# [tool.black]\n[tool.ruffle]\nnote = "[tool.ruff]"\n[tool.blackhole]\n' },
    // Only the project root counts: a nested config belongs to a sub-project, not to the project being analyzed.
    { 'docs/.prettierrc': '{}', 'src/biome.json': '{}', 'sub/pyproject.toml': '[tool.black]\n', 'web/eslint.config.js': '' },
  ];
  for (const files of cases) {
    const t = detectIn(files);
    assert.deepEqual([t.formatters, t.linters], [[], []], Object.keys(files).join(', '));
  }
});

test('a folder with a config name is not a config file', () => {
  const dir = makeTempProject({});
  try {
    for (const name of ['.prettierrc', 'biome.json', 'eslint.config.js', 'ruff.toml', 'go.mod', 'package-lock.json']) mkdirSync(join(dir, name));
    assert.deepEqual(detectTooling(dir), EMPTY);
  } finally {
    removeTempProject(dir);
  }
});

test('each lockfile is listed and names its package manager', () => {
  /** @type {Array<[string, string]>} */
  const cases = [
    ['package-lock.json', 'npm'], ['npm-shrinkwrap.json', 'npm'], ['yarn.lock', 'yarn'], ['pnpm-lock.yaml', 'pnpm'],
    ['bun.lockb', 'bun'], ['bun.lock', 'bun'], ['poetry.lock', 'poetry'], ['uv.lock', 'uv'], ['Pipfile.lock', 'pipenv'],
    ['Cargo.lock', 'cargo'], ['go.sum', 'go'], ['Gemfile.lock', 'bundler'], ['composer.lock', 'composer'],
  ];
  for (const [file, manager] of cases) {
    const t = detectIn({ [file]: '' });
    assert.deepEqual(t.lockfiles, [file], file);
    assert.equal(t.packageManager, manager, file);
  }
});

test('with several lockfiles all are listed and the first in lockfile order names the manager', () => {
  const mixed = detectIn({ 'yarn.lock': '', 'poetry.lock': '', 'package-lock.json': '' });
  assert.deepEqual(mixed.lockfiles, ['package-lock.json', 'poetry.lock', 'yarn.lock']);
  assert.equal(mixed.packageManager, 'npm');
  assert.equal(detectIn({ 'uv.lock': '', 'pnpm-lock.yaml': '' }).packageManager, 'pnpm');
  assert.equal(detectIn({ 'go.sum': '', 'Cargo.lock': '' }).packageManager, 'cargo');
  // A manifest without a lockfile, or a lockfile below the root, gives no package manager.
  assert.equal(detectIn({ 'package.json': '{}' }).packageManager, null);
  const nested = detectIn({ 'packages/a/yarn.lock': '' });
  assert.deepEqual([nested.lockfiles, nested.packageManager], [[], null]);
});

test('languages come from root manifests and config files, sorted', () => {
  /** @type {Array<[Record<string, string>, string[]]>} */
  const cases = [
    [{ 'package.json': '{}' }, ['javascript']],
    [{ 'package.json': '{}', 'tsconfig.json': '{}' }, ['javascript', 'typescript']],
    [{ 'tsconfig.json': '{}' }, ['typescript']],
    [{ 'pyproject.toml': '' }, ['python']],
    [{ 'setup.py': '' }, ['python']],
    [{ 'setup.cfg': '' }, ['python']],
    [{ 'requirements.txt': '' }, ['python']],
    [{ 'Pipfile': '' }, ['python']],
    [{ 'go.mod': '' }, ['go']],
    [{ 'Cargo.toml': '' }, ['rust']],
    [{ 'Gemfile': '' }, ['ruby']],
    [{ 'composer.json': '{}' }, ['php']],
    [{ 'pom.xml': '' }, ['java']],
    [{ 'build.gradle': '' }, ['java']],
    [{ 'build.gradle.kts': '' }, ['java']],
    [{ 'src/package.json': '{}', 'README.md': '' }, []],
  ];
  for (const [files, languages] of cases) assert.deepEqual(detectIn(files).languages, languages, Object.keys(files).join(', '));
  const all = detectIn({
    'package.json': '{}', 'tsconfig.json': '{}', 'pyproject.toml': '', 'go.mod': '', 'Cargo.toml': '',
    'Gemfile': '', 'composer.json': '{}', 'pom.xml': '',
  });
  assert.deepEqual(all.languages, ['go', 'java', 'javascript', 'php', 'python', 'ruby', 'rust', 'typescript']);
});

test('migration folders are listed only when they exist as folders', () => {
  const t = detectIn({
    'migrations/001_init.sql': '', 'db/migrate/20240101_create_users.rb': '', 'prisma/migrations/0001/migration.sql': '',
    'alembic/versions/abc_init.py': '', 'supabase/migrations/1_init.sql': '', 'src/migrations/1.ts': '',
  });
  assert.deepEqual(t.migrationDirs, ['alembic/versions', 'db/migrate', 'migrations', 'prisma/migrations', 'src/migrations', 'supabase/migrations']);
  // A file named like a migration folder, and folders not on the list, are not reported.
  assert.deepEqual(detectIn({ 'migrations': 'a file', 'db/migrations/1.sql': '', 'app/migrations/1.sql': '' }).migrationDirs, []);
});

test('a malformed package.json or pyproject.toml gives no content-based tools and never throws', () => {
  for (const text of ['{ broken', '[]', '"prettier"', 'null', '{"devDependencies": ["prettier", "eslint"]}', '{"dependencies": "prettier"}']) {
    const t = detectIn({ 'package.json': text });
    assert.deepEqual(t, { ...EMPTY, languages: ['javascript'] }, text);
  }
  for (const text of ['\u0000\u0001\u0002[tool', '[tool.black', '[[[', '']) {
    const t = detectIn({ 'pyproject.toml': text });
    assert.deepEqual(t, { ...EMPTY, languages: ['python'] }, JSON.stringify(text));
  }
});

test('only package.json and pyproject.toml are opened; env and key files are never read', () => {
  const dir = makeTempProject({
    'package.json': pkgJson({ devDependencies: { prettier: '3' } }), 'pyproject.toml': '[tool.ruff]\n',
    '.env': 'SECRET=fake-env-value', '.env.local': 'X=1', 'id_rsa': 'KEY', 'server.pem': 'PEM',
    '.prettierrc': '{}', 'eslint.config.js': '', 'tsconfig.json': '{}', 'go.mod': '', 'yarn.lock': '',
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
    const t = detectTooling(dir, io);
    assert.deepEqual(opened.sort(), ['package.json', 'pyproject.toml']);
    assert.deepEqual(t.formatters, ['gofmt', 'prettier', 'ruff']);
  } finally {
    removeTempProject(dir);
  }
});

test('file system failures give empty results instead of an error', () => {
  const dir = makeTempProject({ 'package.json': pkgJson({ devDependencies: { prettier: '3' } }), '.prettierrc': '{}', 'migrations/1.sql': '' });
  const fail = () => { throw new Error('EACCES: permission denied'); };
  try {
    /** @type {Io} */
    const broken = { ...defaultIo, existsSync: fail, readFileSync: fail, readdirSync: fail, statSync: fail };
    assert.deepEqual(detectTooling(dir, broken), EMPTY);
    // Unreadable contents only lose the content-based signals; the file names still count.
    /** @type {Io} */
    const unreadable = { ...defaultIo, readFileSync: fail };
    assert.deepEqual(detectTooling(dir, unreadable), { ...EMPTY, languages: ['javascript'], formatters: ['prettier'], migrationDirs: ['migrations'] });
    // A project folder that does not exist is simply empty.
    assert.deepEqual(detectTooling(join(dir, 'no-such-folder')), EMPTY);
  } finally {
    removeTempProject(dir);
  }
});
