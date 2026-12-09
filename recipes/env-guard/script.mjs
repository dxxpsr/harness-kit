// @ts-check
// env-guard: when a Bash command touches a .env-family secret file, ask the user to confirm (ask) before it runs.
// This file is copied as-is into the user's project (.claude/hooks/harness-kit/), so it imports only Node built-in modules.
// It runs on every Bash call, so it must finish quickly, must never die from an exception, and must never read or print the contents of secret files.
import { readFileSync, realpathSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';

// Characters allowed before a .env token: line start, whitespace, / = quotes < > ( : and backtick { , ; | &
// Why: so part of a different name such as `foo.env` or `process.env.X` is not mistaken for a secret file.
// The token is `.env` or `.envrc` followed by repeated `.name` parts (.env.local, etc.).
// For the trailing side we do not list allowed characters; we accept the token as long as no further name character ([A-Za-z0-9_-]) follows.
// Why: so it is not missed after any delimiter, such as `.env*`, `.env?`, `.env{,.local}`, `.env,`, a backtick, `\`, or `#` (.environment is excluded because name characters continue).
// If a glob (`*`, `?`, `[`, `{`, `.*`) is attached directly, it is captured in the second group and treated as pointing at the whole .env family.
// The i flag: on case-insensitive file systems such as macOS, `.ENV` is the same file.
const SECRET_FILE_PATTERN = /(?:^|[\s/='"<>(:`{,;|&])(\.env(?:rc)?(?:\.[A-Za-z0-9_-]+)*)(?![A-Za-z0-9_-])(\.?[*?[{])?/gi;

/**
 * Finds a secret file name in a command string that is not on the allow list.
 * @param {string} command The whole Bash command
 * @param {string[]} allow File names allowed as exceptions (e.g. '.env.example')
 * @returns {string | null} The first secret file name found, or null if none
 */
export function findSecretFileMention(command, allow) {
  if (typeof command !== 'string' || command === '') return null;
  // The allow-list comparison is also case-insensitive (to use the same standard as the detection rule)
  const allowed = new Set(allow.map((a) => a.toLowerCase()));
  for (const match of command.matchAll(SECRET_FILE_PATTERN)) {
    const name = match[1];
    const glob = match[2] ?? '';
    // An attached glob can point at files beyond the allowed file (.env.example.bak, etc.), so flag it regardless of the allow list.
    if (glob !== '') return name + glob;
    if (!allowed.has(name.toLowerCase())) return name;
  }
  return null;
}

/**
 * Builds the ask response object for a Claude Code PreToolUse hook.
 * @param {string} fileName The secret file name that was found
 * @returns {{ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'ask', permissionDecisionReason: string } }}
 */
export function buildAskOutput(fileName) {
  return {
    hookSpecificOutput: {
      hookEventName: 'PreToolUse',
      permissionDecision: 'ask',
      permissionDecisionReason: `This command touches a secret file (${fileName}). Please confirm before running it.`,
    },
  };
}

/**
 * Collects `--allow <name>` pairs from the command-line arguments.
 * @param {string[]} argv process.argv.slice(2)
 * @returns {string[]}
 */
function parseAllow(argv) {
  /** @type {string[]} */
  const allow = [];
  for (let i = 0; i < argv.length - 1; i++) {
    if (argv[i] === '--allow') allow.push(argv[i + 1]);
  }
  return allow;
}

/**
 * Reads the hook input from stdin and decides. Not-applicable or unparseable input ends with no output (so the user's work is never blocked).
 * @returns {void}
 */
function main() {
  /** @type {unknown} */
  let input;
  try {
    input = JSON.parse(readFileSync(0, 'utf8'));
  } catch {
    process.stderr.write('env-guard: could not parse hook input; skipping.\n');
    return;
  }
  if (typeof input !== 'object' || input === null) return;
  const { tool_name: toolName, tool_input: toolInput } = /** @type {Record<string, unknown>} */ (input);
  if (toolName !== 'Bash' || typeof toolInput !== 'object' || toolInput === null) return;
  const command = /** @type {Record<string, unknown>} */ (toolInput).command;
  if (typeof command !== 'string') return;
  const found = findSecretFileMention(command, parseAllow(process.argv.slice(2)));
  if (found === null) return;
  process.stdout.write(JSON.stringify(buildAskOutput(found)));
}

/**
 * Whether this file is the program Node was started with (not imported by tests).
 * Real paths are compared because Node resolves symlinks for the main module's import.meta.url but leaves argv[1] as
 * typed: with a plain comparison, a project reached through a symlink would make this guard silently do nothing.
 * Never throws: any failure falls back to the plain comparison, and that failing too means "not a direct run".
 * @returns {boolean}
 */
function isDirectRun() {
  try {
    const entry = process.argv[1];
    if (!entry) return false;
    try {
      return realpathSync(entry) === realpathSync(fileURLToPath(import.meta.url));
    } catch {
      return import.meta.url === pathToFileURL(entry).href;
    }
  } catch {
    return false;
  }
}

// Do not run when imported (by tests); run main() only when executed directly.
if (isDirectRun()) {
  try {
    main();
  } catch {
    // Swallow unexpected errors too so the user's command is never blocked.
  }
  process.exitCode = 0;
}
