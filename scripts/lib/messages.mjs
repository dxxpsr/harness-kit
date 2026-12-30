// @ts-check
// Message catalogs: the English text of everything harness-kit prints for a person to read (previews, change lines,
// reasons, every error and warning, apply and validate results, recipe titles and summaries), and the lookup that
// renders it in the language the caller chose with `--lang`. The English catalog below is the source of truth;
// locales/ko.json holds the Korean catalog with exactly the same keys and placeholders (a test checks both).
// Why the caller chooses: Claude already knows the conversation language, and the same blueprint can be previewed in
// either. Why stable anchors stay out of the catalogs: issue codes, `[error]`/`[warning]`/`[conflict]`, file status
// tokens, paths, commands and the `Approval code:` line are what the skills act on, so they read the same in every
// language (the code that prints them never looks them up here).
// Every issue is made by `issue` / `issueAt` below: its `message` is the English text (what `--json` and the tests
// read), and its catalog key and parameters let human output print it in the chosen language.
import { readFileSync } from 'node:fs';

/** @typedef {import('./types.mjs').Lang} Lang */
/** @typedef {import('./types.mjs').Issue} Issue */
/**
 * A message inside a message: a catalog key and its parameters, rendered in the language of the message around it.
 * Why: a sentence that names another sentence (a record problem inside a removal error, the cause of a settings.json
 * problem) or a phrase that changes with the case (`this harness` / `the 'x' harness`) reads as one sentence in every
 * language, without a catalog entry for every combination.
 * @typedef {{ key: string, params?: MessageParams }} MessageRef
 */
/**
 * Placeholder values. A string or number is data (a name, a path, a command, a list, JSON) and is inserted as it is in
 * every language; a MessageRef is text and is rendered in the language of the message.
 * @typedef {{ [name: string]: string | number | MessageRef }} MessageParams
 */

/** @type {readonly Lang[]} the languages `--lang` accepts (the first is the default) */
export const LANGS = Object.freeze(/** @type {Lang[]} */ (['en', 'ko']));

/**
 * The English catalog. Placeholders are `{name}`; the code passes every placeholder a key uses. Structural markers
 * (`+`, `-`, `~`, list numbers, indentation) and the anchors above are added by the code, not by a template.
 * @type {Readonly<Record<string, string>>}
 */
export const EN = Object.freeze({
  // Harness kinds and hook scopes (preview header lines, hook lines, change lines).
  'kind.execution': 'execution',
  'kind.planning': 'planning',
  'kind.unknown': 'unknown',
  'scope.entry': 'entry skill scope',
  'scope.role': '{role} scope',
  'scope.project': 'whole project',

  // Preview header lines.
  'preview.header.single': 'Harness plan: {name}  ({kind} harness · {roles} roles · {files} files · {hooks} hooks · project protection {protection})',
  'preview.header.singleEdit': 'Harness plan: {name}  (edit · {kind} harness · {roles} roles · {files} files · {hooks} hooks · project protection {protection})',
  'preview.header.pair': 'Harness plan: {names}  (linked pair · {harnesses} harnesses · {files} files · {hooks} hooks · project protection {protection})',
  'preview.header.multi': 'Harness plan: {parts}  ({harnesses} harnesses · {files} files · project protection {protection})',
  'preview.header.partEdit': 'edit {names}',
  'preview.header.partInstall': 'install {names}',
  'preview.header.partRemove': 'remove {names}',
  'preview.harness': '== {name}  ({kind} harness · {roles} roles · {hooks} hooks)',
  'preview.removed': '== removed: {name}  ({kind} harness · its {files} files move to the backup)',
  'preview.protectionLabel.choice': 'kept as you set it ({level})',
  'preview.protectionLabel.on': 'on',
  'preview.protectionLabel.kept': 'already installed, kept',
  'preview.protectionLabel.off': 'off',

  // Preview section titles.
  'preview.section.roles': '[Roles]',
  'preview.section.interview': '[Interview · asked by /{name} while framing the topic]',
  'preview.section.workflow': '[Workflow]',
  'preview.section.method': '[Method]',
  'preview.section.links': '[Links]',
  'preview.section.conventions': '[Code conventions · {name} · for: {roles}]',
  'preview.section.claudeMd': '[{path} · new · read in every conversation of this project, not only by the harness]',
  'preview.section.worktreeInclude': "[{path} · new · not committed · ignored files copied into each new git worktree]",
  'preview.section.hooks': '[Hooks · owned by this harness]',
  'preview.section.changes': '[Changes · {name}]',
  'preview.section.protection': '[Project protection (shared) · installed once, kept when harnesses are removed]',
  'preview.section.editedFiles': '[Your edited files]',
  'preview.section.files': '[Files]',
  'preview.section.settings': '[Settings · {path}]',
  'preview.section.restoredContent': '[Restored content]',

  // Preview harness sections.
  'preview.workflow.interview': 'question framing ({path})',
  'preview.workflow.handoff': 'plan handoff ({path})',
  'preview.workflow.taskCheck': 'task check ({path})',
  'preview.workflow.statusCheck': 'status check',
  'preview.workflow.step': '{role} ({stage}: {path})',
  'preview.workflow.stepFixRounds': '{role} ({stage}: {path}, up to {rounds} fix rounds)',
  'preview.workflow.stepRevisionRounds': '{role} ({stage}: {path}, up to {rounds} revision rounds)',
  'preview.workflow.approval': 'user approval',
  'preview.workflow.freeze': 'freeze',
  'preview.workflow.decision': 'user decision',
  'preview.workflow.docs': '{role} (docs: the project docs the spec names)',
  'preview.workflow.docsWithResult': '{role} (docs: {path} and the project docs the spec names)',
  'preview.workflow.report': 'report',
  'preview.workflow.lessons': 'lessons (only when there are any; you choose what goes into the project\'s instruction file)',
  'preview.links.feeds': 'feeds /{peer}: each run of /{peer} starts from a {file} in {dir}/',
  'preview.links.buildsFrom': 'builds from /{peer}: reads {path} in its task check',
  'preview.role.model': 'model: {model}',
  'preview.method.taskFolder': 'Task folder: {dir}/ (one per task; the results are the project files)',
  'preview.method.topicFolder': 'Topic folder: {dir}/ (one per topic; decisions indexed in {decisions})',
  'preview.method.notCommitted': 'Not committed: {path} keeps {root}/ out of git (the process notes stay on this machine)',
  'preview.method.docs': 'Docs: after a verification without failures, the project docs the change made outdated (README, docs/) are brought up to date; the user approves the list with the spec',
  'preview.method.resultDocs': 'Result docs: {path} (committed; one per finished feature, describing what it does now)',
  'preview.method.approval': 'Spec approval: the user approves the acceptance criteria before anything is built',
  'preview.method.testFirst': 'Test-first: acceptance tests are written and seen failing before the build; tests run with: {command}',
  'preview.method.verify': 'Verification commands: {commands}',
  'preview.method.fixRounds': 'Fix rounds after a failed verification: {count}, then stop and report',
  'preview.method.revisionRounds': 'Revision rounds after the review: {count}; the user decides',
  'preview.method.tool': 'Helper script: {path} (freeze, check, coverage, run, verify, docs, clean)',
  'stage.research': 'research',
  'stage.spec': 'spec',
  'stage.contract': 'contract',
  'stage.tests': 'acceptance tests',
  'stage.build': 'build',
  'stage.verify': 'verification',
  'stage.options': 'options',
  'stage.review': 'review',
  'stage.record': 'record',
  'preview.conventions.analyzed': 'Analyzed {date}',
  'preview.conventions.analyzedCommit': 'Analyzed {date} (commit {commit})',
  'preview.conventions.evidence': 'evidence: {files}',
  'preview.hooks.none': '(none)',
  'preview.hooks.unknownRecipe': '{recipe} (unknown recipe)',
  'preview.hook.whatItDoes': 'What it does: {summary}',
  'preview.hook.typePrompt': 'Type: prompt (no script)',
  'preview.hook.command': 'Command: {command}',
  'preview.hook.script': 'Script: {path} (shared: one copy serves every harness that uses this recipe)',
  'preview.changes.noBlueprint': '(the install record does not hold a valid blueprint, so the changes cannot be listed)',

  // Preview: the edited files, the file list, the backup line and the protection block.
  'preview.edited.diffTitle': '{path} (current ⇒ proposed)',
  'preview.edited.noChangedLines': '(no changed lines)',
  'preview.edited.kept': '{path}: kept as you edited it',
  'preview.files.additionsOnly': '(additions only)',
  'preview.backup': 'Backup: every replaced or deleted file is copied to {dir}/<apply time>/ first.',
  'preview.protection.choiceKept': 'kept as you set it ({level}); this plan does not change it',
  'preview.protection.keptByRemoval': 'already installed in this project; removing harnesses keeps it as it is',
  'preview.protection.keptOne': 'already installed in this project; this harness adds nothing, and the existing protection stays as it is',
  'preview.protection.keptMany': 'already installed in this project; these harnesses add nothing, and the existing protection stays as it is',
  'preview.protection.off': '(off)',
  'preview.protection.installed': 'installed',

  // The protection preview (`plan --protection`).
  'protection.header': 'Protection plan  ({current} ⇒ {target})',
  'protection.level.full': 'full: deny rules keep Claude from reading .env files, and the Bash check asks before a Bash command that mentions one',
  'protection.level.deny-only': 'deny-only: deny rules keep Claude from reading .env files; no Bash check',
  'protection.level.off': 'off: no .env protection; Claude can read .env files',
  'protection.exceptions': 'Exceptions: {list}',
  'protection.exceptionsNone': 'none',
  'protection.laterKept': 'Later harness installs and edits keep this level; they add no protection of their own.',
  'protection.settingsParse': '(cannot be changed: see SETTINGS_PARSE below)',
  'protection.noChanges': '(no changes)',

  // The restore preview (`plan --restore`).
  'restore.header': 'Restore plan  ({stamp}, made {at})',
  'restore.summary': 'Puts every file the backed-up change replaced or deleted back as it was before, and removes the files that change created. The restore is backed up too, so it can be undone the same way.',
  'restore.nothing': 'Nothing to restore: every file of that change is already as it was before it.',
  'restore.kept': '{files}: created by that change, but yours since then, so it stays as it is.',
  'restore.content.diffTitle': '{path} (current ⇒ restored)',
  'restore.content.newTitle': '{path} (restored)',
  'restore.content.record': '{path}: an install record, put back exactly as the backup holds it (long JSON, not shown line by line)',
  'restore.content.empty': '(empty file)',

  // Change lines of an edit preview (`[Changes · <name>]`); the code adds the `+` / `-` / `~` marker.
  'changes.none': '(no changes)',
  'changes.kind': 'kind: {before} ⇒ {after}',
  'changes.role': 'role {id}',
  'changes.roleAdded': 'role {id} ({agent} · {responsibility})',
  'changes.roleChanged': 'role {id}: {fields}',
  'changes.roleOrder': 'role order: {before} ⇒ {after}',
  'changes.workflow': 'workflow: {before} ⇒ {after}',
  'changes.workflowStep': 'workflow step {step} ({role}): {fields}',
  'changes.hookLabel': '{title} on {scope}',
  'changes.hook': 'hook {hook}',
  'changes.hookParams': 'hook {hook}: parameters',
  'changes.hookOrder': 'hook order',
  'changes.interview': 'interview: {before} questions ⇒ {after}',
  'changes.conventions': 'code conventions: {before} rules ⇒ {after}',
  'changes.conventionsAnalyzed': 'code conventions: {before} rules ⇒ {after} (analyzed {date})',
  'changes.links': 'links: {before} ⇒ {after}',
  'changes.linksBuildsFrom': 'builds from /{name}',
  'changes.linksFeeds': 'feeds {names}',
  'changes.linksNone': 'none',
  'changes.entry': 'entry: {fields}',
  'changes.claudeMd': '{path} created with {count} lines',
  'changes.worktreeInclude': "{path} created with {patterns}",
  'changes.outputFolder': 'output folder: {before} ⇒ {after}',
  'changes.docsFolder': 'result docs folder: {before} ⇒ {after}',
  'changes.docsNone': 'none',
  'changes.fixRounds': 'fix rounds: {before} ⇒ {after}',
  'changes.tdd': 'test-first commands: {before} ⇒ {after}',
  'changes.tddNone': 'none',
  'changes.field.title': 'title',
  'changes.field.description': 'description',
  'changes.field.responsibility': 'responsibility',
  'changes.field.tools': 'tools',
  'changes.field.body': 'body',
  'changes.field.playbook': 'playbook',
  'changes.field.argumentHint': 'argument hint',
  'changes.field.input': 'input',
  'changes.field.output': 'output',
  'changes.field.stage': 'stage',
  'changes.field.model': 'model',
  'changes.field.area': 'area',

  // Reasons of plan entries (printed under the entry in the preview's file list).
  'reason.exists': 'This file already exists. Change the harness name or role id.',
  'reason.unrecordedScript': 'This hook script already exists but was not installed by harness-kit. Move it away or remove it, then run plan again.',
  'reason.projectRecordTooNew': 'The project record (.claude/harness-kit/_project.json) was written by a newer harness-kit. Update the plugin before installing; do not change the record.',
  'reason.projectRecordUnreadable': 'The project record (.claude/harness-kit/_project.json) could not be read. Fix or remove it before installing.',
  'reason.harnessRecordUnreadable': 'The install record of this harness could not be read (see the record warning), so it cannot be changed. Fix or restore the record, or update the plugin when it was written by a newer harness-kit, then run plan again.',
  'reason.sameName': 'A harness with the same name already exists.',
  'reason.notRecorded': "This file already exists, but the install record of this harness does not list it, so it is not this harness's file. Move it away or change the role id, then run plan again.",
  'reason.missing': 'This file of the harness was missing, so it is written again.',
  'reason.skip': 'You edited this file after it was installed. This change does not touch it, so it stays as you edited it.',
  'reason.delete': 'The harness no longer has this file, so it moves to the backup.',
  'reason.deleteEdited': 'The harness no longer has this file, so it moves to the backup. You edited it after it was installed; the backup keeps your version.',
  'reason.scriptDelete': 'No harness uses this hook script any more, so it moves to the backup.',
  'reason.removedFile': "The harness '{name}' is removed, so this file moves to the backup.",
  'reason.removedFileEdited': "The harness '{name}' is removed, so this file moves to the backup. You edited it after it was installed; the backup keeps your version.",
  'reason.removedRecord': "The harness '{name}' is removed, so its install record moves to the backup.",
  'reason.recordForeignPath': "The install record of '{name}' lists this path, which is not an agent or skill file harness-kit writes, so harness-kit will not delete it. Fix the install record and run plan again.",
  'reason.recordNotStored': "The install record of '{name}' is not stored at {path}, where harness-kit writes it, so harness-kit cannot remove this harness. Give its record file that name (or fix the name inside it) and run plan again.",
  'reason.ownContentEdited': 'You changed this file after it was installed, and this edit changes it too. Run kit.mjs show {harness} --file {path} (what harness-kit wrote before) and kit.mjs render <your drafts> --edit --file {path} (what it would write now), make your changes (how the file now differs from the first) in the second, put the full result in overrides with baseHash {hash}, and run plan again.',
  'reason.ownContentOverride': "This file holds the content of an earlier override, and this edit changes it too. Run kit.mjs show {harness} --file {path} (what harness-kit wrote before) and kit.mjs render <your drafts> --edit --file {path} (what it would write now), make that content's own changes (how the file now differs from the first) in the second, put the full result in overrides with baseHash {hash}, and run plan again.",
  'reason.protectionScriptDelete': 'The protection no longer has the Bash check, so its script moves to the backup.',
  'reason.restoreReplaced': 'That change replaced this file; it is put back as it was before.',
  'reason.restoreDeleted': 'That change deleted this file; it is written back from the backup.',
  'reason.restoreCreated': 'That change created this file, so it moves to the backup.',
  'reason.restoreChangedSince': 'This file changed after that change, so restoring it would lose the newer change. Undo the later changes first (newest first), or restore this file by hand.',
  'reason.restoreMissingSince': 'This file was deleted after that change, so restoring it would also undo that later deletion. Undo the later changes first (newest first), or restore this file by hand.',
  'reason.restoreExistsNow': 'That change deleted this file, but a file is at this path again, so restoring would overwrite it. Undo the later changes first (newest first), or move that file away.',

  // Issues (errors and warnings), by the module that reports them. A code with one message has the key
  // `issue.<CODE>`, a code with several `issue.<CODE>.<case>`; the code itself is printed by formatIssues, never here.
  // recipes.mjs: hook parameters.
  'issue.HOOK_PARAM_MISSING.required': "The recipe '{recipe}' is missing the required parameter '{name}'",
  'issue.HOOK_PARAM_MISSING.empty': "'{name}' of the recipe '{recipe}' needs at least one item",
  'issue.HOOK_PARAM_TYPE.notList': "'{name}' must be an array of non-empty strings",
  'issue.HOOK_PARAM_TYPE.tooMany': "'{name}' allows at most {max} items (currently {count})",
  'issue.HOOK_PARAM_PATTERN': "The item {item} in '{name}' has a disallowed format (rule: {pattern})",
  'issue.HOOK_PARAM_CHOICE': "The item {item} in '{name}' is not one of the allowed values: {choices}",
  // blueprint.mjs: the blueprint checks.
  'issue.BP_DYNAMIC_COMMAND': "'{path}' contains a Claude Code dynamic-context command (!`...` or a code block opened with ```!). Claude Code would run it as a shell command when the file loads, outside the preview and outside the env-guard check. Remove it and describe the step in words instead.",
  'issue.HOOK_PARAM_NOT_DETECTED.listed': "The value {value} in '{name}' of the recipe '{recipe}' was not found in this project. Detected {tools}: {list}. Use one of them.",
  'issue.HOOK_PARAM_NOT_DETECTED.none': "The value {value} in '{name}' of the recipe '{recipe}' was not found in this project. No {tools} were detected in this project, so remove this hook.",
  'issue.BP_CONVENTIONS_INVALID.notObject': "'conventions' must be an object with analyzedAt, commit, roles and sections. Remove the field if the code was not analyzed.",
  'issue.BP_CONVENTIONS_NAME_TOO_LONG': "The conventions skill name '{skill}' ({length} characters) exceeds {max} characters. Shorten the harness name.",
  'issue.BP_CONVENTIONS_INVALID.analyzedAt': "'conventions.analyzedAt' must be the analysis date as YYYY-MM-DD (current value: {value}).",
  'issue.BP_CONVENTIONS_INVALID.commit': "'conventions.commit' must be the analyzed commit as 7-40 hex characters, or null when the project is not a git repository (current value: {value}).",
  'issue.BP_CONVENTIONS_INVALID.roles': "'conventions.roles' must list at least one role id: the roles whose agents follow the conventions.",
  'issue.BP_CONVENTIONS_ROLE_UNKNOWN': 'The role {role} in conventions.roles is not in roles. Use an id defined in roles.',
  'issue.BP_CONVENTIONS_INVALID.roleTwice': "The role '{role}' is listed more than once in conventions.roles. List each role once.",
  'issue.BP_CONVENTIONS_INVALID.sections': "'conventions.sections' must be a non-empty array of sections ({ title, rules }).",
  'issue.BP_CONVENTIONS_INVALID.section': "'{path}' must be an object with title and rules.",
  'issue.BP_CONVENTIONS_INVALID.title': "'{path}' must be a non-empty title on a single line.",
  'issue.BP_CONVENTIONS_INVALID.rules': "'{path}' must be a non-empty array of rules ({ text, evidence, confidence }). Remove a section without rules.",
  'issue.BP_CONVENTIONS_INVALID.rule': "'{path}' must be an object with text, evidence and confidence.",
  'issue.BP_CONVENTIONS_INVALID.text': "'{path}' must be a non-empty rule on a single line.",
  'issue.BP_CONVENTIONS_NO_EVIDENCE': "The rule at '{rule}' has no evidence. Every rule must name the project files it is based on; remove a rule that the code does not show.",
  'issue.BP_CONVENTIONS_INVALID.evidence': `'{path}' must be an array of project file paths (e.g. ["src/server.js", "src/users.js:12-30"]).`,
  'issue.BP_CONVENTIONS_EVIDENCE_UNSAFE': "The evidence {evidence} is not a safe project file path. Use a relative path inside the project (no absolute paths, '..' or backslashes), optionally followed by :N or :N-M for the lines.",
  'issue.BP_CONVENTIONS_EVIDENCE_SECRET': "The evidence '{evidence}' is a secret file (such as .env or a private key). Secret files are never read, so they cannot ground a rule. Remove it.",
  'issue.BP_CONVENTIONS_INVALID.confidence': "'{path}.confidence' must be 'high' or 'medium' (current value: {value}). Leave out a rule the code does not clearly show.",
  'issue.BP_CLAUDEMD_INVALID.notObject': "'claudeMd' must be an object with commands, conventions and gotchas. Remove the field if the project gets no CLAUDE.md.",
  'issue.BP_CLAUDEMD_INVALID.section': "'claudeMd' has the unknown section '{key}'. The sections are commands, conventions and gotchas.",
  'issue.BP_CLAUDEMD_INVALID.list': "'{path}' must be an array of lines ({ text, evidence }).",
  'issue.BP_CLAUDEMD_INVALID.line': "'{path}' must be an object with text and evidence.",
  'issue.BP_CLAUDEMD_INVALID.text': "'{path}' must be a non-empty text on a single line.",
  'issue.BP_CLAUDEMD_INVALID.empty': "'claudeMd' has no line. Remove the field: a CLAUDE.md without content helps nobody.",
  'issue.BP_CLAUDEMD_IMPORT': "'{path}' has an '@' that starts a word outside backquotes. In a CLAUDE.md, Claude Code imports the file it names. Put the word in backquotes.",
  'issue.BP_CLAUDEMD_EVIDENCE.none': "'{path}' must list at least one project file the line is based on. Remove a line that no file shows.",
  'issue.BP_CLAUDEMD_EVIDENCE.unsafe': "The evidence {evidence} is not a safe project file path. Use a relative path inside the project, optionally followed by :N or :N-M for the lines.",
  'issue.BP_CLAUDEMD_EVIDENCE.secret': "The evidence '{evidence}' is a secret file (such as .env or a private key). Secret files are never read, so no line can be based on it. Remove it.",
  'issue.BP_WORKTREEINCLUDE_INVALID.list': "'worktreeInclude' must be a non-empty array of { pattern, reason }. Remove the field when a new worktree needs no ignored file.",
  'issue.BP_WORKTREEINCLUDE_INVALID.item': "'{path}' must be an object with pattern and reason.",
  'issue.BP_WORKTREEINCLUDE_INVALID.reason': "'{path}' must be a non-empty text on a single line: why a worktree needs the file.",
  'issue.BP_WORKTREEINCLUDE_INVALID.pattern': "{value} is not a usable pattern. Name a file or folder relative to the project (apps/api/.env, certs/), with * if needed, without a leading '/', '..' or spaces.",
  'issue.BP_WORKTREEINCLUDE_INVALID.never': "'{value}' is never copied into a worktree: dependencies are installed there, and the task notes and other worktrees stay in the project folder. Remove it.",
  'issue.BP_WORKTREEINCLUDE_INVALID.twice': "The pattern '{value}' is listed twice. Keep one.",
  'issue.BP_LINKS_INVALID.notObject': `'links' must be an object: { "planFrom": "<planning harness>" } on an execution blueprint, or { "feeds": ["<execution harness>"] } on a planning blueprint (current value: {value}). Remove the field if the harness is not linked.`,
  'issue.BP_LINKS_INVALID.name': "The linked harness name {target} at '{path}' is not a valid harness name. Use the other harness's name: lowercase letters, digits and hyphens, {min}-{max} characters, not ending in -playbook or -conventions.",
  'issue.BP_LINKS_INVALID.self': "'{path}' links the harness '{name}' to itself. Name the other harness of the pair instead.",
  'issue.BP_FIELD_NOT_FOR_KIND.planFrom': "'links.planFrom' is only for execution blueprints. On a planning blueprint, name the execution harnesses that build from its handoff with links.feeds instead.",
  'issue.BP_FIELD_NOT_FOR_KIND.feeds': "'links.feeds' is only for planning blueprints. On an execution blueprint, name the planning harness it builds from with links.planFrom instead.",
  'issue.BP_LINKS_INVALID.feeds': `'links.feeds' must be a non-empty array of execution harness names, such as ["blog"] (current value: {value}). Remove it if no execution harness builds from this plan.`,
  'issue.BP_LINKS_INVALID.feedsTwice': "The harness '{target}' is listed more than once in links.feeds. List each harness once.",
  'issue.BP_LINKS_INVALID.unknownKey': "'links' has an unknown key '{key}'. Use only 'planFrom' (on an execution blueprint) or 'feeds' (on a planning blueprint).",
  'issue.OVERRIDE_INVALID.notList': `'overrides' must be an array of { "path", "baseHash", "content" } objects, one per file you changed by hand (current value: {value}). Remove the field if there are none.`,
  'issue.OVERRIDE_INVALID.notObject': `'{path}' must be an object { "path", "baseHash", "content" }.`,
  'issue.OVERRIDE_INVALID.unknownKey': "'{path}' has an unknown key '{key}'. Use only path, baseHash and content.",
  'issue.OVERRIDE_INVALID.path': "'{path}.path' must be the project-relative path of the harness file, as show lists it (current value: {value}).",
  'issue.OVERRIDE_INVALID.pathTwice': "The file '{file}' has more than one override. Give each file one override with its full new content.",
  'issue.OVERRIDE_INVALID.baseHash': "'{path}.baseHash' must be the 64-character lowercase hex hash of the file as you read it: its currentSha256 in show (current value: {value}).",
  'issue.OVERRIDE_INVALID.content': "'{path}.content' must be the full new content of the file, not empty.",
  'issue.BP_FIELD_MISSING.empty': "'{path}' is empty. Fill in a value.",
  'issue.BP_NOT_OBJECT': 'The blueprint must be a JSON object. Check that the file content has the form { ... }.',
  'issue.BP_SCHEMA_VERSION.number': 'schemaVersion must be {version} (current value: {value}).',
  'issue.BP_SCHEMA_VERSION.old': "This blueprint has the shape from before harness-kit 0.2.0 (schemaVersion 1). Reshape it as editing.md describes: schemaVersion {version}, a stage on every flow step, plain output names, the .work folders, a model per role, tdd for a code harness, and an entry body without what the generated sections now say.",
  'issue.BP_NAME_INVALID.rule': "The harness name '{name}' cannot be used. Use only lowercase letters, digits, and hyphens, {min}-{max} characters long (e.g. feature-team).",
  'issue.BP_NAME_INVALID.reserved': "The harness name '{name}' cannot end with -playbook, -conventions or -sdd: those endings are reserved for the skills harness-kit generates. Choose another name.",
  'issue.BP_KIND_INVALID': "kind must be 'execution' or 'planning' (current value: {value}).",
  'issue.NOT_SUPPORTED_YET': "'sharedSkills' is not supported yet. Leave it empty or remove it.",
  'issue.BP_LANGUAGE_INVALID': "language must be 'ko' or 'en' (current value: {value}).",
  'issue.BP_FIELD_MISSING.goal': "'goal' is missing. Fill in request and summary.",
  'issue.BP_FIELD_MISSING.argumentHint': `'entry.argumentHint' must be a non-empty string such as "[topic]" (current value: {value}). Remove the field if no hint is needed.`,
  'issue.BP_FIELD_MISSING.descriptionBody': "'{path}' is missing. Fill in description and body.",
  'issue.BP_FIELD_NOT_FOR_KIND.workDir': "'workDir' is only for execution blueprints. A planning harness writes its documents under outputsDir: put the folder there (e.g. .work/plan) and remove workDir.",
  'issue.BP_FIELD_NOT_FOR_KIND.outputsDir': "'outputsDir' is only for planning blueprints. An execution harness writes its outputs under workDir, so remove outputsDir.",
  'issue.BP_FIELD_MISSING.workDir': "'workDir' is empty. Give the relative path of the task folders (e.g. .work/sdd).",
  'issue.BP_FIELD_MISSING.outputsDir': "'outputsDir' is empty. Give the relative path of the topic folders (e.g. .work/plan).",
  'issue.BP_WORKDIR_UNSAFE': "workDir '{value}' is not safe. Only relative paths inside the project are allowed (no absolute paths, '..', or backslashes).",
  'issue.BP_OUTPUTSDIR_UNSAFE': "outputsDir '{value}' is not safe. Only relative paths inside the project are allowed (no absolute paths, '..', or backslashes).",
  'issue.BP_FIELD_NOT_FOR_KIND.docsDir': "'docsDir' is only for execution blueprints. A planning harness writes no result docs: the execution harness writes them once the work is built and verified, so remove docsDir.",
  'issue.BP_FIELD_NOT_FOR_KIND.worktreeInclude': "'worktreeInclude' is only for execution blueprints. A planning harness changes no project files, so it never works in a worktree: remove it.",
  'issue.BP_FIELD_MISSING.docsDir': "'docsDir' is empty. Give the relative path of the result docs folder (e.g. {default}), or remove the field for a harness that writes no result docs.",
  'issue.BP_DOCS_UNCHECKED': "The output-check of the '{role}' role has no item for the docs step it also does after the verification. Label every item of its playbook checklist with its step (Spec:, Contract:, Verify:) and add the docs items, such as 'Docs: every doc the spec names is current', in the playbook and in the hook's checklist, so the hook judges only the step the agent reports.",
  'issue.BP_DOCSDIR_UNSAFE': "docsDir '{value}' is not safe. Only relative paths inside the project are allowed (no absolute paths, '..', or backslashes).",
  'issue.BP_DOCSDIR_NOT_COMMITTED': "docsDir '{value}' lies under .work/ or .claude/. Result docs are committed for everyone to read, so they cannot go with the process notes (.work/, not committed) or the harness files (.claude/). Use a folder such as {default}.",
  'issue.BP_DOCSDIR_OVERLAP': "docsDir '{value}' overlaps workDir '{workDir}'. The task folders hold the process notes and the result docs hold the results, so neither folder may be the other or lie inside it. Use a folder such as {default}.",
  'issue.BP_FIELD_NOT_FOR_KIND.interview': "'interview' is only for planning blueprints. Remove it from this execution blueprint.",
  'issue.BP_INTERVIEW_INVALID.empty': "'interview' must list at least one question: the key questions the leader asks the user while framing the topic, one string per question (current value: {value}).",
  'issue.BP_FIX_ROUNDS_INVALID': "'fixRounds' must be a whole number of 1 or more: how many fix rounds (execution) or revision rounds (planning) the team gets before it stops and reports (current value: {value}). Remove it to use the default, {default}.",
  'issue.BP_FIELD_NOT_FOR_KIND.tdd': "'tdd' is only for execution blueprints: a planning harness writes documents and runs no tests. Remove it.",
  'issue.BP_TDD_INVALID.notObject': `'tdd' must be an object such as { "testCommand": "npm test" } (current value: {value}). Remove it when the team does not change code.`,
  'issue.BP_TDD_INVALID.unknownKey': "'tdd' has an unknown key '{key}'. Use only testCommand and verifyCommands.",
  'issue.BP_TDD_INVALID.command': "'{path}' must be one command of at most {max} characters, written as plain words separated by single spaces, such as npm test or npm run lint (current value: {value}). Quotes, ;, &, |, <, >, $, backquotes and globs are not allowed: the helper script runs the command without a shell.",
  'issue.BP_TDD_INVALID.watch': "'{path}' starts a watch run ({value}), which never ends and would hold the test lock. Give the command that runs the tests once.",
  'issue.BP_TDD_INVALID.verifyCommands': "'tdd.verifyCommands' must be a non-empty list of commands, such as [\"npm run lint\", \"npm test\"] (current value: {value}). Remove it to verify with the test command alone.",
  'issue.BP_INTERVIEW_INVALID.question': "'{path}' must be a non-empty question on a single line (current value: {value}). Split a question that needs several lines into separate items.",
  'issue.BP_ROLES_EMPTY': 'There are no roles. Add at least one role to roles.',
  'issue.BP_FIELD_MISSING.notObject': "'{path}' is not an object.",
  'issue.BP_ROLE_ID_INVALID': "The role id '{id}' may only use lowercase letters, digits, and hyphens ({min}-{max} characters).",
  'issue.BP_ROLE_ID_DUPLICATE': "The role id '{id}' is duplicated. Give each role a different id.",
  'issue.BP_AGENT_NAME_TOO_LONG': "'{name}' ({length} characters) exceeds {max} characters. Shorten the harness name or the role id.",
  'issue.BP_TOOLS_INVALID': `'{path}' must be a non-empty array of tool-name strings (e.g. ["Read","Write"]).`,
  'issue.BP_TOOL_UNKNOWN': "The tool '{tool}' is not in the list of known tools. Check that the name is correct.",
  'issue.BP_MODEL_INVALID': "'{path}' must be one of {aliases}, or a full model id starting with claude- (current value: {value}). Remove it to let the agent use the main conversation's model.",
  'issue.BP_FIELD_NOT_FOR_KIND.area': "'{path}' is only for execution blueprints: areas decide which build steps run in parallel. Remove it.",
  'issue.BP_AREA_INVALID.shape': "'{path}' must be a short area name of lowercase letters, digits and hyphens, such as backend or web (current value: {value}). The AC table's area column uses the same names.",
  'issue.BP_AREA_INVALID.duplicate': "Steps {first} and {step} are build steps of one parallel group, but their roles have the same area '{area}'. Give each role of a parallel group its own area, or merge the two roles.",
  'issue.BP_FIELD_MISSING.flow': "'flow' is empty. Add at least one workflow step.",
  'issue.BP_FLOW_STEP_INVALID': "'{path}' must be {step} (steps are numbered 1, 2, 3, ... in array order; current value: {value}).",
  'issue.BP_FLOW_ROLE_UNKNOWN': "The role '{role}' in step {step} is not in roles. Use an id defined in roles.",
  'issue.BP_FIELD_MISSING.output': "'{path}' is empty. Give the output file name (e.g. plan.md).",
  'issue.BP_FLOW_OUTPUT_UNSAFE': "The output '{output}' in step {step} is not safe. Only relative file names inside the work folder are allowed.",
  'issue.BP_FLOW_OUTPUT_INVALID': "The output '{output}' in step {step} must be a plain markdown file name of lowercase letters, digits and hyphens, such as spec.md. The file in the task folder is named after it (NN_<role>_<output>).",
  'issue.BP_STAGE_INVALID.value': "'{path}' must be the stage of the step: one of {stages} in a blueprint of kind {kind} (current value: {value}).",
  'issue.BP_STAGE_INVALID.testsWithoutTdd': "Step {step} is a tests step, but the blueprint has no 'tdd'. A tests step writes acceptance tests first and runs them, so add tdd with the project's test command, or change the stage.",
  'issue.BP_STAGE_MISSING.stage': "The flow has no {stage} step, which every blueprint of kind {kind} needs. Add one.",
  'issue.BP_STAGE_MISSING.tests': "The blueprint has 'tdd', so its flow needs a tests step before the build: the role that writes the acceptance tests and sees them fail. Add one, or remove tdd when the team does not change code.",
  'issue.BP_STAGE_TWICE': "Steps {first} and {step} are both {stage} steps, but a flow has at most one. Merge them into one step.",
  'issue.BP_STAGE_ORDER': "Step {step} ({stage}) comes after a {previous} step, but stages follow this order: {order}. Move the step.",
  'issue.BP_VERIFY_NOT_INDEPENDENT.verify': "The role '{role}' verifies the work in step {step}, but it also does a build step. Verification is done by a role that did not produce the work: give the verify step to another role, such as the spec or QA role.",
  'issue.BP_VERIFY_NOT_INDEPENDENT.review': "The role '{role}' reviews the options in step {step}, but it also writes them. Give the review step to another role.",
  'issue.BP_TDD_ROLE_NO_BASH': `The role '{role}' writes, runs or checks tests in this test-first harness, but its tools do not include Bash, so it cannot run them. Add "Bash" to its tools.`,
  'issue.BP_TDD_SUGGESTED': "The build role '{role}' changes code and runs commands, but the blueprint has no 'tdd', so the team does not work test-first. Add tdd with the project's test command and a tests step before the build, unless the project has no tests to run.",
  'issue.BP_HANDOFF_MISSING': `The last step of a planning flow must write the handoff: set '{path}' to "{handoff}" (current value: {value}). The execution team reads <outputsDir>/<topic>/{handoff}, and harness-kit adds its format to the playbook of that step's role.`,
  'issue.BP_FLOW_OUTPUT_RESERVED.handoff': "Step {step} writes '{output}', but only the last step of a planning flow may write {handoff} (the execution team reads it as the finished plan). Give this step another output file name.",
  'issue.BP_ROLE_CANNOT_WRITE': `The role '{role}' produces '{output}' in the flow, but its tools do not include Write, so it cannot create that file (Edit only changes existing files). Add "Write" to its tools.`,
  'issue.BP_ROLE_NOT_IN_FLOW': "The role '{role}' is not used in flow. Add it to a step or remove the role.",
  'issue.BP_FIELD_MISSING.hooks': "'hooks' must be an array (use an empty array [] if there are none).",
  'issue.BP_HOOK_RECIPE_UNKNOWN': "The hook recipe '{recipe}' is not available. Available: {available}",
  'issue.BP_HOOK_SCOPE_INVALID.invalid': "The hook scope {scope} is invalid. Only 'entry' or 'role:<role id>' of a defined role is allowed.",
  'issue.BP_HOOK_SCOPE_INVALID.notAllowed': "The recipe '{recipe}' can only be used with these scopes: {allowed}. It cannot be attached to '{scope}'.",
  'issue.BP_HOOK_SCOPE_INVALID.notAllowedProject': "The recipe '{recipe}' can only be used with these scopes: {allowed}. It cannot be attached to '{scope}'. Project-wide hooks can only be set through projectBaseline.",
  'issue.BP_HANDOFF_UNCHECKED': "No output-check hook is scoped to 'role:{role}', the role of the last step, which writes {handoff}. Add an output-check hook with scope 'role:{role}' and that role's playbook checklist, so an incomplete handoff is sent back before the execution team builds from it.",
  'issue.BP_FIELD_MISSING.projectBaseline': "'projectBaseline' is missing. Fill in envProtection and envExceptions.",
  'issue.BP_FIELD_MISSING.envProtection': "'projectBaseline.envProtection' must be true or false.",
  'issue.BP_FIELD_MISSING.envExceptions': "'projectBaseline.envExceptions' must be an array (use [] if there are none).",
  'issue.BP_ENV_EXCEPTIONS_TOO_MANY': 'There are {count} env exceptions. Keep {max} or fewer.',
  'issue.BP_ENV_EXCEPTION_INVALID': "The env exception {value} cannot be used. Only template files that hold no real values can be exempted from the protection: the name must start with .env, use only letters, digits, dots, underscores and hyphens, and end with one of {suffixes} (for example '.env.example'). Secret files such as .env, .envrc or .env.local can never be exceptions.",
  // links.mjs: the pair checks of an install plan.
  'issue.LINK_TARGET_NOT_IN_PLAN.single': "'{path}' links to '{target}', but links can only point to the other harness of the same install. Install the pair together with two blueprint files (one planning, one execution), or remove the link.",
  'issue.LINK_TARGET_NOT_IN_PLAN.pair': "'{path}' of '{name}' links to '{target}', but links can only point to the other harness of the same install, '{other}'. Name '{other}' there, or remove the link.",
  'issue.PAIR_INVALID.sameName': "Both blueprints are named '{name}'. The two harnesses of a pair need different names, such as '<domain>-plan' for the planning harness and '<domain>' for the execution harness.",
  'issue.PAIR_INVALID.sameKind': "Two blueprints are installed together only as a linked pair of one planning and one execution blueprint, but '{a}' and '{b}' are both {kind} blueprints. Install them one at a time, or make one of them the other kind.",
  'issue.PAIR_INVALID.feeds': `'{planning}' and '{execution}' are installed together as a linked pair, so the planning blueprint must name the execution harness: add "{execution}" to links.feeds of '{planning}'.`,
  'issue.PAIR_INVALID.planFrom': `'{planning}' and '{execution}' are installed together as a linked pair, so the execution blueprint must name the planning harness: set links.planFrom of '{execution}' to "{planning}".`,
  'issue.PAIR_INVALID.baseline': "'{a}' and '{b}' have different projectBaseline values. The .env protection is shared by the whole project, so give both blueprints the same projectBaseline.",
  'issue.PAIR_INVALID.folders': "The output folders of the pair overlap: '{dirA}' ({fieldA} of '{a}') and '{dirB}' ({fieldB} of '{b}'). Give each harness its own folder, neither inside the other, such as .work/plan for the planning harness and .work/sdd for the execution harness.",
  'issue.NAME_COLLISION.pairAgent': "Both harnesses of this pair would install an agent named '{agent}' (role '{roleA}' of '{a}' and role '{roleB}' of '{b}'). Change one of the role ids or a harness name.",
  'issue.NAME_COLLISION.pairSkill': "Both harnesses of this pair would install a skill named '{skill}'. Change a harness name or a role id.",
  // plan.mjs: install and edit plans.
  'issue.PAIR_INVALID.count': 'A plan takes one blueprint, or two that form a linked planning and execution pair (got {count}).',
  'issue.CLAUDEMD_EVIDENCE_MISSING': "The evidence file {file} does not exist in this project, so this line of CLAUDE.md has no basis. Fix the path or remove the line.",
  'issue.CLAUDEMD_EXISTS': "The project already has instructions for Claude ({files}), so no CLAUDE.md is created: it would replace the user's file or stop Claude from reading an AGENTS.md. Remove 'claudeMd' from the blueprint.",
  'issue.CLAUDEMD_TWICE': "More than one blueprint has 'claudeMd' ({names}), but a project has one CLAUDE.md. Keep it in one of them (in a linked pair, the execution harness).",
  'issue.WORKTREEINCLUDE_EXISTS': "The project already has {path}. It is the user's file and is read as it is, so it is neither replaced nor merged. Remove 'worktreeInclude' from the blueprint, and tell the user which lines are missing from it.",
  'issue.WORKTREEINCLUDE_TWICE': "More than one blueprint has 'worktreeInclude' ({names}), but a project has one such file. Keep it in one of them.",
  'issue.CONVENTIONS_EVIDENCE_MISSING.plan': 'The evidence file {file} does not exist in this project, so this rule cannot be grounded in the code. Fix the path or remove the rule.',
  'issue.BASELINE_MODIFIED_SKIPPED.install': '{path} was edited after it was installed, so it was left as it is (the rest of the install continues).',
  'issue.ENTRY_SHADOWED': "A personal skill named '{name}' already exists ({path}) and would shadow {harness}. Change the harness name.",
  'issue.NAME_COLLISION.command': 'The {where} command {path} defines /{name}, and {harness} would install a skill with the same name, which replaces that command. {rename}',
  'issue.NAME_COLLISION.agentFile': "The agent file {path} is already named '{name}', the same name as an agent {harness} would install. {rename}",
  'issue.NAME_COLLISION.skillFile': "The skill file {path} is already named '{name}', the same name as a skill {harness} would install. {rename}",
  'issue.SETTINGS_PARSE.syntax': '.claude/settings.json could not be parsed (comments, a byte-order mark, or a syntax error), so it was left untouched. Fix it and run again. ({detail})',
  'issue.SETTINGS_PARSE.shape': '.claude/settings.json is valid JSON but has an unexpected structure, so it was left untouched. Fix it and run again. ({detail})',
  'issue.SETTINGS_PARSE.lossy': '.claude/settings.json is valid JSON, but harness-kit cannot rewrite it without changing some of its values, so it was left untouched. {detail}',
  // settings.mjs: why settings.json cannot be changed (inside the SETTINGS_PARSE messages of plan.mjs).
  'settingsError.notJson': 'settings.json is not valid JSON: {error}',
  'settingsError.topLevel': 'The top level of settings.json must be a JSON object.',
  'settingsError.permissions': '"permissions" in settings.json must be an object.',
  'settingsError.deny': '"permissions.deny" in settings.json must be an array.',
  'settingsError.hooks': '"hooks" in settings.json must be an object.',
  'settingsError.event': '"hooks.{event}" in settings.json must be an array.',
  'settingsError.lossyCause': 'settings.json contains values that cannot be re-written without changing them (large integers, numbers like 1.0 or 1e2, duplicate keys, or escaped characters).',
  'settingsError.lossyAdd': '{cause} Add these entries by hand instead, merging them into the existing keys of .claude/settings.json, then run again: {snippet}',
  'settingsError.lossyEdit': '{cause} Change .claude/settings.json by hand instead, then run again. Remove: {remove} Add: {add}',
  'settingsError.lossyEditRemove': '{cause} Change .claude/settings.json by hand instead, then run again. Remove: {remove}',
  'settingsError.lossyEditAdd': '{cause} Change .claude/settings.json by hand instead, then run again. Add: {add}',
  // protection.mjs: protection plans.
  'issue.PROTECTION_ENTRY_NOT_FOUND.rule': 'harness-kit added the deny rule "{rule}", but permissions.deny of .claude/settings.json no longer holds it as written, so it was left alone. If you changed it by hand, your version stays; remove it yourself if you no longer want it.',
  'issue.PROTECTION_ENTRY_NOT_FOUND.hook': 'harness-kit added the Bash check (the env-guard hook in {hook}), but .claude/settings.json no longer holds it as written, so it was left alone. If you changed it by hand, your version stays; remove it yourself if you no longer want it.',
  'issue.BASELINE_MODIFIED_SKIPPED.change': '{path} was edited after it was installed, so it was left as it is (the rest of the change continues).',
  'issue.HOOK_SCRIPT_KEPT.stillRun': 'A hook in .claude/settings.json still runs {path} (one harness-kit did not record, or one you changed), so the script was kept. Remove that hook first if you no longer want the Bash check, then run plan again.',
  'issue.HOOK_SCRIPT_KEPT.protectionEdited': 'The protection no longer has the Bash check, but {path} is not what harness-kit installed (it was changed by hand), so it was kept. Delete it yourself if nothing else needs it.',
  // edit.mjs: edit plans (overrides, removals, links).
  'issue.OVERRIDE_NOT_IN_EDIT.notEdit': "Overrides only apply when an installed harness is changed with plan --edit (and the same apply --edit). Remove 'overrides' from this blueprint, or plan it with --edit.",
  'issue.OVERRIDE_NOT_IN_EDIT.notInstalled': "The harness '{name}' is not installed, so this plan installs it as a new harness, which has no files you edited. Remove 'overrides' and put the content in the blueprint.",
  'issue.OVERRIDE_PATH_UNKNOWN': "'{path}' is not a file of the '{name}' harness that this blueprint renders, so it cannot have an override. Overrides are only for the harness's agent and skill files, by the paths show lists: check the path, or the role id the file comes from.",
  'issue.OVERRIDE_NOT_NEEDED.new': "'{path}' is a new file of this harness (no file of it was installed there), so it needs no override: change the blueprint instead, and harness-kit renders the file from it.",
  'issue.OVERRIDE_NOT_NEEDED.missing': "'{path}' does not exist now, so it needs no override: change the blueprint instead, and harness-kit renders the file from it.",
  'issue.OVERRIDE_NOT_NEEDED.unchanged': "'{path}' was not changed by hand (it is what harness-kit wrote), so it needs no override: change the blueprint instead, and harness-kit renders the file from it.",
  'issue.OVERRIDE_STALE.missing': "'{path}' does not exist now, so the override cannot be applied. Remove the override: harness-kit writes the file again from the blueprint.",
  'issue.OVERRIDE_STALE.hash': "The baseHash of the override for '{path}' is not the hash of the file now ({hash}): the file changed after you read it. Read it again, write its full new content from what it holds now, and set baseHash to {hash}.",
  'issue.OVERRIDE_HOOKS_CHANGED': "The override for '{path}' has other frontmatter hooks than the file as this blueprint renders it. Hooks change only through the blueprint's hooks list, so keep the file's hooks exactly as rendered (a recipe hook you added by hand goes into hooks[] instead).",
  'issue.EDIT_DUPLICATE.removeTwice': "The harness '{name}' is given more than once with --remove. Name each harness once.",
  'issue.EDIT_DUPLICATE.removeAndBlueprint': "The harness '{name}' is both removed (--remove) and given as a blueprint in this plan. Either remove it or change it with its blueprint, not both.",
  'issue.EDIT_DUPLICATE.blueprintTwice': "The harness '{name}' is named by more than one blueprint of this plan. Give each harness one blueprint.",
  'issue.HARNESS_NOT_FOUND.removeUnreadable': "The install record of '{name}' could not be read ({reason}), so it cannot be removed. Fix or restore the record, or update the plugin when it was written by a newer harness-kit, then run plan again.",
  'issue.HARNESS_NOT_FOUND.removeListed': "--remove names '{name}', but no harness of that name is installed in this project. Installed harnesses: {list}.",
  'issue.HARNESS_NOT_FOUND.removeNone': "--remove names '{name}', but no harness of that name is installed in this project. No harness is installed in this project.",
  'issue.HOOK_SCRIPT_KEPT.unused': 'No harness uses {path} any more, but its content is not what harness-kit installed (it was changed by hand), so it was kept. Delete it yourself if nothing else needs it.',
  'issue.PROJECT_BASELINE_MISMATCH': "The projectBaseline of {names} differs from the projectBaseline of '{first}'. The project protection is shared by every harness, so give every blueprint of the plan the same projectBaseline.",
  'issue.LINK_TARGET_UNKNOWN.removed': "'{path}' links to '{target}', which this plan removes. Remove the link, or do not remove '{target}'.",
  'issue.LINK_TARGET_UNKNOWN.missing': "'{path}' links to '{target}', but the harness '{target}' does not exist and is not in this plan. Install it first, add its blueprint to this plan, or remove the link.",
  'issue.LINK_TARGET_UNKNOWN.invalid': "'{path}' links to '{target}', which is installed, but its install record does not hold a valid blueprint, so it cannot be linked. Add its blueprint to this plan, or remove the link.",
  'issue.LINK_NOT_MUTUAL.wrongKindInPlan': "'{path}' of '{name}' links to '{target}', which is in this plan as {otherKind} harness, but {field} must name {wantKind} harness. Change or remove the link of '{name}'.",
  'issue.LINK_NOT_MUTUAL.wrongKindInstalled': "'{path}' of '{name}' links to '{target}', which is installed as {otherKind} harness, but {field} must name {wantKind} harness. Change or remove the link of '{name}'.",
  'issue.LINK_NOT_MUTUAL.noLinkBackInPlan': "'{path}' of '{name}' links to '{target}', but '{target}' does not link back: its {backField} in this plan does not name '{name}'. To link them, {fix} in the blueprint of '{target}'; otherwise remove the link from '{name}'.",
  'issue.LINK_NOT_MUTUAL.noLinkBackInstalled': "'{path}' of '{name}' links to the installed harness '{target}', but '{target}' does not link back: its {backField} does not name '{name}'. To link them, add the blueprint of '{target}' to this plan (kit.mjs show {target} prints it) and {fix} there; otherwise remove the link from '{name}'.",
  'issue.LINKED_PEER_NOT_IN_PLAN.removed': "The installed harness '{name}' links to '{target}' ({field}), which this plan removes. To keep '{name}' working, add the blueprint of '{name}' to this plan (kit.mjs show {name} prints its current one) without that link, or do not remove '{target}'.",
  'issue.LINKED_PEER_NOT_IN_PLAN.invalid': "The installed harness '{name}' links to '{target}' ({field}), which this plan changes, but the install record of '{name}' does not hold a valid blueprint, so harness-kit cannot check its links. Add a valid blueprint of '{name}' to this plan.",
  'issue.LINKED_PEER_NOT_IN_PLAN.wrongKind': "The installed harness '{name}' links to '{target}' ({field}), but the blueprint of '{target}' in this plan makes it {otherKind} harness, and {field} must name {wantKind} harness. Add the blueprint of '{name}' to this plan (kit.mjs show {name} prints its current one) without that link, or keep '{target}' {wantKind} harness.",
  'issue.LINKED_PEER_NOT_IN_PLAN.noLinkBack': "The installed harness '{name}' links to '{target}' ({field}), but the blueprint of '{target}' in this plan no longer links back (its {backField} does not name '{name}'). Add the blueprint of '{name}' to this plan (kit.mjs show {name} prints its current one) without that link, or keep the link in the blueprint of '{target}' ({fix}).",
  'issue.LINKED_PEER_NOT_IN_PLAN.renderNoRecord': "The installed harness '{name}' is not in this plan, but its files name '{link}' in their link sections, and '{link}' has no valid install record to compare the blueprint in this plan with (it is not installed, or its record does not hold a valid blueprint), so they may change. Add the blueprint of '{name}' to this plan (kit.mjs show {name} prints its current one), even unchanged, so its files are planned with it.",
  'issue.LINKED_PEER_NOT_IN_PLAN.renderChanged': "The installed harness '{name}' is not in this plan, but its files would change: their link sections name '{link}', and the blueprint of '{link}' in this plan changes what they say (such as its output folder). Add the blueprint of '{name}' to this plan (kit.mjs show {name} prints its current one), even unchanged, so its files are planned with it.",
  'issue.LINK_FOLDERS_OVERLAP': "The output folders of the linked harnesses '{a}' and '{b}' overlap: '{dirA}' ({fieldA} of '{a}') and '{dirB}' ({fieldB} of '{b}'). Give each harness its own folder, neither inside the other, such as .work/plan for the planning harness and .work/sdd for the execution harness.",
  // validate.mjs: agent, skill and hook files, the installed state, links between installed harnesses, settings.json.
  'issue.HOOK_BAD_STRUCTURE.notObject': 'The hooks structure is invalid: hooks must be an object of the form {event: [group]}.',
  'issue.HOOK_BAD_STRUCTURE.eventNotList': 'The hooks structure is invalid: The value of {event} must be a list of groups.',
  'issue.HOOK_BAD_STRUCTURE.groupNotObject': 'The hooks structure is invalid: A group of {event} must be an object.',
  'issue.HOOK_BAD_STRUCTURE.handlerNotObject': 'The hooks structure is invalid: A handler of {event} must be an object.',
  'issue.HOOK_BAD_STRUCTURE.noHooksList': 'The hooks structure is invalid: A group of {event} must have a hooks list (a handler placed directly in the group is not applied).',
  'issue.HOOK_UNKNOWN_EVENT': 'Unknown hook event: {event}',
  'issue.HOOK_BAD_TYPE': 'Disallowed hook type ({event}): {type}. Allowed: {allowed}',
  'issue.HOOK_UNBRACED_VAR': '$CLAUDE_PROJECT_DIR in args is not substituted. It must be written as {braced}: {arg}',
  'issue.HOOK_SCRIPT_MISSING': 'The file the hook points to does not exist ({event}): {path}',
  'issue.HOOK_SCRIPT_OUTSIDE': 'The hook ({event}) runs a script outside .claude/hooks/, where harness-kit installs its hook scripts: {path}',
  'issue.HOOK_ONCE_IN_AGENT': 'The hook ({event}) sets once, which works only in skill frontmatter. Agent frontmatter ignores it, so this hook runs every time.',
  'issue.HOOK_NOT_FROM_RECIPE': 'The hook ({event}) does not match any harness-kit recipe, so harness-kit has not vetted it: {handler}',
  'issue.FM_UNKNOWN_KEY.agent': "'{key}' is not a documented agent frontmatter field, so Claude Code may ignore it. Check the spelling or remove it.",
  'issue.FM_UNKNOWN_KEY.skill': "'{key}' is not a documented skill frontmatter field, so Claude Code may ignore it. Check the spelling or remove it.",
  'issue.FM_PARSE.line': 'The frontmatter could not be parsed (line {line}): {error}',
  'issue.FM_PARSE.noLine': 'The frontmatter could not be parsed: {error}',
  'issue.FM_MISSING': 'The frontmatter (the header enclosed in ---) is missing.',
  'issue.AGENT_NAME_MISSING': 'The agent name is missing.',
  'issue.AGENT_DESCRIPTION_MISSING': 'The agent description is missing.',
  'issue.AGENT_NAME_INVALID': 'An agent name must be lowercase letters, digits, and hyphens: {name}',
  'issue.AGENT_NAME_MISMATCH': 'The agent name ({name}) differs from the file name ({file}).',
  'issue.AGENT_FORBIDDEN_KEY': 'Disallowed key: {key}',
  'issue.AGENT_SKILL_MISSING': 'The skill listed in skills does not exist: {skill}',
  'issue.AGENT_TOOL_BASH': 'tools includes Bash, so shell commands can be run. Review it in the preview.',
  'issue.AGENT_TOOL_UNKNOWN': 'Unknown tool name: {tool}',
  'issue.SKILL_DESCRIPTION_MISSING': 'The skill description is missing.',
  'issue.SKILL_DESCRIPTION_TOO_LONG': 'The skill description and when_to_use together are {length} characters. Claude Code truncates the two together at {max} characters.',
  'issue.SKILL_BODY_TOO_LONG': 'The skill body is {lines} lines, over the recommended limit ({max} lines).',
  'issue.SKILL_NAME_MISMATCH': 'The skill name ({name}) differs from the directory name ({dir}).',
  'issue.SKILL_NOT_HIDDEN': 'The skill {name} is meant for the harness agents only, but it does not set user-invocable: false, so it shows up as a slash command.',
  'issue.VALIDATE_INTERNAL': 'An unexpected error occurred during validation: {error}',
  'issue.LINK_TARGET_MISSING': "The harness '{name}' is linked to the {kind} harness '{target}' ({field}), but '{target}' is not installed in this project, so the handoff instructions of '{name}' point at /{target}, which does not exist.",
  'issue.LINK_ONE_SIDED.wrongKind': "The harness '{name}' is linked to '{target}' ({field}), which should be {kind} harness, but its kind is '{actual}'.",
  'issue.LINK_ONE_SIDED.noLinkBack': "The harness '{name}' is linked to '{target}' ({field}), but '{target}' does not link back (its {backField} does not name '{name}').",
  'issue.FILE_MISSING': 'The installed file does not exist: {path}',
  'issue.FILE_MODIFIED': "The file's content changed after installation: {path}",
  'issue.HARNESS_FLOW_AGENT_MISSING': "The agent file used in the flow of the harness '{name}' does not exist: {path}",
  'issue.HARNESS_PLAYBOOK_MISSING': "The playbook file for the role '{role}' of the harness '{name}' does not exist: {path}",
  'issue.CONVENTIONS_EVIDENCE_MISSING.validate': "The file {file}, on which a code convention of the harness '{name}' is based, no longer exists. The code changed after the analysis, so that rule may be out of date.",
  'issue.SETTINGS_PARSE.notObject': 'The top level of settings.json is not an object.',
  'issue.SETTINGS_PARSE.unparsable': 'settings.json could not be parsed: {error}',
  'issue.ENV_RULES_MISSING': 'The .env protection record is enabled, but these rules are missing from permissions.deny in settings.json: {rules}',
  // records.mjs: install records.
  'issue.RECORD_PARSE.folderUnreadable': 'The install record could not be parsed (folder unreadable): {path}',
  'issue.RECORD_PARSE.jsonError': 'The install record could not be parsed (JSON error): {path}',
  'issue.RECORD_PARSE.format': 'The install record could not be parsed (format mismatch): {path}',
  'issue.RECORD_PARSE.envProtection': 'The install record could not be parsed (envProtection missing): {path}',
  'issue.RECORD_PARSE.choice': 'The install record could not be parsed (envProtection.choice malformed): {path}',
  'issue.RECORD_PARSE.scriptUsers': 'The install record could not be parsed (scriptUsers malformed): {path}',
  'issue.RECORD_PARSE.name': 'The install record could not be parsed (name missing): {path}',
  'issue.RECORD_TOO_NEW': 'The install record was written by a newer harness-kit; update the plugin to read it (its schemaVersion is {version}, this plugin knows {known}): {path}',
  // status.mjs: the status report.
  'issue.STATUS_UNREADABLE': 'The file could not be read: {path}',
  'issue.STATUS_FRONTMATTER': 'The frontmatter could not be parsed ({error}): {path}',
  'issue.STATUS_RECORD_SHAPE': "The install record of '{name}' has a blueprint.{key} that is not a list, so it was ignored.",
  // show.mjs: show and render.
  'issue.HARNESS_NOT_FOUND.showListed': "No harness named '{name}' is installed in this project. Installed harnesses: {list}.",
  'issue.HARNESS_NOT_FOUND.showNone': "No harness named '{name}' is installed in this project. No harness is installed in this project.",
  'issue.FILE_NOT_RENDERED.harnessListed': "'{path}' is not an agent or skill file of the '{name}' harness, so there is nothing to print. Use the path exactly as the conflict or show names it. The files it renders: {files}.",
  'issue.FILE_NOT_RENDERED.harnessNone': "'{path}' is not an agent or skill file of the '{name}' harness, so there is nothing to print. Use the path exactly as the conflict or show names it. The '{name}' harness renders no agent or skill file.",
  'issue.FILE_NOT_RENDERED.planListed': "'{path}' is not an agent or skill file this plan renders, so there is nothing to print. Use the path exactly as the conflict or show names it. The files it renders: {files}.",
  'issue.FILE_NOT_RENDERED.planNone': "'{path}' is not an agent or skill file this plan renders, so there is nothing to print. Use the path exactly as the conflict or show names it. This plan renders no agent or skill file (it only removes harnesses).",
  'issue.RENDER_UNAVAILABLE.invalid': "The install record of '{name}' does not hold a valid blueprint ({code}), so harness-kit cannot render its files as it wrote them. The record was changed by hand: restore it from version control or a backup, then run again.",
  'issue.RENDER_UNAVAILABLE.invalidAt': "The install record of '{name}' does not hold a valid blueprint ({code} at {path}), so harness-kit cannot render its files as it wrote them. The record was changed by hand: restore it from version control or a backup, then run again.",
  'issue.RENDER_UNAVAILABLE.link': "'{name}' links to '{link}', but no readable install record of '{link}' holds a valid blueprint, so the link sections of its files cannot be rendered as harness-kit wrote them. Restore the install record of '{link}', then run again.",
  'issue.RENDER_UNAVAILABLE.render': "The recorded blueprint of '{name}' could not be rendered ({error}).",
  // restore.mjs: restore plans (the backup to restore and its backup.json).
  'issue.RESTORE_NOT_FOUND.listed': "There is no backup named '{stamp}' in {dir}/. Backups in this project: {list}.",
  'issue.RESTORE_NOT_FOUND.none': "There is no backup named '{stamp}' in {dir}/. This project has no backups.",
  'issue.RESTORE_UNSUPPORTED.noManifest': "The backup '{stamp}' has no backup.json, so harness-kit cannot tell what that change did. Restore its files by hand: each is kept at its project path without the leading .claude/.",
  'issue.RESTORE_UNSUPPORTED.unreadable': "The backup.json of the backup '{stamp}' could not be read ({error}), so harness-kit cannot restore it. Restore its files by hand: each is kept at its project path without the leading .claude/.",
  'issue.RESTORE_UNSUPPORTED.notObject': "The backup.json of the backup '{stamp}' is not a JSON object, so harness-kit cannot restore it. Restore its files by hand: each is kept at its project path without the leading .claude/.",
  'issue.RESTORE_UNSUPPORTED.field': "The backup.json of the backup '{stamp}' is not as harness-kit writes it (missing or malformed: {field}), so harness-kit cannot restore it. Restore its files by hand: each is kept at its project path without the leading .claude/.",
  'issue.RESTORE_UNSUPPORTED.noAfter': "The backup '{stamp}' was made by an older harness-kit: its backup.json does not record what that change wrote, so harness-kit cannot tell whether a file changed since. Restore its files by hand: each is kept at its project path without the leading .claude/.",
  'issue.RESTORE_UNSUPPORTED.path': "The backup.json of the backup '{stamp}' lists {file}, which is not a file harness-kit writes, so harness-kit will not restore this backup. Restore its files by hand: each is kept at its project path without the leading .claude/.",
  'issue.RESTORE_UNSUPPORTED.duplicate': "The backup.json of the backup '{stamp}' lists {file} more than once, so harness-kit cannot tell what that change did to it. Restore its files by hand: each is kept at its project path without the leading .claude/.",
  'issue.RESTORE_UNSUPPORTED.copyMissing': "The backup '{stamp}' has no readable copy of {file} (at {copy}), so harness-kit cannot put it back and restores nothing.",
  'issue.RESTORE_UNSUPPORTED.notText': "The copy of {file} in the backup '{stamp}' is not UTF-8 text, so harness-kit cannot put it back exactly. Restore its files by hand: each is kept at its project path without the leading .claude/.",
  'issue.RESTORE_HOOK_NOT_ALLOWED.hook': "The copy of .claude/settings.json in the backup '{stamp}' would add a hook that is not harness-kit's env-guard hook, in hooks.{event}: {group}. harness-kit adds no other hook to settings.json, so this one did not come from the change that backup was made for (a backup can be changed by hand), and harness-kit will not put it back. Check {copy}, and restore the file by hand only if you trust that hook.",
  'issue.RESTORE_HOOK_NOT_ALLOWED.unreadable': "The copy of .claude/settings.json in the backup '{stamp}' is not a JSON object whose hooks are lists of hook groups, so harness-kit cannot check the hooks it would put back and will not restore it. Check {copy}, and restore the file by hand only if you trust it.",
  // apply.mjs: apply results.
  'issue.APPLY_ROLLBACK_FAILED.restore': 'Could not restore {path}: {error}',
  'issue.APPLY_ROLLBACK_FAILED.dir': 'Could not remove the directory {dir}: {error}',
  'issue.PLAN_CONFLICT': 'This file already exists.',
  'issue.APPLY_PLAN_NOT_OK': 'The plan has errors or conflicts, so nothing was written.',
  'issue.APPLY_DISK_CHANGED': '{path} changed after the plan was made, so nothing was written. Run plan again and review the new preview.',
  'issue.APPLY_WRITE_FAILED.read': 'Could not read an existing file, so nothing was written: {error}',
  'issue.APPLY_WRITE_FAILED.undone': 'Writing failed and all changes were undone: {error}',
  'issue.APPLY_WRITE_FAILED.notUndone': 'Writing failed and some changes could not be undone (see APPLY_ROLLBACK_FAILED): {error}',
  'issue.APPLY_VALIDATION_FAILED.error': 'Validation after installing failed: {error}',
  'issue.APPLY_VALIDATION_FAILED.undone': 'The installed files failed validation, so all changes were undone.',
  'issue.APPLY_VALIDATION_FAILED.notUndone': 'The installed files failed validation, and some changes could not be undone (see APPLY_ROLLBACK_FAILED).',
  'issue.APPLY_DRAFT_KEPT.outside': 'The draft is outside .claude/harness-kit/drafts/, so it was not deleted.',
  'issue.APPLY_DRAFT_KEPT.failed': 'The draft could not be deleted: {error}',
  // Phrases inside issue messages (MessageRef values): words that change with the case, in the message's language.
  'phrase.formatters': 'formatters',
  'phrase.linters': 'linters',
  'phrase.anExecution': 'an execution',
  'phrase.aPlanning': 'a planning',
  'phrase.thisHarness': 'this harness',
  'phrase.namedHarness': "the '{name}' harness",
  'phrase.projectCommand': 'project',
  'phrase.personalCommand': 'personal',
  'phrase.changeHarnessName': 'Change the harness name.',
  'phrase.changeHarnessOrRole': 'Change the harness name or the role id.',
  'phrase.linkBackFeeds': 'add "{name}" to links.feeds',
  'phrase.linkBackPlanFrom': 'set links.planFrom to "{name}"',

  // show --file: the line printed to stderr (stdout is the file) when harness-kit renders the file differently now.
  'show.renderChanged': "Warning: harness-kit was updated after {path} was written, and the recorded blueprint now renders differently, so this is not exactly the file harness-kit wrote then. Where it differs from the file on disk, the difference may be harness-kit's own: treat only the text the blueprint wrote as possibly the user's, and take the frontmatter and the generated sections from the new render.",

  // Results of apply and validate.
  'result.installed': 'Installed.',
  'result.updated': 'Updated.',
  'result.deleted': 'Deleted (moved to the backup):',
  'result.backup': 'Backup: {dir}/ (backup.json lists what changed)',
  'result.restoredFrom': 'Restored from: {dir}/ (the files of that change are as they were before it)',
  'result.rollbackIncomplete': 'WARNING: Rollback incomplete. Some files may not have been restored to their state before the install. Check these by hand:',
  'result.rolledBack': 'Everything was rolled back.',
  'result.nothingWritten': 'Nothing was written.',
  'result.approvalMismatch': 'The blueprint or project changed after the preview. Run plan again and review the preview.',
  'result.noProblems': 'No problems found.',

  // Recipe titles and summaries: each equals its recipes/<id>/recipe.json (a test checks it).
  'recipe.auto-format.title': 'Auto-format',
  'recipe.auto-format.summary': "Right after a file is written or edited, formats it with the project's own formatter.",
  'recipe.bash-confirm.title': 'Dangerous command check',
  'recipe.bash-confirm.summary': 'Asks before a Bash command that deletes files recursively or by force, discards or rewrites git history, pushes to a remote, publishes a package, deploys, or drops data.',
  'recipe.env-guard.title': 'Secret-file Bash check',
  'recipe.env-guard.summary': 'Asks before running a Bash command that mentions a secret env file (.env, .env.*, .envrc) and is not already blocked by the deny rules.',
  'recipe.lint-feedback.title': 'Lint feedback',
  'recipe.lint-feedback.summary': "Right after a file is written or edited, runs the project's linter on it and tells Claude about any problems so it fixes them.",
  'recipe.output-check.title': 'Output check',
  'recipe.output-check.summary': 'When a role finishes, checks that every checklist item is done and sends it back to work if not.',
  'recipe.protect-paths.title': 'Protected paths',
  'recipe.protect-paths.summary': 'Asks before Claude writes or edits a protected path, such as a lockfile or a migration.',
});

// A placeholder: `{` + a name + `}`. Anything else in braces is plain text.
const PLACEHOLDER = /\{([A-Za-z][A-Za-z0-9_]*)\}/g;

/**
 * The placeholder names a template uses, sorted and without repeats (the parity test compares them per key).
 * @param {string} template
 * @returns {string[]}
 */
export function placeholdersOf(template) {
  return [...new Set([...template.matchAll(PLACEHOLDER)].map((m) => m[1]))].sort();
}

/**
 * Reads a catalog file: a JSON object of string values. A missing, unreadable or malformed file is an empty catalog,
 * and values that are not strings are dropped. Never throws.
 * Why: the Korean catalog only changes the language of the output; a broken copy of it must never stop a plan or an
 * apply, so the lookup falls back to English instead.
 * @param {URL | string} file
 * @returns {Record<string, string>}
 */
export function readCatalog(file) {
  try {
    const raw = JSON.parse(readFileSync(file, 'utf8'));
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return {};
    /** @type {Record<string, string>} */
    const out = {};
    for (const [key, value] of Object.entries(raw)) if (typeof value === 'string') out[key] = value;
    return out;
  } catch {
    return {};
  }
}

/** Where the Korean catalog lives: `locales/ko.json` at the plugin root, found from this module, not from the cwd. */
export const KO_CATALOG_URL = new URL('../../locales/ko.json', import.meta.url);

/** @type {Record<string, string> | null} the Korean catalog, read on the first Korean lookup and kept */
let koCatalog = null;

/** @returns {Record<string, string>} */
function koMessages() {
  if (koCatalog === null) koCatalog = readCatalog(KO_CATALOG_URL);
  return koCatalog;
}

/**
 * Fills the placeholders of a template in one pass: a value that itself contains `{x}` is inserted as it is, never
 * expanded again. A MessageRef value is rendered in the same language first. A placeholder without a value stays as
 * written (the parity and output tests catch that).
 * @param {Lang | string} lang
 * @param {string} template
 * @param {MessageParams} params
 * @returns {string}
 */
function fill(lang, template, params) {
  return template.replace(PLACEHOLDER, (whole, name) => {
    if (!Object.hasOwn(params, name)) return whole;
    const value = params[name];
    return typeof value === 'object' && value !== null ? t(lang, value.key, value.params) : String(value);
  });
}

/**
 * Whether the English catalog has the key.
 * @param {string} key
 * @returns {boolean}
 */
export const hasMessage = (key) => Object.hasOwn(EN, key);

/**
 * The text of a message in the given language. A key that is not in the English catalog throws: it is a programming
 * error, and the tests run every key the code uses. A key the Korean catalog lacks falls back to English.
 * @param {Lang | string} lang `en` or `ko`; any other value prints English
 * @param {string} key
 * @param {MessageParams} [params]
 * @returns {string}
 */
export function t(lang, key, params = {}) {
  if (!hasMessage(key)) throw new Error(`Unknown message key: ${key}`);
  const english = EN[key];
  const template = lang === 'ko' ? (koMessages()[key] ?? english) : english;
  return fill(lang, template, params);
}

/**
 * A message to put inside another message as a placeholder value (see MessageRef).
 * @param {string} key
 * @param {MessageParams} [params]
 * @returns {MessageRef}
 */
export const ref = (key, params) => (params === undefined ? { key } : { key, params });

/**
 * Attaches the catalog key and parameters to an issue as non-enumerable properties.
 * Why non-enumerable: `JSON.stringify` (the `--json` output of plan and validate, the status report) and every
 * comparison of issue objects see exactly the fields an issue had before it had a key, so JSON output and the English
 * text stay byte-identical; human output reads `issue.key` and `issue.params` (formatIssues). A plain spread copy drops
 * them, so copies go through copyIssue.
 * @template {object} T
 * @param {T} target
 * @param {string} key
 * @param {MessageParams | undefined} params
 * @returns {T}
 */
function attachKey(target, key, params) {
  Object.defineProperty(target, 'key', { value: key, enumerable: false, writable: true, configurable: true });
  if (params !== undefined) Object.defineProperty(target, 'params', { value: params, enumerable: false, writable: true, configurable: true });
  return target;
}

/**
 * Makes an issue from a catalog key: `message` is the English text, `key` and `params` (non-enumerable) let human
 * output print it in the chosen language. The fields come in this order: level, code, message, then path when given.
 * A key the catalog does not have throws (a programming error; the tests make every issue the code can make).
 * @param {'error' | 'warning'} level
 * @param {string} code
 * @param {string} key
 * @param {MessageParams} [params]
 * @param {string} [path]
 * @returns {Issue}
 */
export function issue(level, code, key, params, path) {
  const message = t('en', key, params);
  return attachKey(path === undefined ? { level, code, message } : { level, code, message, path }, key, params);
}

/**
 * The same as `issue`, for an issue at a path, with the fields in the order level, code, path, message.
 * Why two orders: each place that reports issues keeps the field order it always had, so the JSON output (`validate
 * --json`, `plan --json`, status) is byte-identical to before; the argument order matches the field order.
 * @param {'error' | 'warning'} level
 * @param {string} code
 * @param {string} path
 * @param {string} key
 * @param {MessageParams} [params]
 * @returns {Issue}
 */
export function issueAt(level, code, path, key, params) {
  const message = t('en', key, params);
  return attachKey({ level, code, path, message }, key, params);
}

/**
 * A copy of an issue with some fields changed (a pair label on its path, an error turned into a warning), keeping its
 * catalog key and parameters. Fields keep their order; a new field comes last.
 * @param {Issue} source
 * @param {Partial<Issue>} changes
 * @returns {Issue}
 */
export function copyIssue(source, changes) {
  const copy = { ...source, ...changes };
  return typeof source.key === 'string' ? attachKey(copy, source.key, source.params) : copy;
}

/**
 * An issue as a placeholder value of another message: a reference to its catalog text when it has a known key (so it is
 * printed in the language of the message around it), else its English message.
 * @param {Issue} source
 * @returns {MessageRef | string}
 */
export const refOf = (source) => (typeof source.key === 'string' && hasMessage(source.key) ? ref(source.key, source.params) : source.message);

/**
 * The title or summary of a recipe in the given language. English is the recipe's own text (recipe.json); another
 * language uses the catalog when it has the recipe (`recipe.<id>.title` / `.summary`), else the recipe's own text too.
 * Why: a recipe the catalogs do not know yet (or a test stand-in) still previews, in English.
 * @param {Lang | string} lang
 * @param {import('./types.mjs').Recipe} recipe
 * @param {'title' | 'summary'} field
 * @returns {string}
 */
export function recipeText(lang, recipe, field) {
  const key = `recipe.${recipe.id}.${field}`;
  return lang !== 'en' && hasMessage(key) ? t(lang, key) : recipe[field];
}

/**
 * The words of a harness kind (`execution`, `planning`, `unknown`); any other value, which only a hand-edited install
 * record can hold, is shown as it is.
 * @param {Lang | string} lang
 * @param {string} kind
 * @returns {string}
 */
export function kindText(lang, kind) {
  const key = `kind.${kind}`;
  return hasMessage(key) ? t(lang, key) : kind;
}

/**
 * The words of a harness kind as a placeholder value of an issue message: a reference to `kind.<kind>` for a known kind,
 * else the value as it is (the same rule as kindText).
 * @param {string} kind
 * @returns {MessageRef | string}
 */
export const kindRef = (kind) => (hasMessage(`kind.${kind}`) ? ref(`kind.${kind}`) : kind);

/**
 * The reason fields of a plan entry: `reason` is the English text (what `plan --json`, apply's PLAN_CONFLICT issue and
 * the tests read), `reasonKey` and `reasonParams` let the preview print it in the chosen language.
 * @param {string} key
 * @param {MessageParams} [params]
 * @returns {{ reason: string, reasonKey: string, reasonParams?: MessageParams }}
 */
export function reasonOf(key, params) {
  return params === undefined
    ? { reason: t('en', key), reasonKey: key }
    : { reason: t('en', key, params), reasonKey: key, reasonParams: params };
}
