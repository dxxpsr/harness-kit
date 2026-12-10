# Templates

Ready-made blueprints for common teams. Read this in Step 2 of `/harness-kit:new`, before you design roles. When the user's goal matches a template, start from it instead of designing the team from scratch: its roles, playbooks, workflow and hooks are already written and checked.

## Templates in this version

| Template | File | Harness | When to use it |
|---|---|---|---|
| `code-review` | `${CLAUDE_PLUGIN_ROOT}/templates/code-review.json` | `change-review` (`/change-review`) | Reviewing changes, such as a pull request, a branch, a commit range or some files, before they are merged, with fixes applied only after the user approves them |
| `domain-planning` | `${CLAUDE_PLUGIN_ROOT}/templates/domain-planning.json` | `domain-plan` (`/domain-plan`) | Planning a feature, product or project before it is built: an interview, then the domain analysis, the spec, the design (code projects only) and the work plan, ending in a handoff (a planning harness) |
| `content-production` | `${CLAUDE_PLUGIN_ROOT}/templates/content-production.json` | `content` (`/content`) | Producing a piece of writing, such as an article, a blog post or a newsletter: an outline the user confirms, then the draft and the edited final text |
| `research` | `${CLAUDE_PLUGIN_ROOT}/templates/research.json` | `research` (`/research`) | Researching a question on the web: sources collected and cross-checked, then a report that answers the question with citations |

What `change-review` does:

1. The **change analyst** reads the changes with read-only git commands and writes `scope.md`: what changed in each file and where the risk is.
2. The **reviewer** writes `review.md`: the findings ranked by severity, each with its file and line, why it matters and the direction of the fix.
3. `/change-review` shows the findings by severity and asks which to fix (by default every high and medium finding). If the user chooses none, the run ends with the review.
4. The **fixer** applies only the chosen findings, edits only the files they name, keeps each change minimal, and writes `fixes.md`: what it changed for each finding, or why it could not.

The final report lists the findings, what was fixed and what is left.

What `domain-plan` does (a planning harness, see `planning-harness.md`):

1. `/domain-plan` interviews the user in the main conversation (users, problem, constraints, existing system, scope, success) and saves the answers to `interview.md`.
2. The **domain analyst** writes `domain.md`: the glossary, the core concepts and their relationships, and the business rules with their sources.
3. The **planner** writes `spec.md`: purpose, users, numbered requirements, scope and out of scope, and success criteria.
4. `/domain-plan` shows the requirements, the scope and the open items and asks the user to confirm them. Corrections are added to `interview.md` and the spec is written again; the run goes on only after the user confirms.
5. The **designer** (code projects only) reads the existing code and writes `design.md`: architecture, data model and interfaces, built around that code and its conventions.
6. The **plan writer** writes `plan.md`: ordered tasks, each with a completion criterion and the requirements it serves.
7. The **plan reviewer** checks the documents against each other and writes `handoff.md`; contradictions, omissions and unfounded decisions become open items.

Every document except `handoff.md` ends with `## Decision rationale` and `## Open items`, and every role has an `output-check` hook. The final report lists the documents, the confirmed decisions, the tasks and the open items.

What `content` does:

1. The **content planner** writes `outline.md`: the audience, the key message, the structure and the facts to check, and the project's style guide or earlier pieces the writer should follow, when there are any.
2. `/content` shows the outline and asks the user to confirm it or say what to change. The draft is written only after the user confirms.
3. The **writer** writes `draft.md` from the outline, with the facts it used and their sources, and marks a fact without a source as needed.
4. The **editor** turns the draft into `final.md`, the text to publish: it checks it against the outline, checks the facts against the sources and tightens the wording. Its edit notes (meaning changes, facts corrected, removed or not checked) go in its report, not in `final.md`.

What `research` does:

1. `/research` asks the user to narrow the question only when it is vague; a clear question starts right away.
2. The **researcher** searches the web and writes `sources.md`: each source with its link, publisher, date, reliability and key claims, and the gaps.
3. The **analyst** cross-checks the claims and writes `findings.md`: each finding with its confidence, where the sources conflict, and the sub-questions left open.
4. The **report writer** writes `report.md`: a direct answer with its confidence, a citation for every claim, the limits and the sources.

Every role of `content` and `research` has an `output-check` hook. The `research` roles use `WebSearch` and `WebFetch`, so Claude Code may ask the user before a web search or a page fetch, depending on their permission settings.

If no template matches the goal, design the team as `role-design.md` describes.

## Starting from a template

1. **Read** the template file with the Read tool. It is a complete, valid blueprint in English.
2. **Request**: put the user's request in `goal.request`, verbatim, in their language. Rewrite `goal.summary` for their goal.
3. **Language**: when the user writes in English, keep the texts. Otherwise translate every text that Claude writes into the request language and set `language` to match (`"ko"` for Korean): role titles, descriptions, responsibilities, bodies, playbook descriptions and bodies, `flow[].input`, the entry description, `argumentHint` and body, `goal.summary`, and the `interview` questions. Keep the line `Topic: $ARGUMENTS`, the output file names, the role ids and the names of the sections the script generates (such as "the Handoff format section below" in the reviewer's playbook) as they are. After translating a playbook checklist, copy it into that role's `output-check` checklist word for word (`hook-selection.md`). For a language other than Korean or English, keep English and tell the user (Step 5).
4. **Structure**: keep the roles, tools, flow, confirmation point and hooks unless the user asks for a change. For example, for a review-only team without the fixer: remove the fixer role, its flow step and its hooks, remove it from `conventions.roles`, and change the entry body so the run ends with the review, without asking which findings to fix.
   - **`domain-planning` in a project without code**: remove the designer. Delete its role, its flow step and its `output-check` hook, renumber the later steps (`flow[].step` 1, 2, 3, 4), and remove `design.md` from the inputs of the last two steps: the plan writer's input becomes `"domain.md and spec.md"` and the reviewer's `"domain.md, spec.md, and plan.md"`. Nothing else changes: the plan writer and the reviewer read `design.md` only when the workflow gives it, and the confirmation point ("before the design and the plan") still fits.
5. **Name**: if the template's harness name is taken (Step 1: `harnesses`, `skills`, `agents`, `commands`, `personalSkills`), or a pair needs another name (below), choose another one as "Name derivation" in `blueprint-schema.md` describes, and set `workDir` to `work/<new name>` (for `domain-planning`, `outputsDir` to `docs/<new name>`). The template texts do not mention the harness name, so nothing else changes.
6. **Code conventions**: when the analysis ran (Step 2b, `codebase-analysis.md`), add `conventions` to the blueprint. For `code-review`, link them to the reviewer and the fixer (`"roles": ["reviewer", "fixer"]`); for `domain-planning`, to the designer (`"roles": ["designer"]`). `content-production` and `research` do not read code.
7. **Hooks**: keep the template's hooks and add the ones `hook-selection.md` calls for in this project. For `code-review`:
   - `auto-format` and `lint-feedback` on the fixer when the project has a formatter or a linter (`signals.tooling.formatters`, `signals.tooling.linters`), chosen as `hook-selection.md` describes;
   - `protect-paths` on the fixer when the project has lockfiles or migration folders (`signals.tooling.lockfiles`, `signals.tooling.migrationDirs`).

   `domain-planning`, `content-production` and `research` keep the `output-check` on every role and need no other hook: their roles run no commands and change no code.
8. Continue with Step 3 (ask only what the template and the request leave open) and Step 5 (write the draft from the adapted template).

## Linked pair from two templates

When the user wants a planning team and a team that builds from its plans ("a blog from planning to publishing, with a separate planning team"), start the pair from two templates, or from `domain-planning` and a designed execution team (`planning-harness.md`, "Linked pairs"):

1. **Planning harness**: start from `domain-planning` and rename it `<domain>-plan` (`blog-plan`), with `outputsDir` `docs/<domain>-plan`. Remove the designer when the project has no code (step 4 above). Adapt the interview questions and the texts to the domain when the defaults do not fit it.
2. **Execution harness**: start from the execution template that fits the work (`content-production` for writing, `research` for research), or design the team with `role-design.md`, and name it `<domain>` (`blog`), with `workDir` `work/<domain>`.
3. **Links on both**: add `"links": { "feeds": ["<domain>"] }` to the planning blueprint and `"links": { "planFrom": "<domain>-plan" }` to the execution blueprint.
4. **Execution entry body**: change the empty-topic line to "If the topic above is empty and there is no handoff to build from, ask ...", and add to the topic folder rule "When you build from a handoff, use the name of its topic folder". The agents of `content-production` and `research` already accept "any extra input file the workflow gives", which is how the handoff reaches them; in a designed team, mention the handoff in each agent's `## Input` (`planning-harness.md`). The script adds the rest.
5. **Shared settings**: give both the same `goal.request` (the user's words) and the same `projectBaseline`, and adapt each as steps 1-7 above describe (language, conventions, hooks).
6. Write the two drafts, `<domain>-plan.blueprint.json` and `<domain>.blueprint.json`, and run `plan` with both, the planning draft first.
