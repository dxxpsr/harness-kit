# Planning harness

A planning harness (`kind: "planning"`) is a team that writes documents instead of doing the work: the domain analysis, the spec, the design and the work plan for something that is built later. It has the same parts as an execution harness (agents, playbooks, an entry command, hooks), plus an interview before step 1 and a fixed handoff document at the end. It can be installed alone, or together with an execution harness as a linked pair, where the execution team builds from the planning team's handoff. Read this in Step 2 of `/harness-kit:new` when the kind is planning or both, and in Step 4c of `/harness-kit:edit` when a change links or unlinks harnesses. The field rules and error codes are in `blueprint-schema.md`; role design in general is in `role-design.md`.

## When to build one

| Kind | The user wants | Example request |
|---|---|---|
| Execution | The work done: code, a review, a text, a report | "a team that fixes failing tests" |
| Planning | The plan for a later build, as documents | "a team that writes the spec and the design before we build", "start with the domain design of our service" |
| Both (linked pair) | The plan, then the build from it, by two teams | "a blog from planning to publishing, with a separate planning team", "a team from planning to implementation" |

- A planner role inside an execution team (like the feature planner writing `plan.md` in `work/`) serves one run. Choose a planning harness when the plan documents are worth keeping and reviewing on their own, or when several builds will start from them.
- When the request does not make the kind clear, ask it as the first question of Step 3, with the kind closest to the request's wording as the recommended option.

## Roles and documents

Choose the roles the request needs from these candidates. Each role writes one document (`role-design.md`, sections 1-3 still apply):

| Role id | Title | Output | What the document holds |
|---|---|---|---|
| `analyst` | Domain analyst | `domain.md` | Glossary, core concepts and their relationships, business rules with their sources |
| `planner` | Planner | `spec.md` | Purpose, users, requirements, scope and out of scope, success criteria |
| `designer` | Designer (code projects only) | `design.md` | Architecture, data model and interfaces, built around the existing code and its conventions |
| `plan-writer` | Plan writer | `plan.md` | Ordered tasks, each with a completion criterion and the requirements it serves |
| `reviewer` | Plan reviewer | `handoff.md` | Checks the documents against each other; contradictions, omissions and unfounded decisions become open items |

The `domain-planning` template (`templates.md`) has all five, already written and checked.

- **The last step writes `handoff.md`**, exactly that name (`BP_HANDOFF_MISSING` otherwise). Give it to a role that reads every earlier document, such as the reviewer. No other step may write `handoff.md`, and no step may write `interview.md`, which the entry skill writes (`BP_FLOW_OUTPUT_RESERVED`).
- **One document per role.** A role that wrote two different documents would need two checklists, and one `output-check` hook per role can judge only one.
- **Tools**: `Read`, `Grep`, `Glob`, `Write` (the role reads project files and writes a new document). Add `WebSearch` or `WebFetch` only when the documents need outside information. Planning roles write documents, not code: no `Edit`, no `Bash`.
- **The designer is for code projects.** It reads the existing code and designs around it. In a project without code, leave it out.
- **`flow[].input`**: the first step gets the topic the user gave (`"the topic the user gave"`); later steps get earlier documents (`"domain.md and spec.md"`). Do not list `interview.md`: the generated Interview section gives it to every step.
- **`outputsDir`**, not `workDir`: `docs/<name>`. Each run writes its documents to `docs/<name>/<topic>/`. Unlike the run outputs of an execution harness in `work/`, these are documents to keep.

## Decision rationale and open items

Every document except `handoff.md` ends with these two sections:

```markdown
## Decision rationale
- <choice made in this document>: <why: an interview answer, a project file, an earlier document, or "assumption">

## Open items
- <question or assumption to confirm, or none>
```

- Put both in each playbook's output format, and add `Decision rationale section filled in` and `Open items section filled in` to its checklist.
- Why: the reviewer checks every decision for a reason, and the execution team must be able to tell a confirmed decision from an open question.

## The interview

The user holds the domain knowledge, but the agents cannot talk to the user. So the entry skill asks the key questions in the main conversation before step 1, saves the questions and the answers to `<outputsDir>/<topic>/interview.md`, and gives that file to every step. You write the questions in `interview`; the script writes the instructions (see "Sections the script generates").

- Ask what only the user knows and the project files cannot tell: who the result is for, the problem it solves, the constraints, the existing system it must fit, the scope, and how success is measured.
- One question per item, on one line, in the blueprint language. Related parts may share one question ("Who is the post for, and what should a reader be able to do after reading it?").
- There is no fixed number. Ask what the documents need; the entry skill skips a question the topic already answers and asks follow-ups when an answer is unclear.
- Never put the questions in `entry.body`. The preview shows them in an `[Interview · asked by /<name> before step 1]` block, so the user can change them before install.

## The entry body

Write what the generated sections do not cover (`writing-skills.md`, "Entry body structure"):

- the topic folder rule;
- the delegation rules;
- a confirmation point after the spec, before the design and the plan: show the requirements and the scope, and go on only after the user confirms them. When the user corrects something, add the corrections to `interview.md` (for example under `## Corrections after the spec`) so every later step sees them, and delegate the spec step once more;
- the final report: the path of every document, the confirmed decisions and the open items from `handoff.md`.

Do not write the interview questions, the step list, the handoff format or the pointer to the execution harness: the script adds them.

## Sections the script generates

These sections are rendered from the blueprint, in English. Never write them yourself and never translate them.

| Section | Where | What it does |
|---|---|---|
| `## Interview (generated by harness-kit)` | Planning entry skill, after the body, before the workflow | Lists the `interview` questions and tells Claude to ask them in the main conversation before step 1 (skipping what the topic already answers, following up on unclear answers), to write the questions and answers to `<outputsDir>/<topic>/interview.md`, and to give that path to every step |
| `## Workflow (generated by harness-kit)` | Every entry skill, as for execution harnesses | The steps from `flow`; the output folder of a planning harness is `<outputsDir>/<topic>/` |
| `## Handoff format (generated by harness-kit)` | The playbook of the role in the last step | The fixed shape of `handoff.md`: `# Handoff: <topic>` and the sections `## Confirmed decisions`, `## Tasks`, `## Open items`, `## References`, in this order |
| `## After the handoff (generated by harness-kit)` | Entry skill of a planning harness with `links.feeds`, after the workflow | Tells the user, once `handoff.md` is written, that `/<e>` builds from it and that each run of `/<e>` offers the most recent handoff first |
| `## Plan handoff (generated by harness-kit)` | Entry skill of an execution harness with `links.planFrom`, after the body, before the workflow | Before step 1: finds `<outputsDir of the planning harness>/*/handoff.md`; uses the only one, or asks which one with the most recently changed as the default; gives its path to every step; when there is none, says the user can make a plan first with `/<p>` and continues without a handoff only if the user wants |
| One sentence in `## Procedure` | Every agent of an execution harness with `links.planFrom` | When the workflow gives a plan handoff, read it first, follow its confirmed decisions and tasks, and list any conflict with the input under open questions instead of reopening a decision |

## The handoff

`handoff.md` is the summary the execution team reads. Its four sections are fixed, and their headings stay in English in every language, because the execution side looks for them:

- `## Confirmed decisions`: each decision with its reason and the document it comes from;
- `## Tasks`: the ordered tasks, each with its completion criterion;
- `## Open items`: questions and risks that are still open, or "none";
- `## References`: the path of each document in the topic folder.

The playbook of the role that writes it says in its output format: "Write handoff.md in the format of the Handoff format section below." The script appends that section. The role's checklist covers the four sections (`Confirmed decisions section filled in`, `Tasks section filled in`, `Open items section filled in`, `References section filled in`), next to its review items such as `Every document checked against the others`. A planning harness installed alone writes the handoff too: the user, or a team built later, can work from it.

## Linked pairs

A planning harness and an execution harness installed together, in one preview with one approval code, as two harnesses with their own commands.

- **Names**: `<domain>-plan` for the planning harness and `<domain>` for the execution harness: `/blog-plan` and `/blog`. Check both against `status` as "Name derivation" in `blueprint-schema.md` describes.
- **Links on both sides**: the planning blueprint has `"links": { "feeds": ["<domain>"] }` and the execution blueprint `"links": { "planFrom": "<domain>-plan" }`.
- **The same `projectBaseline`** in both: the `.env` protection belongs to the whole project (`PAIR_INVALID` otherwise).
- **Separate folders**: `outputsDir` `docs/<domain>-plan` and `workDir` `work/<domain>`. Neither may be the other or lie inside it (`PAIR_INVALID`).
- **Different generated names**: the two harnesses may not install an agent or skill of the same name (`NAME_COLLISION`). For example, role `writer` in `blog-plan` and role `plan-writer` in `blog` would both become the agent `blog-plan-writer`; rename one of the role ids.
- **The same `goal.request`** (the user's words, verbatim) in both; each has its own `goal.summary`.
- **Two drafts**: `<domain>-plan.blueprint.json` and `<domain>.blueprint.json` in the drafts folder. `plan` and `apply` take both, the planning draft first, in the same order both times. The install is all or nothing and writes one record per harness, each with its links.
- **Only inside one install**: in `/harness-kit:new`, a link may only name the other blueprint of the same plan (`LINK_TARGET_NOT_IN_PLAN`). Never link to a harness that is already installed there (Rule 5 of `/harness-kit:new`): `/harness-kit:edit` does that ("Linking installed harnesses" below).

### The execution side of a pair

Design the execution harness like any other (`role-design.md`, or a template). The handoff reaches it as an extra input, so:

- keep the first step's input as the topic the user gave;
- in each agent's `## Input`, mention the handoff: "the handoff.md path when the workflow gives one", or "any extra input file the workflow gives";
- in the entry body, write the empty-topic line as "If the topic above is empty and there is no handoff to build from, ask the user ...", add to the topic folder rule "When you build from a handoff, use the name of its topic folder", and list in the final report any conflict with the handoff that the agents raised.

Do not write how to find, choose or read the handoff: the Plan handoff section and the `## Procedure` sentence do that.

## Linking installed harnesses

`/harness-kit:edit` links two installed harnesses, unlinks them, or adds a new planning or execution harness linked to an installed one, through an edit plan (`editing.md`, "Links between installed harnesses"). The rules of a linked pair above still hold, with these differences:

- **Both sides are in the plan**, each in its own draft, the planning draft first. The draft of an installed harness is its blueprint as `kit.mjs show <name>` prints it, with the link added (`links.feeds` on the planning harness, `links.planFrom` on the execution harness) or removed.
- **A new harness** is designed as for a pair: the names fit each other (`<domain>-plan` for a new planning harness linked to `<domain>`), its `goal.request` is the user's request for it, and its `projectBaseline` is copied from the installed harness (`PROJECT_BASELINE_MISMATCH` otherwise).
- **The installed execution harness's texts**: when it gets a planning harness, adapt its texts as "The execution side of a pair" says (each agent's `## Input` and the entry body), as part of the same change; when it is unlinked, take those additions out again. Change nothing else in them.
- **What the script changes**: linking adds the `## Plan handoff (generated by harness-kit)` section to the execution entry skill, one sentence to `## Procedure` of each of its agents, and the `## After the handoff (generated by harness-kit)` section to the planning entry skill; unlinking removes them. A file among these that the user edited by hand needs an override (Step 6 of `/harness-kit:edit`).
- **Errors**: `LINK_TARGET_UNKNOWN`, `LINK_NOT_MUTUAL`, `LINKED_PEER_NOT_IN_PLAN`, `LINK_FOLDERS_OVERLAP` and `PROJECT_BASELINE_MISMATCH`, explained in "Edit plans" of `blueprint-schema.md`.

## Code projects

- When a planning harness has a designer in a code project, analyze the code first (Step 2b, `codebase-analysis.md`) and link the conventions to the designer: `"roles": ["designer"]` in `conventions`. Roles that only read the documents do not need them.
- In a pair, the execution harness links the conventions to its own roles that read or change code, as usual.

## Hooks

- Put an `output-check` on **every** role of a planning harness: each document feeds the later steps and the handoff, so a missing section is cheaper to catch where it is written. Copy each role's playbook checklist verbatim (`hook-selection.md`).
- The checklist of the role that writes `handoff.md` covers the four handoff sections. Without an `output-check` on that role, `plan` warns `BP_HANDOFF_UNCHECKED`; add the hook before you ask for approval.
- Planning roles have no `Bash` and change no code, so they get no `bash-confirm`, `auto-format`, `lint-feedback` or `protect-paths`. The execution side of a pair gets its hooks as `hook-selection.md` describes.

## In the preview

- A planning harness: the first line says `planning harness`, the `[Interview · asked by /<name> before step 1]` block lists the questions, and the workflow line reads `/<name> → interview (<outputsDir>/<topic>/interview.md) → ...`.
- A pair: the first line is `Harness plan: <p> + <e>  (linked pair · 2 harnesses · ...)`, then one `== <name>` block per harness with a `[Links]` line (`feeds /<e>: ...`, `builds from /<p>: ...`), then the shared protection, the files of both and one approval code. The execution workflow line reads `/<e> → plan handoff (<outputsDir of p>/<topic>/handoff.md) → ...`.
- In your explanation after the preview, say what the interview asks, where the documents go (`docs/<p>/<topic>/`), and for a pair the order of use: first `/<p>` to make a plan, then `/<e>` to build from its handoff.
