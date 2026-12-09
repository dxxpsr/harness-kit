# Role design

How to turn the user's goal into roles, a workflow (`flow`) and tools. Read this in Step 2 of `/harness-kit:new`. Names are covered in `blueprint-schema.md`.

A role is one specialist on the team. Each role becomes an agent (who it is) plus a playbook skill (how it works). The entry command `/<name>` runs the roles in order and passes files between them.

## 1. Derive roles from the deliverable

Work backwards from what the user wants at the end. Do not start from job titles.

1. **Name the final deliverable** as a file: a publish-ready post (`final.md`), a research brief (`brief.md`), a review report (`review.md`), changed code plus notes (`changes.md`).
2. **Ask what must exist right before it.** A proofread post needs a draft; a draft needs an outline. Each intermediate artifact produced by a different kind of work is a handoff file.
3. **One handoff file = one `flow` step = one role.** The role that produces a file owns its quality.
4. **Check the chain.** The first step's input is what the user types after `/<name>` (`the topic the user gave`). Every later input is an earlier output.
5. **Stop at 3-5 steps.** If the chain is longer, apply the merge rules below.

Example: "help me write blog posts from planning to publishing"

| Deliverable chain | Role | Output |
|---|---|---|
| topic → outline | planner | `outline.md` |
| outline → draft | writer | `draft.md` |
| draft → final version with publishing checklist | editor | `final.md` |

## 2. When to split work into separate roles

Split when at least one of these is true:

- **The deliverables differ.** Two kinds of work produce different files that can be judged separately (an outline and a draft; a findings list and a report).
- **The tool permissions differ.** One part needs a tool the other should not have: research needs `WebSearch`; a code-changing role needs `Edit`; a reviewer should not be able to change the code it reviews. Splitting keeps every agent's tools minimal.
- **Independent review is needed.** The output must be checked by someone who did not produce it: editing, fact checking, code review, compliance checks. A producer reviewing its own work misses its own mistakes.

## 3. When to merge roles

Merge two candidate roles when any of these is true:

- One would only pass the other's output along with little change (a "formatter" after a "writer").
- They have the same tools and the same input and always run back to back with no review between them. Make one role with a longer playbook procedure.
- The split is by topic or by section rather than by kind of work ("intro writer" and "body writer" are one writer).
- A role only coordinates, approves or "manages" (see section 5).
- A role's output is a short list that the next role could produce as its own first step.

When in doubt, merge. Every extra role adds a handoff, more tokens and one more thing the user has to understand.

## 4. Count rules

| Roles | Rule |
|---|---|
| 3-5 | The default target |
| 1-2 | Allowed when the work has only one or two distinct kinds of work. Say so to the user: a single agent may be enough |
| 6-8 | `plan` warns (`BP_ROLES_MANY`). Use only with a clear reason for every extra role, explain it to the user, and try merging first |
| 9 or more | Not allowed (`BP_ROLES_TOO_MANY` error). Merge |

Every role must appear in `flow`; a role outside the flow is never called.

## 5. No manager role

Never create a "manager", "orchestrator", "coordinator" or "lead" agent. The entry skill `/<name>` is the coordinator:

- It runs in the main conversation, delegates each step to its agent with the Agent tool, and passes file paths from step to step.
- Subagents cannot start other subagents, so a manager agent could not delegate anyway.
- Subagents cannot talk to the user. User checkpoints ("approve the outline before drafting") only work in the main conversation, so they belong in the entry body.
- An extra coordinating hop costs tokens and hides progress from the user, who can otherwise step in between steps.

## 6. Minimum tools by role type

Give each role only what its work needs. The preview shows every role's tools, and the user approves them.

| Role type | Minimum tools | Add only when |
|---|---|---|
| Planning / research | `Read`, `Write`, `WebSearch` | `WebFetch` to read whole pages; `Glob`, `Grep` to research the project's own files |
| Writing (creates a new file) | `Read`, `Write` | `WebSearch` when the role must look things up |
| Editing / review | `Read`, `Write` | `Edit` to correct an existing file in place; `WebSearch` to check facts; `Glob`, `Grep` to review code |
| Code modification | `Read`, `Edit`, `Write`, `Glob`, `Grep` | `Bash` only when the role must run tests or builds |

Rules:
- `Write` creates a file; `Edit` changes part of an existing file. A role whose output is a new file needs `Write`.
- `Bash` lets an agent run any shell command with the user's permissions, and no harness-kit hook guards it in this version. Give it only to a code role that must run tests or builds, and point it out to the user after the preview (the validator also warns about it).
- Do not give `Agent` (agents do not delegate) or tools "just in case".
- Do not set a model. Agents inherit the main conversation's model, so the user controls cost and quality in one place.
