// @ts-check
// Applies a PlanResult to disk. From the user's point of view the install is all-or-nothing: every file that will be
// touched is snapshotted in memory first, and any failure (a write error, or a validation error caused by what we just
// wrote) restores every file and removes every directory this call created.
import path from 'node:path';
import { PATHS } from './constants.mjs';
import { defaultIo, resolveInProject } from './fsutil.mjs';
import { validateProject } from './validate.mjs';

/** @typedef {import('./types.mjs').Io} Io */
/** @typedef {import('./types.mjs').Issue} Issue */
/** @typedef {import('./types.mjs').PlanResult} PlanResult */
/** @typedef {import('./types.mjs').ApplyResult} ApplyResult */

// Write order. Why: scripts and the skills agents load (playbooks, conventions) come first and records/settings last,
// so a half-finished install never has a record, agent or hook registration that points at a file not written yet.
const KIND_ORDER = ['hook-script', 'playbook', 'conventions', 'agent', 'entry', 'record'];


/**
 * @typedef {{ rel: string, abs: string, content: string, original: Buffer | null }} Target
 */

/**
 * @param {string} code
 * @param {string} message
 * @param {string} [p]
 * @returns {Issue}
 */
const err = (code, message, p) => ({ level: 'error', code, message, ...(p ? { path: p } : {}) });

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
 * Undoes the writes: restores files in reverse order, then removes the directories we created (deepest first, only if empty).
 * Each step is isolated so one failure does not stop the rest; failures are returned, never swallowed.
 * @param {Target[]} attempted targets whose write was started, in write order
 * @param {Set<string>} createdDirs
 * @param {Io} io
 * @returns {Issue[]}
 */
function rollback(attempted, createdDirs, io) {
  /** @type {Issue[]} */
  const problems = [];
  for (const t of [...attempted].reverse()) {
    try {
      if (t.original === null) io.rmSync(t.abs, { force: true });
      else io.writeFileSync(t.abs, t.original);
    } catch (e) {
      problems.push(err('APPLY_ROLLBACK_FAILED', `Could not restore ${t.rel}: ${msgOf(e)}`, t.rel));
    }
  }
  for (const dir of [...createdDirs].sort((a, b) => b.length - a.length)) {
    try {
      if (io.existsSync(dir) && io.readdirSync(dir).length === 0) io.rmdirSync(dir);
    } catch (e) {
      problems.push(err('APPLY_ROLLBACK_FAILED', `Could not remove the directory ${path.basename(dir)}: ${msgOf(e)}`));
    }
  }
  return problems;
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
 * @param {string} projectDir
 * @param {PlanResult} plan
 * @param {{ io?: Io, draftPaths?: string[], validate?: (projectDir: string, io?: Io) => Issue[] }} [opts] `draftPaths`: the
 *   blueprint drafts of the plan (two for a linked pair), deleted after a successful install. `validate` exists so tests
 *   can inject validation results
 * @returns {ApplyResult}
 */
export function applyPlan(projectDir, plan, opts = {}) {
  const io = opts.io ?? defaultIo;
  const validate = opts.validate ?? validateProject;

  // Guard: an unapproved/blocked plan must never touch the disk. The plan's own errors and conflicts are passed on so the
  // caller can show WHY it was refused (the preview may be long gone by now).
  if (!plan.ok) {
    /** @type {Issue[]} */
    const reasons = [
      ...plan.issues.filter((i) => i.level === 'error'),
      ...plan.entries.filter((e) => e.status === 'conflict').map((e) => err('PLAN_CONFLICT', e.reason ?? 'This file already exists.', e.path)),
    ];
    return { ok: false, written: [], rolledBack: false, issues: [err('APPLY_PLAN_NOT_OK', 'The plan has errors or conflicts, so nothing was written.'), ...reasons] };
  }

  // 1. Build the target list (fixed order) and snapshot originals. Path escapes fail here, before any write.
  /** @type {Target[]} */
  const targets = [];
  /** @type {Set<string>} */
  const relatedPaths = new Set();
  try {
    const writable = plan.entries.filter((e) => e.status === 'new' || e.status === 'update');
    for (const e of plan.entries) if (e.status !== 'skip' && e.status !== 'conflict') relatedPaths.add(e.path);
    const ordered = [...writable].sort((a, b) => KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind));
    for (const e of ordered) {
      const abs = resolveInProject(projectDir, e.path);
      targets.push({ rel: e.path, abs, content: e.content, original: snapshotOf(abs, io) });
    }
    if (plan.settings) {
      const abs = resolveInProject(projectDir, plan.settings.path);
      targets.push({ rel: plan.settings.path, abs, content: plan.settings.after, original: snapshotOf(abs, io) });
    }
  } catch (e) {
    return { ok: false, written: [], rolledBack: false, issues: [err('APPLY_WRITE_FAILED', `Could not read an existing file, so nothing was written: ${msgOf(e)}`)] };
  }

  // Baseline of path-less errors that already exist. Why: an error without a path cannot be tied to a file, so it counts
  // as install-caused only if it is new; otherwise an old unrelated problem would block every install.
  /** @type {Set<string>} */
  const baseline = new Set();
  try {
    for (const i of validate(projectDir, io)) if (i.level === 'error' && !i.path) baseline.add(`${i.code}|${i.message}`);
  } catch { /* an unreadable baseline just means every path-less error is treated as new (the safe side) */ }

  // 2. Write. `attempted` includes the target being written when it fails, because a partial write must be undone too.
  /** @type {Target[]} */
  const attempted = [];
  /** @type {Set<string>} */
  const createdDirs = new Set();
  /** @type {string[]} */
  const written = [];
  const root = path.resolve(projectDir);
  try {
    for (const t of targets) {
      const dir = path.dirname(t.abs);
      for (const d of missingDirs(root, dir, io)) createdDirs.add(d);
      io.mkdirSync(dir, { recursive: true });
      attempted.push(t);
      io.writeFileSync(t.abs, t.content, 'utf8');
      written.push(t.rel);
    }
  } catch (e) {
    const problems = rollback(attempted, createdDirs, io);
    // Only claim a complete undo when the rollback itself had no problems.
    const outcome = problems.length === 0 ? 'all changes were undone' : 'some changes could not be undone (see APPLY_ROLLBACK_FAILED)';
    return { ok: false, written: [], rolledBack: true, issues: [err('APPLY_WRITE_FAILED', `Writing failed and ${outcome}: ${msgOf(e)}`), ...problems] };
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
    related = [err('APPLY_VALIDATION_FAILED', `Validation after installing failed: ${msgOf(e)}`)];
  }
  if (related.length > 0) {
    const problems = rollback(attempted, createdDirs, io);
    const outcome = problems.length === 0 ? 'so all changes were undone' : 'and some changes could not be undone (see APPLY_ROLLBACK_FAILED)';
    return { ok: false, written: [], rolledBack: true, issues: [err('APPLY_VALIDATION_FAILED', `The installed files failed validation, ${outcome}.`), ...related, ...problems] };
  }

  // 4. Success: consume each draft, only if it is inside the drafts folder. A failure here is a warning, not a failed
  // install. The warning names the draft, so with two drafts the user knows which one was kept.
  /** @type {Issue[]} */
  const issues = [];
  for (const draftPath of opts.draftPaths ?? []) {
    if (typeof draftPath !== 'string' || draftPath === '') continue;
    const abs = draftAbsOrNull(projectDir, draftPath);
    if (abs === null) {
      issues.push({ level: 'warning', code: 'APPLY_DRAFT_KEPT', path: draftPath, message: 'The draft is outside .claude/harness-kit/drafts/, so it was not deleted.' });
    } else {
      try { io.rmSync(abs, { force: true }); } catch (e) {
        issues.push({ level: 'warning', code: 'APPLY_DRAFT_KEPT', path: draftPath, message: `The draft could not be deleted: ${msgOf(e)}` });
      }
    }
  }
  return { ok: true, written, rolledBack: false, issues };
}
