// @ts-check
// harness-kit CLI: status / scan / show / render / plan / apply / validate.
// Why: the /harness-kit:new skill drives these commands from Bash. `apply` recomputes the plan and compares the approval
// code, which is what guarantees the user approved exactly what gets written.
import { readFileSync, realpathSync, statSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { fileURLToPath, pathToFileURL } from 'node:url';
import os from 'node:os';
import path from 'node:path';
import { collectStatus } from './lib/status.mjs';
import { collectScan } from './lib/scan.mjs';
import { computePlan } from './lib/plan.mjs';
import { computeProtectionPlan } from './lib/protection.mjs';
import { computeRestorePlan, isBackupName } from './lib/restore.mjs';
import { formatPreview, formatIssues, issueMessage } from './lib/preview.mjs';
import { applyPlan } from './lib/apply.mjs';
import { collectShow, plannedFileOf, renderRecordedFile } from './lib/show.mjs';
import { validateProject } from './lib/validate.mjs';
import { loadRecipes } from './lib/recipes.mjs';
import { defaultIo } from './lib/fsutil.mjs';
import { PROTECTION_LEVELS } from './lib/constants.mjs';
import { LANGS, t } from './lib/messages.mjs';

/** @typedef {import('./lib/types.mjs').Issue} Issue */
/** @typedef {import('./lib/types.mjs').ApplyResult} ApplyResult */
/** @typedef {import('./lib/types.mjs').PlanResult} PlanResult */
/** @typedef {import('./lib/types.mjs').ProtectionLevel} ProtectionLevel */
/** @typedef {import('./lib/types.mjs').Lang} Lang */
/**
 * `out` and `err` print one message (a line break follows it). `write`, when given, prints text exactly as it is: the
 * file that `show --file` and `render` print goes there, so stdout holds the file byte for byte. Without it the file
 * goes to `out` without its last line break (tests and other callers that only collect messages).
 * @typedef {{ cwd: string, homeDir: string, now?: string, out: (s: string) => void, err: (s: string) => void, write?: (s: string) => void }} CliEnv
 */

const PLUGIN_ROOT = fileURLToPath(new URL('..', import.meta.url));

const USAGE = [
  'Usage:',
  '  kit.mjs status [--project <dir>]',
  '  kit.mjs scan [--project <dir>]',
  '  kit.mjs show <name> [--project <dir>]',
  '  kit.mjs show <name> --file <path> [--project <dir>]',
  '  kit.mjs plan <blueprint.json> [<blueprint.json>] [--project <dir>] [--json]',
  '  kit.mjs apply <blueprint.json> [<blueprint.json>] --approved <approval-code> [--project <dir>]',
  '  kit.mjs plan --edit [<blueprint.json>...] [--remove <name>]... [--project <dir>] [--json]',
  '  kit.mjs apply --edit [<blueprint.json>...] [--remove <name>]... --approved <approval-code> [--project <dir>]',
  '    (--remove implies --edit; an edit takes at least one blueprint file or --remove)',
  '  kit.mjs plan --protection <full|deny-only|off> [--env-exception <name>]... [--project <dir>] [--json]',
  '  kit.mjs apply --protection <full|deny-only|off> [--env-exception <name>]... --approved <approval-code> [--project <dir>]',
  '    (--protection takes no blueprint file, --edit or --remove; without --env-exception the current exceptions are kept)',
  '  kit.mjs plan --restore <backup> [--project <dir>] [--json]',
  '  kit.mjs apply --restore <backup> --approved <approval-code> [--project <dir>]',
  '    (<backup> is a folder name in .claude/harness-kit/backups/; --restore puts back the files of that backed-up change',
  '    and takes no blueprint file, --edit, --remove or --protection)',
  '  kit.mjs render <blueprint.json> [<blueprint.json>] --file <path> [--project <dir>]',
  '  kit.mjs render --edit [<blueprint.json>...] [--remove <name>]... --file <path> [--project <dir>]',
  '    (show --file prints one agent or skill file as harness-kit rendered it from the install record; render prints it',
  '    as the plan of the same arguments renders it now; both print the file only and write nothing)',
  '  kit.mjs validate [--project <dir>] [--json]',
  '  (every command also takes --lang <en|ko>, the language of the text for people (default en); JSON output, codes,',
  '  paths, commands and the approval code line stay the same in every language)',
].join('\n');

const COMMANDS = ['status', 'scan', 'show', 'render', 'plan', 'apply', 'validate'];

// Printed when a rollback could not restore everything. SKILL.md tells Claude to relay it verbatim and stop. This is the
// English line; `--lang ko` prints the Korean one (formatApplyResult).
export const ROLLBACK_INCOMPLETE = t('en', 'result.rollbackIncomplete');

/** Thrown for bad arguments or unreadable input; mapped to exit code 2. */
class UsageError extends Error {}

/** Reads the plugin version; falls back to '0.0.0' because plugin.json may not exist yet. @returns {string} */
function readKitVersion() {
  try {
    const raw = JSON.parse(readFileSync(path.join(PLUGIN_ROOT, '.claude-plugin', 'plugin.json'), 'utf8'));
    return typeof raw?.version === 'string' ? raw.version : '0.0.0';
  } catch {
    return '0.0.0';
  }
}

/**
 * Reads and parses the blueprint file.
 * @param {string} file absolute path
 * @returns {unknown}
 */
function readBlueprint(file) {
  let text;
  try {
    text = readFileSync(file, 'utf8');
  } catch (e) {
    throw new UsageError(`Cannot read blueprint file ${file}: ${e instanceof Error ? e.message : String(e)}`);
  }
  try {
    return JSON.parse(text);
  } catch {
    throw new UsageError(`Blueprint file is not valid JSON: ${file}`);
  }
}

/**
 * Formats the result of apply for the terminal. Exported so tests can check every branch without breaking the disk.
 * Why the branches: "Everything was rolled back." must only be claimed when the rollback really restored everything, and
 * warnings of a successful install (for example a draft that could not be deleted) must not be dropped silently.
 * The sentences follow `lang`; the paths, the issue codes and their tags do not.
 * @param {ApplyResult} result
 * @param {Lang} [lang] default English
 * @returns {{ stream: 'out' | 'err', text: string }}
 */
export function formatApplyResult(result, lang = 'en') {
  if (result.ok) {
    const warnings = result.issues.filter((i) => i.level === 'warning');
    // An edit (its result has `deleted`) says what it removed and where the previous files are; an install is unchanged.
    const isEdit = result.deleted !== undefined;
    const lines = [t(lang, isEdit ? 'result.updated' : 'result.installed'), ...result.written.map((w) => `  ${w}`)];
    if (isEdit && (result.deleted ?? []).length > 0) lines.push(t(lang, 'result.deleted'), ...(result.deleted ?? []).map((d) => `  ${d}`));
    // A restore names the backup it put back, before the backup of the restore itself.
    if (isEdit && typeof result.restoredFrom === 'string') lines.push(t(lang, 'result.restoredFrom', { dir: result.restoredFrom }));
    if (isEdit && typeof result.backupDir === 'string') lines.push(t(lang, 'result.backup', { dir: result.backupDir }));
    if (warnings.length > 0) lines.push(formatIssues(warnings, lang));
    return { stream: 'out', text: lines.join('\n') };
  }
  const rollbackFailures = result.issues.filter((i) => i.code === 'APPLY_ROLLBACK_FAILED');
  /** @type {string[]} */
  let ending;
  if (rollbackFailures.length > 0) {
    ending = [t(lang, 'result.rollbackIncomplete'), ...rollbackFailures.map((i) => `  - ${i.path ? `${i.path}: ` : ''}${issueMessage(i, lang)}`)];
  } else {
    // Only claim a rollback when one happened; a refused plan never touched the disk.
    ending = [t(lang, result.rolledBack ? 'result.rolledBack' : 'result.nothingWritten')];
  }
  return { stream: 'err', text: [formatIssues(result.issues, lang), ...ending].join('\n') };
}

/**
 * Prints a file exactly as it is (see CliEnv `write`).
 * @param {CliEnv} env
 * @param {string} content
 */
function printFile(env, content) {
  if (env.write !== undefined) env.write(content);
  else env.out(content.endsWith('\n') ? content.slice(0, -1) : content);
}

/**
 * The project path of `--file`: relative to the project root (where every harness file path starts), with `/`
 * separators. An absolute path inside the project works too; one outside it never matches a harness file.
 * @param {string} projectDir absolute
 * @param {string} file
 * @returns {string}
 */
function projectPathOf(projectDir, file) {
  return path.relative(projectDir, path.resolve(projectDir, file)).split(path.sep).join('/');
}

/**
 * Throws a UsageError unless `dir` is an existing directory.
 * Why: a mistyped --project must not report an empty project (status, validate) or create a new folder (apply).
 * @param {string} dir absolute path
 */
function requireProjectDir(dir) {
  let isDir = false;
  try {
    isDir = statSync(dir).isDirectory();
  } catch {
    isDir = false;
  }
  if (!isDir) throw new UsageError(`The project directory does not exist or is not a directory: ${dir}`);
}

/**
 * Runs the CLI. Returns the exit code instead of exiting so tests can call it.
 * @param {string[]} argv
 * @param {CliEnv} env
 * @returns {Promise<number>}
 */
export async function main(argv, env) {
  try {
    return await run(argv, env);
  } catch (e) {
    if (e instanceof UsageError) {
      env.err(`${e.message}\n${USAGE}`);
      return 2;
    }
    const message = e instanceof Error ? e.message : String(e);
    env.err(`Unexpected error: ${message}`);
    // Stack only on request: it is noise for users but essential when debugging.
    if (process.env.HARNESS_KIT_DEBUG === '1' && e instanceof Error && e.stack) env.err(e.stack);
    return 2;
  }
}

/**
 * @param {string[]} argv
 * @param {CliEnv} env
 * @returns {Promise<number>}
 */
async function run(argv, env) {
  /** @type {ReturnType<typeof parseArgs>} */
  let parsed;
  try {
    parsed = parseArgs({
      args: argv,
      allowPositionals: true,
      options: {
        project: { type: 'string' }, json: { type: 'boolean' }, approved: { type: 'string' }, edit: { type: 'boolean' },
        remove: { type: 'string', multiple: true }, protection: { type: 'string' }, 'env-exception': { type: 'string', multiple: true },
        file: { type: 'string' }, lang: { type: 'string' }, restore: { type: 'string' },
      },
    });
  } catch (e) {
    throw new UsageError(e instanceof Error ? e.message : String(e));
  }
  const [command, blueprintArg] = parsed.positionals;
  if (!command || !COMMANDS.includes(command)) throw new UsageError(command ? `Unknown command: ${command}` : 'No command given.');
  const { project, json, approved, edit, protection, file, restore } = parsed.values;
  // Every command takes --lang: the caller (the skill) knows the conversation language, so the script never guesses it.
  // Only text for people follows it; JSON output stays English, so a value that is not a language is refused rather
  // than silently printing English.
  const langArg = parsed.values.lang;
  if (langArg !== undefined && (typeof langArg !== 'string' || !LANGS.includes(/** @type {Lang} */ (langArg)))) {
    throw new UsageError(`--lang takes one of ${LANGS.join(', ')}.`);
  }
  /** @type {Lang} */
  const lang = langArg === undefined ? 'en' : /** @type {Lang} */ (langArg);
  /** @type {string[]} the harnesses to remove (`--remove`, repeatable) */
  const removals = Array.isArray(parsed.values.remove) ? parsed.values.remove.filter((r) => typeof r === 'string') : [];
  /** @type {string[]} the .env exceptions of a protection plan (`--env-exception`, repeatable) */
  const envExceptions = Array.isArray(parsed.values['env-exception']) ? parsed.values['env-exception'].filter((r) => typeof r === 'string') : [];
  // --edit, --remove, --protection, --env-exception and --restore only change what plan and apply do (render takes the
  // plan's --edit and --remove, because it prints what that plan renders); anywhere else they would be silently ignored,
  // so they are refused. --file only says which file show and render print.
  if (command !== 'plan' && command !== 'apply') {
    if (command !== 'render') {
      if (edit === true) throw new UsageError(`${command} does not take --edit.`);
      if (removals.length > 0) throw new UsageError(`${command} does not take --remove.`);
    }
    if (protection !== undefined) throw new UsageError(`${command} does not take --protection.`);
    if (envExceptions.length > 0) throw new UsageError(`${command} does not take --env-exception.`);
    if (restore !== undefined) throw new UsageError(`${command} does not take --restore.`);
  }
  if (file !== undefined && command !== 'show' && command !== 'render') throw new UsageError(`${command} does not take --file.`);
  if (file === '') throw new UsageError('--file needs the path of an agent or skill file, such as .claude/agents/<name>.md.');
  if (command === 'render') {
    // render prints one file of the plan and writes nothing: it has no approval to check and no JSON to print.
    if (typeof file !== 'string') throw new UsageError('render needs --file <path>: the agent or skill file to print.');
    if (approved !== undefined) throw new UsageError('render takes no --approved: it prints a file and writes nothing.');
    if (json === true) throw new UsageError('render takes no --json: it prints the file itself.');
  }
  if (removals.includes('')) throw new UsageError('--remove needs a harness name.');
  /** @type {string | null} the backup a restore plan puts back (`--restore`), null for any other plan */
  let restoreStamp = null;
  if (restore !== undefined) {
    // One folder name, never a path: the value must not reach any folder but the backups folder.
    if (!isBackupName(restore)) {
      throw new UsageError('--restore takes the name of a backup folder in .claude/harness-kit/backups/, such as 20261210-083005 (no slashes, no ..).');
    }
    restoreStamp = restore;
    // A restore puts back exactly the files of one backed-up change, so one approval covers exactly what its preview shows.
    if (parsed.positionals.length > 1) throw new UsageError('--restore takes no blueprint files: it puts back the files of one backup.');
    if (edit === true || removals.length > 0 || protection !== undefined) {
      throw new UsageError('--restore cannot be combined with --edit, --remove or --protection: restore a backup in a plan of its own.');
    }
  }
  /** @type {ProtectionLevel | null} the level of a protection plan (`--protection`), null for any other plan */
  let protectionLevel = null;
  if (protection !== undefined) {
    if (typeof protection !== 'string' || !PROTECTION_LEVELS.includes(protection)) {
      throw new UsageError(`--protection takes one of ${PROTECTION_LEVELS.join(', ')}.`);
    }
    protectionLevel = /** @type {ProtectionLevel} */ (protection);
    // The protection belongs to the project, not to a harness: a plan changes one or the other, so one approval covers
    // exactly what its preview shows.
    if (parsed.positionals.length > 1) throw new UsageError('--protection takes no blueprint files: it changes the project protection only.');
    if (edit === true || removals.length > 0) throw new UsageError('--protection cannot be combined with --edit or --remove: change the protection in a plan of its own.');
    if (protectionLevel === 'off' && envExceptions.length > 0) throw new UsageError('--protection off takes no --env-exception: with the protection off there is nothing to make an exception to.');
  } else if (envExceptions.length > 0) {
    throw new UsageError('--env-exception needs --protection <full|deny-only>.');
  }
  // Removing a harness changes installed harnesses, so it is always an edit plan.
  const editMode = edit === true || removals.length > 0;
  const projectDir = path.resolve(env.cwd, typeof project === 'string' ? project : '.');
  requireProjectDir(projectDir);
  const kitVersion = readKitVersion();

  if (command === 'status') {
    if (blueprintArg) throw new UsageError('status takes no positional arguments.');
    env.out(JSON.stringify(collectStatus(projectDir, env.homeDir, { kitVersion }), null, 2));
    return 0;
  }

  if (command === 'scan') {
    if (blueprintArg) throw new UsageError('scan takes no positional arguments.');
    env.out(JSON.stringify(collectScan(projectDir), null, 2));
    return 0;
  }

  if (command === 'show') {
    // Read-only: the recorded blueprint and the state of each file of one installed harness, as JSON; with --file, only
    // that file as the recorded blueprint renders it, as plain text (stdout is the file). Both render the recorded
    // blueprint, to tell whether a file renders differently since it was written (harness-kit was updated).
    const names = parsed.positionals.slice(1);
    if (names.length !== 1 || names[0] === '') throw new UsageError('show needs exactly one harness name.');
    const recipes = loadRecipes(path.join(PLUGIN_ROOT, 'recipes'));
    if (typeof file === 'string') {
      if (json === true) throw new UsageError('show --file takes no --json: it prints the file itself.');
      const filePath = projectPathOf(projectDir, file);
      const rendered = renderRecordedFile(projectDir, names[0], filePath, recipes);
      if (!rendered.ok) {
        env.err(formatIssues(rendered.issues, lang));
        return 1;
      }
      // The warning goes to stderr, so stdout stays exactly the file.
      if (rendered.renderChanged === true) env.err(t(lang, 'show.renderChanged', { path: filePath }));
      printFile(env, rendered.content);
      return 0;
    }
    const shown = collectShow(projectDir, names[0], recipes);
    if (!shown.ok) {
      env.err(formatIssues(shown.issues, lang));
      return 1;
    }
    env.out(JSON.stringify(shown.report, null, 2));
    return 0;
  }

  if (command === 'validate') {
    if (blueprintArg) throw new UsageError('validate takes no positional arguments.');
    // With the recipes, hooks in harness files that match no vetted recipe are reported too.
    const recipes = loadRecipes(path.join(PLUGIN_ROOT, 'recipes'));
    const issues = validateProject(projectDir, defaultIo, { recipes });
    if (json) env.out(JSON.stringify(issues, null, 2));
    else env.out(issues.length === 0 ? t(lang, 'result.noProblems') : formatIssues(issues, lang));
    return issues.some((i) => i.level === 'error') ? 1 : 0;
  }

  if ((command === 'plan' || command === 'apply') && restoreStamp !== null) {
    if (command === 'apply' && (typeof approved !== 'string' || approved === '')) {
      throw new UsageError('apply needs --approved <approval-code>.');
    }
    // The recipes check what the restore writes (hooks only from vetted recipes), as for any plan; it has no blueprint.
    const recipes = loadRecipes(path.join(PLUGIN_ROOT, 'recipes'));
    const plan = computeRestorePlan(projectDir, restoreStamp, { recipes });
    return finishPlanOrApply(command, plan, {
      json: json === true, approved: typeof approved === 'string' ? approved : undefined, projectDir, now: env.now ?? new Date().toISOString(), env,
      recipes, bps: [], draftPaths: [], lang,
    });
  }

  if ((command === 'plan' || command === 'apply') && protectionLevel !== null) {
    if (command === 'apply' && (typeof approved !== 'string' || approved === '')) {
      throw new UsageError('apply needs --approved <approval-code>.');
    }
    const recipes = loadRecipes(path.join(PLUGIN_ROOT, 'recipes'));
    // Without --env-exception the recorded exceptions are kept (an empty list would remove them).
    const plan = computeProtectionPlan(projectDir, {
      level: protectionLevel, ...(envExceptions.length > 0 ? { exceptions: envExceptions } : {}),
    }, { recipes, kitVersion });
    return finishPlanOrApply(command, plan, {
      json: json === true, approved, projectDir, now: env.now ?? new Date().toISOString(), env, recipes, bps: [], draftPaths: [], lang,
    });
  }

  if (command === 'plan' || command === 'apply' || command === 'render') {
    // An install: one blueprint, or two that form a linked planning and execution pair (planned and installed together).
    // An edit: any number of blueprints (installed harnesses to change, new ones to install) and removals, at least one.
    // render takes the arguments of a plan and prints one file of it.
    const blueprintArgs = parsed.positionals.slice(1);
    if (editMode) {
      if (blueprintArgs.includes('') || (blueprintArgs.length === 0 && removals.length === 0)) {
        throw new UsageError(`${command} --edit needs at least one blueprint file or --remove <name>.`);
      }
    } else if (blueprintArgs.length === 0 || blueprintArgs.length > 2 || blueprintArgs.includes('')) {
      throw new UsageError(`${command} needs one blueprint file, or two for a linked planning and execution pair.`);
    }
    if (command === 'apply' && (typeof approved !== 'string' || approved === '')) {
      throw new UsageError('apply needs --approved <approval-code>.');
    }
    const blueprintPaths = blueprintArgs.map((arg) => path.resolve(env.cwd, arg));
    // Always an array, even for one file: a file whose JSON is itself an array is then one (invalid) blueprint, never
    // mistaken for a pair. An array of one plans and previews exactly like the blueprint alone.
    const bps = /** @type {import('./lib/types.mjs').Blueprint[]} */ (blueprintPaths.map(readBlueprint));
    const recipes = loadRecipes(path.join(PLUGIN_ROOT, 'recipes'));
    // One time for the whole run: the records' timestamps and (apply) the name of the backup folder.
    const now = env.now ?? new Date().toISOString();
    const plan = computePlan(projectDir, bps, {
      recipes, homeDir: env.homeDir, now, kitVersion, edit: editMode, remove: removals, withRendered: command === 'render',
    });
    if (command === 'render') return finishRender(plan, projectPathOf(projectDir, /** @type {string} */ (file)), env, lang);
    return finishPlanOrApply(command, plan, { json: json === true, approved, projectDir, now, env, recipes, bps, draftPaths: blueprintPaths, lang });
  }

  throw new UsageError(command ? `Unknown command: ${command}` : 'No command given.');
}

/**
 * The end of render: prints the file the plan renders at `filePath` (the render, never an override), exit 0. Like
 * plan, a plan whose blueprints failed their checks rendered nothing, so its issues are printed instead (exit 1).
 * Conflicts and the issues found after rendering (an override that was refused, a name collision) do not stop it:
 * render is what an override is written from, so it must work exactly when the plan reports those.
 * @param {PlanResult} plan computed with `withRendered`
 * @param {string} filePath project path
 * @param {CliEnv} env
 * @param {Lang} lang the language of the issue lines (the file itself is printed as it is)
 * @returns {number}
 */
function finishRender(plan, filePath, env, lang) {
  if (plan.digest === '') {
    env.err(formatIssues(plan.issues, lang));
    return 1;
  }
  const picked = plannedFileOf(plan, filePath);
  if (!picked.ok) {
    env.err(formatIssues(picked.issues, lang));
    return 1;
  }
  printFile(env, picked.content);
  return 0;
}

/**
 * The shared end of plan and apply, for every kind of plan: `plan` prints the preview (or the JSON), `apply` compares
 * the approval code with the plan it just recomputed and writes it.
 * @param {'plan' | 'apply'} command
 * @param {PlanResult} plan
 * @param {{ json: boolean, approved: string | undefined, projectDir: string, now: string, env: CliEnv,
 *   recipes: Map<string, import('./lib/types.mjs').Recipe>, bps: import('./lib/types.mjs').Blueprint[], draftPaths: string[], lang: Lang }} ctx
 * @returns {number}
 */
function finishPlanOrApply(command, plan, { json, approved, projectDir, now, env, recipes, bps, draftPaths, lang }) {
  // An empty digest means a blueprint (or the pair, or the protection request) failed its checks and nothing was
  // rendered. formatPreview assumes valid blueprints, so show the issues instead of crashing.
  if (plan.digest === '' && !(command === 'plan' && json)) {
    env.err(formatIssues(plan.issues, lang));
    return 1;
  }

  if (command === 'plan') {
    if (json) {
      // File bodies are dropped: the caller only needs paths, statuses and the digest. The edit context and a restore's
      // current file texts (file contents for the preview) go too, and so do the reasons' catalog keys: the JSON is the
      // same in every language and keeps the English `reason`.
      const { editContext: _editContext, restoreCurrent: _restoreCurrent, ...rest } = plan;
      const slim = {
        ...rest,
        entries: plan.entries.map(({ content: _content, reasonKey: _reasonKey, reasonParams: _reasonParams, ...entry }) => entry),
      };
      env.out(JSON.stringify(slim, null, 2));
    } else {
      env.out(formatPreview(bps, plan, recipes, { lang }));
      // formatPreview already lists errors/warnings, so no extra issue output is needed here.
    }
    return plan.ok ? 0 : 1;
  }

  // apply: the digest is recomputed above, so a changed blueprint or project cannot slip through an old approval.
  if (plan.digest !== approved) {
    // The code stays first and English: the skills react to it in either language.
    env.err(`APPROVAL_MISMATCH: ${t(lang, 'result.approvalMismatch')}`);
    return 1;
  }
  const applied = applyPlan(projectDir, plan, { draftPaths, now });
  // A restore that went through also names the backup it put back.
  const result = applied.ok && plan.restore !== undefined ? { ...applied, restoredFrom: plan.restore.dir } : applied;
  const { stream, text } = formatApplyResult(result, lang);
  env[stream](text);
  return result.ok ? 0 : 1;
}

/**
 * Whether this module is the program Node was started with (not imported by tests). argv[1] can be missing, e.g. in `node -e`.
 * Real paths are compared because Node resolves symlinks for the main module's import.meta.url but leaves argv[1] as
 * typed: with a plain comparison, running through a symlinked plugin folder would exit 0 without doing anything.
 * @returns {boolean}
 */
function isDirectRun() {
  const entry = process.argv[1];
  if (!entry) return false;
  try {
    return realpathSync(entry) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return import.meta.url === pathToFileURL(entry).href;
  }
}

if (isDirectRun()) {
  process.exit(await main(process.argv.slice(2), {
    cwd: process.cwd(),
    homeDir: os.homedir(),
    out: (s) => process.stdout.write(`${s}\n`),
    err: (s) => process.stderr.write(`${s}\n`),
    write: (s) => process.stdout.write(s),
  }));
}
