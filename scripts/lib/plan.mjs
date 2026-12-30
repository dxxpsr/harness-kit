// @ts-check
// Plan computation: decides what would be written (new / same / update / skip / conflict) WITHOUT touching the disk.
// Why: apply recomputes this plan and compares the approval code, so "never overwrite without confirmation" rests on this module.
import path from 'node:path';
import { createHash } from 'node:crypto';
import { PATHS, ROOT_WORKTREE_INCLUDE_FILE } from './constants.mjs';
import {
  agentNameOf, claudeMdLines, conventionsEvidence, conventionsNameOf, evidenceFileOf, playbookNameOf, validateBlueprint,
} from './blueprint.mjs';
import { commandRecipesOf, renderHarness, renderSettingsAdditions } from './render.mjs';
import { buildHarnessRecord, buildProjectRecord, harnessRecordPath, keptProtectionChoice, ownedPaths, readRecords } from './records.mjs';
import { hookScriptPath } from './recipes.mjs';
import { checkPlanBlueprints, pairLabelOf, withPairLabel } from './links.mjs';
import {
  checkEditBlueprints, checkEditLinks, checkOverrides, checkRemovals, decideHarnessFile, overridesNotAllowed, planScriptCleanup,
  removedHarnessFiles, removedRecordEntry,
} from './edit.mjs';
import { detectTooling } from './tooling.mjs';
import {
  commandNameOf, defaultIo, hashContent, isProjectFile, listAgentPaths, listCommandFiles, listInstructionFiles, listSkillPaths, normalizeEol,
  readTextOrNull,
} from './fsutil.mjs';
import { validateFiles } from './validate.mjs';
import { mergeSettings, readEnvProtection, SettingsParseError } from './settings.mjs';
import { parseFrontmatter } from './frontmatter.mjs';
import { copyIssue, issue, issueAt, reasonOf, ref } from './messages.mjs';

/** @typedef {import('./types.mjs').Io} Io */
/** @typedef {import('./types.mjs').Issue} Issue */
/** @typedef {import('./types.mjs').Blueprint} Blueprint */
/** @typedef {import('./types.mjs').Recipe} Recipe */
/** @typedef {import('./types.mjs').RenderedFile} RenderedFile */
/** @typedef {import('./types.mjs').PlanEntry} PlanEntry */
/** @typedef {import('./types.mjs').PlanResult} PlanResult */
/** @typedef {import('./types.mjs').Override} Override */
/** @typedef {import('./types.mjs').FileRecord} FileRecord */
/** @typedef {import('./types.mjs').HarnessRecord} HarnessRecord */
/** @typedef {import('./types.mjs').SettingsAdditions} SettingsAdditions */

const SKILL_PATH = /^\.claude\/skills\/([^/]+)\/SKILL\.md$/;
const DIGEST_LENGTH = 12;
const COMMANDS_DIR = '.claude/commands';
const ENV_GUARD_SCRIPT = hookScriptPath('env-guard');
/** @type {SettingsAdditions} What a plan without a blueprint adds to settings.json: nothing (a removal keeps the protection). */
const NO_ADDITIONS = { denyRules: [], hooks: [] };

/**
 * The frontmatter `name` of a file, or null when it has none or cannot be parsed (malformed user files get their own warnings).
 * @param {string} text
 * @returns {string | null}
 */
function frontmatterName(text) {
  try {
    const name = parseFrontmatter(text).data.name;
    return typeof name === 'string' && name.trim() !== '' ? name.trim() : null;
  } catch {
    return null;
  }
}

/**
 * The SETTINGS_PARSE issue of a settings.json that cannot be changed, worded per cause. Why: "could not be parsed" is
 * wrong advice for valid JSON that only cannot be rewritten losslessly; that user has to add the entries by hand
 * instead. The cause itself (the error's own message) is part of the message, in the same language. Shared with
 * protection plans.
 * @param {SettingsParseError} e
 * @returns {Issue}
 */
export function settingsParseIssue(e) {
  const detail = typeof e.key === 'string' ? ref(e.key, e.params) : e.message;
  const key = e.kind === 'syntax' ? 'issue.SETTINGS_PARSE.syntax' : e.kind === 'shape' ? 'issue.SETTINGS_PARSE.shape' : 'issue.SETTINGS_PARSE.lossy';
  return issueAt('error', 'SETTINGS_PARSE', PATHS.settings, key, { detail });
}

/**
 * Approval code. Records are hashed by path and status only because their content carries timestamps
 * (otherwise the code would change between plan and apply). An entry with `diskSha256` (an `update` or `delete` of an
 * edit plan) adds it, so a file that changes on disk between plan and apply changes the code; entries without it hash
 * exactly as before, so the code of a non-edit plan does not change.
 * @param {PlanEntry[]} entries
 * @param {PlanResult['settings']} settings
 * @returns {string}
 */
export function planDigest(entries, settings) {
  const parts = entries.map((e) => {
    const base = e.kind === 'record' ? [e.path, e.status] : [e.path, e.status, hashContent(e.content)];
    return e.diskSha256 === undefined ? base : [...base, e.diskSha256];
  });
  const payload = JSON.stringify([parts, settings ? hashContent(settings.after) : null]);
  return createHash('sha256').update(payload, 'utf8').digest('hex').slice(0, DIGEST_LENGTH);
}

/**
 * Serializes a record the same way apply will write it.
 * @param {unknown} record
 * @returns {string}
 */
const recordText = (record) => `${JSON.stringify(record, null, 2)}\n`;

/**
 * The result of a plan that stopped before rendering (a blueprint or the pair failed its checks).
 * @param {Issue[]} issues
 * @returns {PlanResult}
 */
const blockedPlan = (issues) => ({ ok: false, entries: [], settings: null, issues, digest: '', protectionInstalled: false });

/** @param {Issue} i @returns {boolean} */
const isError = (i) => i.level === 'error';

/** The statuses whose file is on disk after apply as the entry has it (the project record lists such shared files). */
const KEPT_STATUSES = new Set(['new', 'same', 'update']);

/**
 * Computes the plan. Never writes to disk.
 * `bpInput` is one blueprint, or an array of one or two: two blueprints must form a linked pair (one planning and one
 * execution blueprint that link each other), planned, previewed, approved and installed together. Why an array and not
 * a second parameter: a JSON blueprint is never an array, so the two forms cannot be confused, and an array of one plans
 * exactly like the blueprint alone. In a pair, every blueprint issue path starts with the blueprint's label
 * (`[<name>] `, see pairLabelOf); paths of files are not prefixed. Entries follow the argument order of the blueprints,
 * and a project-owned file both of them render (the env-guard script, a shared hook script) is planned once.
 *
 * `deps.edit` makes an edit plan (`plan --edit`): a blueprint whose harness is installed updates it, any other
 * blueprint is a new harness. An installed harness's files follow the decision table (decideHarnessFile in edit.mjs):
 * a file the user edited is never overwritten from the blueprint, only by an override in `blueprint.overrides`; files
 * it no longer renders and shared hook scripts no harness uses any more become `delete` entries; its record keeps
 * `createdAt` and the original `request`. `deps.remove` names installed harnesses the plan removes (`--remove`, which
 * implies an edit plan): every file of theirs still on disk and their install records become `delete` entries, and
 * their shared hook scripts follow their users like an edit's; the project protection stays. An edit plan takes any
 * number of blueprints (zero when it only removes). The phase 3 pair rules do not run: the links of the state after
 * the plan are checked instead (checkEditLinks in edit.mjs), and every installed harness the plan would change must be
 * in it. Without `deps.edit` and `deps.remove` the plan is exactly the install plan.
 *
 * Install and edit plans follow the protection level the user set with `plan --protection` (the project record's
 * `envProtection.choice`, see protection.mjs): once the user set a level, the plan installs no env-guard script and adds
 * nothing to settings.json, whatever the blueprints' `projectBaseline` asks for, and `protectionChoice` tells the
 * preview so (`plan --protection` is the only way to change it then). With no choice, the protection is planned from
 * the blueprint as before. In an edit plan every
 * blueprint must have the same `projectBaseline` (PROJECT_BASELINE_MISMATCH, see checkEditBlueprints).
 *
 * `deps.withRendered` (kit.mjs render) adds `rendered` to a plan that got as far as rendering: every file the plan
 * renders, as rendered (an override never replaces it there). Without it the result has no such key, so `plan --json`
 * and every other caller see the same shape as before.
 * @param {string} projectDir
 * @param {unknown} bpInput
 * @param {{ recipes: Map<string, Recipe>, homeDir: string, now: string, kitVersion: string, io?: Io, edit?: boolean, remove?: string[], withRendered?: boolean }} deps
 * @returns {PlanResult}
 */
export function computePlan(projectDir, bpInput, deps) {
  const io = deps.io ?? defaultIo;
  const { recipes } = deps;
  const removeNames = deps.remove ?? [];
  // A removal is an edit: it changes installed harnesses, so it needs the edit rules (and the backup).
  const edit = deps.edit === true || removeNames.length > 0;

  /** @type {unknown[]} */
  const inputs = Array.isArray(bpInput) ? bpInput : [bpInput];
  if (edit) {
    // Defensive: the CLI refuses an edit with neither a blueprint nor a removal before planning.
    if (inputs.length === 0 && removeNames.length === 0) throw new Error('An edit plan needs a blueprint or a harness to remove (the CLI checks this first)');
  } else if (inputs.length === 0 || inputs.length > 2) {
    // Defensive: the CLI passes one or two files. Any other count cannot be one harness or a pair.
    return blockedPlan([issue('error', 'PAIR_INVALID', 'issue.PAIR_INVALID.count', { count: inputs.length })]);
  }
  // Several blueprints label their issue paths (a pair, or an edit of several harnesses); one keeps its paths.
  const pair = inputs.length >= 2;
  const labels = inputs.map(pairLabelOf);
  /** Prefixes the paths of a blueprint's issues with its label, in a pair only (a single plan keeps its paths). */
  const ofBlueprint = (/** @type {Issue[]} */ list, /** @type {number} */ i) => (pair ? list.map((x) => withPairLabel(x, labels[i])) : list);

  // 1. A broken blueprint is not rendered at all (rendering unvalidated data could throw or produce unsafe paths).
  // The tooling lets the check reject a formatter or linter hook for a tool this project does not use.
  const tooling = detectTooling(projectDir, io);
  const bpIssues = inputs.flatMap((b, i) => ofBlueprint(validateBlueprint(b, { recipes, tooling }), i));
  if (bpIssues.some(isError)) return blockedPlan(bpIssues);
  const bps = /** @type {Blueprint[]} */ (inputs);

  // The records are read before rendering: an edit plan needs the installed harnesses (which blueprints update one,
  // and the linked harnesses to render with). Reading changes nothing; their issues are reported further down.
  const recs = readRecords(projectDir, io);
  /** @param {Blueprint} bp @returns {HarnessRecord | undefined} the record of an installed harness this edit plan updates */
  const prevOf = (bp) => (edit ? recs.harnesses.get(bp.name) : undefined);

  // 1a. Links and pair rules need every blueprint of the plan; they stop the plan before rendering like blueprint errors.
  // An edit plan does not run the pair rules: the removals must name installed harnesses, and the links of the state
  // after the plan must hold (checkEditLinks), including those of installed harnesses the plan would change.
  /** @type {Issue[]} */
  let planIssues;
  /** @type {Array<Map<string, Blueprint>>} the linked harnesses each blueprint renders with, by name */
  let peersOf;
  /** @type {Map<string, HarnessRecord>} the installed harnesses this plan removes, in the order given */
  let removed = new Map();
  if (edit) {
    const removal = checkRemovals(removeNames, bps, recs.harnesses, recs.issues);
    removed = removal.removed;
    const links = checkEditLinks(bps, new Set(removed.keys()), recs.harnesses, recipes);
    planIssues = [
      ...checkEditBlueprints(bps), ...removal.issues, ...links.issues.flatMap((list, i) => ofBlueprint(list, i)), ...links.planIssues,
    ];
    peersOf = links.peers;
  } else {
    planIssues = checkPlanBlueprints(bps);
    peersOf = bps.map((bp) => new Map(bps.filter((o) => o !== bp).map((o) => [o.name, o])));
  }
  // Overrides only apply to an installed harness in an edit plan; anywhere else they could never be used.
  bps.forEach((bp, i) => planIssues.push(...ofBlueprint(overridesNotAllowed(bp, edit, prevOf(bp) !== undefined), i)));
  // One project has one CLAUDE.md, so only one blueprint of a plan can ask for it.
  const claudeMdBps = bps.filter((bp) => bp.claudeMd);
  if (claudeMdBps.length > 1) {
    planIssues.push(issue('error', 'CLAUDEMD_TWICE', 'issue.CLAUDEMD_TWICE', { names: claudeMdBps.map((bp) => `'${bp.name}'`).join(', ') }));
  }
  const includeBps = bps.filter((bp) => bp.worktreeInclude);
  if (includeBps.length > 1) {
    planIssues.push(issue('error', 'WORKTREEINCLUDE_TWICE', 'issue.WORKTREEINCLUDE_TWICE', { names: includeBps.map((bp) => `'${bp.name}'`).join(', ') }));
  }
  if (planIssues.some(isError)) return blockedPlan([...bpIssues, ...planIssues]);
  /** @type {Issue[]} */
  const issues = [...bpIssues, ...planIssues];

  // 1b. Every conventions rule must rest on files that really exist: evidence the project does not have means the
  // analysis could not ground that rule in the code, so it must not reach the agents as a rule.
  bps.forEach((bp, i) => {
    /** @type {Issue[]} */
    const missing = [];
    for (const ev of conventionsEvidence(bp.conventions)) {
      if (isProjectFile(projectDir, ev.file, io)) continue;
      missing.push(issueAt('error', 'CONVENTIONS_EVIDENCE_MISSING', ev.path, 'issue.CONVENTIONS_EVIDENCE_MISSING.plan', { file: ev.file }));
    }
    // The same holds for the lines of a CLAUDE.md, which every conversation of the project would follow.
    for (const line of claudeMdLines(bp.claudeMd)) {
      line.evidence.forEach((item, k) => {
        const file = evidenceFileOf(String(item));
        if (isProjectFile(projectDir, file, io)) return;
        missing.push(issueAt('error', 'CLAUDEMD_EVIDENCE_MISSING', `${line.path}.evidence[${k}]`, 'issue.CLAUDEMD_EVIDENCE_MISSING', { file }));
      });
    }
    issues.push(...ofBlueprint(missing, i));
  });

  // The protection level the user set with `plan --protection` (any level, `full` included) keeps the protection as it
  // is, so this plan installs no env-guard script and adds nothing to settings.json, whatever the blueprints ask for.
  const keptChoice = keptProtectionChoice(recs.project);

  // 1c. Render each blueprint with the others as its peers (for the link sections). A project-owned file rendered by both
  // harnesses of a pair has the same content (equal baselines, the same vetted recipe source), so the first one is kept.
  const renderedBy = bps.map((bp, i) => {
    const files = renderHarness(bp, recipes, peersOf[i]);
    return keptChoice === null ? files : files.filter((f) => f.path !== ENV_GUARD_SCRIPT);
  });
  /** @type {RenderedFile[]} */
  const rendered = [];
  /** @type {Set<string>} */
  const renderedPaths = new Set();
  /** @type {Map<string, number>} the blueprint (index) each planned file comes from */
  const sourceOf = new Map();
  renderedBy.forEach((files, i) => {
    for (const f of files) {
      if (renderedPaths.has(f.path)) {
        // Defensive: the pair checks rule out two harnesses writing the same harness-owned file.
        if (f.owner === 'harness') throw new Error(`Two harnesses of the plan render ${f.path} (the pair checks must run first)`);
        continue;
      }
      renderedPaths.add(f.path);
      rendered.push(f);
      sourceOf.set(f.path, i);
    }
  });
  // The settings additions come from the .env protection, which the pair checks (an edit plan: checkEditBlueprints) keep
  // equal for every blueprint. A plan that only removes harnesses adds nothing: the protection belongs to the project
  // and stays as it is; so does a protection the user set with `plan --protection`.
  const additions = bps.length > 0 && keptChoice === null ? renderSettingsAdditions(bps[0], recipes) : NO_ADDITIONS;
  // A broken record must not block unrelated installs; surface it as a warning instead.
  for (const i of recs.issues) issues.push(copyIssue(i, { level: 'warning' }));
  // A corrupt project record cannot be merged; rebuilding it would lose the baseline hashes and protection state,
  // so its entry becomes a conflict instead of being overwritten.
  const projectRecordCorrupt = recs.issues.some((i) => i.path === PATHS.projectRecord);
  const owned = ownedPaths(recs.harnesses, recs.project);

  const readDisk = (/** @type {string} */ rel) => readTextOrNull(path.join(projectDir, rel), io);

  // 2a. Edit plans: the overrides of each installed harness, checked against its render, its record and the disk.
  // A rejected override is reported and not used (its file is then decided as if it had none).
  /** @type {Array<Map<string, Override>>} */
  const overridesOf = bps.map((bp, i) => {
    const prev = prevOf(bp);
    if (prev === undefined) return new Map();
    const checked = checkOverrides(bp, renderedBy[i].filter((f) => f.owner === 'harness'), prev, readDisk);
    issues.push(...ofBlueprint(checked.issues, i));
    return checked.accepted;
  });
  /** @type {Array<FileRecord[]>} the new record entries of each installed harness's files, as the decision table set them */
  const fileRecordsOf = bps.map(() => []);

  // 3a. Decide the status of the rendered files first; the project record depends on which shared files will really be written.
  /** @type {PlanEntry[]} */
  const entries = [];
  for (const f of rendered) {
    if (f.kind === 'claudemd') {
      // Only for a project without any instruction file: an existing CLAUDE.md is the user's, and a new one would make
      // Claude stop reading an AGENTS.md, also one in a folder above. apply computes the plan again, so a file created
      // after the preview is found too.
      const existing = listInstructionFiles(projectDir, deps.homeDir, io);
      if (existing.length === 0) entries.push({ ...f, status: 'new' });
      else issues.push(issueAt('error', 'CLAUDEMD_EXISTS', f.path, 'issue.CLAUDEMD_EXISTS', { files: existing.join(', ') }));
      continue;
    }
    if (f.kind === 'worktreeinclude') {
      // An existing list is the user's, so it is never merged or replaced. One in the project root counts too: the new
      // file would be read instead of it.
      const existing = [f.path, ROOT_WORKTREE_INCLUDE_FILE].find((rel) => io.existsSync(path.join(projectDir, rel)));
      if (existing === undefined) entries.push({ ...f, status: 'new' });
      else issues.push(issueAt('error', 'WORKTREEINCLUDE_EXISTS', existing, 'issue.WORKTREEINCLUDE_EXISTS', { path: existing }));
      continue;
    }
    if (f.kind === 'worktreeignore') {
      // There already when the project had a worktree before; whatever it holds, it stays.
      if (!io.existsSync(path.join(projectDir, f.path))) entries.push({ ...f, status: 'new' });
      continue;
    }
    if (f.kind === 'workignore') {
      // `.work/.gitignore` keeps the process notes out of commits. The user deletes it to commit them, or keeps a
      // .gitignore of their own there: either way it is never written again (not planned, and its record stays).
      const disk = readDisk(f.path);
      const recorded = recs.project?.files.some((r) => r.path === f.path) ?? false;
      if ((disk === null && recorded) || (disk !== null && normalizeEol(disk) !== normalizeEol(f.content))) continue;
    }
    const source = /** @type {number} */ (sourceOf.get(f.path));
    const prev = prevOf(bps[source]);
    if (prev !== undefined && f.owner === 'harness') {
      // A file of an installed harness this edit plan updates: the decision table, never a plain overwrite.
      const { entry, fileRecord } = decideHarnessFile(f, {
        harness: prev.name, record: prev.files.find((r) => r.path === f.path), override: overridesOf[source].get(f.path), disk: readDisk(f.path),
      });
      entries.push(entry);
      if (fileRecord !== null) fileRecordsOf[source].push(fileRecord);
      continue;
    }
    const disk = readDisk(f.path);
    if (disk === null) { entries.push({ ...f, status: 'new' }); continue; }
    if (normalizeEol(disk) === normalizeEol(f.content)) { entries.push({ ...f, status: 'same' }); continue; }
    if (f.owner === 'harness') {
      entries.push({ ...f, status: 'conflict', ...reasonOf('reason.exists') });
      continue;
    }
    // Shared project file: only overwrite when the user never edited it (disk hash equals the recorded baseline).
    const recorded = recs.project?.files.find((r) => r.path === f.path);
    if (recorded && hashContent(disk) === recorded.sha256) {
      entries.push({ ...f, status: 'update' });
    } else if (!recorded && f.kind === 'hook-script' && f.path !== ENV_GUARD_SCRIPT) {
      // A harness hook script path holding a file harness-kit never installed: skipping it would make the new hooks run
      // that unknown file without the user ever seeing it in the preview, so the install stops until the user moves it.
      entries.push({ ...f, status: 'conflict', ...reasonOf('reason.unrecordedScript') });
    } else {
      entries.push({ ...f, status: 'skip' });
      issues.push(issueAt('warning', 'BASELINE_MODIFIED_SKIPPED', f.path, 'issue.BASELINE_MODIFIED_SKIPPED.install', { path: f.path }));
    }
  }

  /**
   * The text of a blueprint's harness record. An installed harness in an edit plan keeps its `createdAt` and `request`
   * and gets the file entries the decision table set; when nothing else changed, its `updatedAt` stays too, so an edit
   * that changes nothing writes nothing (and makes no backup).
   * @param {Blueprint} bp
   * @param {number} i
   * @returns {string}
   */
  const harnessRecordText = (bp, i) => {
    const prev = prevOf(bp);
    if (prev === undefined) return recordText(buildHarnessRecord(bp, renderedBy[i], { now: deps.now, kitVersion: deps.kitVersion }));
    const textAt = (/** @type {string} */ now) => recordText(buildHarnessRecord(bp, renderedBy[i], {
      now, kitVersion: deps.kitVersion, prev, fileRecords: fileRecordsOf[i],
    }));
    if (typeof prev.updatedAt === 'string') {
      const unchanged = textAt(prev.updatedAt);
      const disk = readDisk(harnessRecordPath(bp.name));
      if (disk !== null && normalizeEol(disk) === unchanged) return unchanged;
    }
    return textAt(deps.now);
  };
  /**
   * Why a harness record cannot be written: an install with the name of an installed harness, or (edit plans) a
   * harness whose record exists but cannot be read, so the plan cannot tell which of its files the user edited.
   * @param {string} recordPath
   * @returns {ReturnType<typeof reasonOf>} the entry's reason fields
   */
  const harnessRecordConflictReason = (recordPath) => reasonOf(edit && recs.issues.some((i) => i.path === recordPath)
    ? 'reason.harnessRecordUnreadable'
    : 'reason.sameName');

  // 3b. Edit plans: the files an installed harness no longer renders, and every file of a removed harness, move to the
  // backup (decided before the project record and the name checks, which must not count them).
  for (const bp of bps) {
    const prev = prevOf(bp);
    if (prev !== undefined) entries.push(...removedHarnessFiles(prev, renderedPaths, readDisk));
  }
  for (const rec of removed.values()) entries.push(...removedHarnessFiles(rec, renderedPaths, readDisk, { removed: true }));

  // 2. Record files: one harness record per blueprint (each lists only its own harness files and stores its blueprint,
  // links included) and one project record. A skipped shared file must not get a new hash in the project record.
  const writtenRendered = entries.filter((e) => KEPT_STATUSES.has(e.status));
  // Every harness hook script counts as used by its harness, even a skipped one: its hooks still run the file on disk.
  const users = bps.map((bp) => ({ harness: bp.name, scriptPaths: commandRecipesOf(bp, recipes).map((r) => hookScriptPath(r.id)) }));
  // Edit plans: each harness of the plan is listed exactly for the scripts it uses now, a removed harness for none, and
  // a script that loses its last user moves to the backup (or stays with a warning when the user changed it).
  const rebuiltUsers = edit ? [...bps.map((bp) => bp.name), ...removed.keys()] : [];
  const cleanup = edit
    ? planScriptCleanup(recs.project, new Set(rebuiltUsers), users, readDisk)
    : { entries: [], issues: [], dropFiles: [] };
  entries.push(...cleanup.entries);
  issues.push(...cleanup.issues);
  const projectRecordFile = buildProjectRecord(recs.project, writtenRendered, additions, edit
    ? { kitVersion: deps.kitVersion, users, rebuiltUsers, dropFiles: cleanup.dropFiles }
    : { kitVersion: deps.kitVersion, users });
  /** @type {Array<[RenderedFile, 'harness', HarnessRecord | undefined]>} */
  const recordFiles = [
    ...bps.map((bp, i) => /** @type {[RenderedFile, 'harness', HarnessRecord | undefined]} */ ([{
      path: harnessRecordPath(bp.name), kind: 'record', owner: 'harness',
      content: harnessRecordText(bp, i),
    }, 'harness', prevOf(bp)])),
  ];
  // The project record comes last; the install records of removed harnesses go before it.
  const projectRecordEntry = /** @type {[RenderedFile, 'project', undefined]} */ ([
    { path: PATHS.projectRecord, kind: 'record', owner: 'project', content: recordText(projectRecordFile) }, 'project', undefined,
  ]);
  /**
   * The entry of a record file the plan writes.
   * @param {[RenderedFile, 'harness' | 'project', HarnessRecord | undefined]} recordFile
   * @returns {PlanEntry}
   */
  const recordEntryOf = ([f, which, prev]) => {
    const disk = readDisk(f.path);
    if (which === 'project' && projectRecordCorrupt) {
      // A record from a newer harness-kit is fine; this plugin is too old for it, so the advice is to update the plugin.
      const tooNew = recs.issues.some((i) => i.path === PATHS.projectRecord && i.code === 'RECORD_TOO_NEW');
      return { ...f, status: 'conflict', ...reasonOf(tooNew ? 'reason.projectRecordTooNew' : 'reason.projectRecordUnreadable') };
    }
    if (disk === null) return { ...f, status: 'new' };
    if (normalizeEol(disk) === normalizeEol(f.content)) return { ...f, status: 'same' };
    if (which === 'harness' && prev === undefined) return { ...f, status: 'conflict', ...harnessRecordConflictReason(f.path) };
    return { ...f, status: 'update' };
  };
  for (const recordFile of recordFiles) entries.push(recordEntryOf(recordFile));
  for (const rec of removed.values()) entries.push(removedRecordEntry(rec, readDisk));
  entries.push(recordEntryOf(projectRecordEntry));

  // How the messages below refer to a harness: a single plan keeps its wording, a pair names the harness.
  const harnessRef = (/** @type {Blueprint} */ bp) => (pair ? ref('phrase.namedHarness', { name: bp.name }) : ref('phrase.thisHarness'));

  // 4. A personal skill with the entry's name takes precedence over the project one, so the entry would never run.
  for (const bp of bps) {
    const personalEntry = path.join(deps.homeDir, '.claude', 'skills', bp.name, 'SKILL.md');
    if (readTextOrNull(personalEntry, io) !== null) {
      issues.push(issueAt('error', 'ENTRY_SHADOWED', personalEntry, 'issue.ENTRY_SHADOWED', { name: bp.name, path: personalEntry, harness: harnessRef(bp) }));
    }
  }

  // 4b. Names must be free, not only paths. A skill replaces a command (.claude/commands/<name>.md) of the same name, and
  // Claude Code finds agents and skills by their frontmatter `name`, so a file under a different file name still collides.
  /** @type {Array<{ dir: string, display: (rel: string) => string, where: import('./messages.mjs').MessageRef }>} */
  const commandDirs = [
    { dir: path.join(projectDir, COMMANDS_DIR), display: (rel) => `${COMMANDS_DIR}/${rel}`, where: ref('phrase.projectCommand') },
    { dir: path.join(deps.homeDir, COMMANDS_DIR), display: (rel) => path.join(deps.homeDir, COMMANDS_DIR, rel), where: ref('phrase.personalCommand') },
  ];
  const diskAgentPaths = listAgentPaths(projectDir, io);
  const diskSkillPaths = listSkillPaths(projectDir, io);
  // Edit plans: the files of the harnesses being edited are theirs already (kept, replaced or deleted by this plan),
  // so they never collide with the names those harnesses install.
  const editedNames = new Set(bps.filter((bp) => prevOf(bp) !== undefined).map((bp) => bp.name));
  const deletedPaths = new Set(entries.filter((e) => e.status === 'delete').map((e) => e.path));
  /** @param {string} rel @returns {boolean} */
  const ownedByEdited = (rel) => {
    const owner = owned.get(rel);
    return owner?.harness !== undefined && editedNames.has(owner.harness);
  };
  for (const bp of bps) {
    const agentNames = new Set(bp.roles.map((r) => agentNameOf(bp.name, r.id)));
    const conventionsName = bp.conventions ? conventionsNameOf(bp.name) : null;
    const generatedSkillNames = new Set([bp.name, ...[...agentNames].map(playbookNameOf), ...(conventionsName ? [conventionsName] : [])]);
    // Only agent and playbook names change with the role id; the entry and the conventions skill take the harness name.
    const renameHint = (/** @type {string} */ name) => (name === bp.name || name === conventionsName
      ? ref('phrase.changeHarnessName') : ref('phrase.changeHarnessOrRole'));
    for (const { dir, display, where } of commandDirs) {
      for (const rel of listCommandFiles(dir, io)) {
        const name = commandNameOf(rel);
        if (!generatedSkillNames.has(name)) continue;
        issues.push(issueAt('error', 'NAME_COLLISION', display(rel), 'issue.NAME_COLLISION.command', {
          where, path: display(rel), name, harness: harnessRef(bp), rename: renameHint(name),
        }));
      }
    }
    /** @type {Array<[string[], Set<string>, string]>} the files, the names they may not have, the message key */
    const nameScans = [[diskAgentPaths, agentNames, 'issue.NAME_COLLISION.agentFile'], [diskSkillPaths, generatedSkillNames, 'issue.NAME_COLLISION.skillFile']];
    for (const [paths, names, key] of nameScans) {
      for (const rel of paths) {
        if (renderedPaths.has(rel)) continue; // same path: already decided above (same / conflict)
        if (ownedByEdited(rel) || deletedPaths.has(rel)) continue;
        const text = readDisk(rel);
        const name = text === null ? null : frontmatterName(text);
        if (name === null || !names.has(name)) continue;
        issues.push(issueAt('error', 'NAME_COLLISION', rel, key, { path: rel, name, harness: harnessRef(bp), rename: renameHint(name) }));
      }
    }
  }

  // 5. Policy check of what we are about to write, plus format warnings for the user's own agent/skill files (never blocking).
  // Files an edit plan deletes no longer count as existing. An override's content is checked in place of the render it
  // replaces: it is owned content, under the same rules (hooks only from recipes, required fields).
  const skillPaths = [...renderedPaths, ...diskSkillPaths.filter((p) => !deletedPaths.has(p))];
  const skillNames = new Set(skillPaths.map((p) => SKILL_PATH.exec(p)?.[1]).filter((n) => typeof n === 'string'));
  const fileExists = (/** @type {string} */ rel) => {
    if (renderedPaths.has(rel)) return true;
    if (deletedPaths.has(rel)) return false;
    try { return io.existsSync(path.join(projectDir, rel)); } catch { return false; }
  };
  // The recipes let the check reject a rendered hook that was not built from one (onDisk is unset: here that is an error).
  const ctx = { skillNames: /** @type {Set<string>} */ (skillNames), fileExists, recipes };
  /** @param {RenderedFile} f @returns {string} */
  const plannedContent = (f) => overridesOf[/** @type {number} */ (sourceOf.get(f.path))].get(f.path)?.content ?? f.content;
  issues.push(...validateFiles(rendered.map((f) => ({ path: f.path, content: plannedContent(f), owned: true })), ctx));

  /** @type {Array<{ path: string, content: string, owned: boolean }>} */
  const others = [];
  for (const rel of [...diskAgentPaths, ...diskSkillPaths]) {
    if (owned.has(rel) || renderedPaths.has(rel) || deletedPaths.has(rel)) continue;
    const content = readDisk(rel);
    if (content !== null) others.push({ path: rel, content, owned: false });
  }
  issues.push(...validateFiles(others, ctx));

  // 6. settings.json: additive merge only. A file we cannot merge safely is left untouched and blocks the install.
  /** @type {PlanResult['settings']} */
  let settings = null;
  const settingsBefore = readDisk(PATHS.settings);
  if (additions.denyRules.length > 0 || additions.hooks.length > 0) {
    try {
      const merged = mergeSettings(settingsBefore, additions);
      if (merged.changed) settings = { path: PATHS.settings, before: settingsBefore, after: merged.text, added: merged.added };
    } catch (e) {
      if (!(e instanceof SettingsParseError)) throw e;
      issues.push(settingsParseIssue(e));
    }
  }
  // Lets the preview say "already installed" instead of "off" when this blueprint does not ask for protection.
  const protectionInstalled = readEnvProtection(settingsBefore).installed;

  // Edit plans: every replaced file carries the hash of what is on disk now (decided entries already do), so the
  // approval code changes when any of them changes before apply.
  if (edit) {
    for (const e of entries) {
      if (e.status !== 'update' || e.diskSha256 !== undefined) continue;
      const disk = readDisk(e.path);
      if (disk !== null) e.diskSha256 = hashContent(disk);
    }
  }

  const ok = !issues.some((i) => i.level === 'error') && !entries.some((e) => e.status === 'conflict');
  /** @type {PlanResult} */
  const result = { ok, entries, settings, issues, digest: planDigest(entries, settings), protectionInstalled };
  if (keptChoice !== null) result.protectionChoice = keptChoice;
  // Copies, so a caller that changes an entry's content can never change what render prints, or the other way round.
  if (deps.withRendered === true) result.rendered = rendered.map((f) => ({ ...f }));
  if (edit) {
    result.edit = true;
    result.editContext = editContextOf(bps, prevOf, peersOf, overridesOf, readDisk, recipes, { removed, entries });
  }
  return result;
}

/**
 * What the edit preview needs beyond the entries (see EditContext): the recorded blueprint of each harness the plan
 * updates, the recorded blueprints of the installed harnesses outside the plan it links to, the current content of
 * each file an accepted override writes, and each harness the plan removes with the number of its files that move to
 * the backup.
 * Why the recorded blueprint is checked again: a record is user-editable JSON, and the change summary must only compare
 * blueprints of a known shape.
 * @param {Blueprint[]} bps the blueprints of the plan
 * @param {(bp: Blueprint) => HarnessRecord | undefined} prevOf the record of an installed harness the plan updates
 * @param {Array<Map<string, Blueprint>>} peersOf the linked harnesses each blueprint was rendered with
 * @param {Array<Map<string, Override>>} overridesOf the accepted overrides of each blueprint
 * @param {(rel: string) => string | null} readDisk
 * @param {Map<string, Recipe>} recipes
 * @param {{ removed: Map<string, HarnessRecord>, entries: PlanEntry[] }} plan the harnesses the plan removes, and its entries
 * @returns {import('./types.mjs').EditContext}
 */
function editContextOf(bps, prevOf, peersOf, overridesOf, readDisk, recipes, plan) {
  const planNames = new Set(bps.map((bp) => bp.name));
  /** @type {Record<string, Blueprint | null>} */
  const previous = {};
  for (const bp of bps) {
    const prev = prevOf(bp);
    if (prev === undefined) continue;
    const valid = !validateBlueprint(prev.blueprint, { recipes }).some(isError);
    previous[bp.name] = valid ? prev.blueprint : null;
  }
  /** @type {Record<string, Blueprint>} */
  const linked = {};
  for (const peers of peersOf) {
    for (const [name, peer] of peers) if (!planNames.has(name)) linked[name] = peer;
  }
  /** @type {Record<string, string>} */
  const overridden = {};
  for (const accepted of overridesOf) {
    for (const p of accepted.keys()) {
      const current = readDisk(p);
      // Defensive: an accepted override's file existed a moment ago; one gone since has nothing to compare with.
      if (current !== null) overridden[p] = current;
    }
  }
  const deletedPaths = new Set(plan.entries.filter((e) => e.status === 'delete' && e.kind !== 'record').map((e) => e.path));
  const removed = [...plan.removed.values()].map((rec) => ({
    name: rec.name,
    // A record is user-editable JSON: a kind that is not a string is shown as unknown rather than trusted.
    kind: typeof rec.kind === 'string' ? rec.kind : 'unknown',
    files: rec.files.filter((f) => deletedPaths.has(f.path)).length,
  }));
  return { previous, linked, overridden, removed };
}
