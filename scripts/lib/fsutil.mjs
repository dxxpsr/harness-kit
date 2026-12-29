// @ts-check
// File I/O helpers. Every function takes an Io (a subset of node:fs) as its last argument so tests can inject failures.
import * as nodeFs from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { CLAUDE_MD_FILE, INSTRUCTION_FILES, PATHS } from './constants.mjs';

/** @typedef {import('./types.mjs').Io} Io */

/** @type {Io} */
export const defaultIo = {
  existsSync: nodeFs.existsSync,
  readFileSync: nodeFs.readFileSync,
  writeFileSync: nodeFs.writeFileSync,
  mkdirSync: nodeFs.mkdirSync,
  rmSync: nodeFs.rmSync,
  rmdirSync: nodeFs.rmdirSync,
  readdirSync: nodeFs.readdirSync,
  statSync: nodeFs.statSync,
};

/**
 * Reads a file as UTF-8. Returns null if it is missing or unreadable (so callers treat it as "absent").
 * @param {string} absPath
 * @param {Io} [io]
 * @returns {string | null}
 */
export function readTextOrNull(absPath, io = defaultIo) {
  try {
    if (!io.existsSync(absPath)) return null;
    return /** @type {string} */ (io.readFileSync(absPath, 'utf8'));
  } catch {
    return null;
  }
}

/**
 * Converts a project-relative path to an absolute path. Paths that escape the project are rejected.
 * Why: to stop a path coming from a blueprint or record from overwriting or deleting files outside the project.
 * @param {string} projectDir
 * @param {string} rel
 * @returns {string}
 */
export function resolveInProject(projectDir, rel) {
  if (typeof rel !== 'string' || rel === '' || path.isAbsolute(rel) || path.win32.isAbsolute(rel)) {
    throw new Error(`The path is invalid or outside the project: ${rel}`);
  }
  const root = path.resolve(projectDir);
  const abs = path.resolve(root, rel);
  const back = path.relative(root, abs);
  if (back === '' || back === '..' || back.startsWith(`..${path.sep}`) || path.isAbsolute(back)) {
    throw new Error(`Paths that escape the project are not allowed: ${rel}`);
  }
  return abs;
}

/**
 * Returns the sorted entry names of a folder. An empty array if the folder does not exist.
 * @param {string} absDir
 * @param {Io} io
 * @returns {string[]}
 */
function listNames(absDir, io) {
  try {
    if (!io.existsSync(absDir)) return [];
    return io.readdirSync(absDir).map(String).sort();
  } catch {
    return [];
  }
}

/**
 * @param {string} abs
 * @param {Io} io
 * @returns {boolean}
 */
function isFile(abs, io) {
  try { return io.statSync(abs).isFile(); } catch { return false; }
}

/**
 * Whether a project-relative path names an existing file. A path that escapes the project, a folder, or any failure
 * gives false. It only looks the path up; the file is never opened.
 * @param {string} projectDir
 * @param {string} rel
 * @param {Io} [io]
 * @returns {boolean}
 */
export function isProjectFile(projectDir, rel, io = defaultIo) {
  let abs;
  try { abs = resolveInProject(projectDir, rel); } catch { return false; }
  return isFile(abs, io);
}

/**
 * The instruction files (INSTRUCTION_FILES) Claude reads for the project: those of the project folder as relative POSIX
 * paths, then those of the folders above it as absolute paths, the nearest folder first. The user's own
 * `~/.claude/CLAUDE.md` is not one of them, and the file system root is skipped, as Claude Code does.
 * Only names are looked up; no file is opened. A symlink counts even when its target is gone: the name is taken.
 * @param {string} projectDir
 * @param {string} homeDir
 * @param {Io} [io]
 * @returns {string[]}
 */
export function listInstructionFiles(projectDir, homeDir, io = defaultIo) {
  const project = path.resolve(projectDir);
  const home = path.resolve(homeDir);
  /** @param {string} abs @returns {boolean} */
  const taken = (abs) => {
    try {
      if (io.existsSync(abs)) return true;
      const dir = path.dirname(abs);
      return io.existsSync(dir) && io.readdirSync(dir).map(String).includes(path.basename(abs));
    } catch {
      return false;
    }
  };
  /** @type {string[]} */
  const out = [];
  for (let dir = project; dir !== path.dirname(dir); dir = path.dirname(dir)) {
    for (const rel of INSTRUCTION_FILES) {
      if (dir === home && rel === `.claude/${CLAUDE_MD_FILE}`) continue;
      const abs = path.join(dir, rel);
      if (taken(abs)) out.push(dir === project ? rel : abs);
    }
  }
  return out;
}

/**
 * Lists `.claude/agents/*.md` as relative POSIX paths (sorted).
 * @param {string} projectDir
 * @param {Io} [io]
 * @returns {string[]}
 */
export function listAgentPaths(projectDir, io = defaultIo) {
  const dir = path.join(projectDir, PATHS.agents);
  return listNames(dir, io)
    .filter((n) => n.endsWith('.md') && isFile(path.join(dir, n), io))
    .map((n) => `${PATHS.agents}/${n}`);
}

/**
 * Lists `.claude/skills/*\/SKILL.md` as relative POSIX paths (sorted).
 * @param {string} projectDir
 * @param {Io} [io]
 * @returns {string[]}
 */
export function listSkillPaths(projectDir, io = defaultIo) {
  const dir = path.join(projectDir, PATHS.skills);
  return listNames(dir, io)
    .filter((n) => isFile(path.join(dir, n, 'SKILL.md'), io))
    .map((n) => `${PATHS.skills}/${n}/SKILL.md`);
}

// Subfolder depth scanned under a commands folder (commands/a/b/c.md). Deeper trees are unusual and not worth the scan.
const COMMAND_SCAN_MAX_DEPTH = 3;

/**
 * Lists command files (`*.md`) under a `.claude/commands` folder, subfolders included, as sorted POSIX paths relative to it.
 * Why subfolders: Claude Code names a command after its file name only (a subfolder just groups it), so
 * `frontend/deploy.md` defines `/deploy` too. Symlinked folders are not followed (avoids loops); a missing or unreadable
 * folder gives an empty list instead of an error.
 * @param {string} commandsDir absolute path of the commands folder
 * @param {Io} [io]
 * @returns {string[]}
 */
export function listCommandFiles(commandsDir, io = defaultIo) {
  /** @type {string[]} */
  const found = [];
  /** @param {string} rel @param {number} depth */
  const walk = (rel, depth) => {
    /** @type {import('node:fs').Dirent[]} */
    let entries;
    try {
      entries = /** @type {import('node:fs').Dirent[]} */ (io.readdirSync(path.join(commandsDir, rel), { withFileTypes: true }));
    } catch {
      return;
    }
    for (const e of entries) {
      const childRel = rel === '' ? e.name : `${rel}/${e.name}`;
      if (e.isDirectory()) {
        if (depth < COMMAND_SCAN_MAX_DEPTH) walk(childRel, depth + 1);
      } else if (e.name.endsWith('.md') && isFile(path.join(commandsDir, childRel), io)) {
        found.push(childRel);
      }
    }
  };
  walk('', 0);
  return found.sort();
}

/**
 * The command name a command file defines: its file name without `.md` (`frontend/deploy.md` -> `deploy`).
 * @param {string} rel
 * @returns {string}
 */
export function commandNameOf(rel) {
  return path.posix.basename(rel, '.md');
}

/**
 * Normalizes line endings to LF (including CRLF and lone CR).
 * Why: normalize before hashing so editor/OS line-ending differences are not mistaken for "user edits".
 * @param {string} text
 * @returns {string}
 */
export function normalizeEol(text) {
  return text.replace(/\r\n?/g, '\n');
}

/**
 * sha256 hex after normalizing line endings.
 * @param {string} text
 * @returns {string}
 */
export function hashContent(text) {
  return createHash('sha256').update(normalizeEol(text), 'utf8').digest('hex');
}
