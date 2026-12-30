# Blueprint schema

The blueprint is the only thing you write for a harness. It is a JSON file; `kit.mjs` validates it, renders every file from it, shows the preview, and installs. Read this before Step 5 of `/harness-kit:new`, together with `writing-agents.md` and `writing-skills.md` (agent, playbook and entry bodies), and in Step 4 of `/harness-kit:edit`, which changes an installed harness through the same blueprint ("Edit plans" below).

You write only text and choices. The script builds all frontmatter, hook configuration, `settings.json` entries, file paths and records. Never add fields to get around that.

## Draft path

- Write the blueprint with the Write tool to `<project-root>/.claude/harness-kit/drafts/<name>.blueprint.json`, where `<name>` is the harness `name` below.
- This draft is the only file under `.claude/` you may create or change yourself. Overwrite it for each revision.
- Pass its absolute path to `plan` and `apply`. A successful `apply` deletes it; on cancel, delete it yourself.
- **Linked pair** (`planning-harness.md`): write two drafts in the same folder, `<p>.blueprint.json` (the planning harness) and `<e>.blueprint.json` (the execution harness). Pass both to `plan` and `apply`, the planning draft first, in the same order both times. A successful `apply` deletes both; on cancel, delete both.
- **Edit** (`/harness-kit:edit`): the drafts go in the same folder, one per harness of the change, each the complete blueprint the harness should have after it (an installed harness's starts from the blueprint `kit.mjs show <name>` prints). They are passed to `plan --edit` and `apply --edit` the same way.

## Fields

Every field below is required unless marked optional. An empty or missing required string gives `BP_FIELD_MISSING`.

| Field | Type | What to put | Rule (error or warning code) |
|---|---|---|---|
| `schemaVersion` | number | `2` | Must be `2` (`BP_SCHEMA_VERSION`). A `1` is a blueprint from before harness-kit 0.2.0: reshape it (`editing.md`, "Reshaping a harness from before 0.2.0") |
| `name` | string | Harness name; also the entry command `/<name>` | Lowercase letters, digits, hyphens; 2-40 characters; must not end with `-playbook`, `-conventions` or `-sdd`, the endings of the skills the script generates (`BP_NAME_INVALID`). An execution harness also installs `<name>-sdd`, which must fit in 40 characters (`BP_AGENT_NAME_TOO_LONG`). See "Name derivation" |
| `kind` | string | `"execution"` (a team that does the work) or `"planning"` (a team that writes plan documents, see `planning-harness.md`) | Anything else is `BP_KIND_INVALID`. The kind decides which of `workDir`, `outputsDir`, `interview` and `links` belong to the blueprint |
| `language` | string | `"ko"` or `"en"`: the language of the bodies you write | `BP_LANGUAGE_INVALID` otherwise |
| `goal.request` | string | The user's original request, verbatim, in their language | It is stored in the harness record, which is committed |
| `goal.summary` | string | One sentence: the refined goal | |
| `workDir` | string (execution only) | The folder of the task folders. Default `.work/sdd` | Required on an execution blueprint. Relative path inside the project: no leading `/`, no `..`, no backslash, no drive letter (`BP_WORKDIR_UNSAFE`). On a planning blueprint: `BP_FIELD_NOT_FOR_KIND` |
| `outputsDir` | string (planning only) | The folder of the topic folders. Default `.work/plan` | Required on a planning blueprint (`BP_FIELD_MISSING`). Same path rule as `workDir` (`BP_OUTPUTSDIR_UNSAFE`). On an execution blueprint: `BP_FIELD_NOT_FOR_KIND` |
| `docsDir` | string (optional, execution only) | The folder of the result docs: one committed document per finished feature, about what it does now, written after a verification without a failed criterion ("The docs step" below). `docs/feature` for a team that builds features in code; leave it out for a team whose result is itself the document (content, reports) or that builds nothing (review) | A safe relative path (`BP_DOCSDIR_UNSAFE`), not under `.work/` or `.claude/` (`BP_DOCSDIR_NOT_COMMITTED`), neither the `workDir` nor inside it or around it (`BP_DOCSDIR_OVERLAP`). Empty: `BP_FIELD_MISSING`. On a planning blueprint: `BP_FIELD_NOT_FOR_KIND`. In a pair or a link, the planning `outputsDir` may not overlap it (`PAIR_INVALID`, `LINK_FOLDERS_OVERLAP`) |
| `interview` | string[] (planning only) | The key questions the leader asks the user while framing the topic (`planning-harness.md`, "The interview") | Required on a planning blueprint: at least one item, each a non-empty question on a single line (`BP_INTERVIEW_INVALID`); no dynamic-context commands (`BP_DYNAMIC_COMMAND`). No upper limit. On an execution blueprint: `BP_FIELD_NOT_FOR_KIND` |
| `fixRounds` | number (optional) | Execution: how many fix rounds follow a failed verification; planning: how many revision rounds follow the review. Default `2`; the preview shows it | A whole number of 1 or more (`BP_FIX_ROUNDS_INVALID`). No upper bound |
| `tdd` | object (optional, execution only) | Present on a harness that changes code and has tests to run: `{ "testCommand": "npm test", "verifyCommands": ["npm run lint", "npm test"] }`. `verifyCommands` is optional (default: the test command alone). Leave `tdd` out when the team does not change code or the project has no tests to run | Only these keys; each command one line of plain words separated by single spaces, at most 200 characters, without quotes, `;`, `&`, `|`, `<`, `>`, `$`, backquotes or globs, and not a watch run (`BP_TDD_INVALID`). With `tdd` the flow needs a `tests` step (`BP_STAGE_MISSING`), and the roles of the tests, build and verify steps need `Bash` (`BP_TDD_ROLE_NO_BASH`). In a code project without `tdd`, a build role with `Edit` and `Bash` gives the warning `BP_TDD_SUGGESTED`. On a planning blueprint: `BP_FIELD_NOT_FOR_KIND` |
| `roles` | array | One or more roles (see `role-design.md`) | Empty: `BP_ROLES_EMPTY` |
| `roles[].id` | string | Short job name: `planner`, `writer`, `reviewer` | Same pattern as `name` (`BP_ROLE_ID_INVALID`); unique (`BP_ROLE_ID_DUPLICATE`); `<name>-<id>-playbook` must be 40 characters or fewer (`BP_AGENT_NAME_TOO_LONG`) |
| `roles[].title` | string | Display name in the request language | Kept in the record |
| `roles[].description` | string | The agent's description: what it does and which workflow uses it | See `writing-agents.md` |
| `roles[].responsibility` | string | One line; shown in the preview's `[Roles]` list | |
| `roles[].tools` | string[] | Minimal tool list (see `role-design.md`) | Non-empty array of strings (`BP_TOOLS_INVALID`). Unknown names warn (`BP_TOOL_UNKNOWN`). Known: `Read`, `Write`, `Edit`, `Glob`, `Grep`, `Bash`, `WebSearch`, `WebFetch`, `NotebookEdit`, `Agent`, `Skill`, `TodoWrite`, `AskUserQuestion`, and `mcp__*` |
| `roles[].body` | string | Agent body (markdown) | See `writing-agents.md`. No dynamic-context commands (`BP_DYNAMIC_COMMAND`, see `writing-skills.md`) |
| `roles[].playbook.description` | string | What procedure the playbook holds and when the agent follows it | See `writing-skills.md` |
| `roles[].playbook.body` | string | Playbook body (markdown) | See `writing-skills.md`. No dynamic-context commands (`BP_DYNAMIC_COMMAND`) |
| `roles[].model` | string (optional) | The model you propose for the role (`role-design.md`, "Models"): `"opus"` for judgment-heavy work, `"sonnet"` for formulaic work. Absent: the agent uses the main conversation's model | `opus`, `sonnet`, `haiku`, `inherit`, or a full model id starting with `claude-` (`BP_MODEL_INVALID`) |
| `roles[].area` | string (optional, execution only) | For a build role that owns one part of the project (`backend`, `web`): the name the AC table's area column uses. Consecutive build steps whose roles all have an area run in parallel | Lowercase letters, digits, hyphens (`BP_AREA_INVALID`); the roles of one parallel group have different areas (`BP_AREA_INVALID`). On a planning blueprint: `BP_FIELD_NOT_FOR_KIND` |
| `flow` | array | One step per output file, in run order (see "Stages") | Empty: `BP_FIELD_MISSING`. A role missing from `flow` is never called (warning `BP_ROLE_NOT_IN_FLOW`) |
| `flow[].step` | number | `1`, `2`, `3`, ... matching the array order | Must equal the position in the array, starting at 1 (`BP_FLOW_STEP_INVALID`) |
| `flow[].role` | string | A role `id` | Must exist in `roles` (`BP_FLOW_ROLE_UNKNOWN`). A role may do more than one step (the spec and the contract, the tests and the verification) |
| `flow[].stage` | string | What the step is in the generated procedure: execution `research`, `spec`, `contract`, `tests`, `build`, `verify`; planning `research`, `options`, `review`, `record` | One of the kind's stages (`BP_STAGE_INVALID`), in the order of "Stages" (`BP_STAGE_ORDER`, `BP_STAGE_MISSING`, `BP_STAGE_TWICE`) |
| `flow[].input` | string | Plain words: `the feature request the user gave` for the first step, otherwise the earlier documents (`the approved spec`) | Printed into the entry skill body, so no dynamic-context commands (`BP_DYNAMIC_COMMAND`) |
| `flow[].output` | string | A plain lowercase markdown name for the step's note (`spec.md`, `notes.md`). The file in the task folder is named after it: `<NN>_<role>_<output>` (`01_spec-writer_spec.md`); a research step writes one `<NN>_<role>_<angle>.md` per angle | Safe (`BP_FLOW_OUTPUT_UNSAFE`) and a plain name of lowercase letters, digits and hyphens ending in `.md` (`BP_FLOW_OUTPUT_INVALID`). The step's role needs `Write` (warning `BP_ROLE_CANNOT_WRITE`). Planning: the last step, the record, must write exactly `handoff.md` (`BP_HANDOFF_MISSING`), unprefixed, and no other step may write `handoff.md` (`BP_FLOW_OUTPUT_RESERVED`) |
| `entry.description` | string | What `/<name>` does, what to pass, and when to use it: the orchestrator also starts from a plain request (`writing-skills.md`, "Entry skill description") | See `writing-skills.md` |
| `entry.argumentHint` | string (optional) | Placeholder shown after the command, e.g. `"[feature request]"` | If present, a non-empty string (`BP_FIELD_MISSING`); leave the field out otherwise |
| `entry.body` | string | Entry skill body: only the domain parts the generated sections cannot say (`writing-skills.md`, "Entry body structure") | See `writing-skills.md`. No dynamic-context commands (`BP_DYNAMIC_COMMAND`) |
| `hooks` | array | Harness-owned hooks; `[]` if none | See `hook-selection.md`. Planning: without an `output-check` scoped to the role of the last step (the one that writes `handoff.md`), `plan` warns `BP_HANDOFF_UNCHECKED` |
| `hooks[].recipe` | string | `"output-check"`, `"bash-confirm"`, `"auto-format"`, `"lint-feedback"` or `"protect-paths"` | Unknown recipe: `BP_HOOK_RECIPE_UNKNOWN` |
| `hooks[].scope` | string | `"role:<id>"` (or `"entry"`) | Must name a defined role, and the recipe must allow the scope (`BP_HOOK_SCOPE_INVALID`) |
| `hooks[].params` | object | The recipe's parameters; see "Hook parameters" below | `HOOK_PARAM_MISSING`, `HOOK_PARAM_TYPE`, `HOOK_PARAM_PATTERN`, `HOOK_PARAM_CHOICE`, `HOOK_PARAM_NOT_DETECTED` (see below) |
| `projectBaseline.envProtection` | boolean | `true` | `false` only when the user explicitly turns protection off. Once the user set a protection level with `/harness-kit:edit`, installs and edits ignore `projectBaseline` and keep that level |
| `projectBaseline.envExceptions` | string[] | `[".env.example"]`; `[]` is allowed | Only template files with no real values: each name starts with `.env`, uses only letters, digits, `.`, `_`, `-`, and ends with `.example`, `.sample`, `.template` or `.dist` (any case) (`BP_ENV_EXCEPTION_INVALID`). At most 10 (`BP_ENV_EXCEPTIONS_TOO_MANY`). `.env`, `.envrc`, `.env.local` and the like are always rejected |
| `conventions` | object (optional) | The code conventions from the codebase analysis; leave it out when the code was not analyzed | See "Code conventions" below (`BP_CONVENTIONS_*`, `CONVENTIONS_EVIDENCE_MISSING`) |
| `claudeMd` | object (optional) | The `CLAUDE.md` the install creates, for a project that has no instructions for Claude; leave it out otherwise | See "The project's CLAUDE.md" below (`BP_CLAUDEMD_*`, `CLAUDEMD_*`). The install record never stores `claudeMd` |
| `worktreeInclude` | array (optional) | Only on an execution blueprint: the `.claude/worktrees/.worktreeinclude` the install creates, `[{ "pattern", "reason" }]`, for a git project that has none; leave it out when a new worktree needs no ignored file | See "Files a new worktree needs" below (`BP_WORKTREEINCLUDE_INVALID`, `WORKTREEINCLUDE_*`); on a planning blueprint: `BP_FIELD_NOT_FOR_KIND`. The install record never stores `worktreeInclude` |
| `links` | object (optional) | Only for a linked harness: `{ "planFrom": "<p>" }` on the execution blueprint, `{ "feeds": ["<e>"] }` on the planning blueprint. Leave it out otherwise | An object with only these keys; each name follows the `name` rule and is not this harness's own name; `feeds` is a non-empty list without duplicates (`BP_LINKS_INVALID`). `planFrom` on a planning blueprint or `feeds` on an execution blueprint: `BP_FIELD_NOT_FOR_KIND`. In an install, the linked harness must be the other blueprint of the same plan (`LINK_TARGET_NOT_IN_PLAN`, see "Linked pairs"); in an edit plan, an installed harness or another blueprint of the plan that links back (see "Edit plans") |
| `overrides` | array (optional) | Only in the edit draft of an installed harness: `{ "path", "baseHash", "content" }` for each file the user edited by hand that the change touches, when `plan --edit` asks for it (`editing.md`, "Files the user edited: overrides"). Leave it out otherwise | An array of objects with only these keys: a path, a 64-character lowercase hex hash and non-empty content, each path once (`OVERRIDE_INVALID`); no dynamic-context commands in the content (`BP_DYNAMIC_COMMAND`). The content goes through the same file checks as a rendered file. The other override codes are in "Edit plans". The install record never stores `overrides` |
| `sharedSkills` | (optional) | Leave it out | Any non-empty value is `NOT_SUPPORTED_YET` in this version |

`plan` reports every problem at once as `[error] CODE (path): message` or `[warning] CODE (path): message`. The `path` names the blueprint field to fix. A draft whose JSON is not an object gives `BP_NOT_OBJECT`. For a pair, each path starts with the harness name in brackets (`[blog] links.planFrom`) so you know which draft to fix, and a line without a path is about both drafts.

## Stages

Every flow step has a stage. The script builds the orchestrator's procedure from the stages, so the order is fixed (`role-design.md` explains each):

| Kind | Order | Rules |
|---|---|---|
| Execution | `research`* → `spec` → `contract`? → `tests` → `build`+ → `verify` | Exactly one `spec` and one `verify` (the last step); at most one `contract`; one or more `build` steps; any number of `research` steps before the spec. A `tests` step exactly when the blueprint has `tdd` (without `tdd`: `BP_STAGE_INVALID`). The verify role is not a build role (`BP_VERIFY_NOT_INDEPENDENT`) |
| Planning | `research`* → `options` → `review`? → `record` | Exactly one `options` and one `record` (the last step, writing `handoff.md`); at most one `review`, done by another role than the options (`BP_VERIFY_NOT_INDEPENDENT`) |

- `BP_STAGE_MISSING`: a required stage is missing (with `tdd`: the `tests` step). `BP_STAGE_TWICE`: a stage that may appear once appears again. `BP_STAGE_ORDER`: a step comes before a stage it must follow; only the first one is reported.
- Between the steps the script adds the leader's gates: the task check before everything, the user's approval of the spec, the freezes after the spec (and contract) and after the tests, the fix rounds after a failed verification, the docs step after a verification without failures, the report, and the lessons step (planning: the status check, the question framing, the user's decision before the record).

## The docs step

Every execution harness ends a task whose verification has no failure by bringing the project docs up to date, so the docs teammates read always match the project. The script generates the whole step; the blueprint only chooses whether there are also per-feature result docs (`docsDir`).

- **Approved with the spec**: the spec format has a `Docs:` line in its scope: every doc the task creates or updates (the project docs the change makes outdated, such as the README, `docs/`, API references; with `docsDir` also the feature's result doc), or `none` and why. The user approves it with the criteria.
- **When**: after the verification, only when no criterion failed (a `user:` criterion left for the user does not count). A stopped task changes no doc.
- **Who**: the role of the spec step, continued with SendMessage: it already holds the spec, the contract's domain and the list. Its role body and playbook describe the step (`role-design.md`), and its checklist labels the step's items `Docs:` (`hook-selection.md`); an `output-check` on that role without a `Docs:` item gives the warning `BP_DOCS_UNCHECKED`. It needs `Write`; it does not need `Bash`.
- **Rules** (in the method skill): the current state only, in each doc's own structure and style; `CHANGELOG.md` gets one new entry only when the project keeps one; `CLAUDE.md` and other agent instruction files only when the spec names them, and only their wrong statements (a new working rule gets there only through the lessons step below). Never task folder paths or `.work/`, task names, `AC-<n>`, versioned or step files, `00_input.md`, `handoff.md`, freeze files, dates of changes outside a changelog, the user's words, who decided, change history.
- **Check**: the leader runs `node <helper> docs --work <workDir> <files>`, which fails on those process details (in a file git tracks, only on the lines added since the last commit), and sends findings back to the role.
- **Code and tests**: the same holds for the comments of the code and tests a task changes (the method skill's "Comments in code and tests"): `node <helper> clean --task <task> --work <workDir>` runs in the acceptance tests step before the freeze (with `tdd`) and in the verification, where a finding is a failure of the role that wrote the line. `AC-<n>` is allowed only in acceptance tests: files tagged with this task or with any task that has a folder in the work folder, since a later task may edit an earlier feature's acceptance tests.
- **Result docs** (`docsDir`, `docs/feature` for a team that builds features in code): one committed doc per feature, `<docsDir>/<group>/<feature>.md`, where `<group>` is a product area (`checkout`, `accounts`), not the build area of the AC table (`backend`, `web`). Format: What it does, Rules (each with the test that checks it), States, Limits, Code. Rewritten when a later task changes the feature.
- A planning harness writes no docs. When it feeds an execution harness with `docsDir`, its research and options steps are given that folder as the description of what is built now.

## The lessons step

After the report, the leader of an execution harness may propose lines for the project's instruction file (`CLAUDE.md`, or the `AGENTS.md` Claude reads). The script generates the whole step; no blueprint field turns it on or off, and a planning harness has none.

- **Noted during the run**: the leader writes `- LESSON noted: <rule> | <what happened>` to `00_input.md` when the user corrects how the work is done, or a failure comes from a fact about the project that neither the code nor the instruction file states.
- **Proposed rarely**: only what came up for the second time, what the user stated as a standing rule, a failure in the task that anyone new to the project would run into, or a line of the file that is wrong now; a correction made once is only noted; and only when it holds for the whole project and the code does not show it. Without such a lesson the step says nothing.
- **The user chooses**: the leader shows the exact lines and writes only the chosen ones. It marks each `LESSON added` or `LESSON declined`, and never proposes a declined one again.

## Worktrees

Every execution harness can run a task in a git worktree, only when the user asks for one (for the task, or as a standing rule in the project's instruction file). The script generates all of it; no blueprint field turns it on or off, and a planning harness has none, because it writes no project files. Do not write worktree rules into an entry body, a role or a playbook.

- **Where**: `.claude/worktrees/<task>/` in the project (Claude Code's own place for worktrees), on the new branch `<task>` (or `--branch <name>`) from the last commit, created by `node <helper> worktree <task>`. The command writes `.claude/worktrees/.gitignore` (`*`) the first time; the root `.gitignore` is never touched, and an install creates nothing.
- **Ignored files**: the command copies the files that match `.claude/worktrees/.worktreeinclude` (`.gitignore` syntax, paths from the project folder; without it, the `.worktreeinclude` of the project root) and that git ignores, such as `.env`. It prints their names, never their contents, and leaves out `.work/`. It also names the ignored files it did not copy. An install creates the first one when the project has neither ("Files a new worktree needs" below); afterwards the leader proposes a line when a task needs a file that is missing, and writes it only when the user agrees.
- **What goes where**: code, tests and docs in the worktree; the task folder in the project folder, because it is not committed and removing a worktree deletes it.
- **How the team works in it**: the session stays in the project folder and every path starts there. `coverage`, `run`, `verify` and `clean` take `--worktree <task>` right after their name; `coverage` and `clean` stop when the task has a worktree and the option is missing. The test lock is one for the project and its worktrees.
- **Hooks**: `protect-paths` applies its rules to the same path inside a worktree; `auto-format` and `lint-feedback` run in the worktree, with its own installed tool or else the project's.
- **Limits**: only from the top folder of a repository with at least one commit. Installed dependencies are not in a new worktree: the leader installs them there.

## Hook parameters

Which hooks to add, and on which roles, is decided in `hook-selection.md`. Each recipe takes these `params`:

| Recipe | `params` | Rules |
|---|---|---|
| `output-check` | `{ "checklist": [ ... ] }` | Required: 1-10 non-empty strings, copied from that role's playbook checklist |
| `bash-confirm` | `{}`, or `{ "extra": [ ... ] }` | Optional: up to 20 command prefixes, each starting with a letter or digit and using only letters, digits, spaces and `. _ : / @ + = -`, up to 80 characters (`"npm run deploy"`) |
| `auto-format` | `{ "formatter": ["prettier"] }` | Required: exactly one of `prettier`, `biome`, `black`, `ruff`, `gofmt`, `rustfmt`, and it must be in `signals.tooling.formatters` |
| `lint-feedback` | `{ "linter": ["eslint"] }` | Required: exactly one of `eslint`, `biome`, `ruff`, and it must be in `signals.tooling.linters` |
| `protect-paths` | `{ "paths": [ ... ] }` | Required: 1-30 relative file names, folders (trailing `/`) or patterns with `*` or `**`; no leading `/`, no `..`, no backslash, no spaces; up to 200 characters each (`"package-lock.json"`, `"migrations/"`) |

Error codes:
- `HOOK_PARAM_MISSING`: a required parameter is missing or empty.
- `HOOK_PARAM_TYPE`: the value is not an array of non-empty strings, or it has too many items.
- `HOOK_PARAM_PATTERN`: an item has characters or a shape the recipe does not allow.
- `HOOK_PARAM_CHOICE`: an item is not one of the allowed values; the message lists them.
- `HOOK_PARAM_NOT_DETECTED`: the formatter or linter was not found in this project; the message names the detected ones. Use one of them or remove the hook.

## Code conventions

`conventions` holds the rules the codebase analysis found (`codebase-analysis.md`). Copy them from the analysis; never write rules yourself.

```text
"conventions": {
  "analyzedAt": "2026-12-09",
  "commit": "a1b2c3d",
  "roles": ["implementer", "tester", "reviewer"],
  "sections": [
    { "title": "Architecture",
      "rules": [
        { "text": "Routes are registered in src/server.js, and each route calls a handler from the module of its resource.",
          "evidence": ["src/server.js", "src/users.js:12-30"], "confidence": "high" } ] }
  ]
}
```

| Field | What to put | Rule (error code) |
|---|---|---|
| `analyzedAt` | The analysis date | `YYYY-MM-DD`, a real date (`BP_CONVENTIONS_INVALID`) |
| `commit` | `git.head` from `scan`, or `null` outside a git repository | `null` or 7-40 hex characters (`BP_CONVENTIONS_INVALID`) |
| `roles` | The ids of the roles that read or change code | Non-empty, no duplicates (`BP_CONVENTIONS_INVALID`); every id must exist in `roles` (`BP_CONVENTIONS_ROLE_UNKNOWN`) |
| `sections[].title` | A section name from the analysis (`Architecture`, a package path in a monorepo) | Non-empty, one line (`BP_CONVENTIONS_INVALID`); `sections` and each `rules` must be non-empty |
| `sections[].rules[].text` | The rule, as the analysis wrote it | Non-empty, one line (`BP_CONVENTIONS_INVALID`); no dynamic-context commands (`BP_DYNAMIC_COMMAND`) |
| `sections[].rules[].evidence` | The project files the rule is based on, relative to the project root, optionally with `:N` or `:N-M` lines | Non-empty (`BP_CONVENTIONS_NO_EVIDENCE`); safe relative file paths (`BP_CONVENTIONS_EVIDENCE_UNSAFE`); never a secret file such as `.env` or a key (`BP_CONVENTIONS_EVIDENCE_SECRET`); every file must exist in the project (`plan` gives `CONVENTIONS_EVIDENCE_MISSING`) |
| `sections[].rules[].confidence` | `"high"` or `"medium"`, as the analysis gave it | Anything else is `BP_CONVENTIONS_INVALID` |

- The script renders the rules into one skill, `<name>-conventions`, and lists it in the `skills` of every role in `roles`, after its playbook. Its name must fit in 40 characters, so the harness name has at most 28 characters when there are conventions (`BP_CONVENTIONS_NAME_TOO_LONG`).
- The preview shows every rule with its confidence and evidence, and the install record keeps the date and the commit.
- How to fix each error: "Errors from `plan`" in `codebase-analysis.md`. Never invent evidence.

## The project's CLAUDE.md

`claudeMd` comes from the codebase analysis (`codebase-analysis.md`, "The project's CLAUDE.md"). It has up to three lists, `commands`, `conventions` and `gotchas`, which become the sections `# Commands`, `# Conventions` and `# Gotchas` of `CLAUDE.md` in the project root:

```text
"claudeMd": {
  "commands": [{ "text": "Run one test file: `node --test tests/users.test.js`", "evidence": ["package.json"] }],
  "gotchas": [{ "text": "The integration tests need `DATABASE_URL`", "evidence": ["README.md:31"] }]
}
```

| Code | Meaning | Fix |
|---|---|---|
| `BP_CLAUDEMD_INVALID` | Not this shape: another section, a list that is no array, a text that is empty or longer than one line, or no line at all | Fix the named field; remove `claudeMd` when it has no line |
| `BP_CLAUDEMD_IMPORT` | A word outside backquotes starts with `@`: Claude Code would import the file it names | Put the word in backquotes |
| `BP_CLAUDEMD_EVIDENCE` | A line without evidence, or evidence that is not a safe path or is a secret file (the rules of `conventions` evidence) | Fix the path, or remove the line |
| `CLAUDEMD_EVIDENCE_MISSING` | An evidence file does not exist in the project | Fix the path, or remove the line |
| `CLAUDEMD_EXISTS` | The project, or a folder above it, has a `CLAUDE.md` or an `AGENTS.md` (also `apply`, when it appeared after the preview) | Remove `claudeMd` |
| `CLAUDEMD_TWICE` | More than one blueprint of the plan has `claudeMd` | Keep it in one; in a linked pair, the execution blueprint |

The file is written once. No record lists it, so `validate` never reports it, no later edit changes it, and it stays when the harness is removed or the change is undone.

## Files a new worktree needs

A git worktree holds only committed files. `worktreeInclude` creates `.claude/worktrees/.worktreeinclude`, the list of ignored files to copy into each new worktree, and the folder's `.gitignore` (`*`) when it is missing: the list is not committed, and the root `.gitignore` is not changed. Only the harness's `sdd.mjs worktree` reads it. For the worktrees Claude Code makes itself (`claude --worktree`, isolated subagents, the desktop app) it reads only a `.worktreeinclude` in the project root, so tell a user of those to copy the file there. Every project needs other files, so choose them for this one:

```text
"worktreeInclude": [
  { "pattern": "apps/api/.env", "reason": "The API reads its database URL from it at start" },
  { "pattern": "packages/database/.env", "reason": "Prisma commands need the connection string" },
  { "pattern": "certs/", "reason": "The local HTTPS server loads its certificate from here" }
]
```

1. **When**: an execution harness, `signals.hasGit` is true and `signals.hasWorktreeInclude` is false. A list in either place makes that signal true; then leave the field out (a new file would be read instead of the one in the root), and if `signals.ignoredFiles` shows a file it seems to miss, say so after the preview instead.
2. **Candidates**: `signals.ignoredFiles` lists what git ignores in this project, names only, without dependencies, build output and caches. Never open a file of the list: judge by its name, its folder and what the committed files say (the README's setup steps, `.env.example`, the scripts, the compose file, the config that loads it).
3. **Take** what the project needs to build, test or start: `.env` files of each app or package, local settings (`config/local.json`, `appsettings.Development.json`, `local.settings.json`), local certificates or keys the dev server loads, small local test data.
4. **Leave out** what a worktree makes itself (dependencies, builds, caches, generated code such as a Prisma client), editor and tool settings, instruction files for agents (the session reads those of the project folder), folders that are repositories of their own, large data, and credentials nothing in the project loads. When you cannot tell what a file is for, ask the user or leave it out and name it after the preview.
5. **Pattern and reason**: `.gitignore` syntax, relative to the project. A pattern with a `/` in it names that one place (`apps/api/.env`); one without matches in every folder (`.env.local`). Prefer the exact path; use `apps/*/.env` when many apps have the same file. The reason is one line in the user's language and becomes the comment above the pattern. Neither may hold a value.

| Code | Meaning | Fix |
|---|---|---|
| `BP_WORKTREEINCLUDE_INVALID` | Not a non-empty list of `{ pattern, reason }`; a pattern with `..`, spaces or a leading `/`; the same pattern twice; or something never copied (`node_modules`, `.git`, a virtual environment, `.work/`, `.claude/worktrees/`) | Fix or remove the named item |
| `WORKTREEINCLUDE_EXISTS` | The project has a `.worktreeinclude`, in `.claude/worktrees/` or in its root (it may have appeared since `status`) | Remove `worktreeInclude`; name the missing lines to the user |
| `WORKTREEINCLUDE_TWICE` | More than one blueprint of the plan has it | Keep it in one |

The file is written once. Like `CLAUDE.md`, no record lists it, no later edit changes it, and it stays when the harness is removed or the change is undone.

## Linked pairs

Two blueprints passed to one `plan` form a linked pair: one planning and one execution harness installed together (`planning-harness.md`, "Linked pairs"). After each blueprint passes the checks above, `plan` checks them as a whole, and every error stops the plan before any file is rendered:

| Code | When | Fix |
|---|---|---|
| `LINK_TARGET_NOT_IN_PLAN` | A link names a harness that is not the other blueprint of this plan, including any link in a single blueprint | Name the other blueprint of the pair, or remove `links`. An installed harness is linked with `/harness-kit:edit` ("Edit plans" below) |
| `PAIR_INVALID` | The two blueprints have the same name; are not one planning and one execution blueprint; the planning `links.feeds` does not name the execution harness, or the execution blueprint has no `links.planFrom`; their `projectBaseline` values differ; or their output folders (`outputsDir`, `workDir`) are the same or one lies inside the other, or the planning `outputsDir` overlaps the execution `docsDir` | Fix it as the message says: different names (`<domain>-plan`, `<domain>`), one blueprint of each kind, links on both sides, the same `projectBaseline`, the default folders `.work/plan` and `.work/sdd` |
| `NAME_COLLISION` | Both harnesses would install an agent or skill of the same name (role `writer` of `blog-plan` and role `plan-writer` of `blog` both make `blog-plan-writer`) | Change one of the role ids, or a harness name |

## Edit plans

`/harness-kit:edit` plans a change with `plan --edit`: any number of blueprints (an installed harness's blueprint changes it, any other installs a new harness) and `--remove <name>` for each harness to remove. A protection change is a plan of its own, `plan --protection <level>`, with no blueprint. What happens to each file, and how the user's edits, backups, removals, links and protection levels work, is in `editing.md`. On top of the checks above, an edit plan reports these codes (a pair's rules do not apply to it; its links are checked as below instead):

| Code | Level | When | Fix |
|---|---|---|---|
| `OVERRIDE_NOT_IN_EDIT` | error | A blueprint has `overrides`, but it is not planned with `--edit`, or its harness is not installed (a new harness has no files the user edited) | Remove `overrides`, or plan the change with `--edit` |
| `OVERRIDE_PATH_UNKNOWN` | error | An override's `path` is not an agent or skill file this blueprint renders for its harness (hook scripts never take overrides) | Use a path from `files` of `kit.mjs show <name>`; a file of a removed role takes no override |
| `OVERRIDE_NOT_NEEDED` | error | The file was not edited by hand and no earlier override wrote it, or it is new or gone | Remove the override: the blueprint renders the file |
| `OVERRIDE_STALE` | error | The file's hash now is not `baseHash` (it changed after it was read), or the file is gone | Read the file again and write the override again with the hash the message names; remove the override of a file that is gone |
| `OVERRIDE_HOOKS_CHANGED` | error | The override's frontmatter `hooks` differ from the hooks of the rendered file | Copy the `hooks:` block exactly from `kit.mjs render <drafts> --edit --file <path>`; hooks change only through `hooks[]` |
| `EDIT_DUPLICATE` | error | A harness is named twice in the plan: by two blueprints, twice with `--remove`, or both removed and given as a blueprint | One blueprint per harness, and either remove it or change it |
| `HARNESS_NOT_FOUND` | error | `--remove` (or `kit.mjs show`, with or without `--file`) names a harness that is not installed, or whose install record cannot be read | Use a name the message lists; a broken record is fixed or restored first |
| `FILE_NOT_RENDERED` | error (`show --file`, `render`) | The `--file` path is not an agent or skill file of the harness as its record renders it (`show`), or of the plan (`render`): a hook script, a file the plan deletes, a file of another harness, or a typo | Use the path exactly as the conflict reason or `show` names it; the message lists the files there are |
| `RENDER_UNAVAILABLE` | error (`show --file`) | The install record of the harness, or of the harness it links to, holds no valid blueprint (it was changed by hand), so the file as harness-kit wrote it cannot be rendered | Restore the record from version control or a backup, then run again |
| `LINK_TARGET_UNKNOWN` | error | A link names a harness that will not exist after the plan: not installed and not in the plan, removed by the plan, or installed with a record that holds no valid blueprint | Remove the link, or add that harness's blueprint to the plan |
| `LINK_NOT_MUTUAL` | error | After the plan, a link is one-sided (the other harness does not link back), or it joins two harnesses of the same kind | Add the link back on the side the message names (for an installed harness, add its blueprint from `kit.mjs show` to the plan), or remove the link |
| `LINKED_PEER_NOT_IN_PLAN` | error | An installed harness outside the plan would change: it links to a harness the plan removes, the plan's blueprint no longer links back to it or changed kind, its record holds no valid blueprint, or its files name the changed harness's name or output folder | Add its blueprint (from `kit.mjs show`, with or without the link as the message says) to the plan, even unchanged |
| `LINK_FOLDERS_OVERLAP` | error | Two linked harnesses of the plan have the same output folder, or one inside the other, or the planning `outputsDir` overlaps the execution `docsDir` | Give each its own folder (`outputsDir`, `workDir`, `docsDir`), such as the defaults `.work/plan`, `.work/sdd` and `docs/feature` |
| `PROJECT_BASELINE_MISMATCH` | error | The blueprints of the plan have different `projectBaseline` values | Give every blueprint the same `projectBaseline`, copied from the installed harness's |
| `HOOK_SCRIPT_KEPT` | warning | A shared hook script (`.claude/hooks/harness-kit/<recipe>.mjs`) that no harness uses any more, or the `env-guard` script of a protection plan without the Bash check, stays: the user changed it, or a hook in `settings.json` still runs it | Nothing to fix; the user deletes it when nothing needs it |
| `PROTECTION_ENTRY_NOT_FOUND` | warning | A protection plan would remove a `settings.json` entry harness-kit added, but the file no longer holds it as written | Nothing to fix; the user's version stays, and they remove it by hand if they do not want it |
| `BASELINE_MODIFIED_SKIPPED` | warning | A shared project file harness-kit installed, such as the `env-guard` script, was changed by hand, so it is not overwritten | Nothing to fix; the user's version stays |
| `APPLY_DISK_CHANGED` | error (`apply`) | A file the plan replaces or deletes changed after the preview, or a file appeared where the plan creates one, so nothing was written | Run `plan` again (and write overrides again from the files as they are now), then ask for approval of the new preview |

A protection plan also checks its `--env-exception` names with the rules of `projectBaseline.envExceptions` (`BP_ENV_EXCEPTION_INVALID`, `BP_ENV_EXCEPTIONS_TOO_MANY`, with the path `--env-exception`), and stops with `SETTINGS_PARSE` when `.claude/settings.json` cannot be changed safely, like an install. A `[conflict]` in an edit plan always carries its reason in the preview: a file the user edited that the change touches (write an override from `kit.mjs show <name> --file <path>` and `kit.mjs render <drafts> --edit --file <path>`, as `editing.md` says), a file at a new path that is not this harness's, or an install record that cannot be used.

## Planning example

A complete, checked planning blueprint is `${CLAUDE_PLUGIN_ROOT}/templates/domain-planning.json`; read it for the bodies and playbooks. Its shape, for a planning harness `blog-plan` linked to an execution harness `blog`:

```text
{
  "schemaVersion": 2,
  "name": "blog-plan",
  "kind": "planning",
  "language": "en",
  "goal": { "request": "<the user's words>", "summary": "A blog planning harness that researches each topic, writes options, records the user's decision" },
  "outputsDir": ".work/plan",
  "fixRounds": 2,
  "interview": [
    "Who is the post for, and what should a reader be able to do after reading it?",
    "What is the one point the post must get across?"
  ],
  "links": { "feeds": ["blog"] },
  "roles": [ researcher (sonnet), planner (opus), reviewer (opus), each with tools Read, Grep, Glob, Write ],
  "flow": [
    { "step": 1, "role": "researcher", "stage": "research", "input": "the input file and the research question of the angle", "output": "research.md" },
    { "step": 2, "role": "planner", "stage": "options", "input": "the input file and the research files", "output": "options.md" },
    { "step": 3, "role": "reviewer", "stage": "review", "input": "the input file, the research files and the options", "output": "review.md" },
    { "step": 4, "role": "planner", "stage": "record", "input": "the options and the review", "output": "handoff.md" }
  ],
  "entry": { ... },
  "hooks": [ one "output-check" per role, each with its playbook checklist; the planner's labels its items "Options:" and "Record:" ],
  "projectBaseline": { "envProtection": true, "envExceptions": [".env.example"] }
}
```

The execution blueprint of the pair differs from the feature example only in its texts (`planning-harness.md`, "The execution side of a pair") and in its link:

```text
  "name": "blog",
  "workDir": ".work/sdd",
  "links": { "planFrom": "blog-plan" },
```

Its `projectBaseline` is the same as the planning blueprint's.

## Name derivation

- **Harness `name`**: the domain or deliverable as a short English noun in kebab-case, ideally one or two words, because the user types it as `/<name>`: `feature`, `newsletter`, `api-docs`, `market-research`. Translate or romanize a non-English request (a Korean request about feature development still gives `feature`).
- **Reserved endings**: the name must not end with `-playbook`, `-conventions` or `-sdd` (`BP_NAME_INVALID`).
- **The name must be free.** Check the `status` output: it must not be the name of an installed harness (`harnesses`), an existing skill or agent in `.claude/` (`skills`, `agents`: compare both the file names and the `name` values), an existing command file (`commands.project`, `commands.personal`; the new skill would replace that command, and `plan` reports `NAME_COLLISION`), or a personal skill (`personalSkills`; a personal skill with the same name would hide the entry command, and `plan` reports `ENTRY_SHADOWED`). Also avoid Claude Code's built-in command names such as `help`, `init`, `review`, `status`, `agents` or `config`. If the obvious name is taken, add a qualifier: `feature-team`, `feature-ko`.
- **Role `id`**: the job in one English word or short kebab-case: `planner`, `researcher`, `writer`, `implementer`, `tester`, `reviewer`. Do not repeat the harness name; the script adds it.
- **Derived names** (built by the script): agent `<name>-<id>` (`feature-qa`), playbook skill `<name>-<id>-playbook` (`feature-qa-playbook`), entry skill `<name>`, the method skill `<name>-sdd` of an execution harness (`feature-sdd`), and, when there are conventions, the conventions skill `<name>-conventions` (`feature-conventions`). Because the playbook name has a 40-character limit, the harness name and the role id together may have at most 30 characters.
- **Planning harness and pairs**: a planning harness is named `<domain>-plan` (`blog-plan`, `checkout-plan`). In a linked pair, the execution harness is `<domain>` (`blog`), so the user runs `/blog-plan` first and `/blog` next. Check both names against `status`.
- **`workDir`**: `.work/sdd` unless the user asked for another folder. Every execution harness of the project shares it; each task has its own folder in it.
- **`outputsDir`** (planning): `.work/plan` unless the user asked for another folder.
- **`docsDir`** (execution): `docs/feature` for a team that builds features in code, unless the user asked for another folder or the project already keeps such documents elsewhere (`docs` in `scan`). Leave it out for the other teams: they still bring the project docs up to date in the docs step.
- **Output names**: short kebab-case names for the step's note: `spec.md`, `contract.md`, `tests.md`, `notes.md`, `report.md`. The script prefixes the step and the role.

## What gets generated

For the feature example, `plan` lists these files (the preview shows each with its status):

| File | Built from |
|---|---|
| `.claude/agents/feature-<id>.md` (one per role) | `roles[].description`, `tools`, `model`, `body`, plus hooks scoped to `role:<id>`, the method skill, the conventions skill for the roles in `conventions.roles`, and the appended `## Procedure` section |
| `.claude/skills/feature-<id>-playbook/SKILL.md` (one per role) | `roles[].playbook`, with the description prefix `Playbook for the feature-<id> agent only. ` and `user-invocable: false` |
| `.claude/skills/feature/SKILL.md` | `entry` (the orchestrator), with the generated sections `## Team (generated by harness-kit)`, `## Task folder (generated by harness-kit)`, `## Worktree (generated by harness-kit)` (execution only), `## Procedure (generated by harness-kit)` and `## When something fails (generated by harness-kit)` built from `roles`, `flow`, `fixRounds` and `tdd` |
| `.claude/skills/feature-sdd/SKILL.md` and `.claude/skills/feature-sdd/sdd.mjs` (execution only) | The method skill (the task folder, the spec and AC format, with `tdd` the test-first rules, the docs rules, and with `docsDir` the result doc format), hidden with `user-invocable: false`, and the vetted helper script next to it (freeze, check, coverage, run, verify, docs, clean, worktree) |
| `.claude/skills/feature-conventions/SKILL.md` (only with `conventions`) | `conventions`, with `user-invocable: false` |
| `.claude/hooks/harness-kit/bash-confirm.mjs` (one per command recipe used in `hooks[]`) | The recipe's script, shared by every harness and role that uses the recipe |
| `.claude/hooks/harness-kit/env-guard.mjs` and additions to `.claude/settings.json` | `projectBaseline` (project protection, shared by all harnesses) |
| `.work/.gitignore` (when the output folder lies under `.work/`) | A shared project file containing `*`, so the process notes are not committed. Never written again once the user deleted or changed it |
| `CLAUDE.md` (only with `claudeMd`) | `claudeMd`: written once, the user's file afterwards, in no record |
| `.claude/worktrees/.worktreeinclude` and the `.gitignore` beside it (only with `worktreeInclude`) | `worktreeInclude`: written once, the user's files afterwards, in no record |
| `.claude/harness-kit/feature.json`, `.claude/harness-kit/_project.json` | Install records (the blueprint, owned files and their hashes) |

A planning harness generates the same kinds of files without the method skill and its script; its entry has `## Topic folder (generated by harness-kit)` instead of the task folder section, with the interview questions inside its procedure, and the playbook of its record step's role gets `## Handoff format (generated by harness-kit)`. In a linked pair, the execution entry skill gets `## Plan handoff (generated by harness-kit)` before the team section and each of its agents one more sentence in `## Procedure`, and the planning entry skill gets `## After the handoff (generated by harness-kit)` at the end. A pair writes one install record per harness, each with its `links`, and files the two share, such as `env-guard.mjs` and `.work/.gitignore`, once.

## Complete example (feature)

The complete, checked execution example is the `feature-development` template, `${CLAUDE_PLUGIN_ROOT}/templates/feature-development.json`: read it for the bodies, the playbooks and the hooks. Copy its shape, not its wording: write the bodies for the user's actual goal, in the user's language, and set `language` to match. Its fields, with the bodies left out:

```text
{
  "schemaVersion": 2,
  "name": "feature",
  "kind": "execution",
  "language": "en",
  "goal": { "request": "<the user's words>", "summary": "A feature development harness that ..." },
  "workDir": ".work/sdd",
  "docsDir": "docs/feature",
  "fixRounds": 2,
  "tdd": { "testCommand": "npm test" },
  "roles": [
    { "id": "spec-writer", "model": "opus", "tools": ["Read", "Grep", "Glob", "Write"], ... },
    { "id": "qa", "model": "opus", "tools": ["Read", "Grep", "Glob", "Edit", "Write", "Bash"], ... },
    { "id": "implementer", "model": "sonnet", "tools": ["Read", "Grep", "Glob", "Edit", "Write", "Bash"], ... }
  ],
  "flow": [
    { "step": 1, "role": "spec-writer", "stage": "spec", "input": "the feature request the user gave", "output": "spec.md" },
    { "step": 2, "role": "spec-writer", "stage": "contract", "input": "the approved spec", "output": "contract.md" },
    { "step": 3, "role": "qa", "stage": "tests", "input": "the frozen spec and contract", "output": "tests.md" },
    { "step": 4, "role": "implementer", "stage": "build", "input": "the frozen spec, contract and acceptance tests note", "output": "notes.md" },
    { "step": 5, "role": "qa", "stage": "verify", "input": "the spec, the contract, the acceptance tests note and the build notes", "output": "report.md" }
  ],
  "entry": { "description": "Builds a feature spec-first and test-first: ... Use it for ...", "argumentHint": "[feature request]", "body": "..." },
  "hooks": [ output-check on the spec writer, the QA and the implementer (step-labelled checklists), bash-confirm on the QA and the implementer ],
  "projectBaseline": { "envProtection": true, "envExceptions": [".env.example"] }
}
```

Notes on the example:
- The spec writer does three steps (spec, contract and the docs) and the QA two: the leader continues each with SendMessage, so they keep their context. Their checklists label each item with its step (`Spec: ...`, `Docs: ...`, `Verify: ...`), and their `output-check` judges only the step they report.
- The QA and the implementer get `Bash` because they run the tests; with `tdd` every role of the tests, build and verify steps needs it. Each role with `Bash` gets a `bash-confirm` hook and an `AGENT_TOOL_BASH` warning in the preview; say which roles run commands and why.
- `tdd.testCommand` comes from the project (`signals.packageScripts`): `npm test` when `package.json` has a `test` script; add `verifyCommands` for the lint and type checks the project has.
- The entry body has no step list and no folder rules: the generated sections say them. It keeps `Topic: $ARGUMENTS` on its own line so Claude Code fills in what the user typed after `/feature`.
- The example has no `conventions`: they come only from the codebase analysis of a real project (`codebase-analysis.md`).
