// @ts-check
// Status collection: a read-only snapshot of what already exists in a project, printed as JSON for Claude to read.
// Safety: this module never reads env-file contents (it only lists their relative paths) and never throws on malformed files.
import path from 'node:path';
import { PATHS } from './constants.mjs';
import { commandNameOf, defaultIo, listAgentPaths, listCommandFiles, listSkillPaths, readTextOrNull } from './fsutil.mjs';
import { parseFrontmatter } from './frontmatter.mjs';
import { readRecords, ownedPaths } from './records.mjs';
import { readEnvProtection } from './settings.mjs';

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
    issues.push({ level: 'warning', code: 'STATUS_UNREADABLE', path: rel, message: `The file could not be read: ${rel}` });
    return entry;
  }
  try {
    const name = parseFrontmatter(text).data.name;
    if (typeof name === 'string' && name !== '') entry.name = name;
  } catch (e) {
    const reason = e instanceof Error ? e.message : String(e);
    issues.push({ level: 'warning', code: 'STATUS_FRONTMATTER', path: rel, message: `The frontmatter could not be parsed (${reason}): ${rel}` });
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
 * Checks settings.json for the env deny rules. Missing file: parseable, not installed. Broken JSON: not parseable.
 * @param {string} projectDir
 * @param {Io} io
 * @returns {{ installed: boolean, settingsParseable: boolean }}
 */
function checkProtection(projectDir, io) {
  return readEnvProtection(readTextOrNull(path.join(projectDir, PATHS.settings), io));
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
    issues.push({
      level: 'warning', code: 'STATUS_RECORD_SHAPE', path: `${PATHS.kit}/${harness}.json`,
      message: `The install record of '${harness}' has a blueprint.${key} that is not a list, so it was ignored.`,
    });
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
    protection: checkProtection(projectDir, io),
    signals: {
      envFiles: scanEnvFiles(projectDir, io),
      hasPackageJson: exists('package.json'),
      hasGit: exists('.git'),
      hasClaudeMd: exists('CLAUDE.md'),
    },
    issues,
  };
}
