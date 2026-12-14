# Hook selection

Hooks are automatic rules that Claude Code runs at fixed moments, such as before a Bash command, right after a file is written, or when an agent finishes. Users of harness-kit do not need to know how hooks work: you pick recipes, the script builds the exact hook configuration from vetted templates, and the preview shows it before anything is installed. Read this in Step 4 of `/harness-kit:new`. The project facts you need are in `signals` of the `status` output (Step 1), especially `signals.tooling`.

## Recipes in this version

These are the only recipes that exist in this version.

| Recipe | Plain description | When it runs | Type | Where it goes | Parameters |
|---|---|---|---|---|---|
| `env-guard` | Asks before running a Bash command that mentions a secret env file (`.env`, `.env.*`, `.envrc`) and is not already blocked by the deny rules (simple reads such as `cat .env` are blocked outright) | Before every Bash command (`PreToolUse`, matcher `Bash`) | command: a Node script copied to `.claude/hooks/harness-kit/env-guard.mjs` | Project-wide, through `projectBaseline` only. Never in `hooks[]` | `allow`: filled by the script from `projectBaseline.envExceptions` |
| `output-check` | When a role finishes, checks that every checklist item is done and sends it back to work if not | When the agent is about to finish (`Stop`; Claude Code runs it as `SubagentStop` inside an agent) | prompt: no script; a model judges the agent's final message | `hooks[]`, scope `role:<id>` (`entry` is possible but avoid it, see below) | `checklist`: 1-10 short strings |
| `bash-confirm` | Asks before a Bash command that deletes files recursively or by force, discards or rewrites git history, pushes to a remote, publishes a package, deploys, or drops data, and before the project commands listed in `extra` | Before every Bash command of the role (`PreToolUse`, matcher `Bash`) | command: `.claude/hooks/harness-kit/bash-confirm.mjs` | `hooks[]`, scope `role:<id>` | `extra` (optional): up to 20 command prefixes, such as `npm run deploy` |
| `auto-format` | Right after a file is written or edited, formats it with the project's own formatter | After every Write or Edit of the role (`PostToolUse`, matcher `Write\|Edit\|MultiEdit`) | command: `.claude/hooks/harness-kit/auto-format.mjs` | `hooks[]`, scope `role:<id>` | `formatter` (required): exactly one of `signals.tooling.formatters` (`prettier`, `biome`, `black`, `ruff`, `gofmt`, `rustfmt`) |
| `lint-feedback` | Right after a file is written or edited, runs the project's linter on it and tells the role about any problems so it fixes them | After every Write or Edit of the role (`PostToolUse`, matcher `Write\|Edit\|MultiEdit`) | command: `.claude/hooks/harness-kit/lint-feedback.mjs` | `hooks[]`, scope `role:<id>` | `linter` (required): exactly one of `signals.tooling.linters` (`eslint`, `biome`, `ruff`) |
| `protect-paths` | Asks before the role writes or edits a protected path, such as a lockfile or a migration | Before every Write or Edit of the role (`PreToolUse`, matcher `Write\|Edit\|MultiEdit\|NotebookEdit`) | command: `.claude/hooks/harness-kit/protect-paths.mjs` | `hooks[]`, scope `role:<id>` | `paths` (required): up to 30 file names, folders or patterns |

Each command recipe's script is copied once into `.claude/hooks/harness-kit/` and shared by every harness and role that uses it; what differs per hook travels as arguments, which the preview shows. The scripts use Node.js built-in modules only.

## Project protection (`env-guard`) is always included

- Put `"projectBaseline": { "envProtection": true, "envExceptions": [".env.example"] }` in every blueprint.
- It installs once per project and is shared by every harness. It is kept when a harness is removed:
  - layer 1: three `permissions.deny` rules plus one exception rule per `envExceptions` entry (four by default) in `.claude/settings.json` that stop Claude from reading `.env`, `.env.*` and `.envrc` anywhere in the project, with `.env.example` as the exception;
  - layer 2: the `env-guard` hook, which asks before other Bash commands that mention one of those files (for example a `node -e` one-liner or a script).
- It never goes in `hooks[]` (that gives `BP_HOOK_SCOPE_INVALID`).
- If `status` shows `protection.installed: true`, keep `envProtection: true`; the preview shows it as `installed`.
- `envExceptions`: keep `.env.example`. Add another name only when the user says that file is a template with no real values (for example `.env.sample` or `.env.template`). The script accepts only names that end with `.example`, `.sample`, `.template` or `.dist`; anything else, such as `.env`, `.envrc` or `.env.local`, is rejected (`BP_ENV_EXCEPTION_INVALID`), because an exception switches the protection off for that file. `[]` (no exceptions) is allowed; at most 10 names.
- Set `envProtection: false` only when the user explicitly asks to turn protection off after you have explained what it protects.
- A blueprint never removes protection that is already installed, and once the user set a protection level with `/harness-kit:edit`, installs and edits keep that level whatever `projectBaseline` says. Turning a layer off, or on again, is done with `/harness-kit:edit` (`editing.md`, "Changing the protection"). In an edit draft, keep `projectBaseline` as recorded.

## `output-check` goes on roles that produce file outputs

- Candidates are the roles that write an output file in `flow`, which in practice is every role.
- Put an `output-check` on the spec role (a spec handed to the user without failure branches or open questions costs a round with the user), on the tests and verify role, on the build roles, and on every other role where a missing checklist item would break the next step. One `output-check` per role is enough: a second one on the same role repeats the same check.
- **A role with two steps** labels its checklist items by step (`Spec: ...`, `Contract: ...`; `Tests: ...`, `Verify: ...`; `Options: ...`, `Record: ...`), and its completion report says which step it did. In an execution harness the spec role always has one more step, the docs, labelled `Docs: ...` (for example `Docs: every doc the spec names is current, nothing about the process`); a spec role with one flow step labels its own items too (`Review: ...`). Without a `Docs:` item, `plan` warns `BP_DOCS_UNCHECKED`. The hook judges only the items of the step the agent reports, so the first step is not sent back for the second step's items (`writing-skills.md`).
- **The checklist comes from that role's playbook.** Copy the items of the playbook's `## Checklist` section into `params.checklist` verbatim: the same wording, the same order, at most 10 items.
- Why verbatim: the hook does not open any files. It reads only the agent's final message (`last_assistant_message`) and checks it against the checklist. The playbook's completion report repeats every checklist item with done or not done, so the hook can judge it. If the wording differs, the hook may send the agent back for work it already did.
- Good items are short phrases that the agent can report as done or not done: `Changed files listed`, `Tests pass`, `Acceptance criteria checked`. Do not use file paths, commands or multi-line text.
- **In a planning harness, put an `output-check` on every role.** Each document feeds the later documents and the handoff, so a gap is cheapest to catch where it is written. The checklist of each role that writes a document other than `handoff.md` includes `Decision rationale section filled in` and `Open items section filled in`. The checklist of the role that writes `handoff.md` covers its four sections (`Confirmed decisions section filled in`, `Tasks section filled in`, `Open items section filled in`, `References section filled in`), each with the `Record: ` label when the role also writes the options. Without an `output-check` on that role, `plan` warns `BP_HANDOFF_UNCHECKED` (`planning-harness.md`, "Hooks").
- Avoid scope `entry`. It judges the main conversation's final message, and it can fire whenever the main conversation stops while `/<name>` is active, including at user checkpoints, which pushes Claude to continue instead of waiting for the user. Use role scope.

Example (`hooks[]` entry for the feature reviewer):

```text
{ "recipe": "output-check", "scope": "role:implementer",
  "params": { "checklist": ["Acceptance tests pass", "Unit tests added first", "No acceptance test changed", "Notes written"] } }
```

Planning roles have no `Bash` and change no code, so the recipes below do not apply to them. The execution harness of a linked pair gets its hooks by the same rules as any execution harness.

## `bash-confirm` goes on every role that can run commands

- Put one `bash-confirm` on every role whose `tools` include `Bash`. `Bash` lets a role run any command with the user's permissions; this hook makes Claude Code ask the user before the dangerous ones.
- Its built-in checks need no parameters: recursive or forced `rm`; any `git push`; `git reset --hard`, `git clean -f`, `git branch -D`, `git checkout -- .`, `git restore .`, `git stash drop` or `clear`, and history rewrites; publishing a package (`npm publish`, `cargo publish`, `twine upload`, `gem push` and the like); deploy and infrastructure commands (`docker push`, `kubectl apply`, `helm install`, `terraform apply`, `vercel --prod`, `firebase deploy` and the like); `DROP TABLE`, `DROP DATABASE`, `TRUNCATE`; `dd of=`, `mkfs`, `chmod -R 777`; and piping a download into a shell (`curl ... | sh`).
- `extra`: leave it out unless the project has its own commands that deploy, release or publish. Then add each one as it is typed: for example, when `signals.packageScripts` has a script named `deploy`, `release` or `publish`, add `npm run deploy` (written for the project's package manager, such as `pnpm run deploy` or `yarn deploy`). Also add the commands the user names. Each item is a command prefix: it matches every command that starts with it, so `npm run deploy` also matches `npm run deploy:prod`. An item starts with a letter or digit and uses only letters, digits, spaces and `. _ : / @ + = -`, up to 80 characters; at most 20 items.

Example (`hooks[]` entry for a feature implementer in a project with a `deploy` script):

```text
{ "recipe": "bash-confirm", "scope": "role:implementer", "params": { "extra": ["npm run deploy"] } }
```

Without project commands, use `"params": {}`.

## `auto-format` goes on roles that write code, when the project has a formatter

- Put it on the roles that write or edit source code, usually the implementer and the tester (in a review team, the fixer). Not on roles that only write their own report file.
- `formatter` must be one of `signals.tooling.formatters`; anything else is rejected (`HOOK_PARAM_NOT_DETECTED`, and `HOOK_PARAM_CHOICE` for an unknown name). Add one `auto-format` per detected formatter that handles the files the role changes: a project with `prettier` for its web code and `ruff` for its Python code gets both on its implementer.
- What each one formats: `prettier` JavaScript, TypeScript, JSON, CSS, HTML, Markdown, YAML and similar files; `biome` JavaScript, TypeScript, JSON and CSS; `black` and `ruff` Python; `gofmt` Go; `rustfmt` Rust. The hook skips every other file.
- When two detected formatters handle the same files (`prettier` and `biome`, or `black` and `ruff`), add only one: the one the project's own format command uses (look at the `package.json` scripts or the CI workflow if you need to; never `.env` files). If you still cannot tell, use `prettier` or `black`, and say which one you chose after the preview.
- It prints nothing: the file simply comes out formatted. It also formats the role's own report file when the formatter handles that type (Markdown with `prettier`), which is harmless.

## `lint-feedback` goes on the same roles, when the project has a linter

- Put it on the roles that write or edit source code, like `auto-format`.
- `linter` must be one of `signals.tooling.linters` (same codes as above). Add one per detected linter that checks the files the role changes: `eslint` JavaScript, TypeScript and Vue; `biome` JavaScript, TypeScript, JSON and CSS; `ruff` Python.
- When the linter finds problems in a file the role just wrote, the role is told right away and fixes them before it goes on. When it finds none, nothing is shown.

### Format and lint hooks use the project's own tools

- They run only a tool already installed for the project: JavaScript tools from `node_modules/.bin` (installed with the project's dependencies), Python tools from `.venv/bin`, `venv/bin` or `PATH`, `gofmt` and `rustfmt` from `PATH`. They never download anything.
- Without the tool installed they do nothing, silently. On native Windows (outside WSL) they also do nothing in this version.
- Mention this after the preview when you add them: for example, "they use the Prettier and ESLint installed in node_modules; if the dependencies are not installed, the hooks do nothing."

## `protect-paths` goes on roles that edit project files, when something needs protecting

- Put it on the roles that write or edit project files (the implementer, the tester, the fixer; not roles that only write their report in the work folder) when `signals.tooling.lockfiles` or `signals.tooling.migrationDirs` is not empty, or when the user names paths that must not change.
- `paths`: the lockfile names as listed (`package-lock.json`), each migration folder with a trailing `/` (`migrations/`, `db/migrate/`), and the paths the user names.
- How a path matches:
  - a name without `/` matches that file name in every folder (`package-lock.json`, `*.lock`);
  - a folder with a trailing `/` covers everything below it, and a one-level folder such as `migrations/` matches in every folder;
  - a path with an inner `/` is matched from the project root (`db/migrate/`, `config/schema.rb`);
  - `*` matches within one path segment and `**` across folders (`dist/**`, `src/**/generated/*.ts`);
  - case is ignored.
- Allowed: relative paths only, with no leading `/`, no `..`, no backslash, no spaces; at most 30 items of up to 200 characters.
- It watches Claude's Write and Edit tools only. A command that changes the file, such as `npm install` updating `package-lock.json`, is not covered.

## What "ask" means

- `bash-confirm` and `protect-paths`, like `env-guard`, never block on their own: Claude Code asks the user before the command or edit runs, and the user allows or refuses it.
- The question reaches the user also when a team member runs in the background: Claude Code shows the command with the reason (measured on Claude Code 2.1.340). If the user refuses, the member reports the refused step. In non-interactive `claude -p` runs nobody can answer, so the step is refused and the member reports it. When a step was refused, explain it to the user: which command or file was stopped, and which rule stopped it. If it was intended, the user can run the command or make the edit themselves.

## Hook count

There is no limit on the number of entries in `hooks[]`. Add a hook wherever the rules above call for one. Project protection is separate and never goes in `hooks[]`. Each `output-check` adds a model call when its role finishes; say so in the preview summary when there are several. Format and lint hooks run their tool after every file the role writes, which adds a short wait to each edit.

## Plain-description principle

When you talk about hooks to the user (after the preview, in the usage guidance), say what happens and when, in plain words in the user's language. Do not explain them with event names (`SubagentStop`, `PreToolUse`) or JSON alone.

- Good: "When the reviewer finishes, Claude checks that its report marks every changed file reviewed, the acceptance criteria checked and the findings ranked by severity as done. If something is missing, the reviewer is sent back to finish it."
- Good: "Simple commands that read `.env`, such as `cat .env`, are blocked outright. For other Bash commands that mention it, such as a `node -e` one-liner or a script, Claude Code asks you before running it."
- Good: "Before the implementer or the tester runs a command that deletes files recursively, pushes to git, publishes a package or deploys, Claude Code asks you first."
- Good: "Each time the implementer writes or edits a file, the project's Prettier formats it."
- Good: "Each time the implementer writes or edits a file, the project's ESLint checks it; if it finds problems, the implementer is told and fixes them before going on."
- Good: "Before the implementer changes `package-lock.json` or anything in `migrations/`, Claude Code asks you first."
- The preview itself always shows the exact command and when it runs. Never hide or shorten it.

## Never invent hooks or commands

- Use only recipe ids that exist: `env-guard` (through `projectBaseline`) and `output-check`, `bash-confirm`, `auto-format`, `lint-feedback`, `protect-paths` (in `hooks[]`). Any other id is rejected (`BP_HOOK_RECIPE_UNKNOWN`).
- Use only the parameter values described above. Never add a formatter or linter the project does not have.
- Never write hook entries, hook commands or hook scripts yourself: not in `settings.json`, not in agent or skill frontmatter, not as files under `.claude/hooks/`. The script assembles every hook from its recipe.
- If the user asks for an automatic rule that no recipe covers (run the tests after each change, notify me when a step ends), say harness-kit cannot install that hook. You can offer a playbook step that tells the agent to do it, but say clearly that it is an instruction the agent follows, not an enforced rule.
