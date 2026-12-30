// @ts-check
// Scan: the facts the code analysis step needs, printed by `kit.mjs scan` as JSON for Claude to read.
// Why a separate command: `status` stays a quick snapshot, while this walks the whole project and is only needed when a
// team reads or changes code. It lists names only (folder tree, docs, candidate files) plus recent commit subjects.
// Safety: the analysis runs before the deny rules are installed, so nothing here opens a file except package.json and
// pyproject.toml (through detectTooling). Secret files, symlinks and skipped folders never reach any list, so the analysis
// agent, which reads only from the candidate list, cannot be pointed at them.
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { defaultIo } from './fsutil.mjs';
import { isSecretPath } from './secrets.mjs';
import { MANIFEST_FILES } from './status.mjs';
import { LOCKFILES, detectTooling } from './tooling.mjs';

/** @typedef {import('./types.mjs').Io} Io */
/** @typedef {import('./types.mjs').ScanReport} ScanReport */
/** @typedef {import('node:fs').Dirent} Dirent */
/**
 * Runs git with `args` in `cwd` and returns its standard output; throws on any failure.
 * Injectable so tests do not depend on the machine's git or its configuration.
 * @typedef {(args: string[], cwd: string) => string} RunGit
 */

// Folders that are never listed or entered, at any depth: dependencies, build output, caches, VCS data, Claude's own
// settings, the harnesses' process notes and the worktrees of their tasks (copies of the project). They are huge,
// generated or local (`.work/` is not committed, so a rule grounded in it would have no evidence for a teammate), so they
// say nothing about how the project's own code is written.
const SKIPPED_FOLDERS = new Set([
  'node_modules', '.git', 'dist', 'build', 'out', 'coverage', '.next', '.venv', 'venv', '__pycache__', 'vendor', 'target', '.claude', '.work', '.worktrees',
  // Tool caches: generated files that would otherwise fill the candidate cap (dot folders sort first).
  '.pytest_cache', '.mypy_cache', '.ruff_cache', '.tox', '.turbo', '.cache', '.gradle', '.nuxt', '.svelte-kit', '.parcel-cache',
]);

const TREE_MAX_DEPTH = 2;
const TREE_MAX = 200;
const ROOT_DOCS = ['CLAUDE.md', 'AGENTS.md', 'CONTRIBUTING.md', 'README.md', 'ARCHITECTURE.md'];
const DOCS_FOLDER = 'docs';
const DOCS_FOLDER_MAX = 30;
const GIT_SUBJECTS_MAX = 20;
const GIT_TIMEOUT_MS = 5000;
const CANDIDATES_MAX = 400;
// Larger files are usually generated (fixtures, data dumps, bundles) and too big for an agent to read whole.
const CANDIDATE_MAX_BYTES = 200 * 1024;

// Extensions (lowercase, without the dot) of files that are not readable text: images and other media, fonts, archives,
// compiled output, databases, office documents, and source maps (generated).
const BINARY_EXTENSIONS = new Set([
  'png', 'jpg', 'jpeg', 'gif', 'bmp', 'ico', 'icns', 'webp', 'avif', 'tif', 'tiff', 'psd', 'heic', 'svg',
  'mp3', 'wav', 'ogg', 'flac', 'aac', 'm4a', 'mp4', 'm4v', 'mov', 'avi', 'mkv', 'webm', 'wmv',
  'woff', 'woff2', 'ttf', 'otf', 'eot',
  'zip', 'tar', 'gz', 'tgz', 'bz2', 'xz', '7z', 'rar', 'zst', 'jar', 'war',
  'exe', 'dll', 'so', 'dylib', 'a', 'o', 'obj', 'lib', 'bin', 'class', 'pyc', 'pyo', 'pyd', 'wasm', 'node',
  'db', 'sqlite', 'sqlite3', 'dat', 'parquet', 'pkl', 'npy', 'npz', 'h5',
  'pdf', 'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx',
  'map',
]);
// Binary files whose names have no extension (a leading dot is not an extension).
const BINARY_NAMES = new Set(['.ds_store']);
// Minified bundles (`jquery.min.js`, `site.min.css`): generated, one huge line each.
const MINIFIED_NAME = /\.min\.[^.]+$/;
const LOCKFILE_NAMES = new Set(LOCKFILES);

// Candidate priority 0: manifests and tool configs, matched by file name at any depth because every package of a monorepo
// has its own. They say the most about how the project is built, formatted, linted and tested.
const CONFIG_NAMES = new Set([
  ...MANIFEST_FILES,
  'setup.cfg', 'Pipfile', 'settings.gradle', 'settings.gradle.kts', 'docker-compose.yaml', 'compose.yml',
  'tsconfig.json', 'jsconfig.json', 'biome.json', 'biome.jsonc', 'ruff.toml', '.ruff.toml', 'rustfmt.toml', '.rustfmt.toml',
  '.editorconfig', '.babelrc', 'pnpm-workspace.yaml', 'turbo.json', 'nx.json', 'lerna.json',
  'tox.ini', 'pytest.ini', 'mypy.ini', '.flake8', '.golangci.yml', '.golangci.yaml', '.rubocop.yml', 'phpunit.xml',
]);
const CONFIG_PREFIXES = [
  '.prettierrc', 'prettier.config.', '.eslintrc', 'eslint.config.', 'tsconfig.', 'babel.config.',
  'jest.config.', 'vitest.config.', 'vite.config.', 'webpack.config.', 'playwright.config.', 'next.config.',
];
// CI workflows show the commands the project really runs (test, lint, build), so they rank with the configs.
const CONFIG_FOLDER = '.github/workflows/';

// Candidate priority 1: entry points, where a program starts. Stems are compared lowercase (`App.tsx` is a React root).
const ENTRY_NAMES = new Set(['main.go', '__main__.py']); // at any depth (`cmd/tool/main.go`, `pkg/__main__.py`)
const ENTRY_STEMS_ANYWHERE = new Set(['app', 'server']); // `app.*`, `server.*` at any depth
const ENTRY_STEMS_IN_SRC = new Set(['index', 'main']); // `src/index.*`, `src/main.*`, and the same at the project root

// Candidate priority 2: tests, by folder (`tests/...`) or by name (`a.test.ts`, `a.spec.js`, `test_a.py`, `a_test.go`).
const TEST_FOLDERS = new Set(['test', 'tests', '__tests__', 'spec']);
const TEST_NAME = /^test_|[._](?:test|spec)\./;

/**
 * Reads a folder's entries without following symlinks. An unreadable folder gives an empty list.
 * @param {string} absDir
 * @param {Io} io
 * @returns {Dirent[]}
 */
function readEntries(absDir, io) {
  try {
    return /** @type {Dirent[]} */ (io.readdirSync(absDir, { withFileTypes: true }));
  } catch {
    return []; // unreadable folder: leave it out rather than fail the whole report
  }
}

/**
 * Whether a file name could be worth reading: not binary or media, not minified, not a source map, not a lockfile.
 * @param {string} name base name
 * @returns {boolean}
 */
function isReadableTextName(name) {
  if (LOCKFILE_NAMES.has(name)) return false;
  const lower = name.toLowerCase();
  if (BINARY_NAMES.has(lower) || MINIFIED_NAME.test(lower)) return false;
  const dot = lower.lastIndexOf('.');
  return dot <= 0 || !BINARY_EXTENSIONS.has(lower.slice(dot + 1));
}

/**
 * Walks the project once without following symlinks. Returns the folders up to depth 2 (as `dir/` and `dir/sub/`) and
 * every file that may become a candidate by its path alone (the size check comes later, only for files that are kept).
 * Why symlinks are skipped: a link can point outside the project or at a secret file under another name, and a folder
 * link can loop. `Dirent.isDirectory()` and `isFile()` are false for links, so they are neither entered nor listed.
 * Skipped and secret folders are pruned, so nothing inside them is ever listed.
 * @param {string} projectDir
 * @param {Io} io
 * @returns {{ folders: string[], files: string[] }}
 */
function walkProject(projectDir, io) {
  /** @type {string[]} */
  const folders = [];
  /** @type {string[]} */
  const files = [];
  /** @param {string} rel @param {number} depth number of folders above the entries being read */
  const walk = (rel, depth) => {
    for (const e of readEntries(path.join(projectDir, rel), io)) {
      const childRel = rel === '' ? e.name : `${rel}/${e.name}`;
      if (e.isDirectory()) {
        if (SKIPPED_FOLDERS.has(e.name) || isSecretPath(`${childRel}/`)) continue;
        if (depth < TREE_MAX_DEPTH) folders.push(`${childRel}/`);
        walk(childRel, depth + 1);
      } else if (e.isFile() && !isSecretPath(childRel) && isReadableTextName(e.name)) {
        files.push(childRel);
      }
    }
  };
  walk('', 0);
  return { folders, files };
}

/**
 * The priority group of a candidate: 0 manifests and tool configs, 1 entry points, 2 tests, 3 everything else.
 * Tests are checked before entry points so `server.test.js` counts as a test, not as an entry point.
 * @param {string} rel project-relative POSIX path
 * @returns {number}
 */
function priorityOf(rel) {
  const segments = rel.split('/');
  const name = segments[segments.length - 1];
  if (CONFIG_NAMES.has(name) || CONFIG_PREFIXES.some((p) => name.startsWith(p)) || rel.startsWith(CONFIG_FOLDER)) return 0;
  const lower = name.toLowerCase();
  if (segments.slice(0, -1).some((s) => TEST_FOLDERS.has(s)) || TEST_NAME.test(lower)) return 2;
  const dot = lower.indexOf('.');
  const stem = dot > 0 ? lower.slice(0, dot) : '';
  const parent = segments.length > 1 ? segments[segments.length - 2] : '';
  const inSrcOrRoot = segments.length === 1 || parent === 'src';
  if (ENTRY_NAMES.has(lower) || ENTRY_STEMS_ANYWHERE.has(stem) || (inSrcOrRoot && ENTRY_STEMS_IN_SRC.has(stem))) return 1;
  return 3;
}

/**
 * Orders the files by priority group, then by path, and keeps the first 400 that are within the size limit.
 * The size is checked only while filling the list, so a large project costs at most a few hundred stat calls.
 * @param {string} projectDir
 * @param {string[]} files
 * @param {Io} io
 * @returns {{ candidates: string[], truncated: boolean }}
 */
function selectCandidates(projectDir, files, io) {
  const ranked = files.map((rel) => ({ rel, rank: priorityOf(rel) }));
  ranked.sort((a, b) => a.rank - b.rank || (a.rel < b.rel ? -1 : a.rel > b.rel ? 1 : 0));
  /** @type {string[]} */
  const candidates = [];
  for (const { rel } of ranked) {
    let size;
    try {
      size = io.statSync(path.join(projectDir, rel)).size;
    } catch {
      continue; // vanished or unreadable: not a candidate
    }
    if (size > CANDIDATE_MAX_BYTES) continue;
    // One more eligible file than the cap proves the list was cut.
    if (candidates.length === CANDIDATES_MAX) return { candidates, truncated: true };
    candidates.push(rel);
  }
  return { candidates, truncated: false };
}

/**
 * Root docs that exist (`CLAUDE.md`, `README.md`, ...) and the first 30 `docs/*.md` files (first level only), sorted.
 * Only regular files count: a symlinked doc could point outside the project, so it is left out like in the walk.
 * @param {string} projectDir
 * @param {Io} io
 * @returns {string[]}
 */
function listDocs(projectDir, io) {
  const rootEntries = readEntries(projectDir, io);
  const rootDocs = rootEntries.filter((e) => e.isFile() && ROOT_DOCS.includes(e.name)).map((e) => e.name);
  const hasDocsFolder = rootEntries.some((e) => e.name === DOCS_FOLDER && e.isDirectory());
  const folderDocs = hasDocsFolder
    ? readEntries(path.join(projectDir, DOCS_FOLDER), io)
      .filter((e) => e.isFile() && e.name.endsWith('.md'))
      .map((e) => `${DOCS_FOLDER}/${e.name}`)
      .filter((rel) => !isSecretPath(rel))
      .sort()
      .slice(0, DOCS_FOLDER_MAX)
    : [];
  return [...rootDocs, ...folderDocs].sort();
}

/** @type {RunGit} */
const defaultRunGit = (args, cwd) => execFileSync('git', args, {
  cwd, timeout: GIT_TIMEOUT_MS, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'],
});

/**
 * Output of one git call, or null on any failure (no git, not a repository, no commits yet, timeout).
 * @param {RunGit} runGit
 * @param {string[]} args
 * @param {string} cwd
 * @returns {string | null}
 */
function gitOutput(runGit, args, cwd) {
  try {
    const out = runGit(args, cwd);
    return typeof out === 'string' ? out : null;
  } catch {
    return null;
  }
}

/**
 * The short HEAD commit and up to 20 recent commit subjects. The two calls fail independently.
 * The commit must look like a hash, so unexpected output can never pass for one.
 * @param {string} projectDir
 * @param {RunGit} runGit
 * @returns {ScanReport['git']}
 */
function readGit(projectDir, runGit) {
  const head = (gitOutput(runGit, ['rev-parse', '--short', 'HEAD'], projectDir) ?? '').trim();
  const log = gitOutput(runGit, ['log', '-n', String(GIT_SUBJECTS_MAX), '--format=%s'], projectDir) ?? '';
  return {
    head: /^[0-9a-f]{4,64}$/.test(head) ? head : null,
    recentSubjects: log.split(/\r?\n/).filter((s) => s.trim() !== '').slice(0, GIT_SUBJECTS_MAX),
  };
}

/**
 * Collects the scan report. Never throws: unreadable folders, malformed manifests and git failures give empty values.
 * @param {string} projectDir
 * @param {{ io?: Io, runGit?: RunGit }} [opts]
 * @returns {ScanReport}
 */
export function collectScan(projectDir, opts = {}) {
  const io = opts.io ?? defaultIo;
  const runGit = opts.runGit ?? defaultRunGit;
  const { folders, files } = walkProject(projectDir, io);
  const { candidates, truncated } = selectCandidates(projectDir, files, io);
  return {
    projectDir,
    tooling: detectTooling(projectDir, io),
    tree: folders.sort().slice(0, TREE_MAX),
    docs: listDocs(projectDir, io),
    git: readGit(projectDir, runGit),
    candidates,
    candidatesTruncated: truncated,
  };
}
