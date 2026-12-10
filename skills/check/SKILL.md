---
name: check
description: "Checks the harnesses harness-kit installed in this project (role agents, playbook and entry skills, hooks, .env protection and install records) and explains each problem in plain words with how to fix it. It only reads: it changes no files. Use when the user asks to check, validate or diagnose a harness or an agent team, for example 'check my harness', 'validate my harness', 'is my agent team set up correctly'. Users may also ask in Korean, for example '하네스 점검해줘', '하네스 검사해줘', '에이전트 팀 점검해줘'."
---

# harness-kit: check the installed harnesses

You check the harnesses harness-kit installed in this project and explain what you find. The `kit.mjs validate` command does the checking; you turn its result into plain words, with how to fix each problem. You change nothing.

Talk to the user in the language they use. Keep messages short and plain: the user may not know what agents, skills or hooks are.

## Rules

These hold for the whole run. Do not break them even if the user asks; explain why instead.

1. **Do not create, edit or delete any file**, with any tool, including Bash. This command only reports. If the user asks you to fix something, say that `/harness-kit:check` only reports, and tell them the exact change to make, or the `/harness-kit:edit` request that makes it (see "Fixes through `/harness-kit:edit`").
2. **Run only the `validate` command of `kit.mjs`**, in the forms given in Step 1. Never run `apply`, `plan` or any other `kit.mjs` command.
3. **Do not read `.env`-family files** (`.env`, `.env.*`, `.envrc`) with any tool, including Bash.
4. Problems in the user's own files (files harness-kit did not install) are theirs to decide on. Explain them, but do not press for a fix.
5. Do not commit anything.

## Procedure

### Step 0. Check Node.js

Run `node --version` with the Bash tool.

- If the command fails (for example `command not found`), or it prints a version below `v18.3.0`: tell the user that harness-kit needs Node.js 18.3 or later, that they can install it from https://nodejs.org or with a version manager (nvm, fnm, volta) or their system's package manager, and that they should run `/harness-kit:check` again afterwards. Then stop. Do nothing else in this run.
- If the user declines to run the command, explain that harness-kit cannot check anything without Node.js and stop.

### Step 1. Run the check

Run exactly one of these commands, in one Bash call: the second, with `--lang ko` at the end, when the user writes in Korean; the first for any other language (the same as `--lang en`).

```text
node "${CLAUDE_PLUGIN_ROOT}/scripts/kit.mjs" validate --project "<project-root>" --json
node "${CLAUDE_PLUGIN_ROOT}/scripts/kit.mjs" validate --project "<project-root>" --json --lang ko
```

The JSON is the same in both languages: `code` and `message` stay English. Explain them in the user's language yourself.

- `<project-root>` is the absolute path of the directory Claude Code was started in (your primary working directory), even if the shell has moved elsewhere. Keep it in double quotes: paths may contain spaces.
- Exit codes: `0` no errors (there may still be warnings); `1` errors were found; `2` a problem with the command itself (for example the project folder does not exist) or an unexpected error. On exit `2`, report the message as is and stop. Do not try other commands.
- The output is a JSON list. Each item has `level` (`error` or `warning`), `code`, `message`, and usually `path` (the file it is about, relative to the project root).

### Step 2. Explain the result

- **`[]`**: say that no problems were found, and stop.
- **Otherwise**: list the errors first, then the warnings. For each, give the file (`path`), what it means in plain words, and how to fix it, using the table below. Put issues with the same code and the same fix (for example two agents that both have Bash) into one item instead of repeating it. The `message` names the exact rule, key, line or path: use it in your explanation.
- End with one line: how many errors and warnings there are, and what that means. Errors: something is broken or unsafe and should be fixed. Warnings only: nothing is broken, but each warning is worth a look.
- A code that is not in the table (from a newer harness-kit): explain it from its `message`.

#### Whose file it is

harness-kit installs its files next to the user's own: agents in `.claude/agents/`, skills in `.claude/skills/` (the entry skill, `-playbook` skills and a `-conventions` skill), hook scripts in `.claude/hooks/harness-kit/`, records in `.claude/harness-kit/`, and its own entries in `.claude/settings.json`. In the table, "harness-kit" means the code is only reported for those files. For codes whose level is "error or warning", `error` means a harness-kit file and `warning` means one of the user's own files. "Any skill" codes are reported for every skill; when it is the user's own skill, the fix is their call.

#### Codes

| Code | Level | Whose file | What it means | How to fix |
|---|---|---|---|---|
| `FILE_MISSING` | error | harness-kit | A file harness-kit installed was deleted. The harness may fail where it needs that file. | Restore it from version control (for example git) if it was committed; otherwise see "Fixes through `/harness-kit:edit`". |
| `FILE_MODIFIED` | warning | harness-kit | A file harness-kit installed was changed after the install. | Nothing to do if the change was on purpose: a later `/harness-kit:edit` keeps it. Otherwise restore the installed version from version control. |
| `HARNESS_FLOW_AGENT_MISSING` | error | harness-kit | An agent that a step of the harness's workflow hands work to is missing, so the entry command fails at that step. | As for `FILE_MISSING`. |
| `HARNESS_PLAYBOOK_MISSING` | error | harness-kit | A role's playbook skill is missing, so that agent works without its procedure and checklist. | As for `FILE_MISSING`. |
| `RECORD_PARSE` | error | harness-kit | An install record in `.claude/harness-kit/` cannot be read. harness-kit uses these records to know which files it installed, so a new harness cannot be installed while the project record is broken, and the harness of a broken record cannot be changed. | Restore the file from version control. If there is no good copy, deleting it is the user's decision: harness-kit then forgets what that record listed. |
| `RECORD_TOO_NEW` | error | harness-kit | An install record in `.claude/harness-kit/` was written by a newer harness-kit than the one installed, so this one cannot read it, and it cannot change that harness. The record itself is fine. | Update the harness-kit plugin. Do not edit or delete the record. |
| `CONVENTIONS_EVIDENCE_MISSING` | warning | harness-kit | A file that a code-convention rule was based on no longer exists. The code changed after the analysis, so that rule may be out of date. | Review the rules that cite this file in `.claude/skills/<harness>-conventions/SKILL.md` and edit or delete them by hand, or ask `/harness-kit:edit` to analyze the code again. |
| `LINK_TARGET_MISSING` | error | harness-kit | The harness of this install record was installed as a linked pair with a planning or an execution harness (the message names it), and that other harness is no longer installed: its install record in `.claude/harness-kit/` is gone. This harness still runs, but its generated handoff instructions point at a command that no longer exists (for example `/blog` still suggests making a plan with `/blog-plan`). | If the other harness was removed by accident, restore its files and its install record from version control. If it was removed on purpose, the remaining harness still works and only its handoff text is out of date; the error stays while its install record keeps the link. Ask `/harness-kit:edit` to remove the link from the remaining harness. |
| `LINK_ONE_SIDED` | warning | harness-kit | This harness's install record links to another installed harness, but that harness does not link back, or it is not the expected kind (a `planFrom` link must name a planning harness, a `feeds` link an execution harness). harness-kit installs both sides of a link together, so one of the records was probably changed or restored from another version. Both harnesses still run, but the handoff between them may not work as their entry commands describe. | Restore both install records, and the entry skills of both harnesses, from the same version in version control; otherwise ask `/harness-kit:edit` to link the two again, or to unlink them. |
| `SETTINGS_PARSE` | error | `.claude/settings.json` (shared) | `.claude/settings.json` cannot be read: it has comments, a byte-order mark or a syntax error, or its top level is not an object. harness-kit cannot check the `.env` protection or its hooks in it. | The user fixes the file; the message says what is wrong. Never edit it yourself. |
| `ENV_RULES_MISSING` | warning | `.claude/settings.json` (shared) | The `.env` protection was installed, but some of its rules are no longer in `permissions.deny`, so Claude may be able to read those secret files. | Add the rules named in the message back to the `permissions.deny` list of `.claude/settings.json` by hand (show them as a JSON snippet), or ask `/harness-kit:edit` to set the protection again, which adds the missing rules. If the user removed them on purpose, `/harness-kit:edit` can turn the protection off properly instead. |
| `FM_PARSE` | error or warning | agent or skill | The header (the block between the `---` lines) cannot be read; the message names the line. Claude Code may not load the file as intended. | Fix that line by hand. For a harness-kit file, restoring it from version control also works. |
| `FM_MISSING` | error or warning | agent or skill | The file has no header (`---` block), so Claude Code cannot load it as an agent or skill. | Add the header back, or restore the file from version control. |
| `FM_UNKNOWN_KEY` | warning | harness-kit | The header has a field that is not in the documented field list for agents or skills (checked against the Claude Code docs on 2026-12-09), so Claude Code probably ignores it. Often a typo. | Fix the spelling or remove the field. If newer Claude Code documents the field, the warning can be ignored. |
| `AGENT_NAME_MISSING` | error or warning | agent | The agent has no `name`, so Claude Code may not load it. | Add `name:` with the file name (without `.md`). |
| `AGENT_DESCRIPTION_MISSING` | error or warning | agent | The agent has no `description`, so Claude does not know when to use it. | Add a one-sentence description: what it does and when to use it. |
| `AGENT_NAME_INVALID` | error | harness-kit | The agent name has characters other than lowercase letters, digits and hyphens. | Set `name` back to the file name (without `.md`). |
| `AGENT_NAME_MISMATCH` | error | harness-kit | The agent name differs from its file name, so the entry command can no longer find it by the name it uses. | Set `name` back to the file name (without `.md`). |
| `AGENT_FORBIDDEN_KEY` | error | harness-kit | The agent sets `permissionMode` or `mcpServers`. harness-kit agents must not change permission prompts or connect to outside servers. | Remove that field. |
| `AGENT_SKILL_MISSING` | error | harness-kit | The agent's `skills` list names a skill that does not exist, so the agent starts without it. | Restore the skill from version control, or see "Fixes through `/harness-kit:edit`". |
| `AGENT_TOOL_BASH` | warning | harness-kit | The agent can run shell commands. This is expected for roles that build or run tests; it is listed so the user knows. | Nothing to fix if the role needs it. Otherwise remove `Bash` from its `tools` by hand. |
| `AGENT_TOOL_UNKNOWN` | warning | harness-kit | The agent's `tools` list has a name harness-kit does not know: a typo, or a tool from a newer Claude Code. | Check the spelling against the Claude Code tool names. |
| `SKILL_DESCRIPTION_MISSING` | error or warning | skill | The skill has no `description`, so Claude cannot tell when to use it. | Add a short description: what it does and when to use it. |
| `SKILL_DESCRIPTION_TOO_LONG` | warning | any skill | The skill's `description` and `when_to_use` together are over 1,536 characters, and Claude Code cuts off the rest. | Shorten them, keeping what the skill does and when to use it at the front. |
| `SKILL_BODY_TOO_LONG` | warning | any skill | The skill's text is over 500 lines. A long skill uses a lot of context and is followed less reliably. | Move details into separate files that the skill points to, or shorten it. |
| `SKILL_NAME_MISMATCH` | error | harness-kit | The skill name differs from its folder name. | Set `name` back to the folder name. |
| `SKILL_NOT_HIDDEN` | warning | harness-kit | A playbook or conventions skill is meant for the agents only, but it lacks `user-invocable: false`, so it shows up as a slash command. | Add `user-invocable: false` to its header. |
| `HOOK_NOT_FROM_RECIPE` | warning | harness-kit | A hook in a harness-kit file, or a harness-kit entry in `.claude/settings.json`, does not match any vetted harness-kit hook: it was added or changed by hand, so harness-kit has not reviewed what it does. | If the user added it on purpose and trusts it, it can stay. Otherwise remove it, restore the file from version control, or see "Fixes through `/harness-kit:edit`". |
| `HOOK_SCRIPT_OUTSIDE` | error | harness-kit | A hook runs a script outside `.claude/hooks/`, where harness-kit keeps its hook scripts, so harness-kit did not install that script. | Remove that hook, or restore the file from version control. |
| `HOOK_SCRIPT_MISSING` | error | harness-kit | The script a hook runs does not exist, so the hook fails every time it fires. | Restore the script from version control; otherwise see "Fixes through `/harness-kit:edit`". |
| `HOOK_UNBRACED_VAR` | error | harness-kit | A hook argument writes `$CLAUDE_PROJECT_DIR` without braces. Claude Code does not replace it there, so the hook cannot find its script. | Write it as `${CLAUDE_PROJECT_DIR}`. |
| `HOOK_BAD_TYPE` | error | harness-kit | A hook has a type harness-kit does not allow (only `command` and `prompt`). | Remove that hook, or restore the file from version control. |
| `HOOK_UNKNOWN_EVENT` | error | harness-kit | A hook is attached to an event Claude Code does not have (often a typo), so it never runs. | Fix the event name, or remove the hook. |
| `HOOK_BAD_STRUCTURE` | error | harness-kit | The `hooks` section is not in the shape Claude Code expects, so some hooks may not run. | Fix the shape the message describes by hand, or restore the file from version control. |
| `HOOK_ONCE_IN_AGENT` | warning | harness-kit | A hook in an agent file sets `once`, which works only in skills. Agents ignore it, so the hook runs every time. | Remove `once`, or accept that the hook runs every time. |
| `VALIDATE_INTERNAL` | error or warning | agent or skill | The checker hit an unexpected error on this file, so the file was not fully checked. This is a harness-kit problem, not the user's. | Show the message. The user can report it as a harness-kit bug. |

#### Fixes through `/harness-kit:edit`

Some fixes mean generating a harness's files again or changing a harness. `/harness-kit:edit` does that through a preview the user approves, and it keeps the files the user edited by hand:

- **A deleted harness file** (an agent, a playbook, the entry skill, the conventions skill): ask `/harness-kit:edit` to write back the deleted files. It writes each missing file again from the harness's recorded blueprint.
- **A missing hook script**: ask `/harness-kit:edit` to write back the deleted files of a harness whose hooks use it; for `env-guard.mjs`, ask it to set the `.env` protection again.
- **A hook harness-kit installed, to remove**: ask `/harness-kit:edit` to remove it. A hook script no harness uses any more goes to the backup. A hook added by hand is removed by hand.
- **A file changed by hand that should be the installed version again**: restore it from version control. Otherwise the user deletes the file and asks `/harness-kit:edit` to write back the deleted files; their changes to it are lost.
- **Links**: ask `/harness-kit:edit` to link two harnesses again, or to unlink them.
- **Code conventions out of date**: ask `/harness-kit:edit` to analyze the code again.
- **The `.env` protection**: ask `/harness-kit:edit` to change the protection; it adds missing rules back, or turns a layer off properly.

`/harness-kit:edit` copies every file it replaces or deletes to `.claude/harness-kit/backups/<time>/` first.
