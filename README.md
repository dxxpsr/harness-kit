# harness-kit

**English** | [Korean](README.ko.md)

A Claude Code plugin that turns a goal stated in plain language into a **harness**: a small, project-scoped AI work team installed in your project's `.claude/` folder.

```text
set up a harness team
# or
set up an agent team
```

You do not have to state a goal. harness-kit looks at the project and suggests teams that fit as choices (for example feature development, bug fixing or code review). If you already know the team you want, say so directly, for example `/harness-kit:new build me a feature development team`.

harness-kit analyzes the goal, designs the roles the work needs, asks about anything that would change the design, and shows you a preview of every file, settings change and hook command. In a code project it first reads part of the code, read-only, to learn how the project is written, and the preview lists the rules it found with the files each one is based on. No harness file is installed until you approve that exact preview. After install you run the team with its own command, for example `/feature password reset API`.

What you get:

- **One agent per role** (who it is) paired with **a playbook skill** (how it works: procedure, checklist, output format).
- **An entry command** `/<name>` that runs the roles in order and passes files between them.
- **Planning teams and linked pairs**: a planning harness interviews you first, then its roles write the domain analysis, spec, design and work plan under `docs/<name>/<topic>/`, ending in a fixed-format `handoff.md`. Installed together with an execution harness as a linked pair (for example `/blog-plan` and `/blog`), the execution team builds from that handoff.
- **Code conventions from your own code** (code projects): rules found in the project, each with the files it is based on, which the roles that read or change code follow.
- **Hooks built only from vetted recipes**, for example Claude Code asking you before a role runs a dangerous command, written files formatted and linted with the project's own tools, or a check that sends a role back to work when its checklist is not done.
- **`.env` protection by default**: Claude is blocked from reading secret env files in the project.
- **No silent overwrites**: a script, not an instruction to Claude, refuses to overwrite any existing harness file; shared protection files and `settings.json` are only added to, and everything is shown in the preview first. If installation fails midway, everything is rolled back.
- **Changes later, with your edits kept**: `/harness-kit:edit` changes, links or removes an installed harness, or adjusts the `.env` protection, through the same preview and approval. Files you edited by hand keep your edits, every file it replaces or deletes is backed up first, and a change can be undone from its backup.

The generated harness works without harness-kit: teammates who clone the repository can use `/<name>` without installing the plugin.

## Requirements

- Claude Code
- Node.js 18.3 or later (the plugin's script and the hook scripts run on Node; no npm packages are needed)

## Install

Inside Claude Code:

```text
/plugin marketplace add dxxpsr/harness-kit
/plugin install harness-kit@harness-kit
```

- `dxxpsr/harness-kit` is cloned over SSH first. Without an SSH key for GitHub, add the marketplace by its full address instead: `/plugin marketplace add https://github.com/dxxpsr/harness-kit.git` (or set `CLAUDE_CODE_PLUGIN_PREFER_HTTPS=1`).
- A new version reaches you when you update the plugin: `claude plugin update harness-kit@harness-kit` in a shell, or `/plugin`, the Installed tab, Update now. Automatic updates for this marketplace are off until you turn them on in `/plugin`, the Marketplaces tab.

To try a local copy while developing it, without installing, start Claude Code with:

```bash
claude --plugin-dir /path/to/harness-kit
```

## Usage

```text
/harness-kit:new <goal for the team you want>
```

You can also just ask, for example "set up a harness team" or "set up an agent team"; Claude starts the skill on its own. If a different skill starts instead, type `/harness-kit:new`.

harness-kit answers in the language you write in. Write in Korean, and `/harness-kit:new` and `/harness-kit:edit` show the preview, the results, the warnings and the errors in Korean; codes, file paths, commands and the approval code stay as they are. Any other language gets English. The harness's own files are written in your language too (Korean or English), except the few sections harness-kit generates in them, which stay in English.

You do not need a goal. Ask as above without one, or run `/harness-kit:new` with nothing after it: harness-kit looks at the project (common project files such as `package.json` or `go.mod`, top-level folders and `package.json` script names; never the script commands, and never the contents of `.env` files) and suggests teams that fit as choices, for example feature development, bug fixing or code review for a code project. You can also type your own goal instead.

The flow:

1. **Status check**: existing agents, skills, harnesses and `.env` files are listed (for `.env` files, file names only: their contents are never read), along with project signals such as `package.json`, a `src/` folder or a `test` script, and the formatters, linters, lockfiles and migration folders the project has.
2. **Code analysis** (code projects whose team will read or change code): a read-only agent reads part of the code and returns the project's conventions. See "Code analysis and conventions" below.
3. **Design**: Claude decides whether you need a team that does the work, a planning team, or both as a linked pair, and asks when the request does not say. It starts from a template when one fits the goal, or derives the roles from the deliverable, and asks multiple-choice questions, each with a default, about anything that would change the design.
4. **Preview**: the exact roles, tools, workflow, code conventions with their evidence files, hook commands, `settings.json` additions and file list, ending with an approval code.
5. **Approval**: you choose approve, request changes, or cancel.
6. **Install**: the script writes the files only if the approved preview still matches; then Claude explains how to use the team.

This version builds execution harnesses (teams that do the work), planning harnesses (teams that write the plan documents for a later build) and linked pairs of the two. See "Planning harnesses and linked pairs" below.

To change a harness after it is installed, link it to another one, or remove it, see "Changing a harness" below.

## Code analysis and conventions

When the project has code and the team will read or change it, harness-kit learns how the project is written before it designs the team. You are not asked first: the analysis only reads, Claude tells you in one line before it starts, and you review the result in the preview.

- **The script makes the reading list.** `kit.mjs scan` lists the tooling, folders, docs, recent commit subjects and the files worth reading. It lists names only and opens no file except `package.json` and `pyproject.toml`. Secret files (`.env`-family files, keys, credentials), symlinks, dependencies and build output never appear in its lists.
- **A read-only agent reads from that list and nothing else.** The `codebase-analyst` agent reads at most 40 files from the list, with only the Read and Glob tools (no Grep, no Bash). It never opens `.env`-family, key or credential files, even if one is listed by mistake, and the file contents stay out of your main conversation.
- **Every rule has evidence.** The agent returns rules about the architecture, the code conventions and the working rules (commit or branch rules only when a file states them), each with the files it read that show the rule and a confidence (`high` or `medium`). A rule without evidence is dropped, and the agent never copies a value such as a URL or a token from a config file. `plan` rejects a rule whose evidence file does not exist.
- **You see every rule before install.** The preview shows each rule with its confidence and its evidence files. Remove a wrong one with "Request changes".
- **After install** the rules live in `.claude/skills/<name>-conventions/SKILL.md`, a skill hidden from the `/` menu and loaded by the roles that read or change code. Where `CLAUDE.md` says otherwise, `CLAUDE.md` wins. You can edit or delete a rule in that file by hand, and `/harness-kit:check` reports a rule whose evidence file was later deleted.

Why the reading list matters: the analysis runs before anything is installed, so in a project without it the `.env` protection is not in place yet. The list the script made and the agent's limited tools are what keep secret files out of the analysis.

## Planning harnesses and linked pairs

A planning harness is a team that writes documents instead of doing the work: the plan for something you build later. You can build one on its own, or together with an execution harness as a linked pair, installed with one preview and one approval.

A run of a planning harness:

1. **Interview**: the entry command first asks you its key questions in the conversation (the roles cannot talk to you) and saves the answers to `interview.md`. You see the questions in the preview before install.
2. **Documents**: each role writes one document under `docs/<name>/<topic>/`, for example `domain.md` (glossary, core concepts, business rules), `spec.md` (requirements and scope), `design.md` (architecture, data model and interfaces; code projects only) and `plan.md` (ordered tasks with completion criteria). Each of these documents ends with its decision rationale and open items, and a check hook sends a role back when an item of its checklist, such as one of these sections, is not done.
3. **Handoff**: the last role checks the documents against each other and writes `handoff.md` in a fixed format: confirmed decisions, tasks, open items and references.

The two harnesses of a linked pair are named `<domain>-plan` and `<domain>`:

```text
/harness-kit:new a blog from planning to publishing, with a separate planning team

/blog-plan spring release notes   # interview, then docs/blog-plan/spring-release-notes/ up to handoff.md
/blog                             # offers that handoff and writes the post from it in work/blog/spring-release-notes/
```

- Each run of `/blog` looks for the handoffs `/blog-plan` wrote. It uses the only one, or asks which one and offers the most recent first, and gives it to every role. The roles follow its confirmed decisions and tasks, and report a conflict as an open question instead of reopening a decision.
- Without a handoff, `/blog` says you can make a plan first with `/blog-plan`, and goes on without one only if you want.
- The documents under `docs/` are meant to be kept; whether to commit them is your call (see "What to commit").
- `/harness-kit:new` links only the two harnesses it installs together. To link harnesses you installed earlier, or to add a planning team to an installed one, use `/harness-kit:edit` (see "Changing a harness").

## Templates

When the goal matches one, harness-kit starts from a ready-made template instead of designing the team from scratch:

| Template | Command | Kind | What the team does |
|---|---|---|---|
| `code-review` | `/change-review` | execution | Reviews changes (a pull request, a branch, a commit range or some files), ranks the findings by severity, and fixes only the ones you choose |
| `domain-planning` | `/domain-plan` | planning | Interviews you, then writes the domain analysis, the spec (which you confirm), the design (code projects only), the work plan and the handoff |
| `content-production` | `/content` | execution | Plans an outline you confirm, then writes the draft and edits it into the final text, with the edit notes in its report |
| `research` | `/research` | execution | Collects sources on the web, cross-checks their claims, and writes a report that answers the question with citations |

The `code-review` harness is named `change-review`, so it does not clash with Claude Code's own review commands. A run of `/change-review`:

1. The **change analyst** maps what changed in each file and where the risk is, with read-only git commands (`scope.md`).
2. The **reviewer** ranks the findings by severity, each with its file and line, why it matters and the direction of the fix (`review.md`).
3. `/change-review` shows the findings and asks which to fix (by default every high and medium finding). If you choose none, the run ends with the review.
4. The **fixer** applies only the findings you chose, edits only the files they name, and records what it changed or why it could not (`fixes.md`).

A template is adapted to your project like any other design: its texts are written in your language, a name that is already taken is changed, the code conventions go to the roles that read code (the reviewer and the fixer, or the designer), and the format, lint and protected-path hooks are added to the `change-review` fixer when the project has what they need. Ask for a review-only team and the fixer is left out; in a project without code, the `domain-plan` designer is left out. Two templates can also form a linked pair, for example `domain-planning` as `/blog-plan` with `content-production` as `/blog`. You still see the full preview and approve it before anything is installed.

## Checking a harness

```text
/harness-kit:check
# or
check my harness
```

`/harness-kit:check` checks the harnesses harness-kit installed in this project: the role agents, the playbook, entry and conventions skills, the hooks, the `.env` protection and the install records. It explains each problem in plain words with how to fix it, errors first, then warnings. For example: a harness file that was deleted or changed by hand, a hook that no vetted recipe produced, missing `.env` deny rules, a code convention whose evidence file no longer exists, or a linked harness that is no longer installed.

It only reads and changes no files. If you ask it to fix something, it tells you the exact change to make instead. Problems in your own agents and skills are explained too, but whether to fix them is up to you.

## Changing a harness

```text
/harness-kit:edit
# or
change my harness
```

`/harness-kit:edit` changes a harness harness-kit installed in this project, with the same preview and approval as an install. Say what to change, for example "add a role to /blog that writes social media posts":

- **The team**: add, change or remove roles and their playbooks, workflow steps, hooks and interview questions, or change the entry command's text or the output folder.
- **Code conventions**: analyze the code again, so the rules follow the code as it is now.
- **Links**: link two installed harnesses, unlink them, or add a planning team to an installed execution team (or the reverse).
- **Removal**: remove a harness. Its work folder and the `.env` protection stay.
- **Protection**: change the `.env` protection layer by layer (see "Protection settings").
- **Deleted files**: write back harness files that were deleted.
- **Undo**: undo an earlier change from its backup, for example "undo the last change".

How your work is kept safe:

- **Your edits stay.** A file you edited by hand is never replaced from the blueprint. If a change does not touch it, it stays exactly as you edited it. If it does, Claude writes the new version from your file, your changes plus the requested change, and the preview shows every changed line. If the file changes again before the change is applied, nothing is written.
- **Backups.** Before a file is replaced or deleted, it is copied to `.claude/harness-kit/backups/<time>/`, stored at its path without the leading `.claude/` (for example `skills/blog/SKILL.md`). Its `backup.json` lists the files that were replaced, deleted and created. Git ignores the backups (harness-kit puts a `.gitignore` there), and harness-kit never deletes them.
- **Undo.** Ask `/harness-kit:edit` to "undo the last change". It puts back the files of that change's backup, after a preview of every line that comes back and your approval, and backs up the undo too, so it can be undone the same way. A file that changed after that change blocks the undo, so changes are undone newest first. An install makes no backup: remove the harness to undo it. A backup from an earlier version of harness-kit is restored by hand: copy each replaced or deleted file back to its place under `.claude/` and delete the created files, or restore the files with version control.
- **Shared hook scripts** go to the backup when no harness uses them any more; one you edited stays.
- If a change fails midway, everything is rolled back.

## What gets generated

For a feature harness in a JavaScript project with Prettier, ESLint and a `package-lock.json`:

```text
.claude/
├── settings.json                          # .env protection rules added (existing content kept)
├── agents/
│   ├── feature-planner.md
│   ├── feature-implementer.md             # carries the command, format, lint and protected-path hooks
│   ├── feature-tester.md                  # carries the same hooks
│   └── feature-reviewer.md                # carries the output-check hook
├── skills/
│   ├── feature/SKILL.md                   # entry command /feature
│   ├── feature-planner-playbook/SKILL.md  # hidden from the / menu
│   ├── feature-implementer-playbook/SKILL.md
│   ├── feature-tester-playbook/SKILL.md
│   ├── feature-reviewer-playbook/SKILL.md
│   └── feature-conventions/SKILL.md       # code conventions from the analysis, hidden from the / menu
├── hooks/harness-kit/                     # hook scripts shared by every harness
│   ├── env-guard.mjs                      # project protection
│   ├── bash-confirm.mjs
│   ├── auto-format.mjs
│   ├── lint-feedback.mjs
│   └── protect-paths.mjs
└── harness-kit/
    ├── feature.json                       # harness record: blueprint, owned files, hashes
    └── _project.json                      # project-wide protection record
work/feature/<topic>/                      # outputs the roles hand to each other
```

- The entry command runs only when you type it (`disable-model-invocation: true`), so a team never starts by accident.
- Agents inherit your main model. Generated agents never get `permissionMode` or `mcpServers`.
- Playbooks and the conventions skill are hidden from the `/` menu and loaded into their agents automatically.
- A planning harness has the same parts. Its documents go to `docs/<name>/<topic>/` instead of `work/<name>/<topic>/`, and its entry skill also holds the interview questions.
- The conventions skill exists only when the code was analyzed, and a hook script only when a hook uses its recipe. Each script is copied once into `.claude/hooks/harness-kit/` and shared by every harness and role that uses it; what differs per hook (for example `--formatter prettier`) is passed as arguments, which the preview shows.

## Hook recipes

Claude only picks recipes and their parameters; the script builds each hook from its recipe, and the preview shows the exact command and when it runs. These are all the recipes:

| Recipe | What it does | When it runs | Where it goes |
|---|---|---|---|
| `env-guard` | Asks before a Bash command that mentions a secret env file and is not already blocked by the deny rules (see "Protection settings") | Before every Bash command | The whole project, in `.claude/settings.json`, installed with the `.env` protection |
| `output-check` | Checks that the role finished every item of its playbook checklist, and sends it back to work if not | When the role finishes | The agent file of the role that produces the final output, of any role whose gaps would break the next step, and of every role of a planning harness |
| `bash-confirm` | Asks before a command that deletes files recursively or by force, discards or rewrites git history, pushes, publishes a package, deploys or drops data, and before project commands named for it (such as `npm run deploy`) | Before each Bash command of the role | The agent file of every role that can run commands |
| `auto-format` | Formats the file with the project's formatter (Prettier, Biome, Black, Ruff, gofmt or rustfmt) | Right after the role writes or edits a file | The agent files of roles that write code, when the project has a formatter |
| `lint-feedback` | Runs the project's linter (ESLint, Biome or Ruff) on the file and tells the role about any problems, so it fixes them before going on | Right after the role writes or edits a file | The agent files of roles that write code, when the project has a linter |
| `protect-paths` | Asks before the role writes or edits a protected path: a lockfile, a migration folder, or a path you name | Before each Write or Edit of the role | The agent files of roles that edit project files, when the project has lockfiles or migration folders or you name paths |

- **Format and lint hooks use the project's own tools.** They run only a tool already installed for the project: JavaScript tools from `node_modules/.bin`, Python tools from `.venv/bin`, `venv/bin` or `PATH`, `gofmt` and `rustfmt` from `PATH`. They never download anything. Without the tool installed they do nothing, and on native Windows (outside WSL) they also do nothing in this version. Only a formatter or linter the project has can be chosen.
- **"Ask" means Claude Code asks you** before the command or the edit runs, and you allow or refuse it. `env-guard`, `bash-confirm` and `protect-paths` never block on their own. This works for team members running in the background too. If you refuse, the member reports the refused step. In non-interactive `claude -p` runs nobody can answer, so the step is refused; if you meant it, run the command or make the edit yourself.
- `protect-paths` watches Claude's Write and Edit tools only. A command that changes the file, such as `npm install` updating `package-lock.json`, is not covered.
- An automatic rule that no recipe covers (for example running the tests after each change) cannot be installed as a hook. Claude can add it to a playbook as a step instead: an instruction the agent follows, not an enforced rule.

## Protection settings

Installed once per project, shared by every harness, and kept when a harness is removed. `/harness-kit:edit` changes it later (see the levels below):

| Layer | What | Effect |
|---|---|---|
| 1 | `permissions.deny` in `.claude/settings.json`: `Read(**/.env)`, `Read(**/.env.*)`, `Read(**/.envrc)`, then the exception `Read(!**/.env.example)` | Claude's Read/Edit/Write tools, file search (best effort) and simple Bash reads such as `cat .env` are denied. Takes effect immediately |
| 2 | `env-guard` hook (before every Bash command) | Asks you before running a Bash command that mentions a secret env file and is not already blocked by layer 1 (for example a `node -e` one-liner or a script; simple reads such as `cat .env` are blocked outright) |
| 3 | Claude Code's sandbox (`sandbox.enabled`, `sandbox.filesystem.denyRead`) | Optional, and never set by harness-kit: blocks secret-file reads by every command Claude runs, scripts and one-liners included. See "The sandbox (layer 3)" below |

Limits: the goal is to keep secret values out of the conversation with Claude. A program or script that opens the file itself (for example an app loading `.env` with dotenv) is not blocked.

### The sandbox (layer 3)

Layers 1 and 2 cannot stop a script or a program that opens a `.env` file itself; layer 2 only asks before a command that names one. Claude Code's sandbox can: it runs every command Claude runs inside a boundary the operating system enforces, and while it is on, Claude Code adds the `.env` deny rules of layer 1 to the sandbox's read-deny list (`sandbox.filesystem.denyRead`). Every command Claude runs, scripts and one-liners included, is then refused those files.

harness-kit never turns it on. To turn it on yourself, run `/sandbox` in Claude Code and choose a mode (it is saved in `.claude/settings.local.json`, for you and this project only), or add this to `~/.claude/settings.json` for all your projects:

```json
{
  "sandbox": {
    "enabled": true
  }
}
```

To block more files for commands, or the `.env` files when the protection is off, list them in `sandbox.filesystem.denyRead`, for example `"./**/.env"` in the project's `.claude/settings.json`. On Linux and WSL2, list the `.env` files there even with the protection on (`"./**/.env"`, `"./**/.env.*"`, `"./**/.envrc"`): how the layer 1 patterns carry over to the sandbox on those systems is not documented. Its paths are written differently from permission rules; see "Sandbox path prefixes" in Claude Code's settings documentation. Before you turn it on:

- It does not work on native Windows (WSL2 works). On Linux and WSL2 it needs the `bubblewrap` and `socat` packages.
- It changes how every command runs: commands can write only in the project and a temp folder, reach the network only through a proxy that checks each domain, and some tools (for example `docker`) do not work inside it. The project's own commands that Claude runs, such as tests that load `.env`, cannot read it either.
- It covers commands only. Claude's Read tool stays under layer 1, and hooks run outside it. If Claude asks to run a failed command outside the sandbox, that run is not protected.
- Keep `sandbox.enabled` out of the shared `.claude/settings.json` unless the whole team wants it: it turns the sandbox on for everyone.

See https://code.claude.com/docs/en/sandboxing for the details.

`/harness-kit:edit` turns the layers off or on again, and changes the exceptions (template files without real values, such as `.env.example`):

| Level | What is on |
|---|---|
| `full` | Layers 1 and 2 (the default) |
| `deny-only` | Layer 1 only: a script or a one-liner that mentions a `.env` file runs without a question |
| `off` | Nothing: Claude can read `.env` files, and secret values can end up in the conversation |

Once you set a level, later installs and edits keep it as it is; only another protection change in `/harness-kit:edit` changes it.

Installing and editing harnesses only add to `settings.json`: missing entries are appended, and existing keys, values and order are kept. A protection change also removes entries, but only the ones harness-kit added and the new level no longer needs. The file is never touched when it cannot be changed safely, and the install or change stops:

- If it cannot be parsed (comments, a byte-order mark, or a syntax error), you are asked to fix it and run again.
- If it is valid JSON but its structure is not what is expected (for example `permissions` is not an object), you are asked to fix the file and run again.
- If it is valid JSON that cannot be rewritten without changing some of its values (very large integers, numbers such as `1.0` or `1e2`, duplicate keys, or escaped characters), the message ends with the missing entries as `settings.json` JSON, for example `{"permissions":{"deny":[...]},"hooks":{"PreToolUse":[...]}}`. Merge them into your file by hand and run again.

## Hooks: trust, and turning them off

- Hooks inside project agent files (`output-check`, `bash-confirm`, `auto-format`, `lint-feedback`, `protect-paths`) run only after you have accepted Claude Code's folder-trust dialog for the project in an interactive session. Until then they are skipped silently, and that includes non-interactive runs (`claude -p`, the Agent SDK), which show no dialog.
- The hook in `.claude/settings.json` (`env-guard`) is different: per Claude Code's documentation, non-interactive runs execute project settings hooks without a trust dialog. The `.env` deny rules apply regardless of trust.
- The hook scripts need Node.js on the machine that runs them. Without it, those hooks do nothing (see "Teammates without Node.js"); the `.env` deny rules still apply.
- To turn all hooks off for yourself, add `"disableAllHooks": true` to `.claude/settings.local.json` (personal, not committed); in the shared `.claude/settings.json` it turns them off for everyone. Either way it disables every hook, including the `env-guard` protection hook (the `.env` deny rules stay). To remove one hook of a role, ask `/harness-kit:edit`: it also removes the script when no harness uses it any more. By hand, delete its item from the `hooks:` block in that agent file and leave its script in `.claude/hooks/harness-kit/`, because other roles or harnesses may use it. To turn off only `env-guard`, ask `/harness-kit:edit` for the `deny-only` level; by hand, delete its entry in `settings.json` first, then its script file (the next install adds it back).

## What to commit

harness-kit never commits and never edits your `.gitignore`.

| Path | Commit? |
|---|---|
| `.claude/agents/`, `.claude/skills/`, `.claude/hooks/harness-kit/`, `.claude/settings.json` | Yes: teammates can use the harness without the plugin |
| `.claude/harness-kit/<name>.json`, `.claude/harness-kit/_project.json` | Yes: records which files belong to which harness. The record includes your original request text |
| `.claude/harness-kit/drafts/` | No: temporary drafts |
| `.claude/harness-kit/backups/` | No: previous versions of the files an edit replaced or deleted; git already ignores them |
| `work/<name>/` | Your call |
| `docs/<name>/` (planning harness documents) | Your call: they are meant to be kept and reviewed, like other project documents |

If your project runs a lint or format check over the whole folder (`eslint .`, `prettier --check .`), add `.claude/` (and `work/` if you commit it) to that tool's ignore list: the generated files follow Claude Code's formats, not your project's style. harness-kit does not change those tool settings.

Note on drafts: in Claude Code's default and accept-edits permission modes, writing the draft under `.claude/` shows a permission prompt, because `.claude/` is a protected folder. Choosing "Yes, and allow Claude to edit files in this project's .claude folder for this session" avoids a new prompt each time the draft is revised.

If a new entry command does not appear in the `/` menu, run `/reload-skills`.

## Teammates without Node.js

A teammate who uses the harness needs neither harness-kit nor Node.js to run `/<name>`. Only the hook scripts run on Node.js. On a machine without it:

- **Still works**: the `.env` deny rules (layer 1), and the check that sends a role back when its checklist is not done (`output-check`, which Claude Code runs itself).
- **Does nothing**: the `.env` Bash check (layer 2) and the `bash-confirm`, `protect-paths`, `auto-format` and `lint-feedback` hooks. Each fails to start, Claude Code shows that the hook failed and goes on, so dangerous commands and edits to protected paths run without the question, and files are not formatted or linted.
- **What to do**: install Node.js 18.3 or later. A teammate who cannot can turn hooks off knowingly with `"disableAllHooks": true` in their `.claude/settings.local.json`, which also turns off `output-check`; the `.env` deny rules keep working.

## Plugin folders

| Folder | What it is | When it is used | Copied into your project? |
|---|---|---|---|
| `references/` | Guidance documents for Claude: designing roles (`role-design`), analyzing the code (`codebase-analysis`), starting from a template (`templates`), choosing hooks (`hook-selection`), planning teams and linked pairs (`planning-harness`), filling in the blueprint (`blueprint-schema`), writing agents and skills (`writing-agents`, `writing-skills`), explaining the result (`usage-guide`) and changing installed harnesses (`editing`) | `/harness-kit:new` reads each one at its stage: during design, and after install for the usage guide. `/harness-kit:edit` reads `editing` and the ones its change needs | No |
| `agents/` | The read-only analysis agent `codebase-analyst`. It reads only files from the list `kit.mjs scan` made, has only the Read and Glob tools, and returns the project's conventions with their evidence files | `/harness-kit:new` starts it in a code project, before the design; `/harness-kit:edit` when it analyzes the code again | No: its rules reach your project only as the conventions skill you approved in the preview |
| `templates/` | Ready-made blueprints for common teams, with roles, playbooks, workflow and hooks already written and checked. There are four: `code-review` (`/change-review`), `domain-planning` (`/domain-plan`), `content-production` (`/content`) and `research` (`/research`) | `/harness-kit:new` starts from a template when the goal fits it, then adapts it to your project and language | No: a harness built from it is installed like any other, after the preview |
| `locales/` | `ko.json`, the Korean text of every message `kit.mjs` prints for people (the English text is in `scripts/lib/messages.mjs`) | `kit.mjs` reads it when a skill runs it with `--lang ko`, because you wrote in Korean | No |
| `recipes/` | Vetted hook templates. Each recipe fixes the event, the hook type and the parameters it accepts. There are six, listed in "Hook recipes" above | The blueprint only names a recipe and its parameters; the script builds the actual hook from the recipe, so Claude never writes hook commands freely | Partly: the script of each recipe in use is copied once to `.claude/hooks/harness-kit/`, and the hook entries go into the agent files (`env-guard` into `settings.json`). `output-check` has no script and becomes a hook entry in the agent file |
| `scripts/` | The Node.js part that must behave the same way every time. `kit.mjs` has seven commands (`status`, `scan`, `show`, `render`, `plan`, `apply`, `validate`). `plan` and `apply` take one blueprint, or two for a linked pair; with `--edit`, `--remove` or `--protection` they change installed harnesses or the protection, and with `--restore` they put back the files of a backup. Every command takes `--lang en` or `--lang ko` for the language of its messages. `lib/` holds tooling detection and the analysis file list, validation, file rendering, the preview and approval code, the `settings.json` merge and edit, edit plans with backups, and install with rollback | `/harness-kit:new` runs `kit.mjs` through Bash at the status check (`status`), the code analysis (`scan`), the preview (`plan`) and the install (`apply`, which checks the written files and rolls back on errors, then `validate` once). `/harness-kit:edit` runs `status`, `show` (the installed harness and which files you edited), `plan` and `apply` with `--edit`, `--protection` or `--restore`, then `validate`; when a change touches a file you edited, `show --file` and `render` print that file as harness-kit wrote it before and as it would write it now. `/harness-kit:check` runs only `validate` | No |

In short: `references/` guides Claude's judgment, `templates/` gives it a checked starting point, the agent in `agents/` can only read, `recipes/` limits what a hook can be, and `scripts/` does every file write and check. The safety rules therefore do not depend on Claude following instructions.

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
skills/check/        the /harness-kit:check skill
skills/edit/         the /harness-kit:edit skill
agents/              the read-only codebase-analyst agent
references/          guidance the skills read (role design, planning harnesses, code analysis, templates, blueprint schema, writing agents and skills, hooks, usage, editing)
templates/           ready-made blueprints (code-review, domain-planning, content-production, research)
recipes/             vetted hook recipes (env-guard, output-check, bash-confirm, auto-format, lint-feedback, protect-paths)
locales/ko.json      the Korean message catalog (--lang ko)
scripts/kit.mjs      the command-line script: status | scan | show | render | plan | apply | validate
scripts/lib/         tooling detection and scan, validation, rendering, planning, edit plans and backups, restore, settings merge, install with rollback, the English message catalog
tests/               node:test suites and fixtures
```

## License

MIT. See [LICENSE](LICENSE).
