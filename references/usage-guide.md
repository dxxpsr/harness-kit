# Usage guide (after install)

What to tell the user after `apply` prints `Installed.`. Read this in Step 9 of `/harness-kit:new`. Write the message in the user's language, in plain words, and keep it short: the user wants to try the team. Use the facts in this file; do not promise anything beyond them.

## Message template

Fill in each part for the installed harness. Leave out a part only when it does not apply (for example the hook part when `hooks[]` is empty).

1. **Ready**: one line: `/<name>` is installed, with its roles (by title) and the output folder `<workDir>/<topic>/`.
2. **Try it**: 2-3 real example commands for the user's own goal, each with one line on what happens. For a feature harness: `/feature password reset API`, `/feature export orders as CSV`.
3. **Automatic rules**: one plain sentence per installed rule:
   - each `output-check`: "When the <role> finishes, Claude checks that its report covers <checklist items>. If something is missing, the <role> is sent back to finish it."
   - project protection (whether installed now or already there): "Claude cannot read `.env`, `.env.*` or `.envrc` files anywhere in this project (`.env.example` stays readable). Simple commands that read one of those files, such as `cat .env`, are blocked outright. For other Bash commands that mention one, such as a `node -e` one-liner or a script, Claude Code asks you before running it."
4. **Limits of the protection**: if `status` listed `signals.envFiles`, say that those files are covered by the protection (name the paths, never open them). Then see "Project protection: scope and limits" below. Say it in two or three sentences.
5. **When hooks run**: the two rules in "When hooks run" below, in two sentences: hooks in agent files need the folder-trust dialog accepted interactively (this also applies to `claude -p` and Agent SDK runs); the `settings.json` hook runs in `-p`/SDK runs without a dialog.
6. **Turning hooks off**: one or two lines pointing to "Turning hooks off" below.
7. **What to commit**: the short list from "What to commit" below, including that the record contains the original request text.
8. **If `/<name>` does not appear**: "Run `/reload-skills`, or restart Claude Code."

## Example (feature harness, English)

```text
/feature is ready: a planner, an implementer, a tester and a reviewer. Their files go to work/feature/<topic>/.

Try it:
- /feature password reset API: plan.md, changes.md, test-report.md, then review.md
- /feature export orders as CSV

Automatic rules:
- When the reviewer finishes, Claude checks that its report covers every changed file, the acceptance
  criteria and the severity ranking of the findings. If something is missing, the reviewer is sent back
  to finish it.
- Claude cannot read .env, .env.* or .envrc files in this project (.env.example stays readable).
  Simple commands that read one of those files (for example cat .env) are blocked outright; for other Bash
  commands that mention one (for example a node -e one-liner or a script), Claude Code asks you first.
  This keeps secret values out of the conversation; it cannot stop a program from reading the file itself.

The reviewer's check runs only after you have accepted Claude Code's "trust this folder" prompt here in an
interactive session; until then it is skipped, also in `claude -p` runs.
To turn hooks off just for you, add "disableAllHooks": true to .claude/settings.local.json; this turns off
every hook, including the .env check (the .env read block stays).
Commit .claude/agents, .claude/skills, .claude/hooks/harness-kit, .claude/settings.json and
.claude/harness-kit/*.json so teammates can use /feature without harness-kit (the record includes your
original request text). If /feature does not show up, run /reload-skills.
```

## Facts to draw on

### Project protection: scope and limits

- **What it blocks** (layer 1, `permissions.deny` in `.claude/settings.json`): Claude's Read, Edit and Write tools on `.env`, `.env.*` and `.envrc` in every folder, file search on a best-effort basis, and simple Bash reads such as `cat .env`. This takes effect immediately, with or without folder trust. `.env.example` stays readable.
- **What it asks about** (layer 2, the `env-guard` hook): a Bash command that mentions a secret env file and is not already blocked by layer 1, for example a `node -e` one-liner or a script. Claude Code asks the user before running it, including in bypass mode. Simple commands such as `cat .env` never reach this question: the layer 1 deny rules refuse them first.
- **What it cannot block**: a program or script that opens the file itself. If Claude runs an app that loads `.env` (for example with dotenv) or a script that reads the file inside, the file is read. That is normal app behavior and not a target: the goal is to keep secret values out of the conversation with Claude.
- **Stronger, optional layer 3**: Claude Code's sandbox can block file reads for every command it runs (the `sandbox.filesystem.denyRead` setting; see https://code.claude.com/docs/en/sandboxing). It changes how all commands run and is not available on native Windows, so harness-kit does not turn it on. Mention it as an option; do not configure it.

### When hooks run

The two kinds of hooks behave differently. Do not merge them into one rule.

- **Hooks in agent files (`output-check`)**: they run only after the user has accepted Claude Code's folder-trust dialog for this project in an interactive session. Until then they are skipped silently, so the check seems to do nothing. This also applies to `claude -p` and Agent SDK runs: they show no dialog, so agent-file hooks run there only if the folder was already trusted interactively (measured: a `-p` run in an untrusted folder skipped them). If the user never accepted the dialog, they should start Claude Code interactively in this folder once and accept it.
- **Hooks in `.claude/settings.json` (`env-guard`)**: Claude Code's documentation says non-interactive runs (`claude -p`, the Agent SDK) run project hooks without a trust dialog, so `env-guard` is active in those runs too. Point this out if the user runs Claude Code from scripts or CI.
- The `.env` deny rules work regardless of trust.
- `env-guard` needs Node.js on the machine that runs it. Without Node, the hook reports an error but does not block work, and the deny rules still apply.

### Turning hooks off

- **All hooks**: add `"disableAllHooks": true` to `.claude/settings.local.json` (personal, not committed) to turn them off only for yourself; in the committed `.claude/settings.json` it turns them off for everyone who uses the project. Either way it turns off every hook, including the `env-guard` protection hook and any other hooks the user has. The `.env` deny rules keep working.
- **One `output-check`**: delete the `hooks:` block from that agent's file, `.claude/agents/<name>-<id>.md`.
- **`env-guard`**: delete its entry under `hooks` → `PreToolUse` in `.claude/settings.json` first; then the file `.claude/hooks/harness-kit/env-guard.mjs` can be deleted too. Never delete only the file: the remaining entry would show an error on every Bash command.
- **All of the protection**: also delete the `Read(...)` rules for `.env` files from `permissions.deny` (three, plus one exception rule per exception, four by default).
- Hand-edited files are fine. harness-kit notes that they were changed by the user (`validate` shows a `FILE_MODIFIED` warning) and will not overwrite them. A deleted file that harness-kit installed shows up in `validate` as `FILE_MISSING`; that is expected after turning something off (`validate` then reports an error and exits 1; this is harmless).

### Playbooks are meant for their agent

The `<name>-<id>-playbook` skills are hidden from the `/` menu and are loaded into their agents automatically. Claude in the main conversation can technically still call them; that cannot be fully blocked. The user should start work with `/<name>`.

### What to commit

harness-kit never commits and never changes the project's `.gitignore`. Recommend:

| Path | Commit? | Why |
|---|---|---|
| `.claude/agents/`, `.claude/skills/`, `.claude/hooks/harness-kit/`, `.claude/settings.json` | Yes | Teammates can use the harness without installing harness-kit |
| `.claude/harness-kit/<name>.json`, `.claude/harness-kit/_project.json` | Yes | Records which files belong to which harness, so later versions of harness-kit can update them safely. **The record contains the user's original request text verbatim**: tell the user so they can check they are comfortable sharing it |
| `.claude/harness-kit/drafts/` | No | Temporary blueprint drafts; empty after a successful install |
| `work/<name>/` | The user's call | It is the user's own content produced by the harness |

### Changing the harness later

This version installs new harnesses only. To change an installed one, the user can edit its files directly; a guided edit command is planned. Running `/harness-kit:new` again with the same name stops with a conflict, so a new harness needs a new name.

### If the entry command does not appear

Claude Code normally picks up new skills during the session. If `/<name>` is not in the `/` menu, run `/reload-skills`, or restart Claude Code.
