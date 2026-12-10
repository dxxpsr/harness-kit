// @ts-check
// Plan computation: decides what would be written (new / same / update / skip / conflict) WITHOUT touching the disk.
// Why: apply recomputes this plan and compares the approval code, so "never overwrite without confirmation" rests on this module.
import path from 'node:path';
import { createHash } from 'node:crypto';
import { PATHS } from './constants.mjs';
import { agentNameOf, conventionsEvidence, conventionsNameOf, playbookNameOf, validateBlueprint } from './blueprint.mjs';
import { commandRecipesOf, renderHarness, renderSettingsAdditions } from './render.mjs';
import { buildHarnessRecord, buildProjectRecord, harnessRecordPath, ownedPaths, readRecords } from './records.mjs';
import { hookScriptPath } from './recipes.mjs';
import { checkPlanBlueprints, pairLabelOf, withPairLabel } from './links.mjs';
import { detectTooling } from './tooling.mjs';
import {
  commandNameOf, defaultIo, hashContent, isProjectFile, listAgentPaths, listCommandFiles, listSkillPaths, normalizeEol,
  readTextOrNull,
} from './fsutil.mjs';
import { validateFiles } from './validate.mjs';
import { mergeSettings, readEnvProtection, SettingsParseError } from './settings.mjs';
import { parseFrontmatter } from './frontmatter.mjs';

/** @typedef {import('./types.mjs').Io} Io */
/** @typedef {import('./types.mjs').Issue} Issue */
/** @typedef {import('./types.mjs').Blueprint} Blueprint */
/** @typedef {import('./types.mjs').Recipe} Recipe */
/** @typedef {import('./types.mjs').RenderedFile} RenderedFile */
/** @typedef {import('./types.mjs').PlanEntry} PlanEntry */
/** @typedef {import('./types.mjs').PlanResult} PlanResult */

const SKILL_PATH = /^\.claude\/skills\/([^/]+)\/SKILL\.md$/;
const DIGEST_LENGTH = 12;
const COMMANDS_DIR = '.claude/commands';
const ENV_GUARD_SCRIPT = hookScriptPath('env-guard');
const UNRECORDED_SCRIPT_REASON = 'This hook script already exists but was not installed by harness-kit. Move it away or remove it, then run plan again.';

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
 * Settings messages per cause. Why: "could not be parsed" is wrong advice for valid JSON that only cannot be rewritten
 * losslessly; that user has to add the entries by hand instead.
 * @param {SettingsParseError} e
 * @returns {string}
 */
function settingsParseMessage(e) {
  if (e.kind === 'syntax') {
    return `.claude/settings.json could not be parsed (comments, a byte-order mark, or a syntax error), so it was left untouched. Fix it and run again. (${e.message})`;
  }
  if (e.kind === 'shape') {
    return `.claude/settings.json is valid JSON but has an unexpected structure, so it was left untouched. Fix it and run again. (${e.message})`;
  }
  return `.claude/settings.json is valid JSON, but harness-kit cannot rewrite it without changing some of its values, so it was left untouched. ${e.message}`;
}

/**
 * Approval code. Records are hashed by path and status only because their content carries timestamps
 * (otherwise the code would change between plan and apply).
 * @param {PlanEntry[]} entries
 * @param {PlanResult['settings']} settings
 * @returns {string}
 */
export function planDigest(entries, settings) {
  const parts = entries.map((e) => (e.kind === 'record' ? [e.path, e.status] : [e.path, e.status, hashContent(e.content)]));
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

/**
 * Computes the plan. Never writes to disk.
 * `bpInput` is one blueprint, or an array of one or two: two blueprints must form a linked pair (one planning and one
 * execution blueprint that link each other), planned, previewed, approved and installed together. Why an array and not
 * a second parameter: a JSON blueprint is never an array, so the two forms cannot be confused, and an array of one plans
 * exactly like the blueprint alone. In a pair, every blueprint issue path starts with the blueprint's label
 * (`[<name>] `, see pairLabelOf); paths of files are not prefixed. Entries follow the argument order of the blueprints,
 * and a project-owned file both of them render (the env-guard script, a shared hook script) is planned once.
 * @param {string} projectDir
 * @param {unknown} bpInput
 * @param {{ recipes: Map<string, Recipe>, homeDir: string, now: string, kitVersion: string, io?: Io }} deps
 * @returns {PlanResult}
 */
export function computePlan(projectDir, bpInput, deps) {
  const io = deps.io ?? defaultIo;
  const { recipes } = deps;

  /** @type {unknown[]} */
  const inputs = Array.isArray(bpInput) ? bpInput : [bpInput];
  // Defensive: the CLI passes one or two files. Any other count cannot be one harness or a pair.
  if (inputs.length === 0 || inputs.length > 2) {
    return blockedPlan([{
      level: 'error', code: 'PAIR_INVALID',
      message: `A plan takes one blueprint, or two that form a linked planning and execution pair (got ${inputs.length}).`,
    }]);
  }
  const pair = inputs.length === 2;
  const labels = inputs.map(pairLabelOf);
  /** Prefixes the paths of a blueprint's issues with its label, in a pair only (a single plan keeps its paths). */
  const ofBlueprint = (/** @type {Issue[]} */ list, /** @type {number} */ i) => (pair ? list.map((x) => withPairLabel(x, labels[i])) : list);

  // 1. A broken blueprint is not rendered at all (rendering unvalidated data could throw or produce unsafe paths).
  // The tooling lets the check reject a formatter or linter hook for a tool this project does not use.
  const tooling = detectTooling(projectDir, io);
  const bpIssues = inputs.flatMap((b, i) => ofBlueprint(validateBlueprint(b, { recipes, tooling }), i));
  if (bpIssues.some(isError)) return blockedPlan(bpIssues);
  const bps = /** @type {Blueprint[]} */ (inputs);

  // 1a. Links and pair rules need every blueprint of the plan; they stop the plan before rendering like blueprint errors.
  const planIssues = checkPlanBlueprints(bps);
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
      missing.push({
        level: 'error', code: 'CONVENTIONS_EVIDENCE_MISSING', path: ev.path,
        message: `The evidence file ${ev.file} does not exist in this project, so this rule cannot be grounded in the code. Fix the path or remove the rule.`,
      });
    }
    issues.push(...ofBlueprint(missing, i));
  });

  // 1c. Render each blueprint with the others as its peers (for the link sections). A project-owned file rendered by both
  // harnesses of a pair has the same content (equal baselines, the same vetted recipe source), so the first one is kept.
  const renderedBy = bps.map((bp) => renderHarness(bp, recipes, new Map(bps.filter((o) => o !== bp).map((o) => [o.name, o]))));
  /** @type {RenderedFile[]} */
  const rendered = [];
  /** @type {Set<string>} */
  const renderedPaths = new Set();
  for (const f of renderedBy.flat()) {
    if (renderedPaths.has(f.path)) {
      // Defensive: the pair checks rule out two harnesses writing the same harness-owned file.
      if (f.owner === 'harness') throw new Error(`Two harnesses of the plan render ${f.path} (the pair checks must run first)`);
      continue;
    }
    renderedPaths.add(f.path);
    rendered.push(f);
  }
  // The settings additions come from the .env protection, which the pair checks keep equal for both blueprints.
  const additions = renderSettingsAdditions(bps[0], recipes);
  const recs = readRecords(projectDir, io);
  // A broken record must not block unrelated installs; surface it as a warning instead.
  for (const i of recs.issues) issues.push({ ...i, level: 'warning' });
  // A corrupt project record cannot be merged; rebuilding it would lose the baseline hashes and protection state,
  // so its entry becomes a conflict instead of being overwritten.
  const projectRecordCorrupt = recs.issues.some((i) => i.path === PATHS.projectRecord);
  const owned = ownedPaths(recs.harnesses, recs.project);

  const readDisk = (/** @type {string} */ rel) => readTextOrNull(path.join(projectDir, rel), io);

  // 3a. Decide the status of the rendered files first; the project record depends on which shared files will really be written.
  /** @type {PlanEntry[]} */
  const entries = [];
  for (const f of rendered) {
    const disk = readDisk(f.path);
    if (disk === null) { entries.push({ ...f, status: 'new' }); continue; }
    if (normalizeEol(disk) === normalizeEol(f.content)) { entries.push({ ...f, status: 'same' }); continue; }
    if (f.owner === 'harness') {
      entries.push({ ...f, status: 'conflict', reason: 'This file already exists. Change the harness name or role id.' });
      continue;
    }
    // Shared project file: only overwrite when the user never edited it (disk hash equals the recorded baseline).
    const recorded = recs.project?.files.find((r) => r.path === f.path);
    if (recorded && hashContent(disk) === recorded.sha256) {
      entries.push({ ...f, status: 'update' });
    } else if (!recorded && f.kind === 'hook-script' && f.path !== ENV_GUARD_SCRIPT) {
      // A harness hook script path holding a file harness-kit never installed: skipping it would make the new hooks run
      // that unknown file without the user ever seeing it in the preview, so the install stops until the user moves it.
      entries.push({ ...f, status: 'conflict', reason: UNRECORDED_SCRIPT_REASON });
    } else {
      entries.push({ ...f, status: 'skip' });
      issues.push({
        level: 'warning', code: 'BASELINE_MODIFIED_SKIPPED', path: f.path,
        message: `${f.path} was edited after it was installed, so it was left as it is (the rest of the install continues).`,
      });
    }
  }

  // 2. Record files: one harness record per blueprint (each lists only its own harness files and stores its blueprint,
  // links included) and one project record. A skipped shared file must not get a new hash in the project record.
  const writtenRendered = entries.filter((e) => e.status !== 'skip' && e.status !== 'conflict');
  // Every harness hook script counts as used by its harness, even a skipped one: its hooks still run the file on disk.
  const users = bps.map((bp) => ({ harness: bp.name, scriptPaths: commandRecipesOf(bp, recipes).map((r) => hookScriptPath(r.id)) }));
  const projectRecordFile = buildProjectRecord(recs.project, writtenRendered, additions, { kitVersion: deps.kitVersion, users });
  /** @type {Array<[RenderedFile, 'harness' | 'project']>} */
  const recordFiles = [
    ...bps.map((bp, i) => /** @type {[RenderedFile, 'harness']} */ ([{
      path: harnessRecordPath(bp.name), kind: 'record', owner: 'harness',
      content: recordText(buildHarnessRecord(bp, renderedBy[i], { now: deps.now, kitVersion: deps.kitVersion })),
    }, 'harness'])),
    [{ path: PATHS.projectRecord, kind: 'record', owner: 'project', content: recordText(projectRecordFile) }, 'project'],
  ];
  for (const [f, which] of recordFiles) {
    const disk = readDisk(f.path);
    if (which === 'project' && projectRecordCorrupt) {
      entries.push({
        ...f, status: 'conflict',
        reason: 'The project record (.claude/harness-kit/_project.json) could not be read. Fix or remove it before installing.',
      });
    } else if (disk === null) entries.push({ ...f, status: 'new' });
    else if (normalizeEol(disk) === normalizeEol(f.content)) entries.push({ ...f, status: 'same' });
    else if (which === 'harness') entries.push({ ...f, status: 'conflict', reason: 'A harness with the same name already exists.' });
    else entries.push({ ...f, status: 'update' });
  }

  // How the messages below refer to a harness: a single plan keeps its wording, a pair names the harness.
  const harnessRef = (/** @type {Blueprint} */ bp) => (pair ? `the '${bp.name}' harness` : 'this harness');

  // 4. A personal skill with the entry's name takes precedence over the project one, so the entry would never run.
  for (const bp of bps) {
    const personalEntry = path.join(deps.homeDir, '.claude', 'skills', bp.name, 'SKILL.md');
    if (readTextOrNull(personalEntry, io) !== null) {
      issues.push({
        level: 'error', code: 'ENTRY_SHADOWED', path: personalEntry,
        message: `A personal skill named '${bp.name}' already exists (${personalEntry}) and would shadow ${harnessRef(bp)}. Change the harness name.`,
      });
    }
  }

  // 4b. Names must be free, not only paths. A skill replaces a command (.claude/commands/<name>.md) of the same name, and
  // Claude Code finds agents and skills by their frontmatter `name`, so a file under a different file name still collides.
  /** @type {Array<{ dir: string, display: (rel: string) => string, where: string }>} */
  const commandDirs = [
    { dir: path.join(projectDir, COMMANDS_DIR), display: (rel) => `${COMMANDS_DIR}/${rel}`, where: 'project' },
    { dir: path.join(deps.homeDir, COMMANDS_DIR), display: (rel) => path.join(deps.homeDir, COMMANDS_DIR, rel), where: 'personal' },
  ];
  const diskAgentPaths = listAgentPaths(projectDir, io);
  const diskSkillPaths = listSkillPaths(projectDir, io);
  for (const bp of bps) {
    const agentNames = new Set(bp.roles.map((r) => agentNameOf(bp.name, r.id)));
    const conventionsName = bp.conventions ? conventionsNameOf(bp.name) : null;
    const generatedSkillNames = new Set([bp.name, ...[...agentNames].map(playbookNameOf), ...(conventionsName ? [conventionsName] : [])]);
    // Only agent and playbook names change with the role id; the entry and the conventions skill take the harness name.
    const renameHint = (/** @type {string} */ name) => (name === bp.name || name === conventionsName ? 'the harness name' : 'the harness name or the role id');
    for (const { dir, display, where } of commandDirs) {
      for (const rel of listCommandFiles(dir, io)) {
        const name = commandNameOf(rel);
        if (!generatedSkillNames.has(name)) continue;
        issues.push({
          level: 'error', code: 'NAME_COLLISION', path: display(rel),
          message: `The ${where} command ${display(rel)} defines /${name}, and ${harnessRef(bp)} would install a skill with the same name, which replaces that command. Change ${renameHint(name)}.`,
        });
      }
    }
    /** @type {Array<[string[], Set<string>, string]>} */
    const nameScans = [[diskAgentPaths, agentNames, 'agent'], [diskSkillPaths, generatedSkillNames, 'skill']];
    for (const [paths, names, kind] of nameScans) {
      for (const rel of paths) {
        if (renderedPaths.has(rel)) continue; // same path: already decided above (same / conflict)
        const text = readDisk(rel);
        const name = text === null ? null : frontmatterName(text);
        if (name === null || !names.has(name)) continue;
        issues.push({
          level: 'error', code: 'NAME_COLLISION', path: rel,
          message: `The ${kind} file ${rel} is already named '${name}', the same name as ${kind === 'agent' ? 'an' : 'a'} ${kind} ${harnessRef(bp)} would install. Change ${renameHint(name)}.`,
        });
      }
    }
  }

  // 5. Policy check of what we are about to write, plus format warnings for the user's own agent/skill files (never blocking).
  const skillNames = new Set([...renderedPaths, ...diskSkillPaths].map((p) => SKILL_PATH.exec(p)?.[1]).filter((n) => typeof n === 'string'));
  const fileExists = (/** @type {string} */ rel) => {
    if (renderedPaths.has(rel)) return true;
    try { return io.existsSync(path.join(projectDir, rel)); } catch { return false; }
  };
  // The recipes let the check reject a rendered hook that was not built from one (onDisk is unset: here that is an error).
  const ctx = { skillNames: /** @type {Set<string>} */ (skillNames), fileExists, recipes };
  issues.push(...validateFiles(rendered.map((f) => ({ path: f.path, content: f.content, owned: true })), ctx));

  /** @type {Array<{ path: string, content: string, owned: boolean }>} */
  const others = [];
  for (const rel of [...diskAgentPaths, ...diskSkillPaths]) {
    if (owned.has(rel) || renderedPaths.has(rel)) continue;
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
      issues.push({ level: 'error', code: 'SETTINGS_PARSE', path: PATHS.settings, message: settingsParseMessage(e) });
    }
  }
  // Lets the preview say "already installed" instead of "off" when this blueprint does not ask for protection.
  const protectionInstalled = readEnvProtection(settingsBefore).installed;

  const ok = !issues.some((i) => i.level === 'error') && !entries.some((e) => e.status === 'conflict');
  return { ok, entries, settings, issues, digest: planDigest(entries, settings), protectionInstalled };
}
