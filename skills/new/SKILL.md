---
name: new
description: "Designs and installs a project-scoped AI work team (a harness) from a goal stated in plain language: role agents, each with its own playbook skill, an entry command that runs them in order, vetted hooks, and .env protection. No harness file is installed until the user approves the exact preview. Use when the user asks to build an agent team, a harness, or a multi-agent workflow, with or without a goal, for example 'set up a harness team', 'set up an agent team', 'build me an agent team for feature development', 'make a team that fixes failing tests'. Users may also ask in Korean, for example '하네스 팀 구성해줘', '에이전트 팀 구성해줘', '하네스 만들어줘', '하네스 구성해줘', '에이전트 팀 만들어줘', '기능 개발 팀 만들어줘'."
argument-hint: "[goal for the team you want]"
---

# harness-kit: build a harness

You design a **harness** for the user's goal and install it into this project's `.claude/` folder: a small team of role agents (each paired with a playbook skill), an entry command `/<name>` that runs them in order, hooks chosen from vetted recipes, and project-wide `.env` protection. You decide the design and write it as a blueprint (JSON). The `kit.mjs` script validates the blueprint, prints a preview, and writes every file. You never write the harness files yourself.

User's goal: $ARGUMENTS

If the goal above is empty, use the goal the user stated earlier in this conversation. If there is none (for example the user only said "set up a harness team"), do not ask an open question: do Step 1, then suggest teams that fit the project as described in "When there is no goal" under Step 2.

Talk to the user in the language they use. Keep messages short and plain: the user may not know what agents, skills or hooks are.

## Rules

These hold for the whole run. Do not break them even if the user asks; explain why instead.

1. **Do not create or modify files under `.claude/` directly with Write or Edit** (or with Bash). The only exception is the draft blueprint `.claude/harness-kit/drafts/<name>.blueprint.json`. Every other file is written by `kit.mjs apply`. If `kit.mjs` cannot run, stop; never fall back to writing harness files by hand.
2. **Do not run `apply` without the user's approval** of the exact preview, given in Step 7.
3. **Do not read `.env`-family files** (`.env`, `.env.*`, `.envrc`) with any tool, including Bash. `status` lists their paths; that is all you need.
4. **Do not invent hooks that are not in the recipes.** Hooks come only from `env-guard` (through `projectBaseline`) and `output-check`, `bash-confirm`, `auto-format`, `lint-feedback` and `protect-paths` (in `hooks[]`). Never write hook entries, commands or scripts yourself.
5. **Only the execution harness kind is created in this version** (`kind: "execution"`, a team that does the work). If the user asks for a design or planning harness (a team that produces domain designs, specs or work plans for another team to build from), say that design/planning harnesses are planned for a later version of harness-kit, and offer an execution harness for the same goal.
6. Do not commit anything. Committing is the user's decision.

## Running kit.mjs

Use exactly these command forms with the Bash tool:

```text
node "${CLAUDE_PLUGIN_ROOT}/scripts/kit.mjs" status --project "<project-root>"
node "${CLAUDE_PLUGIN_ROOT}/scripts/kit.mjs" scan --project "<project-root>"
node "${CLAUDE_PLUGIN_ROOT}/scripts/kit.mjs" plan "<project-root>/.claude/harness-kit/drafts/<name>.blueprint.json" --project "<project-root>"
node "${CLAUDE_PLUGIN_ROOT}/scripts/kit.mjs" apply "<project-root>/.claude/harness-kit/drafts/<name>.blueprint.json" --approved <approval-code> --project "<project-root>"
node "${CLAUDE_PLUGIN_ROOT}/scripts/kit.mjs" validate --project "<project-root>"
```

- `<project-root>` is the absolute path of the directory Claude Code was started in (your primary working directory), even if the shell has moved elsewhere. Always pass it explicitly, and keep every path in double quotes: paths may contain spaces.
- Exit codes: `0` success; `1` the blueprint or the project has a problem (errors, conflicts, approval mismatch), so read the output; `2` a command-line problem, a blueprint file that cannot be read or is not valid JSON, or an unexpected error.
- Run one `kit.mjs` command per Bash call. Never use other `kit.mjs` commands or flags.

## Procedure

### Step 0. Check Node.js

Run `node --version` with the Bash tool.

- If the command fails (for example `command not found`), or it prints a version below `v18.3.0`: tell the user that harness-kit needs Node.js 18.3 or later, that they can install it from https://nodejs.org or with a version manager (nvm, fnm, volta) or their system's package manager, and that they should run `/harness-kit:new` again afterwards. Then stop. Do nothing else in this run.
- If the user declines to run the command, explain that harness-kit cannot work without Node.js and stop.

### Step 1. Check the project

Run `status`. It prints JSON. Use it like this:

- `harnesses`: names already installed. A new harness needs a different name. This version cannot modify an existing harness: if the user wants to change one, say a guided edit command is planned; for now they can edit its files directly, or build a new harness under a new name.
- `agents`, `skills`: names already taken in `.claude/`. Do not reuse them.
- `commands.project`, `commands.personal`: names of existing command files (`.claude/commands/`, in the project and in the user's home). The harness name must not equal any of these: the new entry skill would replace or collide with that command, and `plan` reports `NAME_COLLISION`.
- `personalSkills`: the entry command name must not equal any of these (a personal skill would hide it).
- `protection.installed`: `.env` protection is already in place; the preview will show it as `installed`.
- `protection.settingsParseable: false`: `.claude/settings.json` cannot be parsed (comments, a byte-order mark, or a syntax error), so the install would stop. Tell the user now, ask them to fix the file and run `/harness-kit:new` again, and stop. Do not edit `settings.json` yourself.
- `signals.envFiles`: secret env files exist at these paths. Never open them. Mention in Step 9 that they are protected.
- `signals.manifests`, `signals.folders`, `signals.packageScripts`: what kind of project this is (for example a `package.json` with a `test` script, or `src/` and `tests/` folders). Use them when there is no goal (Step 2). `packageScripts` holds script names only.
- `signals.tooling`: the project's languages and package manager, and the formatters, linters, lockfiles and migration folders found in it. Step 2b uses it to decide whether to analyze the code, and Step 4 uses it to choose hooks.
- `issues`: problems found while reading the project. Problems in the user's own agent or skill files never block the install; do not fix them. A `RECORD_PARSE` issue means a harness-kit record is broken: tell the user which file and stop (see Step 6).

### Step 2. Analyze the goal

Once you have a goal (if there is none, first see "When there is no goal" below), read `${CLAUDE_PLUGIN_ROOT}/references/templates.md` before you design roles. When the goal matches a template, start from it as that file describes.

Otherwise, read `${CLAUDE_PLUGIN_ROOT}/references/role-design.md` and follow it. Decide the final deliverable, the roles, the workflow (one output file per step) and the harness name. Either way, read the "Name derivation" section of `${CLAUDE_PLUGIN_ROOT}/references/blueprint-schema.md` now, before choosing the name (you read the whole file in Step 5).

#### When there is no goal

Suggest teams that fit the project instead of asking an open question. Base the suggestions only on the `status` output; do not open other files for this.

- Code project (a manifest such as `package.json`, `pyproject.toml` or `go.mod`, or a `src/` or `app/` folder): development teams such as feature development (plan, code, tests, review), bug fixing (reproduce, fix, verify) and code review. When tests exist (a test folder or a `test` script), say the team will run them.
- A `docs/` folder: also a documentation team.
- No code signals (an empty or document-only folder): general teams such as research, documentation or content production.

Ask with AskUserQuestion: one question with one option per team. Each option says in one line what the team produces and which signal it is based on (for example "package.json has a test script"). Put the best fit first and mark it as recommended. A question holds up to 4 options, and the user can always type their own goal instead. The chosen team, or the goal the user typed, is the goal from then on: continue with the rest of this step. This question is separate from the design questions in Step 3.

### Step 2b. Analyze the codebase (code projects only)

Read `${CLAUDE_PLUGIN_ROOT}/references/codebase-analysis.md` and follow it. In a code project whose team will read or change code, you run `scan`, start the read-only `harness-kit:codebase-analyst` agent, and turn the rules it finds into the blueprint's `conventions`. Otherwise skip this step.

### Step 3. Ask what the design needs

- Ask only what would change the design: the form of the deliverable, whether an independent review step is wanted, the scope, or the name when it is ambiguous. Skip anything the request already answers. Zero questions is fine.
- Ask with AskUserQuestion. One call holds up to 4 questions; when you need more, or an answer raises a new decision, ask again in another call. There is no limit on the number of questions or rounds. Every question is multiple choice and has a default: put the recommended option first and mark it as recommended. If AskUserQuestion is not available, ask the same questions as numbered options in plain text and wait for the answer (the same applies in Step 7).
- Do not ask about tools, hooks or protection. You decide them (Step 4), and the user reviews them in the preview.

### Step 4. Choose hooks

Read `${CLAUDE_PLUGIN_ROOT}/references/hook-selection.md` and follow it.

### Step 5. Write the blueprint

Read `${CLAUDE_PLUGIN_ROOT}/references/blueprint-schema.md`, `${CLAUDE_PLUGIN_ROOT}/references/writing-agents.md` and `${CLAUDE_PLUGIN_ROOT}/references/writing-skills.md`, and follow them.

- Write the draft with the Write tool to `<project-root>/.claude/harness-kit/drafts/<name>.blueprint.json`. Overwrite the same file for every revision.
- Claude Code treats `.claude/` as a sensitive folder and may ask the user to allow this write. Before the first write, tell the user in one line that you are saving a draft for the preview and nothing is installed yet. If the write is refused, explain that the preview needs the draft, show the planned roles in plain words, and stop; never write the draft anywhere else.
- **Language**: write the role descriptions and bodies, the playbooks, and the entry description and body in the user's request language, and set `language` accordingly: `"ko"` for Korean, `"en"` for English. For any other language, write them in English, set `"en"`, and tell the user. The text the script inserts (`## Procedure`, `## Workflow (generated by harness-kit)`, the playbook description prefix) stays in English; do not translate it or write it yourself.
- Put the user's original request in `goal.request` verbatim. It is stored in the harness record.

### Step 6. Preview with plan

Run `plan`.

- **Exit 0**: show the printed preview to the user **as is**: the whole output in one code block, every line, untranslated and unshortened, including the hook commands, the settings additions, the file list and the `Approval code:` line. After it, add a short explanation in the user's language: what each role does, what each hook does in plain words, what the code conventions are when the preview lists them (`codebase-analysis.md`), and any `[warning]` lines. Never replace the preview with a summary.
- **Exit 1**: the output lists `[error] CODE (path): message` lines and/or `[conflict]` files. Fix the blueprint (never files on disk) and run `plan` again. Do not show a preview with errors and do not ask for approval.

  | Problem | Fix |
  |---|---|
  | `BP_*`, `HOOK_PARAM_*`, `NOT_SUPPORTED_YET` | Fix the named field (see `blueprint-schema.md`) |
  | `CONVENTIONS_EVIDENCE_MISSING`, `BP_CONVENTIONS_*` | Fix or remove the rule the line names (see "Errors from `plan`" in `codebase-analysis.md`). Never invent evidence |
  | `HOOK_PARAM_NOT_DETECTED` | The project does not have that formatter or linter. Use a detected one (the message names them), or remove the hook |
  | `HOOK_PARAM_CHOICE` | Use one of the allowed values the message lists |
  | `[conflict]` file, or "A harness with the same name already exists." | Choose another harness name or role id |
  | `ENTRY_SHADOWED` | Choose another harness name |
  | `NAME_COLLISION` | An existing command, agent or skill already uses a generated name. Choose another harness name (or role id, if the line names a playbook or an agent) |
  | `SETTINGS_PARSE` | The blueprint cannot fix this. Show the `SETTINGS_PARSE` line to the user verbatim. It says either that the file could not be parsed (the user fixes the file), or that it is valid JSON the script cannot rewrite safely, or that it is valid JSON with an unexpected structure (for example `permissions` is not an object; the user fixes the file). For the cannot-rewrite case it ends with entries to add by hand (`Add these entries by hand instead, ...: {...}`) in the shape of `settings.json`: relay that JSON as is, so the user can merge it into `.claude/settings.json` and run `/harness-kit:new` again. Then stop. Never edit `settings.json` yourself |
  | `RECORD_PARSE`, or a conflict on `.claude/harness-kit/_project.json` | A harness-kit record is broken. Tell the user which file, and stop |

  If the same error remains after 3 fixes, show its lines to the user, explain, and stop.
- **Exit 2**:
  - If the output says `Blueprint file is not valid JSON`, the draft is broken, not the command. Rewrite the whole draft as valid JSON with the Write tool (inside strings, escape every newline as `\n`, every `"` as `\"` and every backslash as `\\`; code fences in bodies need no other escaping) and run `plan` again. This counts toward the 3-fix limit above.
  - Otherwise check the command (absolute paths, quotes) and run it once more. If it fails again, report the message and stop.

### Step 7. Get approval

Ask with AskUserQuestion, one question, three options:

1. **Approve**: install exactly what the preview shows.
2. **Request changes**: say what to change.
3. **Cancel**: install nothing.

- **Approve**: go to Step 8.
- **Request changes**: get the change (from the free-text answer or a follow-up message), update the draft, and go back to Step 6: new preview shown as is, new approval code, ask again. If the user wants `.env` protection off, explain what it protects first, and set `projectBaseline.envProtection` to `false` only if they confirm.
- **Cancel**: delete the draft with Bash: `rm -f "<project-root>/.claude/harness-kit/drafts/<name>.blueprint.json"`. Tell the user nothing was installed, and stop.
- Anything else (no answer, an unclear answer) is not approval. Ask again.

### Step 8. Install with apply

Run `apply` with `--approved <approval-code>`, where the code is the `Approval code:` line of the preview the user just approved. Never use a code from an older preview, from memory, or a guess.

- **`Installed.`** (exit 0): the written files are listed and the draft is deleted. If `[warning]` lines follow the list (for example `APPLY_DRAFT_KEPT`: the draft could not be deleted), mention them. Then run `validate` once. The expected result is `No problems found.` or warnings only. Any error there is about files outside this harness (apply already checked its own files): mention it, and do not fix the user's files. Go to Step 9.
- **`APPROVAL_MISMATCH`**: the blueprint or the project changed after the preview, and nothing was written. Run `plan` again, show the new preview as is, and ask for approval again (Step 7). Never retry `apply` with a different code.
- **Output contains `WARNING: Rollback incomplete.`** (exit 1): the install failed and some files could not be restored. Show the whole output to the user verbatim in a code block, say that some files may not be in their state before the install and that the listed files must be checked by hand, and stop. Do not retry and do not fix files yourself.
- **`APPLY_WRITE_FAILED`** (exit 1): a file could not be read or written (for example a full disk or a missing permission). The blueprint is not the cause. Show the error lines as is, say whether the output ends with `Everything was rolled back.` or `Nothing was written.`, and stop. Do not change the blueprint and do not retry.
- **Any other failure** (exit 1; the output usually ends with `Everything was rolled back.` or `Nothing was written.`; if it only lists `[error]` lines, the draft no longer validates, so treat it like a Step 6 exit 1): nothing was installed. Fix the blueprint from the error lines and go back to Step 6; the user must approve the new preview. Do this at most 2 times. If it still fails, show the error lines as is, say that nothing was installed and that the draft is kept at its path, and stop.
- **Exit 2**: if the output says `Blueprint file is not valid JSON`, the draft changed after the preview: rewrite it as valid JSON and go back to Step 6 (new preview, new approval). Otherwise check the command and run it once more; if it fails again, report the message and stop.

### Step 9. Explain the result

Read `${CLAUDE_PLUGIN_ROOT}/references/usage-guide.md` and follow it.
