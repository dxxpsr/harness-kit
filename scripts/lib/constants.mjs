// @ts-check
// Fixed constants for harness-kit. Design-level values are gathered here so validation and the renderer share the same standard.

// Format version of the install records (`.claude/harness-kit/<name>.json`, `_project.json`).
export const SCHEMA_VERSION = 1;

// Format version of a blueprint. Version 2 (harness-kit 0.2.0) added the flow stages, `tdd`, `fixRounds`, role models and
// areas, and the `.work/` folders. A version 1 blueprint (an install from before 0.2.0) is rejected with a message that
// says how to reshape it, because its flow has no stages for the generated procedure to follow.
export const BLUEPRINT_SCHEMA_VERSION = 2;

// Harness/role name rule: lowercase letters, digits, and hyphens, 2-40 characters (matches the skill and agent name constraints)
export const NAME_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const NAME_MIN_LENGTH = 2;
export const NAME_MAX_LENGTH = 40;

// How sure the code analysis is about one conventions rule. There is no 'low': a rule the analysis is unsure of is left
// out instead of being handed to the agents as a rule.
export const CONVENTIONS_CONFIDENCES = ['high', 'medium'];

// Files of a task or topic folder that harness-kit fixes by name. The leader (the main conversation running the entry
// skill) writes `00_input.md`: the status, the user's words verbatim, the answers and decisions. The record step of a
// planning harness writes the handoff the execution team reads, unprefixed, because the execution side looks for it by
// name. The leader of a planning harness keeps one index line per decided topic in `decisions.md` (in the output folder).
export const INPUT_FILE = '00_input.md';
export const HANDOFF_FILE = 'handoff.md';
export const DECISIONS_FILE = 'decisions.md';

// The stages of a flow step (`flow[].stage`), in the order a flow must follow. Execution: research steps (optional,
// one-shot), one spec, at most one contract, one tests step exactly when the harness works test-first (`tdd`), one or
// more build steps, one verify step last. Planning: research steps (optional), one options step, at most one review, one
// record step last.
export const EXECUTION_STAGES = ['research', 'spec', 'contract', 'tests', 'build', 'verify'];
export const PLANNING_STAGES = ['research', 'options', 'review', 'record'];

// Fix rounds after a failed verification (execution) or revision rounds after the review (planning) when the blueprint
// sets none. At the limit the run stops and reports to the user.
export const DEFAULT_FIX_ROUNDS = 2;

// Default output folders. Process notes go under `.work/`, which harness-kit keeps out of commits with its own
// `.gitignore` (the root `.gitignore` is never touched); the results are the project files themselves.
export const WORK_ROOT = '.work';
export const DEFAULT_WORK_DIR = '.work/sdd';
export const DEFAULT_PLAN_DIR = '.work/plan';
export const WORK_GITIGNORE = '.work/.gitignore';
export const WORK_GITIGNORE_CONTENT = '*\n';
// Where an execution harness puts the git worktree of a task when the user asks for one: `.claude/worktrees/<task>/`. The helper
// script (tools/sdd.mjs, which imports nothing from here) creates it with a `.gitignore` of the folder itself, unless an
// install did (WORKTREES_GITIGNORE).
export const WORKTREES_ROOT = '.claude/worktrees';
export const WORKTREES_GITIGNORE = '.claude/worktrees/.gitignore';
// The list of ignored files to copy into a new worktree (.gitignore syntax). An install can create it (`worktreeInclude` of
// a blueprint). It lies in the worktrees folder, so the folder's `.gitignore` keeps it out of commits too.
export const WORKTREE_INCLUDE_FILE = '.claude/worktrees/.worktreeinclude';
// Claude Code's own place for such a list, which many projects commit. Used when the file above does not exist.
export const ROOT_WORKTREE_INCLUDE_FILE = '.worktreeinclude';
// One pattern of it: a relative path, folder or `*` pattern, without `..`, spaces or the characters `.gitignore` gives
// another meaning at the start (`#`, `!`, `/`).
export const WORKTREE_PATTERN = /^(?!.*\.\.)(?!.*\/\/)(?!\.?\/)[A-Za-z0-9._@+*\[-][A-Za-z0-9._@+*()\[\]/-]{0,199}$/;
// Never copied into a worktree: what it installs itself, and what stays in the project folder (also WORKTREES_ROOT).
export const WORKTREE_NEVER_COPIED = ['node_modules', '.git', '.venv', 'venv', '.work'];

// The project's instruction file for Claude, which an install can create (`claudeMd` of a blueprint).
export const CLAUDE_MD_FILE = 'CLAUDE.md';
// Its sections, in order: the key of the blueprint field and the heading in the file (the sections the Claude Code docs
// show, code.claude.com/docs/en/best-practices, checked on 2026-12-29).
export const CLAUDE_MD_SECTIONS = [
  { key: 'commands', heading: 'Commands' },
  { key: 'conventions', heading: 'Conventions' },
  { key: 'gotchas', heading: 'Gotchas' },
];
// The instruction files Claude reads in a folder. By default Claude reads `AGENTS.md` only when there is no `CLAUDE.md`
// in the working directory or above it, so a new `CLAUDE.md` would silently turn an existing `AGENTS.md` off.
export const INSTRUCTION_FILES = [CLAUDE_MD_FILE, `.claude/${CLAUDE_MD_FILE}`, 'AGENTS.md', '.claude/AGENTS.md'];

// Files harness-kit writes once and that are the user's from then on: no later plan updates them, and undoing the change
// that created them leaves them where they are.
export const WRITTEN_ONCE_FILES = [WORK_GITIGNORE, CLAUDE_MD_FILE, WORKTREES_GITIGNORE, WORKTREE_INCLUDE_FILE];

// The result docs of an execution harness (`docsDir`, optional): committed documents about what finished work produced,
// written after a verification without failures. Proposed for teams that build features in code. They may never lie
// under `.work/` (not committed) or `.claude/` (harness files).
export const DEFAULT_DOCS_DIR = 'docs/feature';
export const CLAUDE_ROOT = '.claude';

// Model values an agent may get (`roles[].model`): the aliases Claude Code documents, `inherit`, or a full model id.
export const MODEL_ALIASES = ['opus', 'sonnet', 'haiku', 'inherit'];
export const MODEL_ID_PATTERN = /^claude-[a-z0-9][a-z0-9.-]*$/;

// A role's area (`roles[].area`): a kebab-case word that also appears in the AC table's area column.
export const AREA_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

// A flow output name: a plain lowercase markdown file name. The task-folder file is derived from it (`NN_<role>_<name>`).
export const FLOW_OUTPUT_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*\.md$/;

// A test or verify command of `tdd`: one line of plain words. No quotes, separators, redirections, substitutions or
// globs, because the helper script splits it on spaces and runs it without a shell, and the entry skill prints it.
export const TDD_COMMAND_PATTERN = /^[A-Za-z0-9_@%+=:,./-]+(?: [A-Za-z0-9_@%+=:,./-]+)*$/;
export const TDD_COMMAND_MAX = 200;

// The helper script installed next to the method skill of an execution harness (plugin source: tools/sdd.mjs).
export const SDD_TOOL_FILE = 'sdd.mjs';

// Maximum skill description length (Claude Code truncates `description` and `when_to_use` together at this length) and
// recommended body line limit (exceeding either is a warning)
export const SKILL_DESCRIPTION_MAX = 1536;
export const SKILL_BODY_WARN_LINES = 500;

// The 34 Claude Code hook events (spec appendix A)
export const HOOK_EVENTS = [
  'PreToolUse', 'PostToolUse', 'PostToolUseFailure', 'PermissionRequest', 'PermissionDenied',
  'SessionStart', 'Setup', 'SessionEnd', 'Notification', 'SubagentStart', 'SubagentStop',
  'PreCompact', 'PostCompact', 'PreModelSwitch', 'PostModelSwitch', 'ConfigChange', 'FileChanged',
  'StopFailure', 'InstructionsLoaded', 'UserPromptExpansion', 'PreSkillShellCommand', 'Elicitation',
  'ElicitationResult', 'UserPromptSubmit', 'PostToolBatch', 'Stop', 'TeammateIdle', 'TaskCreated',
  'TaskCompleted', 'WorktreeCreate', 'WorktreeRemove', 'MessageDisplay', 'CwdChanged', 'DirectoryAdded',
];

// Generated hooks may only be of two types, command and prompt (to narrow the scope of arbitrary execution)
export const GENERATED_HOOK_TYPES = ['command', 'prompt'];

// Frontmatter keys that must not appear in generated agent files (prevents permission bypass and external server connections)
export const FORBIDDEN_AGENT_KEYS = ['permissionMode', 'mcpServers'];

// Documented frontmatter fields, from the Claude Code docs pages code.claude.com/docs/en/sub-agents (agents) and
// code.claude.com/docs/en/skills (skills), checked on 2026-12-09. A key outside these lists is only a warning
// (FM_UNKNOWN_KEY), because the format keeps growing: compare the lists with those pages again when a new field appears.
// The forbidden agent keys above are documented fields, so they are listed here too; AGENT_FORBIDDEN_KEY reports them.
export const AGENT_FRONTMATTER_KEYS = [
  'name', 'description', 'tools', 'disallowedTools', 'model', 'permissionMode', 'maxTurns', 'autoCompactWindow',
  'skills', 'mcpServers', 'hooks', 'memory', 'background', 'omitClaudeMd', 'effort', 'isolation', 'color',
  'initialPrompt', 'experimental',
];
export const SKILL_FRONTMATTER_KEYS = [
  'name', 'description', 'when_to_use', 'argument-hint', 'arguments', 'disable-model-invocation', 'user-invocable',
  'allowed-tools', 'disallowed-tools', 'model', 'effort', 'context', 'agent', 'background', 'hooks', 'paths', 'shell',
  'metadata', 'license', 'compatibility',
];

// Suffixes of the skill folders harness-kit generates for the agents only (role playbooks, code conventions and the
// spec-driven method of an execution harness).
// Such a skill must carry `user-invocable: false`, otherwise it shows up as a slash command the user was never meant to run.
export const HIDDEN_SKILL_SUFFIXES = ['-playbook', '-conventions', '-sdd'];

// Known tool names. A name not in the list only produces a warning, and tools with the `mcp__` prefix are allowed.
export const KNOWN_TOOLS = [
  'Read', 'Write', 'Edit', 'Glob', 'Grep', 'Bash', 'WebSearch', 'WebFetch',
  'NotebookEdit', 'Agent', 'Skill', 'TodoWrite', 'AskUserQuestion',
];

// The levels of the project's .env protection that `plan --protection` sets (see ProtectionLevel in types.mjs): the deny
// rules and the Bash check, the deny rules only, or neither.
export const PROTECTION_LEVELS = ['full', 'deny-only', 'off'];

// Default .env deny rules (three vetted rules). Exception rules are built separately with envExceptionRule().
export const ENV_DENY_RULES = ['Read(**/.env)', 'Read(**/.env.*)', 'Read(**/.envrc)'];
export const DEFAULT_ENV_EXCEPTIONS = ['.env.example'];

// Template suffixes an exception name must end with (compared case-insensitively).
// Why: an exception lifts the protection for that file, so only template files that hold no real values may be exempted.
// Names such as `.env`, `.envrc` or `.env.local` would switch the protection off for real secrets while the preview still says it is on.
export const ENV_EXCEPTION_SUFFIXES = ['example', 'sample', 'template', 'dist'];

/**
 * Case-insensitive regex source for a word, written with character classes ('ab' -> '[Aa][Bb]').
 * Why: the env-guard recipe's itemPattern is a flag-less regex string, so the case-insensitive suffix must be spelled out.
 * @param {string} word lowercase letters only
 * @returns {string}
 */
const caselessSource = (word) => [...word].map((c) => `[${c.toUpperCase()}${c}]`).join('');

// Exception file names: a simple name starting with .env (blocks shell characters and path separators) that ends with
// one of the template suffixes above. recipes/env-guard/recipe.json uses exactly this source as its itemPattern (a test pins it).
export const ENV_EXCEPTION_PATTERN = new RegExp(
  `^\\.env[A-Za-z0-9._-]*\\.(?:${ENV_EXCEPTION_SUFFIXES.map(caselessSource).join('|')})$`,
);
// Maximum number of exception names (matches maxItems of the env-guard recipe's `allow` parameter).
export const ENV_EXCEPTIONS_MAX = 10;

/**
 * Converts a .env exception file name into a permissions deny exception rule (the `!` negation that must follow the deny rules).
 * @param {string} name e.g. '.env.example'
 * @returns {string} e.g. 'Read(!**\/.env.example)'
 */
export function envExceptionRule(name) {
  return `Read(!**/${name})`;
}

// Paths inside the target project (relative to the project root)
export const PATHS = {
  agents: '.claude/agents',
  skills: '.claude/skills',
  hookScripts: '.claude/hooks/harness-kit',
  kit: '.claude/harness-kit',
  drafts: '.claude/harness-kit/drafts',
  settings: '.claude/settings.json',
  projectRecord: '.claude/harness-kit/_project.json',
};
