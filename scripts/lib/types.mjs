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
 * One step of the workflow. `output` is a relative file name under `<output folder>/<topic>/`, where the output folder
 * is `workDir` (execution) or `outputsDir` (planning); see `outputDirOf`.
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
 * One code convention found by analyzing the project. `evidence` lists the project files the rule is based on, each a
 * relative path optionally followed by a line (`src/a.js:12`) or a line range (`src/a.js:12-30`).
 * @typedef {{ text: string, evidence: string[], confidence: 'high' | 'medium' }} ConventionsRule
 */

/**
 * A titled group of conventions rules (e.g. Architecture, Testing).
 * @typedef {{ title: string, rules: ConventionsRule[] }} ConventionsSection
 */

/**
 * The project's code conventions, rendered as the `<name>-conventions` skill. `analyzedAt` is the analysis date
 * (YYYY-MM-DD) and `commit` the short or full HEAD commit it was made at (null outside a git repository).
 * `roles` lists the role ids whose agents load the skill. Why an explicit list: almost every role has Write for its
 * output file, so "roles that can write" would give the conventions to every role.
 * @typedef {{ analyzedAt: string, commit: string | null, roles: string[], sections: ConventionsSection[] }} Conventions
 */

/**
 * Links between a planning harness and an execution harness. An execution blueprint may name the planning harness it
 * builds from (`planFrom`); a planning blueprint may name the execution harnesses that build from its handoff (`feeds`).
 * In this version a link may only name the other blueprint of the same plan, and both sides must name each other (a
 * linked pair is planned and installed together); see `checkPlanBlueprints`.
 * @typedef {{ planFrom?: string, feeds?: string[] }} BlueprintLinks
 */

/**
 * The harness blueprint that Claude writes. `conventions` and `links` are optional; null counts as absent.
 * The output folder depends on the kind: an execution blueprint has `workDir` (`work/<name>`), a planning blueprint has
 * `outputsDir` (`docs/<name>`) and `interview` (the questions the entry skill asks the user before step 1) instead.
 * Why two field names: using the other kind's field is an error, so the two kinds never mix.
 * @typedef {{
 *   schemaVersion: 1,
 *   name: string,
 *   kind: 'execution' | 'planning',
 *   language: 'ko' | 'en',
 *   goal: { request: string, summary: string },
 *   workDir?: string,
 *   outputsDir?: string,
 *   interview?: string[],
 *   roles: Role[],
 *   flow: FlowStep[],
 *   entry: { description: string, argumentHint?: string, body: string },
 *   hooks: HookSpec[],
 *   projectBaseline: ProjectBaseline,
 *   conventions?: Conventions | null,
 *   links?: BlueprintLinks | null,
 *   sharedSkills?: unknown
 * }} Blueprint
 */

/**
 * Hook recipe parameter definition. `itemPattern` is the regex source string applied to each item.
 * `choices` lists the only values an item may take. `detected` names the Tooling list (`formatters` or `linters`) every
 * item must also appear in when the project's tooling is known (plan time), so a hook never runs a tool the project lacks.
 * @typedef {{
 *   type: 'string[]',
 *   required: boolean,
 *   maxItems?: number,
 *   itemPattern?: string,
 *   choices?: string[],
 *   detected?: 'formatters' | 'linters'
 * }} RecipeParam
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
 * Kinds of files the renderer produces. `record` is used by a later task (install records). `conventions` is the
 * harness's code conventions skill.
 * @typedef {'agent' | 'playbook' | 'conventions' | 'entry' | 'hook-script' | 'record'} FileKind
 */

/**
 * One rendered file. `path` is relative to the project root and `owner` is who owns the file.
 * Why: harness-owned files are deleted together with the harness, while project-owned files (the protection script and the
 * hook scripts shared by harnesses) stay in the project.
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
 * One harness of a plan and the shared harness hook scripts its hooks run (`buildProjectRecord` records it as a user of
 * each of them).
 * @typedef {{ harness: string, scriptPaths: string[] }} ScriptUser
 */

/**
 * Project-wide record (.claude/harness-kit/_project.json) of the protection and the shared hook scripts. These remain even
 * after a harness is removed. `scriptUsers` maps a shared harness hook script path to the names of the harnesses whose
 * hooks run it (sorted, unique). Why: one script serves every harness that uses its recipe, so removing one harness must
 * be able to tell whether another one still needs the script. The key is absent when no harness hook script is recorded.
 * @typedef {{
 *   schemaVersion: 1,
 *   kitVersion: string,
 *   envProtection: { enabled: boolean, denyRules: string[], hookEvent: 'PreToolUse' | null },
 *   files: FileRecord[],
 *   scriptUsers?: Record<string, string[]>
 * }} ProjectRecord
 */

/**
 * Decision for one planned file. `new`: absent on disk; `same`: identical content; `update`: shared project file that is
 * still the unmodified recorded baseline; `skip`: shared file the user edited (left alone); `conflict`: a harness file that
 * would be overwritten, or a harness hook script path holding a different file harness-kit never installed.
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
 * Result of computePlan, for one blueprint or a linked pair (all-or-nothing: one approval code covers both harnesses).
 * `ok` is false when any error issue or conflict exists. `digest` is the approval code (empty when a blueprint or the
 * pair failed its checks, so nothing was rendered).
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
 * Tooling detected from fixed names at the project root (`detectTooling`). Every list is sorted.
 * `formatters` and `linters` hold tool ids (`prettier`, `biome`, `black`, `ruff`, `gofmt`, `rustfmt`; `eslint`, `biome`, `ruff`);
 * `packageManager` comes from the lockfiles, taken in a fixed order when there are several (null without one);
 * `migrationDirs` are existing migration folders.
 * @typedef {{
 *   languages: string[],
 *   packageManager: string | null,
 *   lockfiles: string[],
 *   formatters: string[],
 *   linters: string[],
 *   migrationDirs: string[]
 * }} Tooling
 */

/**
 * Report printed by `kit.mjs status`. It never contains secret file contents: `signals.envFiles` holds relative paths only.
 * `signals.manifests` and `signals.folders` are the known project files and top-level folders that exist;
 * `signals.packageScripts` holds package.json script names only, never their commands; `signals.tooling` is `detectTooling`.
 * `commands` lists the names of legacy command files (`.claude/commands/**\/*.md`) in the project and in the user's home:
 * a new skill with one of these names would replace or collide with that command.
 * `harnesses[].links` are the links stored in the harness's install record (null when it has none or they are malformed).
 * @typedef {{
 *   kitVersion: string,
 *   projectDir: string,
 *   agents: StatusEntry[],
 *   skills: StatusEntry[],
 *   commands: { project: string[], personal: string[] },
 *   personalSkills: string[],
 *   harnesses: Array<{ name: string, kind: 'execution' | 'planning', roles: string[], hooks: string[], links: BlueprintLinks | null }>,
 *   protection: { installed: boolean, settingsParseable: boolean },
 *   signals: {
 *     envFiles: string[], hasPackageJson: boolean, hasGit: boolean, hasClaudeMd: boolean,
 *     manifests: string[], folders: string[], packageScripts: string[], tooling: Tooling,
 *   },
 *   issues: Issue[]
 * }} StatusReport
 */

/**
 * Report printed by `kit.mjs scan`: the facts the code analysis step reads. It holds names only, never file contents.
 * `tree` lists folders up to depth 2 (`dir/`, `dir/sub/`); `docs` lists known docs; `git.head` is the short HEAD commit
 * (null outside a repository); `candidates` are the files the analysis agent may read, in priority order, with
 * `candidatesTruncated` true when more files qualified than the list holds. Secret files and symlinks are never listed.
 * @typedef {{
 *   projectDir: string,
 *   tooling: Tooling,
 *   tree: string[],
 *   docs: string[],
 *   git: { head: string | null, recentSubjects: string[] },
 *   candidates: string[],
 *   candidatesTruncated: boolean
 * }} ScanReport
 */

export {};
