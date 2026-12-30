# Usage guide (after install)

What to tell the user after `apply` installed the harness (exit 0, `Installed.`). Read this in Step 9 of `/harness-kit:new`; Step 9 of `/harness-kit:edit` uses parts of it. Write the message in the user's language, in plain words, and keep it short: the user wants to try the team. Use the facts in this file; do not promise anything beyond them.

## Message template

Fill in each part for the installed harness. Leave out a part only when it does not apply (for example the hook part when `hooks[]` is empty).

1. **Ready**: one line: `/<name>` is installed, with its roles (by title). For a linked pair, one line per harness, then the order of use from "Planning harnesses and linked pairs" below.
2. **How a run goes**: two or three sentences from "How a run goes" below, for this harness: the task check, the spec the user approves before anything is built, the acceptance tests seen failing first (with `tdd`), the verification with its fix rounds; for a planning harness, the questions, the options and the user's decision. Say that the notes go to `<workDir>/<task>/` (planning: `<outputsDir>/<NN>-<topic>/`) and are not committed ("Process notes in .work/" below), and that each finished task brings the project docs it made outdated up to date (with `docsDir`, also a result doc per feature in `<docsDir>/`), which are committed for the team to read.
3. **Try it**: 2-3 real example requests for the user's own goal, each with one line on what happens. Both forms start the team: `/feature password reset API`, or in plain words "add a password reset API" (the description of `/<name>` matches it). For a pair, show the order: `/blog-plan spring release notes` (the questions, the options, your decision, then `handoff.md`), then `/blog` (it offers that handoff and builds from it).
4. **Automatic rules**: one plain sentence per installed rule (roles with the same rule can share one sentence):
   - each `output-check`: "When the <role> finishes, Claude checks that its report covers <checklist items>. If something is missing, the <role> is sent back to finish it."
   - each `bash-confirm`: "Before the <role> runs a command that deletes files recursively or by force, discards or rewrites git history, pushes, publishes a package, deploys or drops data, Claude Code asks you first." With `extra`, add: "It also asks before <the extra commands>."
   - each `auto-format`: "Each time the <role> writes or edits a file, the project's <formatter> formats it."
   - each `lint-feedback`: "Each time the <role> writes or edits a file, the project's <linter> checks it; if it finds problems, the <role> is told and fixes them before going on."
   - each `protect-paths`: "Before the <role> writes or edits <paths>, Claude Code asks you first."
   - project protection (whether installed now or already there): "Claude cannot read `.env`, `.env.*` or `.envrc` files anywhere in this project (`.env.example` stays readable). Simple commands that read one of those files, such as `cat .env`, are blocked outright. For other Bash commands that mention one, such as a `node -e` one-liner or a script, Claude Code asks you before running it."
5. **Code conventions** (only when the harness has them): one or two sentences from "Code conventions" below: the <roles> follow the rules found in the code, kept in `.claude/skills/<name>-conventions/SKILL.md`; `CLAUDE.md` wins where they differ; a wrong rule can be edited or deleted in that file. When the install created a `CLAUDE.md`, add one or two sentences from "The project's CLAUDE.md" below.
6. **Limits of the protection**: if `status` listed `signals.envFiles`, say that those files are covered by the protection (name the paths, never open them). Then see "Project protection: scope and limits" below. Say it in two or three sentences, the last one naming the optional sandbox ("Optional layer 3: the sandbox") as the way to block secret reads by every command too.
7. **When hooks run**: the rules in "When hooks run" below, in two or three sentences: hooks in agent files need the folder-trust dialog accepted interactively (this also applies to `claude -p` and Agent SDK runs); the `settings.json` hook runs in `-p`/SDK runs without a dialog. With `bash-confirm` or `protect-paths`, add one sentence from "When a hook asks" below; with `auto-format` or `lint-feedback`, one sentence from "Format and lint hooks" below. When a role has `WebSearch` or `WebFetch`, add one sentence from "Roles that use the web" below.
8. **Turning hooks off**: one or two lines pointing to "Turning hooks off" below.
9. **What to commit**: the short list from "What to commit" below, including that the record contains the original request text and that `.work/` is left out unless the user removes `.work/.gitignore`. When the harness or the project protection has command hooks, add one sentence from "Teammates without Node.js" below: teammates need Node.js 18.3 or later for those hooks to run (the helper script of an execution harness needs it too).
10. **Checking and changing later**: "If something seems off later, `/harness-kit:check` checks the installed files and explains any problem in plain words. It changes nothing. To change the team later (add or remove a role or a hook, link a planning team, remove the team, or adjust the `.env` protection), use `/harness-kit:edit`. It can also undo a change it made: ask it to 'undo the last change'."
11. **If `/<name>` does not appear**: "Run `/reload-skills`, or restart Claude Code."

## Example (feature harness, English)

```text
/feature is ready: a spec writer, a QA engineer and an implementer.

How a run goes: the spec writer writes a spec with numbered acceptance criteria, and nothing is built
until you approve it. The QA engineer then writes tests for the criteria and sees them fail first; the
implementer builds until they pass; the QA engineer checks every criterion, with up to 2 fix rounds before
it stops and reports. The notes of each task go to .work/sdd/<task>/, which is not committed; a finished
feature is described in docs/feature/<group>/<feature>.md, which is committed for the team to read.

Try it:
- /feature password reset API: a spec for you to approve, then tests, code and a verification report
- or just ask "add CSV export to the orders page" and the team starts the same way

Automatic rules:
- When the spec writer, the QA engineer or the implementer finishes a step, Claude checks that its report
  covers its checklist. If something is missing, it is sent back to finish it.
- Before the QA engineer or the implementer runs a command that deletes files recursively or by force,
  discards or rewrites git history, pushes, publishes a package, deploys or drops data, Claude Code asks
  you first.
- Claude cannot read .env, .env.* or .envrc files in this project (.env.example stays readable).
  Simple commands that read one of those files (for example cat .env) are blocked outright; for other Bash
  commands that mention one (for example a node -e one-liner or a script), Claude Code asks you first.
  This keeps secret values out of the conversation; it cannot stop a program from reading the file itself.

The step checks and the command check run only after you have accepted Claude Code's "trust this
folder" prompt here in an interactive session; until then they are skipped, also in `claude -p` runs.
If a step reports a command as refused by that check, run the command yourself if you meant it.
To turn hooks off just for you, add "disableAllHooks": true to .claude/settings.local.json; this turns off
every hook, including the .env check (the .env read block stays).
Commit .claude/agents, .claude/skills, .claude/hooks/harness-kit, .claude/settings.json and
.claude/harness-kit/*.json so teammates can use /feature without harness-kit (the record includes your
original request text), and docs/feature/ with the result docs. .work/ holds the process and stays out of git.
If something seems off later, /harness-kit:check explains what it finds; to change the team later, or
undo such a change, use /harness-kit:edit.
If /feature does not show up, run /reload-skills.
```

## Facts to draw on

### Project protection: scope and limits

- **What it blocks** (layer 1, `permissions.deny` in `.claude/settings.json`): Claude's Read, Edit and Write tools on `.env`, `.env.*` and `.envrc` in every folder, file search on a best-effort basis, and simple Bash reads such as `cat .env`. This takes effect immediately, with or without folder trust. `.env.example` stays readable.
- **What it asks about** (layer 2, the `env-guard` hook): a Bash command that mentions a secret env file and is not already blocked by layer 1, for example a `node -e` one-liner or a script. Claude Code asks the user before running it, including in bypass mode. Simple commands such as `cat .env` never reach this question: the layer 1 deny rules refuse them first.
- **What it cannot block**: a program or script that opens the file itself. If Claude runs an app that loads `.env` (for example with dotenv) or a script that reads the file inside, the file is read. That is normal app behavior and not a target: the goal is to keep secret values out of the conversation with Claude.
- **Stronger, optional layer 3**: Claude Code's sandbox blocks those reads for every command Claude runs, scripts and one-liners included. harness-kit does not turn it on; see "Optional layer 3: the sandbox" below. Mention it as an option; never configure it.

### Optional layer 3: the sandbox

Claude Code's sandbox runs every shell command Claude runs, and every program such a command starts, inside a boundary the operating system enforces. harness-kit never turns it on and never writes its settings: it changes how every command runs, so it is the user's decision. Use these facts (from Claude Code's sandboxing documentation, https://code.claude.com/docs/en/sandboxing) when the user asks, or in one sentence among the protection limits:

- **What it adds**: while the sandbox is on, Claude Code adds the `Read(...)` deny rules of the settings files to the sandbox's read-deny list (`sandbox.filesystem.denyRead`). The layer 1 rules for `.env`, `.env.*` and `.envrc` then hold for every command Claude runs, including scripts, `node -e` one-liners and the programs they start: the reads layer 1 cannot see and layer 2 only asks about are refused. On Linux and WSL2 the docs do not say how the `Read(**/.env)` patterns map onto the sandbox, and a sandbox path that starts with `**` may cover nothing there, so on those systems suggest listing the files in `sandbox.filesystem.denyRead` as well (`"./**/.env"`, `"./**/.env.*"`, `"./**/.envrc"` in the project's settings).
- **Turning it on, by hand**: run `/sandbox` in Claude Code and choose a mode; it saves `sandbox.enabled` to `.claude/settings.local.json` (this project, only this user). For every project of this user, add this to `~/.claude/settings.json`:

  ```json
  {
    "sandbox": {
      "enabled": true
    }
  }
  ```

  On Linux and WSL2 the sandbox needs the `bubblewrap` and `socat` packages; `/sandbox` shows what is missing. Recommend a personal file: `sandbox.enabled` in the committed `.claude/settings.json` turns the sandbox on for every teammate.
- **Other files, or protection off**: paths listed in `sandbox.filesystem.denyRead` are blocked for commands as well. They are written differently from permission rules: `~/` is the home folder, `/` the filesystem root, and `./` the project root in the project's `.claude/settings.json` (but `~/.claude` in `~/.claude/settings.json`). `**` works anywhere on macOS, and on Linux and WSL2 only after the first folder of the full path, so `"./**/.env"` in the project's settings covers every `.env` in the project. Point to the docs' "Sandbox path prefixes" before the user writes one.
- **Limits**:
  - Not on native Windows: commands run there without the sandbox (WSL2 works).
  - It changes how every command runs: commands may write only inside the project and a temp folder, reach the network only through a proxy that checks each domain (in the default permission modes Claude Code asks before a new one), and cannot read common credential folders such as `~/.ssh`. Some tools fail inside it (`docker`, `watchman`, plain `ssh`, most database clients). The project's own commands that Claude runs, such as tests or a dev server, cannot read `.env` either; the user runs those themselves, or lists them in `sandbox.excludedCommands`, which runs them outside the sandbox with full access.
  - It covers shell commands only: Claude's Read tool stays under layer 1, and hooks (`env-guard` included) and MCP servers run outside it.
  - When the sandbox cannot start, commands run without it unless `sandbox.failIfUnavailable` is `true`. When a command fails inside it, Claude may ask to run it again outside it: that retry is not sandboxed, so the user declines it for a command that touches a secret file, or turns the retry off with `sandbox.allowUnsandboxedCommands: false`.
  - The docs do not say whether layer 1's exception rule (`Read(!**/.env.example)`) carries over, so a sandboxed command may be refused `.env.example` as well.

### When hooks run

The two kinds of hooks behave differently. Do not merge them into one rule.

- **Hooks in agent files (`output-check`, `bash-confirm`, `auto-format`, `lint-feedback`, `protect-paths`)**: they run only after the user has accepted Claude Code's folder-trust dialog for this project in an interactive session. Until then they are skipped silently, so the check seems to do nothing. This also applies to `claude -p` and Agent SDK runs: they show no dialog, so agent-file hooks run there only if the folder was already trusted interactively (measured: a `-p` run in an untrusted folder skipped them). If the user never accepted the dialog, they should start Claude Code interactively in this folder once and accept it.
- **Hooks in `.claude/settings.json` (`env-guard`)**: Claude Code's documentation says non-interactive runs (`claude -p`, the Agent SDK) run project hooks without a trust dialog, so `env-guard` is active in those runs too. Point this out if the user runs Claude Code from scripts or CI.
- The `.env` deny rules work regardless of trust.
- The command hooks (`env-guard`, `bash-confirm`, `auto-format`, `lint-feedback`, `protect-paths`) need Node.js on the machine that runs them; see "Teammates without Node.js" below.

### Teammates without Node.js

The generated harness needs no Node.js to run: its agents, skills and entry command work without it, and teammates do not need harness-kit. Only the command hooks run a Node script. On a machine without Node.js:

- **Still works**: layer 1, the `.env` deny rules (they are settings, not a program), and every `output-check` (a prompt hook: Claude Code itself checks the checklist).
- **Does nothing**: `env-guard` (layer 2) and the recipe hooks `bash-confirm`, `protect-paths`, `auto-format` and `lint-feedback`. Each fails to start; Claude Code treats that as a non-blocking error, shows a notice that the hook failed, and goes on. So Bash commands that mention a `.env` file, dangerous commands and edits to protected paths run without the question, and written files are not formatted or linted.
- **What to do**: install Node.js 18.3 or later (https://nodejs.org, a version manager such as nvm, fnm or volta, or the system's package manager), then start Claude Code again. A teammate who cannot install it can turn hooks off knowingly with `"disableAllHooks": true` in their `.claude/settings.local.json`: that stops the failure notices but also turns off `output-check` and every other hook; the `.env` deny rules keep working.

### When a hook asks

`bash-confirm`, `protect-paths` and `env-guard` never block on their own: Claude Code asks the user before the command or edit runs, and the user allows or refuses it. This also holds for team members running in the background: Claude Code shows the question with the reason, for example "This command pushes to a remote (git push)". If the user refuses, the member reports the refused step in its completion report instead of trying another way. The question appears in bypass mode too (`--dangerously-skip-permissions`), with Yes preselected, so Enter alone runs the command: tell the user to read it before answering. Claude Code labels a role's hook "[settings]" and points to `settings.json`, but `bash-confirm` and `protect-paths` live in the role's agent file, `.claude/agents/<name>-<id>.md` (only `env-guard` is in `settings.json`); to change or remove one, see "Turning hooks off" below. In non-interactive `claude -p` runs nobody can answer, so the step is refused. Tell the user what that looks like: if they refused something they meant, they can run the command or make the edit themselves.

### Format and lint hooks

- `auto-format` and `lint-feedback` run only the project's own installed tool: JavaScript tools from `node_modules/.bin` (installed with the project's dependencies), Python tools from `.venv/bin`, `venv/bin` or `PATH`, `gofmt` and `rustfmt` from `PATH`. They never download anything.
- Without the tool installed they do nothing, silently; the same on native Windows (outside WSL) in this version. If the user expects formatting and sees none, the first thing to check is that the project's dependencies are installed.
- `auto-format` prints nothing; the file simply comes out formatted. `lint-feedback` speaks only when the linter finds problems, and then the role fixes them before it goes on.

### How a run goes

- **Execution harness**: the leader (the main conversation) first checks the request: a one- or two-file fix is done directly; an unfinished task resumes where it stopped; otherwise a new task folder starts with the user's words verbatim. The spec role writes numbered acceptance criteria, and **nothing is built until the user approves them**. The spec (and the contract) are frozen by hash. With `tdd`, the QA role writes one acceptance test per automatic criterion and sees each fail first; those tests are frozen too, and the build roles never change them. The build roles work test-first. The verification checks every criterion; failures go back to the build for up to `fixRounds` rounds (2 by default), and then the run stops and reports instead of looping. A task whose verification has no failure ends with the docs step: the spec role brings the docs the user approved with the spec up to date (the README, `docs/`, API references the change made outdated, and with `docsDir` the feature's result doc `<docsDir>/<group>/<feature>.md`), and the helper script checks they hold no process details. The final report lists every criterion with pass or fail, what the user should check by hand, and the docs created or updated. After it, the leader may propose a line for the project's instruction file ("The project's CLAUDE.md" below); most runs end without that question.
- **Planning harness**: the leader asks the questions and narrows the topic to one or two decisions, researchers look at it from several angles at once, the planner writes options with a recommendation, the reviewer checks them, and **the user decides**: a recommendation never becomes a decision on its own. The planner then records the decision as `handoff.md`.
- **Starting a run**: `/<name> <request>`, or a plain request that matches the description. A team that starts by accident stops at the task check or the spec approval, before anything is built.
- **Agents keep their context**: the leader starts each agent once and continues it with SendMessage for later steps and fixes. If SendMessage is not available in the user's Claude Code, the leader starts a new agent with the earlier files instead.

### Process notes in .work/

- Execution harnesses write their notes to `.work/sdd/<task>/`, planning harnesses to `.work/plan/<NN>-<topic>/` (with the index `.work/plan/decisions.md`). The results themselves are project files: the code and the tests, or the text or report at the path the spec names, and with `docsDir` the result docs.
- harness-kit writes `.work/.gitignore` containing `*`, so git ignores the notes without any change to the project's own `.gitignore`. The notes are the process (the user's words, research, options, specs, reviews, handoffs): they stay on the machine where the work ran. What teammates should read goes in the result docs, which are committed. Do not suggest committing `.work/` to share decisions: it shares the process, not the result.
- **Docs**: when a task's verification has no failure, the docs the spec named are brought up to date: the README and other project docs the change made outdated, a `CHANGELOG.md` entry when the project keeps one, and with `docsDir` (`docs/feature` by default for feature teams) a result doc per feature in a product-area folder. They describe what is true now; no task paths, AC numbers, dates of changes, the user's words or change history. Planning decisions reach the docs only once they are built.
- The helper script `.claude/skills/<name>-sdd/sdd.mjs` freezes and checks files, checks that every automatic criterion has a test, runs the tests one at a time (a lock under `.work/.locks/` keeps parallel agents from running tests together), and checks that the docs (`docs`) and the code and tests a task changed (`clean`) hold no process details: comments say why in terms of the product, never name task files, question numbers or the task's history, and only the acceptance tests keep their `[<task>]` tag and `AC-<n>` titles. It uses only Node.js.

### Worktrees

- Only when the user asks ("do this in a worktree"), an execution harness runs a task in a git worktree: `.claude/worktrees/<task>/` in the project, on a new branch from the last commit. Uncommitted changes of the project folder are not in it. `.claude/worktrees/.gitignore` keeps it out of git without a change to the project's own `.gitignore`.
- The notes stay in the project folder's `.work/sdd/<task>/`, so they survive the worktree. The harness never commits, merges or removes the worktree on its own: `git worktree remove .claude/worktrees/<task>` removes it, and git refuses while it holds uncommitted changes.
- A new worktree has no installed dependencies: the team installs them there. Ignored files it needs, such as `.env`, are copied when `.claude/worktrees/.worktreeinclude` lists them (one pattern per line, `.gitignore` syntax, paths from the project folder). An install of an execution harness creates the file when the project has none and git ignores files the project needs; it is the user's from then on. It is not committed, so in a new clone the harness starts without a list: it names the ignored files it did not copy and proposes the lines a task needs. A `.worktreeinclude` in the project root is used when that file does not exist. Claude Code's own worktrees (`claude --worktree`, isolated subagents, the desktop app) read only the one in the root. `.work/` is never copied.
- While a worktree exists, a tool that scans the whole project folder without reading `.gitignore` files (Jest and Vitest, or an `eslint .`) also finds the copies under `.claude/worktrees/`. Tell a user of such a tool to add `.claude/worktrees/` to its ignore setting (`testPathIgnorePatterns` and `modulePathIgnorePatterns`, `test.exclude`, `ignores`).

### Planning harnesses and linked pairs

- **Order of use for a pair**: first `/<p> <topic>` settles the decisions; then `/<e>` builds from them. Each run of `/<e>` looks for the handoffs in `<outputsDir of p>/*/handoff.md`: with one, it uses it; with several, it asks which one and offers the most recently changed one first. Without any, it says a plan can be made first with `/<p>`, and goes on without a handoff only if the user wants.
- **The interview**: `/<p>` (or a planning harness alone) asks its questions in the conversation before the research starts, because the roles cannot ask the user. The user's words are saved verbatim to `00_input.md` in the topic folder and given to every role.
- **Where the documents go**: `.work/plan/<NN>-<topic>/` holds `00_input.md` (with the user's decision), the research, the options, the review and `handoff.md`; `.work/plan/decisions.md` lists every decided topic. They are not committed ("Process notes in .work/"): they are how a decision was reached. When the execution harness has `docsDir`, its result docs describe what is built now, and the research and options of each topic start from them.
- **The handoff**: `handoff.md` always has the same four sections: confirmed decisions, tasks, open items and references. The execution team follows its confirmed decisions and tasks, and reports a conflict as an open question instead of reopening a decision.
- **Already installed harnesses**: `/harness-kit:edit` links two installed harnesses, unlinks them, or adds a new planning or execution team linked to an installed one, in one preview.

### Roles that use the web

Roles with `WebSearch` or `WebFetch` (for example in the `research` template) look things up on the web. Depending on the user's permission settings, Claude Code may ask before a web search or a page fetch; allowing it lets the role continue.

### Code conventions

- The `<name>-conventions` skill holds the rules the analysis found in the code, each with the files it is based on. It is hidden from the `/` menu and loaded into the roles listed in the preview, which follow it when they write or review code.
- If `CLAUDE.md` says otherwise, `CLAUDE.md` takes precedence: the skill says so at the top.
- To change or delete a wrong rule, edit `.claude/skills/<name>-conventions/SKILL.md` by hand (`validate` then shows a `FILE_MODIFIED` warning, which is expected).
- When the code changes and a file a rule is based on is deleted, `/harness-kit:check` reports it (`CONVENTIONS_EVIDENCE_MISSING`), so the rule can be reviewed.

### The project's CLAUDE.md

- **Created by the install** only when the project had no `CLAUDE.md` or `AGENTS.md`, from the lines the user saw in the preview: commands, conventions and gotchas the code does not show. Claude reads it in every conversation of the project. Its commands were read from the project's files, not run, so the user should try them once.
- It is the user's file: harness-kit never changes, checks or removes it. They edit it like any file; `/doctor prompt-audit` of Claude Code finds lines that are out of date.
- **Lessons**: after the report of a task, an execution harness may propose a line for this file (or for the `AGENTS.md` Claude reads), when the same correction came up for the second time, the user stated a standing rule, a failure would meet anyone new to the project, or a line is wrong now. A correction made once is only noted in the task folder. The user picks the lines; without an answer nothing changes. A declined line is not proposed again. Whether something came up before is read from the task folders in `.work/`, so it counts on this machine only.

### Turning hooks off

- **All hooks**: add `"disableAllHooks": true` to `.claude/settings.local.json` (personal, not committed) to turn them off only for yourself; in the committed `.claude/settings.json` it turns them off for everyone who uses the project. Either way it turns off every hook, including the `env-guard` protection hook and any other hooks the user has. The `.env` deny rules keep working.
- **One hook of a role** (`output-check`, `bash-confirm`, `auto-format`, `lint-feedback`, `protect-paths`): ask `/harness-kit:edit` to remove it. It removes the hook from the blueprint too, so later changes do not bring it back, and it moves a hook script no harness uses any more to the backup. By hand: open that role's agent file, `.claude/agents/<name>-<id>.md`, and remove that hook from its `hooks:` block: the list item that runs the hook's script (`.claude/hooks/harness-kit/<recipe>.mjs`) or, for `output-check`, its checklist prompt, with all of its lines. The item starts with `- matcher:` (or `- hooks:` for `output-check`). Remove an event name (`PreToolUse:`, `PostToolUse:`, `Stop:`) left with no items, and the whole `hooks:` block when no hook is left. Leave the script file in `.claude/hooks/harness-kit/`: other roles or harnesses may use it.
- **`env-guard`**: ask `/harness-kit:edit` to keep only the deny rules (protection level `deny-only`). It removes the hook entry and the script, and later installs and edits keep that level; an entry removed by hand would come back with the next install. By hand: delete its entry under `hooks` → `PreToolUse` in `.claude/settings.json` first; then the file `.claude/hooks/harness-kit/env-guard.mjs` can be deleted too. Never delete only the file: the remaining entry would show an error on every Bash command.
- **All of the protection**: ask `/harness-kit:edit` to turn the protection off (level `off`). By hand: also delete the `Read(...)` rules for `.env` files from `permissions.deny` (three, plus one exception rule per exception, four by default).
- Hand-edited files are fine. harness-kit notes that they were changed by the user (`validate` shows a `FILE_MODIFIED` warning) and will not overwrite them: a later `/harness-kit:edit` keeps them, and when a change touches one, it carries the user's changes over. A deleted file that harness-kit installed shows up in `validate` as `FILE_MISSING`; that is expected after turning something off (`validate` then reports an error and exits 1; this is harmless).

### Playbooks are meant for their agent

The `<name>-<id>-playbook` skills (and the `<name>-conventions` skill) are hidden from the `/` menu and are loaded into their agents automatically. Claude in the main conversation can technically still call them; that cannot be fully blocked. The user should start work with `/<name>`.

### What to commit

harness-kit never commits and never changes the project's `.gitignore`. Recommend:

| Path | Commit? | Why |
|---|---|---|
| `.claude/agents/`, `.claude/skills/`, `.claude/hooks/harness-kit/`, `.claude/settings.json` | Yes | Teammates can use the harness without installing harness-kit |
| `.claude/harness-kit/<name>.json`, `.claude/harness-kit/_project.json` | Yes | Records which files belong to which harness and the blueprint each was built from, so `/harness-kit:edit` (and later versions of harness-kit) can change them safely. **The record contains the user's original request text verbatim**: tell the user so they can check they are comfortable sharing it |
| `CLAUDE.md` (when the install created it, or a lesson was added) | Yes | The project's instructions for Claude, for every teammate |
| `.claude/harness-kit/drafts/` | No | Temporary blueprint drafts; empty after a successful install |
| `.claude/harness-kit/backups/` | No | The previous versions of the files an edit replaced or deleted. harness-kit puts a `.gitignore` there, so git ignores them |
| `.work/` | No | The process notes of the tasks and topics. harness-kit puts a `.gitignore` there |
| `.claude/worktrees/` | No | The git worktrees of tasks, and `.worktreeinclude`, the list of ignored files a new one gets a copy of. Its own `.gitignore` keeps it out; the work in it is committed on the worktree's branch |
| `<docsDir>/` (`docs/feature/`) | Yes | The result docs: what finished work produced, for every teammate to read |
| `work/<name>/`, `docs/<name>/` (harnesses from before 0.2.0) | The user's call | The outputs of earlier runs; harness-kit never moves or deletes them |

If the project runs a lint or format check over the whole folder (for example `eslint .` or `prettier --check .`), the files under `.claude/` are written in Claude Code's formats, not in the project's style, so the check may list them. Tell the user they can add `.claude/` to that tool's ignore list (for example `.prettierignore`, or `ignores` in `eslint.config.js`). harness-kit does not change those files.

### Changing the harness later

- `/harness-kit:edit` changes an installed harness: it adds, changes or removes roles, playbooks and hooks, changes the interview, the entry command or the output folder, analyzes the code again for new code conventions, links or unlinks installed harnesses (or adds a planning or execution team linked to one), and removes a harness. It also changes the `.env` protection layer by layer: `full`, `deny-only` (no Bash check) or `off`.
- Every change shows a preview first and changes nothing until the user approves it, like the install.
- Files the user edited by hand keep their edits: a change that does not touch them leaves them alone, and one that does carries the user's changes over, shown line by line in the preview.
- Before a file is replaced or deleted, it is copied to `.claude/harness-kit/backups/<time>/`, with a `backup.json` that lists what changed. Git ignores the backups, and harness-kit never deletes them.
- `/harness-kit:edit` also undoes a change from its backup ("undo the last change"): a preview shows what comes back, nothing changes until the user approves it, and the undo is backed up too. A file that changed after that change blocks it, so changes are undone newest first. An install makes no backup; it is undone by removing the harness.
- Running `/harness-kit:new` again with the same name stops with a conflict; a new harness needs a new name.
- `/harness-kit:check` explains any problem it finds in the installed files, with how to fix it, and changes nothing.

### Languages

- harness-kit's own output follows the language the user writes in. In Korean, `/harness-kit:new` and `/harness-kit:edit` show the preview, the results, the warnings and the errors in Korean (they run `kit.mjs` with `--lang ko`); codes, file paths, commands and the approval code stay as they are. Any other language gets English.
- The harness's own files are written in the request language (the blueprint `language`: Korean or English). The sections harness-kit generates in them stay in English, and so do the four headings of `handoff.md`.

### If the entry command does not appear

Claude Code normally picks up new skills during the session. If `/<name>` is not in the `/` menu, run `/reload-skills`, or restart Claude Code.
