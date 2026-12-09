# Hook selection

Hooks are automatic rules that Claude Code runs at fixed moments, such as before a Bash command or when an agent finishes. Users of harness-kit do not need to know how hooks work: you pick recipes, the script builds the exact hook configuration from vetted templates, and the preview shows it before anything is installed. Read this in Step 4 of `/harness-kit:new`.

## Recipes in this version

These are the only recipes that exist in this version.

| Recipe | Plain description | When it runs | Type | Where it goes | Parameters |
|---|---|---|---|---|---|
| `env-guard` | Asks before running a Bash command that mentions a secret env file (`.env`, `.env.*`, `.envrc`) and is not already blocked by the deny rules (simple reads such as `cat .env` are blocked outright) | Before every Bash command (`PreToolUse`, matcher `Bash`) | command: a Node script copied to `.claude/hooks/harness-kit/env-guard.mjs` | Project-wide, through `projectBaseline` only. Never in `hooks[]` | `allow`: filled by the script from `projectBaseline.envExceptions` |
| `output-check` | When a role finishes, checks that every checklist item is done and sends it back to work if not | When the agent is about to finish (`Stop`; Claude Code runs it as `SubagentStop` inside an agent) | prompt: no script; a model judges the agent's final message | `hooks[]`, scope `role:<id>` (`entry` is possible but avoid it, see below) | `checklist`: 1-10 short strings |

Recipes for confirming dangerous commands, auto-formatting, lint feedback and protecting paths are planned for later versions. They do not exist yet.

## Project protection (`env-guard`) is always included

- Put `"projectBaseline": { "envProtection": true, "envExceptions": [".env.example"] }` in every blueprint.
- It installs once per project and is shared by every harness. It is kept when a harness is removed:
  - layer 1: three `permissions.deny` rules plus one exception rule per `envExceptions` entry (four by default) in `.claude/settings.json` that stop Claude from reading `.env`, `.env.*` and `.envrc` anywhere in the project, with `.env.example` as the exception;
  - layer 2: the `env-guard` hook, which asks before other Bash commands that mention one of those files (for example a `node -e` one-liner or a script).
- It never goes in `hooks[]` (that gives `BP_HOOK_SCOPE_INVALID`).
- If `status` shows `protection.installed: true`, keep `envProtection: true`; the preview shows it as `installed`.
- `envExceptions`: keep `.env.example`. Add another name only when the user says that file is a template with no real values (for example `.env.sample` or `.env.template`). The script accepts only names that end with `.example`, `.sample`, `.template` or `.dist`; anything else, such as `.env`, `.envrc` or `.env.local`, is rejected (`BP_ENV_EXCEPTION_INVALID`), because an exception switches the protection off for that file. `[]` (no exceptions) is allowed; at most 10 names.
- Set `envProtection: false` only when the user explicitly asks to turn protection off after you have explained what it protects.

## `output-check` goes on roles that produce file outputs

- Candidates are the roles that write an output file in `flow`, which in practice is every role.
- Put an `output-check` on the role that produces the final deliverable (usually the last step, such as the reviewer), and on every other role where a missing checklist item would break the next step (for example a plan handed over without acceptance criteria). One `output-check` per role is enough: a second one on the same role repeats the same check. In the feature example only the reviewer has one: the reviewer reads the plan, the changes and the test report itself, so a gap in an earlier file surfaces in the review.
- **The checklist comes from that role's playbook.** Copy the items of the playbook's `## Checklist` section into `params.checklist` verbatim: the same wording, the same order, at most 10 items.
- Why verbatim: the hook does not open any files. It reads only the agent's final message (`last_assistant_message`) and checks it against the checklist. The playbook's completion report repeats every checklist item with done or not done, so the hook can judge it. If the wording differs, the hook may send the agent back for work it already did.
- Good items are short phrases that the agent can report as done or not done: `Changed files listed`, `Tests pass`, `Acceptance criteria checked`. Do not use file paths, commands or multi-line text.
- Avoid scope `entry`. It judges the main conversation's final message, and it can fire whenever the main conversation stops while `/<name>` is active, including at user checkpoints, which pushes Claude to continue instead of waiting for the user. Use role scope.

Example (`hooks[]` entry for the feature reviewer):

```text
{ "recipe": "output-check", "scope": "role:reviewer",
  "params": { "checklist": ["Every changed file reviewed", "Acceptance criteria checked", "Findings ranked by severity"] } }
```

## Hook count

There is no limit on the number of entries in `hooks[]`. Add a hook wherever the rules above call for one. Project protection is separate and never goes in `hooks[]`. Each `output-check` adds a model call when its role finishes; say so in the preview summary when there are several.

## Plain-description principle

When you talk about hooks to the user (after the preview, in the usage guidance), say what happens and when, in plain words in the user's language. Do not explain them with event names (`SubagentStop`, `PreToolUse`) or JSON alone.

- Good: "When the reviewer finishes, Claude checks that its report marks every changed file reviewed, the acceptance criteria checked and the findings ranked by severity as done. If something is missing, the reviewer is sent back to finish it."
- Good: "Simple commands that read `.env`, such as `cat .env`, are blocked outright. For other Bash commands that mention it, such as a `node -e` one-liner or a script, Claude Code asks you before running it."
- The preview itself always shows the exact command and when it runs. Never hide or shorten it.

## Never invent hooks or commands

- Use only recipe ids that exist: `env-guard` (through `projectBaseline`) and `output-check` (in `hooks[]`). Any other id is rejected (`BP_HOOK_RECIPE_UNKNOWN`).
- Never write hook entries, hook commands or hook scripts yourself: not in `settings.json`, not in agent or skill frontmatter, not as files under `.claude/hooks/`. The script assembles every hook from its recipe.
- If the user asks for an automatic rule that no recipe covers (format files after each edit, block dangerous commands, run tests after each change, notify me), say harness-kit cannot install that hook yet and that it is planned. You can offer a playbook step that tells the agent to do it, but say clearly that it is an instruction the agent follows, not an enforced rule.
