# Editing installed harnesses

How `/harness-kit:edit` changes a harness that is already installed: what happens to each file, how files the user edited by hand keep their edits, what the backup holds and how a change is undone (restore), how a harness is removed, how installed harnesses are linked, what each protection level does, and what the output looks like in Korean. Read this in Step 2 of `/harness-kit:edit`. The blueprint fields and every error code are in `blueprint-schema.md` (the `overrides` field and "Edit plans").

## How an edit works

- The install record of each harness, `.claude/harness-kit/<name>.json`, keeps the blueprint the harness was built from. `kit.mjs show <name>` prints it, and `kit.mjs show <name> --file <path>` prints one of its files as harness-kit rendered it from that blueprint.
- An edit draft is the complete blueprint the harness should have after the change: the recorded blueprint with the requested change, and nothing else. It is not a list of changes.
- `plan --edit` renders every file of the harness again from the draft and compares each one with the record and with the file on disk. The preview shows the outcome file by file, and `apply --edit` writes exactly that after the user approves it.
- The script writes, keeps, replaces and deletes every file. You write only the drafts.
- The record keeps the harness's install time and its original request (`goal.request`), and gets the time of the edit (`updatedAt`).
- An edit that changes nothing writes nothing: every file is `[same]`.

## What show prints

`kit.mjs show <name>` prints one JSON object and changes nothing.

| Field | What it is |
|---|---|
| `name`, `kind` | The harness and its kind (`execution` or `planning`) |
| `links` | Its links: `{ "planFrom": "<planning harness>" }`, `{ "feeds": ["<execution harness>"] }`, or `null` |
| `createdAt`, `updatedAt` | When it was installed, and when it was last changed |
| `blueprint` | The recorded blueprint. Every edit draft starts from a copy of it |
| `files[]` | One item per file the harness owns: `path`, `kind` (`agent`, `playbook`, `entry`, `conventions`, `method` for the `<name>-sdd` skill, or `tool` for its helper script), `state`, `currentSha256`, `custom` and `renderChanged` |
| `files[].state` | `unchanged`: as harness-kit wrote it. `edited`: changed by hand since harness-kit wrote it. `missing`: deleted |
| `files[].currentSha256` | The hash of the file on disk now (`null` when it is missing). An override for the file uses it as `baseHash` |
| `files[].custom` | `true` when an earlier override wrote the file: it holds the user's content plus harness-kit's, not the plain render |
| `files[].renderChanged` | `true` when harness-kit was updated after it wrote the file and now renders the recorded blueprint differently: its generated text for the file changed. `false` otherwise, and for every file when the record cannot be rendered |

Run `show` again when the files may have changed since you last ran it, for example after the user edited one.

`kit.mjs show <name> --file <path>` prints only one agent or skill file of the harness, as plain text: the file as harness-kit renders it from the recorded blueprint (and, for a linked harness, the recorded blueprint of the harness it links to). For a file the user edited, that is what harness-kit wrote before, so it differs from the file on disk by exactly the user's changes. For a file an earlier override wrote, it is the render that override was made from. For a file with `renderChanged: true`, it is the recorded blueprint rendered by the harness-kit installed now, not exactly what was written then; `show --file` then prints one warning line on stderr (`Warning: harness-kit was updated after <path> was written, ...`), which is not part of the file, and stdout is still exactly the file. `kit.mjs render <drafts> --edit --file <path>`, with the drafts and `--remove` options of a plan, prints the same file as that plan renders it: what harness-kit would write now, never an override's content. Both are read-only; the next section uses them.

## What happens to each file

A change **touches** a file when the file harness-kit renders from the new blueprint differs from the one it rendered last time. Adding a role touches the entry skill (its generated sections) but no other role's files; changing a role's body touches only that role's agent file; adding a hook to a role touches that role's agent file; changing `tdd` or `fixRounds` touches the entry skill and the method skill. The preview lists every file with its status, so you never have to guess.

| The file | What the preview shows | What apply does |
|---|---|---|
| New in the harness (a new role, a new conventions skill), and nothing is at its path | `[new]` | Writes it |
| New in the harness, and another file not listed in the harness's record is already at its path | `[conflict]`: "This file already exists, but the install record of this harness does not list it" | Nothing, until the role id changes or the user moves that file away |
| Listed in the record, but deleted | `[new]`: "This file of the harness was missing, so it is written again." | Writes it from the blueprint |
| As harness-kit wrote it; the change does not touch it | `[same]` | Nothing |
| As harness-kit wrote it; the change touches it | `[update]` | Copies it to the backup, then writes the new version |
| Edited by hand; the change does not touch it | `[skip]`, and `<path>: kept as you edited it` under `[Your edited files]` | Nothing: the user's version stays |
| Edited by hand, or written by an earlier override; the change touches it | `[conflict]` whose reason names the file's current hash | Nothing, until the draft has an override for it (below) |
| Has an accepted override | `[update]`, and the line diff under `[Your edited files]` | Copies it to the backup, then writes the override's content |
| No longer in the harness (a removed role, removed conventions) | `[delete]`: "The harness no longer has this file, so it moves to the backup." (plus "the backup keeps your version" when the user edited it) | Copies it to the backup, then deletes it; a skill folder left empty goes too |
| No longer in the harness, and already deleted | No line | Drops it from the record |

## Files the user edited: overrides

A file the user changed by hand is never replaced from the blueprint. When a change touches such a file, `plan` stops with a `[conflict]` for it. The reason names the two commands below and the file's current hash. An override is a three-way merge of these versions of the file:

| Version | How to get it | What it is |
|---|---|---|
| Before | `kit.mjs show <name> --file <path>` | The file as harness-kit wrote it, rendered from the install record |
| Now | The Read tool | The file on disk, with the user's changes |
| New | `kit.mjs render <drafts> --edit --file <path>`, with every draft and `--remove` option of the plan | The file as harness-kit would write it from the drafts; it prints while the plan has conflicts too |

1. Get the three versions.
2. The user's changes are exactly what differs between before and now. Nothing else in the file is theirs, even text that looks hand-written.
3. Write the full new content: the new version, with each of the user's changes made in it at the same place (a line they added, changed or removed, a tool they added to the frontmatter). Everything else comes from the new version exactly as it is, including the frontmatter `hooks` (`OVERRIDE_HOOKS_CHANGED` otherwise) and the generated sections (`## Procedure`, `## Team (generated by harness-kit)` and the others). Never write or reword generated text yourself.
4. When one of the user's changes is on lines that also differ between before and new (the user reworded a workflow step that the change renumbers), the two cannot both be kept as they are: ask the user whether their version or the new one stays on those lines. The frontmatter `hooks` always stay as in the new version.
5. Add the file to the draft's `overrides` list: `{ "path": "<the file's path>", "baseHash": "<the hash the conflict reason names>", "content": "<the full new content>" }`. The hash is the file's `currentSha256` in `show`. In the JSON string, escape every newline as `\n`, every `"` as `\"` and every backslash as `\\`.
6. Run `plan --edit` again. The preview shows the file under `[Your edited files]` as `<path> (current ⇒ proposed)`, followed by every changed line: `- ` is a line of the current file, `+ ` a line of the proposed content, and `@@ line <n>` gives the line number in the current file where each block starts. The list is never shortened. Check that the changed lines are only the requested change.

**After a harness-kit update.** When `show` reports the file with `renderChanged: true`, "before" is the recorded blueprint rendered by the current harness-kit, while the file on disk still holds the text the older harness-kit generated. The difference between before and now is then the user's changes plus harness-kit's own changes to its generated text, and the two cannot be told apart there. So for such a file only differences in the body text the blueprint wrote (the role's or the playbook's own text, outside the generated sections) count as the user's changes; the frontmatter and every generated section (`## Procedure` and the `(generated by harness-kit)` sections) come from the new version. Tell the user that a hand change in those parts of the file, if they made one, is not carried over; the backup keeps the file as it was. The same update also makes a plan touch the files whose render changed even when the requested change does not: an unedited one becomes `[update]` (harness-kit's own text is renewed), an edited one a `[conflict]` that needs an override.

`show --file` and `render` stop with exit 1 and `FILE_NOT_RENDERED` for a path that is not an agent or skill file of the harness (or of the plan); the message lists the files it has. `show --file` stops with `RENDER_UNAVAILABLE` when an install record (of the harness, or of the harness it links to) was changed by hand so that it holds no valid blueprint: the earlier version cannot be rendered, and the record has to be restored first.

Rules:

- An override is only for a file of the harness that `show` reports as `edited` (or `custom`) and that the plan reports as a conflict for this change. Never add one for a file the change does not touch: that file is kept as the user edited it without any override.
- Hooks change only through the blueprint's `hooks[]`, never through an override: the `hooks:` block of an override is the one in the new version, whether the change adds, changes or removes a hook of the file or none. If the user added a hook to the file by hand, it cannot stay through an override: a recipe hook goes into `hooks[]` instead, and any other hook has to go. Tell the user before you write the override without it.
- `apply` writes an override only while the file still has the hash in `baseHash`. If the file changes after the preview, apply writes nothing (`APPROVAL_MISMATCH` or `APPLY_DISK_CHANGED`): run `show`, read the file again and write the override again.
- After the apply, the record knows the file holds the user's content (`custom: true` in `show`). `validate` does not report it as changed, and a later edit asks for an override again only when that edit touches the file.

## The docs step of an installed harness

From 0.3.1 every execution harness has the docs step (`blueprint-schema.md`, "The docs step"), and any edit of an execution harness installed before renders it. In that edit, give the role of the spec step the step in its texts as the templates do: a responsibility and an output line in its body, a line in its spec procedure that names the docs in the spec's `Docs` line, a `### Docs` procedure, its checklist items labelled by step and a `Docs: ...` item, copied into its `output-check` (`BP_DOCS_UNCHECKED` warns when that item is missing). Say in the preview explanation that `/<name>` now ends a finished task by updating the docs the spec names.

### The lessons step

From 0.4.0 every execution harness also has the lessons step (`blueprint-schema.md`, "The lessons step"), and any edit of an execution harness installed before renders it. It is the leader's, so no role text changes. Say in the preview explanation that `/<name>` may now ask, after its report and only when there is a reason, whether to add a line to the project's `CLAUDE.md`.

### Worktrees

From 0.5.0 every execution harness can run a task in a git worktree when the user asks (`blueprint-schema.md`, "Worktrees"), and any edit of an execution harness installed before renders it. No role text changes. When an entry body, a role or a playbook has worktree rules of its own (another folder, a switch of the session, copying `.work/` in and out), take them out in the same edit so the two do not contradict each other, and say so in the preview explanation. From 0.5.1 the worktrees are in `.claude/worktrees/` (0.5.0: `.worktrees/`) and `.claude/worktrees/.worktreeinclude` (or the one in the project root) is read; a worktree made with 0.5.0 is not found there, so finish or remove it before the edit. When `signals.hasWorktreeInclude` is false, also offer the list of files a worktree needs in that edit: put `worktreeInclude` in the draft as "Files a new worktree needs" in `blueprint-schema.md` says. The hook scripts `protect-paths`, `auto-format` and `lint-feedback` are updated in the same edit when the harness uses them.

### Adding result docs

When the user wants a committed document per finished feature (or asks to stop copying planning decisions into a committed folder by hand), add result docs in an edit:

1. In the draft from `kit.mjs show <name>`, add `"docsDir": "docs/feature"` (or the folder the user names; `blueprint-schema.md`, `docsDir`).
2. Give the role of the spec step the docs step in its texts as above, with the result doc format named in its `### Docs` procedure, as the `feature-development` template does (`hook-selection.md`; ten checklist items at most).
3. If the harness is linked to a planning harness, add the planning harness's blueprint to the plan unchanged: its procedure now names the result docs folder (`LINKED_PEER_NOT_IN_PLAN` otherwise).
4. If a planning entry body or playbook was changed by hand to copy decisions into a committed folder (such as `docs/plan/`), take that rule out in the same edit; say so in the preview explanation. Never move, rewrite or delete the documents already in that folder: they are the user's. Tell the user the existing folder stays until they decide what to do with it, and that new result docs start in `docsDir`.

## Reshaping a harness from before 0.2.0

A harness installed by harness-kit 0.1.x keeps working as it was installed. Its recorded blueprint has `schemaVersion` 1: its flow has no stages, its outputs go to `work/<name>/` or `docs/<name>/`, and its entry skill runs only when typed. When the user asks for any change to it, reshape it in the same edit, because `plan --edit` rejects a version 1 draft (`BP_SCHEMA_VERSION`, with the old-shape message):

1. Tell the user in one or two sentences that the harness is from an earlier version and that this change also brings it to the spec-first shape (`role-design.md`, section 1): a spec they approve before anything is built, a verification by another role, and for a team that changes code, tests first. Ask before you go on.
2. Start the draft from `kit.mjs show <name>` as usual, then: set `schemaVersion` to `2`; set `workDir` to `.work/sdd` (planning: `outputsDir` to `.work/plan`); give every flow step its `stage` in the order of `blueprint-schema.md` ("Stages"), adding a spec step, a verification step by a role that does not build, and for a code team `tdd` with the project's test command and a tests step; make each output a plain name; propose a `model` per role (`role-design.md`, "Models").
3. Rewrite each role's body and playbook for its stage: the spec role writes acceptance criteria in the method skill's format; a role with two steps labels its checklist by step (and its `output-check` checklist with it); a planning harness gets the options, review and record roles of `planning-harness.md` (a template is the quickest start: `templates.md`).
4. Rewrite the entry body to the structure of `writing-skills.md` ("Entry body structure"): the folder rules, the delegation rules, the retry rule and the confirmation points are now generated; keep only the task, the approval and the final report parts. Rewrite the description so it says when to use it (the orchestrator now also starts from a plain request).
5. Run `plan --edit`. Expect `[update]` on most files, `[new]` on the method skill, its helper script and `.work/.gitignore`, and `[delete]` on the playbooks of roles that were merged away. Files the user edited by hand need overrides as below; the record of a version 1 harness cannot render its earlier files, so `show --file` stops with `RENDER_UNAVAILABLE`: write such an override from the current file on disk, adding what the new render adds.
6. In your explanation after the preview, say that the outputs of earlier runs in `work/<name>/` or `docs/<name>/` stay where they are, and that new runs write to `.work/`.

## Removing roles, hooks and harnesses

- **A role**: remove it from `roles` and `flow` (renumber `flow[].step` from 1), remove its hooks from `hooks[]` and its id from `conventions.roles` (remove `conventions` when no role is left in it), and fix the `input` of the step after it so it names an output that still exists. Its agent and playbook move to the backup, and the entry's workflow is rendered again.
- **A hook**: remove it from `hooks[]`. The hook entry leaves the role's agent file. A shared hook script (`.claude/hooks/harness-kit/<recipe>.mjs`) that no installed harness uses any more moves to the backup too. When the user changed that script by hand, it stays, with the warning `HOOK_SCRIPT_KEPT`.
- **A whole harness** (`--remove <name>`): every file of the harness that is still on disk and its install record move to the backup, files the user edited included ("the backup keeps your version"). Its shared hook scripts follow the rule for a hook above.
- The project protection (the `.env` deny rules, the `env-guard` hook and its script) is never removed with a harness: it belongs to the project. Change it with a protection plan (see "Changing the protection").
- The task and topic folders (`.work/sdd/`, `.work/plan/`, and `work/<name>/`, `docs/<name>/` of harnesses from before 0.2.0) hold the user's work and are never touched. `.work/.gitignore` stays too: it belongs to the project. So do a `CLAUDE.md`, and `.claude/worktrees/` with its `.worktreeinclude`, that an install created: they are the user's.
- A linked harness is named in the files of the harness it links to. Removing one side of a link needs the other side's blueprint in the same plan, without the link (`LINKED_PEER_NOT_IN_PLAN` otherwise), or both sides removed together.
- To rename a harness, plan its blueprint under the new name and `--remove` the old name in the same plan. The new files are rendered from the blueprint, so hand edits in the old files do not move over; the backup keeps them.

## Links between installed harnesses

A link always joins one planning harness and one execution harness: the planning blueprint has `links.feeds` (a list) and the execution blueprint `links.planFrom`. An edit plan checks the links of the project as it will be after the plan: the installed harnesses, minus the removed ones, with the blueprints of the plan in place of their recorded ones. Every link must point at a harness that exists then, of the right kind, that links back.

So both sides of a link that changes go into the same plan:

| Change | Blueprints in the plan |
|---|---|
| Link two installed harnesses | Both, each with its link: `"links": { "feeds": ["<e>"] }` on the planning one, `"links": { "planFrom": "<p>" }` on the execution one |
| Unlink them | Both, each without that link |
| A new planning team for an installed execution team (or the reverse) | The new blueprint, designed as in "Linked pairs" of `planning-harness.md`, and the installed one with its link added |
| Change the name or the output folder of a linked harness, or the `docsDir` of a linked execution harness | Both: the other harness's files name it and its folders |
| Remove one side | The other side without the link, plus `--remove <name>` |

- Every blueprint of the plan has the same `projectBaseline` (`PROJECT_BASELINE_MISMATCH`): copy it from the installed harness's recorded blueprint.
- The two output folders (`outputsDir`, `workDir`) may not be equal, or one inside the other, and the planning `outputsDir` may not overlap the execution `docsDir` (`LINK_FOLDERS_OVERLAP`).
- The two harnesses may not install an agent or skill of the same name (`NAME_COLLISION`).
- `plan` and `apply` take the drafts in the same order both times, the planning draft first.
- Links among installed harnesses that the plan does not change are not checked by `plan`; `/harness-kit:check` reports their problems (`LINK_TARGET_MISSING`, `LINK_ONE_SIDED`).

## Backups and undo

- Before an edit replaces or deletes a file, `apply` copies it to a new folder, `.claude/harness-kit/backups/<time>/`, named after the apply time in UTC (for example `20261210-143015`; `-2`, `-3` are added when two edits share the same second). The `Backup:` line of the apply output names the folder. This includes the install records and `.claude/settings.json` when the edit changes them.
- Each file is stored at its project path without the leading `.claude/`: `.claude/skills/blog/SKILL.md` is at `<backup>/skills/blog/SKILL.md`, `.claude/agents/blog-writer.md` at `<backup>/agents/blog-writer.md`, `.claude/harness-kit/blog.json` at `<backup>/harness-kit/blog.json`, and `.claude/settings.json` at `<backup>/settings.json`. Why: Claude Code also finds skills in a `.claude/skills/` folder nested deeper in the project, so a backup that kept that folder could show the old skills next to the live ones.
- `<backup>/backup.json` lists what the edit did: `at` (the apply time), `layout` (the storage rule above), `replaced` and `deleted` (the project paths of the files whose previous version is in the folder), `created` (the files the edit added; they have no previous version) and `after` (the hash of every file the edit wrote, so a restore can tell whether a file changed since).
- `.claude/harness-kit/backups/.gitignore` contains `*`, so git ignores every backup. harness-kit never deletes a backup; the user deletes old ones when they no longer need them.
- When an apply fails, every change is rolled back and its backup folder is removed.
- An install makes no backup: it only adds files, and only adds entries to `settings.json`. An install is undone by removing that harness.
- An edit that only adds a file, such as a `CLAUDE.md` or a `.claude/worktrees/.worktreeinclude` for an installed harness, makes no backup either.

## Undoing a change (restore)

A restore puts back the files of one backup: every file that change replaced or deleted comes back as it was before it, and every file it created moves to a new backup, except the files harness-kit writes once and that are the user's since (`CLAUDE.md`, `.claude/worktrees/.worktreeinclude` and `.gitignore`, `.work/.gitignore`): they stay, and the preview names them. It works like any other change: `plan --restore <backup>` prints a preview and an approval code, and `apply --restore <backup> --approved <code>` writes exactly that. `<backup>` is the folder name, such as `20261210-143015`. A restore takes no draft, and its plan holds nothing else (no `--edit`, `--remove` or `--protection`).

- **Choosing the backup**: no command lists the backups. `/harness-kit:edit` reads `.claude/harness-kit/backups/*/backup.json` (only those files) for the folder names, the `at` times and the lists, and picks the newest for "undo the last change". `-2`, `-3` mark a later change in the same second.
- **The preview** starts with `Restore plan  (<backup>, made <at>)`, then one line on what a restore does, or `Nothing to restore: ...` when every file is already as it was. `[Restored content]` shows what each written file gets back: the changed lines of a file put back (`<path> (current ⇒ restored)`, `- ` now, `+ ` restored, `@@ line <n>`), every line of a file written back (`<path> (restored)`), and one line for each install record (records are long JSON and come back exactly as the backup holds them). `[Files]` lists `[update]` (put back), `[new]` (written back), `[delete]` (created by that change, moves to the backup), `[same]` (already as it was) and `[conflict]`. Then the backup line and the approval code.
- **The result** lists the files under `Updated.` and `Deleted (moved to the backup):`, then `Restored from: <backup>/ ...` and the `Backup:` line of the restore's own backup.
- **A restore is backed up too**: undoing the restore puts the change back. "Undo the last change" right after a restore therefore redoes what it undid.
- **Order**: changes are undone one at a time, newest first. A file that changed after the change being undone, by a later change, an install or a hand edit, is a `[conflict]` with `RESTORE_CHANGED_SINCE:` (the code stays in English before the reason): restoring it would lose the newer content, so nothing is restored until the later changes are undone first, or the user restores that file by hand. A deleted file whose path holds a file again is the same kind of conflict. An install after the change usually rewrote `.claude/harness-kit/_project.json`, so that file conflicts: removing the installed harness first may give back the earlier record; otherwise the user restores that file by hand.
- **What is checked**: a backup can be changed by hand, so a restore writes only the files harness-kit writes (agents, skills, hook scripts, install records, `.claude/settings.json`), and checks what it writes as a plan checks what it renders: agent and skill files go through the same validation (for example `HOOK_NOT_FROM_RECIPE`, `AGENT_NAME_MISMATCH` as errors), and a `settings.json` copy may add no hook but harness-kit's own `env-guard` hook. A restored hook script is shown in full but not compared with any recipe (a backup from an older harness-kit holds an older script), so the user should read it in `[Restored content]` before approving.

Codes of a restore plan:

| Code | Meaning | What to do |
|---|---|---|
| `RESTORE_CHANGED_SINCE` | A `[conflict]`: the file changed after that change (or a deleted path holds a file again) | Undo the later changes first, newest first, or the user restores that file by hand. Never force it |
| `RESTORE_NOT_FOUND` | No backup folder has that name; the message lists the backups there are | Use a listed name |
| `RESTORE_UNSUPPORTED` | The command cannot restore this backup: its `backup.json` is missing, unreadable or not as harness-kit writes it, it has no `after` (made before this version of harness-kit), it lists a file harness-kit does not write or one twice, or a copy is missing or not UTF-8 text | The user restores it by hand (below) |
| `RESTORE_HOOK_NOT_ALLOWED` | The backup's copy of `.claude/settings.json` would add a hook that is not harness-kit's `env-guard` hook, or its hooks cannot be read | The user checks the copy the message names, and restores it by hand only if they trust that hook |

Restoring by hand, for a backup the command refuses (the user does it, not you):

1. For each path in `replaced` and `deleted`, copy the file from the backup folder back to that path: `<backup>/skills/blog/SKILL.md` back to `.claude/skills/blog/SKILL.md`.
2. Delete each path in `created`, except `CLAUDE.md`, `.work/.gitignore` and the files of `.claude/worktrees/`.
3. Run `/harness-kit:check` to confirm that the files and the records agree again.

Undo all of the change or none of it: the install records are in the backup too, and they must match the files. When the project was committed before the change, version control does the same: restore the committed version of the changed and deleted files, and delete the created ones. To go back further than one change, undo each later change first, newest first.

## Changing the protection

The `.env` protection belongs to the project, not to a harness. It has two layers:

- **Layer 1, deny rules**: `Read(**/.env)`, `Read(**/.env.*)` and `Read(**/.envrc)` in `permissions.deny` of `.claude/settings.json`, then one `Read(!**/<file>)` rule per exception. They stop Claude's Read, Edit and Write tools, file search (best effort) and simple Bash reads such as `cat .env`. They work without folder trust.
- **Layer 2, the Bash check**: the `env-guard` hook in `hooks.PreToolUse` of `.claude/settings.json`, which runs `.claude/hooks/harness-kit/env-guard.mjs` (with `--allow <file>` per exception). It asks the user before a Bash command that mentions a secret env file and that layer 1 does not already block, such as a `node -e` one-liner or a script.
- **Exceptions**: template files without real values, which stay readable, by default `.env.example`. Each name starts with `.env` and ends with `.example`, `.sample`, `.template` or `.dist`; at most 10 (`BP_ENV_EXCEPTION_INVALID`, `BP_ENV_EXCEPTIONS_TOO_MANY`, with the path `--env-exception`).

| Level | Layer 1 | Layer 2 | What it means |
|---|---|---|---|
| `full` | On | On | The default: Claude cannot read `.env` files, and Claude Code asks before other Bash commands that mention one |
| `deny-only` | On | Off | Claude cannot read them with its tools or simple commands, but a script or a one-liner that mentions one runs without a question |
| `off` | Off | Off | No protection: Claude can read `.env` files, and secret values can end up in the conversation |

None of the levels stops a program that opens the file itself (an app loading `.env` with dotenv). Claude Code's sandbox is an optional third layer that blocks those reads for every command Claude runs; harness-kit never configures it (`usage-guide.md`, "Optional layer 3: the sandbox").

How a protection plan works:

- `plan --protection <level>` takes no blueprint. `--env-exception <file>` (once per file, `full` and `deny-only` only) sets the exceptions; it replaces the whole list, so name every exception to keep. Without it the current exceptions stay; when the protection is off, turning it on starts from `.env.example`.
- Only entries harness-kit added and the new level no longer wants are removed from `settings.json`; missing wanted entries are added; every other entry stays as it is. The `env-guard` script is written, or moved to the backup when the level has no Bash check.
- Once the user sets a level this way (any of the three, `full` included), later installs and edits leave the protection exactly as set and ignore the blueprint's `projectBaseline`. Their preview says ` kept as you set it (<level>); this plan does not change it`. Only another protection plan changes it.
- The preview starts with `Protection plan  (<current> ⇒ <target>)`, says what the target does and its `Exceptions:`, and lists each `settings.json` entry removed (`- `) or added (`+ `) under `[Settings · .claude/settings.json]`, then the files, the backup line and the approval code. `(no changes)` there means settings.json stays as it is, and only the record of the chosen level changes.
- Warnings: `PROTECTION_ENTRY_NOT_FOUND`: an entry harness-kit added is no longer in `settings.json` as it wrote it (the user changed or removed it), so it is left alone; the user removes their version by hand if they do not want it. `HOOK_SCRIPT_KEPT`: the `env-guard` script stays, because a hook in `settings.json` still runs it or the user changed it. `BASELINE_MODIFIED_SKIPPED`: the target is `full`, but the user changed the `env-guard` script, so it is not overwritten.
- `SETTINGS_PARSE`: `settings.json` cannot be changed safely, and nothing is written. The message says why; when the file is valid JSON that cannot be rewritten without changing values, it ends with `Change .claude/settings.json by hand instead, then run again.` and the entries to remove and to add.

## Reading the edit preview

- **Header**: one harness: `Harness plan: <name>  (edit · <kind> harness · ...)`. Several harnesses or a removal: `Harness plan: edit <a>; install <b>; remove <c>  (<n> harnesses · ...)`, where `install` is a new harness of the plan.
- **`[Changes · <name>]`**, for each installed harness the plan changes, comparing its recorded blueprint with the draft: `+ role`, `- role`, `~ role <id>: <fields>`, `~ role order`, `~ workflow`, `~ workflow step <n>`, `+ hook`, `- hook`, `~ hook ...: parameters`, `~ hook order`, `~ interview`, `~ code conventions`, `~ links`, `~ entry`, `~ output folder`, `~ kind`. `(no changes)` when the blueprint is the same.
- **`== removed: <name>`** for each harness the plan removes, with the number of its files that move to the backup.
- The harness sections, as in an install preview, then the project protection.
- **`[Your edited files]`**: each override as a line diff (current ⇒ proposed), then each file kept as the user edited it.
- **`[Files]`**: every file with its status (`new`, `same`, `update`, `skip`, `delete`, `conflict`) and, for a deletion, a kept file, a rewritten missing file or a conflict, the reason.
- **`Backup: every replaced or deleted file is copied to .claude/harness-kit/backups/<apply time>/ first.`** when the apply replaces or deletes a file.
- These titles and sentences are in Korean when the plan ran with `--lang ko` (see "Languages").

## Languages

Every `kit.mjs` command takes `--lang <en|ko>`; `/harness-kit:edit` adds `--lang ko` when the user writes in Korean, and English is the default.

- **In Korean**: the preview headers and section titles, the change lines, the reasons under the files, the hook titles and descriptions, the protection and restore previews, the result sentences (`Updated.`, `Everything was rolled back.`, `Restored from:` and the others), the rollback warning line, the warning of `show --file`, and every error and warning message.
- **The same in both**: issue codes (`[error] CODE (path): ...`, `APPROVAL_MISMATCH:`, `RESTORE_CHANGED_SINCE:`), the `[error]`, `[warning]` and `[conflict]` tags, the file statuses, paths, commands (also inside a Korean reason), the `Approval code:` line and the approval code itself, the diff lines (`@@ line <n>`, `- `, `+ `), the JSON of `status`, `scan`, `show`, `plan --json` and `validate --json` (its `message` stays English), and the file `show --file` and `render` print. A plan has the same approval code in both languages.
- **Not affected**: the files harness-kit writes. Their text is in the blueprint's `language`, and the sections the renderer adds stay in English.
- So `/harness-kit:edit` reacts to exit codes, codes and tags. Where it must recognize a sentence, it gives both forms; this file quotes the English ones.
