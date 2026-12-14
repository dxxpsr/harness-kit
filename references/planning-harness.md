# Planning harness

A planning harness (`kind: "planning"`) helps the user decide what to build before it is built, one topic at a time: the leader frames the question with the user, researchers gather the evidence, a planner writes the options, a reviewer checks them, the user decides, and the planner records the decision as a fixed handoff document. It has the same parts as an execution harness (agents, playbooks, an entry skill, hooks). It can be installed alone, or together with an execution harness as a linked pair, where the execution team's spec builds on the handoff. Read this in Step 2 of `/harness-kit:new` when the kind is planning or both, and in Step 4c of `/harness-kit:edit` when a change links or unlinks harnesses. The field rules and error codes are in `blueprint-schema.md`; role design in general is in `role-design.md`.

## When to build one

| Kind | The user wants | Example request |
|---|---|---|
| Execution | The work done: code, a review, a text, a report | "a team that fixes failing tests" |
| Planning | The decisions for a later build, topic by topic | "a team that helps me plan the product first", "start with the domain design of our service" |
| Both (linked pair) | The decisions, then the build from them, by two teams | "a blog from planning to publishing, with a separate planning team", "a team from planning to implementation" |

- Every execution harness already writes a spec the user approves. Choose a planning harness when the open questions are bigger than one task (who the users are, which approach, which scope), when several builds will start from one decision, or when the user wants to compare options before deciding.
- When the request does not make the kind clear, ask it as the first question of Step 3, with the kind closest to the request's wording as the recommended option.

## Stages, roles and documents

A planning flow has these stages, in this order: `research` (optional, one-shot, one agent per angle) → `options` (exactly one) → `review` (optional, at most one) → `record` (exactly one, last, writes `handoff.md`). The leader's steps between them are generated: the status check, the question framing with the interview, the user decision before the record.

| Role id | Title | Stage | Document | Model |
|---|---|---|---|---|
| `researcher` | Researcher | research | `<NN>_researcher_<angle>.md`, one per angle: findings with sources | `sonnet` |
| `planner` | Planner | options, then record | `<NN>_planner_options.md` (two or three options, evidence, a recommendation), then `handoff.md` from the decision | `opus` |
| `reviewer` | Plan reviewer | review | `<NN>_reviewer_review.md`: findings ranked blocking, important, minor | `opus` |

The `domain-planning` template (`templates.md`) has all three, already written and checked.

- **The record step writes `handoff.md`**, exactly that name (`BP_HANDOFF_MISSING` otherwise), unprefixed, from the user's decision only. No other step may write `handoff.md` (`BP_FLOW_OUTPUT_RESERVED`).
- **The reviewer is not the planner** (`BP_VERIFY_NOT_INDEPENDENT`): options checked by their author miss their author's blind spots.
- **A role with two steps** (the planner's options and record) labels its checklist items by step (`Options: ...`, `Record: ...`), so its `output-check` judges only the step it reports (`hook-selection.md`).
- **Tools**: `Read`, `Grep`, `Glob`, `Write`; add `WebSearch` and `WebFetch` to the researcher when the angles need outside facts. Planning roles write documents, not code: no `Edit`, no `Bash`.
- **`flow[].input`**: plain words naming the earlier documents (`"the input file and the research files"`). The generated procedure gives every step the topic folder and `00_input.md`.
- **`outputsDir`**: `.work/plan`. Each topic gets `.work/plan/<NN>-<topic>/`; the decisions stay there and in the index `.work/plan/decisions.md`. `.work/` is not committed (`usage-guide.md`).
- **No committed documents**: a planning harness decides; it does not produce results. Never add a step, an entry rule or a playbook line that copies decisions into a committed folder (`docs/plan/`, `docs/decisions/`): such copies carry the process (paths to topic folders, the user's words, revisions) and go stale as the build changes what was decided. Committed documents about the result are written by the execution harness after its verification (`docsDir`, `blueprint-schema.md`, "The docs step").

## Keep the documents short

Every step of a planning run reads the earlier documents again, and the options and the review are read once more at every revision round. A long document is therefore paid for many times: in the live check of 0.2.0, options rewritten in full at each round grew to over 50 KB and one topic cost several times a whole feature task. So the playbooks you write say:

- **Researcher**: short statements, each with its source; a source summarized in a line or two with its link, never copied.
- **Planner**: each option in a few lines, evidence cited by file and section instead of copied; a revision (`_v2`) changes only what the review asked, lists the changes at the top, and keeps the rest as it was; the handoff is one short line per item, pointing to the documents.
- **Reviewer**: findings only, each in a few lines (where, the problem, the fix), never a restatement of the options.

The generated procedure repeats the planner's and the reviewer's rules, so a designed team follows them too. The `domain-planning` template has them in its playbooks.

## Decision rationale and open items

Every document except `handoff.md` ends with these two sections:

```markdown
## Decision rationale
- <choice made in this document>: <why: the user's words, a project file, a source, or "assumption">

## Open items
- <question or assumption to confirm, or none>
```

- Put both in each playbook's output format, and add `Decision rationale section filled in` and `Open items section filled in` to its checklist (labelled `Options: ...` on the planner).
- Why: the reviewer checks every claim for a reason, and the user and the execution team must be able to tell evidence from assumption.

## The interview

The user holds the domain knowledge, but the agents cannot talk to the user. So the leader asks the key questions in the main conversation while framing the topic (step 1 of the generated procedure), narrows the topic to one or two questions the user will decide, and writes the user's words verbatim to `00_input.md`, which every step gets. You write the questions in `interview`; the script puts them into the procedure.

- Ask what only the user knows and the project files cannot tell: who the result is for, the problem it solves, the constraints, the existing system it must fit, the scope, and how success is measured.
- One question per item, on one line, in the blueprint language. Related parts may share one question.
- There is no fixed number. The leader skips a question the topic already answers and asks follow-ups when an answer is unclear.
- Never put the questions in `entry.body`. The preview shows them in an `[Interview · asked by /<name> while framing the topic]` block, so the user can change them before install.

## The user decides

The planning harness never decides for the user:

- The leader summarizes the options (one line each, a comparison, the recommendation and why, unresolved review findings) and writes the user's choice verbatim under `## Decision` in `00_input.md`.
- A recommendation is never a decision: when the user does not choose, nothing is recorded and the topic stays in progress.
- The record step writes `handoff.md` from the decision only; the leader reads it against the decision and adds one line to `.work/plan/decisions.md`.
- Changing a decided topic starts a new topic folder (`<NN>-<topic>-revisit`) that names the earlier one; the earlier folder stays as it is.

## The entry body

Write only what the generated sections cannot say (`writing-skills.md`, "Entry body structure"): `## Topic` (what one topic is and how to name its folder), `## Decision` (what to show the user besides the options) and `## Final report`. Do not write the interview questions, the steps, the folder rules, the handoff format or the pointer to the execution harness: the script adds them.

## Sections the script generates

These sections are rendered from the blueprint, in English. Never write them yourself and never translate them.

| Section | Where | What it does |
|---|---|---|
| `## Team (generated by harness-kit)` | Every entry skill | Who works: each agent with its model, steps and documents, and how the leader runs them (research one-shot per angle; the others started once and continued with SendMessage; side questions answered by the leader from the topic folder) |
| `## Topic folder (generated by harness-kit)` | Planning entry skill | Where results go: `<outputsDir>/<NN>-<topic>/`, every file with its writer, the decision index, the `_v2` rule, no secrets |
| `## Task folder (generated by harness-kit)` | Execution entry skill (in place of the topic folder) | `<workDir>/<task>/`, every file with its writer, the freezes, the `_v2` rule; see `writing-skills.md` |
| `## Procedure (generated by harness-kit)` | Every entry skill | When and in which order: the status check, the question framing with the `interview` questions, the research per angle, the options and the review rounds (`fixRounds`), the user decision, the record. With `links.feeds` to an execution harness that has `docsDir`, the research and options steps also get that folder as the description of what is built now |
| `## When something fails (generated by harness-kit)` | Every entry skill | A research angle that fails, no web search, agents that do not answer, usage limits, disagreement after the rounds, a user who defers |
| `## Handoff format (generated by harness-kit)` | The playbook of the record step's role | The fixed shape of `handoff.md`: `# Handoff: <topic>` and the sections `## Confirmed decisions`, `## Tasks`, `## Open items`, `## References`, in this order |
| `## After the handoff (generated by harness-kit)` | Entry skill of a planning harness with `links.feeds`, at the end | Tells the user, once `handoff.md` is written, that `/<e>` builds from it and that each run of `/<e>` offers the most recent handoff first |
| `## Plan handoff (generated by harness-kit)` | Entry skill of an execution harness with `links.planFrom`, before the team section | In the task check: finds `<outputsDir of the planning harness>/*/handoff.md`; uses the only one, or asks which one with the most recently changed as the default; gives its path to every step (the spec builds on it); when there is none, says the user can plan first with `/<p>` and continues without a handoff only if the user wants |
| One sentence in `## Procedure` | Every agent of an execution harness with `links.planFrom` | When the workflow gives a plan handoff, read it first, follow its confirmed decisions and tasks, and list any conflict with the input under open questions instead of reopening a decision |

## The handoff

`handoff.md` is the summary the execution team reads. Its four sections are fixed, and their headings stay in English in every language, because the execution side looks for them:

- `## Confirmed decisions`: each decision with its reason and the document it comes from;
- `## Tasks`: the ordered tasks, each with its completion criterion;
- `## Open items`: questions and risks that are still open, or "none";
- `## References`: the path of each document in the topic folder.

The playbook of the role that writes it says in its output format that the handoff follows the Handoff format section below; the script appends that section. The role's checklist covers the four sections (`Confirmed decisions section filled in`, `Tasks section filled in`, `Open items section filled in`, `References section filled in`, labelled `Record: ...` when the role also writes the options), next to an item such as `Record: nothing beyond the decision`. A planning harness installed alone writes the handoff too: the user, or a team built later, can work from it.

## Linked pairs

A planning harness and an execution harness installed together, in one preview with one approval code, as two harnesses with their own commands.

- **Names**: `<domain>-plan` for the planning harness and `<domain>` for the execution harness: `/blog-plan` and `/blog`. Check both against `status` as "Name derivation" in `blueprint-schema.md` describes.
- **Links on both sides**: the planning blueprint has `"links": { "feeds": ["<domain>"] }` and the execution blueprint `"links": { "planFrom": "<domain>-plan" }`.
- **The same `projectBaseline`** in both: the `.env` protection belongs to the whole project (`PAIR_INVALID` otherwise).
- **Separate folders**: `outputsDir` `.work/plan` and `workDir` `.work/sdd`. Neither may be the other or lie inside it, and the planning `outputsDir` may not overlap the execution `docsDir` (`PAIR_INVALID`).
- **Result docs on the execution side**: a pair that builds features in code gives the execution harness `docsDir` (`docs/feature`). Then the planning procedure hands that folder to its research and options as the current state of the product, so a topic starts from what is built.
- **Different generated names**: the two harnesses may not install an agent or skill of the same name (`NAME_COLLISION`). For example, role `writer` in `blog-plan` and role `plan-writer` in `blog` would both become the agent `blog-plan-writer`; rename one of the role ids.
- **The same `goal.request`** (the user's words, verbatim) in both; each has its own `goal.summary`.
- **Two drafts**: `<domain>-plan.blueprint.json` and `<domain>.blueprint.json` in the drafts folder. `plan` and `apply` take both, the planning draft first, in the same order both times. The install is all or nothing and writes one record per harness, each with its links.
- **Only inside one install**: in `/harness-kit:new`, a link may only name the other blueprint of the same plan (`LINK_TARGET_NOT_IN_PLAN`). Never link to a harness that is already installed there (Rule 5 of `/harness-kit:new`): `/harness-kit:edit` does that ("Linking installed harnesses" below).

### The execution side of a pair

Design the execution harness like any other (`role-design.md`, or a template). The handoff reaches it as an extra input, so:

- keep the first step's input as the topic the user gave;
- in each agent's `## Input`, mention the handoff: "the handoff.md path when the workflow gives one", or "any extra input file the workflow gives";
- in the entry body, write the empty-topic line as "If the topic above is empty and there is no handoff to build from, ask the user ...", add to `## Task` "When you build from a handoff, name the task after its topic", and list in the final report any conflict with the handoff that the agents raised.

Do not write how to find, choose or read the handoff: the Plan handoff section and the `## Procedure` sentence do that.

## Linking installed harnesses

`/harness-kit:edit` links two installed harnesses, unlinks them, or adds a new planning or execution harness linked to an installed one, through an edit plan (`editing.md`, "Links between installed harnesses"). The rules of a linked pair above still hold, with these differences:

- **Both sides are in the plan**, each in its own draft, the planning draft first. The draft of an installed harness is its blueprint as `kit.mjs show <name>` prints it, with the link added (`links.feeds` on the planning harness, `links.planFrom` on the execution harness) or removed.
- **A new harness** is designed as for a pair: the names fit each other (`<domain>-plan` for a new planning harness linked to `<domain>`), its `goal.request` is the user's request for it, and its `projectBaseline` is copied from the installed harness (`PROJECT_BASELINE_MISMATCH` otherwise).
- **The installed execution harness's texts**: when it gets a planning harness, adapt its texts as "The execution side of a pair" says (each agent's `## Input` and the entry body), as part of the same change; when it is unlinked, take those additions out again. Change nothing else in them.
- **What the script changes**: linking adds the `## Plan handoff (generated by harness-kit)` section and a line in the task check to the execution entry skill, one sentence to `## Procedure` of each of its agents, and the `## After the handoff (generated by harness-kit)` section to the planning entry skill; unlinking removes them. A file among these that the user edited by hand needs an override (Step 6 of `/harness-kit:edit`).
- **Errors**: `LINK_TARGET_UNKNOWN`, `LINK_NOT_MUTUAL`, `LINKED_PEER_NOT_IN_PLAN`, `LINK_FOLDERS_OVERLAP` and `PROJECT_BASELINE_MISMATCH`, explained in "Edit plans" of `blueprint-schema.md`.

## Code projects

- In a code project, the researcher reads the existing code for the angle "the existing system": analyze the code first (Step 2b, `codebase-analysis.md`) and link the conventions to the researcher and the planner (`"roles": ["researcher", "planner"]`), so the options fit the code.
- In a pair, the execution harness links the conventions to its own roles that read or change code, as usual.

## Hooks

- Put an `output-check` on **every** role of a planning harness: each document feeds the later steps and the handoff, so a missing section is cheaper to catch where it is written. Copy each role's playbook checklist verbatim (`hook-selection.md`).
- The checklist of the role that writes `handoff.md` covers the four handoff sections. Without an `output-check` on that role, `plan` warns `BP_HANDOFF_UNCHECKED`; add the hook before you ask for approval.
- Planning roles have no `Bash` and change no code, so they get no `bash-confirm`, `auto-format`, `lint-feedback` or `protect-paths`. The execution side of a pair gets its hooks as `hook-selection.md` describes.

## In the preview

- A planning harness: the first line says `planning harness`, the `[Interview · asked by /<name> while framing the topic]` block lists the questions, the workflow line reads `/<name> → status check → question framing (.work/plan/<NN>-<topic>/00_input.md) → ... → user decision → <role> (record: .../handoff.md)`, and the `[Method]` block shows the topic folder, that `.work/` is not committed, and the revision rounds.
- A pair: the first line is `Harness plan: <p> + <e>  (linked pair · 2 harnesses · ...)`, then one `== <name>` block per harness with a `[Links]` line (`feeds /<e>: ...`, `builds from /<p>: ...`), then the shared protection, the files of both and one approval code. The execution workflow line reads `/<e> → task check (...) → plan handoff (.work/plan/<NN>-<topic>/handoff.md) → ...`.
- In your explanation after the preview, say what the interview asks, that the user decides each topic (no recommendation becomes a decision), where the decisions go (`.work/plan/`, not committed: they are the process), for a pair with `docsDir` that committed result docs come from the execution harness once the work is built, and for a pair the order of use: first `/<p>` to decide, then `/<e>` to build from its handoff.
