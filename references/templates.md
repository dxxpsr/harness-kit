# Templates

Ready-made blueprints for common teams. Read this in Step 2 of `/harness-kit:new`, before you design roles. When the user's goal matches a template, start from it instead of designing the team from scratch: its roles, playbooks, workflow and hooks are already written and checked.

## Templates in this version

| Template | File | Harness | When to use it |
|---|---|---|---|
| `code-review` | `${CLAUDE_PLUGIN_ROOT}/templates/code-review.json` | `change-review` (`/change-review`) | Reviewing changes, such as a pull request, a branch, a commit range or some files, before they are merged, with fixes applied only after the user approves them |

What `change-review` does:

1. The **change analyst** reads the changes with read-only git commands and writes `scope.md`: what changed in each file and where the risk is.
2. The **reviewer** writes `review.md`: the findings ranked by severity, each with its file and line, why it matters and the direction of the fix.
3. `/change-review` shows the findings by severity and asks which to fix (by default every high and medium finding). If the user chooses none, the run ends with the review.
4. The **fixer** applies only the chosen findings, edits only the files they name, keeps each change minimal, and writes `fixes.md`: what it changed for each finding, or why it could not.

The final report lists the findings, what was fixed and what is left.

If no template matches the goal, design the team as `role-design.md` describes.

## Starting from a template

1. **Read** the template file with the Read tool. It is a complete, valid blueprint in English.
2. **Request**: put the user's request in `goal.request`, verbatim, in their language. Rewrite `goal.summary` for their goal.
3. **Language**: when the user writes in English, keep the texts. Otherwise translate every text that Claude writes into the request language and set `language` to match (`"ko"` for Korean): role titles, descriptions, responsibilities, bodies, playbook descriptions and bodies, `flow[].input`, the entry description, `argumentHint` and body, and `goal.summary`. Keep the line `Topic: $ARGUMENTS`, the output file names and the role ids as they are. After translating a playbook checklist, copy it into that role's `output-check` checklist word for word (`hook-selection.md`). For a language other than Korean or English, keep English and tell the user (Step 5).
4. **Structure**: keep the roles, tools, flow, confirmation point and hooks unless the user asks for a change. For example, for a review-only team without the fixer: remove the fixer role, its flow step and its hooks, remove it from `conventions.roles`, and change the entry body so the run ends with the review, without asking which findings to fix.
5. **Name**: if the template's harness name is taken (Step 1: `harnesses`, `skills`, `agents`, `commands`, `personalSkills`), choose another one as "Name derivation" in `blueprint-schema.md` describes, and set `workDir` to `work/<new name>`. The template texts do not mention the harness name, so nothing else changes.
6. **Code conventions**: when the analysis ran (Step 2b, `codebase-analysis.md`), add `conventions` to the blueprint. For `code-review`, link them to the reviewer and the fixer (`"roles": ["reviewer", "fixer"]`).
7. **Hooks**: keep the template's hooks and add the ones `hook-selection.md` calls for in this project. For `code-review`:
   - `auto-format` and `lint-feedback` on the fixer when the project has a formatter or a linter (`signals.tooling.formatters`, `signals.tooling.linters`), chosen as `hook-selection.md` describes;
   - `protect-paths` on the fixer when the project has lockfiles or migration folders (`signals.tooling.lockfiles`, `signals.tooling.migrationDirs`).
8. Continue with Step 3 (ask only what the template and the request leave open) and Step 5 (write the draft from the adapted template).
