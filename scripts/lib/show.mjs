// @ts-check
// `kit.mjs show <name>`: an installed harness as its install record has it, plus the state of each of its files on disk.
// `kit.mjs show <name> --file <path>` and `kit.mjs render ... --file <path>`: one agent or skill file as harness-kit
// rendered it before (from the install record) and as the plan would render it now (from the drafts).
// Read-only. Why: an edit blueprint starts from the recorded blueprint, and an override needs the current hash of each
// file the user edited, so Claude reads both here instead of opening the record and hashing files itself. And an
// override is a three-way merge: the user's changes are what differs between the earlier render and the file on disk,
// and they go on top of the new render, so Claude needs both renders printed instead of guessing generated text.
import { validateBlueprint } from './blueprint.mjs';
import { defaultIo, hashContent, readTextOrNull, resolveInProject } from './fsutil.mjs';
import { harnessRecordPath, readRecords } from './records.mjs';
import { linkedPeerOf, linkTargetsOf, recordLinksOf } from './links.mjs';
import { renderHarness } from './render.mjs';

/** @typedef {import('./types.mjs').Io} Io */
/** @typedef {import('./types.mjs').Issue} Issue */
/** @typedef {import('./types.mjs').ShowReport} ShowReport */
/** @typedef {import('./types.mjs').Blueprint} Blueprint */
/** @typedef {import('./types.mjs').Recipe} Recipe */
/** @typedef {import('./types.mjs').RenderedFile} RenderedFile */
/** @typedef {import('./types.mjs').HarnessRecord} HarnessRecord */
/** @typedef {{ ok: true, content: string } | { ok: false, issues: Issue[] }} FileResult */

/**
 * The content of a recorded file, or null when it is missing or its recorded path is not a safe project path.
 * Why the guard: a record is user-editable JSON, so its paths are never read outside the project.
 * @param {string} projectDir
 * @param {string} rel
 * @param {Io} io
 * @returns {string | null}
 */
function readRecordedFile(projectDir, rel, io) {
  let abs;
  try { abs = resolveInProject(projectDir, rel); } catch { return null; }
  return readTextOrNull(abs, io);
}

/**
 * Why a name has no installed harness to show: the issue of its record when the record exists but cannot be read
 * (RECORD_PARSE or RECORD_TOO_NEW), HARNESS_NOT_FOUND naming the installed harnesses otherwise.
 * @param {string} name
 * @param {ReturnType<typeof readRecords>} recs
 * @returns {Issue[]}
 */
function notInstalledIssues(name, recs) {
  const recordIssues = recs.issues.filter((i) => i.path === harnessRecordPath(name));
  if (recordIssues.length > 0) return recordIssues;
  const installed = [...recs.harnesses.keys()];
  const known = installed.length > 0 ? ` Installed harnesses: ${installed.join(', ')}.` : ' No harness is installed in this project.';
  return [{ level: 'error', code: 'HARNESS_NOT_FOUND', message: `No harness named '${name}' is installed in this project.${known}` }];
}

/**
 * Collects the show report of one installed harness. An unknown name is HARNESS_NOT_FOUND; a harness whose record
 * exists but cannot be read gives that record's issue (RECORD_PARSE or RECORD_TOO_NEW) instead. Never throws.
 * @param {string} projectDir
 * @param {string} name
 * @param {Io} [io]
 * @returns {{ ok: true, report: ShowReport } | { ok: false, issues: Issue[] }}
 */
export function collectShow(projectDir, name, io = defaultIo) {
  const recs = readRecords(projectDir, io);
  const rec = recs.harnesses.get(name);
  if (rec === undefined) return { ok: false, issues: notInstalledIssues(name, recs) };
  const files = rec.files.map((f) => {
    const text = readRecordedFile(projectDir, f.path, io);
    const currentSha256 = text === null ? null : hashContent(text);
    /** @type {'unchanged' | 'edited' | 'missing'} */
    const state = currentSha256 === null ? 'missing' : currentSha256 === f.sha256 ? 'unchanged' : 'edited';
    return { path: f.path, kind: f.kind, state, currentSha256, custom: typeof f.renderedSha256 === 'string' };
  });
  return {
    ok: true,
    report: {
      name: rec.name,
      kind: rec.kind,
      createdAt: rec.createdAt,
      updatedAt: rec.updatedAt,
      links: recordLinksOf(rec.blueprint),
      blueprint: rec.blueprint,
      files,
    },
  };
}

/**
 * The first error validateBlueprint reports for a recorded blueprint, or null when it is valid.
 * Why checked again: a record is user-editable JSON, and only a valid blueprint can be rendered safely.
 * @param {unknown} blueprint
 * @param {Map<string, Recipe>} recipes
 * @returns {Issue | null}
 */
function firstBlueprintError(blueprint, recipes) {
  return validateBlueprint(blueprint, { recipes }).find((i) => i.level === 'error') ?? null;
}

/**
 * One agent or skill file of a render, by its project path, or FILE_NOT_RENDERED, whose message lists the agent and
 * skill files the render does have. Only harness-owned files are printed: they are the only files an override can
 * replace, and the hook scripts are vetted recipe sources that never differ between renders.
 * @param {RenderedFile[]} files
 * @param {string} filePath the project path asked for
 * @param {{ subject: string, none: string }} words how the message names the render (`of the 'x' harness`, `this plan
 *   renders`) and what it says when the render has no agent or skill file at all
 * @returns {FileResult}
 */
function harnessFileOf(files, filePath, words) {
  const harnessFiles = files.filter((f) => f.owner === 'harness');
  const found = harnessFiles.find((f) => f.path === filePath);
  if (found !== undefined) return { ok: true, content: found.content };
  const known = harnessFiles.length > 0 ? `The files it renders: ${harnessFiles.map((f) => f.path).join(', ')}.` : words.none;
  return {
    ok: false,
    issues: [{
      level: 'error', code: 'FILE_NOT_RENDERED', path: filePath,
      message: `'${filePath}' is not an agent or skill file ${words.subject}, so there is nothing to print. Use the path exactly as the conflict or show names it. ${known}`,
    }],
  };
}

/**
 * `kit.mjs show <name> --file <path>`: one agent or skill file of an installed harness as its recorded blueprint
 * renders it with this harness-kit, with the harnesses it links to rendered from their recorded blueprints (as the
 * edit that wrote it rendered them). For a file the user edited, that is what harness-kit wrote before, so comparing
 * it with the file on disk shows exactly the user's own changes; for a file an earlier override wrote, it is the
 * render that override was made from. Read-only, never throws.
 * Errors: HARNESS_NOT_FOUND (or the record's own RECORD_PARSE or RECORD_TOO_NEW); RENDER_UNAVAILABLE when the record,
 * or the record of the harness it links to, holds no valid blueprint (a record changed by hand), so the earlier render
 * cannot be reproduced; FILE_NOT_RENDERED for a path that is not one of its agent or skill files.
 * @param {string} projectDir
 * @param {string} name
 * @param {string} filePath the file's project path (POSIX, as show and the conflict reasons print it)
 * @param {Map<string, Recipe>} recipes
 * @param {Io} [io]
 * @returns {FileResult}
 */
export function renderRecordedFile(projectDir, name, filePath, recipes, io = defaultIo) {
  const recs = readRecords(projectDir, io);
  const rec = recs.harnesses.get(name);
  if (rec === undefined) return { ok: false, issues: notInstalledIssues(name, recs) };
  /** @type {(message: string) => FileResult} */
  const unavailable = (message) => ({ ok: false, issues: [{ level: 'error', code: 'RENDER_UNAVAILABLE', path: harnessRecordPath(name), message }] });

  const invalid = firstBlueprintError(rec.blueprint, recipes);
  if (invalid !== null) {
    return unavailable(`The install record of '${name}' does not hold a valid blueprint (${invalid.code}${invalid.path ? ` at ${invalid.path}` : ''}), so harness-kit cannot render its files as it wrote them. The record was changed by hand: restore it from version control or a backup, then run again.`);
  }
  const own = /** @type {Blueprint} */ (rec.blueprint);
  // The linked harnesses as their records have them: an edit that changes one of a linked pair renders both, so the
  // records always hold the blueprints the link sections were rendered from.
  /** @type {Map<string, Blueprint>} */
  const peers = new Map();
  for (const { target } of linkTargetsOf(own)) {
    const peer = recs.harnesses.get(target);
    if (peer !== undefined && firstBlueprintError(peer.blueprint, recipes) === null) peers.set(target, peer.blueprint);
  }
  const link = linkedPeerOf(own, peers);
  if (link !== null && link.peer === undefined) {
    return unavailable(`'${name}' links to '${link.name}', but no readable install record of '${link.name}' holds a valid blueprint, so the link sections of its files cannot be rendered as harness-kit wrote them. Restore the install record of '${link.name}', then run again.`);
  }
  /** @type {RenderedFile[]} */
  let files;
  try {
    files = renderHarness(own, recipes, peers);
  } catch (e) {
    // Defensive: a blueprint that validates renders. If it does not, say so instead of failing with a stack.
    return unavailable(`The recorded blueprint of '${name}' could not be rendered (${e instanceof Error ? e.message : String(e)}).`);
  }
  return harnessFileOf(files, filePath, {
    subject: `of the '${name}' harness`,
    none: `The '${name}' harness renders no agent or skill file.`,
  });
}

/**
 * `kit.mjs render ... --file <path>`: one agent or skill file as a plan renders it (`plan.rendered`, from
 * computePlan with `withRendered`): the render, never an override's content, so it is what harness-kit would write
 * now if the file held no change of the user's. FILE_NOT_RENDERED for a path that is not one of the plan's agent or
 * skill files (a file the plan deletes, a hook script, a path of no harness in the plan).
 * @param {import('./types.mjs').PlanResult} plan
 * @param {string} filePath the file's project path
 * @returns {FileResult}
 */
export function plannedFileOf(plan, filePath) {
  return harnessFileOf(plan.rendered ?? [], filePath, {
    subject: 'this plan renders',
    none: 'This plan renders no agent or skill file (it only removes harnesses).',
  });
}
