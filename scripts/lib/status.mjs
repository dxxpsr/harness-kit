// @ts-check
// Status collection: a read-only snapshot of what already exists in a project, printed as JSON for Claude to read.
// Safety: this module never reads env-file contents (it only lists their relative paths) and never throws on malformed files.
import path from 'node:path';
import { PATHS, ROOT_WORKTREE_INCLUDE_FILE, WORKTREE_INCLUDE_FILE } from './constants.mjs';
import { commandNameOf, defaultIo, listAgentPaths, listCommandFiles, listInstructionFiles, listSkillPaths, readTextOrNull } from './fsutil.mjs';
import { parseFrontmatter } from './frontmatter.mjs';
import { keptProtectionChoice, readRecords, ownedPaths } from './records.mjs';
import { recordedProtection } from './protection.mjs';
import { recordLinksOf } from './links.mjs';
import { readEnvProtection } from './settings.mjs';
import { detectTooling } from './tooling.mjs';
import { listIgnoredFiles } from './ignored.mjs';
import { issueAt } from './messages.mjs';

/** @typedef {import('./types.mjs').Io} Io */
/** @typedef {import('./types.mjs').Issue} Issue */
/** @typedef {import('./types.mjs').StatusReport} StatusReport */
/** @typedef {StatusReport['agents'][number]} StatusEntry */

// Folders never worth scanning (huge or generated); skipping them also keeps the scan fast.
const ENV_SCAN_SKIP = new Set(['node_modules', '.git', 'dist', 'build', '.venv', 'vendor']);
const ENV_SCAN_MAX_DEPTH = 4;
const ENV_FILES_MAX = 50;

/** @param {string} name @returns {boolean} */
const isEnvFileName = (name) => name === '.env' || name === '.envrc' || name.startsWith('.env.');

// Project-type signals. When the user asks for a team without a goal, the skill suggests teams from these.
// Only fixed names at the project root are checked, so the scan is cheap and can never touch an env file.
// `scan` reuses the list to put manifests first among its candidate files.
export const MANIFEST_FILES = [
  'package.json', 'pyproject.toml', 'requirements.txt', 'setup.py', 'go.mod', 'Cargo.toml', 'pom.xml',
  'build.gradle', 'build.gradle.kts', 'Gemfile', 'composer.json', 'Makefile', 'Dockerfile',
  'docker-compose.yml', 'compose.yaml',
];
const SIGNAL_FOLDERS = ['src', 'lib', 'app', 'apps', 'packages', 'tests', 'test', '__tests__', 'spec', 'docs', 'scripts', '.github/workflows'];

/**
 * The names from `candidates` that exist under projectDir as the given kind, sorted.
 * @param {string} projectDir
 * @param {string[]} candidates
 * @param {'file' | 'dir'} kind
 * @param {Io} io
 * @returns {string[]}
 */
function existingOf(projectDir, candidates, kind, io) {
  return candidates.filter((rel) => {
    try {
      const st = io.statSync(path.join(projectDir, rel));
      return kind === 'file' ? st.isFile() : st.isDirectory();
    } catch {
      return false; // missing or unreadable: not a signal
    }
  }).sort();
}

/**
 * The script NAMES of package.json (`test`, `lint`, ...), sorted. Never the commands themselves.
 * Why: a script command can hold a token (`TOKEN=... ./deploy.sh`), and only the names are needed to suggest a team.
 * A missing or malformed package.json gives an empty list rather than an error.
 * @param {string} projectDir
 * @param {Io} io
 * @returns {string[]}
 */
function readPackageScriptNames(projectDir, io) {
  const text = readTextOrNull(path.join(projectDir, 'package.json'), io);
  if (text === null) return [];
  try {
    const pkg = JSON.parse(text);
    return isObject(pkg) && isObject(pkg.scripts) ? Object.keys(pkg.scripts).sort() : [];
  } catch {
    return [];
  }
}

/**
 * Finds env files by NAME only. File contents are never opened.
 * Why: Claude needs to know secrets exist so it can protect them, but must never see their values.
 * Symlinked directories are not followed (avoids loops and escaping the project).
 * @param {string} projectDir
 * @param {Io} io
 * @returns {string[]}
 */
function scanEnvFiles(projectDir, io) {
  /** @type {string[]} */
  const found = [];
  /** @param {string} rel @param {number} depth */
  const walk = (rel, depth) => {
    if (found.length >= ENV_FILES_MAX) return;
    /** @type {import('node:fs').Dirent[]} */
    let entries;
    try {
      entries = /** @type {import('node:fs').Dirent[]} */ (io.readdirSync(path.join(projectDir, rel), { withFileTypes: true }));
    } catch {
      return; // unreadable folder: skip it rather than fail the whole report
    }
    entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    for (const e of entries) {
      if (found.length >= ENV_FILES_MAX) return;
      const childRel = rel === '' ? e.name : `${rel}/${e.name}`;
      if (e.isDirectory()) {
        if (depth < ENV_SCAN_MAX_DEPTH && !ENV_SCAN_SKIP.has(e.name)) walk(childRel, depth + 1);
      } else if (isEnvFileName(e.name)) {
        found.push(childRel);
      }
    }
  };
  walk('', 0);
  return found;
}

/**
 * Builds the entry for one agent or skill file. A file whose frontmatter cannot be parsed gets name null plus a warning.
 * @param {string} projectDir
 * @param {string} rel
 * @param {ReturnType<typeof ownedPaths>} owned
 * @param {Issue[]} issues
 * @param {Io} io
 * @returns {StatusEntry}
 */
function describeFile(projectDir, rel, owned, issues, io) {
  const own = owned.get(rel);
  /** @type {StatusEntry} */
  const entry = { name: null, path: rel, owner: own ? own.owner : null };
  if (own?.harness) entry.harness = own.harness;
  const text = readTextOrNull(path.join(projectDir, rel), io);
  if (text === null) {
    issues.push(issueAt('warning', 'STATUS_UNREADABLE', rel, 'issue.STATUS_UNREADABLE', { path: rel }));
    return entry;
  }
  try {
    const name = parseFrontmatter(text).data.name;
    if (typeof name === 'string' && name !== '') entry.name = name;
  } catch (e) {
    const reason = e instanceof Error ? e.message : String(e);
    issues.push(issueAt('warning', 'STATUS_FRONTMATTER', rel, 'issue.STATUS_FRONTMATTER', { error: reason, path: rel }));
  }
  return entry;
}

/**
 * Directory names under <homeDir>/.claude/skills that contain SKILL.md.
 * Why: a personal skill with the same name as a new entry command would shadow it, so the design step must know them.
 * @param {string} homeDir
 * @param {Io} io
 * @returns {string[]}
 */
function listPersonalSkills(homeDir, io) {
  const dir = path.join(homeDir, PATHS.skills);
  try {
    if (!io.existsSync(dir)) return [];
    return io.readdirSync(dir).map(String).sort().filter((n) => {
      try { return io.statSync(path.join(dir, n, 'SKILL.md')).isFile(); } catch { return false; }
    });
  } catch {
    return [];
  }
}

/**
 * The protection part of the report. `installed` and `settingsParseable` come from settings.json (missing file:
 * parseable, not installed; broken JSON: not parseable). `level` is what harness-kit installed according to the project
 * record, read exactly as a protection plan reads its current level (recordedProtection), so the level status reports
 * is the `<current>` of the next `Protection plan  (<current> ⇒ <target>)` preview; `choice` is the level the user set
 * with `plan --protection`, or null.
 * Why from the record and not from settings.json: deny rules the user added by hand are theirs (`installed` still shows
 * them), and a protection plan only ever removes what harness-kit recorded.
 * @param {string} projectDir
 * @param {import('./types.mjs').ProjectRecord | null} project the project record (null when missing or unreadable)
 * @param {Io} io
 * @returns {StatusReport['protection']}
 */
function checkProtection(projectDir, project, io) {
  const settings = readEnvProtection(readTextOrNull(path.join(projectDir, PATHS.settings), io));
  return { ...settings, level: recordedProtection(project).level, choice: keptProtectionChoice(project) };
}

/**
 * Unique, sorted command names defined under `<baseDir>/.claude/commands`.
 * @param {string} baseDir project root or home directory
 * @param {Io} io
 * @returns {string[]}
 */
function listCommandNames(baseDir, io) {
  return [...new Set(listCommandFiles(path.join(baseDir, '.claude', 'commands'), io).map(commandNameOf))].sort();
}

/** @param {unknown} v @returns {v is Record<string, unknown>} */
const isObject = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);

/**
 * Reads `blueprint[key]` of a harness record as a list of strings taken from `field` of each item.
 * A record is user-editable JSON, so a non-array value gives an issue instead of a crash.
 * @param {string} harness
 * @param {unknown} blueprint
 * @param {'roles' | 'hooks'} key
 * @param {'id' | 'recipe'} field
 * @param {Issue[]} issues
 * @returns {string[]}
 */
function recordList(harness, blueprint, key, field, issues) {
  const value = isObject(blueprint) ? blueprint[key] : undefined;
  if (value === undefined) return [];
  if (!Array.isArray(value)) {
    issues.push(issueAt('warning', 'STATUS_RECORD_SHAPE', `${PATHS.kit}/${harness}.json`, 'issue.STATUS_RECORD_SHAPE', { name: harness, key }));
    return [];
  }
  return value.map((item) => (isObject(item) ? item[field] : undefined)).filter((v) => typeof v === 'string');
}

/**
 * Collects the status report. Never throws on malformed user files.
 * @param {string} projectDir
 * @param {string} homeDir
 * @param {{ kitVersion: string, io?: Io }} opts
 * @returns {StatusReport}
 */
export function collectStatus(projectDir, homeDir, opts) {
  const io = opts.io ?? defaultIo;
  const rec = readRecords(projectDir, io);
  /** @type {Issue[]} */
  const issues = [...rec.issues];
  const owned = ownedPaths(rec.harnesses, rec.project);

  const agents = listAgentPaths(projectDir, io).map((p) => describeFile(projectDir, p, owned, issues, io));
  const skills = listSkillPaths(projectDir, io).map((p) => describeFile(projectDir, p, owned, issues, io));

  const harnesses = [...rec.harnesses.values()].map((h) => ({
    name: h.name,
    kind: h.kind,
    roles: recordList(h.name, h.blueprint, 'roles', 'id', issues),
    hooks: recordList(h.name, h.blueprint, 'hooks', 'recipe', issues),
    // Which harness it builds from or feeds; null for an unlinked harness or malformed link data.
    links: recordLinksOf(h.blueprint),
  }));

  const exists = (/** @type {string} */ rel) => { try { return io.existsSync(path.join(projectDir, rel)); } catch { return false; } };

  return {
    kitVersion: opts.kitVersion,
    projectDir,
    agents,
    skills,
    commands: { project: listCommandNames(projectDir, io), personal: listCommandNames(homeDir, io) },
    personalSkills: listPersonalSkills(homeDir, io),
    harnesses,
    protection: checkProtection(projectDir, rec.project, io),
    signals: {
      envFiles: scanEnvFiles(projectDir, io),
      hasPackageJson: exists('package.json'),
      hasGit: exists('.git'),
      instructionFiles: listInstructionFiles(projectDir, homeDir, io),
      manifests: existingOf(projectDir, MANIFEST_FILES, 'file', io),
      folders: existingOf(projectDir, SIGNAL_FOLDERS, 'dir', io),
      packageScripts: readPackageScriptNames(projectDir, io),
      tooling: detectTooling(projectDir, io),
      ignoredFiles: listIgnoredFiles(projectDir),
      hasWorktreeInclude: exists(WORKTREE_INCLUDE_FILE) || exists(ROOT_WORKTREE_INCLUDE_FILE),
    },
    issues,
  };
}
