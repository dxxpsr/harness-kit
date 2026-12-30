// @ts-check
// Shared JSDoc type definitions for harness-kit. There is no runtime code here, only types.
// Why: several modules (validation, renderer, planner, CLI) exchange data of the same shape, so defining it in one place prevents drift.
// Note: types needed by later tasks (Recipe, PlanResult, Io, etc.) are added as typedefs at the end of this file by those tasks.

/**
 * The language of the text harness-kit prints for a person (`--lang`). JSON output, codes and paths are the same in both.
 * @typedef {'en' | 'ko'} Lang
 */

/**
 * A single validation result. An `error` level blocks installation; a `warning` only informs. `message` is always the
 * English text. `key` and `params`, when set, name the message in the catalogs (scripts/lib/messages.mjs), so human
 * output can print it in the chosen language. Every issue harness-kit makes comes from `issue` / `issueAt` there, which
 * set `key` and `params` as non-enumerable properties: JSON output and comparisons of issues see only the other fields.
 * @typedef {{
 *   level: 'error' | 'warning', code: string, message: string, path?: string,
 *   key?: string, params?: import('./messages.mjs').MessageParams
 * }} Issue
 */

/**
 * One role in a harness (rendered as an agent plus a playbook skill). `model` goes to the agent frontmatter (absent:
 * the agent inherits the main conversation's model). `area` (execution only) names the part of the project a build role
 * owns, as the AC table's area column names it; consecutive build steps whose roles all have an area run in parallel.
 * @typedef {{
 *   id: string,
 *   title: string,
 *   description: string,
 *   responsibility: string,
 *   tools: string[],
 *   body: string,
 *   playbook: { description: string, body: string },
 *   model?: string,
 *   area?: string
 * }} Role
 */

/**
 * One step of the workflow. `stage` says what the step is in the generated procedure (see EXECUTION_STAGES and
 * PLANNING_STAGES). `output` is a plain markdown file name; the file in the task or topic folder is derived from it
 * (`stepFileOf`: `NN_<role>_<output>`, or `handoff.md` for the record step).
 * @typedef {{ step: number, role: string, stage: Stage, input: string, output: string }} FlowStep
 */

/**
 * @typedef {'research' | 'spec' | 'contract' | 'tests' | 'build' | 'verify' | 'options' | 'review' | 'record'} Stage
 */

/**
 * How a code harness works test-first: the command that runs the tests and, optionally, the commands verification runs
 * (lint, type check, tests; default: the test command alone). Each is one line of plain words (TDD_COMMAND_PATTERN).
 * @typedef {{ testCommand: string, verifyCommands?: string[] }} Tdd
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
 * One line of the project's `CLAUDE.md`, with the project files it is based on (the form of ConventionsRule.evidence).
 * The preview shows the evidence; the file does not.
 * @typedef {{ text: string, evidence: string[] }} ClaudeMdLine
 */

/**
 * The `CLAUDE.md` an install creates in a project without an instruction file: what every conversation needs and the code
 * does not show. A one-time input: the file is the user's once written, so the install record does not keep this field.
 * @typedef {{ commands?: ClaudeMdLine[], conventions?: ClaudeMdLine[], gotchas?: ClaudeMdLine[] }} ClaudeMd
 */

/**
 * One pattern of the `.claude/worktrees/.worktreeinclude` an install creates in a project without one: an ignored file a new git worktree
 * needs a copy of, and why. A one-time input like ClaudeMd: the install record does not keep it.
 * @typedef {{ pattern: string, reason: string }} WorktreeIncludeItem
 */

/**
 * Links between a planning harness and an execution harness. An execution blueprint may name the planning harness it
 * builds from (`planFrom`); a planning blueprint may name the execution harnesses that build from its handoff (`feeds`).
 * Both sides must name each other. An install plan links only the two blueprints of a pair planned together (see
 * `checkPlanBlueprints`); an edit plan may also link installed harnesses (see `checkEditLinks`).
 * @typedef {{ planFrom?: string, feeds?: string[] }} BlueprintLinks
 */

/**
 * The harness blueprint that Claude writes. `conventions` and `links` are optional; null counts as absent.
 * The output folder depends on the kind: an execution blueprint has `workDir` (`.work/sdd`) and optionally `tdd`, a
 * planning blueprint has `outputsDir` (`.work/plan`) and `interview` (the questions the leader asks the user while
 * framing the question) instead. `fixRounds` (both kinds, default DEFAULT_FIX_ROUNDS) limits the fix or revision rounds.
 * An execution blueprint may have `docsDir` (`docs/feature`): the committed result docs written after a passed verification.
 * Why two field names: using the other kind's field is an error, so the two kinds never mix.
 * @typedef {{
 *   schemaVersion: 2,
 *   name: string,
 *   kind: 'execution' | 'planning',
 *   language: 'ko' | 'en',
 *   goal: { request: string, summary: string },
 *   workDir?: string,
 *   docsDir?: string,
 *   outputsDir?: string,
 *   interview?: string[],
 *   fixRounds?: number,
 *   tdd?: Tdd | null,
 *   roles: Role[],
 *   flow: FlowStep[],
 *   entry: { description: string, argumentHint?: string, body: string },
 *   hooks: HookSpec[],
 *   projectBaseline: ProjectBaseline,
 *   conventions?: Conventions | null,
 *   claudeMd?: ClaudeMd | null,
 *   worktreeInclude?: WorktreeIncludeItem[] | null,
 *   links?: BlueprintLinks | null,
 *   overrides?: Override[] | null,
 *   sharedSkills?: unknown
 * }} Blueprint
 */

/**
 * The full new content of a harness file the user edited by hand (or that an earlier override wrote), given in an edit
 * blueprint's `overrides`. `baseHash` is the hash (`hashContent`) of the file on disk the content was written from.
 * Why: a file the user changed is never regenerated from the blueprint; Claude writes its new content from the current
 * file instead, and apply writes it only while the file still has that hash. Only valid in an edit plan.
 * @typedef {{ path: string, baseHash: string, content: string }} Override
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
 * harness's code conventions skill. `claudemd` is the project's `CLAUDE.md`, written only when the project has no
 * instruction file, never recorded and never written again; `worktreeinclude` is its
 * `.claude/worktrees/.worktreeinclude`, under the same rules, and `worktreeignore` the `.gitignore` beside it. `settings` is never rendered or recorded: it is the kind of `.claude/settings.json`
 * as an entry of a restore plan, which puts the file back like any other (other plans change it through
 * `PlanResult.settings`).
 * @typedef {'agent' | 'playbook' | 'conventions' | 'method' | 'tool' | 'entry' | 'hook-script' | 'workignore' | 'worktreeignore' | 'worktreeinclude' | 'claudemd' | 'record' | 'settings'} FileKind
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
 * One file entry in a record. `sha256` is the hash of the content written, with line endings normalized to LF.
 * `renderedSha256` is set only when an override wrote the file and its content differs from the render: it is then the
 * hash of the render, so a later edit can tell whether the blueprint change touches the file.
 * @typedef {{ path: string, kind: FileKind, sha256: string, renderedSha256?: string }} FileRecord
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
 * A level of the project's .env protection, as `plan --protection` sets it: `full` (the deny rules and the Bash check,
 * env-guard), `deny-only` (the deny rules only) or `off` (neither).
 * @typedef {'full' | 'deny-only' | 'off'} ProtectionLevel
 */

/**
 * Project-wide record (.claude/harness-kit/_project.json) of the protection and the shared hook scripts. These remain even
 * after a harness is removed. `scriptUsers` maps a shared harness hook script path to the names of the harnesses whose
 * hooks run it (sorted, unique). Why: one script serves every harness that uses its recipe, so removing one harness must
 * be able to tell whether another one still needs the script. The key is absent when no harness hook script is recorded.
 * `envProtection` is what harness-kit installed: the deny rules it added (`denyRules`, the exception rules included),
 * whether it added the env-guard hook (`hookEvent`), and `choice`, the level the user set with `plan --protection`
 * (absent until then). Why `choice`: later installs and edits follow it instead of the blueprint's
 * `projectBaseline.envProtection` (whatever the level, `full` included, they keep the protection exactly as the user set
 * it and add none of their own), so a harness install never brings back what the user turned off, nor adds a second
 * env-guard hook that a later protection change could not find.
 * @typedef {{
 *   schemaVersion: 1,
 *   kitVersion: string,
 *   envProtection: { enabled: boolean, denyRules: string[], hookEvent: 'PreToolUse' | null, choice?: ProtectionLevel },
 *   files: FileRecord[],
 *   scriptUsers?: Record<string, string[]>
 * }} ProjectRecord
 */

/**
 * Decision for one planned file. `new`: absent on disk; `same`: nothing to write; `update`: replaced (a shared project
 * file that is still the unmodified recorded baseline, or in an edit plan a harness file the change touches or an
 * override); `skip`: a file the user edited, left alone; `conflict`: a file that would be overwritten without
 * permission; `delete` (edit plans only): a file of the harness that is no longer rendered, or a shared hook script no
 * harness uses any more, moved to the backup. A restore plan uses `update` and `new` for the files it puts back, `delete`
 * for the files the restored change created, `same` for a file already as it was, and `conflict` for a file that
 * changed after that change.
 * @typedef {'new' | 'same' | 'update' | 'skip' | 'conflict' | 'delete'} PlanStatus
 */

/**
 * A rendered file together with its plan decision. `reason` is set for conflicts and, in an edit plan, for other
 * decisions worth explaining (deleted, skipped and restored files); it is the English text. `reasonKey` and
 * `reasonParams` name the same reason in the message catalogs, so the preview prints it in the chosen language (neither
 * is part of the approval code or of `plan --json`). `diskSha256` is set on `update` and `delete` entries of an edit
 * plan: the hash of the file on disk the plan was made from, part of the approval code so a file that changes between
 * plan and apply refuses the apply. A `delete` entry has empty `content` (nothing is written). `code` is set on a
 * conflict whose reason has an issue code (`RESTORE_CHANGED_SINCE` in a restore plan): the preview prints it before the
 * reason, in every language, so the skills can act on it.
 * @typedef {RenderedFile & {
 *   status: PlanStatus, reason?: string, reasonKey?: string, reasonParams?: import('./messages.mjs').MessageParams,
 *   diskSha256?: string, code?: string
 * }} PlanEntry
 */

/**
 * The planned change to settings.json. `before` is null when the file does not exist yet; `after` is the full new text.
 * `added` lists the entries the plan adds; `removed`, set by a protection plan only, the recorded entries it removes.
 * @typedef {{ path: string, before: string | null, after: string, added: SettingsAdditions, removed?: SettingsAdditions }} SettingsChange
 */

/**
 * Result of computePlan, for one blueprint or a linked pair (all-or-nothing: one approval code covers both harnesses).
 * `ok` is false when any error issue or conflict exists. `digest` is the approval code (empty when a blueprint or the
 * pair failed its checks, so nothing was rendered).
 * `protectionInstalled` is true when `.claude/settings.json` already holds the .env deny rules (not part of the digest:
 * it only changes how the preview words a blueprint that does not ask for protection).
 * `edit` is true for an edit plan (`computePlan` with `deps.edit` or `deps.remove`), a protection plan and a restore
 * plan, and absent otherwise; apply makes backups only for it.
 * `editContext` is set with it for an edit plan (see EditContext); `protection` instead for a protection plan
 * (`computeProtectionPlan`, see ProtectionContext); `restore` instead for a restore plan (`computeRestorePlan`, see
 * RestoreContext), with `restoreCurrent`: the text on disk now of each file it updates, keyed by path, from which the
 * preview shows the changed lines of what the restore writes (like `editContext`, never part of `plan --json`).
 * `protectionChoice` is set on an install or edit plan when the project record holds the user's protection choice
 * (`full`, `deny-only` or `off`): the plan then adds nothing to the protection (no settings entries, no env-guard
 * script), and the preview says it is kept as the user set it. Absent otherwise, so other plans keep their shape.
 * `rendered` is set only when computePlan was asked for it (`deps.withRendered`, used by `kit.mjs render`) and the plan
 * got as far as rendering: every file the plan renders, with its content as rendered (never an override's content).
 * @typedef {{
 *   ok: boolean, entries: PlanEntry[], settings: SettingsChange | null, issues: Issue[], digest: string,
 *   protectionInstalled: boolean, edit?: boolean, editContext?: EditContext, protection?: ProtectionContext,
 *   restore?: RestoreContext, restoreCurrent?: Record<string, string>, protectionChoice?: ProtectionLevel,
 *   rendered?: RenderedFile[]
 * }} PlanResult
 */

/**
 * The backup a restore plan (`plan --restore <backup>`) puts back, for its preview and `plan --json`: the backup's folder
 * name (`stamp`), its project-relative folder (`dir`) and the apply time of the change it was made for (`at`, from its
 * backup.json). `kept` lists the files that change created and the restore leaves in place because they are written once
 * and the user's since (WRITTEN_ONCE_FILES); absent when there are none.
 * @typedef {{ stamp: string, dir: string, at: string, kept?: string[] }} RestoreContext
 */

/**
 * What a protection plan (`plan --protection`) changes, for its preview and `plan --json`: the level and the .env
 * exceptions before (`current`, read from the project record) and after (`target`).
 * @typedef {{
 *   current: ProtectionLevel,
 *   target: ProtectionLevel,
 *   currentExceptions: string[],
 *   targetExceptions: string[]
 * }} ProtectionContext
 */

/**
 * What the preview of an edit plan shows beyond its entries. Not part of the approval code (the entries are), and left
 * out of `plan --json` (it holds whole blueprints and file contents).
 * `previous`: the recorded blueprint of each installed harness the plan updates, by name, for the change summary (null
 * when the record does not hold a valid blueprint); a blueprint of the plan not named here installs a new harness.
 * `linked`: the recorded blueprints of the installed harnesses outside the plan that the plan's blueprints link to, by
 * name (their link sections were rendered with them, so the preview shows them the same way).
 * `overridden`: the content on disk now of each file an accepted override writes, by path (the entry's content is the
 * proposed content), for the line diff.
 * `removed`: each installed harness the plan removes (`--remove`), in the order given: its name, its kind as its record
 * has it (`unknown` when that is not a string) and the number of its files the plan moves to the backup (its install
 * record not counted).
 * @typedef {{
 *   previous: Record<string, Blueprint | null>,
 *   linked: Record<string, Blueprint>,
 *   overridden: Record<string, string>,
 *   removed: Array<{ name: string, kind: string, files: number }>
 * }} EditContext
 */

/**
 * Result of applyPlan. `written` lists project-relative paths written (empty after a rollback). `rolledBack` is true when
 * a failure made applyPlan restore the project to its previous state. `issues` carries failures and rollback problems.
 * Only for an edit plan: `deleted` lists the paths removed (empty after a rollback) and `backupDir` the project-relative
 * backup folder of this apply (null when nothing was replaced or deleted, or after a rollback). `restoredFrom`, set by
 * the CLI after a successful restore, is the backup folder that was put back.
 * @typedef {{
 *   ok: boolean, written: string[], rolledBack: boolean, issues: Issue[], deleted?: string[], backupDir?: string | null,
 *   restoredFrom?: string
 * }} ApplyResult
 */

/**
 * Report printed by `kit.mjs show <name>`: an installed harness as its record has it, and the state of each of its files.
 * `blueprint` is the recorded blueprint (the starting point of an edit blueprint). For each harness file, `state` is
 * `unchanged` (the disk content is what harness-kit wrote), `edited` (it changed since) or `missing`; `currentSha256` is
 * the hash of the file on disk now (null when missing), the `baseHash` an override needs; `custom` is true when an
 * override wrote the file; `renderChanged` is true when this harness-kit renders the recorded blueprint differently
 * for this file than the render recorded when it was written (`renderedSha256`, else `sha256`): harness-kit was updated
 * since, so not every difference between `show --file` and the disk is the user's (false when the recorded blueprint
 * cannot be rendered or does not render the file). `links` are read like status does (null when absent or malformed).
 * @typedef {{
 *   name: string,
 *   kind: 'execution' | 'planning',
 *   createdAt: string,
 *   updatedAt: string,
 *   links: BlueprintLinks | null,
 *   blueprint: Blueprint,
 *   files: Array<{
 *     path: string, kind: FileKind, state: 'unchanged' | 'edited' | 'missing', currentSha256: string | null, custom: boolean,
 *     renderChanged: boolean
 *   }>
 * }} ShowReport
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
 * `signals.instructionFiles` lists the files Claude reads as project instructions (`CLAUDE.md`, `AGENTS.md`), relative in
 * the project and absolute in the folders above it.
 * `signals.ignoredFiles` lists what git ignores and a new worktree may need, names only (`listIgnoredFiles`);
 * `signals.hasWorktreeInclude` tells whether the project has a `.worktreeinclude`, in `.claude/worktrees/` or in its root.
 * `signals.manifests` and `signals.folders` are the known project files and top-level folders that exist;
 * `signals.packageScripts` holds package.json script names only, never their commands; `signals.tooling` is `detectTooling`.
 * `commands` lists the names of legacy command files (`.claude/commands/**\/*.md`) in the project and in the user's home:
 * a new skill with one of these names would replace or collide with that command.
 * `harnesses[].links` are the links stored in the harness's install record (null when it has none or they are malformed).
 * `protection.installed` is true when `.claude/settings.json` holds the .env deny rules (whoever added them);
 * `protection.level` is the level harness-kit installed according to the project record, read like a protection plan
 * reads its current level (`off` without a record or when the record says it is not enabled; `full` with the env-guard
 * hook, else `deny-only`); `protection.choice` is the level the user set with `plan --protection` (null until then).
 * @typedef {{
 *   kitVersion: string,
 *   projectDir: string,
 *   agents: StatusEntry[],
 *   skills: StatusEntry[],
 *   commands: { project: string[], personal: string[] },
 *   personalSkills: string[],
 *   harnesses: Array<{ name: string, kind: 'execution' | 'planning', roles: string[], hooks: string[], links: BlueprintLinks | null }>,
 *   protection: { installed: boolean, settingsParseable: boolean, level: ProtectionLevel, choice: ProtectionLevel | null },
 *   signals: {
 *     envFiles: string[], hasPackageJson: boolean, hasGit: boolean, instructionFiles: string[],
 *     manifests: string[], folders: string[], packageScripts: string[], tooling: Tooling,
 *     ignoredFiles: string[], hasWorktreeInclude: boolean,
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
