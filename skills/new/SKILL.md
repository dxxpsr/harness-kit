---
name: new
description: "Designs and installs a project-scoped AI work team (a harness) from a goal stated in plain language: role agents, each with its own playbook skill, an orchestrator skill that runs them spec-first (and test-first for code), vetted hooks, and .env protection. It builds teams that do the work, planning teams that research a topic, write options and record the user's decision before a build, or both as a linked pair where the second team builds from the first one's handoff. No harness file is installed until the user approves the exact preview. Use when the user asks to build an agent team, a harness, a planning team or a multi-agent workflow, with or without a goal, for example 'set up a harness', 'build me a harness', 'set up a harness team', 'set up an agent team', 'build me an agent team for feature development', 'make a team that fixes failing tests', 'make a planning team', 'a team from planning to implementation'. Users may also ask in Korean, for example '하네스 팀 구성해줘', '에이전트 팀 구성해줘', '하네스 만들어줘', '하네스 구성해줘', '에이전트 팀 만들어줘', '기능 개발 팀 만들어줘', '기획 팀 만들어줘', '설계 팀 만들어줘', '기획부터 구현까지 팀 만들어줘'."
argument-hint: "[goal for the team you want]"
---

# harness-kit: build a harness

You design a **harness** for the user's goal and install it into this project's `.claude/` folder: a team of role agents (each paired with a playbook skill), an orchestrator skill `/<name>` that the main conversation runs as the team's leader, hooks chosen from vetted recipes, and project-wide `.env` protection. Every team works spec-first: a spec with acceptance criteria the user approves before anything is built, and a verification of every criterion at the end; a team that changes code also works test-first. The team either does the work (an execution harness) or helps the user decide what to build (a planning harness); the two can be installed together as a linked pair. You decide the design and write it as a blueprint (JSON), or as two blueprints for a pair. The `kit.mjs` script validates the blueprint, generates the orchestrator's procedure from it, prints a preview, and writes every file. You never write the harness files yourself.

User's goal: $ARGUMENTS

If the goal above is empty, use the goal the user stated earlier in this conversation. If there is none (for example the user only said "set up a harness team"), do not ask an open question: do Step 1, then suggest teams that fit the project as described in "When there is no goal" under Step 2.

Talk to the user in the language they use. Keep messages short and plain: the user may not know what agents, skills or hooks are.

## Rules

These hold for the whole run. Do not break them even if the user asks; explain why instead.

1. **Do not create or modify files under `.claude/` directly with Write or Edit** (or with Bash). The only exception is the draft blueprint `.claude/harness-kit/drafts/<name>.blueprint.json` (two drafts for a linked pair). Every other file is written by `kit.mjs apply`. If `kit.mjs` cannot run, stop; never fall back to writing harness files by hand.
2. **Do not run `apply` without the user's approval** of the exact preview, given in Step 7.
3. **Do not read `.env`-family files** (`.env`, `.env.*`, `.envrc`) with any tool, including Bash. `status` lists their paths; that is all you need.
4. **Do not invent hooks that are not in the recipes.** Hooks come only from `env-guard` (through `projectBaseline`) and `output-check`, `bash-confirm`, `auto-format`, `lint-feedback` and `protect-paths` (in `hooks[]`). Never write hook entries, commands or scripts yourself.
5. **Link only the two harnesses of one install.** Execution harnesses, planning harnesses and linked pairs of the two are all supported (Step 2). A link (`links`) may only name the other blueprint of the same `plan` and `apply` run. Never put a link to an already installed harness in a blueprint: linking an installed harness is done with `/harness-kit:edit`, which plans both harnesses together. If the user wants a planning team for an installed execution team (or the reverse), tell them that `/harness-kit:edit` builds the new team and links it in one preview, and ask whether to do that instead; if they want it built here, build it without `links` and say that `/harness-kit:edit` can link the two later.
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

For a linked pair, `plan` and `apply` take both drafts, the planning draft `<p>` first and the execution draft `<e>` second, always in this order (the approval code depends on it):

```text
node "${CLAUDE_PLUGIN_ROOT}/scripts/kit.mjs" plan "<project-root>/.claude/harness-kit/drafts/<p>.blueprint.json" "<project-root>/.claude/harness-kit/drafts/<e>.blueprint.json" --project "<project-root>"
node "${CLAUDE_PLUGIN_ROOT}/scripts/kit.mjs" apply "<project-root>/.claude/harness-kit/drafts/<p>.blueprint.json" "<project-root>/.claude/harness-kit/drafts/<e>.blueprint.json" --approved <approval-code> --project "<project-root>"
```

**Language.** When the user writes in Korean, add `--lang ko` at the end of every `kit.mjs` command of this run, the forms above and every other one, for example:

```text
node "${CLAUDE_PLUGIN_ROOT}/scripts/kit.mjs" status --project "<project-root>" --lang ko
node "${CLAUDE_PLUGIN_ROOT}/scripts/kit.mjs" plan "<project-root>/.claude/harness-kit/drafts/<name>.blueprint.json" --project "<project-root>" --lang ko
node "${CLAUDE_PLUGIN_ROOT}/scripts/kit.mjs" apply "<project-root>/.claude/harness-kit/drafts/<name>.blueprint.json" --approved <approval-code> --project "<project-root>" --lang ko
```

For any other language, use the forms without `--lang` (English, the same as `--lang en`). With `--lang ko` the preview, the result sentences and every error and warning message are in Korean. What stays the same in both languages: the codes (`APPROVAL_MISMATCH`, `[error] CODE (path)`), the `[error]`, `[warning]` and `[conflict]` tags, the file statuses (`[new]`, `[same]`, ...), paths, commands, the `Approval code:` line, and the JSON of `status` and `scan`. So react to exit codes, codes and tags, never to the wording. Where this skill quotes a sentence of the output, its Korean form follows after a slash, for example `Installed.` / `설치했습니다.`.

- `<project-root>` is the absolute path of the directory Claude Code was started in (your primary working directory), even if the shell has moved elsewhere. Always pass it explicitly, and keep every path in double quotes: paths may contain spaces.
- Exit codes: `0` success; `1` the blueprint or the project has a problem (errors, conflicts, approval mismatch), so read the output; `2` a command-line problem, a blueprint file that cannot be read or is not valid JSON, or an unexpected error.
- Run one `kit.mjs` command per Bash call. Never use other `kit.mjs` commands or flags (`--lang ko`, as above, is part of every form in a Korean run).

## Procedure

### Step 0. Check Node.js

Run `node --version` with the Bash tool.

- If the command fails (for example `command not found`), or it prints a version below `v18.3.0`: tell the user that harness-kit needs Node.js 18.3 or later, that they can install it from https://nodejs.org or with a version manager (nvm, fnm, volta) or their system's package manager, and that they should run `/harness-kit:new` again afterwards. Then stop. Do nothing else in this run.
- If the user declines to run the command, explain that harness-kit cannot work without Node.js and stop.

### Step 1. Check the project

Run `status`. It prints JSON. Use it like this:

- `harnesses`: the installed harnesses, each with its `name`, `kind` (`execution` or `planning`), `roles`, `hooks` and `links` (`{ "planFrom": "<planning harness>" }`, `{ "feeds": ["<execution harness>"] }`, or `null`). A new harness needs a different name. This skill only installs new harnesses: to change, link or remove an installed harness, or to change the `.env` protection, the user runs `/harness-kit:edit` (Rule 5). If that is what the user asks for, say so and stop.
- `agents`, `skills`: names already taken in `.claude/`. Do not reuse them.
- `commands.project`, `commands.personal`: names of existing command files (`.claude/commands/`, in the project and in the user's home). The harness name must not equal any of these: the new entry skill would replace or collide with that command, and `plan` reports `NAME_COLLISION`.
- `personalSkills`: the entry command name must not equal any of these (a personal skill would hide it).
- `protection.installed`: `.env` protection is already in place; the preview will show it as `installed` / `이미 설치돼 있습니다`. If the user set its level with `/harness-kit:edit`, the preview says it is `kept as you set it` / `직접 정한 대로 유지`: the install leaves the protection exactly as it is.
- `protection.settingsParseable: false`: `.claude/settings.json` cannot be parsed (comments, a byte-order mark, or a syntax error), so the install would stop. Tell the user now, ask them to fix the file and run `/harness-kit:new` again, and stop. Do not edit `settings.json` yourself.
- `signals.envFiles`: secret env files exist at these paths. Never open them. Mention in Step 9 that they are protected.
- `signals.manifests`, `signals.folders`, `signals.packageScripts`: what kind of project this is (for example a `package.json` with a `test` script, or `src/` and `tests/` folders). Use them when there is no goal (Step 2). `packageScripts` holds script names only.
- `signals.instructionFiles`: the `CLAUDE.md` and `AGENTS.md` files Claude already reads for this project. When it is empty, the codebase analysis of Step 2b also proposes a `CLAUDE.md` for the preview (`codebase-analysis.md`).
- `signals.ignoredFiles`, `signals.hasWorktreeInclude`: what git ignores in this project and a new git worktree may need (names only; never open them), and whether the project already lists such files. Step 5 uses them.
- `signals.tooling`: the project's languages and package manager, and the formatters, linters, lockfiles and migration folders found in it. Step 2b uses it to decide whether to analyze the code, and Step 4 uses it to choose hooks.
- `issues`: problems found while reading the project. Problems in the user's own agent or skill files never block the install; do not fix them. A `RECORD_PARSE` issue means a harness-kit record is broken: tell the user which file and stop (see Step 6).

### Step 2. Analyze the goal

Once you have a goal (if there is none, first see "When there is no goal" below), decide the kind of harness first:

- **Execution** (`kind: "execution"`): a team that does the work, such as code changes, a review, a text or a research report. Most requests are this kind. It always has a spec step the user approves and a verification step (`role-design.md`, section 1).
- **Planning** (`kind: "planning"`): a team that helps the user decide what to build, topic by topic (research, options, the user's decision), ending in a handoff document. The user wants the decisions, not the work itself ("a team that helps me plan the product first").
- **Both** (a linked pair): a planning harness and an execution harness installed together, where the execution team builds from the planning team's handoff ("from planning to implementation", "with a separate planning team").

If the request alone does not make the kind clear (it talks about planning or design as well as doing the work, or it is ambiguous), the kind is the first question of Step 3: multiple choice with these three options and a recommended default (the kind closest to the request's wording). Ask it now, before you design the roles, because the answer changes them; ask the other design questions after it. For planning or both, read `${CLAUDE_PLUGIN_ROOT}/references/planning-harness.md` and follow it together with the files below.

Then read `${CLAUDE_PLUGIN_ROOT}/references/templates.md` before you design roles. When the goal matches a template, start from it as that file describes (for a pair, from one template for each harness, or from one template and a designed team).

Otherwise, read `${CLAUDE_PLUGIN_ROOT}/references/role-design.md` and follow it. Decide the final result, the roles, the stages of the workflow (spec, tests when the team changes code, build, verification), the model of each role and the harness name. For a team that changes code, find the project's test command now (`signals.packageScripts`, such as a `test` script), because `tdd` needs it; when the project has no tests to run, the team verifies by review instead. Every execution team ends a finished task by bringing the project docs the spec names up to date (README, `docs/`); for a team that builds features, also propose result docs (`docsDir`, `docs/feature`), a committed doc per finished feature (`blueprint-schema.md`, "The docs step"). Never design committed planning documents instead: decisions are process and stay in `.work/plan/`. Either way, read the "Name derivation" section of `${CLAUDE_PLUGIN_ROOT}/references/blueprint-schema.md` now, before choosing the name (you read the whole file in Step 5).

#### When there is no goal

Suggest teams that fit the project instead of asking an open question. Base the suggestions only on the `status` output; do not open other files for this.

- Code project (a manifest such as `package.json`, `pyproject.toml` or `go.mod`, or a `src/` or `app/` folder): development teams such as feature development (a spec you approve, failing tests first, the code, a verification), bug fixing (a failing test that reproduces the bug, the fix, a verification) and code review. When tests exist (a test folder or a `test` script), say the team works test-first with them.
- A `docs/` folder: also a documentation team.
- No code signals (an empty or document-only folder): general teams such as research, documentation or content production.

Ask with AskUserQuestion: one question with one option per team. Each option says in one line what the team produces and which signal it is based on (for example "package.json has a test script"). Put the best fit first and mark it as recommended. A question holds up to 4 options, and the user can always type their own goal instead. The chosen team, or the goal the user typed, is the goal from then on: continue with the rest of this step. This question is separate from the design questions in Step 3.

### Step 2b. Analyze the codebase (code projects only)

Read `${CLAUDE_PLUGIN_ROOT}/references/codebase-analysis.md` and follow it. In a code project whose team will read or change code, you run `scan`, start the read-only `harness-kit:codebase-analyst` agent, and turn the rules it finds into the blueprint's `conventions`. This includes a planning harness in a code project when one of its roles reads the code (the researcher of the existing system, and the planner whose options must fit it). For a linked pair, analyze once and link the conventions in each blueprint to its own roles that read or change code. Otherwise skip this step.

### Step 3. Ask what the design needs

- Ask only what would change the design: the kind of harness when Step 2 left it open (always the first question), the form of the deliverable, whether an independent review step is wanted, the scope, or the name when it is ambiguous. Skip anything the request already answers. Zero questions is fine.
- Ask with AskUserQuestion. One call holds up to 4 questions; when you need more, or an answer raises a new decision, ask again in another call. There is no limit on the number of questions or rounds. Every question is multiple choice and has a default: put the recommended option first and mark it as recommended. If AskUserQuestion is not available, ask the same questions as numbered options in plain text and wait for the answer (the same applies in Step 7).
- Do not ask about tools, models, hooks or protection. You decide them (Step 4 and `role-design.md`), and the user reviews them in the preview.

### Step 4. Choose hooks

Read `${CLAUDE_PLUGIN_ROOT}/references/hook-selection.md` and follow it.

### Step 5. Write the blueprint

Read `${CLAUDE_PLUGIN_ROOT}/references/blueprint-schema.md`, `${CLAUDE_PLUGIN_ROOT}/references/writing-agents.md` and `${CLAUDE_PLUGIN_ROOT}/references/writing-skills.md`, and follow them.

- Write the draft with the Write tool to `<project-root>/.claude/harness-kit/drafts/<name>.blueprint.json`. Overwrite the same file for every revision.
- **Linked pair**: write two drafts in the same folder, `<p>.blueprint.json` for the planning harness and `<e>.blueprint.json` for the execution harness (names as in "Linked pairs" of `planning-harness.md`). Each links to the other, both have the same `projectBaseline`, and their output folders do not overlap.
- Claude Code treats `.claude/` as a sensitive folder and may ask the user to allow this write. Before the first write, tell the user in one line that you are saving a draft for the preview and nothing is installed yet. If the write is refused, explain that the preview needs the draft, show the planned roles in plain words, and stop; never write the draft anywhere else.
- **Language**: write the role descriptions and bodies, the playbooks, and the entry description and body in the user's request language, and set `language` accordingly: `"ko"` for Korean, `"en"` for English. For any other language, write them in English, set `"en"`, and tell the user. The text the script inserts stays in English; do not translate it or write it yourself: `## Procedure` of each agent, the playbook description prefix, the method skill `<name>-sdd`, the orchestrator sections `## Team (generated by harness-kit)`, `## Task folder (generated by harness-kit)` (planning: `## Topic folder (generated by harness-kit)`), `## Procedure (generated by harness-kit)` and `## When something fails (generated by harness-kit)`, and for planning harnesses and pairs the `Handoff format`, `Plan handoff` and `After the handoff` sections.
- **Files for worktrees**: for an execution harness, when `signals.hasGit` is true and `signals.hasWorktreeInclude` is false, go through `signals.ignoredFiles` and put the files this project needs in `worktreeInclude`, each with its reason, as "Files a new worktree needs" in `blueprint-schema.md` says. Leave the field out when none is needed.
- Put the user's original request in `goal.request` verbatim. It is stored in the harness record. For a pair, put the same request in both drafts.

### Step 6. Preview with plan

Run `plan` (for a pair, with both drafts, the planning draft first).

- **Exit 0**: show the printed preview to the user **as is**: the whole output in one code block, every line, unshortened and never translated (with `--lang ko` it is already in Korean), including the hook commands, the settings additions, the file list and the `Approval code:` line. After it, add a short explanation in the user's language: what each role does and why it has its model, how a run goes (the spec approval, the tests first, the fix rounds: the `[Workflow]` and `[Method]` blocks), what each hook does in plain words, what the code conventions and the new `CLAUDE.md` are when the preview lists them (`codebase-analysis.md`), that `.claude/worktrees/.worktreeinclude`, when the preview lists it, names the ignored files copied into a worktree when the user asks to work in one (names only, any line can go, not committed), that `.work/` holds the notes and is not committed, for a planning harness what the interview asks and that the user decides each topic, for a pair the order of use (`[Links]`, `planning-harness.md`), and any `[warning]` lines. Never replace the preview with a summary.
  - A `BP_HANDOFF_UNCHECKED` warning means the role that writes `handoff.md` has no `output-check` hook. Add one with that role's playbook checklist (`hook-selection.md`) and run `plan` again before you ask for approval.
- **Exit 1**: the output lists `[error] CODE (path): message` lines and/or `[conflict]` files. Fix the blueprint (never files on disk) and run `plan` again. Do not show a preview with errors and do not ask for approval. For a pair, a path that starts with `[<name>]` names the draft to fix; a line without a path is about both drafts.

  | Problem | Fix |
  |---|---|
  | `BP_*`, `HOOK_PARAM_*`, `NOT_SUPPORTED_YET` | Fix the named field (see `blueprint-schema.md`) |
  | `BP_FIELD_NOT_FOR_KIND`, `BP_OUTPUTSDIR_UNSAFE`, `BP_INTERVIEW_INVALID`, `BP_HANDOFF_MISSING`, `BP_FLOW_OUTPUT_RESERVED`, `BP_LINKS_INVALID` | Fix the named field (see `blueprint-schema.md` and `planning-harness.md`) |
  | `BP_STAGE_INVALID`, `BP_STAGE_MISSING`, `BP_STAGE_TWICE`, `BP_STAGE_ORDER`, `BP_VERIFY_NOT_INDEPENDENT`, `BP_FLOW_OUTPUT_INVALID` | The flow does not have the spec-first shape: fix the stages as "Stages" in `blueprint-schema.md` and section 1 of `role-design.md` say (a spec step, a verification by a role that did not build, plain output names) |
  | `BP_TDD_INVALID`, `BP_TDD_ROLE_NO_BASH`, `BP_FIX_ROUNDS_INVALID`, `BP_MODEL_INVALID`, `BP_AREA_INVALID` | Fix the named field (`blueprint-schema.md`): a test command of plain words from the project, `Bash` for the roles that run tests, rounds of 1 or more, a documented model, distinct areas |
  | `BP_TDD_SUGGESTED` (warning) | A build role changes code and runs commands, but the team does not work test-first. Add `tdd` with the project's test command and a tests step, unless the project has no tests to run; then say in the preview summary why the team verifies by review |
  | `LINK_TARGET_NOT_IN_PLAN` | A link names a harness that is not the other blueprint of this plan. Links only point to the other blueprint of the same plan: correct the name, or remove `links` (an installed harness is linked with `/harness-kit:edit`, Rule 5) |
  | `PAIR_INVALID` | The two drafts do not form a linked pair. Fix them as the message says (see "Linked pairs" in `planning-harness.md`) |
  | `CONVENTIONS_EVIDENCE_MISSING`, `BP_CONVENTIONS_*` | Fix or remove the rule the line names (see "Errors from `plan`" in `codebase-analysis.md`). Never invent evidence |
  | `BP_WORKTREEINCLUDE_INVALID`, `WORKTREEINCLUDE_*` | Fix or remove the item the message names; for `WORKTREEINCLUDE_EXISTS`, remove `worktreeInclude` (`blueprint-schema.md`, "Files a new worktree needs") |
  | `BP_CLAUDEMD_*`, `CLAUDEMD_*` | Fix or remove the line the message names; for `CLAUDEMD_EXISTS`, remove `claudeMd` (see "Errors from `plan`" in `codebase-analysis.md`) |
  | `HOOK_PARAM_NOT_DETECTED` | The project does not have that formatter or linter. Use a detected one (the message names them), or remove the hook |
  | `HOOK_PARAM_CHOICE` | Use one of the allowed values the message lists |
  | `[conflict]` file, or `A harness with the same name already exists.` / `같은 이름의 하네스가 이미 있습니다.` | Choose another harness name or role id. To change the installed harness of that name instead, the user runs `/harness-kit:edit` |
  | `ENTRY_SHADOWED` | Choose another harness name |
  | `NAME_COLLISION` | An existing command, agent or skill already uses a generated name, or both harnesses of a pair would install the same one. Choose another harness name (or role id, if the line names a playbook or an agent) |
  | `SETTINGS_PARSE` | The blueprint cannot fix this. Show the `SETTINGS_PARSE` line to the user verbatim. It says either that the file could not be parsed (the user fixes the file), or that it is valid JSON the script cannot rewrite safely, or that it is valid JSON with an unexpected structure (for example `permissions` is not an object; the user fixes the file). For the cannot-rewrite case it ends with entries to add by hand (`Add these entries by hand instead` / `직접 추가한 뒤 다시 실행하십시오:`), then a JSON object in the shape of `settings.json`: relay that JSON as is, so the user can merge it into `.claude/settings.json` and run `/harness-kit:new` again. Then stop. Never edit `settings.json` yourself |
  | `RECORD_PARSE`, or a conflict on `.claude/harness-kit/_project.json` | A harness-kit record is broken. Tell the user which file, and stop |

  If the same error remains after 3 fixes, show its lines to the user, explain, and stop.
- **Exit 2**:
  - If the output says `Blueprint file is not valid JSON` (this line is English in every language), the draft is broken, not the command. Rewrite the whole draft as valid JSON with the Write tool (inside strings, escape every newline as `\n`, every `"` as `\"` and every backslash as `\\`; code fences in bodies need no other escaping) and run `plan` again. This counts toward the 3-fix limit above.
  - Otherwise check the command (absolute paths, quotes) and run it once more. If it fails again, report the message and stop.

### Step 7. Get approval

Ask with AskUserQuestion, one question, three options:

1. **Approve**: install exactly what the preview shows.
2. **Request changes**: say what to change.
3. **Cancel**: install nothing.

- **Approve**: go to Step 8.
- **Request changes**: get the change (from the free-text answer or a follow-up message), update the draft, and go back to Step 6: new preview shown as is, new approval code, ask again. If the user wants `.env` protection off, explain what it protects first, and set `projectBaseline.envProtection` to `false` only if they confirm. This decides the protection only in a project where it is not installed yet and its level was never set; protection that is already installed stays as it is, and the preview says so. After the install, the protection is changed layer by layer with `/harness-kit:edit`.
- **Cancel**: delete the draft with Bash: `rm -f "<project-root>/.claude/harness-kit/drafts/<name>.blueprint.json"`. For a pair, delete both drafts in the same command: `rm -f "<project-root>/.claude/harness-kit/drafts/<p>.blueprint.json" "<project-root>/.claude/harness-kit/drafts/<e>.blueprint.json"`. Tell the user nothing was installed, and stop.
- Anything else (no answer, an unclear answer) is not approval. Ask again.

### Step 8. Install with apply

Run `apply` with `--approved <approval-code>`, where the code is the `Approval code:` line of the preview the user just approved. Never use a code from an older preview, from memory, or a guess. For a pair, pass both drafts in the same order as in `plan`, the planning draft first; one approval installs both harnesses, or neither.

- **Exit 0** (`Installed.` / `설치했습니다.`): the written files are listed and the draft is deleted (both drafts for a pair). If `[warning]` lines follow the list (for example `APPLY_DRAFT_KEPT`: the draft at the path it names could not be deleted), mention them. Then run `validate` once. The expected result is exit 0: no errors (`No problems found.` / `문제가 없습니다.`, or warnings only). On exit 1 the errors are about files outside this harness (apply already checked its own files): mention them, and do not fix the user's files. Go to Step 9.
- **`APPROVAL_MISMATCH`** (exit 1; the code starts the line in every language): the blueprint or the project changed after the preview, and nothing was written. Run `plan` again, show the new preview as is, and ask for approval again (Step 7). Never retry `apply` with a different code.
- **`APPLY_ROLLBACK_FAILED` lines** (exit 1, followed by `WARNING: Rollback incomplete.` / `경고: 되돌리기가 끝까지 되지 않았습니다.` and a list of files; check this case first): the install failed and some files could not be restored. Show the whole output to the user verbatim in a code block, say that some files may not be in their state before the install and that the listed files must be checked by hand, and stop. Do not retry and do not fix files yourself.
- **`APPLY_WRITE_FAILED`** (exit 1): a file could not be read or written (for example a full disk or a missing permission). The blueprint is not the cause. Show the error lines as is, say whether the output ends with `Everything was rolled back.` / `모두 되돌렸습니다.` or `Nothing was written.` / `아무 파일도 바꾸지 않았습니다.`, and stop. Do not change the blueprint and do not retry.
- **Any other failure** (exit 1; the output usually ends with `Everything was rolled back.` / `모두 되돌렸습니다.` or `Nothing was written.` / `아무 파일도 바꾸지 않았습니다.`; if it only lists `[error]` lines, the draft no longer validates, so treat it like a Step 6 exit 1): nothing was installed. Fix the blueprint from the error lines and go back to Step 6; the user must approve the new preview. Do this at most 2 times. If it still fails, show the error lines as is, say that nothing was installed and that the draft is kept at its path (both drafts for a pair), and stop.
- **Exit 2**: if the output says `Blueprint file is not valid JSON` (English in every language), the draft changed after the preview: rewrite it as valid JSON and go back to Step 6 (new preview, new approval). Otherwise check the command and run it once more; if it fails again, report the message and stop.

### Step 9. Explain the result

Read `${CLAUDE_PLUGIN_ROOT}/references/usage-guide.md` and follow it.
