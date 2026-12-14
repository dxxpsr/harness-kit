// @ts-check
// Edit plans (`computePlan` with `deps.edit`): what changing an installed harness does to each of its files. It holds the
// per-file decision table, the override checks, the files a harness no longer has, the removal of a whole harness, the
// shared hook scripts no harness uses any more, and the link checks of the state after the plan (where the linked
// harnesses of an edit come from, and which installed harnesses an edit changes). Pure functions over the render, the
// records and a disk reader; plan.mjs assembles the plan from them.
// Why a module of its own: the decision table is what keeps a file the user edited by hand from being overwritten from
// the blueprint, so it lives in one place the tests can pin row by row.
import { isDeepStrictEqual } from 'node:util';
import { outputDirOf, validateBlueprint } from './blueprint.mjs';
import { NAME_PATTERN } from './constants.mjs';
import { parseFrontmatter } from './frontmatter.mjs';
import { hashContent } from './fsutil.mjs';
import { aKindRef, checkGeneratedNameClashes, docsOverlapOf, foldersOverlap, linkedPeerOf, linkTargetsOf, recordLinksOf } from './links.mjs';
import { hookScriptPath } from './recipes.mjs';
import { harnessRecordPath, mergeScriptUsers, toFileRecord } from './records.mjs';
import { renderHarness } from './render.mjs';
import { issue, issueAt, reasonOf, ref, refOf } from './messages.mjs';

/** @typedef {import('./types.mjs').Issue} Issue */
/** @typedef {import('./types.mjs').Blueprint} Blueprint */
/** @typedef {import('./types.mjs').Recipe} Recipe */
/** @typedef {import('./types.mjs').Override} Override */
/** @typedef {import('./types.mjs').FileKind} FileKind */
/** @typedef {import('./types.mjs').FileRecord} FileRecord */
/** @typedef {import('./types.mjs').HarnessRecord} HarnessRecord */
/** @typedef {import('./types.mjs').ProjectRecord} ProjectRecord */
/** @typedef {import('./types.mjs').RenderedFile} RenderedFile */
/** @typedef {import('./types.mjs').PlanEntry} PlanEntry */
/** @typedef {import('./types.mjs').ScriptUser} ScriptUser */
/** @typedef {(rel: string) => string | null} ReadDisk */

const ENV_GUARD_SCRIPT = hookScriptPath('env-guard');

// The only paths an edit deletes as harness files: an agent file or the SKILL.md of a skill folder, named the way
// harness-kit names them. Why: a record is user-editable JSON, so a path it lists is never deleted on its word alone
// (no other folder, no `..`, no file harness-kit does not write).
const HARNESS_FILE_PATH = /^\.claude\/(?:agents\/[a-z0-9-]+\.md|skills\/[a-z0-9-]+\/SKILL\.md|skills\/[a-z0-9-]+-sdd\/sdd\.mjs)$/;
// The only paths an edit deletes as shared hook scripts (env-guard is excluded separately: it belongs to the protection).
const HOOK_SCRIPT_PATH = /^\.claude\/hooks\/harness-kit\/[a-z0-9-]+\.mjs$/;

// The reasons of the entries below are catalog keys (scripts/lib/messages.mjs): `reason` is their English text, and the
// preview prints them in the chosen language. A deleted file the user edited gets the `...Edited` reason, which adds
// that the backup keeps their version.

// The only paths a removal deletes as an install record: a harness record harness-kit names after the harness.
const HARNESS_RECORD_PATH = /^\.claude\/harness-kit\/[a-z0-9-]+\.json$/;

/**
 * The conflict reason for a file the change touches that holds the user's own content. It names the two read-only
 * commands that print the file as harness-kit rendered it before (`show --file`) and as it would render it now
 * (`render --file`), and the file's current hash, so Claude can write the override (the user's changes, found by
 * comparing the file with the first, made in the second, plus that baseHash) without guessing any generated text.
 * One line: the preview prints it under the file's `[conflict]` entry. The commands read the same in every language.
 * @param {boolean} edited true when the file changed by hand since it was written; false when only an earlier override wrote it
 * @param {string} harness the name of the harness the file belongs to
 * @param {string} filePath the file's project path
 * @param {string} currentHash
 * @returns {ReturnType<typeof reasonOf>} the entry's reason fields
 */
function ownContentReason(edited, harness, filePath, currentHash) {
  return reasonOf(edited ? 'reason.ownContentEdited' : 'reason.ownContentOverride', { harness, path: filePath, hash: currentHash });
}

/**
 * Decides one harness-owned file the new blueprint of an installed harness renders (the decision table of the phase 4
 * plan). `touched`: the new render differs from the previous render (`renderedSha256`, else `sha256`); `edited`: the file
 * on disk differs from what was written (`sha256`); `custom`: an earlier override wrote it (`renderedSha256` is set).
 * Returns the plan entry and the file's entry in the new harness record (null for a conflict: the plan cannot be applied).
 * @param {RenderedFile} f
 * @param {{ harness: string, record: FileRecord | undefined, override: Override | undefined, disk: string | null }} state
 *   the harness the file belongs to (named in a conflict reason), the file's entry in the previous record, its override
 *   (only one checkOverrides accepted), and its content on disk now
 * @returns {{ entry: PlanEntry, fileRecord: FileRecord | null }}
 */
export function decideHarnessFile(f, { harness, record, override, disk }) {
  const renderedHash = hashContent(f.content);
  const diskHash = disk === null ? null : hashContent(disk);

  // Not in the previous record: a file this harness never wrote, decided like an install.
  if (record === undefined) {
    if (diskHash === null) return { entry: { ...f, status: 'new' }, fileRecord: toFileRecord(f) };
    if (diskHash === renderedHash) return { entry: { ...f, status: 'same' }, fileRecord: toFileRecord(f) };
    return { entry: { ...f, status: 'conflict', ...reasonOf('reason.notRecorded') }, fileRecord: null };
  }
  // A recorded file that is gone is written again; there is no user content left to keep.
  if (diskHash === null) return { entry: { ...f, status: 'new', ...reasonOf('reason.missing') }, fileRecord: toFileRecord(f) };

  // An override is the user's file content plus the change: written as given, and recorded with the render's hash so
  // the next edit knows whether it touches the file.
  if (override !== undefined) {
    const writtenHash = hashContent(override.content);
    /** @type {FileRecord} */
    const fileRecord = { path: f.path, kind: f.kind, sha256: writtenHash };
    if (writtenHash !== renderedHash) fileRecord.renderedSha256 = renderedHash;
    const entry = writtenHash === diskHash
      ? { ...f, content: override.content, status: /** @type {const} */ ('same') }
      : { ...f, content: override.content, status: /** @type {const} */ ('update'), diskSha256: diskHash };
    return { entry, fileRecord };
  }

  const touched = renderedHash !== (record.renderedSha256 ?? record.sha256);
  const edited = diskHash !== record.sha256;
  const custom = record.renderedSha256 !== undefined;
  if (!touched) {
    // The record entry stays as it is (a custom file keeps its renderedSha256).
    if (!edited) return { entry: { ...f, status: 'same' }, fileRecord: { ...record } };
    return { entry: { ...f, status: 'skip', ...reasonOf('reason.skip') }, fileRecord: { ...record } };
  }
  if (!edited && !custom) {
    if (diskHash === renderedHash) return { entry: { ...f, status: 'same' }, fileRecord: toFileRecord(f) };
    return { entry: { ...f, status: 'update', diskSha256: diskHash }, fileRecord: toFileRecord(f) };
  }
  return { entry: { ...f, status: 'conflict', ...ownContentReason(edited, harness, f.path, diskHash) }, fileRecord: null };
}

/**
 * OVERRIDE_NOT_IN_EDIT for a blueprint whose overrides can never apply: outside an edit plan, or for a harness that is
 * not installed (the edit plan installs it as a new harness, which has no files the user edited). An empty list is no
 * override. Paths are not labeled (plan adds the pair label).
 * @param {Blueprint} bp a blueprint that passed validateBlueprint
 * @param {boolean} edit
 * @param {boolean} installed
 * @returns {Issue[]}
 */
export function overridesNotAllowed(bp, edit, installed) {
  if (!Array.isArray(bp.overrides) || bp.overrides.length === 0 || (edit && installed)) return [];
  return [!edit
    ? issue('error', 'OVERRIDE_NOT_IN_EDIT', 'issue.OVERRIDE_NOT_IN_EDIT.notEdit', undefined, 'overrides')
    : issue('error', 'OVERRIDE_NOT_IN_EDIT', 'issue.OVERRIDE_NOT_IN_EDIT.notInstalled', { name: bp.name }, 'overrides')];
}

/**
 * Checks the overrides of an installed harness's edit blueprint against its render, its record and the disk. An
 * override is accepted only for a harness file this blueprint renders (OVERRIDE_PATH_UNKNOWN otherwise) that the user
 * edited or an earlier override wrote (OVERRIDE_NOT_NEEDED otherwise: change the blueprint instead), only while
 * the file's hash still equals its baseHash (OVERRIDE_STALE otherwise), and only when it keeps the frontmatter hooks
 * of the render (OVERRIDE_HOOKS_CHANGED otherwise, see sameHooks). A rejected override is not used.
 * Issue paths are the blueprint field paths, without the pair label.
 * @param {Blueprint} bp
 * @param {RenderedFile[]} harnessFiles the harness-owned files bp renders
 * @param {HarnessRecord} prev the harness's current record
 * @param {ReadDisk} readDisk
 * @returns {{ accepted: Map<string, Override>, issues: Issue[] }}
 */
export function checkOverrides(bp, harnessFiles, prev, readDisk) {
  /** @type {Map<string, Override>} */
  const accepted = new Map();
  /** @type {Issue[]} */
  const issues = [];
  /** @type {(code: string, key: string, params: import('./messages.mjs').MessageParams, path: string) => void} */
  const err = (code, key, params, path) => { issues.push(issue('error', code, key, params, path)); };
  const renderedPaths = new Set(harnessFiles.map((f) => f.path));
  (bp.overrides ?? []).forEach((o, i) => {
    const base = `overrides[${i}]`;
    if (!renderedPaths.has(o.path)) {
      err('OVERRIDE_PATH_UNKNOWN', 'issue.OVERRIDE_PATH_UNKNOWN', { path: o.path, name: bp.name }, `${base}.path`);
      return;
    }
    const record = prev.files.find((r) => r.path === o.path);
    const disk = readDisk(o.path);
    const diskHash = disk === null ? null : hashContent(disk);
    const edited = record !== undefined && diskHash !== null && diskHash !== record.sha256;
    const custom = record?.renderedSha256 !== undefined;
    if (!edited && !custom) {
      const key = record === undefined
        ? 'issue.OVERRIDE_NOT_NEEDED.new'
        : diskHash === null ? 'issue.OVERRIDE_NOT_NEEDED.missing' : 'issue.OVERRIDE_NOT_NEEDED.unchanged';
      err('OVERRIDE_NOT_NEEDED', key, { path: o.path }, `${base}.path`);
      return;
    }
    if (diskHash === null) {
      err('OVERRIDE_STALE', 'issue.OVERRIDE_STALE.missing', { path: o.path }, `${base}.baseHash`);
      return;
    }
    if (o.baseHash !== diskHash) {
      err('OVERRIDE_STALE', 'issue.OVERRIDE_STALE.hash', { path: o.path, hash: diskHash }, `${base}.baseHash`);
      return;
    }
    const rendered = /** @type {RenderedFile} */ (harnessFiles.find((f) => f.path === o.path));
    if (!sameHooks(o.content, rendered.content)) {
      err('OVERRIDE_HOOKS_CHANGED', 'issue.OVERRIDE_HOOKS_CHANGED', { path: o.path }, `${base}.content`);
      return;
    }
    accepted.set(o.path, o);
  });
  return { accepted, issues };
}

/**
 * Whether an override keeps the frontmatter `hooks` of the rendered file (deep equality of the parsed values; both
 * absent counts as equal). An override without frontmatter, or whose frontmatter cannot be parsed, counts as keeping
 * them: the file checks report it as an error on their own (FM_MISSING, FM_PARSE), which says more than this check.
 * Why the check: the shared hook scripts' users are computed from the blueprint's hooks, so a hook added only in an
 * override could lose its script when another harness stops using it.
 * @param {string} overrideContent
 * @param {string} renderedContent
 * @returns {boolean}
 */
function sameHooks(overrideContent, renderedContent) {
  let proposed;
  try {
    proposed = parseFrontmatter(overrideContent);
  } catch {
    return true;
  }
  if (!proposed.hasFrontmatter) return true;
  // Defensive: harness-kit renders every agent and skill file with frontmatter it can parse.
  let rendered;
  try {
    rendered = parseFrontmatter(renderedContent);
  } catch {
    return true;
  }
  return isDeepStrictEqual(proposed.data.hooks, rendered.data.hooks);
}

/**
 * The files in an installed harness's record that the plan no longer renders: each one still on disk becomes a `delete`
 * entry (moved to the backup by apply); one already gone gets no entry (its record entry is simply dropped). A recorded
 * path that is not a harness file harness-kit writes is a conflict instead: it is never deleted on a record's word.
 * With `opts.removed` (the plan removes the whole harness, `--remove`) every recorded file the plan does not render
 * goes, and the reasons say that the harness is removed. A path the plan renders (for another harness of the plan) is
 * left to that harness's decision, so it is never deleted and written by one plan.
 * @param {HarnessRecord} prev
 * @param {Set<string>} renderedPaths every path the plan renders
 * @param {ReadDisk} readDisk
 * @param {{ removed?: boolean }} [opts]
 * @returns {PlanEntry[]}
 */
export function removedHarnessFiles(prev, renderedPaths, readDisk, opts = {}) {
  const removed = opts.removed === true;
  /** @type {PlanEntry[]} */
  const entries = [];
  for (const r of prev.files) {
    if (renderedPaths.has(r.path)) continue;
    const kind = /** @type {FileKind} */ (r.kind);
    if (!HARNESS_FILE_PATH.test(r.path)) {
      entries.push({ path: r.path, kind, owner: 'harness', content: '', status: 'conflict', ...reasonOf('reason.recordForeignPath', { name: prev.name }) });
      continue;
    }
    const disk = readDisk(r.path);
    if (disk === null) continue;
    const diskHash = hashContent(disk);
    const unchanged = diskHash === r.sha256;
    // Why each file goes, said for each of them in the file list of the preview.
    const reason = removed
      ? reasonOf(unchanged ? 'reason.removedFile' : 'reason.removedFileEdited', { name: prev.name })
      : reasonOf(unchanged ? 'reason.delete' : 'reason.deleteEdited');
    entries.push({ path: r.path, kind, owner: 'harness', content: '', status: 'delete', diskSha256: diskHash, ...reason });
  }
  return entries;
}

/**
 * The `delete` entry of the install record of a harness the plan removes. The record is deleted (to the backup) only
 * from the path harness-kit writes it to, `.claude/harness-kit/<name>.json`, and only when the file there is this
 * harness's record; anything else is a conflict with the reason. Why: a record is user-editable JSON (its file can be
 * renamed or its name changed), and removing a harness must never delete another file, nor leave the harness installed
 * under another file name.
 * @param {HarnessRecord} rec
 * @param {ReadDisk} readDisk
 * @returns {PlanEntry}
 */
export function removedRecordEntry(rec, readDisk) {
  const p = harnessRecordPath(rec.name);
  /** @type {(reason: ReturnType<typeof reasonOf>) => PlanEntry} */
  const conflict = (reason) => ({ path: p, kind: 'record', owner: 'harness', content: '', status: 'conflict', ...reason });
  const notStored = reasonOf('reason.recordNotStored', { name: rec.name, path: p });
  if (!HARNESS_RECORD_PATH.test(p) || p.endsWith('/_project.json')) return conflict(notStored);
  const disk = readDisk(p);
  if (disk === null) return conflict(notStored);
  /** @type {unknown} */
  let data;
  try { data = JSON.parse(disk); } catch { data = null; }
  const name = typeof data === 'object' && data !== null && !Array.isArray(data) ? /** @type {Record<string, unknown>} */ (data).name : undefined;
  if (name !== rec.name) return conflict(notStored);
  return {
    path: p, kind: 'record', owner: 'harness', content: '', status: 'delete', diskSha256: hashContent(disk),
    ...reasonOf('reason.removedRecord', { name: rec.name }),
  };
}

/**
 * Checks the harnesses an edit plan removes (`--remove`): each must be installed (HARNESS_NOT_FOUND, naming the
 * installed harnesses, or the record issue when its record exists but cannot be read), named once among the removals
 * and not also given as a blueprint of the plan (EDIT_DUPLICATE). Returns the records of the harnesses that pass, in
 * the order given.
 * @param {string[]} names the names given with --remove
 * @param {Blueprint[]} bps the blueprints of the plan
 * @param {Map<string, HarnessRecord>} harnesses the installed harnesses
 * @param {Issue[]} recordIssues the issues of readRecords
 * @returns {{ removed: Map<string, HarnessRecord>, issues: Issue[] }}
 */
export function checkRemovals(names, bps, harnesses, recordIssues) {
  /** @type {Map<string, HarnessRecord>} */
  const removed = new Map();
  /** @type {Issue[]} */
  const issues = [];
  /** @type {Set<string>} */
  const seen = new Set();
  /** @type {Set<string>} */
  const reported = new Set();
  const planNames = new Set(bps.map((bp) => bp.name));
  for (const name of names) {
    if (seen.has(name)) {
      if (!reported.has(name)) {
        reported.add(name);
        issues.push(issue('error', 'EDIT_DUPLICATE', 'issue.EDIT_DUPLICATE.removeTwice', { name }));
      }
      continue;
    }
    seen.add(name);
    if (planNames.has(name)) {
      issues.push(issue('error', 'EDIT_DUPLICATE', 'issue.EDIT_DUPLICATE.removeAndBlueprint', { name }));
      continue;
    }
    const rec = harnesses.get(name);
    if (rec === undefined) {
      const unreadable = NAME_PATTERN.test(name) ? recordIssues.find((i) => i.path === harnessRecordPath(name)) : undefined;
      if (unreadable !== undefined) {
        // The record's own issue is part of the message, in the same language.
        issues.push(issue('error', 'HARNESS_NOT_FOUND', 'issue.HARNESS_NOT_FOUND.removeUnreadable', { name, reason: refOf(unreadable) }));
      } else {
        const installed = [...harnesses.keys()];
        issues.push(installed.length > 0
          ? issue('error', 'HARNESS_NOT_FOUND', 'issue.HARNESS_NOT_FOUND.removeListed', { name, list: installed.join(', ') })
          : issue('error', 'HARNESS_NOT_FOUND', 'issue.HARNESS_NOT_FOUND.removeNone', { name }));
      }
      continue;
    }
    removed.set(name, rec);
  }
  return { removed, issues };
}

/**
 * The shared hook scripts that lose their last user in this plan (decision 6). The harnesses in `rebuilt` are removed
 * from every script's users and `users` added back (see mergeScriptUsers); a script that had users before and has none
 * after is no longer needed. Such a script is deleted (a `delete` entry, owner project) when its content still matches
 * the project record; one the user changed is kept with a HOOK_SCRIPT_KEPT warning; one already gone is only dropped
 * from the record. `dropFiles` lists the paths to remove from the project record's files. env-guard is never touched:
 * it belongs to the project protection, not to a harness.
 * @param {ProjectRecord | null} project
 * @param {Set<string>} rebuilt the harnesses of the plan, whose previous script uses are replaced
 * @param {ScriptUser[]} users the scripts each harness of the plan uses now
 * @param {ReadDisk} readDisk
 * @returns {{ entries: PlanEntry[], issues: Issue[], dropFiles: string[] }}
 */
export function planScriptCleanup(project, rebuilt, users, readDisk) {
  /** @type {PlanEntry[]} */
  const entries = [];
  /** @type {Issue[]} */
  const issues = [];
  /** @type {string[]} */
  const dropFiles = [];
  if (project === null) return { entries, issues, dropFiles };
  const before = project.scriptUsers ?? {};
  const after = mergeScriptUsers(before, users, rebuilt);
  for (const p of Object.keys(before).sort()) {
    if (after[p] !== undefined || (before[p] ?? []).length === 0) continue;
    if (p === ENV_GUARD_SCRIPT || !HOOK_SCRIPT_PATH.test(p)) continue;
    const disk = readDisk(p);
    if (disk === null) { dropFiles.push(p); continue; }
    const diskHash = hashContent(disk);
    const recorded = project.files.find((f) => f.path === p);
    if (recorded !== undefined && recorded.sha256 === diskHash) {
      entries.push({ path: p, kind: 'hook-script', owner: 'project', content: '', status: 'delete', diskSha256: diskHash, ...reasonOf('reason.scriptDelete') });
      dropFiles.push(p);
    } else {
      issues.push(issueAt('warning', 'HOOK_SCRIPT_KEPT', p, 'issue.HOOK_SCRIPT_KEPT.unused', { path: p }));
    }
  }
  return { entries, issues, dropFiles };
}

/**
 * The plan-level checks of an edit plan that stand in for the pair rules (which edit plans do not run): no harness named
 * by two blueprints (EDIT_DUPLICATE), no agent or skill name two blueprints would both install (NAME_COLLISION), and
 * the same `projectBaseline` in every blueprint (PROJECT_BASELINE_MISMATCH).
 * Why: two blueprints rendering the same harness file cannot be planned at all; and the project protection is shared,
 * planned from the first blueprint (its settings entries and the preview's label), so blueprints that ask for different
 * protection would make the result depend on the order of the files.
 * @param {Blueprint[]} bps blueprints that passed validateBlueprint
 * @returns {Issue[]}
 */
export function checkEditBlueprints(bps) {
  /** @type {Issue[]} */
  const issues = [];
  /** @type {Set<string>} */
  const reported = new Set();
  bps.forEach((a, i) => {
    for (const b of bps.slice(i + 1)) {
      if (a.name !== b.name) {
        issues.push(...checkGeneratedNameClashes(a, b));
      } else if (!reported.has(a.name)) {
        reported.add(a.name);
        issues.push(issue('error', 'EDIT_DUPLICATE', 'issue.EDIT_DUPLICATE.blueprintTwice', { name: a.name }));
      }
    }
  });
  const [first, ...rest] = bps;
  const differing = rest.filter((bp) => !isDeepStrictEqual(bp.projectBaseline, first.projectBaseline)).map((bp) => `'${bp.name}'`);
  if (differing.length > 0) {
    issues.push(issue('error', 'PROJECT_BASELINE_MISMATCH', 'issue.PROJECT_BASELINE_MISMATCH', { names: differing.join(', '), first: first.name }));
  }
  return issues;
}

/** @typedef {'links.planFrom' | 'links.feeds'} LinkField */

/**
 * The link field a link path belongs to (`links.feeds[1]` is in `links.feeds`).
 * @param {string} path
 * @returns {LinkField}
 */
const fieldOf = (path) => (path.startsWith('links.planFrom') ? 'links.planFrom' : 'links.feeds');

/**
 * What the harness at the other end of a link in `field` must be: its kind, and the field in which it names this one.
 * @param {LinkField} field
 * @returns {{ kind: 'planning' | 'execution', backField: LinkField }}
 */
const otherEndOf = (field) => (field === 'links.planFrom'
  ? { kind: 'planning', backField: 'links.feeds' }
  : { kind: 'execution', backField: 'links.planFrom' });

/**
 * How the other end of a link names this harness back, as an instruction (`add "a" to links.feeds`), for a message.
 * @param {LinkField} backField
 * @param {string} name
 * @returns {import('./messages.mjs').MessageRef}
 */
const linkBackFix = (backField, name) => (backField === 'links.feeds' ? ref('phrase.linkBackFeeds', { name }) : ref('phrase.linkBackPlanFrom', { name }));

/**
 * Whether `other` is the harness a link of `name` in `field` needs: of the right kind, and naming `name` back.
 * @param {Blueprint} other
 * @param {string} name
 * @param {LinkField} field
 * @returns {boolean}
 */
function linksBack(other, name, field) {
  const want = otherEndOf(field);
  if (other.kind !== want.kind) return false;
  const links = other.links ?? null;
  if (links === null) return false;
  return want.backField === 'links.feeds' ? (links.feeds ?? []).includes(name) : links.planFrom === name;
}

/**
 * Whether two renders are the same files with the same content.
 * @param {RenderedFile[]} a
 * @param {RenderedFile[]} b
 * @returns {boolean}
 */
const sameFiles = (a, b) => a.length === b.length && a.every((f, i) => f.path === b[i].path && f.content === b[i].content);

/**
 * The link checks of an edit plan (builder decision 7) and the linked harnesses each blueprint of the plan renders with.
 * The state after the plan is the installed harnesses minus the removed ones, with the plan's blueprints replacing or
 * adding theirs; an installed harness's blueprint is its recorded one, used only when it still validates (a record is
 * user-editable JSON).
 * - Each link of a plan blueprint must name a harness of that state (LINK_TARGET_UNKNOWN: not installed and not in
 *   the plan, removed by it, or installed with an invalid recorded blueprint), of the right kind, that links back to
 *   it (LINK_NOT_MUTUAL; the message says which side to change). That harness is its peer for rendering.
 * - An installed harness outside the plan whose links name a harness the plan changes or removes must be in the plan
 *   when it would change (LINKED_PEER_NOT_IN_PLAN, one issue per reason): it links to a removed harness, the plan's
 *   blueprint no longer links back to it (or changed kind), its recorded blueprint is invalid, or its files rendered
 *   with the plan's blueprint of its linked harness differ from its files rendered with the recorded one (the link
 *   sections name that harness's output folder).
 * - A planning and an execution harness of that state linked by one of them, at least one of the two in the plan,
 *   must not have equal or nested output folders (LINK_FOLDERS_OVERLAP, compared like a pair: by segments, ignoring
 *   case; a link to a harness of the wrong kind is LINK_NOT_MUTUAL already, and its folders are not compared).
 * Links among installed harnesses the plan does not touch are not checked: their inconsistencies are older than the
 * plan, and validate reports them.
 * Issues of a plan blueprint (`issues[i]`) carry the field path, unlabeled (plan adds the label); the others
 * (`planIssues`) have no path and name the harnesses.
 * @param {Blueprint[]} bps blueprints that passed validateBlueprint
 * @param {Set<string>} removed the installed harnesses the plan removes (checkRemovals passed them)
 * @param {Map<string, HarnessRecord>} harnesses the installed harnesses
 * @param {Map<string, Recipe>} recipes
 * @returns {{ peers: Array<Map<string, Blueprint>>, issues: Issue[][], planIssues: Issue[] }}
 */
export function checkEditLinks(bps, removed, harnesses, recipes) {
  /** @type {Map<string, Blueprint>} */
  const planned = new Map(bps.map((bp) => [bp.name, bp]));
  /** @type {Map<string, Blueprint | null>} */
  const recordCache = new Map();
  /**
   * The recorded blueprint of an installed harness as it is before the plan, or null when it is not installed or its
   * record does not hold a valid blueprint.
   * @param {string} name
   * @returns {Blueprint | null}
   */
  const recorded = (name) => {
    const cached = recordCache.get(name);
    if (cached !== undefined) return cached;
    const rec = harnesses.get(name);
    const bp = rec !== undefined && !validateBlueprint(rec.blueprint, { recipes }).some((i) => i.level === 'error') ? rec.blueprint : null;
    recordCache.set(name, bp);
    return bp;
  };
  /** @param {string} name @returns {Blueprint | null} the harness's blueprint after the plan (null: it will not exist) */
  const after = (name) => planned.get(name) ?? (removed.has(name) ? null : recorded(name));

  /** @type {Map<string, [Blueprint, Blueprint]>} linked harnesses of the state after the plan, at least one in the plan */
  const linkedPairs = new Map();
  /** @param {Blueprint} a @param {Blueprint} b */
  const notePair = (a, b) => {
    const key = [a.name, b.name].sort().join('\n');
    if (!linkedPairs.has(key)) linkedPairs.set(key, [a, b]);
  };

  // 1. The blueprints of the plan.
  /** @type {Array<Map<string, Blueprint>>} */
  const peers = bps.map(() => new Map());
  /** @type {Issue[][]} */
  const issues = bps.map(() => []);
  bps.forEach((bp, i) => {
    for (const { path, target } of linkTargetsOf(bp)) {
      /** @type {(code: string, key: string, params: import('./messages.mjs').MessageParams) => void} */
      const err = (code, key, params) => { issues[i].push(issue('error', code, key, params, path)); };
      const other = after(target);
      if (other === null) {
        const key = removed.has(target) ? 'issue.LINK_TARGET_UNKNOWN.removed'
          : !harnesses.has(target) ? 'issue.LINK_TARGET_UNKNOWN.missing' : 'issue.LINK_TARGET_UNKNOWN.invalid';
        err('LINK_TARGET_UNKNOWN', key, { path, target });
        continue;
      }
      peers[i].set(target, other);
      const field = fieldOf(path);
      const want = otherEndOf(field);
      // Only a link between a planning and an execution harness shares handoffs, so only such a pair has its folders checked.
      if (other.kind === want.kind) notePair(bp, other);
      if (linksBack(other, bp.name, field)) continue;
      const inPlan = planned.has(target);
      if (other.kind !== want.kind) {
        err('LINK_NOT_MUTUAL', inPlan ? 'issue.LINK_NOT_MUTUAL.wrongKindInPlan' : 'issue.LINK_NOT_MUTUAL.wrongKindInstalled', {
          path, name: bp.name, target, field, otherKind: aKindRef(other.kind), wantKind: aKindRef(want.kind),
        });
      } else {
        err('LINK_NOT_MUTUAL', inPlan ? 'issue.LINK_NOT_MUTUAL.noLinkBackInPlan' : 'issue.LINK_NOT_MUTUAL.noLinkBackInstalled', {
          path, name: bp.name, target, backField: want.backField, fix: linkBackFix(want.backField, bp.name),
        });
      }
    }
  });

  // 2. Installed harnesses outside the plan whose links name a harness the plan changes or removes.
  /** @type {Issue[]} */
  const planIssues = [];
  for (const [name, rec] of harnesses) {
    if (planned.has(name) || removed.has(name)) continue;
    const links = recordLinksOf(rec.blueprint);
    if (links === null) continue;
    /** @type {Array<{ field: LinkField, target: string }>} */
    const targets = [
      ...(links.planFrom === undefined ? [] : [{ field: /** @type {LinkField} */ ('links.planFrom'), target: links.planFrom }]),
      ...(links.feeds ?? []).map((target) => ({ field: /** @type {LinkField} */ ('links.feeds'), target })),
    ];
    const touched = targets.filter((t) => planned.has(t.target) || removed.has(t.target));
    if (touched.length === 0) continue;
    const own = recorded(name);
    // Each reason names what to add: the blueprint of this harness, which show prints as the starting point.
    /** @type {import('./messages.mjs').MessageRef[]} */
    const reasons = [];
    let invalidReported = false;
    for (const { field, target } of touched) {
      if (removed.has(target)) {
        reasons.push(ref('issue.LINKED_PEER_NOT_IN_PLAN.removed', { name, target, field }));
        continue;
      }
      if (own === null) {
        if (!invalidReported) reasons.push(ref('issue.LINKED_PEER_NOT_IN_PLAN.invalid', { name, target, field }));
        invalidReported = true;
        continue;
      }
      const other = /** @type {Blueprint} */ (planned.get(target));
      const want = otherEndOf(field);
      if (other.kind === want.kind) notePair(own, other);
      if (linksBack(other, name, field)) continue;
      reasons.push(other.kind !== want.kind
        ? ref('issue.LINKED_PEER_NOT_IN_PLAN.wrongKind', { name, target, field, otherKind: aKindRef(other.kind), wantKind: aKindRef(want.kind) })
        : ref('issue.LINKED_PEER_NOT_IN_PLAN.noLinkBack', { name, target, field, backField: want.backField, fix: linkBackFix(want.backField, name) }));
    }
    if (reasons.length === 0 && own !== null) {
      const change = renderedChange(name, own, planned, recorded, recipes);
      if (change !== null) reasons.push(change);
    }
    for (const reason of reasons) planIssues.push(issue('error', 'LINKED_PEER_NOT_IN_PLAN', reason.key, reason.params));
  }

  // 3. Linked harnesses keep their own output folders.
  for (const [a, b] of linkedPairs.values()) {
    const dirA = outputDirOf(a);
    const dirB = outputDirOf(b);
    const docsOverlap = docsOverlapOf(a, b);
    if (docsOverlap !== null) planIssues.push(issue('error', 'LINK_FOLDERS_OVERLAP', 'issue.LINK_FOLDERS_OVERLAP', docsOverlap));
    if (!foldersOverlap(dirA, dirB)) continue;
    const field = (/** @type {Blueprint} */ bp) => (bp.kind === 'planning' ? 'outputsDir' : 'workDir');
    planIssues.push(issue('error', 'LINK_FOLDERS_OVERLAP', 'issue.LINK_FOLDERS_OVERLAP', {
      a: a.name, b: b.name, dirA, fieldA: field(a), dirB, fieldB: field(b),
    }));
  }
  return { peers, issues, planIssues };
}

/**
 * Why an installed harness outside the plan would get other files because the plan changes the harness its link
 * sections name (its `planFrom` harness, or its first `feeds` harness): its recorded blueprint rendered with that
 * harness's blueprint from the plan, compared with the same blueprint rendered with that harness's recorded one. Null
 * when the files are the same, or when the linked harness is not in the plan. When there is nothing to compare with
 * (the linked harness was not installed, or its record holds no valid blueprint) the files count as changed: the plan
 * would write the link sections from a blueprint they were never rendered with.
 * @param {string} name the installed harness's name
 * @param {Blueprint} own the installed harness's recorded blueprint (valid)
 * @param {Map<string, Blueprint>} planned the blueprints of the plan, by name
 * @param {(name: string) => Blueprint | null} recorded the valid recorded blueprint of an installed harness
 * @param {Map<string, Recipe>} recipes
 * @returns {import('./messages.mjs').MessageRef | null} the LINKED_PEER_NOT_IN_PLAN message that says why
 */
function renderedChange(name, own, planned, recorded, recipes) {
  const link = linkedPeerOf(own, planned);
  if (link === null || link.peer === undefined) return null;
  const params = { name, link: link.name };
  const before = recorded(link.name);
  if (before === null) return ref('issue.LINKED_PEER_NOT_IN_PLAN.renderNoRecord', params);
  try {
    const was = renderHarness(own, recipes, new Map([[link.name, before]]));
    const now = renderHarness(own, recipes, new Map([[link.name, link.peer]]));
    if (sameFiles(was, now)) return null;
  } catch {
    // Defensive: a recorded blueprint that validates renders; if it does not, the files cannot be shown to stay.
  }
  return ref('issue.LINKED_PEER_NOT_IN_PLAN.renderChanged', params);
}
