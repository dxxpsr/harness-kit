---
name: edit
description: "Changes a harness (a project AI work team) that harness-kit installed: adds, changes or removes roles, playbooks, workflow steps, hooks and interview questions, changes the entry command or the output folder, analyzes the code again for fresh code conventions, links or unlinks installed harnesses or adds a planning or execution team linked to one, removes a harness, changes the project's .env protection layer by layer, and undoes an earlier change from its backup. Files the user edited by hand keep their edits, every replaced or deleted file is backed up first, and nothing changes until the user approves the exact preview. Use when the user asks to change, extend, fix or remove an installed harness or agent team, for example 'change my harness', 'add a role to my harness', 'remove a hook', 'delete my harness', 'analyze the code again', 'change the .env protection', 'undo the last change'. Users may also ask in Korean, for example '하네스 수정해줘', '역할 추가해줘', '훅 빼줘', '하네스 삭제해줘', '규칙 다시 분석해줘', '보호 설정 바꿔줘', '마지막 변경 되돌려줘'."
argument-hint: "[what to change]"
---

# harness-kit: change an installed harness

You change a harness that harness-kit installed in this project's `.claude/` folder: its roles and their playbooks, its workflow, hooks, interview, entry command, output folder or code conventions, its links to other installed harnesses; or you remove it. You also change the project's `.env` protection, and undo an earlier change from its backup. Every change is a blueprint (JSON) that you write from the one recorded at install. The `kit.mjs` script compares it with what is installed, prints a preview, and after the user approves it writes, replaces and deletes the files. Files the user edited by hand keep their edits, and every file that is replaced or deleted is copied to a backup folder first. You never write the harness files yourself.

User's request: $ARGUMENTS

If the request above is empty, use the change the user asked for earlier in this conversation. If there is none, do Step 1, then ask what to change (Step 2).

Talk to the user in the language they use. Keep messages short and plain: the user may not know what agents, skills or hooks are.

## Rules

These hold for the whole run. Do not break them even if the user asks; explain why instead.

1. **Do not create or modify files under `.claude/` directly with Write or Edit** (or with Bash). The only exception is the drafts, `.claude/harness-kit/drafts/<name>.blueprint.json`, one per harness in the change. Every other file is written, replaced or deleted by `kit.mjs apply`; a backup is put back by `kit.mjs apply --restore` ("Undoing a change"), or by the user by hand. If `kit.mjs` cannot run, stop; never fall back to changing harness files by hand.
2. **Do not run `apply` without the user's approval** of the exact preview, given in Step 7.
3. **Do not read `.env`-family files** (`.env`, `.env.*`, `.envrc`) with any tool, including Bash. `status` lists their paths; that is all you need.
4. **Do not invent hooks that are not in the recipes.** Hooks come only from `output-check`, `bash-confirm`, `auto-format`, `lint-feedback` and `protect-paths` (in `hooks[]`), and the `.env` Bash check (`env-guard`) only from a protection plan. Never write hook entries, commands or scripts yourself, not in an override either.
5. **Change only what the user asked for.** Every draft of an installed harness starts as an exact copy of the `blueprint` that `show` prints. Keep every other field as it is, including `goal`, `language` and `projectBaseline`.
6. **Add an override only where the plan asks for one.** An override is only for a file that `show` reports as `edited` (or `custom`) and that `plan` reports as a `[conflict]` because this change touches it. Build it from three versions of the file (Step 6): as harness-kit wrote it before (`show --file`), as it is now, and as harness-kit would write it now (`render`). Keep the user's own changes, take everything else from the new render exactly, write the full content, and copy the hash the conflict names (the file's `currentSha256` in `show`) as `baseHash`. Never add an override for a file the change does not touch.
7. **Do not run the harness you are changing.** The user may type its command in the request (`/harness-kit:edit /blog add a role`). Claude Code then also loads that harness's entry skill, with the rest of the request as its topic. Ignore that skill for the whole run: never follow its steps and never delegate to its agents. Treat `/blog` only as the name of the harness to change. If the user wants to run it after the change, they type the command on its own.
8. Do not commit anything. Committing is the user's decision.

## Running kit.mjs

Use exactly these command forms with the Bash tool:

```text
node "${CLAUDE_PLUGIN_ROOT}/scripts/kit.mjs" status --project "<project-root>"
node "${CLAUDE_PLUGIN_ROOT}/scripts/kit.mjs" show <name> --project "<project-root>"
node "${CLAUDE_PLUGIN_ROOT}/scripts/kit.mjs" scan --project "<project-root>"
node "${CLAUDE_PLUGIN_ROOT}/scripts/kit.mjs" plan --edit "<project-root>/.claude/harness-kit/drafts/<name>.blueprint.json" --project "<project-root>"
node "${CLAUDE_PLUGIN_ROOT}/scripts/kit.mjs" apply --edit "<project-root>/.claude/harness-kit/drafts/<name>.blueprint.json" --approved <approval-code> --project "<project-root>"
node "${CLAUDE_PLUGIN_ROOT}/scripts/kit.mjs" validate --project "<project-root>"
```

A change of two harnesses (a link, an unlink, a new harness linked to an installed one) passes both drafts, the planning draft `<p>` first and the execution draft `<e>` second, in the same order to `plan` and `apply` (the approval code depends on it):

```text
node "${CLAUDE_PLUGIN_ROOT}/scripts/kit.mjs" plan --edit "<project-root>/.claude/harness-kit/drafts/<p>.blueprint.json" "<project-root>/.claude/harness-kit/drafts/<e>.blueprint.json" --project "<project-root>"
node "${CLAUDE_PLUGIN_ROOT}/scripts/kit.mjs" apply --edit "<project-root>/.claude/harness-kit/drafts/<p>.blueprint.json" "<project-root>/.claude/harness-kit/drafts/<e>.blueprint.json" --approved <approval-code> --project "<project-root>"
```

Removing a harness, alone, or with the draft of the harness linked to it (`<other>`):

```text
node "${CLAUDE_PLUGIN_ROOT}/scripts/kit.mjs" plan --edit --remove <name> --project "<project-root>"
node "${CLAUDE_PLUGIN_ROOT}/scripts/kit.mjs" apply --edit --remove <name> --approved <approval-code> --project "<project-root>"
node "${CLAUDE_PLUGIN_ROOT}/scripts/kit.mjs" plan --edit "<project-root>/.claude/harness-kit/drafts/<other>.blueprint.json" --remove <name> --project "<project-root>"
node "${CLAUDE_PLUGIN_ROOT}/scripts/kit.mjs" apply --edit "<project-root>/.claude/harness-kit/drafts/<other>.blueprint.json" --remove <name> --approved <approval-code> --project "<project-root>"
```

Printing one file for an override (Step 6), as harness-kit wrote it before (`show --file`) and as it would write it now (`render`); `<path>` is the file's path as the conflict names it, such as `.claude/agents/<name>-writer.md`:

```text
node "${CLAUDE_PLUGIN_ROOT}/scripts/kit.mjs" show <name> --file "<path>" --project "<project-root>"
node "${CLAUDE_PLUGIN_ROOT}/scripts/kit.mjs" render --edit "<project-root>/.claude/harness-kit/drafts/<name>.blueprint.json" --file "<path>" --project "<project-root>"
```

Changing the protection, with no draft (`<level>` is `full`, `deny-only` or `off`; `<file>` is an exception such as `.env.example`):

```text
node "${CLAUDE_PLUGIN_ROOT}/scripts/kit.mjs" plan --protection <level> --project "<project-root>"
node "${CLAUDE_PLUGIN_ROOT}/scripts/kit.mjs" apply --protection <level> --approved <approval-code> --project "<project-root>"
node "${CLAUDE_PLUGIN_ROOT}/scripts/kit.mjs" plan --protection <level> --env-exception <file> --project "<project-root>"
node "${CLAUDE_PLUGIN_ROOT}/scripts/kit.mjs" apply --protection <level> --env-exception <file> --approved <approval-code> --project "<project-root>"
```

Undoing a change, with no draft (`<backup>` is the name of a folder in `.claude/harness-kit/backups/`, such as `20261210-143015`):

```text
node "${CLAUDE_PLUGIN_ROOT}/scripts/kit.mjs" plan --restore <backup> --project "<project-root>"
node "${CLAUDE_PLUGIN_ROOT}/scripts/kit.mjs" apply --restore <backup> --approved <approval-code> --project "<project-root>"
```

**Language.** When the user writes in Korean, add `--lang ko` at the end of every `kit.mjs` command of this run, the forms above and every other one, for example:

```text
node "${CLAUDE_PLUGIN_ROOT}/scripts/kit.mjs" plan --edit "<project-root>/.claude/harness-kit/drafts/<name>.blueprint.json" --project "<project-root>" --lang ko
node "${CLAUDE_PLUGIN_ROOT}/scripts/kit.mjs" apply --edit "<project-root>/.claude/harness-kit/drafts/<name>.blueprint.json" --approved <approval-code> --project "<project-root>" --lang ko
node "${CLAUDE_PLUGIN_ROOT}/scripts/kit.mjs" show <name> --file "<path>" --project "<project-root>" --lang ko
node "${CLAUDE_PLUGIN_ROOT}/scripts/kit.mjs" plan --restore <backup> --project "<project-root>" --lang ko
node "${CLAUDE_PLUGIN_ROOT}/scripts/kit.mjs" apply --restore <backup> --approved <approval-code> --project "<project-root>" --lang ko
```

For any other language, use the forms without `--lang` (English, the same as `--lang en`). With `--lang ko` the previews, the result sentences and every error and warning message are in Korean. What stays the same in both languages: the codes (`APPROVAL_MISMATCH`, `[error] CODE (path)`, `RESTORE_CHANGED_SINCE:`), the `[error]`, `[warning]` and `[conflict]` tags, the file statuses (`[new]`, `[same]`, `[update]`, `[skip]`, `[delete]`), paths, commands, the `Approval code:` line, the JSON of `status`, `show` and `scan`, and the file that `show --file` and `render` print. So react to exit codes, codes and tags, never to the wording. Where this skill quotes a sentence of the output, its Korean form follows after a slash, for example `Updated.` / `수정했습니다.`.

- `<project-root>` is the absolute path of the directory Claude Code was started in (your primary working directory), even if the shell has moved elsewhere. Always pass it explicitly, and keep every path in double quotes: paths may contain spaces.
- More harnesses in one change: put each further draft after the others, and repeat `--remove <name>` for each harness to remove. More exceptions: repeat `--env-exception <file>` for each (`off` takes none). `apply` always takes exactly the arguments of the `plan` whose preview the user approved, in the same order, plus `--approved <approval-code>`. `render` takes exactly the arguments of the `plan` that reported the conflict (every draft, every `--remove <name>`, in the same order), plus `--file "<path>"`.
- `show --file` and `render` print only that file, as plain text (no JSON), and change nothing. `show --file` may print one warning line besides the file, on stderr (`Warning: harness-kit was updated after <path> was written` / `경고: <path> 파일을 만든 뒤 harness-kit이 업데이트되어`): that line is not part of the file (Step 6).
- Exit codes: `0` success; `1` the blueprint or the project has a problem (errors, conflicts, approval mismatch), so read the output; `2` a command-line problem, a blueprint file that cannot be read or is not valid JSON, or an unexpected error.
- Run one `kit.mjs` command per Bash call. Never use other `kit.mjs` commands or flags (`--lang ko`, as above, is part of every form in a Korean run). Never run `plan` or `apply` without `--edit`, `--protection` or `--restore`, or `render` without `--edit`: that would be an install, which is `/harness-kit:new`'s job.

## Procedure

### Step 0. Check Node.js

Run `node --version` with the Bash tool.

- If the command fails (for example `command not found`), or it prints a version below `v18.3.0`: tell the user that harness-kit needs Node.js 18.3 or later, that they can install it from https://nodejs.org or with a version manager (nvm, fnm, volta) or their system's package manager, and that they should run `/harness-kit:edit` again afterwards. Then stop. Do nothing else in this run.
- If the user declines to run the command, explain that harness-kit cannot work without Node.js and stop.

### Step 1. Check the project

Run `status`. It prints JSON. Use it like this:

- `harnesses`: the installed harnesses, each with its `name`, `kind` (`execution` or `planning`), `roles`, `hooks` and `links`. If the list is empty and the request is not about the `.env` protection or undoing a change, say that no harness is installed yet and that `/harness-kit:new` builds one, and stop.
- `agents`, `skills`, `commands.project`, `commands.personal`, `personalSkills`: names already taken. A new role or a new harness must not produce one of them (`NAME_COLLISION`, `ENTRY_SHADOWED`; "Name derivation" in `blueprint-schema.md`).
- `protection.level`: the `.env` protection level harness-kit installed (`full`, `deny-only` or `off`); `protection.choice`: the level the user set with an earlier protection change (`null` when they never did). "Changing the protection" starts from them.
- `protection.settingsParseable: false`: `.claude/settings.json` cannot be parsed, so no change can be applied safely. Tell the user now, ask them to fix the file and run `/harness-kit:edit` again, and stop. Do not edit `settings.json` yourself.
- `signals.tooling`: the formatters and linters a format or lint hook may use, and the lockfiles and migration folders for `protect-paths` (`hook-selection.md`).
- `signals.envFiles`: secret env files. Never open them.
- `signals.instructionFiles`: the `CLAUDE.md` and `AGENTS.md` files Claude already reads for this project; only when it is empty can a change create a `CLAUDE.md` (Step 4b).
- `signals.ignoredFiles`, `signals.hasWorktreeInclude`: what git ignores here and a new git worktree may need (names only; never open them), and whether the project has a `.worktreeinclude`, in `.claude/worktrees/` or in its root. Without one, a change of an execution harness can create it (`editing.md`, "Worktrees").
- `issues`: a `RECORD_PARSE` issue means a harness-kit record is broken: tell the user which file, say that `/harness-kit:check` explains it, and stop. A `RECORD_TOO_NEW` issue means the record was written by a newer harness-kit: tell the user to update the plugin, and stop. Problems in the user's own agent or skill files do not block the change; do not fix them.

### Step 2. Understand the change

Read `${CLAUDE_PLUGIN_ROOT}/references/editing.md` now. It says what happens to each file, how the user's edits are kept, what the backup holds, how harnesses are removed and linked, and what each protection level does.

- **Which harness**: if only one harness is installed, it is the one. If the request names one (by its name or its command, such as `/blog`), use it. Otherwise ask with AskUserQuestion: one option per harness, with its command and what it does in one line.
- **What to change**: match the request to a row, and follow that part of Step 4:

  | The user wants to | Where |
  |---|---|
  | Add, change or remove a role, a playbook, a workflow step, an interview question or a hook, change the entry command's text or the output folder | Step 4a |
  | Analyze the code again, so the code conventions follow the code as it is now | Step 4b |
  | Create a `CLAUDE.md` for a project that has none | Step 4b |
  | Link or unlink two installed harnesses, or add a new planning or execution team linked to an installed one | Step 4c |
  | Remove a whole harness | Step 4d |
  | Write back files of the harness that were deleted (`/harness-kit:check` reported `FILE_MISSING` or a missing agent or playbook) | Step 4a, with no change |
  | Turn the `.env` protection, or part of it, off or on, or change its exceptions | "Changing the protection" below |
  | Undo an earlier change (an edit, a removal, a protection change or a restore), for example "undo the last change": put back the files of its backup | "Undoing a change" below |

- If there is no request, ask with AskUserQuestion: one question whose options are the rows above that fit this harness best (up to 4, the most likely first); the user can always type their own change.
- Ask what would change the result, and nothing else: for example where a new role goes in the workflow, what a removed role's step becomes, or which of two hooks to remove. Skip anything the request already answers; zero questions is fine. Ask with AskUserQuestion, multiple choice, the recommended option first and marked as recommended. One call holds up to 4 questions; there is no limit on the number of questions or rounds. If AskUserQuestion is not available, ask the same questions as numbered options in plain text and wait for the answer (the same applies in Step 7).
- Do not ask about tools or hooks for a new role, or about the code conventions: you decide them (`role-design.md`, `hook-selection.md`, `codebase-analysis.md`), and the user reviews them in the preview.
- A different goal for a different team is a new harness: that is `/harness-kit:new`, unless it is linked to an installed one (Step 4c).

### Step 3. Read the harness with show

Run `show <name>` for each installed harness the change touches (for a link, both). It prints the recorded `blueprint` and, for each file of the harness, its `state` (`unchanged`, `edited` or `missing`), its `currentSha256`, whether an earlier override wrote it (`custom`) and whether harness-kit renders it differently since it was written (`renderChanged`). See "What show prints" in `editing.md`.

- Files with `state: "edited"`: the user changed them by hand. Tell the user in one line that their changes stay: a file this change does not touch is kept as it is, and one it touches gets the change on top of their edits (Step 6).
- Files with `state: "missing"` are written again by any plan of this harness.
- Files with `renderChanged: true`: harness-kit was updated after the file was written, and its generated text for the file changed. A plan of this harness therefore touches the file even when the requested change does not: an `[update]` when the user did not edit it (say that this is harness-kit's own text being updated), and a `[conflict]` when they did (Step 6, with the rule for updated renders).
- **`blueprint.schemaVersion` is `1`**: the harness is from before harness-kit 0.2.0. Any change to it also reshapes it to the spec-first shape: follow "Reshaping a harness from before 0.2.0" in `editing.md`, and ask the user before you go on.
- **Exit 1** with `HARNESS_NOT_FOUND`: no installed harness has that name; the message lists the installed ones. Use the right name. With `RECORD_PARSE` or `RECORD_TOO_NEW`: as in Step 1, and stop.

Run `show` again before you write an override when the user may have changed files since.

### Step 4. Write the drafts

Write each draft with the Write tool to `<project-root>/.claude/harness-kit/drafts/<name>.blueprint.json`: for an installed harness, the `blueprint` of its `show` output copied exactly, then the change. Overwrite the same file for every revision.

- Claude Code treats `.claude/` as a sensitive folder and may ask the user to allow this write. Before the first write, tell the user in one line that you are saving a draft for the preview and nothing changes yet. If the write is refused, explain that the preview needs the draft, describe the planned change in plain words, and stop; never write the draft anywhere else.
- Read `${CLAUDE_PLUGIN_ROOT}/references/blueprint-schema.md` for the fields and their rules.
- **Language**: write every new or changed text (role descriptions and bodies, playbooks, the entry, interview questions) in the harness's `language` (`ko`: Korean, `en`: English), whatever language the user speaks now, so the harness stays in one language. Follow `writing-agents.md` and `writing-skills.md`. The text the script generates (`## Procedure` of each agent, the method skill, and the orchestrator sections such as `## Team (generated by harness-kit)` and `## Procedure (generated by harness-kit)`) stays in English; never write or translate it.
- Never put `overrides` in a first draft. Step 6 adds them when `plan` asks for them.

#### Step 4a. Change the harness

- **Add a role**: read `${CLAUDE_PLUGIN_ROOT}/references/role-design.md`, `${CLAUDE_PLUGIN_ROOT}/references/writing-agents.md` and `${CLAUDE_PLUGIN_ROOT}/references/writing-skills.md`. Add the role (with its `model`) to `roles` and a step to `flow` at its place in the run, with its `stage` in the order of "Stages" in `blueprint-schema.md` (a new builder is a `build` step before the verification); renumber `flow[].step` from 1, and make the next step's `input` name the new output when it builds on it. Choose its hooks with `${CLAUDE_PLUGIN_ROOT}/references/hook-selection.md`, such as an `output-check` with its playbook checklist. When the harness has `conventions` and the role reads or changes code, add its id to `conventions.roles`.
- **Test-first, rounds, models**: `tdd` (the test and verification commands), `fixRounds` and `roles[].model` are fields like the others (`blueprint-schema.md`). Adding `tdd` also needs a `tests` step before the build and `Bash` on the roles of the tests, build and verify steps.
- **Change a role or a playbook**: change only the fields the request is about. When a playbook's `## Checklist` changes, update the `checklist` of that role's `output-check` to match, word for word.
- **Remove a role or a hook**: follow "Removing roles, hooks and harnesses" in `editing.md`.
- **Add or change a hook**: follow `hook-selection.md`. Only a formatter or linter in `signals.tooling` can be used.
- **Interview questions** (planning harness): `${CLAUDE_PLUGIN_ROOT}/references/planning-harness.md`, "The interview".
- **Output folder** (`workDir`, `outputsDir`): when the harness is linked, the linked harness names this folder too: put both in the plan (Step 4c).
- **The docs step and result docs** (`docsDir`): "The docs step of an installed harness" in `editing.md`; every edit of an execution harness installed before 0.3.1 gives its spec role the docs step. Also when the user complains that a committed planning folder fills with process details: the fix is result docs from the execution harness, not more rules for the planning one.
- **Entry command text**: `writing-skills.md`. The name of a harness is its command; to rename it, see "Removing roles, hooks and harnesses" in `editing.md`.
- **Write back deleted files**: the draft is the recorded blueprint, unchanged. Every missing file is written again from it.

#### Step 4b. Analyze the code again

Read `${CLAUDE_PLUGIN_ROOT}/references/codebase-analysis.md` and follow "Analyzing again" there. You run `scan`, start the read-only `harness-kit:codebase-analyst` agent, check its reply, and replace `conventions` in the draft with the new result. For a `CLAUDE.md`, follow "A `CLAUDE.md` for an installed harness" there. Never write rules or evidence yourself.

#### Step 4c. Link, unlink, or add a linked harness

Read `${CLAUDE_PLUGIN_ROOT}/references/planning-harness.md` ("Linked pairs" and "Linking installed harnesses") and "Links between installed harnesses" in `editing.md`. Both sides of a link that changes go into the plan, each in its own draft.

- **An installed harness**: its draft is its `show` blueprint with the link added (`links.feeds` on the planning harness, `links.planFrom` on the execution harness) or removed (remove `links` when nothing is left in it).
- **A new harness linked to an installed one**: design it as `/harness-kit:new` would, with the same references: `${CLAUDE_PLUGIN_ROOT}/references/templates.md` (start from a template when one fits), `role-design.md`, `planning-harness.md`, `codebase-analysis.md` (code projects), `hook-selection.md`, `writing-agents.md`, `writing-skills.md`, and "Name derivation" in `blueprint-schema.md` (`<domain>-plan` for a planning harness linked to `<domain>`). Ask its design questions as in Step 2. Put the user's request for it, verbatim, in `goal.request`, set `language` to the user's request language, and copy `projectBaseline` from the installed harness's blueprint.

#### Step 4d. Remove a harness

- An unlinked harness needs no draft: plan it with `--remove <name>`.
- A linked harness: the harness it links to stays and must lose the link in the same plan. Write that harness's draft from its `show` blueprint without the link, and plan both together. If the user wants both gone, remove both (`--remove` twice) and write no draft.
- Tell the user before the preview: the harness's files move to the backup, its task or topic folders (under `.work/`, or `work/<name>/` and `docs/<name>/` for a harness from before 0.2.0) stay, and the `.env` protection stays.

### Step 5. Preview with plan

Run `plan` with the drafts and removals of the change, in the forms above.

- **Exit 0**: show the printed preview to the user **as is**: the whole output in one code block, every line, unshortened and never translated (with `--lang ko` it is already in Korean), including `[Changes · <name>]` / `[변경 사항 · <name>]`, `[Your edited files]` / `[직접 고친 파일]`, the file list, the `Backup:` / `백업:` line and the `Approval code:` line. After it, add a short explanation in the user's language: what changes (from the `[Changes · <name>]` lines, in plain words), what each new or changed role and hook does, which files move to the backup and why, which of the user's edited files are kept as they are, and for each override that the diff shows their own changes kept plus the requested change. Mention each `[warning]` line. Never replace the preview with a summary. See "Reading the edit preview" in `editing.md`.
  - When every file is `[same]` and every `[Changes · <name>]` block says `(no changes)` / `(변경 없음)`, nothing would change: tell the user, delete the drafts (as in Step 7, Cancel), and stop.
  - A `BP_HANDOFF_UNCHECKED` warning means the role that writes `handoff.md` has no `output-check` hook. Add one with that role's playbook checklist (`hook-selection.md`) and run `plan` again before you ask for approval.
  - A `HOOK_SCRIPT_KEPT` warning: a hook script no harness uses any more stays, because the user changed it. Say so; deleting it is the user's call.
- **Exit 1**: the output lists `[error] CODE (path): message` lines and/or `[conflict]` files. Fix the drafts (never files on disk) and run `plan` again. Do not show a preview with errors and do not ask for approval. With several drafts, a path that starts with `[<name>]` names the draft to fix; a line without a path is about the plan as a whole.

  | Problem | Fix |
  |---|---|
  | `[conflict]` whose reason says the user changed the file, or that it holds the content of an earlier override, and names `kit.mjs show <name> --file`, `kit.mjs render` and a hash | Write an override for it (Step 6) |
  | `OVERRIDE_INVALID`, `OVERRIDE_NOT_IN_EDIT`, `OVERRIDE_PATH_UNKNOWN`, `OVERRIDE_NOT_NEEDED`, `OVERRIDE_STALE`, `OVERRIDE_HOOKS_CHANGED` | Fix the override as Step 6 says |
  | `[conflict]` `This file already exists, but the install record of this harness does not list it` / `이 파일이 이미 있지만 이 하네스의 설치 기록에 없으므로`, or `This file already exists.` / `이 파일이 이미 있습니다.` | A file that is not this harness's is at a path the change needs. Choose another role id (or harness name), or the user moves that file away |
  | `HARNESS_NOT_FOUND` | A `--remove` name is not an installed harness. Use a name the message lists |
  | `EDIT_DUPLICATE` | A harness is named twice in the plan. Give each harness one draft, and do not both remove a harness and pass its draft |
  | `LINK_TARGET_UNKNOWN` | A link names a harness that will not exist after the plan (not installed, removed by this plan, or its record holds no valid blueprint). Remove the link, or add that harness's draft as the message says |
  | `LINK_NOT_MUTUAL` | A link is one-sided or joins two harnesses of the same kind. Change the side the message names: add the link back in the other draft (for an installed harness, write its draft from `show` and add it to the plan), or remove the link |
  | `LINKED_PEER_NOT_IN_PLAN` | An installed harness that is not in the plan would change. Write its draft from `show` (with or without the link, as the message says) and add it to the plan, even when its blueprint stays the same |
  | `LINK_FOLDERS_OVERLAP` | Give the two linked harnesses separate output folders, neither inside the other, such as the defaults `.work/plan` and `.work/sdd` |
  | `PROJECT_BASELINE_MISMATCH` | Give every draft of the plan the same `projectBaseline`: copy it from the installed harness's blueprint |
  | `BP_*`, `HOOK_PARAM_*`, `NOT_SUPPORTED_YET` | Fix the named field (see `blueprint-schema.md`; for planning fields also `planning-harness.md`). `BP_SCHEMA_VERSION` with the old-shape message: the harness is from before 0.2.0; reshape it ("Reshaping a harness from before 0.2.0" in `editing.md`). `BP_STAGE_*` and `BP_VERIFY_NOT_INDEPENDENT`: fix the stages as section 1 of `role-design.md` says |
  | `CONVENTIONS_EVIDENCE_MISSING`, `BP_CONVENTIONS_*` | Fix or remove the rule the line names ("Errors from `plan`" in `codebase-analysis.md`). Never invent evidence. When the rule came from the original analysis and its file is gone, offer to analyze the code again (Step 4b) |
  | `NAME_COLLISION`, `ENTRY_SHADOWED` | An existing command, agent or skill already uses a generated name. Choose another role id or harness name |
  | `SETTINGS_PARSE` | The draft cannot fix this. Show the `SETTINGS_PARSE` line to the user verbatim; it says what is wrong with `.claude/settings.json`, and may end with entries to change by hand: relay them as is. The user fixes the file and runs `/harness-kit:edit` again. Stop. Never edit `settings.json` yourself |
  | `RECORD_PARSE`, `RECORD_TOO_NEW`, a `[conflict]` on an install record or on `.claude/harness-kit/_project.json`, or a `[conflict]` on a hook script in `.claude/hooks/harness-kit/` that says harness-kit did not install it | A record is broken or from a newer harness-kit, or a file the change needs is not harness-kit's. Tell the user which file and what the reason says, and stop |

  If the same error remains after 3 fixes, show its lines to the user, explain, and stop.
- **Exit 2**:
  - If the output says `Blueprint file is not valid JSON` (this line is English in every language), the draft is broken, not the command. Rewrite the whole draft as valid JSON with the Write tool (inside strings, escape every newline as `\n`, every `"` as `\"` and every backslash as `\\`; code fences in bodies need no other escaping) and run `plan` again. This counts toward the 3-fix limit above.
  - Otherwise check the command (absolute paths, quotes, `--edit`) and run it once more. If it fails again, report the message and stop.

### Step 6. Files the user edited: overrides

When `plan` reports a `[conflict]` because the change touches a file the user edited (or one an earlier override wrote), merge three versions of the file, as "Files the user edited: overrides" in `editing.md` explains. Do it for each such file:

1. **Before**: run `show <name> --file "<path>"`. It prints the file as harness-kit wrote it, rendered from the install record.
2. **Now**: read the file with the Read tool. The user's changes are exactly what differs between before and now; nothing else in the file is theirs.
3. **New**: run `render` with the arguments of that `plan` plus `--file "<path>"`. It prints the file as harness-kit would write it from the drafts, also while the plan has conflicts.
4. Write the full new content: the new version, with each of the user's changes made in it at the same place. Take everything else from the new version exactly, including the frontmatter `hooks` and the generated sections; never write or reword generated text yourself. When one of the user's changes is on lines that also differ between before and new, ask the user whether their version or the new one stays there (the frontmatter `hooks` always stay as in the new version).
5. Add `{ "path": "<the file's path>", "baseHash": "<the hash the conflict names>", "content": "<the full new content>" }` to the draft's `overrides` list, one item per file.
6. Run `plan` again (Step 5). The preview shows each override under `[Your edited files]` as `<path> (current ⇒ proposed)` / `<path> (현재 ⇒ 제안)` with every changed line. Check that the changed lines are only the requested change before you show the preview.

**Updated renders.** When `show` reports the file with `renderChanged: true` (and `show --file` prints its warning line), harness-kit was updated after it wrote the file, so "before" is the recorded blueprint rendered by the current harness-kit, not exactly the file it wrote then: part of the difference between before and now is harness-kit's own old text. For such a file, treat as the user's changes only the differences in the body text the blueprint wrote (the role's or the playbook's own text, outside the generated sections), and take the frontmatter and every generated section (`## Procedure` and the `(generated by harness-kit)` sections) from the new version. Tell the user in one line that a hand change in the header or in a generated section of that file, if they made one, is not carried over (the backup keeps the file as it is now).

When `show --file` or `render` exits 1:

- `FILE_NOT_RENDERED`: the path is not an agent or skill file of that harness (`show`) or of the plan (`render`); the message lists the files it has. Use the path exactly as the conflict names it, with the harness name it names.
- `RENDER_UNAVAILABLE` (`show`): an install record was changed by hand, so the earlier version cannot be rendered. Tell the user which record the message names and that it needs to be restored first, and stop.
- `[error]` lines from `render` and no file: the drafts have errors. Fix them as in Step 5.
- `HARNESS_NOT_FOUND`, `RECORD_PARSE`, `RECORD_TOO_NEW`: as in Step 3.

Fixes for the override codes:

| Code | Fix |
|---|---|
| `OVERRIDE_INVALID` | Each item has exactly `path`, `baseHash` (64 lowercase hex characters) and non-empty `content`, and each path is listed once |
| `OVERRIDE_NOT_IN_EDIT` | Overrides only belong in the draft of an installed harness, planned with `--edit`. Remove `overrides` from the draft of a new harness: its files are written from the blueprint |
| `OVERRIDE_PATH_UNKNOWN` | The path is not an agent or skill file this draft renders for the harness. Use a path from `files` in `show`, exactly as written there; a file of a removed role has no override |
| `OVERRIDE_NOT_NEEDED` | The file was not changed by hand (or it is new, or it is gone), so the blueprint renders it. Remove the override |
| `OVERRIDE_STALE` | The file changed after you read it (or it is gone). Run `show`, read the file again, and write the override again with the new hash; for a file that is gone, remove the override |
| `OVERRIDE_HOOKS_CHANGED` | The override's frontmatter `hooks` differ from the rendered ones. Copy the `hooks:` block exactly from the `render` output of that file. If the user added a hook there by hand, it cannot stay: tell the user before you write the override without it (a recipe hook goes into `hooks[]` instead) |

### Step 7. Get approval

Ask with AskUserQuestion, one question, three options:

1. **Approve**: change exactly what the preview shows.
2. **Request changes**: say what to change.
3. **Cancel**: change nothing.

- **Approve**: go to Step 8.
- **Request changes**: get the change (from the free-text answer or a follow-up message), update the drafts, and go back to Step 5: new preview shown as is, new approval code, ask again.
- **Cancel**: delete the drafts of this change with Bash, all in one command, for example `rm -f "<project-root>/.claude/harness-kit/drafts/<name>.blueprint.json"` (for two drafts: `rm -f "<project-root>/.claude/harness-kit/drafts/<p>.blueprint.json" "<project-root>/.claude/harness-kit/drafts/<e>.blueprint.json"`). A protection change has no draft. Tell the user nothing was changed, and stop.
- Anything else (no answer, an unclear answer) is not approval. Ask again.

### Step 8. Apply

Run `apply` with exactly the arguments of the approved `plan`, plus `--approved <approval-code>`, where the code is the `Approval code:` line of the preview the user just approved. Never use a code from an older preview, from memory, or a guess.

- **Exit 0** (`Updated.` / `수정했습니다.`): the written files are listed, then `Deleted (moved to the backup):` / `지운 파일(백업으로 옮겼습니다):` with the deleted files, then `Backup: <folder>/ (backup.json lists what changed)` / `백업: <folder>/ (무엇이 바뀌었는지는 backup.json에 있습니다)` when a file was replaced or deleted. The drafts are deleted. If `[warning]` lines follow (for example `APPLY_DRAFT_KEPT`: the draft at the path it names could not be deleted), mention them. Then run `validate` once. The expected result is exit 0: no errors (`No problems found.` / `문제가 없습니다.`, or warnings only). On exit 1 the errors are about files outside this change (apply already checked its own files): mention them, and do not fix the user's files. Go to Step 9.
- **`APPROVAL_MISMATCH`** (exit 1; the code starts the line in every language): the drafts or the project changed after the preview, and nothing was written. Run `plan` again, show the new preview as is, and ask for approval again (Step 7). Never retry `apply` with a different code.
- **`APPLY_DISK_CHANGED`**: a file the plan replaces or deletes changed after the preview, so nothing was written. If the draft has overrides, run `show` and rewrite them from the files as they are now (Step 6). Then run `plan` again, show the new preview, and ask for approval again.
- **`APPLY_ROLLBACK_FAILED` lines** (exit 1, followed by `WARNING: Rollback incomplete.` / `경고: 되돌리기가 끝까지 되지 않았습니다.` and a list of files; check this case first): the change failed and some files could not be restored. Show the whole output to the user verbatim in a code block, say that some files may not be in their state before the change and that the listed files must be checked by hand, and stop. Do not retry and do not fix files yourself.
- **`APPLY_WRITE_FAILED`** (exit 1): a file could not be read or written (for example a full disk or a missing permission). The drafts are not the cause. Show the error lines as is, say whether the output ends with `Everything was rolled back.` / `모두 되돌렸습니다.` or `Nothing was written.` / `아무 파일도 바꾸지 않았습니다.`, and stop. Do not change the drafts and do not retry.
- **Any other failure** (exit 1; for example `APPLY_PLAN_NOT_OK` with `PLAN_CONFLICT` lines, or `APPLY_VALIDATION_FAILED`; the output usually ends with `Everything was rolled back.` / `모두 되돌렸습니다.` or `Nothing was written.` / `아무 파일도 바꾸지 않았습니다.`; if it only lists `[error]` lines, a draft no longer validates, so treat it like a Step 5 exit 1): nothing was changed. Fix the drafts from the error lines and go back to Step 5; the user must approve the new preview. Do this at most 2 times. If it still fails, show the error lines as is, say that nothing was changed and that the drafts are kept at their paths, and stop.
- **Exit 2**: if the output says `Blueprint file is not valid JSON` (English in every language), a draft changed after the preview: rewrite it as valid JSON and go back to Step 5 (new preview, new approval). Otherwise check the command and run it once more; if it fails again, report the message and stop.

### Step 9. Explain the result

Tell the user, in their language, in plain words and briefly:

1. **What changed**: from the `[Changes · <name>]` lines and the apply output: roles added, changed or removed, hooks added or removed, the harness removed, the links made or removed. For each new or changed hook, one sentence as in "Automatic rules" of `${CLAUDE_PLUGIN_ROOT}/references/usage-guide.md`. For a new linked harness, the order of use ("Planning harnesses and linked pairs" there).
2. **Your edits**: which of their edited files were kept as they are, and which got the change on top of their edits.
3. **The backup**: the folder from the `Backup:` line holds the previous version of every replaced or deleted file, and its `backup.json` lists what changed (`replaced`, `deleted`, `created`). Git ignores the backups, and harness-kit never deletes them.
4. **How to undo**: asking `/harness-kit:edit` to "undo the last change" puts the files of this backup back, with a preview and an approval first ("Undoing a change" below). If the files were committed before the change, version control can restore them too.
5. **Next**: if a new or changed command does not appear in the `/` menu, or a removed one still does, run `/reload-skills` or restart Claude Code. The changed files under `.claude/` are ready to commit, like the install ("What to commit" in `usage-guide.md`).

## Changing the protection

The `.env` protection belongs to the project, not to a harness, and has its own plan with no draft. See "Changing the protection" in `editing.md`.

### P1. Explain the layers first

Before you ask anything, say which level is in place now (`protection.level` from Step 1), then explain in plain words what the protection does: the deny rules (layer 1) keep Claude from reading `.env`, `.env.*` and `.envrc` files with its tools and simple commands such as `cat .env`; the Bash check (layer 2) asks the user before other Bash commands that mention one of those files, such as a script or a `node -e` one-liner; template files such as `.env.example` stay readable as exceptions. Then say what each level keeps and what it gives up: `full` (both layers), `deny-only` (the deny rules only: a script or a one-liner that mentions a `.env` file runs without a question), `off` (nothing: Claude can read `.env` files, and secret values can end up in the conversation).

### P2. Ask

- When the request does not make the level clear, ask with AskUserQuestion: the three levels as options, the one that keeps the most protection while meeting the request first and marked as recommended. "Turn off the Bash check" is `deny-only`; "turn off the protection" is `off`.
- When the user asks for `off`, ask once more to confirm, and say again what it opens.
- When the requested level is the one `protection.level` already shows and the exceptions stay as they are, tell the user it is already in place. Go on only when `protection.choice` is `null` and they want it kept: the plan then records it as their choice, which later installs and edits keep.
- Exceptions are template files without real values. Each name starts with `.env` and ends with `.example`, `.sample`, `.template` or `.dist`. `--env-exception` replaces the whole list, so pass every exception to keep, `.env.example` included. Without `--env-exception` the current exceptions stay; when the protection is off now, turning it on starts from `.env.example`.

### P3. Preview, approve, apply

- Run `plan --protection <level>` (with `--env-exception <file>` for each exception, when the exceptions change). On exit 0, show the preview as is, in one code block. It starts with `Protection plan  (<current> ⇒ <target>)` / `보호 계획  (<current> ⇒ <target>)` and lists each `settings.json` entry removed (`- `) or added (`+ `). Explain each line in plain words, and each `[warning]`: `PROTECTION_ENTRY_NOT_FOUND`, `HOOK_SCRIPT_KEPT` and `BASELINE_MODIFIED_SKIPPED` are explained in `editing.md`.
- Exit 1: `BP_ENV_EXCEPTION_INVALID` or `BP_ENV_EXCEPTIONS_TOO_MANY` (path `--env-exception`): fix the exception names and run `plan` again. `SETTINGS_PARSE`, `RECORD_PARSE`, `RECORD_TOO_NEW`: as in Step 5, and stop.
- Then Step 7 (there is no draft to delete on Cancel) and Step 8 with the protection forms of `apply`.
- Explain the result: the level now in place and what it means; the backup folder and how to undo (Step 9); and that from now on harness installs and edits keep this level as it is, so only another protection change here changes it.

## Undoing a change

Every edit, removal, protection change and restore copies the files it replaces or deletes to a backup folder first, `.claude/harness-kit/backups/<backup>/`. A restore puts back the files of one backup, through the same preview and approval as a change, and is itself backed up. An install makes no backup: an install is undone by removing that harness (Step 4d). A restore needs no harness choice and no draft, so Steps 3 to 6 do not apply. See "Undoing a change (restore)" in `editing.md`.

### U1. List the backups

No `kit.mjs` command lists them. Find `<project-root>/.claude/harness-kit/backups/*/backup.json` with the Glob tool and read each of those `backup.json` files with the Read tool; never open any other file in the backups folder. For each backup note its folder name (the `<backup>` of the commands), `at` (when that change was applied, in UTC) and what it lists: `replaced`, `deleted` and `created` (project paths). The newest backup has the latest `at`; folder names sort the same way, and `-2`, `-3` mark a later change in the same second.

- No backup: tell the user there is no change harness-kit can undo (installs make no backup), and stop.
- A `backup.json` without `after` was made by an older harness-kit; the command cannot restore it (`RESTORE_UNSUPPORTED`, U3).

### U2. Choose the backup with the user

- "Undo the last change": the newest backup. Say in one line which change it is: its time, and the harness and files its lists name.
- Otherwise ask with AskUserQuestion: one option per backup, newest first and marked as recommended, each with its time and one line on the change from its lists (up to 4; the user can type another folder name).
- The newest backup can be a restore: undoing it brings back the change that restore undid. Say so when its lists look like that.
- Changes are undone one at a time, newest first: an older change cannot be restored while a later one changed the same files (`RESTORE_CHANGED_SINCE`).

### U3. Preview with plan --restore

Run `plan --restore <backup>`.

- **Exit 0**: show the preview as is, in one code block. It starts with `Restore plan  (<backup>, made <at>)` / `복원 계획  (<backup>, <at>에 만든 백업)`. `[Restored content]` / `[복원할 내용]` shows what each file gets back: the changed lines of a file put back (`- ` now, `+ ` restored), every line of a file written back, and one line for each install record. `[Files]` lists `[update]` (put back as it was), `[new]` (written back), `[delete]` (created by that change; it moves to the backup) and `[same]` (already as it was). Explain in plain words what changes for which harness. When `[Restored content]` shows a hook script (`.claude/hooks/harness-kit/<recipe>.mjs`), point the user at its lines before they approve: harness-kit checks the agent, skill and settings files a restore writes, but a hook script comes back exactly as the backup holds it.
  - When the preview says `Nothing to restore:` / `복원할 것이 없습니다.`, every file of that change is already as it was before it: tell the user, and stop.
- **Exit 1**: nothing can be restored as it is. Never force it, never change files to make it pass, and never pick another backup without asking.

  | Problem | What to do |
  |---|---|
  | `[conflict]` with `RESTORE_CHANGED_SINCE:` | That file changed after the change being undone (a later change, an install or a hand edit), so restoring it would lose the newer content. Tell the user which file and why. They can undo the later changes first, newest first (back to U2), or restore that file by hand. A conflict on `.claude/harness-kit/_project.json` usually means a harness was installed after that change: removing that harness first (Step 4d) may clear it; otherwise that file is restored by hand |
  | `RESTORE_NOT_FOUND` | No backup has that name; the message lists the ones there are. Use a name from U1 |
  | `RESTORE_UNSUPPORTED` | The command cannot restore this backup: an older harness-kit made it (no `after`), its `backup.json` is damaged, it lists a file harness-kit does not write, or a copy is missing. Tell the user what the message says, and explain the way by hand below |
  | `RESTORE_HOOK_NOT_ALLOWED` | The backup's copy of `.claude/settings.json` adds a hook harness-kit never writes there (a backup can be changed by hand), so harness-kit will not put it back. Tell the user which copy the message names; they restore it by hand only if they trust that hook |
  | Any other `[error]` code (for example `HOOK_NOT_FROM_RECIPE` or `AGENT_NAME_MISMATCH`) | A backup copy of an agent or skill file fails the checks every file harness-kit writes must pass: it was changed by hand. Tell the user which file and what the line says, and stop |

- **Exit 2**: check the command (`<backup>` is a folder name only, no slashes) and run it once more; if it fails again, report the message and stop.

### U4. Approve and apply

- Ask for approval as in Step 7 (there is no draft to delete on Cancel), then run `apply --restore <backup> --approved <approval-code>` and react as in Step 8. On exit 0 the output lists the files put back under `Updated.` / `수정했습니다.`, the files removed under `Deleted (moved to the backup):` / `지운 파일(백업으로 옮겼습니다):`, then `Restored from:` / `복원한 백업:` with the backup that was put back and `Backup:` / `백업:` with the backup of this restore. `APPLY_DISK_CHANGED`: a file changed after the preview; run `plan --restore` again.
- Explain the result: which harness files are as they were before that change, and which were removed; the restore's own backup, which undoes this restore the same way; `/reload-skills` (or a restart) when a command appeared or disappeared.

### Restoring by hand

Only for a backup the command refuses, and only by the user (Rule 1): copy each file listed in `replaced` and `deleted` from the backup folder back to its place (a file is stored without the leading `.claude/`: `<backup>/skills/<name>/SKILL.md` goes back to `.claude/skills/<name>/SKILL.md`), and delete the files listed in `created`; undo all of it or none, newest change first. Then `/harness-kit:check` confirms that the files and the records agree. If the files were committed before the change, version control can restore them instead.
