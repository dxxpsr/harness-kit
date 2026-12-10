// @ts-check
// `kit.mjs show <name>`: an installed harness as its install record has it, plus the state of each of its files on disk.
// `kit.mjs show <name> --file <path>` and `kit.mjs render ... --file <path>`: one agent or skill file as harness-kit
// rendered it before (from the install record) and as the plan would render it now (from the drafts).
// Read-only. Why: an edit blueprint starts from the recorded blueprint, and an override needs the current hash of each
// file the user edited, so Claude reads both here instead of opening the record and hashing files itself. And an
// override is a three-way merge: the user's changes are what differs between the earlier render and the file on disk,
// and they go on top of the new render, so Claude needs both renders printed instead of guessing generated text.
// After a harness-kit update the earlier render is made by the new renderer, so it may differ from what was written
// even where the user changed nothing: `renderChanged` (show) and a warning line (show --file) say so for each file, so
// a difference that comes from the renderer is not taken for the user's own edit.
import { validateBlueprint } from './blueprint.mjs';
import { defaultIo, hashContent, readTextOrNull, resolveInProject } from './fsutil.mjs';
import { harnessRecordPath, readRecords } from './records.mjs';
import { linkedPeerOf, linkTargetsOf, recordLinksOf } from './links.mjs';
import { renderHarness } from './render.mjs';
import { issue, issueAt } from './messages.mjs';

/** @typedef {import('./types.mjs').Io} Io */
/** @typedef {import('./types.mjs').Issue} Issue */
/** @typedef {import('./types.mjs').ShowReport} ShowReport */
/** @typedef {import('./types.mjs').Blueprint} Blueprint */
/** @typedef {import('./types.mjs').Recipe} Recipe */
/** @typedef {import('./types.mjs').RenderedFile} RenderedFile */
/** @typedef {import('./types.mjs').HarnessRecord} HarnessRecord */
/** @typedef {import('./types.mjs').FileRecord} FileRecord */
/**
 * One file printed by show --file or render --file. `renderChanged` (show --file only) is true when this harness-kit
 * renders the file differently from the render recorded when it was written (see renderChangedOf).
 * @typedef {{ ok: true, content: string, renderChanged?: boolean } | { ok: false, issues: Issue[] }} FileResult
 */
/** @typedef {{ ok: true, files: RenderedFile[] } | { ok: false, issues: Issue[] }} RenderResult */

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
  return [installed.length > 0
    ? issue('error', 'HARNESS_NOT_FOUND', 'issue.HARNESS_NOT_FOUND.showListed', { name, list: installed.join(', ') })
    : issue('error', 'HARNESS_NOT_FOUND', 'issue.HARNESS_NOT_FOUND.showNone', { name })];
}

/**
 * Whether this harness-kit renders a recorded file differently from the render recorded when the file was written:
 * the hash of its render now against `renderedSha256` (the render an override was made from) or else `sha256` (what
 * harness-kit wrote). The recorded blueprint is the one that file was written from, so a difference can only come from
 * the renderer: harness-kit was updated since. False for a file the render does not have (nothing to compare).
 * @param {FileRecord} fileRecord the file's entry in the install record
 * @param {RenderedFile | undefined} rendered the same path in the render of the recorded blueprint
 * @returns {boolean}
 */
function renderChangedOf(fileRecord, rendered) {
  if (rendered === undefined) return false;
  return hashContent(rendered.content) !== (fileRecord.renderedSha256 ?? fileRecord.sha256);
}

/**
 * Collects the show report of one installed harness. An unknown name is HARNESS_NOT_FOUND; a harness whose record
 * exists but cannot be read gives that record's issue (RECORD_PARSE or RECORD_TOO_NEW) instead. Never throws.
 * Each file also says whether its render changed since it was written (`renderChanged`, see renderChangedOf). When the
 * recorded blueprint cannot be rendered (RENDER_UNAVAILABLE for show --file), every file says false: show still
 * reports the record and the files, and show --file names the problem.
 * @param {string} projectDir
 * @param {string} name
 * @param {Map<string, Recipe>} recipes the recipes the recorded blueprint is rendered with
 * @param {Io} [io]
 * @returns {{ ok: true, report: ShowReport } | { ok: false, issues: Issue[] }}
 */
export function collectShow(projectDir, name, recipes, io = defaultIo) {
  const recs = readRecords(projectDir, io);
  const rec = recs.harnesses.get(name);
  if (rec === undefined) return { ok: false, issues: notInstalledIssues(name, recs) };
  const render = renderRecorded(recs, rec, recipes);
  /** @type {Map<string, RenderedFile>} */
  const renderedByPath = new Map(render.ok ? render.files.filter((f) => f.owner === 'harness').map((f) => [f.path, f]) : []);
  const files = rec.files.map((f) => {
    const text = readRecordedFile(projectDir, f.path, io);
    const currentSha256 = text === null ? null : hashContent(text);
    /** @type {'unchanged' | 'edited' | 'missing'} */
    const state = currentSha256 === null ? 'missing' : currentSha256 === f.sha256 ? 'unchanged' : 'edited';
    return {
      path: f.path, kind: f.kind, state, currentSha256, custom: typeof f.renderedSha256 === 'string',
      renderChanged: renderChangedOf(f, renderedByPath.get(f.path)),
    };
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
 * @param {{ listed: string, none: string, params: import('./messages.mjs').MessageParams }} words the message keys of
 *   a render with agent or skill files (the message lists them as `{files}`) and of one without any, and their parameters
 *   (how the message names the render: the installed harness, or this plan)
 * @returns {FileResult}
 */
function harnessFileOf(files, filePath, words) {
  const harnessFiles = files.filter((f) => f.owner === 'harness');
  const found = harnessFiles.find((f) => f.path === filePath);
  if (found !== undefined) return { ok: true, content: found.content };
  const params = { ...words.params, path: filePath };
  return {
    ok: false,
    issues: [harnessFiles.length > 0
      ? issueAt('error', 'FILE_NOT_RENDERED', filePath, words.listed, { ...params, files: harnessFiles.map((f) => f.path).join(', ') })
      : issueAt('error', 'FILE_NOT_RENDERED', filePath, words.none, params)],
  };
}

/**
 * Every file the recorded blueprint of an installed harness renders with this harness-kit, with the harnesses it links
 * to rendered from their recorded blueprints (as the edit that wrote it rendered them). RENDER_UNAVAILABLE when the
 * record, or the record of the harness it links to, holds no valid blueprint (a record changed by hand), so the earlier
 * render cannot be reproduced. Never throws.
 * @param {ReturnType<typeof readRecords>} recs the install records
 * @param {HarnessRecord} rec the record of the harness
 * @param {Map<string, Recipe>} recipes
 * @returns {RenderResult}
 */
function renderRecorded(recs, rec, recipes) {
  const name = rec.name;
  /** @type {(key: string, params: import('./messages.mjs').MessageParams) => RenderResult} */
  const unavailable = (key, params) => ({ ok: false, issues: [issueAt('error', 'RENDER_UNAVAILABLE', harnessRecordPath(name), key, params)] });

  const invalid = firstBlueprintError(rec.blueprint, recipes);
  if (invalid !== null) {
    return invalid.path
      ? unavailable('issue.RENDER_UNAVAILABLE.invalidAt', { name, code: invalid.code, path: invalid.path })
      : unavailable('issue.RENDER_UNAVAILABLE.invalid', { name, code: invalid.code });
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
    return unavailable('issue.RENDER_UNAVAILABLE.link', { name, link: link.name });
  }
  try {
    return { ok: true, files: renderHarness(own, recipes, peers) };
  } catch (e) {
    // Defensive: a blueprint that validates renders. If it does not, say so instead of failing with a stack.
    return unavailable('issue.RENDER_UNAVAILABLE.render', { name, error: e instanceof Error ? e.message : String(e) });
  }
}

/**
 * `kit.mjs show <name> --file <path>`: one agent or skill file of an installed harness as its recorded blueprint
 * renders it with this harness-kit, with the harnesses it links to rendered from their recorded blueprints (as the
 * edit that wrote it rendered them). For a file the user edited, that is what harness-kit wrote before, so comparing
 * it with the file on disk shows exactly the user's own changes; for a file an earlier override wrote, it is the
 * render that override was made from. `renderChanged` is true when this render differs from the one recorded when the
 * file was written (harness-kit was updated since): then not every difference from the disk is the user's.
 * Read-only, never throws.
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
  const render = renderRecorded(recs, rec, recipes);
  if (!render.ok) return render;
  const picked = harnessFileOf(render.files, filePath, {
    listed: 'issue.FILE_NOT_RENDERED.harnessListed', none: 'issue.FILE_NOT_RENDERED.harnessNone', params: { name },
  });
  if (!picked.ok) return picked;
  // A rendered path the record does not list has no earlier render to compare with.
  const fileRecord = rec.files.find((f) => f.path === filePath);
  const rendered = render.files.find((f) => f.path === filePath);
  return { ...picked, renderChanged: fileRecord !== undefined && renderChangedOf(fileRecord, rendered) };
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
    listed: 'issue.FILE_NOT_RENDERED.planListed', none: 'issue.FILE_NOT_RENDERED.planNone', params: {},
  });
}
