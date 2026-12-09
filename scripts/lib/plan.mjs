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
 * Computes the plan. Never writes to disk.
 * @param {string} projectDir
 * @param {unknown} bpInput
 * @param {{ recipes: Map<string, Recipe>, homeDir: string, now: string, kitVersion: string, io?: Io }} deps
 * @returns {PlanResult}
 */
export function computePlan(projectDir, bpInput, deps) {
  const io = deps.io ?? defaultIo;
  const { recipes } = deps;

  // 1. A broken blueprint is not rendered at all (rendering unvalidated data could throw or produce unsafe paths).
  // The tooling lets the check reject a formatter or linter hook for a tool this project does not use.
  const bpIssues = validateBlueprint(bpInput, { recipes, tooling: detectTooling(projectDir, io) });
  if (bpIssues.some((i) => i.level === 'error')) {
    return { ok: false, entries: [], settings: null, issues: bpIssues, digest: '', protectionInstalled: false };
  }
  const bp = /** @type {Blueprint} */ (bpInput);
  /** @type {Issue[]} */
  const issues = [...bpIssues];

  // 1b. Every conventions rule must rest on files that really exist: evidence the project does not have means the
  // analysis could not ground that rule in the code, so it must not reach the agents as a rule.
  for (const ev of conventionsEvidence(bp.conventions)) {
    if (isProjectFile(projectDir, ev.file, io)) continue;
    issues.push({
      level: 'error', code: 'CONVENTIONS_EVIDENCE_MISSING', path: ev.path,
      message: `The evidence file ${ev.file} does not exist in this project, so this rule cannot be grounded in the code. Fix the path or remove the rule.`,
    });
  }

  const rendered = renderHarness(bp, recipes);
  const additions = renderSettingsAdditions(bp, recipes);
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

  // 2. Record files. A skipped shared file must not get a new hash in the project record.
  const writtenRendered = entries.filter((e) => e.status !== 'skip' && e.status !== 'conflict');
  const harnessRecordFile = buildHarnessRecord(bp, rendered, { now: deps.now, kitVersion: deps.kitVersion });
  // Every harness hook script counts as used by this harness, even a skipped one: its hooks still run the file on disk.
  const scriptPaths = commandRecipesOf(bp, recipes).map((r) => hookScriptPath(r.id));
  const projectRecordFile = buildProjectRecord(recs.project, writtenRendered, additions, {
    kitVersion: deps.kitVersion, harness: bp.name, scriptPaths,
  });
  /** @type {Array<[RenderedFile, 'harness' | 'project']>} */
  const recordFiles = [
    [{ path: harnessRecordPath(bp.name), kind: 'record', owner: 'harness', content: recordText(harnessRecordFile) }, 'harness'],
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

  // 4. A personal skill with the entry's name takes precedence over the project one, so the entry would never run.
  const personalEntry = path.join(deps.homeDir, '.claude', 'skills', bp.name, 'SKILL.md');
  if (readTextOrNull(personalEntry, io) !== null) {
    issues.push({
      level: 'error', code: 'ENTRY_SHADOWED', path: personalEntry,
      message: `A personal skill named '${bp.name}' already exists (${personalEntry}) and would shadow this harness. Change the harness name.`,
    });
  }

  // 4b. Names must be free, not only paths. A skill replaces a command (.claude/commands/<name>.md) of the same name, and
  // Claude Code finds agents and skills by their frontmatter `name`, so a file under a different file name still collides.
  const renderedPaths = new Set(rendered.map((f) => f.path));
  const agentNames = new Set(bp.roles.map((r) => agentNameOf(bp.name, r.id)));
  const conventionsName = bp.conventions ? conventionsNameOf(bp.name) : null;
  const generatedSkillNames = new Set([bp.name, ...[...agentNames].map(playbookNameOf), ...(conventionsName ? [conventionsName] : [])]);
  // Only agent and playbook names change with the role id; the entry and the conventions skill take the harness name.
  const renameHint = (/** @type {string} */ name) => (name === bp.name || name === conventionsName ? 'the harness name' : 'the harness name or the role id');
  /** @type {Array<{ dir: string, display: (rel: string) => string, where: string }>} */
  const commandDirs = [
    { dir: path.join(projectDir, COMMANDS_DIR), display: (rel) => `${COMMANDS_DIR}/${rel}`, where: 'project' },
    { dir: path.join(deps.homeDir, COMMANDS_DIR), display: (rel) => path.join(deps.homeDir, COMMANDS_DIR, rel), where: 'personal' },
  ];
  for (const { dir, display, where } of commandDirs) {
    for (const rel of listCommandFiles(dir, io)) {
      const name = commandNameOf(rel);
      if (!generatedSkillNames.has(name)) continue;
      issues.push({
        level: 'error', code: 'NAME_COLLISION', path: display(rel),
        message: `The ${where} command ${display(rel)} defines /${name}, and this harness would install a skill with the same name, which replaces that command. Change ${renameHint(name)}.`,
      });
    }
  }
  const diskAgentPaths = listAgentPaths(projectDir, io);
  const diskSkillPaths = listSkillPaths(projectDir, io);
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
        message: `The ${kind} file ${rel} is already named '${name}', the same name as a ${kind} this harness would install. Change ${renameHint(name)}.`,
      });
    }
  }

  // 5. Policy check of what we are about to write, plus format warnings for the user's own agent/skill files (never blocking).
  const skillNames = new Set([...rendered.map((f) => f.path), ...diskSkillPaths].map((p) => SKILL_PATH.exec(p)?.[1]).filter((n) => typeof n === 'string'));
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
