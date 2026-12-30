// @ts-check
// Reading and building harness install records (.claude/harness-kit/*.json). Records are the basis for detecting conflicts, user edits, and ownership.
import path from 'node:path';
import { PATHS, PROTECTION_LEVELS, SCHEMA_VERSION } from './constants.mjs';
import { defaultIo, hashContent } from './fsutil.mjs';
import { issueAt } from './messages.mjs';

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
  return Array.isArray(files) && files.every((f) => isObject(f) && typeof f.path === 'string' && typeof f.sha256 === 'string'
    && typeof f.kind === 'string' && (f.renderedSha256 === undefined || typeof f.renderedSha256 === 'string'));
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
 * A RECORD_PARSE issue. Each key says why the record could not be read (`issue.RECORD_PARSE.<why>`).
 * @param {string} relPath
 * @param {string} key
 * @returns {Issue}
 */
function parseIssue(relPath, key) {
  return issueAt('error', 'RECORD_PARSE', relPath, key, { path: relPath });
}

/**
 * Brings a parsed record of a known older schemaVersion to the current one. Version 1 is the current version, so this is
 * the identity today; a later version adds one step per version here, so records written by an older kit keep working.
 * Optional additions (such as a file entry's `renderedSha256`) do not bump the version.
 * The caller checks the version first: a version newer than this kit is RECORD_TOO_NEW, anything else unknown RECORD_PARSE.
 * @param {Record<string, unknown>} data a parsed record whose schemaVersion this kit knows
 * @returns {Record<string, unknown>}
 */
export function migrateRecord(data) {
  return data;
}

/**
 * Whether a record's schemaVersion is newer than this kit knows. Why separate from "format mismatch": such a record is
 * fine, this plugin is just too old to read it, and the fix is to update the plugin, not to touch the record.
 * @param {unknown} version
 * @returns {boolean}
 */
const isNewerVersion = (version) => typeof version === 'number' && Number.isInteger(version) && version > SCHEMA_VERSION;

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
    issues.push(parseIssue(PATHS.kit, 'issue.RECORD_PARSE.folderUnreadable'));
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
      issues.push(parseIssue(rel, 'issue.RECORD_PARSE.jsonError'));
      continue;
    }
    if (isObject(data) && isNewerVersion(data.schemaVersion)) {
      issues.push(issueAt('error', 'RECORD_TOO_NEW', rel, 'issue.RECORD_TOO_NEW', { version: String(data.schemaVersion), known: SCHEMA_VERSION, path: rel }));
      continue;
    }
    if (!isObject(data) || data.schemaVersion !== SCHEMA_VERSION) {
      issues.push(parseIssue(rel, 'issue.RECORD_PARSE.format'));
      continue;
    }
    data = migrateRecord(data);
    if (!isFileRecordList(data.files)) {
      issues.push(parseIssue(rel, 'issue.RECORD_PARSE.format'));
      continue;
    }
    if (file === PROJECT_RECORD_FILE) {
      if (!isObject(data.envProtection)) { issues.push(parseIssue(rel, 'issue.RECORD_PARSE.envProtection')); continue; }
      // Optional (set by `plan --protection`), but an unknown level cannot be followed, so the record is not read at all.
      const { choice } = data.envProtection;
      if (choice !== undefined && !PROTECTION_LEVELS.includes(/** @type {string} */ (choice))) { issues.push(parseIssue(rel, 'issue.RECORD_PARSE.choice')); continue; }
      // Optional (records written before shared harness scripts have none), but a malformed one cannot be merged safely.
      if (data.scriptUsers !== undefined && !isScriptUsers(data.scriptUsers)) { issues.push(parseIssue(rel, 'issue.RECORD_PARSE.scriptUsers')); continue; }
      project = /** @type {ProjectRecord} */ (/** @type {unknown} */ (data));
    } else {
      if (typeof data.name !== 'string' || data.name === '') { issues.push(parseIssue(rel, 'issue.RECORD_PARSE.name')); continue; }
      harnesses.set(data.name, /** @type {HarnessRecord} */ (/** @type {unknown} */ (data)));
    }
  }
  return { harnesses, project, issues };
}

/**
 * @param {RenderedFile} f
 * @returns {FileRecord}
 */
export const toFileRecord = (f) => ({ path: f.path, kind: f.kind, sha256: hashContent(f.content) });

/**
 * The blueprint as a record stores it: without `overrides`, `claudeMd` and `worktreeInclude`. Why: an override is bound to the hash of one file at one
 * moment, so stored it would be stale the next time; the record keeps what it wrote in `renderedSha256` instead, and the
 * stored blueprint stays the clean starting point of the next edit (`show`). `claudeMd` and `worktreeInclude`
 * each create a file once, which is the user's from then on, so the next edit must not ask for it again.
 * @param {Blueprint} bp
 * @returns {Blueprint}
 */
function storedBlueprintOf(bp) {
  if (!('overrides' in bp) && !('claudeMd' in bp) && !('worktreeInclude' in bp)) return bp;
  const { overrides: _overrides, claudeMd: _claudeMd, worktreeInclude: _worktreeInclude, ...rest } = bp;
  return rest;
}

/**
 * Builds a harness record. Only files whose owner is harness are included (project-owned files belong to the project record).
 * For an edit, `meta.prev` is the harness's current record: its `createdAt` and original `request` are kept and only
 * `updatedAt` is set to `meta.now`. `meta.fileRecords`, when given, are the file entries the edit plan decided (the
 * decision table keeps a user-edited file's entry, and an override's entry carries `renderedSha256`); `files` is then
 * not used. The stored blueprint never has `overrides`, `claudeMd` or `worktreeInclude`.
 * @param {Blueprint} bp
 * @param {RenderedFile[]} files
 * @param {{ now: string, kitVersion: string, prev?: HarnessRecord | null, fileRecords?: FileRecord[] }} meta
 * @returns {HarnessRecord}
 */
export function buildHarnessRecord(bp, files, meta) {
  const prev = meta.prev ?? null;
  return {
    schemaVersion: 1,
    kitVersion: meta.kitVersion,
    name: bp.name,
    kind: bp.kind,
    // A record is user-editable JSON, so a previous value is kept only when it has the right type.
    createdAt: prev !== null && typeof prev.createdAt === 'string' ? prev.createdAt : meta.now,
    updatedAt: meta.now,
    request: prev !== null && typeof prev.request === 'string' ? prev.request : bp.goal.request,
    blueprint: storedBlueprintOf(bp),
    files: meta.fileRecords ? meta.fileRecords.map((f) => ({ ...f })) : files.filter((f) => f.owner === 'harness').map(toFileRecord),
  };
}

/**
 * Merges the script users: the previous map plus each user's harness for each of its `scriptPaths`. Paths and names are
 * sorted and unique so the record text is stable; a path left with no user is dropped. The harnesses named in `rebuilt`
 * are first removed from every previous list, so an edited harness is listed exactly for the scripts it uses now.
 * @param {Record<string, string[]> | undefined} prev
 * @param {ScriptUser[]} users
 * @param {Set<string>} [rebuilt]
 * @returns {Record<string, string[]>}
 */
export function mergeScriptUsers(prev, users, rebuilt = new Set()) {
  /** @type {Map<string, Set<string>>} */
  const merged = new Map();
  for (const [p, names] of Object.entries(prev ?? {})) merged.set(p, new Set(names.filter((n) => !rebuilt.has(n))));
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
 * Edit plans only: `meta.rebuiltUsers` names the harnesses whose previous script uses are replaced by `meta.users`
 * (see mergeScriptUsers), and `meta.dropFiles` the paths removed from `files` (hook scripts the plan deletes, or that
 * no harness uses and are already gone).
 * @param {ProjectRecord | null} prev
 * @param {RenderedFile[]} files
 * @param {SettingsAdditions} additions
 * @param {{ kitVersion: string, users?: ScriptUser[], rebuiltUsers?: string[], dropFiles?: string[] }} meta
 * @returns {ProjectRecord}
 */
export function buildProjectRecord(prev, files, additions, meta) {
  /** @type {Map<string, FileRecord>} */
  const merged = new Map((prev?.files ?? []).map((f) => [f.path, f]));
  // CLAUDE.md and .worktreeinclude are meant to be edited, so they are not recorded: validate would report every change.
  // Nor is the .gitignore beside the latter: the user may delete the whole worktrees folder.
  const unrecorded = ['claudemd', 'worktreeignore', 'worktreeinclude'];
  for (const f of files) if (f.owner === 'project' && !unrecorded.includes(f.kind)) merged.set(f.path, toFileRecord(f));
  for (const p of meta.dropFiles ?? []) merged.delete(p);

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

  // The level the user set (`plan --protection`) outlives every install and edit; only a protection plan changes it.
  const choice = prev?.envProtection.choice;
  if (choice !== undefined) envProtection.choice = choice;

  /** @type {ProjectRecord} */
  const record = { schemaVersion: 1, kitVersion: meta.kitVersion, envProtection, files: [...merged.values()] };
  const scriptUsers = mergeScriptUsers(prev?.scriptUsers, meta.users ?? [], new Set(meta.rebuiltUsers ?? []));
  // Omitted when empty, so a project with protection only keeps the same record text as before.
  if (Object.keys(scriptUsers).length > 0) record.scriptUsers = scriptUsers;
  return record;
}

/**
 * The protection choice an install or edit plan must keep: the level the user set with `plan --protection`
 * (`full`, `deny-only` or `off`), null when there is no record or no choice (the protection is then planned from the
 * blueprint as before). Why `full` too: once the user has set the protection, an install must not add entries of its
 * own, for example a second env-guard hook for other exceptions that a later `--protection` change could not find.
 * @param {ProjectRecord | null} project
 * @returns {import('./types.mjs').ProtectionLevel | null}
 */
export function keptProtectionChoice(project) {
  const choice = project?.envProtection.choice;
  return choice === 'full' || choice === 'deny-only' || choice === 'off' ? choice : null;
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
