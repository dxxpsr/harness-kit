// @ts-check
// harness-kit CLI: status / scan / plan / apply / validate.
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
import { formatPreview, formatIssues } from './lib/preview.mjs';
import { applyPlan } from './lib/apply.mjs';
import { validateProject } from './lib/validate.mjs';
import { loadRecipes } from './lib/recipes.mjs';
import { defaultIo } from './lib/fsutil.mjs';

/** @typedef {import('./lib/types.mjs').Issue} Issue */
/** @typedef {import('./lib/types.mjs').ApplyResult} ApplyResult */
/** @typedef {{ cwd: string, homeDir: string, now?: string, out: (s: string) => void, err: (s: string) => void }} CliEnv */

const PLUGIN_ROOT = fileURLToPath(new URL('..', import.meta.url));

const USAGE = [
  'Usage:',
  '  kit.mjs status [--project <dir>]',
  '  kit.mjs scan [--project <dir>]',
  '  kit.mjs plan <blueprint.json> [<blueprint.json>] [--project <dir>] [--json]',
  '  kit.mjs apply <blueprint.json> [<blueprint.json>] --approved <approval-code> [--project <dir>]',
  '  kit.mjs validate [--project <dir>] [--json]',
].join('\n');

const COMMANDS = ['status', 'scan', 'plan', 'apply', 'validate'];

// Printed when a rollback could not restore everything. SKILL.md tells Claude to relay it verbatim and stop.
export const ROLLBACK_INCOMPLETE = 'WARNING: Rollback incomplete. Some files may not have been restored to their state before the install. Check these by hand:';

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
 * @param {ApplyResult} result
 * @returns {{ stream: 'out' | 'err', text: string }}
 */
export function formatApplyResult(result) {
  if (result.ok) {
    const warnings = result.issues.filter((i) => i.level === 'warning');
    const lines = ['Installed.', ...result.written.map((w) => `  ${w}`)];
    if (warnings.length > 0) lines.push(formatIssues(warnings));
    return { stream: 'out', text: lines.join('\n') };
  }
  const rollbackFailures = result.issues.filter((i) => i.code === 'APPLY_ROLLBACK_FAILED');
  /** @type {string[]} */
  let ending;
  if (rollbackFailures.length > 0) {
    ending = [ROLLBACK_INCOMPLETE, ...rollbackFailures.map((i) => `  - ${i.path ? `${i.path}: ` : ''}${i.message}`)];
  } else {
    // Only claim a rollback when one happened; a refused plan never touched the disk.
    ending = [result.rolledBack ? 'Everything was rolled back.' : 'Nothing was written.'];
  }
  return { stream: 'err', text: [formatIssues(result.issues), ...ending].join('\n') };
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
      options: { project: { type: 'string' }, json: { type: 'boolean' }, approved: { type: 'string' } },
    });
  } catch (e) {
    throw new UsageError(e instanceof Error ? e.message : String(e));
  }
  const [command, blueprintArg] = parsed.positionals;
  if (!command || !COMMANDS.includes(command)) throw new UsageError(command ? `Unknown command: ${command}` : 'No command given.');
  const { project, json, approved } = parsed.values;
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

  if (command === 'validate') {
    if (blueprintArg) throw new UsageError('validate takes no positional arguments.');
    // With the recipes, hooks in harness files that match no vetted recipe are reported too.
    const recipes = loadRecipes(path.join(PLUGIN_ROOT, 'recipes'));
    const issues = validateProject(projectDir, defaultIo, { recipes });
    if (json) env.out(JSON.stringify(issues, null, 2));
    else env.out(issues.length === 0 ? 'No problems found.' : formatIssues(issues));
    return issues.some((i) => i.level === 'error') ? 1 : 0;
  }

  if (command === 'plan' || command === 'apply') {
    // One blueprint, or two that form a linked planning and execution pair (planned and installed together).
    const blueprintArgs = parsed.positionals.slice(1);
    if (blueprintArgs.length === 0 || blueprintArgs.length > 2 || blueprintArgs.includes('')) {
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
    const plan = computePlan(projectDir, bps, {
      recipes, homeDir: env.homeDir, now: env.now ?? new Date().toISOString(), kitVersion,
    });

    // An empty digest means a blueprint (or the pair) failed its checks and nothing was rendered. formatPreview assumes
    // valid blueprints, so show the issues instead of crashing.
    if (plan.digest === '' && !(command === 'plan' && json)) {
      env.err(formatIssues(plan.issues));
      return 1;
    }

    if (command === 'plan') {
      if (json) {
        // File bodies are dropped: the caller only needs paths, statuses and the digest.
        const slim = { ...plan, entries: plan.entries.map(({ content: _content, ...rest }) => rest) };
        env.out(JSON.stringify(slim, null, 2));
      } else {
        env.out(formatPreview(bps, plan, recipes));
        // formatPreview already lists errors/warnings, so no extra issue output is needed here.
      }
      return plan.ok ? 0 : 1;
    }

    // apply: the digest is recomputed above, so a changed blueprint or project cannot slip through an old approval.
    if (plan.digest !== approved) {
      env.err('APPROVAL_MISMATCH: The blueprint or project changed after the preview. Run plan again and review the preview.');
      return 1;
    }
    const result = applyPlan(projectDir, plan, { draftPaths: blueprintPaths });
    const { stream, text } = formatApplyResult(result);
    env[stream](text);
    return result.ok ? 0 : 1;
  }

  throw new UsageError(command ? `Unknown command: ${command}` : 'No command given.');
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
  }));
}
