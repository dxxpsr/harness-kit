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
| `schemaVersion` | number | `1` | Must be `1` (`BP_SCHEMA_VERSION`) |
| `name` | string | Harness name; also the entry command `/<name>` | Lowercase letters, digits, hyphens; 2-40 characters; must not end with `-playbook` or `-conventions`, the endings of the skills the script generates (`BP_NAME_INVALID`). See "Name derivation" |
| `kind` | string | `"execution"` (a team that does the work) or `"planning"` (a team that writes plan documents, see `planning-harness.md`) | Anything else is `BP_KIND_INVALID`. The kind decides which of `workDir`, `outputsDir`, `interview` and `links` belong to the blueprint |
| `language` | string | `"ko"` or `"en"`: the language of the bodies you write | `BP_LANGUAGE_INVALID` otherwise |
| `goal.request` | string | The user's original request, verbatim, in their language | It is stored in the harness record, which is committed |
| `goal.summary` | string | One sentence: the refined goal | |
| `workDir` | string (execution only) | Where run outputs go. Default `work/<name>` | Required on an execution blueprint. Relative path inside the project: no leading `/`, no `..`, no backslash, no drive letter (`BP_WORKDIR_UNSAFE`). On a planning blueprint: `BP_FIELD_NOT_FOR_KIND` |
| `outputsDir` | string (planning only) | Where the planning documents go. Default `docs/<name>` | Required on a planning blueprint (`BP_FIELD_MISSING`). Same path rule as `workDir` (`BP_OUTPUTSDIR_UNSAFE`). On an execution blueprint: `BP_FIELD_NOT_FOR_KIND` |
| `interview` | string[] (planning only) | The key questions the entry skill asks the user before step 1 (`planning-harness.md`, "The interview") | Required on a planning blueprint: at least one item, each a non-empty question on a single line (`BP_INTERVIEW_INVALID`); no dynamic-context commands (`BP_DYNAMIC_COMMAND`). No upper limit. On an execution blueprint: `BP_FIELD_NOT_FOR_KIND` |
| `roles` | array | One or more roles (see `role-design.md`) | Empty: `BP_ROLES_EMPTY` |
| `roles[].id` | string | Short job name: `planner`, `writer`, `reviewer` | Same pattern as `name` (`BP_ROLE_ID_INVALID`); unique (`BP_ROLE_ID_DUPLICATE`); `<name>-<id>-playbook` must be 40 characters or fewer (`BP_AGENT_NAME_TOO_LONG`) |
| `roles[].title` | string | Display name in the request language | Kept in the record |
| `roles[].description` | string | The agent's description: what it does and which workflow uses it | See `writing-agents.md` |
| `roles[].responsibility` | string | One line; shown in the preview's `[Roles]` list | |
| `roles[].tools` | string[] | Minimal tool list (see `role-design.md`) | Non-empty array of strings (`BP_TOOLS_INVALID`). Unknown names warn (`BP_TOOL_UNKNOWN`). Known: `Read`, `Write`, `Edit`, `Glob`, `Grep`, `Bash`, `WebSearch`, `WebFetch`, `NotebookEdit`, `Agent`, `Skill`, `TodoWrite`, `AskUserQuestion`, and `mcp__*` |
| `roles[].body` | string | Agent body (markdown) | See `writing-agents.md`. No dynamic-context commands (`BP_DYNAMIC_COMMAND`, see `writing-skills.md`) |
| `roles[].playbook.description` | string | What procedure the playbook holds and when the agent follows it | See `writing-skills.md` |
| `roles[].playbook.body` | string | Playbook body (markdown) | See `writing-skills.md`. No dynamic-context commands (`BP_DYNAMIC_COMMAND`) |
| `flow` | array | One step per output file, in run order | Empty: `BP_FIELD_MISSING`. A role missing from `flow` is never called (warning `BP_ROLE_NOT_IN_FLOW`) |
| `flow[].step` | number | `1`, `2`, `3`, ... matching the array order | Must equal the position in the array, starting at 1 (`BP_FLOW_STEP_INVALID`) |
| `flow[].role` | string | A role `id` | Must exist in `roles` (`BP_FLOW_ROLE_UNKNOWN`) |
| `flow[].input` | string | Plain words: `the feature request the user gave` for the first step, otherwise the earlier output file name (`plan.md`) | Printed into the entry skill body, so no dynamic-context commands (`BP_DYNAMIC_COMMAND`) |
| `flow[].output` | string | Output file name, created under `<workDir>/<topic>/` (planning: `<outputsDir>/<topic>/`) (`changes.md`) | Relative, no `..` (`BP_FLOW_OUTPUT_UNSAFE`). The step's role needs `Write` in its tools to create it (warning `BP_ROLE_CANNOT_WRITE`). Planning: the last step must write exactly `handoff.md` (`BP_HANDOFF_MISSING`); no other step may write `handoff.md`, and no step may write `interview.md`, which the entry skill writes (`BP_FLOW_OUTPUT_RESERVED`) |
| `entry.description` | string | What `/<name>` does and what to pass; shown in the `/` menu | See `writing-skills.md` |
| `entry.argumentHint` | string (optional) | Placeholder shown after the command, e.g. `"[feature request]"` | If present, a non-empty string (`BP_FIELD_MISSING`); leave the field out otherwise |
| `entry.body` | string | Entry skill body: coordination rules and user checkpoints (not the step list) | See `writing-skills.md`. No dynamic-context commands (`BP_DYNAMIC_COMMAND`) |
| `hooks` | array | Harness-owned hooks; `[]` if none | See `hook-selection.md`. Planning: without an `output-check` scoped to the role of the last step (the one that writes `handoff.md`), `plan` warns `BP_HANDOFF_UNCHECKED` |
| `hooks[].recipe` | string | `"output-check"`, `"bash-confirm"`, `"auto-format"`, `"lint-feedback"` or `"protect-paths"` | Unknown recipe: `BP_HOOK_RECIPE_UNKNOWN` |
| `hooks[].scope` | string | `"role:<id>"` (or `"entry"`) | Must name a defined role, and the recipe must allow the scope (`BP_HOOK_SCOPE_INVALID`) |
| `hooks[].params` | object | The recipe's parameters; see "Hook parameters" below | `HOOK_PARAM_MISSING`, `HOOK_PARAM_TYPE`, `HOOK_PARAM_PATTERN`, `HOOK_PARAM_CHOICE`, `HOOK_PARAM_NOT_DETECTED` (see below) |
| `projectBaseline.envProtection` | boolean | `true` | `false` only when the user explicitly turns protection off. Once the user set a protection level with `/harness-kit:edit`, installs and edits ignore `projectBaseline` and keep that level |
| `projectBaseline.envExceptions` | string[] | `[".env.example"]`; `[]` is allowed | Only template files with no real values: each name starts with `.env`, uses only letters, digits, `.`, `_`, `-`, and ends with `.example`, `.sample`, `.template` or `.dist` (any case) (`BP_ENV_EXCEPTION_INVALID`). At most 10 (`BP_ENV_EXCEPTIONS_TOO_MANY`). `.env`, `.envrc`, `.env.local` and the like are always rejected |
| `conventions` | object (optional) | The code conventions from the codebase analysis; leave it out when the code was not analyzed | See "Code conventions" below (`BP_CONVENTIONS_*`, `CONVENTIONS_EVIDENCE_MISSING`) |
| `links` | object (optional) | Only for a linked harness: `{ "planFrom": "<p>" }` on the execution blueprint, `{ "feeds": ["<e>"] }` on the planning blueprint. Leave it out otherwise | An object with only these keys; each name follows the `name` rule and is not this harness's own name; `feeds` is a non-empty list without duplicates (`BP_LINKS_INVALID`). `planFrom` on a planning blueprint or `feeds` on an execution blueprint: `BP_FIELD_NOT_FOR_KIND`. In an install, the linked harness must be the other blueprint of the same plan (`LINK_TARGET_NOT_IN_PLAN`, see "Linked pairs"); in an edit plan, an installed harness or another blueprint of the plan that links back (see "Edit plans") |
| `overrides` | array (optional) | Only in the edit draft of an installed harness: `{ "path", "baseHash", "content" }` for each file the user edited by hand that the change touches, when `plan --edit` asks for it (`editing.md`, "Files the user edited: overrides"). Leave it out otherwise | An array of objects with only these keys: a path, a 64-character lowercase hex hash and non-empty content, each path once (`OVERRIDE_INVALID`); no dynamic-context commands in the content (`BP_DYNAMIC_COMMAND`). The content goes through the same file checks as a rendered file. The other override codes are in "Edit plans". The install record never stores `overrides` |
| `sharedSkills` | (optional) | Leave it out | Any non-empty value is `NOT_SUPPORTED_YET` in this version |

`plan` reports every problem at once as `[error] CODE (path): message` or `[warning] CODE (path): message`. The `path` names the blueprint field to fix. A draft whose JSON is not an object gives `BP_NOT_OBJECT`. For a pair, each path starts with the harness name in brackets (`[blog] links.planFrom`) so you know which draft to fix, and a line without a path is about both drafts.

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

## Linked pairs

Two blueprints passed to one `plan` form a linked pair: one planning and one execution harness installed together (`planning-harness.md`, "Linked pairs"). After each blueprint passes the checks above, `plan` checks them as a whole, and every error stops the plan before any file is rendered:

| Code | When | Fix |
|---|---|---|
| `LINK_TARGET_NOT_IN_PLAN` | A link names a harness that is not the other blueprint of this plan, including any link in a single blueprint | Name the other blueprint of the pair, or remove `links`. An installed harness is linked with `/harness-kit:edit` ("Edit plans" below) |
| `PAIR_INVALID` | The two blueprints have the same name; are not one planning and one execution blueprint; the planning `links.feeds` does not name the execution harness, or the execution blueprint has no `links.planFrom`; their `projectBaseline` values differ; or their output folders (`outputsDir`, `workDir`) are the same or one lies inside the other | Fix it as the message says: different names (`<domain>-plan`, `<domain>`), one blueprint of each kind, links on both sides, the same `projectBaseline`, separate folders such as `docs/<p>` and `work/<e>` |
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
| `LINK_FOLDERS_OVERLAP` | error | Two linked harnesses of the plan have the same output folder, or one inside the other | Give each its own folder (`outputsDir`, `workDir`), such as `docs/<p>` and `work/<e>` |
| `PROJECT_BASELINE_MISMATCH` | error | The blueprints of the plan have different `projectBaseline` values | Give every blueprint the same `projectBaseline`, copied from the installed harness's |
| `HOOK_SCRIPT_KEPT` | warning | A shared hook script (`.claude/hooks/harness-kit/<recipe>.mjs`) that no harness uses any more, or the `env-guard` script of a protection plan without the Bash check, stays: the user changed it, or a hook in `settings.json` still runs it | Nothing to fix; the user deletes it when nothing needs it |
| `PROTECTION_ENTRY_NOT_FOUND` | warning | A protection plan would remove a `settings.json` entry harness-kit added, but the file no longer holds it as written | Nothing to fix; the user's version stays, and they remove it by hand if they do not want it |
| `BASELINE_MODIFIED_SKIPPED` | warning | A shared project file harness-kit installed, such as the `env-guard` script, was changed by hand, so it is not overwritten | Nothing to fix; the user's version stays |
| `APPLY_DISK_CHANGED` | error (`apply`) | A file the plan replaces or deletes changed after the preview, so nothing was written | Run `plan` again (and write overrides again from the files as they are now), then ask for approval of the new preview |

A protection plan also checks its `--env-exception` names with the rules of `projectBaseline.envExceptions` (`BP_ENV_EXCEPTION_INVALID`, `BP_ENV_EXCEPTIONS_TOO_MANY`, with the path `--env-exception`), and stops with `SETTINGS_PARSE` when `.claude/settings.json` cannot be changed safely, like an install. A `[conflict]` in an edit plan always carries its reason in the preview: a file the user edited that the change touches (write an override from `kit.mjs show <name> --file <path>` and `kit.mjs render <drafts> --edit --file <path>`, as `editing.md` says), a file at a new path that is not this harness's, or an install record that cannot be used.

## Planning example

A complete, checked planning blueprint is `${CLAUDE_PLUGIN_ROOT}/templates/domain-planning.json`; read it for the bodies and playbooks. What differs from the execution example below, for a planning harness `blog-plan` linked to an execution harness `blog`:

```text
{
  "schemaVersion": 1,
  "name": "blog-plan",
  "kind": "planning",
  "language": "en",
  "goal": { "request": "<the user's words>", "summary": "A blog planning harness that interviews the user and writes the domain notes, the spec, the plan and a handoff" },
  "outputsDir": "docs/blog-plan",
  "interview": [
    "Who is the post for, and what should a reader be able to do after reading it?",
    "What is the one point the post must get across?",
    "Which sources, examples or earlier posts should it build on?"
  ],
  "links": { "feeds": ["blog"] },
  "roles": [ analyst, planner, plan-writer, reviewer: each as in the execution example, with tools Read, Grep, Glob, Write ],
  "flow": [
    { "step": 1, "role": "analyst", "input": "the blog topic the user gave", "output": "domain.md" },
    { "step": 2, "role": "planner", "input": "domain.md", "output": "spec.md" },
    { "step": 3, "role": "plan-writer", "input": "domain.md and spec.md", "output": "plan.md" },
    { "step": 4, "role": "reviewer", "input": "domain.md, spec.md, and plan.md", "output": "handoff.md" }
  ],
  "entry": { ... },
  "hooks": [ one "output-check" per role, each with its playbook checklist; the reviewer's covers the four handoff sections ],
  "projectBaseline": { "envProtection": true, "envExceptions": [".env.example"] }
}
```

The execution blueprint of the pair differs from the feature example only in its texts (`planning-harness.md`, "The execution side of a pair") and in two fields:

```text
  "name": "blog",
  "workDir": "work/blog",
  "links": { "planFrom": "blog-plan" },
```

Its `projectBaseline` is the same as the planning blueprint's.

## Name derivation

- **Harness `name`**: the domain or deliverable as a short English noun in kebab-case, ideally one or two words, because the user types it as `/<name>`: `feature`, `newsletter`, `api-docs`, `market-research`. Translate or romanize a non-English request (a Korean request about feature development still gives `feature`).
- **Reserved endings**: the name must not end with `-playbook` or `-conventions` (`BP_NAME_INVALID`).
- **The name must be free.** Check the `status` output: it must not be the name of an installed harness (`harnesses`), an existing skill or agent in `.claude/` (`skills`, `agents`: compare both the file names and the `name` values), an existing command file (`commands.project`, `commands.personal`; the new skill would replace that command, and `plan` reports `NAME_COLLISION`), or a personal skill (`personalSkills`; a personal skill with the same name would hide the entry command, and `plan` reports `ENTRY_SHADOWED`). Also avoid Claude Code's built-in command names such as `help`, `init`, `review`, `status`, `agents` or `config`. If the obvious name is taken, add a qualifier: `feature-team`, `feature-ko`.
- **Role `id`**: the job in one English word or short kebab-case: `planner`, `researcher`, `writer`, `implementer`, `tester`, `reviewer`. Do not repeat the harness name; the script adds it.
- **Derived names** (built by the script): agent `<name>-<id>` (`feature-reviewer`), playbook skill `<name>-<id>-playbook` (`feature-reviewer-playbook`), entry skill `<name>`, and, when there are conventions, the conventions skill `<name>-conventions` (`feature-conventions`). Because the playbook name has a 40-character limit, the harness name and the role id together may have at most 30 characters.
- **Planning harness and pairs**: a planning harness is named `<domain>-plan` (`blog-plan`, `checkout-plan`). In a linked pair, the execution harness is `<domain>` (`blog`), so the user runs `/blog-plan` first and `/blog` next. Check both names against `status`.
- **`workDir`**: `work/<name>` unless the user asked for another folder.
- **`outputsDir`** (planning): `docs/<name>` unless the user asked for another folder.
- **Output file names**: short kebab-case names for the artifact: `plan.md`, `changes.md`, `test-report.md`, `findings.md`, `review.md`.

## What gets generated

For the example below, `plan` lists these files (the preview shows each with its status):

| File | Built from |
|---|---|
| `.claude/agents/feature-<id>.md` (one per role) | `roles[].description`, `tools`, `body`, plus hooks scoped to `role:<id>`, the conventions skill for the roles in `conventions.roles`, and the appended `## Procedure` section |
| `.claude/skills/feature-<id>-playbook/SKILL.md` (one per role) | `roles[].playbook`, with the description prefix `Playbook for the feature-<id> agent only. ` and `user-invocable: false` |
| `.claude/skills/feature/SKILL.md` | `entry`, with `disable-model-invocation: true` and the appended `## Workflow (generated by harness-kit)` section built from `flow` |
| `.claude/skills/feature-conventions/SKILL.md` (only with `conventions`) | `conventions`, with `user-invocable: false` |
| `.claude/hooks/harness-kit/bash-confirm.mjs` (one per command recipe used in `hooks[]`) | The recipe's script, shared by every harness and role that uses the recipe |
| `.claude/hooks/harness-kit/env-guard.mjs` and additions to `.claude/settings.json` | `projectBaseline` (project protection, shared by all harnesses) |
| `.claude/harness-kit/feature.json`, `.claude/harness-kit/_project.json` | Install records (the blueprint, owned files and their hashes) |

A planning harness generates the same kinds of files. The script also adds the sections listed in "Sections the script generates" of `planning-harness.md`: the entry skill gets `## Interview (generated by harness-kit)` before the workflow section, and the playbook of the role in the last step gets `## Handoff format (generated by harness-kit)`. In a linked pair, the execution entry skill gets `## Plan handoff (generated by harness-kit)` before its workflow section and each of its agents one more sentence in `## Procedure`, and the planning entry skill gets `## After the handoff (generated by harness-kit)` after its workflow section. A pair writes one install record per harness, each with its `links`, and files the two share, such as `env-guard.mjs`, once.

## Complete example (feature)

A valid execution harness for the request "take a feature request through planning, implementation, tests and code review". Copy its shape, not its wording: write bodies for the user's actual goal, in the user's language, and set `language` to match.

```json
{
  "schemaVersion": 1,
  "name": "feature",
  "kind": "execution",
  "language": "en",
  "goal": {
    "request": "I want a team that takes a feature request from planning through implementation, tests and code review, instead of doing every step myself",
    "summary": "A feature development harness that takes a feature request and performs planning, implementation, testing, and review in order"
  },
  "workDir": "work/feature",
  "roles": [
    {
      "id": "planner",
      "title": "Planner",
      "description": "Reads the feature request and the related code and writes an implementation plan. Use it when a new feature needs a plan before coding.",
      "responsibility": "Writing the implementation plan (plan.md)",
      "tools": [
        "Read",
        "Grep",
        "Glob",
        "Write"
      ],
      "body": "# Planner\n\nYou are the planner of the feature team. You turn a feature request into a plan the implementer can follow without guessing.\n\n## Responsibility\n- Name the files and functions the feature touches.\n- Write acceptance criteria that the tester can check one by one.\n\n## Input\n- The feature request and the output path, both given by the /feature workflow.\n\n## Output\n- Exactly one file: the plan.md path you were given.\n\n## What you do not do\n- Do not change any code; that is the implementer's job.\n- Do not create or change any other file, and never open .env files.\n- You cannot ask the user. If something only the user can decide is unclear, list it under Open questions.\n\n## Completion report\nEnd with the output path, one line per checklist item (done, or not done with the reason), and Open questions (or \"none\").\n",
      "playbook": {
        "description": "Procedure for planning a feature. Follow it when the planner receives a feature request and writes the plan.",
        "body": "# Planning playbook\n\n## Procedure\n1. Restate the request as one goal sentence.\n2. Find the files and functions the feature touches.\n3. Write the approach, the acceptance criteria and the test plan in plan.md.\n\n## Checklist\n- Goal stated\n- Affected files listed\n- Acceptance criteria written\n\n## Output format\n```markdown\n# <feature name>\nGoal: <one sentence>\n\n## Affected files\n- <path>: <why>\n\n## Approach\n1. <step>\n\n## Acceptance criteria\n- <criterion>\n\n## Test plan\n- <test>\n```\n\n## Quality criteria\n- An implementer could start from the plan alone.\n- Every acceptance criterion can be checked by a test.\n\n## Common mistakes\n- Describing the code instead of the change.\n- Acceptance criteria that cannot be tested.\n\n## Completion report\n```text\nOutput: <output path>\nChecklist:\n- Goal stated: done | not done (reason)\n- Affected files listed: done | not done (reason)\n- Acceptance criteria written: done | not done (reason)\nOpen questions: <list, or none>\n```\n"
      }
    },
    {
      "id": "implementer",
      "title": "Implementer",
      "description": "Implements the feature in the codebase following the plan. Use it to write the code once the plan is ready.",
      "responsibility": "Implementing the plan and summarizing the changes (changes.md)",
      "tools": [
        "Read",
        "Grep",
        "Glob",
        "Edit",
        "Write",
        "Bash"
      ],
      "body": "# Implementer\n\nYou are the implementer of the feature team. You change the code so that the plan's acceptance criteria are met.\n\n## Responsibility\n- Follow the plan's approach and the existing code style of each file you change.\n- Keep the change as small as the plan allows.\n\n## Input\n- The plan.md path and the output path, both given by the /feature workflow.\n\n## Output\n- Exactly one summary file: the changes.md path you were given, next to the code changes you make.\n\n## What you do not do\n- Do not change plan.md or any test file; that is the planner's and the tester's job.\n- Never open .env files. You cannot ask the user; list open questions in your report.\n\n## Completion report\nEnd with the output path, one line per checklist item (done, or not done with the reason), and Open questions (or \"none\").\n",
      "playbook": {
        "description": "Procedure for implementing a planned feature. Follow it when the implementer receives the plan and changes the code.",
        "body": "# Implementation playbook\n\n## Procedure\n1. Read plan.md.\n2. Make the code changes step by step.\n3. List the changed files and the reason for each in changes.md.\n\n## Checklist\n- Every plan step done\n- Changed files listed\n- Acceptance criteria met\n\n## Output format\n```markdown\n# Changes\n- <path>: <what changed and why>\n```\n\n## Quality criteria\n- Every acceptance criterion in the plan is met by the code.\n- Each change is listed with its reason.\n\n## Common mistakes\n- Changing files the plan does not mention without saying why.\n- Listing only some of the changed files.\n\n## Completion report\n```text\nOutput: <output path>\nChecklist:\n- Every plan step done: done | not done (reason)\n- Changed files listed: done | not done (reason)\n- Acceptance criteria met: done | not done (reason)\nOpen questions: <list, or none>\n```\n"
      }
    },
    {
      "id": "tester",
      "title": "Tester",
      "description": "Writes tests for the acceptance criteria and runs the test suite. Use it after the implementation to confirm the feature works.",
      "responsibility": "Adding tests and reporting the test results (test-report.md)",
      "tools": [
        "Read",
        "Grep",
        "Glob",
        "Edit",
        "Write",
        "Bash"
      ],
      "body": "# Tester\n\nYou are the tester of the feature team. You prove that the implementation meets each acceptance criterion.\n\n## Responsibility\n- Add one test for each acceptance criterion in the plan.\n- Report what each test covers and what is still untested.\n\n## Input\n- The plan.md path, the changes.md path and the output path, all given by the /feature workflow.\n\n## Output\n- Exactly one report file: the test-report.md path you were given, next to the test files you add.\n\n## What you do not do\n- Do not change application code, only test files; if the code is wrong, say so under Open questions.\n- Never open .env files. You cannot ask the user; list open questions in your report.\n\n## Completion report\nEnd with the output path, one line per checklist item (done, or not done with the reason), and Open questions (or \"none\").\n",
      "playbook": {
        "description": "Procedure for testing a feature. Follow it when the tester receives the plan and the changes.",
        "body": "# Testing playbook\n\n## Procedure\n1. Read plan.md and changes.md.\n2. Add a test for each acceptance criterion.\n3. Record in test-report.md which test covers which criterion and what is untested.\n\n## Checklist\n- Every criterion has a test\n- Untested areas listed\n- Test results recorded\n\n## Output format\n```markdown\n# Test report\n- <criterion>: <test name>\n\n## Untested\n- <area, or none>\n```\n\n## Quality criteria\n- Each test fails when its criterion is not met.\n- Untested areas are named, not hidden.\n\n## Common mistakes\n- Writing tests that only repeat the implementation.\n- Leaving a criterion without a test and not saying so.\n\n## Completion report\n```text\nOutput: <output path>\nChecklist:\n- Every criterion has a test: done | not done (reason)\n- Untested areas listed: done | not done (reason)\n- Test results recorded: done | not done (reason)\nOpen questions: <list, or none>\n```\n"
      }
    },
    {
      "id": "reviewer",
      "title": "Reviewer",
      "description": "Reviews the code changes against the plan and the test results. Use it for an independent review before merging.",
      "responsibility": "Reviewing the changes and writing the review report (review.md)",
      "tools": [
        "Read",
        "Grep",
        "Glob",
        "Write"
      ],
      "body": "# Reviewer\n\nYou are the reviewer of the feature team. You review the change independently of the people who made it.\n\n## Responsibility\n- Review every changed file for correctness, edge cases and security.\n- Check the change against the acceptance criteria and the test report.\n- Rank each finding by severity.\n\n## Input\n- The plan.md, changes.md and test-report.md paths and the output path, all given by the /feature workflow.\n\n## Output\n- Exactly one file: the review.md path you were given. Leave the code and the tests unchanged.\n\n## What you do not do\n- Do not change the code you review; report what to fix instead.\n- Never open .env files. You cannot ask the user; list open questions in your report.\n\n## Completion report\nEnd with the output path, one line per checklist item (done, or not done with the reason), and Open questions (or \"none\").\n",
      "playbook": {
        "description": "Procedure for reviewing a feature change. Follow it when the reviewer receives the plan, the changes, and the test report.",
        "body": "# Review playbook\n\n## Procedure\n1. Read plan.md, changes.md and test-report.md.\n2. Review every changed file for correctness, edge cases and security.\n3. Check each acceptance criterion against the code and the tests.\n4. Write the findings, ranked by severity, in review.md.\n\n## Checklist\n- Every changed file reviewed\n- Acceptance criteria checked\n- Findings ranked by severity\n\n## Output format\n```markdown\n# Review\n## Findings\n- [high|medium|low] <path>: <problem and suggested fix>\n\n## Acceptance criteria\n- <criterion>: met | not met\n```\n\n## Quality criteria\n- Each finding names a file and a concrete fix.\n- No changed file is left unreviewed.\n\n## Common mistakes\n- Reviewing only the files with tests.\n- Listing findings without a severity.\n\n## Completion report\n```text\nOutput: <output path>\nChecklist:\n- Every changed file reviewed: done | not done (reason)\n- Acceptance criteria checked: done | not done (reason)\n- Findings ranked by severity: done | not done (reason)\nOpen questions: <list, or none>\n```\n"
      }
    }
  ],
  "flow": [
    {
      "step": 1,
      "role": "planner",
      "input": "the feature request the user gave",
      "output": "plan.md"
    },
    {
      "step": 2,
      "role": "implementer",
      "input": "plan.md",
      "output": "changes.md"
    },
    {
      "step": 3,
      "role": "tester",
      "input": "plan.md and changes.md",
      "output": "test-report.md"
    },
    {
      "step": 4,
      "role": "reviewer",
      "input": "plan.md, changes.md, and test-report.md",
      "output": "review.md"
    }
  ],
  "entry": {
    "description": "Starts feature development. Given a feature request, it proceeds through planning, implementation, testing, and review in order.",
    "argumentHint": "[feature request]",
    "body": "# Feature development\n\nTopic: $ARGUMENTS\n\nIf the topic above is empty, ask the user for a feature request and wait for the answer.\n\n## Topic folder\n- Use a short lowercase folder name for `<topic>` made of letters, digits and hyphens (for example `password-reset-api`).\n- If that folder already exists, ask the user whether to overwrite it or use a new name.\n\n## Delegation rules\n- Every step is done by its agent. Do not write the plan, the code, the tests or the review yourself.\n- In each delegation, give the feature request, the exact input path(s) and the exact output path.\n- After each step, check that the output file exists and read the completion report. If an item is not done, delegate the same step once more with the missing items. If it is still not done, show the report to the user and ask how to continue.\n- If an agent lists open questions, keep them and raise them at the next user checkpoint, or list them in the final report.\n\n## User checkpoints\n1. After the plan: show the goal and the acceptance criteria, and ask whether to continue or adjust.\n2. At the end: give the path of review.md and a three-line summary of the findings.\n"
  },
  "hooks": [
    {
      "recipe": "bash-confirm",
      "scope": "role:implementer",
      "params": {}
    },
    {
      "recipe": "bash-confirm",
      "scope": "role:tester",
      "params": {}
    },
    {
      "recipe": "output-check",
      "scope": "role:reviewer",
      "params": {
        "checklist": [
          "Every changed file reviewed",
          "Acceptance criteria checked",
          "Findings ranked by severity"
        ]
      }
    }
  ],
  "projectBaseline": {
    "envProtection": true,
    "envExceptions": [
      ".env.example"
    ]
  }
}
```

Notes on the example:
- Each role's playbook ends with a completion report that repeats its checklist items word for word.
- The reviewer's `output-check` checklist is the reviewer playbook's checklist, copied verbatim.
- The entry body has no step list: the `## Workflow` section is appended from `flow`. It keeps `Topic: $ARGUMENTS` on its own line so Claude Code can fill in what the user typed after `/feature`.
- The reviewer gets `Write` because it creates a new file (`review.md`); `Edit` only changes existing files.
- The implementer and the tester get `Bash` because they build the code and run the tests. Every role with `Bash` gets an `AGENT_TOOL_BASH` warning in the preview so the user can review it; say in the preview summary which roles can run commands and why. The planner and the reviewer get no `Bash` and no `Edit`.
- Because they have `Bash`, the implementer and the tester each get a `bash-confirm` hook. The example project has no formatter, linter, lockfile or migration folder, so there is no `auto-format`, `lint-feedback` or `protect-paths`; in a project that has them, `hook-selection.md` adds them to the implementer and the tester.
- The example has no `conventions`: they come only from the codebase analysis of a real project (`codebase-analysis.md`).
