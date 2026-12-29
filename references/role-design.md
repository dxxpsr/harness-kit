# Role design

How to turn the user's goal into roles, a workflow (`flow`) with stages, tools and models. Read this in Step 2 of `/harness-kit:new`. Names are covered in `blueprint-schema.md`; planning harnesses and linked pairs in `planning-harness.md` (section 9).

A role is one specialist on the team. Each role becomes an agent (who it is) plus a playbook skill (how it works). The entry skill `/<name>` is the orchestrator: the main conversation runs it as the leader, delegates each step to its agent, and keeps the user in the loop.

## 1. The shape every execution harness has

Every execution harness works spec-first, and every harness that changes code also works test-first. The stages (`flow[].stage`) are fixed, in this order:

| Stage | What the step does | Who does it |
|---|---|---|
| `research` (optional, any number) | Gathers what the spec needs first (the changes under review, existing material). One-shot agents, one per angle | A researcher or analyst |
| `spec` (exactly one) | Writes the spec with numbered acceptance criteria. The user approves it before anything is built | The role that understands the goal best (spec writer, reviewer, planner, research lead) |
| `contract` (optional) | Fixes what the parts share (the domain's terms, entities, rules that must always hold and states; functions, endpoints, data) so the tests and the build use the same names | Usually the spec role again |
| `tests` (exactly one with `tdd`) | Writes one acceptance test per automatic criterion and sees it fail for the right reason | A QA role |
| `build` (one or more) | Does the work: code and unit tests test-first, or the text, or the report | Implementers, writers, editors |
| `verify` (exactly one, last) | Checks every criterion; failures go back to the build in fix rounds | A role that did not build: the QA role, or the spec role |

Between the steps the script adds the leader's gates: the task check, the user's approval of the spec, the freezes, the fix rounds, the report and the lessons (`blueprint-schema.md`, "The lessons step"). You design the roles and their steps; you never write the gates.

- **The docs step** (every execution harness): after a verification without failures, the script adds a docs step for the role of the `spec` step, which brings the project docs the spec names up to date (the README, `docs/`, API references) and, with `docsDir`, writes the feature's result doc (`blueprint-schema.md`, "The docs step"). It is not a flow step, but the role does it: say so in its body (responsibility, output) and its playbook (naming the docs in the spec's `Docs` line, a `### Docs` procedure, `Docs:` checklist items), as every execution template does. Never add a role for it: the spec role already holds the spec, the contract's domain and the list, and a new role would read everything again.

- **SDD in every execution harness**: a `spec` step and a `verify` step, always.
- **TDD in a harness that changes code**: when a build role changes code and the project has tests to run, add `tdd` with the project's test command and a `tests` step before the build (`blueprint-schema.md`, `tdd`). Without tests to run (no test command, a project without code), leave `tdd` out and verify by review.
- **Independent verification**: the verify role is never a build role. The spec role verifying against its own criteria is fine; so is a QA role that wrote the tests.

## 2. Derive roles from the deliverable

Work backwards from what the user wants at the end. Do not start from job titles.

1. **Name the final result**: changed code and its tests, a published text, a report, fixed findings. Results are project files; the steps' files in the task folder are notes.
2. **Ask what must exist right before it**: the build needs an approved spec (and failing tests); the review needs the changes mapped.
3. **One kind of work = one role**, placed at its stage. A role may do two steps of the same kind of thinking (the spec and the contract; the tests and the verification), and the spec role also the docs: the leader continues it with SendMessage, so it keeps its context.
4. **Check every role against sections 3 and 4.** Split or merge by the kind of work, never to reach a particular number of roles.

Example: "build features spec-first and test-first" (the `feature-development` template)

| Step | Stage | Role | Note in the task folder |
|---|---|---|---|
| 1 | spec | spec writer | `01_spec-writer_spec.md` |
| 2 | contract | spec writer | `02_spec-writer_contract.md` |
| 3 | tests | QA engineer | `03_qa_tests.md` (and the acceptance test files) |
| 4 | build | implementer | `04_implementer_notes.md` (and the code) |
| 5 | verify | QA engineer | `05_qa_report.md` |

## 3. When to split work into separate roles

Split when at least one of these is true:

- **The kind of work differs.** Deciding what must be true (spec), proving it (tests, verification) and making it true (build) are different work, judged separately.
- **The tool permissions differ.** Research needs `WebSearch`; a code-changing role needs `Edit`; a reviewer should not be able to change what it reviews. Splitting keeps every agent's tools minimal.
- **Independent review is needed.** A producer checking its own work misses its own mistakes: the verify role is never a build role.
- **Parts of the project with their own conventions** (section 8): a backend and a web implementer, each with its `area`, build in parallel.

## 4. When to merge roles

Merge two candidate roles when any of these is true:

- One would only pass the other's output along with little change (a "formatter" after an "implementer").
- They have the same tools and the same input and always run back to back with no check between them.
- The split is by topic or by section rather than by kind of work ("intro writer" and "body writer" are one writer).
- A role only coordinates, approves or "manages" (section 6).
- Two steps need the same context (the spec and its contract): give both to one role.

## 5. Role count

There is no fixed number of roles. The count follows from sections 1-4. An execution harness has at least two roles, because the verification is done by a role that did not build.

Every role must appear in `flow`; a role outside the flow is never called.

## 6. No manager agent: the orchestrator is the entry skill

Never create a "manager", "orchestrator", "coordinator" or "lead" agent that delegates. The entry skill `/<name>` is the orchestrator, run by the main conversation as the leader:

- Subagents cannot start other subagents, so a manager agent could not delegate anyway.
- Subagents cannot talk to the user. The spec approval and the planning decision only work in the main conversation.
- The script generates the orchestrator's sections from the blueprint (`writing-skills.md`, "Sections the script generates"): who works (Team), where results go (Task folder), when and in which order (Procedure) and what happens on failure. You write only the domain parts of the entry body.

A role named "lead" that writes the research brief and checks the report (the `research` template) is not a manager: it does steps of its own.

## 7. Minimum tools by role type

Give each role only what its work needs. The preview shows every role's tools, and the user approves them.

| Role type | Minimum tools | Add only when |
|---|---|---|
| Spec, contract, review, check (reads and writes documents) | `Read`, `Grep`, `Glob`, `Write` | `WebSearch` or `WebFetch` when it needs outside information |
| Research on the web | `Read`, `Write`, `WebSearch` | `WebFetch` to read whole pages |
| Writing a text into a result file | `Read`, `Write` | `Edit` to revise the file in place |
| Tests and verification in a test-first harness | `Read`, `Grep`, `Glob`, `Edit`, `Write`, `Bash` | |
| Code changes in a test-first harness | `Read`, `Grep`, `Glob`, `Edit`, `Write`, `Bash` | |
| Read-only commands such as `git diff` | `Read`, `Grep`, `Glob`, `Write`, `Bash` | |

Rules:
- `Write` creates a file; `Edit` changes part of an existing file. Every role writes its note in the task folder, so every role needs `Write`.
- `Bash` lets an agent run any shell command with the user's permissions. harness-kit adds a `bash-confirm` hook to every role that has it (`hook-selection.md`). In a test-first harness the roles of the tests, build and verify steps need it to run the tests (`BP_TDD_ROLE_NO_BASH` otherwise). Point it out to the user after the preview.
- Do not give `Agent` (agents do not delegate) or tools "just in case".

## 8. Models

Propose a model for every role (`roles[].model`); the preview shows it and the user can change it.

| Work | Model |
|---|---|
| Judgment: specs and criteria, acceptance tests and verification, reviews, options and decisions, research synthesis, complex or risky implementation | `opus` |
| Formulaic or high-volume work: implementation that follows a frozen spec, contract and failing tests in a well-known stack, collecting sources, mapping changes, editing for clarity | `sonnet` |

Use `haiku` only for very simple, mechanical roles. When the user asks to keep everything on one model, leave `model` out: the agents then use the main conversation's model.

## 9. Code projects

When the codebase analysis (`codebase-analysis.md`) shows separate stacks with different conventions, for example a frontend and a backend, consider splitting the build by stack: a `backend` and a `web` implementer, each with its `area`. Consecutive build steps whose roles all have an area run in parallel, and the leader starts only those whose area has criteria. Name the folders each one owns in its body, so parallel roles never change the same file. Link the conventions to every role that reads or changes code (`conventions.roles`).

## 10. Planning harnesses

A planning harness (`kind: "planning"`) helps the user decide, one topic at a time. Its stages are `research` (one-shot, per angle) → `options` → `review` → `record`, with the user's decision between the review and the record. Read `planning-harness.md` for the details.

- Every role writes documents and gets the planning tools of section 7 (`Read`, `Grep`, `Glob`, `Write`, plus `WebSearch`/`WebFetch` for research that needs the web); no role changes code.
- The record step writes `handoff.md` from the user's decision only.
- The leader frames the question with the user before the research, because the agents cannot ask the user. Those questions go in the blueprint's `interview`, not in a role.
- In a linked pair, the execution harness is designed as usual; its spec builds on the handoff.
