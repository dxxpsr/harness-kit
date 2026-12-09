// @ts-check
// Fixed constants for harness-kit. Design-level values are gathered here so validation and the renderer share the same standard.

export const SCHEMA_VERSION = 1;

// Harness/role name rule: lowercase letters, digits, and hyphens, 2-40 characters (matches the skill and agent name constraints)
export const NAME_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const NAME_MIN_LENGTH = 2;
export const NAME_MAX_LENGTH = 40;

// Role count: more than 5 is a warning (higher coordination cost); more than 8 is an error
export const ROLE_COUNT_WARN = 5;
export const ROLE_COUNT_MAX = 8;
// Maximum number of hooks per harness (prevents excessive automation)
export const HARNESS_HOOKS_MAX = 3;

// Maximum skill description length and recommended body line limit (exceeding it is a warning)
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

// Known tool names. A name not in the list only produces a warning, and tools with the `mcp__` prefix are allowed.
export const KNOWN_TOOLS = [
  'Read', 'Write', 'Edit', 'Glob', 'Grep', 'Bash', 'WebSearch', 'WebFetch',
  'NotebookEdit', 'Agent', 'Skill', 'TodoWrite', 'AskUserQuestion',
];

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
