// @ts-check
// protect-paths: before Claude writes or edits a file on the harness's protected list (lockfiles, migrations, paths the
// user named), ask the user to confirm (ask). The default is to ask, never to block: the user may well want the change.
// This file is copied as-is into the user's project (.claude/hooks/harness-kit/), so it imports only Node built-in modules.
// It runs before every Write/Edit/MultiEdit/NotebookEdit call, so it must finish quickly, must never die from an
// exception, and never opens the file it is asked about (only the path is compared).
import { readFileSync, realpathSync } from 'node:fs';
import { posix } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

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
 * Turns a glob into regular-expression source: `**` as a whole segment matches any number of folders (also none), `*`
 * matches within one segment, everything else is literal.
 * @param {string} glob
 * @returns {string}
 */
function globToRegexSource(glob) {
  const segments = glob.split('/');
  return segments.map((segment, i) => {
    const last = i === segments.length - 1;
    if (segment === '**') return last ? '.*' : '(?:[^/]+/)*';
    const literal = segment.split('*').map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('[^/]*');
    return last ? literal : `${literal}/`;
  }).join('');
}

/**
 * Whether a project-relative path is covered by one protection rule.
 * - A rule ending in `/` covers that folder and everything below it (`prisma/migrations/`).
 * - `*` matches within one path segment and `**` matches any number of folders (`src/**\/generated/*.ts`).
 * - A rule without any other `/` is matched at any depth (`package-lock.json`, `*.lock`, `migrations/`), like a
 *   .gitignore entry; otherwise the rule is anchored at the project root (`db/schema.rb`).
 * Comparison ignores case. Why: on case-insensitive file systems (macOS, Windows) `Package-Lock.json` is the same file,
 * and asking once too often costs less than missing a protected file.
 * @param {string} rel Project-relative POSIX path
 * @param {string} rule A rule from the `--path` values
 * @returns {boolean}
 */
export function matchesProtectedPath(rel, rule) {
  if (typeof rel !== 'string' || rel === '' || typeof rule !== 'string') return false;
  const folder = rule.endsWith('/');
  const body = rule.replace(/\/+$/, '');
  if (body === '') return false;
  const anyDepth = !body.includes('/');
  const source = `^${anyDepth ? '(?:.*/)?' : ''}${globToRegexSource(body)}${folder ? '/.+' : ''}$`;
  return new RegExp(source, 'i').test(rel);
}

/**
 * The first rule (in the given order) that covers the path.
 * @param {string} rel
 * @param {string[]} rules
 * @returns {string | null}
 */
export function findProtectedRule(rel, rules) {
  return rules.find((rule) => matchesProtectedPath(rel, rule)) ?? null;
}

/**
 * Builds the ask response object for a Claude Code PreToolUse hook.
 * @param {string} rel The project-relative path being written
 * @param {string} rule The rule that covers it
 * @returns {{ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'ask', permissionDecisionReason: string } }}
 */
export function buildAskOutput(rel, rule) {
  return {
    hookSpecificOutput: {
      hookEventName: 'PreToolUse',
      permissionDecision: 'ask',
      permissionDecisionReason: `This edit touches a protected path (${rel}, rule: ${rule}). Please confirm before it runs.`,
    },
  };
}

/**
 * Collects the values of `<flag> <value>` pairs from the command-line arguments.
 * @param {string[]} argv process.argv.slice(2)
 * @param {string} flag e.g. `--path`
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
 * Reads the hook input from stdin and decides. Not-applicable or unparseable input ends with no output (so the user's work is never blocked).
 * @returns {void}
 */
function main() {
  /** @type {unknown} */
  let input;
  try {
    input = JSON.parse(readFileSync(0, 'utf8'));
  } catch {
    process.stderr.write('protect-paths: could not parse hook input; skipping.\n');
    return;
  }
  if (typeof input !== 'object' || input === null) return;
  const { tool_input: toolInput, cwd } = /** @type {Record<string, unknown>} */ (input);
  if (typeof toolInput !== 'object' || toolInput === null) return;
  const { file_path: filePath, notebook_path: notebookPath } = /** @type {Record<string, unknown>} */ (toolInput);
  const target = typeof filePath === 'string' ? filePath : notebookPath;
  // CLAUDE_PROJECT_DIR is set by Claude Code for hooks; the input's cwd is the fallback for older versions.
  const projectRoot = process.env.CLAUDE_PROJECT_DIR || (typeof cwd === 'string' ? cwd : '');
  if (projectRoot === '') return;
  // Case is ignored on the root too, for the same reason as in matchesProtectedPath. If the file path is the real path
  // of a project reached through a symlink, the real root is tried as well.
  const realRoot = realpathOrNull(projectRoot);
  const rel = toProjectRelative(target, projectRoot, { ignoreCase: true })
    ?? (realRoot === null ? null : toProjectRelative(target, realRoot, { ignoreCase: true }));
  if (rel === null) return;
  // A file in a task's worktree (`.claude/worktrees/<task>/`) is a copy of a project file, so the rules apply to its path
  // inside the worktree: the change reaches the project when the worktree's branch is merged. Its full path is not
  // compared, because a rule for `.claude/` would then cover every file of every worktree.
  const rules = parseFlagValues(process.argv.slice(2), '--path');
  const rule = findProtectedRule(rel.replace(/^\.claude\/worktrees\/[^/]+\/(?=.)/i, ''), rules);
  if (rule === null) return;
  process.stdout.write(JSON.stringify(buildAskOutput(rel, rule)));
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
