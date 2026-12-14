# Templates

Ready-made blueprints for common teams. Read this in Step 2 of `/harness-kit:new`, before you design roles. When the user's goal matches a template, start from it instead of designing the team from scratch: its roles, stages, models, playbooks and hooks are already written and checked.

## Templates in this version

| Template | File | Harness | When to use it |
|---|---|---|---|
| `feature-development` | `${CLAUDE_PLUGIN_ROOT}/templates/feature-development.json` | `feature` (`/feature`) | Building a feature or a change in a code project, spec-first and test-first: a spec the user approves, a contract, failing acceptance tests first, the implementation and a verification of every criterion |
| `code-review` | `${CLAUDE_PLUGIN_ROOT}/templates/code-review.json` | `change-review` (`/change-review`) | Reviewing changes, such as a pull request, a branch, a commit range or some files, before they are merged, with fixes applied only to the findings the user chooses |
| `domain-planning` | `${CLAUDE_PLUGIN_ROOT}/templates/domain-planning.json` | `domain-plan` (`/domain-plan`) | Deciding what to build before it is built, one topic at a time: research, options, a review, the user's decision and a handoff for the build (a planning harness) |
| `content-production` | `${CLAUDE_PLUGIN_ROOT}/templates/content-production.json` | `content` (`/content`) | Producing a piece of writing, such as an article, a blog post or a newsletter: a brief the user approves, then the draft, the edited final text and a check |
| `research` | `${CLAUDE_PLUGIN_ROOT}/templates/research.json` | `research` (`/research`) | Researching a question on the web: a brief the user approves, sources collected and cross-checked, a cited report and a check |

Every template follows `role-design.md`: a spec the user approves before anything is built, a verification by a role that did not build, step-labelled checklists on roles with two steps (the spec role of an execution template always has the docs step too), a proposed model per role, and the task or topic folders under `.work/`. The script generates the orchestrator's sections (team, folder, procedure, failures), so the entry bodies hold only the domain parts.

What `feature` does (test-first):

1. The **spec writer** (opus) writes the spec with numbered acceptance criteria and where the result goes; the user approves it (hard gate), then the spec writer writes the contract: the domain (terms, entities, rules that must always hold, states), each rule tied to a criterion, and the names the tests and the build use. The leader freezes both.
2. The **QA engineer** (opus) writes one acceptance test per automatic criterion, sees each fail for the right reason, and passes the coverage check. The leader freezes the tests.
3. The **implementer** (sonnet) builds test-first (unit tests first) until the acceptance tests pass, never changing them.
4. The **QA engineer** verifies every criterion with the verification commands; failures go back to the implementer for up to two fix rounds, then the run stops and reports.
5. When no criterion failed, the **spec writer** brings the docs the spec named up to date: the result doc `docs/feature/<group>/<feature>.md` (`docsDir`: what the feature does now, its rules with their tests, states, limits and code) and the project docs the change made outdated, such as the README, nothing about the process. The leader checks them with `sdd.mjs docs`. They are committed; the task folder is not.

The other execution templates (`change-review`, `content`, `research`) end the same way, without result docs: their spec role brings the project docs the spec named up to date after a passed verification, usually `none` for a review or a single article.

What `change-review` does (test-first):

1. The **change analyst** (sonnet, research step) maps the changes with read-only git commands and writes the scope.
2. The **reviewer** (opus) writes the findings by severity, each worth fixing as an acceptance criterion; at the approval the user chooses which findings to fix (by default every high and medium one). The others are marked deleted. If the user chooses none, the run ends with the review.
3. The **QA engineer** (opus) proves each chosen finding with a failing regression test.
4. The **fixer** (sonnet) fixes only the chosen findings until their tests pass.
5. The **QA engineer** verifies every chosen finding.

What `domain-plan` does (a planning harness, see `planning-harness.md`):

1. The leader frames the topic with the user (the interview questions) and writes the user's words verbatim to `00_input.md`.
2. One **researcher** (sonnet) per angle researches the topic with sources.
3. The **planner** (opus) writes two or three options with a recommendation; the **plan reviewer** (opus) ranks its findings; the planner revises (up to two rounds).
4. The user decides; the leader writes the decision verbatim. A recommendation is never a decision.
5. The **planner** records the decision as `handoff.md`, and the leader adds it to `.work/plan/decisions.md`.

What `content` does:

1. The **content planner** (opus) writes the brief with its criteria and the result file; the user approves it.
2. The **writer** (opus) writes the draft into the result file; the **editor** (sonnet) checks the facts and tightens it in place.
3. The **content planner** checks the final text against every criterion.

What `research` does:

1. The **research lead** (opus) writes the brief: the sub-questions, the source criteria, the criteria and the result file; the user approves it.
2. The **researcher** (sonnet) collects the sources, the **analyst** (opus) cross-checks them into findings, and the **report writer** (sonnet) writes the cited report into the result file.
3. The **research lead** checks the report against every criterion.

Every role of `content`, `research` and `domain-plan` has an `output-check` hook; in `feature` and `change-review` the spec, QA and build roles have one, and every role with `Bash` has `bash-confirm`. The `research` roles use `WebSearch` and `WebFetch`, so Claude Code may ask the user before a web search or a page fetch, depending on their permission settings.

If no template matches the goal, design the team as `role-design.md` describes.

## Starting from a template

1. **Read** the template file with the Read tool. It is a complete, valid blueprint in English.
2. **Request**: put the user's request in `goal.request`, verbatim, in their language. Rewrite `goal.summary` for their goal.
3. **Language**: when the user writes in English, keep the texts. Otherwise translate every text that Claude writes into the request language and set `language` to match (`"ko"` for Korean): role titles, descriptions, responsibilities, bodies, playbook descriptions and bodies, `flow[].input`, the entry description, `argumentHint` and body, `goal.summary`, and the `interview` questions. Keep the line `Topic: $ARGUMENTS`, the output file names, the role ids, the step labels of the checklists (translate the words after the label, keep the label consistent), the AC tokens (`AC-<n>`, `auto:`, `review:`, `user:`, `(deleted)`) and the names of the sections the script generates (such as "the Handoff format section below") as they are. After translating a playbook checklist, copy it into that role's `output-check` checklist word for word (`hook-selection.md`). In Korean, use the words of "Korean terms" in `writing-skills.md`. For a language other than Korean or English, keep English and tell the user (Step 5).
4. **Test commands** (`feature`, `change-review`): set `tdd.testCommand` to the project's own test command (`npm test` when `signals.packageScripts` has `test`; `pnpm test`, `yarn test`, `pytest`, `go test ./...` and so on for other stacks), and add `tdd.verifyCommands` for the lint and type checks the project has (`npm run lint`, `npm run typecheck`). When the project has no tests to run, remove `tdd` and the `tests` step (renumber the later steps); the QA engineer then verifies by review.
5. **Structure**: keep the roles, stages, tools, models and hooks unless the user asks for a change. For example, for a review-only team: remove the QA engineer's tests step, the fixer, its hooks and `tdd`, and make the reviewer's criteria `review:` checks the verification step decides; the run then ends after the verification of the findings the user chose.
6. **Models**: keep the proposed models; change them when the user asks (for example everything on one model: remove `model` from every role).
7. **Name**: if the template's harness name is taken (Step 1: `harnesses`, `skills`, `agents`, `commands`, `personalSkills`), or a pair needs another name (below), choose another one as "Name derivation" in `blueprint-schema.md` describes. The template texts do not mention the harness name or its folder, so nothing else changes.
8. **Code conventions**: when the analysis ran (Step 2b, `codebase-analysis.md`), add `conventions` to the blueprint. For `feature`, link them to the spec writer, the QA engineer and the implementer; for `change-review`, to the reviewer, the QA engineer and the fixer; for `domain-plan`, to the researcher and the planner. `content` and `research` do not read code.
9. **Parallel builds** (`feature` in a project with separate stacks): split the implementer into one build role per stack, each with its `area` and the folders it owns in its body (`role-design.md`, "Code projects").
10. **Hooks**: keep the template's hooks and add the ones `hook-selection.md` calls for in this project: `auto-format` and `lint-feedback` on the roles that change code when the project has a formatter or a linter, and `protect-paths` on them when it has lockfiles or migration folders.
11. Continue with Step 3 (ask only what the template and the request leave open) and Step 5 (write the draft from the adapted template).

## Linked pair from two templates

When the user wants a planning team and a team that builds from its decisions ("a blog from planning to publishing, with a separate planning team"), start the pair from two templates, or from `domain-planning` and a designed execution team (`planning-harness.md`, "Linked pairs"):

1. **Planning harness**: start from `domain-planning` and rename it `<domain>-plan` (`blog-plan`), with `outputsDir` `.work/plan`. Adapt the interview questions and the texts to the domain when the defaults do not fit it.
2. **Execution harness**: start from the execution template that fits the work (`feature` for code, `content` for writing, `research` for research), or design the team with `role-design.md`, and name it `<domain>` (`blog`), with `workDir` `.work/sdd`.
3. **Links on both**: add `"links": { "feeds": ["<domain>"] }` to the planning blueprint and `"links": { "planFrom": "<domain>-plan" }` to the execution blueprint.
4. **Execution entry body**: change the empty-topic line to "If the topic above is empty and there is no handoff to build from, ask ...", and add to `## Task` "When you build from a handoff, name the task after its topic". The agents of the templates already accept the files the workflow gives, which is how the handoff reaches them; in a designed team, mention the handoff in each agent's `## Input` (`planning-harness.md`). The script adds the rest.
5. **Shared settings**: give both the same `goal.request` (the user's words) and the same `projectBaseline`, and adapt each as steps 1-10 above describe (language, test commands, conventions, hooks).
6. Write the two drafts, `<domain>-plan.blueprint.json` and `<domain>.blueprint.json`, and run `plan` with both, the planning draft first.
