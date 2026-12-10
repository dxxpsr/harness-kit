// @ts-check
// Reading and building harness install records (.claude/harness-kit/*.json). Records are the basis for detecting conflicts, user edits, and ownership.
import path from 'node:path';
import { PATHS, SCHEMA_VERSION } from './constants.mjs';
import { defaultIo, hashContent } from './fsutil.mjs';

/** @typedef {import('./types.mjs').Io} Io */
/** @typedef {import('./types.mjs').Issue} Issue */
/** @typedef {import('./types.mjs').Blueprint} Blueprint */
/** @typedef {import('./types.mjs').RenderedFile} RenderedFile */
/** @typedef {import('./types.mjs').SettingsAdditions} SettingsAdditions */
/** @typedef {import('./types.mjs').FileRecord} FileRecord */
/** @typedef {import('./types.mjs').HarnessRecord} HarnessRecord */
/** @typedef {import('./types.mjs').ProjectRecord} ProjectRecord */
/** @typedef {import('./types.mjs').ScriptUser} ScriptUser */

const PROJECT_RECORD_FILE = '_project.json';

/**
 * Relative path of a harness record.
 * @param {string} name
 * @returns {string}
 */
export function harnessRecordPath(name) {
  return `${PATHS.kit}/${name}.json`;
}

/** @param {unknown} v @returns {v is Record<string, unknown>} */
const isObject = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);

/** @param {unknown} files @returns {boolean} */
function isFileRecordList(files) {
  return Array.isArray(files) && files.every((f) => isObject(f) && typeof f.path === 'string' && typeof f.sha256 === 'string' && typeof f.kind === 'string');
}

/**
 * Whether `scriptUsers` has the shape `{ [scriptPath]: string[] }`.
 * @param {unknown} v
 * @returns {v is Record<string, string[]>}
 */
function isScriptUsers(v) {
  return isObject(v) && Object.values(v).every((names) => Array.isArray(names) && names.every((n) => typeof n === 'string'));
}

/**
 * @param {string} relPath
 * @param {string} reason
 * @returns {Issue}
 */
function parseIssue(relPath, reason) {
  return { level: 'error', code: 'RECORD_PARSE', path: relPath, message: `The install record could not be parsed (${reason}): ${relPath}` };
}

/**
 * Reads all install records. Records that cannot be parsed do not throw; they are collected as RECORD_PARSE issues.
 * Why: even if one record is broken, checking and removing the other harnesses must still work.
 * @param {string} projectDir
 * @param {Io} [io]
 * @returns {{ harnesses: Map<string, HarnessRecord>, project: ProjectRecord | null, issues: Issue[] }}
 */
export function readRecords(projectDir, io = defaultIo) {
  /** @type {Map<string, HarnessRecord>} */
  const harnesses = new Map();
  /** @type {ProjectRecord | null} */
  let project = null;
  /** @type {Issue[]} */
  const issues = [];
  const dir = path.join(projectDir, PATHS.kit);

  /** @type {string[]} */
  let names = [];
  try {
    if (io.existsSync(dir)) names = io.readdirSync(dir).map(String).sort();
  } catch {
    issues.push(parseIssue(PATHS.kit, 'folder unreadable'));
    return { harnesses, project, issues };
  }

  for (const file of names) {
    // The drafts folder and anything that is not .json are not records.
    if (!file.endsWith('.json')) continue;
    const rel = `${PATHS.kit}/${file}`;
    let data;
    try {
      if (!io.statSync(path.join(dir, file)).isFile()) continue;
      data = JSON.parse(/** @type {string} */ (io.readFileSync(path.join(dir, file), 'utf8')));
    } catch {
      issues.push(parseIssue(rel, 'JSON error'));
      continue;
    }
    if (!isObject(data) || data.schemaVersion !== SCHEMA_VERSION || !isFileRecordList(data.files)) {
      issues.push(parseIssue(rel, 'format mismatch'));
      continue;
    }
    if (file === PROJECT_RECORD_FILE) {
      if (!isObject(data.envProtection)) { issues.push(parseIssue(rel, 'envProtection missing')); continue; }
      // Optional (records written before shared harness scripts have none), but a malformed one cannot be merged safely.
      if (data.scriptUsers !== undefined && !isScriptUsers(data.scriptUsers)) { issues.push(parseIssue(rel, 'scriptUsers malformed')); continue; }
      project = /** @type {ProjectRecord} */ (/** @type {unknown} */ (data));
    } else {
      if (typeof data.name !== 'string' || data.name === '') { issues.push(parseIssue(rel, 'name missing')); continue; }
      harnesses.set(data.name, /** @type {HarnessRecord} */ (/** @type {unknown} */ (data)));
    }
  }
  return { harnesses, project, issues };
}

/**
 * @param {RenderedFile} f
 * @returns {FileRecord}
 */
const toFileRecord = (f) => ({ path: f.path, kind: f.kind, sha256: hashContent(f.content) });

/**
 * Builds a harness record. Only files whose owner is harness are included (project-owned files belong to the project record).
 * @param {Blueprint} bp
 * @param {RenderedFile[]} files
 * @param {{ now: string, kitVersion: string }} meta
 * @returns {HarnessRecord}
 */
export function buildHarnessRecord(bp, files, meta) {
  return {
    schemaVersion: 1,
    kitVersion: meta.kitVersion,
    name: bp.name,
    kind: bp.kind,
    createdAt: meta.now,
    updatedAt: meta.now,
    request: bp.goal.request,
    blueprint: bp,
    files: files.filter((f) => f.owner === 'harness').map(toFileRecord),
  };
}

/**
 * Merges the script users: the previous map plus each user's harness for each of its `scriptPaths`. Paths and names are
 * sorted and unique so the record text is stable; a path left with no user is dropped.
 * @param {Record<string, string[]> | undefined} prev
 * @param {ScriptUser[]} users
 * @returns {Record<string, string[]>}
 */
function mergeScriptUsers(prev, users) {
  /** @type {Map<string, Set<string>>} */
  const merged = new Map();
  for (const [p, names] of Object.entries(prev ?? {})) merged.set(p, new Set(names));
  for (const { harness, scriptPaths } of users) {
    if (typeof harness !== 'string' || harness === '') continue;
    for (const p of scriptPaths) {
      const names = merged.get(p) ?? new Set();
      names.add(harness);
      merged.set(p, names);
    }
  }
  /** @type {Record<string, string[]>} */
  const out = {};
  for (const p of [...merged.keys()].sort()) {
    const names = [...(merged.get(p) ?? [])].sort();
    if (names.length > 0) out[p] = names;
  }
  return out;
}

/**
 * Builds the project record. It merges with the previous record by path, and the new hash wins.
 * Protection that was previously enabled is kept even if the additions are empty (protection outlives the harness).
 * Each of `meta.users` (one per harness of the plan: a pair has two) is added as a user of every one of its
 * `scriptPaths`, including scripts that are skipped this time (the harness's hooks still run the file on disk).
 * @param {ProjectRecord | null} prev
 * @param {RenderedFile[]} files
 * @param {SettingsAdditions} additions
 * @param {{ kitVersion: string, users?: ScriptUser[] }} meta
 * @returns {ProjectRecord}
 */
export function buildProjectRecord(prev, files, additions, meta) {
  /** @type {Map<string, FileRecord>} */
  const merged = new Map((prev?.files ?? []).map((f) => [f.path, f]));
  for (const f of files) if (f.owner === 'project') merged.set(f.path, toFileRecord(f));

  const hasAdditions = additions.denyRules.length > 0;
  /** @type {ProjectRecord['envProtection']} */
  const envProtection = hasAdditions
    ? {
        enabled: true,
        denyRules: [...additions.denyRules],
        hookEvent: additions.hooks.some((h) => h.event === 'PreToolUse') ? 'PreToolUse' : null,
      }
    : prev?.envProtection.enabled
      ? { ...prev.envProtection }
      : { enabled: false, denyRules: [], hookEvent: null };

  /** @type {ProjectRecord} */
  const record = { schemaVersion: 1, kitVersion: meta.kitVersion, envProtection, files: [...merged.values()] };
  const scriptUsers = mergeScriptUsers(prev?.scriptUsers, meta.users ?? []);
  // Omitted when empty, so a project with protection only keeps the same record text as before.
  if (Object.keys(scriptUsers).length > 0) record.scriptUsers = scriptUsers;
  return record;
}

/**
 * The owner and hash of every recorded file path.
 * @param {Map<string, HarnessRecord>} harnesses
 * @param {ProjectRecord | null} project
 * @returns {Map<string, { owner: 'harness' | 'project', harness?: string, sha256: string }>}
 */
export function ownedPaths(harnesses, project) {
  /** @type {Map<string, { owner: 'harness' | 'project', harness?: string, sha256: string }>} */
  const result = new Map();
  for (const [name, rec] of harnesses) {
    for (const f of rec.files) result.set(f.path, { owner: 'harness', harness: name, sha256: f.sha256 });
  }
  // Project ownership takes precedence for the same path (the shared protection script).
  for (const f of project?.files ?? []) result.set(f.path, { owner: 'project', sha256: f.sha256 });
  return result;
}
