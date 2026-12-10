// @ts-check
// Protection plans (`plan --protection <full|deny-only|off> [--env-exception <name>]...`): the project's .env protection
// changed layer by layer, through the same plan, preview, approval code and apply as an install.
// - `full`: the .env deny rules (and the exception rules after them) in permissions.deny, the env-guard hook (the Bash
//   check, with `--allow` per exception) in hooks.PreToolUse, and the env-guard script;
// - `deny-only`: the deny rules only;
// - `off`: none of them.
// The current state is what the project record says harness-kit installed (`envProtection`). Entries it recorded and the
// target no longer wants are removed from settings.json, missing wanted ones are added (editSettings: the same lossless
// rewrite rule as the merge of an install), and the env-guard script is written, or deleted to the backup. The project
// record keeps the level as `envProtection.choice`, which later installs and edits follow (see keptProtectionChoice).
// Why its own module: this plan has no blueprint, and it is the only plan that removes settings entries.
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { DEFAULT_ENV_EXCEPTIONS, ENV_DENY_RULES, ENV_EXCEPTION_PATTERN, PATHS, PROTECTION_LEVELS, envExceptionRule } from './constants.mjs';
import { checkEnvExceptions } from './blueprint.mjs';
import { buildHookGroup, hookScriptPath } from './recipes.mjs';
import { readRecords, toFileRecord } from './records.mjs';
import { editSettings, readEnvProtection, SettingsParseError } from './settings.mjs';
import { defaultIo, hashContent, normalizeEol, readTextOrNull } from './fsutil.mjs';
import { planDigest, settingsParseMessage } from './plan.mjs';

/** @typedef {import('./types.mjs').Io} Io */
/** @typedef {import('./types.mjs').Issue} Issue */
/** @typedef {import('./types.mjs').Recipe} Recipe */
/** @typedef {import('./types.mjs').PlanEntry} PlanEntry */
/** @typedef {import('./types.mjs').PlanResult} PlanResult */
/** @typedef {import('./types.mjs').FileRecord} FileRecord */
/** @typedef {import('./types.mjs').ProjectRecord} ProjectRecord */
/** @typedef {import('./types.mjs').ProtectionLevel} ProtectionLevel */
/** @typedef {import('./types.mjs').SettingsAdditions} SettingsAdditions */

const ENV_GUARD_SCRIPT = hookScriptPath('env-guard');
// The exception rule envExceptionRule builds (`Read(!**/<name>)`), read back to find the recorded exceptions.
const EXCEPTION_RULE = /^Read\(!\*\*\/(.+)\)$/;
// The option a protection plan takes its exceptions from; the issue path of an exception that fails the rule.
const EXCEPTION_OPTION = '--env-exception';

const SCRIPT_DELETE_REASON = 'The protection no longer has the Bash check, so its script moves to the backup.';

/**
 * The exception names in deny rules, in order: each `Read(!**\/<name>)` rule whose name passes the exception rule.
 * Why the check again: the record is user-editable JSON, and these names go into a hook command.
 * @param {string[]} rules
 * @returns {string[]}
 */
export function exceptionsOfRules(rules) {
  /** @type {string[]} */
  const names = [];
  for (const rule of rules) {
    const name = EXCEPTION_RULE.exec(rule)?.[1];
    if (name !== undefined && ENV_EXCEPTION_PATTERN.test(name)) names.push(name);
  }
  return names;
}

/**
 * The protection the project record says harness-kit installed: its level (`off` without a record or when it is not
 * enabled; `full` when the env-guard hook was added, else `deny-only`), the deny rules it added and their exceptions.
 * Defensive about the shape: a record is user-editable JSON.
 * @param {ProjectRecord | null} project
 * @returns {{ level: ProtectionLevel, denyRules: string[], hook: boolean, exceptions: string[] }}
 */
export function recordedProtection(project) {
  const ep = project?.envProtection;
  if (ep === undefined || ep.enabled !== true) return { level: 'off', denyRules: [], hook: false, exceptions: [] };
  const denyRules = Array.isArray(ep.denyRules) ? ep.denyRules.filter((r) => typeof r === 'string') : [];
  const hook = ep.hookEvent === 'PreToolUse';
  return { level: hook ? 'full' : 'deny-only', denyRules, hook, exceptions: exceptionsOfRules(denyRules) };
}

/**
 * The settings entries of a protection level with these exceptions: for `full` the deny rules and the env-guard hook
 * group (exactly as an install renders them, see renderSettingsAdditions), for `deny-only` the deny rules, for `off` none.
 * @param {ProtectionLevel} level
 * @param {string[]} exceptions names that passed checkEnvExceptions
 * @param {Recipe} envGuard
 * @returns {SettingsAdditions}
 */
export function protectionEntries(level, exceptions, envGuard) {
  if (level === 'off') return { denyRules: [], hooks: [] };
  const denyRules = [...ENV_DENY_RULES, ...exceptions.map(envExceptionRule)];
  if (level === 'deny-only') return { denyRules, hooks: [] };
  return { denyRules, hooks: [{ event: envGuard.event, group: buildHookGroup(envGuard, { allow: exceptions }) }] };
}

/** How a warning names a hook entry of settings.json. @param {string} event @param {string | null | undefined} matcher @returns {string} */
const hookRef = (event, matcher) => `hooks.${event}${matcher ? ` (${matcher})` : ''}`;

/** @param {string} rule @returns {Issue} */
const ruleNotFound = (rule) => ({
  level: 'warning', code: 'PROTECTION_ENTRY_NOT_FOUND', path: PATHS.settings,
  message: `harness-kit added the deny rule "${rule}", but permissions.deny of .claude/settings.json no longer holds it as written, so it was left alone. If you changed it by hand, your version stays; remove it yourself if you no longer want it.`,
});

/** @param {string} event @param {string | null | undefined} matcher @returns {Issue} */
const hookNotFound = (event, matcher) => ({
  level: 'warning', code: 'PROTECTION_ENTRY_NOT_FOUND', path: PATHS.settings,
  message: `harness-kit added the Bash check (the env-guard hook in ${hookRef(event, matcher)}), but .claude/settings.json no longer holds it as written, so it was left alone. If you changed it by hand, your version stays; remove it yourself if you no longer want it.`,
});

/** @param {string} message @returns {Issue} */
const scriptKept = (message) => ({ level: 'warning', code: 'HOOK_SCRIPT_KEPT', path: ENV_GUARD_SCRIPT, message });

/**
 * Whether a hook in settings.json text still runs the env-guard script. Text that cannot be read counts as yes, so the
 * script is kept: a hook left pointing at a deleted script fails on every Bash command.
 * @param {string | null} text
 * @returns {boolean}
 */
function settingsRunEnvGuard(text) {
  if (text === null || text.trim() === '') return false;
  try {
    const data = JSON.parse(text);
    const hooks = typeof data === 'object' && data !== null ? data.hooks : undefined;
    return hooks !== undefined && (JSON.stringify(hooks) ?? '').includes(ENV_GUARD_SCRIPT);
  } catch {
    return true;
  }
}

/** @param {Issue} i @returns {boolean} */
const isError = (i) => i.level === 'error';

/** Serializes a record the same way apply writes it (as plan.mjs does). @param {unknown} record @returns {string} */
const recordText = (record) => `${JSON.stringify(record, null, 2)}\n`;

/**
 * Computes a protection plan. Never writes to disk.
 * `request.exceptions` are the `--env-exception` names (duplicates dropped); when absent, the recorded exceptions are
 * kept (or, when the protection is off, the default `.env.example`). They follow the blueprint rule (checkEnvExceptions, issue path `--env-exception`); `off` takes none.
 * The plan's entries are the env-guard script (`new`, `same` or `update` for `full`; `delete` otherwise, when the record
 * lists it and its content is still what harness-kit wrote) and the project record, whose `envProtection` becomes the
 * target with `choice` set. A recorded entry that is not in settings.json as written gives PROTECTION_ENTRY_NOT_FOUND
 * and is left alone; a script the user edited, or that a hook left in settings.json still runs, is kept
 * (HOOK_SCRIPT_KEPT for a deletion, BASELINE_MODIFIED_SKIPPED for a rewrite). The plan is an edit plan (`edit: true`),
 * so apply backs up settings.json, the record and a replaced or deleted script first.
 * @param {string} projectDir
 * @param {{ level: ProtectionLevel, exceptions?: string[] }} request
 * @param {{ recipes: Map<string, Recipe>, kitVersion: string, io?: Io }} deps
 * @returns {PlanResult}
 */
export function computeProtectionPlan(projectDir, request, deps) {
  const io = deps.io ?? defaultIo;
  const target = request.level;
  // Defensive: the CLI checks the level, and refuses exceptions for `off`, before planning.
  if (!PROTECTION_LEVELS.includes(target)) throw new Error(`Unknown protection level: ${String(target)} (the CLI checks this first)`);
  if (target === 'off' && (request.exceptions ?? []).length > 0) throw new Error('--protection off takes no exceptions (the CLI checks this first)');
  const envGuard = deps.recipes.get('env-guard');
  if (!envGuard || typeof envGuard.scriptSource !== 'string') throw new Error("The recipe 'env-guard' or its script was not found");

  const recs = readRecords(projectDir, io);
  // A broken harness record does not matter here; a broken project record (or a records folder that cannot be read)
  // does: without it the plan cannot know what harness-kit installed, so it stops before touching anything.
  const blocking = (/** @type {Issue} */ i) => i.path === PATHS.projectRecord || i.path === PATHS.kit;
  const recordIssues = recs.issues.map((i) => (blocking(i) ? i : { ...i, level: /** @type {const} */ ('warning') }));
  const blocked = (/** @type {Issue[]} */ list) => /** @type {PlanResult} */ ({ ok: false, entries: [], settings: null, issues: list, digest: '', protectionInstalled: false });
  if (recordIssues.some(isError)) return blocked(recordIssues);

  const recorded = recordedProtection(recs.project);
  // Without --env-exception the current exceptions stay; protection that is off has none, so turning it on again
  // starts from the default (.env.example), as an install would, instead of blocking the template file too.
  const keptExceptions = recorded.level === 'off' ? [...DEFAULT_ENV_EXCEPTIONS] : recorded.exceptions;
  const targetExceptions = target === 'off' ? [] : request.exceptions !== undefined ? [...new Set(request.exceptions)] : keptExceptions;
  const exceptionIssues = target === 'off' ? [] : checkEnvExceptions(targetExceptions, deps.recipes, {
    listPath: EXCEPTION_OPTION, itemPath: () => EXCEPTION_OPTION, withBashCheck: target === 'full',
  });
  if (exceptionIssues.some(isError)) return blocked([...exceptionIssues, ...recordIssues]);
  /** @type {Issue[]} */
  const issues = [...recordIssues];
  const readDisk = (/** @type {string} */ rel) => readTextOrNull(path.join(projectDir, rel), io);

  // 1. settings.json: the recorded entries the target no longer wants go, the wanted ones are added when missing.
  const wanted = protectionEntries(target, targetExceptions, envGuard);
  /** @type {SettingsAdditions} */
  const remove = { denyRules: [...new Set(recorded.denyRules)].filter((r) => !wanted.denyRules.includes(r)), hooks: [] };
  if (recorded.hook) {
    // The record keeps the hook's event, not the group: the group is rebuilt the way the install built it, from the
    // recorded exceptions (the same names went into the deny rules and the hook's --allow arguments).
    try {
      const group = buildHookGroup(envGuard, { allow: recorded.exceptions });
      if (!wanted.hooks.some((w) => w.event === envGuard.event && isDeepStrictEqual(w.group, group))) remove.hooks.push({ event: envGuard.event, group });
    } catch {
      // The recorded exceptions cannot make a valid hook (the record was changed by hand), so the hook cannot be found.
      issues.push(hookNotFound(envGuard.event, envGuard.matcher));
    }
  }
  const settingsBefore = readDisk(PATHS.settings);
  /** @type {PlanResult['settings']} */
  let settings = null;
  let settingsAfter = settingsBefore;
  let settingsFailed = false;
  try {
    const edited = editSettings(settingsBefore, { add: wanted, remove });
    issues.push(...edited.notFound.denyRules.map(ruleNotFound), ...edited.notFound.hooks.map((h) => hookNotFound(h.event, h.group.matcher)));
    if (edited.changed) {
      settings = { path: PATHS.settings, before: settingsBefore, after: edited.text, added: edited.added, removed: edited.removed };
      settingsAfter = edited.text;
    }
  } catch (e) {
    if (!(e instanceof SettingsParseError)) throw e;
    settingsFailed = true;
    issues.push({ level: 'error', code: 'SETTINGS_PARSE', path: PATHS.settings, message: settingsParseMessage(e) });
  }

  // 2. The env-guard script. `scriptRecord`: its entry in the new project record (undefined keeps the old one, null drops it).
  /** @type {PlanEntry[]} */
  const entries = [];
  const scriptDisk = readDisk(ENV_GUARD_SCRIPT);
  const recordedScript = recs.project?.files.find((f) => f.path === ENV_GUARD_SCRIPT);
  /** @type {FileRecord | null | undefined} */
  let scriptRecord;
  if (target === 'full') {
    /** @type {import('./types.mjs').RenderedFile} */
    const f = { path: ENV_GUARD_SCRIPT, kind: 'hook-script', owner: 'project', content: envGuard.scriptSource };
    if (scriptDisk === null) {
      entries.push({ ...f, status: 'new' });
      scriptRecord = toFileRecord(f);
    } else if (normalizeEol(scriptDisk) === normalizeEol(f.content)) {
      entries.push({ ...f, status: 'same' });
      scriptRecord = toFileRecord(f);
    } else if (recordedScript !== undefined && hashContent(scriptDisk) === recordedScript.sha256) {
      // Still what harness-kit wrote (an older recipe version): replaced, like a shared project file of an install.
      entries.push({ ...f, status: 'update', diskSha256: hashContent(scriptDisk) });
      scriptRecord = toFileRecord(f);
    } else {
      // Changed by hand (or never written by harness-kit): never overwritten, as in an install.
      entries.push({ ...f, status: 'skip' });
      issues.push({
        level: 'warning', code: 'BASELINE_MODIFIED_SKIPPED', path: ENV_GUARD_SCRIPT,
        message: `${ENV_GUARD_SCRIPT} was edited after it was installed, so it was left as it is (the rest of the change continues).`,
      });
    }
  } else if (recordedScript !== undefined && !settingsFailed) {
    // A script the record does not list is not harness-kit's file, so it is left alone (no entry). Nor is it decided
    // while settings.json cannot be changed: the plan is refused, and the hook that runs the script stays for now.
    if (scriptDisk === null) {
      scriptRecord = null;
    } else if (settingsRunEnvGuard(settingsAfter)) {
      issues.push(scriptKept(`A hook in .claude/settings.json still runs ${ENV_GUARD_SCRIPT} (one harness-kit did not record, or one you changed), so the script was kept. Remove that hook first if you no longer want the Bash check, then run plan again.`));
    } else if (hashContent(scriptDisk) === recordedScript.sha256) {
      const diskSha256 = hashContent(scriptDisk);
      entries.push({ path: ENV_GUARD_SCRIPT, kind: 'hook-script', owner: 'project', content: '', status: 'delete', diskSha256, reason: SCRIPT_DELETE_REASON });
      scriptRecord = null;
    } else {
      issues.push(scriptKept(`The protection no longer has the Bash check, but ${ENV_GUARD_SCRIPT} is not what harness-kit installed (it was changed by hand), so it was kept. Delete it yourself if nothing else needs it.`));
    }
  }

  // 3. The project record: the target protection with the user's choice, the script entry as decided, the rest kept.
  const prev = recs.project;
  /** @type {Map<string, FileRecord>} */
  const files = new Map((prev?.files ?? []).map((f) => [f.path, f]));
  if (scriptRecord === null) files.delete(ENV_GUARD_SCRIPT);
  else if (scriptRecord !== undefined) files.set(ENV_GUARD_SCRIPT, scriptRecord);
  /** @type {ProjectRecord['envProtection']} */
  const envProtection = target === 'off'
    ? { enabled: false, denyRules: [], hookEvent: null, choice: 'off' }
    : { enabled: true, denyRules: [...wanted.denyRules], hookEvent: target === 'full' ? 'PreToolUse' : null, choice: target };
  /** @type {ProjectRecord} */
  const record = { schemaVersion: 1, kitVersion: deps.kitVersion, envProtection, files: [...files.values()] };
  if (prev?.scriptUsers !== undefined && Object.keys(prev.scriptUsers).length > 0) record.scriptUsers = prev.scriptUsers;
  const content = recordText(record);
  const recordDisk = readDisk(PATHS.projectRecord);
  /** @type {import('./types.mjs').RenderedFile} */
  const recordFile = { path: PATHS.projectRecord, kind: 'record', owner: 'project', content };
  if (recordDisk === null) entries.push({ ...recordFile, status: 'new' });
  else if (normalizeEol(recordDisk) === content) entries.push({ ...recordFile, status: 'same' });
  else entries.push({ ...recordFile, status: 'update', diskSha256: hashContent(recordDisk) });

  const ok = !issues.some(isError) && !entries.some((e) => e.status === 'conflict');
  return {
    ok, entries, settings, issues, digest: planDigest(entries, settings),
    protectionInstalled: readEnvProtection(settingsBefore).installed,
    edit: true,
    protection: { current: recorded.level, target, currentExceptions: recorded.exceptions, targetExceptions },
  };
}
