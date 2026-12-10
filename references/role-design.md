# Role design

How to turn the user's goal into roles, a workflow (`flow`) and tools. Read this in Step 2 of `/harness-kit:new`. Names are covered in `blueprint-schema.md`; planning harnesses and linked pairs in `planning-harness.md` (section 8).

A role is one specialist on the team. Each role becomes an agent (who it is) plus a playbook skill (how it works). The entry command `/<name>` runs the roles in order and passes files between them.

## 1. Derive roles from the deliverable

Work backwards from what the user wants at the end. Do not start from job titles.

1. **Name the final deliverable** as a file: a review report (`review.md`), a research brief (`brief.md`), a finished report (`report.md`), changed code plus notes (`changes.md`).
2. **Ask what must exist right before it.** A review report needs the code changes and the test report; the changes need a plan. Each intermediate artifact produced by a different kind of work is a handoff file.
3. **One handoff file = one `flow` step = one role.** The role that produces a file owns its quality.
4. **Check the chain.** The first step's input is what the user types after `/<name>` (`the feature request the user gave`). Every later input is an earlier output.
5. **Check every step against sections 2 and 3.** Split or merge by the kind of work, never to reach a particular number of roles.

Example: "take a feature request through planning, implementation, tests and code review"

| Deliverable chain | Role | Output |
|---|---|---|
| feature request → plan | planner | `plan.md` |
| plan → code changes | implementer | `changes.md` |
| plan and changes → test results | tester | `test-report.md` |
| plan, changes and test results → review | reviewer | `review.md` |

## 2. When to split work into separate roles

Split when at least one of these is true:

- **The deliverables differ.** Two kinds of work produce different files that can be judged separately (a plan and code changes; a findings list and a report).
- **The tool permissions differ.** One part needs a tool the other should not have: research needs `WebSearch`; a code-changing role needs `Edit`; a reviewer should not be able to change the code it reviews. Splitting keeps every agent's tools minimal.
- **Independent review is needed.** The output must be checked by someone who did not produce it: fact checking, code review, compliance checks. A producer reviewing its own work misses its own mistakes.

## 3. When to merge roles

Merge two candidate roles when any of these is true:

- One would only pass the other's output along with little change (a "formatter" after an "implementer").
- They have the same tools and the same input and always run back to back with no review between them. Make one role with a longer playbook procedure.
- The split is by topic or by section rather than by kind of work ("intro writer" and "body writer" are one writer).
- A role only coordinates, approves or "manages" (see section 5).
- A role's output is a short list that the next role could produce as its own first step.

## 4. Role count

There is no fixed number of roles. The count follows from sections 1-3: a small task may need one role, a large project many.

Every role must appear in `flow`; a role outside the flow is never called.

## 5. No manager role

Never create a "manager", "orchestrator", "coordinator" or "lead" agent. The entry skill `/<name>` is the coordinator:

- It runs in the main conversation, delegates each step to its agent with the Agent tool, and passes file paths from step to step.
- Subagents cannot start other subagents, so a manager agent could not delegate anyway.
- Subagents cannot talk to the user. User checkpoints ("approve the plan before implementation") only work in the main conversation, so they belong in the entry body.
- An extra coordinating hop costs tokens and hides progress from the user, who can otherwise step in between steps.

## 6. Minimum tools by role type

Give each role only what its work needs. The preview shows every role's tools, and the user approves them.

| Role type | Minimum tools | Add only when |
|---|---|---|
| Planning from project files | `Read`, `Grep`, `Glob`, `Write` | `WebSearch` or `WebFetch` when the plan needs outside information |
| Research on the web | `Read`, `Write`, `WebSearch` | `WebFetch` to read whole pages |
| Writing (creates a new file) | `Read`, `Write` | `WebSearch` when the role must look things up |
| Editing / review | `Read`, `Write` | `Edit` to correct an existing file in place; `WebSearch` to check facts; `Glob`, `Grep` to review code |
| Code modification | `Read`, `Edit`, `Write`, `Glob`, `Grep` | `Bash` only when the role must run tests or builds |

Rules:
- `Write` creates a file; `Edit` changes part of an existing file. A role whose output is a new file needs `Write`.
- `Bash` lets an agent run any shell command with the user's permissions. harness-kit adds a `bash-confirm` hook to every role that has it, which asks the user before dangerous commands such as deleting files recursively, pushing or deploying (`hook-selection.md`); every other command runs without asking, apart from the project-wide `.env` check (`env-guard`). Give it only to a role that must run tests, builds or read-only commands such as `git diff`, and point it out to the user after the preview (the validator also warns about it).
- Do not give `Agent` (agents do not delegate) or tools "just in case".
- Do not set a model. Agents inherit the main conversation's model, so the user controls cost and quality in one place.

## 7. Code projects

When the codebase analysis (`codebase-analysis.md`) shows separate stacks with different conventions, for example a frontend and a backend, consider whether implementation or review should be split by stack (a frontend reviewer and a backend reviewer), because one role that checks two sets of rules misses more. Either way, link the conventions to every role that reads or changes code (`conventions.roles`). Every linked role gets all sections, so when roles are split by stack, name the folders or packages each one works on in its body.

## 8. Planning harnesses

A planning harness (`kind: "planning"`) is designed with the same sections 1-6, with these differences. Read `planning-harness.md` for the details.

- The final deliverable is always `handoff.md`, written by the last step. Work backwards from it: the role candidates are the domain analyst (`domain.md`), the planner (`spec.md`), the designer (`design.md`, code projects only), the plan writer (`plan.md`) and the plan reviewer (`handoff.md`). Choose the ones the request needs.
- Every role writes one document and gets the planning tools of section 6 (`Read`, `Grep`, `Glob`, `Write`); no role changes code.
- The user is interviewed by the entry skill before step 1, because the agents cannot ask the user. Those questions go in the blueprint's `interview`, not in a role.
- In a linked pair, the execution harness is designed as usual; it receives the handoff as an extra input.
