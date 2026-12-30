// @ts-check
// Applies a PlanResult to disk. From the user's point of view the install is all-or-nothing: every file that will be
// touched is snapshotted in memory first, and any failure (a write error, or a validation error caused by what we just
// wrote) restores every file and removes every directory this call created.
// An edit plan also deletes files, and first copies every file it replaces or deletes to a backup folder
// (.claude/harness-kit/backups/<stamp>/); a rollback restores the deleted files too and removes that backup folder.
import path from 'node:path';
import { PATHS } from './constants.mjs';
import { defaultIo, hashContent, resolveInProject } from './fsutil.mjs';
import { validateProject } from './validate.mjs';
import { hasMessage, issue, issueAt } from './messages.mjs';

/** @typedef {import('./types.mjs').Io} Io */
/** @typedef {import('./types.mjs').Issue} Issue */
/** @typedef {import('./types.mjs').PlanResult} PlanResult */
/** @typedef {import('./types.mjs').ApplyResult} ApplyResult */

// Write order. Why: scripts and the skills agents load (playbooks, conventions) come first and records/settings last,
// so a half-finished install never has a record, agent or hook registration that points at a file not written yet.
// `settings` is the kind of settings.json as an entry of a restore plan (other plans change it through `plan.settings`,
// which is written after every entry): last here too, for the same reason.
const KIND_ORDER = ['hook-script', 'playbook', 'conventions', 'method', 'tool', 'agent', 'entry', 'workignore', 'worktreeignore', 'worktreeinclude', 'claudemd', 'record', 'settings'];
// Delete order (edit plans), after every write: the reverse of the write order, so an entry or agent goes before the
// skills and scripts it points at, and an interrupted apply never leaves a file pointing at one already removed.
const DELETE_ORDER = [...KIND_ORDER].reverse();
// A deletion that leaves its folder empty removes the folder too, up to (not including) these folders.
const PRUNE_ROOTS = [PATHS.skills, PATHS.agents, PATHS.hookScripts];
// Where an edit keeps the files it replaces or deletes. Backups are never recorded and never deleted by harness-kit;
// the folder excludes itself from version control with its own .gitignore, so the project's .gitignore is not touched.
export const BACKUPS_DIR = `${PATHS.kit}/backups`;
export const BACKUP_MANIFEST = 'backup.json';
const BACKUP_GITIGNORE = '*\n';

/**
 * @typedef {{ rel: string, abs: string, content: string, original: Buffer | null }} Target
 */

/**
 * One change made to the disk, logged in order so a rollback undoes exactly what happened: a written file (restored to
 * `original`, or removed when it did not exist) or a deleted file (written back, its folder made again if needed).
 * @typedef {{ type: 'write', rel: string, abs: string, original: Buffer | null }
 *   | { type: 'delete', rel: string, abs: string, original: Buffer }} Change
 */

/**
 * @param {string} code
 * @param {string} key the message key (scripts/lib/messages.mjs)
 * @param {import('./messages.mjs').MessageParams} [params]
 * @param {string} [p] the path, left out when empty
 * @returns {Issue}
 */
const err = (code, key, params, p) => issue('error', code, key, params, p || undefined);

/**
 * The PLAN_CONFLICT issue of a conflict entry of a refused plan: its reason, in the language of the output. An entry
 * computePlan made always has the reason's key; a reason without one (a plan made by other code) is passed on as it
 * is, in English, and an entry without a reason says only that the file exists.
 * @param {import('./types.mjs').PlanEntry} e
 * @returns {Issue}
 */
function conflictIssue(e) {
  if (typeof e.reasonKey === 'string' && hasMessage(e.reasonKey)) return err('PLAN_CONFLICT', e.reasonKey, e.reasonParams, e.path);
  if (e.reason !== undefined) return { level: 'error', code: 'PLAN_CONFLICT', message: e.reason, path: e.path };
  return err('PLAN_CONFLICT', 'issue.PLAN_CONFLICT', undefined, e.path);
}

/** @param {unknown} e @returns {string} */
const msgOf = (e) => (e instanceof Error ? e.message : String(e));

/**
 * Reads the current bytes of a target for the rollback snapshot. Only "does not exist" gives null; an existing file that
 * cannot be read throws. Why: treating a read error as "absent" would make rollback delete (and the install overwrite) a user file.
 * Bytes (not text) are kept so restoring is byte-identical even for non-UTF-8 content.
 * @param {string} abs
 * @param {Io} io
 * @returns {Buffer | null}
 */
function snapshotOf(abs, io) {
  if (!io.existsSync(abs)) return null;
  return Buffer.from(/** @type {Buffer} */ (io.readFileSync(abs)));
}

/**
 * Lists the directories between the project root and `absDir` that do not exist yet (shallowest first).
 * @param {string} root
 * @param {string} absDir
 * @param {Io} io
 * @returns {string[]}
 */
function missingDirs(root, absDir, io) {
  /** @type {string[]} */
  const out = [];
  let cur = absDir;
  while (cur !== root && cur.startsWith(root + path.sep) && !io.existsSync(cur)) {
    out.unshift(cur);
    cur = path.dirname(cur);
  }
  return out;
}

/**
 * Undoes the changes: restores files in reverse order (a deleted file is written back, its folder made again when the
 * deletion removed it), then removes the directories we created (deepest first, only if empty), which takes the backup
 * folder of this apply with it. Each step is isolated so one failure does not stop the rest; failures are returned,
 * never swallowed.
 * @param {Change[]} attempted changes that were started, in order
 * @param {Set<string>} createdDirs
 * @param {Io} io
 * @returns {Issue[]}
 */
function rollback(attempted, createdDirs, io) {
  /** @type {Issue[]} */
  const problems = [];
  for (const t of [...attempted].reverse()) {
    try {
      if (t.type === 'delete') {
        io.mkdirSync(path.dirname(t.abs), { recursive: true });
        io.writeFileSync(t.abs, t.original);
      } else if (t.original === null) io.rmSync(t.abs, { force: true });
      else io.writeFileSync(t.abs, t.original);
    } catch (e) {
      problems.push(err('APPLY_ROLLBACK_FAILED', 'issue.APPLY_ROLLBACK_FAILED.restore', { path: t.rel, error: msgOf(e) }, t.rel));
    }
  }
  for (const dir of [...createdDirs].sort((a, b) => b.length - a.length)) {
    try {
      if (io.existsSync(dir) && io.readdirSync(dir).length === 0) io.rmdirSync(dir);
    } catch (e) {
      problems.push(err('APPLY_ROLLBACK_FAILED', 'issue.APPLY_ROLLBACK_FAILED.dir', { dir: path.basename(dir), error: msgOf(e) }));
    }
  }
  return problems;
}

/**
 * The backup folder name of an apply at `now`: `YYYYMMDD-HHMMSS` in UTC. An unreadable time falls back to the clock.
 * @param {string} now ISO 8601 time
 * @returns {string}
 */
export function backupStamp(now) {
  const parsed = new Date(now);
  const t = Number.isNaN(parsed.getTime()) ? new Date() : parsed;
  const pad = (/** @type {number} */ n) => String(n).padStart(2, '0');
  return `${t.getUTCFullYear()}${pad(t.getUTCMonth() + 1)}${pad(t.getUTCDate())}-${pad(t.getUTCHours())}${pad(t.getUTCMinutes())}${pad(t.getUTCSeconds())}`;
}

/**
 * Resolves a draft path and returns it only when it lies inside the drafts folder. Why: a caller-supplied path must never
 * make us delete anything outside `.claude/harness-kit/drafts/`.
 * @param {string} projectDir
 * @param {string} draftPath
 * @returns {string | null} absolute path, or null if not allowed
 */
function draftAbsOrNull(projectDir, draftPath) {
  try {
    const root = path.resolve(projectDir);
    const rel = path.isAbsolute(draftPath) ? path.relative(root, draftPath) : draftPath;
    const abs = resolveInProject(projectDir, rel);
    const back = path.relative(resolveInProject(projectDir, PATHS.drafts), abs);
    if (back === '' || back === '..' || back.startsWith(`..${path.sep}`) || path.isAbsolute(back)) return null;
    return abs;
  } catch {
    return null;
  }
}

/**
 * Writes the plan to disk, rolling back completely on any failure. Never throws for I/O problems.
 * An edit plan (`plan.edit`) also deletes its `delete` entries (after every write, in DELETE_ORDER; a folder under
 * .claude/skills, .claude/agents or .claude/hooks/harness-kit left empty goes too), and before any write copies every
 * file it replaces or deletes to `.claude/harness-kit/backups/<stamp>/<path without .claude/>` with a `backup.json` manifest
 * (`{ at, layout, replaced, deleted, created, after }`, project-relative paths; `after` maps every file it writes to the
 * hash of what it writes) and, when missing, the folder's `.gitignore` (`*`).
 * An `update` or `delete` entry with `diskSha256` is applied only while the file still has that hash, and a `new` entry
 * only while no file is at its path.
 * @param {string} projectDir
 * @param {PlanResult} plan
 * @param {{ io?: Io, draftPaths?: string[], validate?: (projectDir: string, io?: Io) => Issue[], now?: string }} [opts]
 *   `draftPaths`: the blueprint drafts of the plan (two for a linked pair), deleted after a successful install.
 *   `validate` exists so tests can inject validation results. `now`: the apply time (ISO 8601), which names the backup
 *   folder and is its manifest's `at` (the CLI passes it; the clock when absent)
 * @returns {ApplyResult}
 */
export function applyPlan(projectDir, plan, opts = {}) {
  const io = opts.io ?? defaultIo;
  const validate = opts.validate ?? validateProject;
  const edit = plan.edit === true;
  /** Only an edit plan reports deletions and its backup folder, so an install's result keeps its shape. */
  const editFields = (/** @type {string[]} */ deleted, /** @type {string | null} */ backupDir) => (edit ? { deleted, backupDir } : {});

  // Guard: an unapproved/blocked plan must never touch the disk. The plan's own errors and conflicts are passed on so the
  // caller can show WHY it was refused (the preview may be long gone by now).
  if (!plan.ok) {
    /** @type {Issue[]} */
    const reasons = [
      ...plan.issues.filter((i) => i.level === 'error'),
      ...plan.entries.filter((e) => e.status === 'conflict').map(conflictIssue),
    ];
    return { ok: false, written: [], rolledBack: false, issues: [err('APPLY_PLAN_NOT_OK', 'issue.APPLY_PLAN_NOT_OK'), ...reasons], ...editFields([], null) };
  }

  // 1. Build the target list (fixed order) and snapshot originals. Path escapes fail here, before any write.
  /** @type {Target[]} */
  const targets = [];
  /** @type {Array<{ rel: string, abs: string, original: Buffer }>} */
  const removals = [];
  /** @type {Set<string>} */
  const relatedPaths = new Set();
  try {
    const writable = plan.entries.filter((e) => e.status === 'new' || e.status === 'update');
    for (const e of plan.entries) if (e.status !== 'skip' && e.status !== 'conflict') relatedPaths.add(e.path);
    const ordered = [...writable].sort((a, b) => KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind));
    const deletable = plan.entries.filter((e) => e.status === 'delete')
      .sort((a, b) => DELETE_ORDER.indexOf(a.kind) - DELETE_ORDER.indexOf(b.kind));
    for (const e of [...ordered, ...deletable]) {
      const abs = resolveInProject(projectDir, e.path);
      const original = snapshotOf(abs, io);
      // The approval covered the file as it was at plan time. Why check again here: the CLI recomputes the plan right
      // before apply, but a file changed in between must still never be overwritten or deleted.
      // The same holds for a file that appeared at the path of a new one.
      const appeared = e.status === 'new' && original !== null;
      if (appeared || (e.diskSha256 !== undefined && (original === null || hashContent(original.toString('utf8')) !== e.diskSha256))) {
        return {
          ok: false, written: [], rolledBack: false, ...editFields([], null),
          issues: [err('APPLY_DISK_CHANGED', 'issue.APPLY_DISK_CHANGED', { path: e.path }, e.path)],
        };
      }
      if (e.status === 'delete') {
        // Defensive: the check above guarantees the file exists whenever the plan set diskSha256.
        if (original === null) continue;
        removals.push({ rel: e.path, abs, original });
      } else {
        targets.push({ rel: e.path, abs, content: e.content, original });
      }
    }
    if (plan.settings) {
      const abs = resolveInProject(projectDir, plan.settings.path);
      targets.push({ rel: plan.settings.path, abs, content: plan.settings.after, original: snapshotOf(abs, io) });
    }
  } catch (e) {
    return { ok: false, written: [], rolledBack: false, issues: [err('APPLY_WRITE_FAILED', 'issue.APPLY_WRITE_FAILED.read', { error: msgOf(e) })], ...editFields([], null) };
  }

  // Baseline of path-less errors that already exist. Why: an error without a path cannot be tied to a file, so it counts
  // as install-caused only if it is new; otherwise an old unrelated problem would block every install.
  /** @type {Set<string>} */
  const baseline = new Set();
  try {
    for (const i of validate(projectDir, io)) if (i.level === 'error' && !i.path) baseline.add(`${i.code}|${i.message}`);
  } catch { /* an unreadable baseline just means every path-less error is treated as new (the safe side) */ }

  // 2. Back up (edit plans), write, then delete. `attempted` includes the change in progress when it fails, because a
  // partial write must be undone too.
  /** @type {Change[]} */
  const attempted = [];
  /** @type {Set<string>} */
  const createdDirs = new Set();
  /** @type {string[]} */
  const written = [];
  /** @type {string[]} */
  const deleted = [];
  /** @type {string | null} */
  let backupDir = null;
  const root = path.resolve(projectDir);
  /**
   * Writes one file and logs it for the rollback (with the folders it creates).
   * @param {string} rel
   * @param {string} abs
   * @param {string | Buffer} content
   * @param {Buffer | null} original
   */
  const writeLogged = (rel, abs, content, original) => {
    const dir = path.dirname(abs);
    for (const d of missingDirs(root, dir, io)) createdDirs.add(d);
    io.mkdirSync(dir, { recursive: true });
    attempted.push({ type: 'write', rel, abs, original });
    if (typeof content === 'string') io.writeFileSync(abs, content, 'utf8');
    else io.writeFileSync(abs, content);
  };
  try {
    const replaced = targets.filter((t) => t.original !== null);
    if (edit && (replaced.length > 0 || removals.length > 0)) {
      backupDir = writeBackup(projectDir, replaced, removals, targets.filter((t) => t.original === null), opts.now ?? new Date().toISOString(), io, writeLogged);
    }
    for (const t of targets) {
      writeLogged(t.rel, t.abs, t.content, t.original);
      written.push(t.rel);
    }
    for (const r of removals) {
      attempted.push({ type: 'delete', rel: r.rel, abs: r.abs, original: r.original });
      io.rmSync(r.abs);
      deleted.push(r.rel);
      pruneEmptyFolders(projectDir, r.rel, io);
    }
  } catch (e) {
    const problems = rollback(attempted, createdDirs, io);
    // Only claim a complete undo when the rollback itself had no problems.
    const key = problems.length === 0 ? 'issue.APPLY_WRITE_FAILED.undone' : 'issue.APPLY_WRITE_FAILED.notUndone';
    return { ok: false, written: [], rolledBack: true, issues: [err('APPLY_WRITE_FAILED', key, { error: msgOf(e) }), ...problems], ...editFields([], null) };
  }

  // 3. Post-install validation. Only errors about what we wrote (or this harness's own files) count; the user's other
  // files may already have problems that are not ours to roll back for.
  for (const w of written) relatedPaths.add(w);
  let related;
  try {
    related = validate(projectDir, io).filter((i) => {
      if (i.level !== 'error') return false;
      // Path-less errors cannot be attributed, so any that did not exist before this install are treated as ours.
      if (!i.path) return !baseline.has(`${i.code}|${i.message}`);
      return relatedPaths.has(i.path);
    });
  } catch (e) {
    related = [err('APPLY_VALIDATION_FAILED', 'issue.APPLY_VALIDATION_FAILED.error', { error: msgOf(e) })];
  }
  if (related.length > 0) {
    const problems = rollback(attempted, createdDirs, io);
    const key = problems.length === 0 ? 'issue.APPLY_VALIDATION_FAILED.undone' : 'issue.APPLY_VALIDATION_FAILED.notUndone';
    return { ok: false, written: [], rolledBack: true, issues: [err('APPLY_VALIDATION_FAILED', key), ...related, ...problems], ...editFields([], null) };
  }

  // 4. Success: consume each draft, only if it is inside the drafts folder. A failure here is a warning, not a failed
  // install. The warning names the draft, so with two drafts the user knows which one was kept.
  /** @type {Issue[]} */
  const issues = [];
  for (const draftPath of opts.draftPaths ?? []) {
    if (typeof draftPath !== 'string' || draftPath === '') continue;
    const abs = draftAbsOrNull(projectDir, draftPath);
    if (abs === null) {
      issues.push(issueAt('warning', 'APPLY_DRAFT_KEPT', draftPath, 'issue.APPLY_DRAFT_KEPT.outside'));
    } else {
      try { io.rmSync(abs, { force: true }); } catch (e) {
        issues.push(issueAt('warning', 'APPLY_DRAFT_KEPT', draftPath, 'issue.APPLY_DRAFT_KEPT.failed', { error: msgOf(e) }));
      }
    }
  }
  return { ok: true, written, rolledBack: false, issues, ...editFields(deleted, backupDir) };
}

// How backup.json describes where each file is, for a user restoring by hand.
const BACKUP_LAYOUT = 'Each file is stored in this folder at its project path without the leading .claude/ (for example skills/<name>/SKILL.md).';

/**
 * The path of a file inside a backup folder: its project path without the leading `.claude/`.
 * Why: Claude Code also discovers skills in nested `.claude/skills/` folders, so a backup that kept `.claude/skills/...`
 * could put old copies of the harness skills next to the live ones when someone works inside the backup folder.
 * @param {string} rel project-relative POSIX path
 * @returns {string}
 */
export function backupPathOf(rel) {
  return rel.startsWith('.claude/') ? rel.slice('.claude/'.length) : rel;
}

/**
 * Copies the files an edit replaces or deletes to a new backup folder, `<BACKUPS_DIR>/<stamp>` (`-2`, `-3`, ... when
 * taken), at their paths without the leading `.claude/` (backupPathOf), and writes its `backup.json` and, when missing, the `.gitignore` of the
 * backups folder. Every file goes through `writeLogged`, so a rollback removes all of it again.
 * `after` in backup.json maps each file this apply writes (replaced or created, records and settings.json included) to
 * the hash (hashContent) of what it writes. Why: a restore (restore.mjs) puts the backup back only over files that are
 * still exactly what this apply left; a file that changed since holds a newer change the restore would lose.
 * @param {string} projectDir
 * @param {Target[]} replaced targets that exist on disk now
 * @param {Array<{ rel: string, original: Buffer }>} removals
 * @param {Target[]} created targets that do not exist yet
 * @param {string} now ISO 8601 apply time
 * @param {Io} io
 * @param {(rel: string, abs: string, content: string | Buffer, original: Buffer | null) => void} writeLogged
 * @returns {string} the project-relative backup folder
 */
function writeBackup(projectDir, replaced, removals, created, now, io, writeLogged) {
  const gitignore = `${BACKUPS_DIR}/.gitignore`;
  const gitignoreAbs = resolveInProject(projectDir, gitignore);
  if (!io.existsSync(gitignoreAbs)) writeLogged(gitignore, gitignoreAbs, BACKUP_GITIGNORE, null);

  const stamp = backupStamp(now);
  let dir = `${BACKUPS_DIR}/${stamp}`;
  for (let n = 2; io.existsSync(resolveInProject(projectDir, dir)); n += 1) dir = `${BACKUPS_DIR}/${stamp}-${n}`;

  for (const f of [...replaced, ...removals]) {
    const rel = `${dir}/${backupPathOf(f.rel)}`;
    writeLogged(rel, resolveInProject(projectDir, rel), /** @type {Buffer} */ (f.original), null);
  }
  const manifest = {
    at: now,
    layout: BACKUP_LAYOUT,
    replaced: replaced.map((t) => t.rel),
    deleted: removals.map((r) => r.rel),
    created: created.map((t) => t.rel),
    after: Object.fromEntries([...replaced, ...created].map((t) => [t.rel, hashContent(t.content)])),
  };
  const manifestRel = `${dir}/${BACKUP_MANIFEST}`;
  writeLogged(manifestRel, resolveInProject(projectDir, manifestRel), `${JSON.stringify(manifest, null, 2)}\n`, null);
  return dir;
}

/**
 * After a deletion, removes the folders it left empty, from the file's folder upward, stopping below the PRUNE_ROOTS
 * folder that holds it (a path under none of them removes no folder). Why only these: harness-kit made those folders
 * for its own files; any other folder may be the user's. A folder that cannot be read or removed is left as it is
 * (an empty folder is harmless), and a rollback makes the folders again when it restores the file.
 * @param {string} projectDir
 * @param {string} rel the deleted file
 * @param {Io} io
 */
function pruneEmptyFolders(projectDir, rel, io) {
  const stop = PRUNE_ROOTS.find((r) => rel.startsWith(`${r}/`));
  if (stop === undefined) return;
  for (let dir = path.posix.dirname(rel); dir !== stop && dir.startsWith(`${stop}/`); dir = path.posix.dirname(dir)) {
    try {
      const abs = resolveInProject(projectDir, dir);
      if (io.readdirSync(abs).length > 0) return;
      io.rmdirSync(abs);
    } catch {
      return;
    }
  }
}
