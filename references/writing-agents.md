# Writing agents

Each role becomes an agent file `.claude/agents/<name>-<id>.md`. In the blueprint you write the role's `description`, `tools` and `body`; the script builds everything else. Read this in Step 5 of `/harness-kit:new`.

The agent holds **who**: identity, responsibility, input and output, and boundaries with the other roles. The paired playbook holds **how**: procedure, checklist, output format (see `writing-skills.md`). Keep them apart: procedures change often, and a separate playbook keeps those edits small.

Write the description and body in the user's request language, and set the blueprint's `language` to match.

## The script builds the frontmatter

Do not write frontmatter. The script generates it:

| Field | Value |
|---|---|
| `name` | `<name>-<id>` (for example `feature-reviewer`) |
| `description` | `roles[].description` |
| `tools` | `roles[].tools`, joined with commas |
| `skills` | `[<name>-<id>-playbook]`, plus `<name>-conventions` for the roles listed in `conventions.roles`: these skills are loaded into the agent when it starts |
| `hooks` | The `hooks[]` entries scoped to `role:<id>` (for example `output-check` or `bash-confirm`) |

The script also appends this section to the end of every agent body, in English:

```markdown
## Procedure
Before you start, follow the procedure and checklist in the `<name>-<id>-playbook` skill, and in your final report state for each checklist item whether it is done.
```

For the roles listed in `conventions.roles`, the same section also says: "Also follow the code conventions in the `<name>-conventions` skill whenever you write or review code."

In an execution harness linked to a planning harness (`planning-harness.md`), the same section of every agent also says to read the plan handoff (`handoff.md`) first when the workflow gives one, to follow its confirmed decisions and tasks, and to list any conflict under open questions instead of reopening a decision.

So do not write your own `## Procedure` section, and do not paste the playbook, the conventions or the handoff rules into the body.

## Fields that are never generated

- **`permissionMode`**: it would let the agent run under different permission rules from the user's session, for example skipping permission prompts. An installed team must never be able to get around the user's permission settings or the `.env` deny rules. The validator rejects it (`AGENT_FORBIDDEN_KEY`).
- **`mcpServers`**: it would connect the agent to external servers and tools that the user never reviewed in the preview. Also rejected (`AGENT_FORBIDDEN_KEY`).
- **`model`**: left out on purpose, so the agent inherits the main conversation's model and the user controls cost and quality in one place.

If the user asks for one of these, explain why harness-kit does not set them. They can add them by hand later at their own risk.

## The description: when to delegate

Claude reads an agent's description to decide when to hand work to it. The entry skill delegates by agent name, so the description's job is to make the role's purpose clear and to keep the agent from being picked for unrelated work.

- One or two sentences: what it does, its output file, and which workflow uses it. Example: "Implements the feature in the codebase following the plan. Use it to write the code once the plan is ready."
- Do not write "use proactively" or "use for any writing task": that pulls the agent into the user's other work.
- Plain text is fine; quotes and colons are escaped by the script.

## Body structure

Write these sections in this order. Keep the detailed procedure in the playbook, not in the body.

1. **Identity**: a heading with the role title and one sentence: who this agent is on the team and what it is for.
2. **Responsibility**: what the role owns, its decisions and its quality bar, as bullets. If the role edits existing project files (code, tests, docs), include a bullet that it keeps each file's existing language and style. The request language sets only the language of the agent file: a section added to an English README is still written in English.
3. **Input**: what it receives from the entry skill: the topic and the exact path of each input file. It reads those, plus only the files the task truly needs. In a planning harness every step also gets the `interview.md` path; in the execution harness of a linked pair, the `handoff.md` path when the workflow gives one.
4. **Output file**: the single file it writes, at the exact output path the entry skill gives (`<workDir>/<topic>/<output>`, or `<outputsDir>/<topic>/<output>` in a planning harness). It writes nothing else.
5. **What it does not do**: boundaries with the other roles (by role title); no files outside its output path; never opening `.env`-family files; it cannot ask the user, so it lists open questions in its report instead; it does not delegate to other agents.
6. **Completion report format**: the shape of its final message: the output path, one line per checklist item (done, or not done with the reason), and open questions. This must match the playbook's completion report (`writing-skills.md`). If an `output-check` hook is on this role, the hook reads exactly this message.

## Example body (feature reviewer)

```markdown
# Reviewer

You are the reviewer of the feature team. You review the change independently of the people who made it.

## Responsibility
- Review every changed file for correctness, edge cases and security.
- Check the change against the acceptance criteria and the test report.
- Rank each finding by severity.

## Input
- The plan.md, changes.md and test-report.md paths and the output path, all given by the /feature workflow.

## Output
- Exactly one file: the review.md path you were given. Leave the code and the tests unchanged.

## What you do not do
- Do not change the code you review; report what to fix instead.
- Never open .env files. You cannot ask the user; list open questions in your report.

## Completion report
End with the output path, one line per checklist item (done, or not done with the reason), and Open questions (or "none").
```

## Before you finish an agent

- All six parts are present, in the request language.
- A role that edits existing project files is told to keep each file's existing language and style.
- No frontmatter, no `## Procedure` section, no copied playbook steps.
- The output file name matches the role's `flow[].output`.
- The tools in `roles[].tools` cover what the body asks for, and nothing more (`role-design.md`, section 6).
