# harness-kit

**English** | [Korean](README.ko.md)

A Claude Code plugin that turns a goal stated in plain language into a **harness**: a small, project-scoped AI work team installed in your project's `.claude/` folder.

```text
set up a harness team
# or
set up an agent team
```

You do not have to state a goal. harness-kit looks at the project and suggests teams that fit as choices (for example feature development, bug fixing or code review). If you already know the team you want, say so directly, for example `/harness-kit:new build me a feature development team`.

harness-kit analyzes the goal, designs the roles the work needs, asks about anything that would change the design, and shows you a preview of every file, settings change and hook command. No harness file is installed until you approve that exact preview. After install you run the team with its own command, for example `/feature password reset API`.

What you get:

- **One agent per role** (who it is) paired with **a playbook skill** (how it works: procedure, checklist, output format).
- **An entry command** `/<name>` that runs the roles in order and passes files between them.
- **Hooks built only from vetted recipes**, for example a check that sends a role back to work when its checklist is not done.
- **`.env` protection by default**: Claude is blocked from reading secret env files in the project.
- **No silent overwrites**: a script, not an instruction to Claude, refuses to overwrite any existing harness file; shared protection files and `settings.json` are only added to, and everything is shown in the preview first. If installation fails midway, everything is rolled back.

The generated harness works without harness-kit: teammates who clone the repository can use `/<name>` without installing the plugin.

## Requirements

- Claude Code
- Node.js 18.3 or later (the plugin's script and the `env-guard` hook run on Node; no npm packages are needed)

## Install

From a local copy of this repository, inside Claude Code:

```text
/plugin marketplace add /path/to/harness-kit
/plugin install harness-kit@harness-kit
```

To try the plugin while developing it, without installing, start Claude Code with:

```bash
claude --plugin-dir /path/to/harness-kit
```

## Usage

```text
/harness-kit:new <goal for the team you want>
```

You can also just ask, for example "set up a harness team" or "set up an agent team"; Claude starts the skill on its own. If a different skill starts instead, type `/harness-kit:new`.

You do not need a goal. Ask as above without one, or run `/harness-kit:new` with nothing after it: harness-kit looks at the project (common project files such as `package.json` or `go.mod`, top-level folders and `package.json` script names; never the script commands, and never the contents of `.env` files) and suggests teams that fit as choices, for example feature development, bug fixing or code review for a code project. You can also type your own goal instead.

The flow:

1. **Status check**: existing agents, skills, harnesses and `.env` files are listed (for `.env` files, file names only: their contents are never read), along with project signals such as `package.json`, a `src/` folder or a `test` script.
2. **Design**: Claude derives the roles from the deliverable and asks multiple-choice questions, each with a default, about anything that would change the design.
3. **Preview**: the exact roles, tools, workflow, hook commands, `settings.json` additions and file list, ending with an approval code.
4. **Approval**: you choose approve, request changes, or cancel.
5. **Install**: the script writes the files only if the approved preview still matches; then Claude explains how to use the team.

This version builds execution harnesses (a team that does the work). Design/planning harnesses, codebase analysis, more hook recipes, editing an installed harness and templates are planned for later versions.

## What gets generated

For a feature harness:

```text
.claude/
├── settings.json                          # .env protection rules added (existing content kept)
├── agents/
│   ├── feature-planner.md
│   ├── feature-implementer.md
│   ├── feature-tester.md
│   └── feature-reviewer.md                # carries the output-check hook
├── skills/
│   ├── feature/SKILL.md                   # entry command /feature
│   ├── feature-planner-playbook/SKILL.md  # hidden from the / menu
│   ├── feature-implementer-playbook/SKILL.md
│   ├── feature-tester-playbook/SKILL.md
│   └── feature-reviewer-playbook/SKILL.md
├── hooks/harness-kit/env-guard.mjs        # project protection hook script
└── harness-kit/
    ├── feature.json                       # harness record: blueprint, owned files, hashes
    └── _project.json                      # project-wide protection record
work/feature/<topic>/                      # outputs the roles hand to each other
```

- The entry command runs only when you type it (`disable-model-invocation: true`), so a team never starts by accident.
- Agents inherit your main model. Generated agents never get `permissionMode` or `mcpServers`.
- Playbooks are hidden from the `/` menu and loaded into their agent automatically.

## Protection settings

Installed once per project, shared by every harness, and kept when a harness is removed:

| Layer | What | Effect |
|---|---|---|
| 1 | `permissions.deny` in `.claude/settings.json`: `Read(**/.env)`, `Read(**/.env.*)`, `Read(**/.envrc)`, then the exception `Read(!**/.env.example)` | Claude's Read/Edit/Write tools, file search (best effort) and simple Bash reads such as `cat .env` are denied. Takes effect immediately |
| 2 | `env-guard` hook (before every Bash command) | Asks you before running a Bash command that mentions a secret env file and is not already blocked by layer 1 (for example a `node -e` one-liner or a script; simple reads such as `cat .env` are blocked outright) |
| 3 | Sandbox `sandbox.filesystem.denyRead` | Optional and not configured by harness-kit: blocks reads for every command, but changes how all commands run and is not available on native Windows |

Limits: the goal is to keep secret values out of the conversation with Claude. A program or script that opens the file itself (for example an app loading `.env` with dotenv) is not blocked.

`settings.json` is only ever added to: missing entries are appended, and existing keys, values and order are kept. The file is never touched when it cannot be merged safely, and the install stops:

- If it cannot be parsed (comments, a byte-order mark, or a syntax error), you are asked to fix it and run again.
- If it is valid JSON but its structure is not what is expected (for example `permissions` is not an object), you are asked to fix the file and run again.
- If it is valid JSON that cannot be rewritten without changing some of its values (very large integers, numbers such as `1.0` or `1e2`, duplicate keys, or escaped characters), the message ends with the missing entries as `settings.json` JSON, for example `{"permissions":{"deny":[...]},"hooks":{"PreToolUse":[...]}}`. Merge them into your file by hand and run again.

## Hooks: trust, and turning them off

- Hooks inside project agent files (`output-check`) run only after you have accepted Claude Code's folder-trust dialog for the project in an interactive session. Until then they are skipped silently, and that includes non-interactive runs (`claude -p`, the Agent SDK), which show no dialog.
- The hook in `.claude/settings.json` (`env-guard`) is different: per Claude Code's documentation, non-interactive runs execute project settings hooks without a trust dialog. The `.env` deny rules apply regardless of trust.
- To turn all hooks off for yourself, add `"disableAllHooks": true` to `.claude/settings.local.json` (personal, not committed); in the shared `.claude/settings.json` it turns them off for everyone. Either way it disables every hook, including the `env-guard` protection hook (the `.env` deny rules stay). To remove one hook, delete its entry: the `hooks:` block in the agent file, or the `env-guard` entry in `settings.json` followed by its script file.

## What to commit

harness-kit never commits and never edits your `.gitignore`.

| Path | Commit? |
|---|---|
| `.claude/agents/`, `.claude/skills/`, `.claude/hooks/harness-kit/`, `.claude/settings.json` | Yes: teammates can use the harness without the plugin |
| `.claude/harness-kit/<name>.json`, `.claude/harness-kit/_project.json` | Yes: records which files belong to which harness. The record includes your original request text |
| `.claude/harness-kit/drafts/` | No: temporary drafts |
| `work/<name>/` | Your call |

Note on drafts: in Claude Code's default and accept-edits permission modes, writing the draft under `.claude/` shows a permission prompt, because `.claude/` is a protected folder. Choosing "Yes, and allow Claude to edit files in this project's .claude folder for this session" avoids a new prompt each time the draft is revised.

If a new entry command does not appear in the `/` menu, run `/reload-skills`.

## Plugin folders

| Folder | What it is | When it is used | Copied into your project? |
|---|---|---|---|
| `references/` | Guidance documents for Claude: designing roles (`role-design`), choosing hooks (`hook-selection`), filling in the blueprint (`blueprint-schema`), writing agents and skills (`writing-agents`, `writing-skills`) and explaining the result (`usage-guide`) | `/harness-kit:new` reads each one at its stage: during design, and after install for the usage guide | No |
| `recipes/` | Vetted hook templates. Each recipe fixes the event, the hook type and the parameters it accepts. There are two: `env-guard` (asks before a Bash command that mentions a secret env file) and `output-check` (sends a role back to work when its checklist is not done) | The blueprint only names a recipe and its parameters; the script builds the actual hook from the recipe, so Claude never writes hook commands freely | Partly: the `env-guard` script is copied to `.claude/hooks/harness-kit/`, and `output-check` becomes a hook entry in the agent file |
| `scripts/` | The Node.js part that must behave the same way every time. `kit.mjs` has four commands (`status`, `plan`, `apply`, `validate`); `lib/` holds validation, file rendering, the preview and approval code, the `settings.json` merge, and install with rollback | `/harness-kit:new` runs `kit.mjs` through Bash at the status check (`status`), the preview (`plan`) and the install (`apply`, which checks the written files and rolls back on errors, then `validate` once) | No |

In short: `references/` guides Claude's judgment, `recipes/` limits what a hook can be, and `scripts/` does every file write and check. The safety rules therefore do not depend on Claude following instructions.

## Development

```bash
npm test
```

The tests use `node:test` with no dependencies (the `--test-concurrency` flag in the test script needs Node.js 20.10 or later). Validate the plugin manifest with:

```bash
claude plugin validate . --strict
```

Layout:

```text
.claude-plugin/      plugin.json, marketplace.json
skills/new/          the /harness-kit:new skill
references/          guidance the skill reads (role design, blueprint schema, writing agents and skills, hooks, usage)
recipes/             vetted hook recipes (env-guard, output-check)
scripts/kit.mjs      the only script: status | plan | apply | validate
scripts/lib/         validation, rendering, planning, settings merge, install with rollback
tests/               node:test suites and fixtures
```

## License

Not decided yet.
