# Editing installed harnesses

How `/harness-kit:edit` changes a harness that is already installed: what happens to each file, how files the user edited by hand keep their edits, what the backup holds and how to undo an edit, how a harness is removed, how installed harnesses are linked, and what each protection level does. Read this in Step 2 of `/harness-kit:edit`. The blueprint fields and every error code are in `blueprint-schema.md` (the `overrides` field and "Edit plans").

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
| `files[]` | One item per file the harness owns: `path`, `kind` (`agent`, `playbook`, `entry` or `conventions`), `state`, `currentSha256` and `custom` |
| `files[].state` | `unchanged`: as harness-kit wrote it. `edited`: changed by hand since harness-kit wrote it. `missing`: deleted |
| `files[].currentSha256` | The hash of the file on disk now (`null` when it is missing). An override for the file uses it as `baseHash` |
| `files[].custom` | `true` when an earlier override wrote the file: it holds the user's content plus harness-kit's, not the plain render |

Run `show` again when the files may have changed since you last ran it, for example after the user edited one.

`kit.mjs show <name> --file <path>` prints only one agent or skill file of the harness, as plain text: the file as harness-kit renders it from the recorded blueprint (and, for a linked harness, the recorded blueprint of the harness it links to). For a file the user edited, that is what harness-kit wrote before, so it differs from the file on disk by exactly the user's changes. For a file an earlier override wrote, it is the render that override was made from. `kit.mjs render <drafts> --edit --file <path>`, with the drafts and `--remove` options of a plan, prints the same file as that plan renders it: what harness-kit would write now, never an override's content. Both are read-only; the next section uses them.

## What happens to each file

A change **touches** a file when the file harness-kit renders from the new blueprint differs from the one it rendered last time. Adding a role touches the entry skill (its workflow section) but no other role's files; changing a role's body touches only that role's agent file; adding a hook to a role touches that role's agent file. The preview lists every file with its status, so you never have to guess.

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
3. Write the full new content: the new version, with each of the user's changes made in it at the same place (a line they added, changed or removed, a tool they added to the frontmatter). Everything else comes from the new version exactly as it is, including the frontmatter `hooks` (`OVERRIDE_HOOKS_CHANGED` otherwise) and the generated sections (`## Procedure`, `## Workflow (generated by harness-kit)` and the others). Never write or reword generated text yourself.
4. When one of the user's changes is on lines that also differ between before and new (the user reworded a workflow step that the change renumbers), the two cannot both be kept as they are: ask the user whether their version or the new one stays on those lines. The frontmatter `hooks` always stay as in the new version.
5. Add the file to the draft's `overrides` list: `{ "path": "<the file's path>", "baseHash": "<the hash the conflict reason names>", "content": "<the full new content>" }`. The hash is the file's `currentSha256` in `show`. In the JSON string, escape every newline as `\n`, every `"` as `\"` and every backslash as `\\`.
6. Run `plan --edit` again. The preview shows the file under `[Your edited files]` as `<path> (current ⇒ proposed)`, followed by every changed line: `- ` is a line of the current file, `+ ` a line of the proposed content, and `@@ line <n>` gives the line number in the current file where each block starts. The list is never shortened. Check that the changed lines are only the requested change.

`show --file` and `render` stop with exit 1 and `FILE_NOT_RENDERED` for a path that is not an agent or skill file of the harness (or of the plan); the message lists the files it has. `show --file` stops with `RENDER_UNAVAILABLE` when an install record (of the harness, or of the harness it links to) was changed by hand so that it holds no valid blueprint: the earlier version cannot be rendered, and the record has to be restored first.

Rules:

- An override is only for a file of the harness that `show` reports as `edited` (or `custom`) and that the plan reports as a conflict for this change. Never add one for a file the change does not touch: that file is kept as the user edited it without any override.
- Hooks change only through the blueprint's `hooks[]`, never through an override: the `hooks:` block of an override is the one in the new version, whether the change adds, changes or removes a hook of the file or none. If the user added a hook to the file by hand, it cannot stay through an override: a recipe hook goes into `hooks[]` instead, and any other hook has to go. Tell the user before you write the override without it.
- `apply` writes an override only while the file still has the hash in `baseHash`. If the file changes after the preview, apply writes nothing (`APPROVAL_MISMATCH` or `APPLY_DISK_CHANGED`): run `show`, read the file again and write the override again.
- After the apply, the record knows the file holds the user's content (`custom: true` in `show`). `validate` does not report it as changed, and a later edit asks for an override again only when that edit touches the file.

## Removing roles, hooks and harnesses

- **A role**: remove it from `roles` and `flow` (renumber `flow[].step` from 1), remove its hooks from `hooks[]` and its id from `conventions.roles` (remove `conventions` when no role is left in it), and fix the `input` of the step after it so it names an output that still exists. Its agent and playbook move to the backup, and the entry's workflow is rendered again.
- **A hook**: remove it from `hooks[]`. The hook entry leaves the role's agent file. A shared hook script (`.claude/hooks/harness-kit/<recipe>.mjs`) that no installed harness uses any more moves to the backup too. When the user changed that script by hand, it stays, with the warning `HOOK_SCRIPT_KEPT`.
- **A whole harness** (`--remove <name>`): every file of the harness that is still on disk and its install record move to the backup, files the user edited included ("the backup keeps your version"). Its shared hook scripts follow the rule for a hook above.
- The project protection (the `.env` deny rules, the `env-guard` hook and its script) is never removed with a harness: it belongs to the project. Change it with a protection plan (see "Changing the protection").
- The output folders of a harness (`work/<name>/`, `docs/<name>/`) hold the user's work and are never touched.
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
| Change the name or the output folder of a linked harness | Both: the other harness's files name it and its folder |
| Remove one side | The other side without the link, plus `--remove <name>` |

- Every blueprint of the plan has the same `projectBaseline` (`PROJECT_BASELINE_MISMATCH`): copy it from the installed harness's recorded blueprint.
- The two output folders (`outputsDir`, `workDir`) may not be equal, or one inside the other (`LINK_FOLDERS_OVERLAP`).
- The two harnesses may not install an agent or skill of the same name (`NAME_COLLISION`).
- `plan` and `apply` take the drafts in the same order both times, the planning draft first.
- Links among installed harnesses that the plan does not change are not checked by `plan`; `/harness-kit:check` reports their problems (`LINK_TARGET_MISSING`, `LINK_ONE_SIDED`).

## Backups and undo

- Before an edit replaces or deletes a file, `apply` copies it to a new folder, `.claude/harness-kit/backups/<time>/`, named after the apply time in UTC (for example `20261210-143015`; `-2`, `-3` are added when two edits share the same second). The `Backup:` line of the apply output names the folder. This includes the install records and `.claude/settings.json` when the edit changes them.
- Each file is stored at its project path without the leading `.claude/`: `.claude/skills/blog/SKILL.md` is at `<backup>/skills/blog/SKILL.md`, `.claude/agents/blog-writer.md` at `<backup>/agents/blog-writer.md`, `.claude/harness-kit/blog.json` at `<backup>/harness-kit/blog.json`, and `.claude/settings.json` at `<backup>/settings.json`. Why: Claude Code also finds skills in a `.claude/skills/` folder nested deeper in the project, so a backup that kept that folder could show the old skills next to the live ones.
- `<backup>/backup.json` lists what the edit did: `at` (the apply time), `layout` (the storage rule above), `replaced` and `deleted` (the project paths of the files whose previous version is in the folder), and `created` (the files the edit added; they have no previous version).
- `.claude/harness-kit/backups/.gitignore` contains `*`, so git ignores every backup. harness-kit never deletes a backup; the user deletes old ones when they no longer need them.
- When an apply fails, every change is rolled back and its backup folder is removed.

harness-kit has no restore command in this version. To undo an edit, the user (not you) does it by hand:

1. For each path in `replaced` and `deleted`, copy the file from the backup folder back to that path: `<backup>/skills/blog/SKILL.md` back to `.claude/skills/blog/SKILL.md`.
2. Delete each path in `created`.
3. Run `/harness-kit:check` to confirm that the files and the records agree again.

Undo all of the edit or none of it: the install records are in the backup too, and they must match the files. When the project was committed before the edit, version control does the same: restore the committed version of the changed and deleted files, and delete the created ones. Undo only the latest edit this way; to go back further, undo each later edit first, newest first.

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

None of the levels stops a program that opens the file itself (an app loading `.env` with dotenv). Sandbox read blocking is an optional third layer that harness-kit never configures (`usage-guide.md`, "Project protection: scope and limits").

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
