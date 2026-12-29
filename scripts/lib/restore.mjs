// @ts-check
// Restore plans (`plan --restore <backup>`): one backed-up change undone through the same plan, preview, approval code
// and apply as any other change.
// Every edit, removal and protection change backs up first: `.claude/harness-kit/backups/<stamp>/` holds a copy of each
// file it replaced or deleted (at its project path without the leading `.claude/`), and its backup.json lists the paths
// it replaced, deleted and created, with `after`: the hash of every file it wrote. The restore plan
// - puts back every file the change replaced (`update`, or `same` when it is already as it was) or deleted (`new`);
// - removes every file the change created (`delete`, to the new backup; no entry when it is gone already);
// - refuses every file that changed after that change (`conflict`, RESTORE_CHANGED_SINCE): a written file whose hash is
//   no longer its `after` hash (or that is gone), or a deleted path that holds a file again. Restoring it would lose the
//   newer change, so nothing is restored until the later changes are undone first (newest first) or the file is put
//   back by hand;
// - leaves a file written once (WRITTEN_ONCE_FILES: `.work/.gitignore`, `CLAUDE.md`) where it is: it is the user's since
//   the change created it, so it is neither deleted nor a reason to refuse the rest.
// The install records and settings.json come back like any other listed file (the change backed them up when it
// replaced them). The plan is an edit plan, so apply backs up what the restore replaces and deletes: a restore can be
// restored in turn.
// Why a module of its own: this plan has no blueprint. Its input is a backup folder, which anyone can change, so every
// path, hash and copy in it is checked before it is used, and a backup that does not pass is refused as a whole.
// For the same reason the content a restore writes goes through the checks an install or edit plan runs on what it
// renders (validateFiles for agent and skill files; for settings.json, no hook but harness-kit's own env-guard hook is
// added), and the preview shows every line it writes (see formatRestorePreview): a backup copy changed by hand can
// neither bring back a hook harness-kit has not vetted nor write anything the user did not see.
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { PATHS, WRITTEN_ONCE_FILES } from './constants.mjs';
import { BACKUP_MANIFEST, BACKUPS_DIR, backupPathOf } from './apply.mjs';
import { defaultIo, hashContent, listSkillPaths, normalizeEol, readTextOrNull, resolveInProject } from './fsutil.mjs';
import { buildHookGroup, loadRecipes } from './recipes.mjs';
import { readEnvProtection } from './settings.mjs';
import { validateFiles } from './validate.mjs';
import { issueAt, reasonOf } from './messages.mjs';

/** @typedef {import('./types.mjs').Io} Io */
/** @typedef {import('./types.mjs').Issue} Issue */
/** @typedef {import('./types.mjs').FileKind} FileKind */
/** @typedef {import('./types.mjs').PlanEntry} PlanEntry */
/** @typedef {import('./types.mjs').PlanResult} PlanResult */
/** @typedef {import('./types.mjs').Recipe} Recipe */

/**
 * What a backup.json says about its change, once checked: the apply time, the paths in each list, and the hash of every
 * file the change wrote. `writtenOnce` holds the created files a restore leaves alone (they are not in `created`).
 * @typedef {{ at: string, replaced: string[], deleted: string[], created: string[], writtenOnce: string[], after: Record<string, string> }} BackupManifest
 */

// The files harness-kit writes, and so the only ones a restore puts back or removes: agent files, the SKILL.md of skill
// folders, harness hook scripts, install records and settings.json. Why: backup.json can be changed by hand, and a path
// it lists must never make a restore write or delete any other file (no other folder, no `..`, no drafts or backups).
const RESTORABLE_PATH = new RegExp(
  '^\\.claude/(?:agents/[a-z0-9-]+\\.md|skills/[a-z0-9-]+/SKILL\\.md|skills/[a-z0-9-]+-sdd/sdd\\.mjs|hooks/harness-kit/[a-z0-9-]+\\.mjs'
  + '|harness-kit/(?:[a-z0-9-]+|_project)\\.json|settings\\.json)$',
);
const SKILL_PATH = /^\.claude\/skills\/([^/]+)\/SKILL\.md$/;
const AGENT_OR_SKILL_PATH = /^\.claude\/(?:agents\/[^/]+\.md|skills\/[^/]+\/SKILL\.md)$/;
const SHA256 = /^[0-9a-f]{64}$/;
const DIGEST_LENGTH = 12;
// The code a conflict of a restore plan carries: the preview prints it before the reason, in every language.
const CHANGED_SINCE = 'RESTORE_CHANGED_SINCE';
// The one hook harness-kit adds to settings.json (the Bash check of the project protection).
const ENV_GUARD = 'env-guard';
// How much of a refused hook group an issue message quotes, so a long hook does not flood the output (as validate does).
const HOOK_QUOTE_MAX = 120;
// The plugin's own recipes, for a caller that passes none. Why a default: the checks of what a restore writes must
// never be skipped because a caller left the recipes out.
const PLUGIN_RECIPES_DIR = fileURLToPath(new URL('../../recipes', import.meta.url));

/** @param {unknown} v @returns {v is Record<string, unknown>} */
const isObject = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);

/**
 * Whether `name` can be the name of a backup folder: one folder name, never a path. Why: `--restore` names a folder
 * inside the backups folder, and no value of it may reach any other folder.
 * @param {unknown} name
 * @returns {name is string}
 */
export function isBackupName(name) {
  return typeof name === 'string' && name !== '' && name !== '.' && !name.includes('..') && !/[/\\\0]/.test(name);
}

/**
 * The kind a restored file is written as, from its path (a path that passed RESTORABLE_PATH). It only orders the writes
 * and deletions the way apply orders an install (scripts and skills first, records and settings.json last; deletions
 * the other way round), so a skill folder whose name only ends like a playbook's is harmless.
 * @param {string} rel
 * @returns {{ kind: FileKind, owner: 'harness' | 'project' }}
 */
function kindOf(rel) {
  if (rel === PATHS.settings) return { kind: 'settings', owner: 'project' };
  if (rel === PATHS.projectRecord) return { kind: 'record', owner: 'project' };
  if (rel.startsWith(`${PATHS.kit}/`)) return { kind: 'record', owner: 'harness' };
  if (rel.startsWith(`${PATHS.hookScripts}/`)) return { kind: 'hook-script', owner: 'project' };
  if (rel.startsWith(`${PATHS.agents}/`)) return { kind: 'agent', owner: 'harness' };
  // The helper script of an execution harness, next to its method skill.
  if (rel.endsWith('-sdd/sdd.mjs')) return { kind: 'tool', owner: 'harness' };
  const name = SKILL_PATH.exec(rel)?.[1] ?? '';
  if (name.endsWith('-sdd')) return { kind: 'method', owner: 'harness' };
  if (name.endsWith('-playbook')) return { kind: 'playbook', owner: 'harness' };
  if (name.endsWith('-conventions')) return { kind: 'conventions', owner: 'harness' };
  return { kind: 'entry', owner: 'harness' };
}

/**
 * The backup folders of the project, sorted (the oldest first: the names start with the apply time). Never throws.
 * @param {string} projectDir
 * @param {Io} io
 * @returns {string[]}
 */
export function listBackups(projectDir, io = defaultIo) {
  try {
    const abs = resolveInProject(projectDir, BACKUPS_DIR);
    if (!io.existsSync(abs)) return [];
    return /** @type {string[]} */ (io.readdirSync(abs)).filter((name) => {
      try { return isBackupName(name) && io.statSync(path.join(abs, name)).isDirectory(); } catch { return false; }
    }).sort();
  } catch {
    return [];
  }
}

/**
 * Reads and checks a backup.json: an object with the apply time `at`, the lists `replaced`, `deleted` and `created`
 * (each path a file harness-kit writes, no path twice in all three) and `after`, a sha256 for every replaced and
 * created path. A backup without `after` was made before restores existed (RESTORE_UNSUPPORTED, noAfter).
 * The created files that are written once (WRITTEN_ONCE_FILES) are taken out of `created`; anywhere else such a path is
 * refused like any other foreign path, because harness-kit never replaces or deletes these files.
 * @param {string} text
 * @param {string} stamp
 * @param {string} manifestRel the project path of the backup.json (the path of its issues)
 * @returns {{ manifest: BackupManifest, issues: [] } | { manifest: null, issues: Issue[] }}
 */
function checkManifest(text, stamp, manifestRel) {
  /** @type {(key: string, params?: import('./messages.mjs').MessageParams) => { manifest: null, issues: Issue[] }} */
  const refuse = (key, params = {}) => ({ manifest: null, issues: [issueAt('error', 'RESTORE_UNSUPPORTED', manifestRel, key, { stamp, ...params })] });
  /** @type {unknown} */
  let data;
  try {
    data = JSON.parse(text);
  } catch (e) {
    return refuse('issue.RESTORE_UNSUPPORTED.unreadable', { error: e instanceof Error ? e.message : String(e) });
  }
  if (typeof data !== 'object' || data === null || Array.isArray(data)) return refuse('issue.RESTORE_UNSUPPORTED.notObject');
  const raw = /** @type {Record<string, unknown>} */ (data);
  if (!Object.hasOwn(raw, 'after')) return refuse('issue.RESTORE_UNSUPPORTED.noAfter');
  if (typeof raw.at !== 'string' || raw.at.trim() === '') return refuse('issue.RESTORE_UNSUPPORTED.field', { field: 'at' });
  /** @type {Record<string, string[]>} */
  const lists = {};
  for (const field of ['replaced', 'deleted', 'created']) {
    const list = raw[field];
    if (!Array.isArray(list) || !list.every((p) => typeof p === 'string')) return refuse('issue.RESTORE_UNSUPPORTED.field', { field });
    lists[field] = list;
  }
  const writtenOnce = lists.created.filter((p) => WRITTEN_ONCE_FILES.includes(p));
  lists.created = lists.created.filter((p) => !WRITTEN_ONCE_FILES.includes(p));
  const after = raw.after;
  if (typeof after !== 'object' || after === null || Array.isArray(after)) return refuse('issue.RESTORE_UNSUPPORTED.field', { field: 'after' });
  /** @type {Issue[]} */
  const issues = [];
  /** @type {Set<string>} */
  const seen = new Set();
  for (const p of [...lists.replaced, ...lists.deleted, ...lists.created]) {
    if (!RESTORABLE_PATH.test(p)) {
      issues.push(issueAt('error', 'RESTORE_UNSUPPORTED', manifestRel, 'issue.RESTORE_UNSUPPORTED.path', { stamp, file: p }));
    } else if (seen.has(p)) {
      issues.push(issueAt('error', 'RESTORE_UNSUPPORTED', manifestRel, 'issue.RESTORE_UNSUPPORTED.duplicate', { stamp, file: p }));
    }
    seen.add(p);
  }
  if (issues.length > 0) return { manifest: null, issues };
  const hashes = /** @type {Record<string, unknown>} */ (after);
  for (const p of [...lists.replaced, ...lists.created]) {
    const hash = Object.hasOwn(hashes, p) ? hashes[p] : undefined;
    if (typeof hash !== 'string' || !SHA256.test(hash)) return refuse('issue.RESTORE_UNSUPPORTED.field', { field: `after[${JSON.stringify(p)}]` });
  }
  return {
    manifest: {
      at: raw.at, replaced: lists.replaced, deleted: lists.deleted, created: lists.created, writtenOnce, after: /** @type {Record<string, string>} */ (hashes),
    },
    issues: [],
  };
}

/**
 * The text of a file's copy in the backup folder, or the issue why it cannot be put back: no readable copy, or bytes
 * that are not UTF-8 text (a plan entry holds text, and writing it back must give exactly the bytes of the copy).
 * @param {string} projectDir
 * @param {string} dirRel the backup folder
 * @param {string} stamp
 * @param {string} rel the file's project path
 * @param {Io} io
 * @returns {{ text: string, issue: null } | { text: null, issue: Issue }}
 */
function readCopy(projectDir, dirRel, stamp, rel, io) {
  const copy = `${dirRel}/${backupPathOf(rel)}`;
  /** @type {Buffer | null} */
  let bytes = null;
  try {
    const abs = resolveInProject(projectDir, copy);
    if (io.existsSync(abs)) bytes = Buffer.from(/** @type {Buffer} */ (io.readFileSync(abs)));
  } catch {
    bytes = null;
  }
  if (bytes === null) return { text: null, issue: issueAt('error', 'RESTORE_UNSUPPORTED', copy, 'issue.RESTORE_UNSUPPORTED.copyMissing', { stamp, file: rel, copy }) };
  const text = bytes.toString('utf8');
  if (!Buffer.from(text, 'utf8').equals(bytes)) {
    return { text: null, issue: issueAt('error', 'RESTORE_UNSUPPORTED', copy, 'issue.RESTORE_UNSUPPORTED.notText', { stamp, file: rel }) };
  }
  return { text, issue: null };
}

/**
 * A settings.json text as an object: `{}` for a blank text (as a merge reads it), null when it is not a JSON object.
 * @param {string | null} text
 * @returns {Record<string, unknown> | null}
 */
function settingsObjectOf(text) {
  if (text === null || text.trim() === '') return {};
  try {
    const data = JSON.parse(text);
    return isObject(data) ? data : null;
  } catch {
    return null;
  }
}

/**
 * The hook groups of a settings object by event, or null when `hooks` is there but is not an object whose every value
 * is a list (a shape harness-kit cannot check, so it never writes it back).
 * @param {Record<string, unknown>} settings
 * @returns {Map<string, unknown[]> | null}
 */
function hookGroupsOf(settings) {
  /** @type {Map<string, unknown[]>} */
  const groups = new Map();
  if (settings.hooks === undefined) return groups;
  if (!isObject(settings.hooks)) return null;
  for (const [event, list] of Object.entries(settings.hooks)) {
    if (!Array.isArray(list)) return null;
    groups.set(event, list);
  }
  return groups;
}

/**
 * Whether a hook group of settings.json is the env-guard group exactly as buildHookGroup makes it from the recipe, with
 * parameters that pass the recipe's checks: the same event, matcher and command, and only the recipe's flags, each with
 * a value. Why exactly: any other text in a hook runs as a command, so nothing outside the vetted form is allowed.
 * @param {string} event
 * @param {unknown} group
 * @param {Recipe | undefined} envGuard
 * @returns {boolean}
 */
function isEnvGuardGroup(event, group, envGuard) {
  if (envGuard === undefined || event !== envGuard.event || !isObject(group) || !Array.isArray(group.hooks) || group.hooks.length !== 1) return false;
  const handler = group.hooks[0];
  if (!isObject(handler) || !Array.isArray(handler.args)) return false;
  /** @type {Map<unknown, string>} each flag of the recipe, to the name of its parameter */
  const paramOfFlag = new Map(Object.entries(envGuard.argFlags ?? {}).map(([name, flag]) => [flag, name]));
  /** @type {Record<string, string[]>} */
  const params = {};
  const rest = handler.args.slice(1);
  for (let i = 0; i < rest.length; i += 2) {
    const name = paramOfFlag.get(rest[i]);
    const value = rest[i + 1];
    if (name === undefined || typeof value !== 'string') return false;
    (params[name] ??= []).push(value);
  }
  try {
    // buildHookGroup throws for parameters the recipe does not accept (an `--allow` value that is not an exception name).
    return isDeepStrictEqual(group, buildHookGroup(envGuard, params));
  } catch {
    return false;
  }
}

/** One line of a value from settings.json for an issue message, shortened like validate quotes a hook. @param {unknown} v @returns {string} */
function quoteOf(v) {
  const line = (typeof v === 'string' ? v : JSON.stringify(v) ?? String(v)).replace(/\s+/g, ' ').trim();
  return line.length > HOOK_QUOTE_MAX ? `${line.slice(0, HOOK_QUOTE_MAX)}...` : line;
}

/**
 * The hook policy of settings.json for the copy a restore writes: every hook group the copy has that settings.json does
 * not have now must be harness-kit's env-guard group (RESTORE_HOOK_NOT_ALLOWED, `.hook`). A copy whose hooks cannot be
 * read is refused too (`.unreadable`). Groups the file already has stay as they are, like an install leaves the user's
 * own hooks alone; groups the copy lacks are removals, which bring back nothing.
 * Why: harness-kit adds no other hook to settings.json, so a restore of a change it made never adds one either; another
 * group in the copy means the copy was changed by hand after the backup was made.
 * @param {string} restored the copy's text
 * @param {string | null} current the text of settings.json now (null when there is none)
 * @param {{ stamp: string, copy: string, envGuard: Recipe | undefined }} ctx the backup, the copy's project path, the
 *   env-guard recipe
 * @returns {Issue[]}
 */
function settingsHookIssues(restored, current, { stamp, copy, envGuard }) {
  const restoredObject = settingsObjectOf(restored);
  const restoredGroups = restoredObject === null ? null : hookGroupsOf(restoredObject);
  if (restoredGroups === null) return [issueAt('error', 'RESTORE_HOOK_NOT_ALLOWED', PATHS.settings, 'issue.RESTORE_HOOK_NOT_ALLOWED.unreadable', { stamp, copy })];
  const currentObject = settingsObjectOf(current);
  // A file harness-kit wrote always reads; one that does not (defensive) counts as having no hooks, so nothing is let through.
  const currentGroups = (currentObject === null ? null : hookGroupsOf(currentObject)) ?? new Map();
  /** @type {Issue[]} */
  const issues = [];
  for (const [event, groups] of restoredGroups) {
    // Each group on disk matches one group of the copy at most, so a copy cannot add a second copy of an existing group.
    const unmatched = [...(currentGroups.get(event) ?? [])];
    for (const group of groups) {
      const at = unmatched.findIndex((g) => isDeepStrictEqual(g, group));
      if (at >= 0) {
        unmatched.splice(at, 1);
        continue;
      }
      if (isEnvGuardGroup(event, group, envGuard)) continue;
      issues.push(issueAt('error', 'RESTORE_HOOK_NOT_ALLOWED', PATHS.settings, 'issue.RESTORE_HOOK_NOT_ALLOWED.hook', {
        stamp, event: quoteOf(event), group: quoteOf(group), copy,
      }));
    }
  }
  return issues;
}

/**
 * The checks an install or edit plan runs on what it renders, run on what this restore writes (its `update` and `new`
 * entries): agent and skill files go through validateFiles as harness-owned content, with the recipes, so a hook that
 * was not built from a vetted recipe and every frontmatter rule are errors, as for a rendered file; settings.json goes
 * through settingsHookIssues. The other files are shown in full by the preview (records as one line): hook scripts and
 * records run no hook of their own. The project the checks see is the project after the restore: the files it writes
 * exist, the files it deletes do not.
 * @param {string} projectDir
 * @param {PlanEntry[]} entries
 * @param {{ stamp: string, dirRel: string, current: Record<string, string>, recipes: Map<string, Recipe>, io: Io }} ctx
 *   the backup and its folder, the text on disk now of each updated file, the recipes, the file system
 * @returns {Issue[]}
 */
function restoredContentIssues(projectDir, entries, { stamp, dirRel, current, recipes, io }) {
  const written = entries.filter((e) => e.status === 'update' || e.status === 'new');
  const writtenPaths = new Set(written.map((e) => e.path));
  const deletedPaths = new Set(entries.filter((e) => e.status === 'delete').map((e) => e.path));
  const skillPaths = [...listSkillPaths(projectDir, io).filter((p) => !deletedPaths.has(p)), ...written.map((e) => e.path)];
  const skillNames = new Set(skillPaths.map((p) => SKILL_PATH.exec(p)?.[1]).filter((n) => typeof n === 'string'));
  /** @param {string} rel @returns {boolean} */
  const fileExists = (rel) => {
    if (writtenPaths.has(rel)) return true;
    if (deletedPaths.has(rel)) return false;
    try { return io.existsSync(path.join(projectDir, rel)); } catch { return false; }
  };
  const files = written.filter((e) => AGENT_OR_SKILL_PATH.test(e.path)).map((e) => ({ path: e.path, content: e.content, owned: true }));
  // onDisk is unset: as for a rendered file, a hook that matches no recipe is an error, not a warning.
  const issues = validateFiles(files, { skillNames: /** @type {Set<string>} */ (skillNames), fileExists, recipes });
  const settings = written.find((e) => e.path === PATHS.settings);
  if (settings !== undefined) {
    issues.push(...settingsHookIssues(settings.content, current[PATHS.settings] ?? null, {
      stamp, copy: `${dirRel}/${backupPathOf(PATHS.settings)}`, envGuard: recipes.get(ENV_GUARD),
    }));
  }
  return issues;
}

/**
 * The approval code of a restore plan: every entry's path, status, content hash and (update and delete) the hash of the
 * file on disk, and the backup it restores.
 * Why not planDigest: it leaves the content of records out, because an install writes timestamps into them. A restore
 * writes records exactly as the backup holds them, so their content is part of what the user approves like any file.
 * @param {string} stamp
 * @param {PlanEntry[]} entries
 * @returns {string}
 */
function restoreDigest(stamp, entries) {
  const parts = entries.map((e) => {
    const base = [e.path, e.status, hashContent(e.content)];
    return e.diskSha256 === undefined ? base : [...base, e.diskSha256];
  });
  return createHash('sha256').update(JSON.stringify(['restore', stamp, parts]), 'utf8').digest('hex').slice(0, DIGEST_LENGTH);
}

/**
 * Computes a restore plan. Never writes to disk.
 * `stamp` is a folder name under `.claude/harness-kit/backups/` (isBackupName; the CLI checks it first). No such folder
 * gives RESTORE_NOT_FOUND (naming the backups there are); a backup.json that is missing, unreadable or not as apply
 * writes it, a listed path that is not a file harness-kit writes, and a replaced or deleted file without a readable
 * text copy give RESTORE_UNSUPPORTED, and nothing is planned (empty digest). Otherwise each listed file becomes an
 * entry (see the top of this module), in the order backup.json lists them: replaced, deleted, created. What the plan
 * writes then goes through the checks of an install plan (restoredContentIssues): their errors, like a conflict, make
 * the plan not `ok`, so apply refuses it; the preview still shows the entries, their content and the errors.
 * `deps.recipes` are the recipes those checks use (the plugin's own when not given).
 * @param {string} projectDir
 * @param {string} stamp
 * @param {{ io?: Io, recipes?: Map<string, Recipe> }} [deps]
 * @returns {PlanResult}
 */
export function computeRestorePlan(projectDir, stamp, deps = {}) {
  const io = deps.io ?? defaultIo;
  // Defensive: the CLI refuses any other value before planning.
  if (!isBackupName(stamp)) throw new Error(`Not the name of a backup folder: ${String(stamp)} (the CLI checks this first)`);
  const dirRel = `${BACKUPS_DIR}/${stamp}`;
  const manifestRel = `${dirRel}/${BACKUP_MANIFEST}`;
  /** @param {Issue[]} issues @returns {PlanResult} */
  const blocked = (issues) => ({ ok: false, entries: [], settings: null, issues, digest: '', protectionInstalled: false });

  // 1. The backup folder and its backup.json.
  const backups = listBackups(projectDir, io);
  if (!backups.includes(stamp)) {
    return blocked([backups.length > 0
      ? issueAt('error', 'RESTORE_NOT_FOUND', dirRel, 'issue.RESTORE_NOT_FOUND.listed', { stamp, dir: BACKUPS_DIR, list: backups.join(', ') })
      : issueAt('error', 'RESTORE_NOT_FOUND', dirRel, 'issue.RESTORE_NOT_FOUND.none', { stamp, dir: BACKUPS_DIR })]);
  }
  const manifestAbs = resolveInProject(projectDir, manifestRel);
  /** @type {string} */
  let text;
  try {
    if (!io.existsSync(manifestAbs)) return blocked([issueAt('error', 'RESTORE_UNSUPPORTED', manifestRel, 'issue.RESTORE_UNSUPPORTED.noManifest', { stamp })]);
    text = /** @type {string} */ (io.readFileSync(manifestAbs, 'utf8'));
  } catch (e) {
    return blocked([issueAt('error', 'RESTORE_UNSUPPORTED', manifestRel, 'issue.RESTORE_UNSUPPORTED.unreadable', {
      stamp, error: e instanceof Error ? e.message : String(e),
    })]);
  }
  const checked = checkManifest(text, stamp, manifestRel);
  if (checked.manifest === null) return blocked(checked.issues);
  const { manifest } = checked;

  // 2. The copies of the replaced and deleted files: every one must be there before anything is planned.
  /** @type {Map<string, string>} */
  const copies = new Map();
  /** @type {Issue[]} */
  const copyIssues = [];
  for (const rel of [...manifest.replaced, ...manifest.deleted]) {
    const copy = readCopy(projectDir, dirRel, stamp, rel, io);
    if (copy.issue !== null) copyIssues.push(copy.issue);
    else copies.set(rel, copy.text);
  }
  if (copyIssues.length > 0) return blocked(copyIssues);

  // 3. Each file as it is now. A path that exists but cannot be read counts as changed: the plan cannot tell what it
  // holds, so it must not be overwritten or deleted.
  /** @param {string} rel @returns {{ exists: boolean, text: string | null }} */
  const diskOf = (rel) => {
    const abs = resolveInProject(projectDir, rel);
    let exists;
    try { exists = io.existsSync(abs); } catch { exists = true; }
    return { exists, text: exists ? readTextOrNull(abs, io) : null };
  };
  const sameText = (/** @type {string | null} */ a, /** @type {string} */ b) => a !== null && normalizeEol(a) === normalizeEol(b);
  /** @type {(rel: string, key: string) => PlanEntry} */
  const conflict = (rel, key) => ({ path: rel, ...kindOf(rel), content: '', status: 'conflict', code: CHANGED_SINCE, ...reasonOf(key) });

  /** @type {PlanEntry[]} */
  const entries = [];
  /** @type {Record<string, string>} the text on disk now of each file the plan updates (the preview's diff, the checks) */
  const current = {};
  for (const rel of manifest.replaced) {
    const before = /** @type {string} */ (copies.get(rel));
    const disk = diskOf(rel);
    // Already as it was before the change: nothing to write, and nothing newer to lose.
    if (sameText(disk.text, before)) entries.push({ path: rel, ...kindOf(rel), content: before, status: 'same' });
    else if (!disk.exists) entries.push(conflict(rel, 'reason.restoreMissingSince'));
    else if (disk.text === null || hashContent(disk.text) !== manifest.after[rel]) entries.push(conflict(rel, 'reason.restoreChangedSince'));
    else {
      entries.push({ path: rel, ...kindOf(rel), content: before, status: 'update', diskSha256: hashContent(disk.text), ...reasonOf('reason.restoreReplaced') });
      current[rel] = disk.text;
    }
  }
  for (const rel of manifest.deleted) {
    const before = /** @type {string} */ (copies.get(rel));
    const disk = diskOf(rel);
    if (!disk.exists) entries.push({ path: rel, ...kindOf(rel), content: before, status: 'new', ...reasonOf('reason.restoreDeleted') });
    else if (sameText(disk.text, before)) entries.push({ path: rel, ...kindOf(rel), content: before, status: 'same' });
    else entries.push(conflict(rel, 'reason.restoreExistsNow'));
  }
  for (const rel of manifest.created) {
    const disk = diskOf(rel);
    // Gone already: the state before the change had no such file either.
    if (!disk.exists) continue;
    if (disk.text === null || hashContent(disk.text) !== manifest.after[rel]) entries.push(conflict(rel, 'reason.restoreChangedSince'));
    else entries.push({ path: rel, ...kindOf(rel), content: '', status: 'delete', diskSha256: hashContent(disk.text), ...reasonOf('reason.restoreCreated') });
  }

  // Only the ones still there are worth a line in the preview.
  const kept = manifest.writtenOnce.filter((rel) => diskOf(rel).exists);

  // 4. The checks of what the restore writes, as an install plan checks what it renders.
  const recipes = deps.recipes ?? loadRecipes(PLUGIN_RECIPES_DIR);
  const issues = restoredContentIssues(projectDir, entries, { stamp, dirRel, current, recipes, io });

  return {
    ok: !entries.some((e) => e.status === 'conflict') && !issues.some((i) => i.level === 'error'),
    entries,
    settings: null,
    issues,
    digest: restoreDigest(stamp, entries),
    protectionInstalled: readEnvProtection(readTextOrNull(path.join(projectDir, PATHS.settings), io)).installed,
    edit: true,
    restore: { stamp, dir: dirRel, at: manifest.at, ...(kept.length > 0 ? { kept } : {}) },
    restoreCurrent: current,
  };
}
