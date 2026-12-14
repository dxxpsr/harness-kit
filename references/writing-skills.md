# Writing skills

A harness has two kinds of skills that you write: one **playbook** per role (how that role works) and one **entry skill** (the `/<name>` orchestrator that runs the team). In the blueprint you write their descriptions and bodies; the script builds the frontmatter and appends generated sections. Read this in Step 5 of `/harness-kit:new`. The script also writes two kinds of hidden skills you write no text for: `<name>-sdd`, the method of an execution harness (the task folder, the spec and acceptance criteria format, and with `tdd` the test-first rules and its helper script), and, when the code was analyzed, `<name>-conventions` from `conventions` (`codebase-analysis.md`).

Write descriptions and bodies in the user's request language. The sections the script appends stay in English.

**Korean terms.** When `language` is `"ko"`, name the parts of the method with the words of the Korean preview, so the harness says what its preview says. Find them with the Grep tool in `${CLAUDE_PLUGIN_ROOT}/locales/ko.json`, pattern `"(stage\.[a-z]+|preview\.workflow\.freeze|preview\.method\.(approval|fixRounds))"`: the `stage.*` lines name the steps (research, spec, contract, acceptance tests, build, verification, options, review, record), `preview.workflow.freeze` the freeze, and `preview.method.approval` and `preview.method.fixRounds` hold the words for acceptance criteria and fix round. Use these words, and no other translation of the same terms, in every text you write: role descriptions and bodies, playbooks and their checklists, the entry skill, the interview questions and the code convention rules.

## Playbooks

The script writes `.claude/skills/<name>-<id>-playbook/SKILL.md` with:
- `name`: `<name>-<id>-playbook`;
- `description`: `Playbook for the <name>-<id> agent only. ` followed by your `playbook.description`;
- `user-invocable: false`, which hides it from the `/` menu.

The agent's `skills:` field loads the whole playbook into the agent when it starts.

### Playbook description

One sentence: which procedure it holds and when the agent follows it. Example: "Procedure for reviewing a feature change. Follow it when the reviewer receives the plan, the changes, and the test report." Do not repeat the "Playbook for ... only" prefix.

### Playbook body structure

Write these sections in this order:

1. **Procedure**: numbered steps. Each step is a concrete action with a visible result ("List every changed file and check each one against the plan"), not an attitude ("be careful").
2. **Checklist**: short items, at most 10 (the `output-check` limit), each a short phrase that the agent can report as done or not done: `Findings ranked by severity`, `Changed files listed`. Keep the wording stable: an `output-check` hook copies it verbatim. A role with two steps (the spec and the contract, the tests and the verification, the options and the record) starts each item with the step's label, `Spec: ...`, `Verify: ...`, so the hook judges only the step the agent reports. In an execution harness the spec role also does the docs step: its items for that step start with `Docs: `, and its other items get their step's label even when it has only one flow step.
3. **Output format**: a template of the output file: headings, required fields, order. A fenced code block is fine.
4. **Quality criteria**: what "good" means for this output, measurable where possible.
5. **Common mistakes**: typical failures to avoid.
6. **Completion report format**: the exact template of the agent's final message, listing every checklist item.

### The completion report uses the checklist wording

Use this template, with each checklist item copied word for word and in the same order:

```text
Output: <output path>
Checklist:
- <checklist item 1>: done | not done (reason)
- <checklist item 2>: done | not done (reason)
Open questions: <list, or none>
```

If the role has an `output-check` hook, its `params.checklist` is this same list. The hook reads only the agent's final message and compares it with the checklist, so any difference in wording can make the hook send the agent back for work it already did. The script also tells every agent to report each checklist item; your template makes that report concrete.

For a role with two or more steps, add the step line and the rule for the other step's items (`the other steps` when there are three):

```text
Output: <output path>
Step: <the step you did>
Checklist (write "not this step" for the items of the other step):
- Spec: <item>: done | not done (reason)
- Contract: <item>: done | not done (reason)
Open questions: <list, or none>
```

The playbooks of an execution harness need not repeat the spec format, the acceptance criteria rules or the test-first rules: every agent loads the method skill `<name>-sdd`, which holds them. Refer to "the spec format of your method skill" instead.

## The entry skill

The entry skill is the orchestrator: the main conversation runs it as the leader of the team. The script writes `.claude/skills/<name>/SKILL.md` with:
- `name`: `<name>`;
- `description`: `entry.description`;
- `argument-hint`: `entry.argumentHint`, when given;
- `hooks`: entries scoped to `entry`, if any.

There is no `disable-model-invocation`: the orchestrator starts when the user types `/<name>` and also from a plain request its description matches. A team that starts by accident stops at the task check or at the spec approval, before anything is built.

### Sections the script generates

The script appends the orchestrator's sections after the body. They bind the team: who works, when and in which order, where the results go, and what happens on failure. Never write them yourself, never translate them, and never repeat their content in a body:

| Section | Added to | What it holds |
|---|---|---|
| `## Team (generated by harness-kit)` | Every entry skill | The leader's role; a table of the agents with their model, steps and files; how agents run (started once with the Agent tool and continued with SendMessage for their own steps; side questions answered by the leader from the folder; research one-shot per angle; parallel build groups) |
| `## Task folder (generated by harness-kit)` | Execution entry skill | `<workDir>/<task>/`, every file with its writer and contents, the freezes, the `_v2` rule, no secrets, `.work/` not committed |
| `## Topic folder (generated by harness-kit)` | Planning entry skill | `<outputsDir>/<NN>-<topic>/`, every file, the decision index |
| `## Procedure (generated by harness-kit)` | Every entry skill | Execution: the task check, each step with its delegation, the spec approval gate, the freezes, acceptance tests first (with `tdd`), the build, the verification with its fix rounds, the report. Planning: the status check, the question framing with the `interview` questions, the research, the options and review rounds, the user decision, the record |
| `## When something fails (generated by harness-kit)` | Every entry skill | A table of situations (an agent that does not answer, usage limits, a spec not approved, a test not red, a changed frozen file, verification still failing, disagreement) and the response to each |
| `## Handoff format (generated by harness-kit)` | The end of the playbook of a planning harness's record role | The fixed shape of `handoff.md` |
| `## After the handoff (generated by harness-kit)` | The planning entry skill of a linked pair, at the end | Which command builds from the handoff |
| `## Plan handoff (generated by harness-kit)` | The execution entry skill of a linked pair, after the body and before the team section | How to find and choose the handoff in the task check |

The generated text names the files exactly (`.work/sdd/<task>/01_spec-writer_spec.md`), the helper script commands with the project's test commands, and the number of fix rounds. So never write a step list, folder rules, delegation rules, a retry rule or the approval gate in `entry.body`.

For a planning harness:
- The output format in each playbook ends the document with `## Decision rationale` and `## Open items`, except the handoff written by the record step, which follows the Handoff format section (its checklist covers the four handoff sections).
- The entry body has no interview questions and no handoff format.

### Entry body structure

The body covers only what the generated sections cannot: the domain.

1. **Purpose**: a heading and one line.
2. **Input**: the line `Topic: $ARGUMENTS` on its own line. Claude Code replaces `$ARGUMENTS` with what the user typed after `/<name>`. Follow it with "If the topic above is empty, use the <request> from this conversation; if there is none, ask the user <what> and wait for the answer." (A plain request starts the skill without arguments.)
3. Execution: **`## Task`**: what one task is (one feature, one review target, one piece, one question), how to name its folder, and how to split a request that bundles several. Planning: **`## Topic`**: what one topic is (one or two questions the user decides together) and how to name its folder.
4. Execution: **`## Spec approval`**: what to show the user at the approval gate besides the criteria and the open questions, and any domain choice made there (which findings to fix, the result file). Planning: **`## Decision`**: what to show besides the options.
5. **`## Final report`**: the domain parts of the report: which paths, which summary, which checks the user should run.

### Entry skill description

The description says what the orchestrator does, what to pass, and when to use it, because Claude also starts it from a plain request. Two or three sentences, ending with "Use it for" and a few typical requests (in the request language, quoted). Example: "Builds a feature spec-first and test-first: a spec with acceptance criteria you approve, a contract, acceptance tests that fail first, the implementation, and a check of every criterion. Use it for a feature or change that spans several files, such as 'add rate limiting to login' or 'build the members list'." `argumentHint` is a short placeholder such as `"[feature request]"`.

## No dynamic-context commands

Never put Claude Code dynamic-context commands in any body you write (agent, playbook or entry) or in `flow` text: neither an inline `` !`command` `` nor a fenced block opened with ```` ```! ````. Claude Code runs them as shell commands when the file loads, outside the preview the user approved and outside the `env-guard` check. `plan` rejects them (`BP_DYNAMIC_COMMAND`). If a step needs a command, describe it in words so the agent runs it with its tools.

## Description length limit

- Claude Code cuts a skill's description (together with `when_to_use`) at 1,536 characters, and the validator warns above that (`SKILL_DESCRIPTION_TOO_LONG`). For a playbook the generated prefix counts toward the limit.
- Aim for under 300 characters anyway: a description says when to use the skill, not how.
- A skill body over 500 lines also gives a warning (`SKILL_BODY_TOO_LONG`).

## Example playbook body (feature implementer)

````markdown
# Implementation playbook

## Procedure
1. Read the frozen spec, contract and acceptance tests note; run the acceptance tests through the helper script and see them fail.
2. For each piece of logic: write a unit test, see it fail, write the smallest code that passes, then refactor while green.
3. Run the acceptance tests after each module; stop at green, without extra features.
4. If an acceptance test looks wrong, do not change it: tell the leader which test, which criterion and why.
5. Write the notes.

## Checklist
- Acceptance tests pass
- Unit tests added first
- No acceptance test changed
- Notes written

## Output format
```markdown
# Build notes: <task>
## Changes
- <file>: <what changed and why>
## Unit tests
- <test>: <what it checks> (red, then green)
## Left to do
- <item, or none>
```

## Quality criteria
- Every change is needed by a criterion, and every new piece of logic has a unit test.
- The acceptance tests pass without being touched.

## Common mistakes
- Writing the code first and the unit test after it.
- Editing an acceptance test to make it pass.

## Completion report
```text
Output: <output path>
Checklist:
- Acceptance tests pass: done | not done (reason)
- Unit tests added first: done | not done (reason)
- No acceptance test changed: done | not done (reason)
- Notes written: done | not done (reason)
Open questions: <list, or none>
```
````
