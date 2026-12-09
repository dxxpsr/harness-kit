// @ts-check
// Shared JSDoc type definitions for harness-kit. There is no runtime code here, only types.
// Why: several modules (validation, renderer, planner, CLI) exchange data of the same shape, so defining it in one place prevents drift.
// Note: types needed by later tasks (Recipe, PlanResult, Io, etc.) are added as typedefs at the end of this file by those tasks.

/**
 * A single validation result. An `error` level blocks installation; a `warning` only informs.
 * @typedef {{ level: 'error' | 'warning', code: string, message: string, path?: string }} Issue
 */

/**
 * One role in a harness (rendered as an agent plus a playbook skill).
 * @typedef {{
 *   id: string,
 *   title: string,
 *   description: string,
 *   responsibility: string,
 *   tools: string[],
 *   body: string,
 *   playbook: { description: string, body: string }
 * }} Role
 */

/**
 * One step of the workflow. `output` is a relative file name under `<workDir>/<topic>/`.
 * @typedef {{ step: number, role: string, input: string, output: string }} FlowStep
 */

/**
 * One hook to attach to a harness. It has a recipe id and a scope (the entry skill or a specific role).
 * @typedef {{ recipe: string, scope: 'entry' | `role:${string}`, params: Record<string, unknown> }} HookSpec
 */

/**
 * Baseline protection applied to the whole project (blocking .env reads, etc.).
 * @typedef {{ envProtection: boolean, envExceptions: string[] }} ProjectBaseline
 */

/**
 * The harness blueprint that Claude writes.
 * @typedef {{
 *   schemaVersion: 1,
 *   name: string,
 *   kind: 'execution' | 'planning',
 *   language: 'ko' | 'en',
 *   goal: { request: string, summary: string },
 *   workDir: string,
 *   roles: Role[],
 *   flow: FlowStep[],
 *   entry: { description: string, argumentHint?: string, body: string },
 *   hooks: HookSpec[],
 *   projectBaseline: ProjectBaseline,
 *   conventions?: unknown,
 *   links?: unknown,
 *   sharedSkills?: unknown
 * }} Blueprint
 */

/**
 * Hook recipe parameter definition. `itemPattern` is the regex source string applied to each item.
 * @typedef {{ type: 'string[]', required: boolean, maxItems?: number, itemPattern?: string }} RecipeParam
 */

/**
 * A vetted hook recipe (recipes/<id>/recipe.json). Claude cannot create commands that are not in a recipe.
 * `script` is a file name inside the recipe folder; `scriptSource` is that file's content as read by the loader.
 * `argFlags` maps parameter names to command-line flags for command-type recipes (each item is expanded into a `flag value` pair).
 * Why: so that a command-type output-check (the alternative) can be expressed with the same structure as the prompt type.
 * @typedef {{
 *   id: string,
 *   title: string,
 *   summary: string,
 *   event: string,
 *   matcher: string | null,
 *   type: 'command' | 'prompt',
 *   scopes: Array<'project' | 'entry' | 'role'>,
 *   params: Record<string, RecipeParam>,
 *   prompt?: string,
 *   script?: string,
 *   scriptSource?: string,
 *   argFlags?: Record<string, string>,
 *   runtime: 'node' | null
 * }} Recipe
 */

/**
 * One Claude Code hook handler. The command type uses exec form (command + args); the prompt type uses `prompt`.
 * @typedef {{ type: 'command' | 'prompt', command?: string, args?: string[], prompt?: string }} HookHandler
 */

/**
 * A hook group that goes into settings.json or agent frontmatter. The key is omitted when there is no matcher.
 * @typedef {{ matcher?: string, hooks: HookHandler[] }} HookGroup
 */

/**
 * Kinds of files the renderer produces. `record` is used by a later task (install records).
 * @typedef {'agent' | 'playbook' | 'entry' | 'hook-script' | 'record'} FileKind
 */

/**
 * One rendered file. `path` is relative to the project root and `owner` is who owns the file.
 * Why: harness-owned files are deleted together with the harness, while project-owned files (the protection script) stay in the project.
 * @typedef {{ path: string, kind: FileKind, owner: 'harness' | 'project', content: string }} RenderedFile
 */

/**
 * Protection settings to add to settings.json. `denyRules` are additions to permissions.deny; `hooks` are hook groups per event.
 * @typedef {{ denyRules: string[], hooks: Array<{ event: string, group: HookGroup }> }} SettingsAdditions
 */

/**
 * An injectable bundle of file-system functions (a subset of node:fs). It exists so tests can swap in functions that fail.
 * @typedef {{
 *   existsSync: typeof import('node:fs').existsSync,
 *   readFileSync: typeof import('node:fs').readFileSync,
 *   writeFileSync: typeof import('node:fs').writeFileSync,
 *   mkdirSync: typeof import('node:fs').mkdirSync,
 *   rmSync: typeof import('node:fs').rmSync,
 *   rmdirSync: typeof import('node:fs').rmdirSync,
 *   readdirSync: typeof import('node:fs').readdirSync,
 *   statSync: typeof import('node:fs').statSync
 * }} Io
 */

/**
 * One file entry in a record. `sha256` is the hash of the content with line endings normalized to LF.
 * @typedef {{ path: string, kind: FileKind, sha256: string }} FileRecord
 */

/**
 * Per-harness install record (.claude/harness-kit/<name>.json).
 * @typedef {{
 *   schemaVersion: 1,
 *   kitVersion: string,
 *   name: string,
 *   kind: 'execution' | 'planning',
 *   createdAt: string,
 *   updatedAt: string,
 *   request: string,
 *   blueprint: Blueprint,
 *   files: FileRecord[]
 * }} HarnessRecord
 */

/**
 * Project-wide protection record (.claude/harness-kit/_project.json). The protection remains even after a harness is removed.
 * @typedef {{
 *   schemaVersion: 1,
 *   kitVersion: string,
 *   envProtection: { enabled: boolean, denyRules: string[], hookEvent: 'PreToolUse' | null },
 *   files: FileRecord[]
 * }} ProjectRecord
 */

/**
 * Decision for one planned file. `new`: absent on disk; `same`: identical content; `update`: shared protection file that is
 * still the unmodified baseline; `skip`: shared file the user edited (left alone); `conflict`: a harness file that would be overwritten.
 * @typedef {'new' | 'same' | 'update' | 'skip' | 'conflict'} PlanStatus
 */

/**
 * A rendered file together with its plan decision. `reason` is set for conflicts.
 * @typedef {RenderedFile & { status: PlanStatus, reason?: string }} PlanEntry
 */

/**
 * The planned change to settings.json. `before` is null when the file does not exist yet; `after` is the full new text.
 * @typedef {{ path: string, before: string | null, after: string, added: SettingsAdditions }} SettingsChange
 */

/**
 * Result of computePlan. `ok` is false when any error issue or conflict exists. `digest` is the approval code.
 * `protectionInstalled` is true when `.claude/settings.json` already holds the .env deny rules (not part of the digest:
 * it only changes how the preview words a blueprint that does not ask for protection).
 * @typedef {{ ok: boolean, entries: PlanEntry[], settings: SettingsChange | null, issues: Issue[], digest: string, protectionInstalled: boolean }} PlanResult
 */

/**
 * Result of applyPlan. `written` lists project-relative paths written (empty after a rollback). `rolledBack` is true when
 * a failure made applyPlan restore the project to its previous state. `issues` carries failures and rollback problems.
 * @typedef {{ ok: boolean, written: string[], rolledBack: boolean, issues: Issue[] }} ApplyResult
 */

/**
 * One agent or skill file found in the project. `name` is null when its frontmatter cannot be parsed; `owner` is null for user-owned files.
 * @typedef {{ name: string | null, path: string, owner: 'harness' | 'project' | null, harness?: string }} StatusEntry
 */

/**
 * Report printed by `kit.mjs status`. It never contains secret file contents: `signals.envFiles` holds relative paths only.
 * `signals.manifests` and `signals.folders` are the known project files and top-level folders that exist;
 * `signals.packageScripts` holds package.json script names only, never their commands.
 * `commands` lists the names of legacy command files (`.claude/commands/**\/*.md`) in the project and in the user's home:
 * a new skill with one of these names would replace or collide with that command.
 * @typedef {{
 *   kitVersion: string,
 *   projectDir: string,
 *   agents: StatusEntry[],
 *   skills: StatusEntry[],
 *   commands: { project: string[], personal: string[] },
 *   personalSkills: string[],
 *   harnesses: Array<{ name: string, kind: 'execution' | 'planning', roles: string[], hooks: string[] }>,
 *   protection: { installed: boolean, settingsParseable: boolean },
 *   signals: {
 *     envFiles: string[], hasPackageJson: boolean, hasGit: boolean, hasClaudeMd: boolean,
 *     manifests: string[], folders: string[], packageScripts: string[],
 *   },
 *   issues: Issue[]
 * }} StatusReport
 */

export {};
