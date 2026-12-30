// @ts-check
// auto-format: right after Claude writes or edits a file, format it with the project's own formatter, so formatting never
// needs a review round. It prints nothing: the formatted file speaks for itself, and a failure must not disturb the work.
// This file is copied as-is into the user's project (.claude/hooks/harness-kit/), so it imports only Node built-in modules.
// It runs after every Write/Edit/MultiEdit call, so it must finish quickly and must never die from an exception.
// It only runs a formatter already installed for this project (never `npx`, never a download), without a shell.
import { accessSync, constants, readFileSync, realpathSync, statSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { delimiter, isAbsolute, join, posix } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

/**
 * Where a tool's program is looked up:
 * - `node-modules`: only `<root>/node_modules/.bin/<tool>` (a JavaScript tool must be the project's own version);
 * - `venv-then-path`: `<root>/.venv/bin/<tool>`, then `<root>/venv/bin/<tool>`, then PATH (Python tools often live in
 *   the project's virtual environment);
 * - `path`: PATH only (programs that come with a language toolchain, such as `gofmt`).
 * @typedef {'node-modules' | 'venv-then-path' | 'path'} BinaryLookup
 */

/**
 * One formatter: the file extensions it handles (lower case, without the dot), the arguments before the file, and where
 * its program is looked up. The program name is the formatter id.
 * @typedef {{ extensions: string[], args: string[], lookup: BinaryLookup }} ToolSpec
 */

/** @type {Readonly<Record<string, ToolSpec>>} */
export const FORMATTERS = Object.freeze({
  prettier: {
    extensions: ['js', 'jsx', 'ts', 'tsx', 'mjs', 'cjs', 'json', 'css', 'scss', 'less', 'html', 'vue', 'md', 'mdx', 'yaml', 'yml', 'graphql'],
    args: ['--write'],
    lookup: 'node-modules',
  },
  biome: { extensions: ['js', 'jsx', 'ts', 'tsx', 'mjs', 'cjs', 'json', 'jsonc', 'css'], args: ['format', '--write'], lookup: 'node-modules' },
  black: { extensions: ['py', 'pyi'], args: ['-q'], lookup: 'venv-then-path' },
  ruff: { extensions: ['py', 'pyi'], args: ['format'], lookup: 'venv-then-path' },
  gofmt: { extensions: ['go'], args: ['-w'], lookup: 'path' },
  rustfmt: { extensions: ['rs'], args: [], lookup: 'path' },
});

// How long the formatter may run. Why: the hook holds up Claude's next step, and a hung tool must not hold it for long.
const TOOL_TIMEOUT_MS = 20000;

// The start of a project-relative path inside a git worktree, where Claude Code and the execution harnesses put them.
const WORKTREE_PREFIX = /^\.claude\/worktrees\/[^/]+\/(?=.)/;

// Secret file names (compared lower case): never handed to a tool, which would read the file and could print parts of it.
const SECRET_NAMES = new Set(['.env', '.envrc', '.npmrc', '.pypirc', '.netrc', '.git-credentials']);
const SECRET_PREFIXES = ['.env.', 'id_rsa', 'id_ed25519', 'id_ecdsa', 'id_dsa'];
const SECRET_SUFFIXES = ['.pem', '.key', '.tfvars'];

/**
 * Whether a project-relative path is, or lies inside, something named like a secret file (`.env`, `.env.*`, `.envrc`,
 * `*.pem`, `*.key`, `id_rsa*`, `.npmrc`, `*.tfvars`, ...). Every segment is checked, so a `.env/` folder counts too.
 * @param {string} rel
 * @returns {boolean}
 */
export function isSecretFile(rel) {
  return rel.toLowerCase().split('/').some((name) => SECRET_NAMES.has(name)
    || SECRET_PREFIXES.some((p) => name.startsWith(p))
    || SECRET_SUFFIXES.some((s) => name.endsWith(s)));
}

/**
 * Rewrites a path with `/` separators (Windows paths arrive with backslashes) and an upper-case drive letter, so the
 * project root and the file path compare the same way.
 * @param {string} p
 * @returns {string}
 */
function toSlashes(p) {
  const s = p.replace(/\\/g, '/');
  return /^[A-Za-z]:/.test(s) ? s[0].toUpperCase() + s.slice(1) : s;
}

/**
 * @param {string} p A path with `/` separators
 * @returns {boolean} Whether it is absolute (`/x`, `//server/x` or `C:/x`)
 */
function isAbsoluteSlashPath(p) {
  return p.startsWith('/') || /^[A-Za-z]:\//.test(p);
}

/**
 * The project-relative POSIX path of a tool's file path, or null when it is outside the project, is the project root
 * itself, or is not a usable path. `filePath` may be absolute or relative to the project root, and may use backslashes.
 * `.` and `..` segments are resolved on the text alone (the file may not exist yet).
 * @param {unknown} filePath `tool_input.file_path` (or `notebook_path`)
 * @param {unknown} projectRoot Absolute project root
 * @param {{ ignoreCase?: boolean }} [options] Compare the root without case (case-insensitive file systems)
 * @returns {string | null} e.g. `src/app.js`
 */
export function toProjectRelative(filePath, projectRoot, options = {}) {
  if (typeof filePath !== 'string' || filePath === '' || filePath.includes('\0')) return null;
  if (typeof projectRoot !== 'string' || projectRoot === '') return null;
  const rootPath = posix.normalize(toSlashes(projectRoot));
  if (!isAbsoluteSlashPath(rootPath)) return null;
  // Without the trailing slash, so `${root}/` is the prefix every path inside starts with (also for `/` or `C:/`).
  const root = rootPath.replace(/\/+$/, '');
  const file = toSlashes(filePath);
  const full = posix.normalize(isAbsoluteSlashPath(file) ? file : `${root}/${file}`);
  const same = options.ignoreCase
    ? (/** @type {string} */ a, /** @type {string} */ b) => a.toLowerCase() === b.toLowerCase()
    : (/** @type {string} */ a, /** @type {string} */ b) => a === b;
  if (!same(full.slice(0, root.length + 1), `${root}/`)) return null;
  const rel = full.slice(root.length + 1).replace(/\/+$/, '');
  return rel === '' ? null : rel;
}

/**
 * The formatter call for one file, or null when this formatter does not handle it (unknown formatter, other extension,
 * secret file name). The file is passed relative to the project root, which is the tool's working folder.
 * @param {string} formatter A key of FORMATTERS
 * @param {string} rel Project-relative POSIX path
 * @returns {{ tool: string, args: string[], lookup: BinaryLookup } | null}
 */
export function buildFormatCommand(formatter, rel) {
  if (!Object.prototype.hasOwnProperty.call(FORMATTERS, formatter)) return null;
  const spec = FORMATTERS[formatter];
  if (isSecretFile(rel)) return null;
  const ext = posix.extname(rel).slice(1).toLowerCase();
  if (!spec.extensions.includes(ext)) return null;
  // A file name starting with `-` would be read as an option, so it gets a `./` in front.
  const fileArg = rel.startsWith('-') ? `./${rel}` : rel;
  return { tool: formatter, args: [...spec.args, fileArg], lookup: spec.lookup };
}

/**
 * @param {string} file
 * @returns {boolean} Whether the path is an existing file this process may execute
 */
function isExecutableFile(file) {
  try {
    if (!statSync(file).isFile()) return false;
    accessSync(file, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

/**
 * Finds the program of a tool in the places its lookup allows, or null if it is not installed there.
 * Relative PATH entries (such as `.`) are skipped: they would resolve against the project folder and could run a file
 * the project ships under the tool's name.
 * @param {string} tool Program name, e.g. `prettier`
 * @param {BinaryLookup} lookup
 * @param {string} projectRoot
 * @param {string | undefined} pathEnv The PATH value
 * @returns {string | null} Absolute path of the program
 */
export function findBinary(tool, lookup, projectRoot, pathEnv) {
  /** @type {string[]} */
  const candidates = [];
  if (lookup === 'node-modules') candidates.push(join(projectRoot, 'node_modules', '.bin', tool));
  if (lookup === 'venv-then-path') candidates.push(join(projectRoot, '.venv', 'bin', tool), join(projectRoot, 'venv', 'bin', tool));
  if (lookup === 'venv-then-path' || lookup === 'path') {
    for (const dir of (pathEnv ?? '').split(delimiter)) {
      if (dir !== '' && isAbsolute(dir)) candidates.push(join(dir, tool));
    }
  }
  return candidates.find(isExecutableFile) ?? null;
}

/**
 * Collects the values of `<flag> <value>` pairs from the command-line arguments.
 * @param {string[]} argv process.argv.slice(2)
 * @param {string} flag e.g. `--formatter`
 * @returns {string[]}
 */
function parseFlagValues(argv, flag) {
  /** @type {string[]} */
  const values = [];
  for (let i = 0; i < argv.length - 1; i++) {
    if (argv[i] === flag) values.push(argv[++i]);
  }
  return values;
}

/**
 * The real path of a folder, or null if it cannot be resolved.
 * @param {string} dir
 * @returns {string | null}
 */
function realpathOrNull(dir) {
  try {
    return realpathSync(dir);
  } catch {
    return null;
  }
}

/**
 * @param {string} file
 * @returns {boolean} Whether the path is an existing regular file
 */
function isFile(file) {
  try {
    return statSync(file).isFile();
  } catch {
    return false;
  }
}

/**
 * Reads the hook input from stdin and formats the written file. Every skip and every failure ends with no output and
 * exit code 0 (so the user's work is never blocked).
 * @returns {void}
 */
function main() {
  // Native Windows is not supported yet: there the `.bin` entries are `.cmd` files that need a shell, which this script
  // never uses. Doing nothing is safe (the file just stays as Claude wrote it).
  if (process.platform === 'win32') return;
  /** @type {unknown} */
  let input;
  try {
    input = JSON.parse(readFileSync(0, 'utf8'));
  } catch {
    process.stderr.write('auto-format: could not parse hook input; skipping.\n');
    return;
  }
  if (typeof input !== 'object' || input === null) return;
  const { tool_input: toolInput, cwd } = /** @type {Record<string, unknown>} */ (input);
  if (typeof toolInput !== 'object' || toolInput === null) return;
  const filePath = /** @type {Record<string, unknown>} */ (toolInput).file_path;
  const formatter = parseFlagValues(process.argv.slice(2), '--formatter')[0];
  if (typeof formatter !== 'string') return;
  // CLAUDE_PROJECT_DIR is set by Claude Code for hooks; the input's cwd is the fallback for older versions.
  const projectRoot = process.env.CLAUDE_PROJECT_DIR || (typeof cwd === 'string' ? cwd : '');
  if (projectRoot === '') return;
  // If the file path is the real path of a project reached through a symlink, the real root is tried as well.
  const realRoot = realpathOrNull(projectRoot);
  const rel = toProjectRelative(filePath, projectRoot) ?? (realRoot === null ? null : toProjectRelative(filePath, realRoot));
  if (rel === null) return;
  // A file in a task's worktree (`.claude/worktrees/<task>/`) belongs to that copy of the project: the tool runs there, so it
  // reads the worktree's configuration and its path patterns match. Without dependencies installed there, the project's
  // own tool is used.
  const worktree = WORKTREE_PREFIX.exec(rel)?.[0] ?? '';
  const toolRoot = join(projectRoot, worktree);
  const command = buildFormatCommand(formatter, rel.slice(worktree.length));
  if (command === null || !isFile(join(projectRoot, rel))) return;
  const bin = (worktree === '' ? null : findBinary(command.tool, command.lookup, toolRoot, ''))
    ?? findBinary(command.tool, command.lookup, projectRoot, process.env.PATH);
  if (bin === null) return;
  // The result is ignored on purpose: a formatter that fails (syntax error, timeout) leaves the file as it was.
  spawnSync(bin, command.args, { cwd: toolRoot, timeout: TOOL_TIMEOUT_MS, shell: false, encoding: 'utf8' });
}

/**
 * Whether this file is the program Node was started with (not imported by tests).
 * Real paths are compared because Node resolves symlinks for the main module's import.meta.url but leaves argv[1] as
 * typed: with a plain comparison, a project reached through a symlink would make this guard silently do nothing.
 * Never throws: any failure falls back to the plain comparison, and that failing too means "not a direct run".
 * @returns {boolean}
 */
function isDirectRun() {
  try {
    const entry = process.argv[1];
    if (!entry) return false;
    try {
      return realpathSync(entry) === realpathSync(fileURLToPath(import.meta.url));
    } catch {
      return import.meta.url === pathToFileURL(entry).href;
    }
  } catch {
    return false;
  }
}

// Do not run when imported (by tests); run main() only when executed directly.
if (isDirectRun()) {
  try {
    main();
  } catch {
    // Swallow unexpected errors too so the user's work is never blocked.
  }
  process.exitCode = 0;
}
