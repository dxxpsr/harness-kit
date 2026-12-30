# harness-kit

[![version](https://img.shields.io/github/package-json/v/dxxpsr/harness-kit)](https://github.com/dxxpsr/harness-kit)
[![license: MIT](https://img.shields.io/badge/license-MIT-blue)](LICENSE)
[![Claude Code plugin](https://img.shields.io/badge/Claude%20Code-plugin-D97757)](https://code.claude.com/docs/en/plugins)
[![node >= 18.3](https://img.shields.io/badge/node-%3E%3D18.3-339933)](https://nodejs.org)

**English** | [한국어](README.ko.md)

A Claude Code plugin that builds a **harness** for your project: an orchestrator command and one AI agent per role, installed in `.claude/`, that work spec-first. Describe a goal, or let it suggest harnesses from the project: `/harness-kit:new` designs the harness, shows a preview of every file and installs it when you approve.

```text
set up a harness
# or
build me a harness
```

## Key features

- **Harness design**: from your goal, or from a scan of the project when you give none. harness-kit starts from one of five templates (below) or splits the roles from scratch. Each role gets an agent with its own tools and a playbook skill (procedure, checklist, output format, completion report). A model is proposed for each role (`opus` for judgment, `sonnet` for formulaic building and collecting); you can change it in the preview or keep every role on the main conversation's model.
- **Spec-driven development**: each acceptance criterion says who checks it: a test (`auto:`), the verifier (`review:`) or you (`user:`). The spec and the contract are frozen by hash; every `auto:` criterion gets an acceptance test that fails before the build, and a coverage check catches a missing one. Tests run one at a time under a lock, and fix rounds have a limit. The helper script `sdd.mjs` (`freeze`, `check`, `coverage`, `run`, `verify`, `docs`, `clean`, `worktree`) needs only Node.js. `clean` keeps process details out of the code and tests a task changed: comments say why in terms of the product, never name task files, question numbers or the task's history; only the acceptance tests keep their `[<task>]` tag and `AC-<n>` titles.
- **Docs kept current**: when a task passes its verification, the spec role brings the docs it made outdated up to date: the README, `docs/`, API references, a `CHANGELOG.md` entry when the project keeps one, and with `docsDir` a result doc per feature, `docs/feature/<group>/<feature>.md` (what it does now, its rules with the tests that check them, states, limits and code). You approve which docs a task touches together with the spec, and `sdd.mjs docs` rejects process details (`.work/` paths, `AC-<n>`, `_v2` files, `handoff.md`) in the lines the task added. The docs are committed; the notes stay local.
- **CLAUDE.md**: when a code project has no `CLAUDE.md` or `AGENTS.md`, the preview includes one with three sections, `Commands`, `Conventions` and `Gotchas`, each line with the file it comes from; you can take out any line, and the file is yours once written. After a task's report, the leader may propose a line for it, only when the same correction came up twice, you stated a standing rule, a failure would meet anyone new to the project, or a line is wrong now. Only the lines you choose are written, and a declined one is not proposed again.
- **Orchestration**: the leader starts each agent with the Agent tool and continues it with SendMessage, so the agent keeps its context. Work passes through numbered files in the task folder, revisions become `_v2` and `_v3`, and `00_input.md` keeps your words verbatim and the status a later run resumes from. Usage limits, missing files, a test lock held too long and a result that disagrees with the spec each have a set response.
- **Worktrees on request**: ask for one ("in a worktree") and `sdd.mjs worktree <task>` creates `.claude/worktrees/<task>/`, Claude Code's own place for worktrees, on a new branch from the last commit. The ignored files `.claude/worktrees/.worktreeinclude` lists are copied into it (or your root `.worktreeinclude`, when you have one instead); when the project has neither, the install preview proposes one with the files this project needs (each app's `.env`, local settings, certificates), chosen by name and never opened, and `.claude/worktrees/.gitignore` keeps the worktrees and the list out of git, so your root `.gitignore` is not changed. Code, tests and docs are written in the worktree and the checks run there (`--worktree <task>`), while the task notes stay in the project's `.work/`, so removing the worktree never deletes them. `protect-paths`, `auto-format` and `lint-feedback` cover the files in it. Committing, merging and removing it are left to you.
- **Planning and linked pairs**: the interview questions are in the preview, and the research runs one agent per angle in parallel. `handoff.md` always has four sections: confirmed decisions, tasks, open items and references. A linked execution harness finds the handoffs, asks which one when there are several, and reports a conflict as an open question instead of reopening a decision.
- **Code conventions**: a read-only analyst agent (Read and Glob only) reads the files a scan picked, never secret files, and returns architecture, code and working rules, each with its evidence files and a confidence (`high` or `medium`). A rule without evidence is dropped, `CLAUDE.md` wins where they differ, and `/harness-kit:check` reports a rule whose evidence file is gone.
- **Edit, check**: `/harness-kit:edit` adds, changes or removes roles, hooks and steps, links or unlinks harnesses, and analyzes the code again. Your hand edits are kept by a three-way merge shown in the preview, every replaced file is backed up with a `backup.json`, and changes are undone newest first. `/harness-kit:check` explains problems such as `FILE_MODIFIED` or a missing playbook, and changes nothing.
- **Korean or English**: the previews, results and errors follow the language you write in, and the harness files are written in it.

## How a harness works

Run the harness's command with a request, for example `/feature password reset API`, or just ask in plain words.

- **Your conversation leads.** `/<name>` is the orchestrator. It runs in your main conversation, which becomes the leader: it talks to you, hands each step to a role agent, waits for the agent's report and stops where you decide.
- **Role agents do the steps.** One agent per role, each following its playbook (procedure, checklist, output format) on its own model. Agents cannot talk to you or start other agents: everything passes through the leader and the task folder.
- **You decide at the gates.** Nothing is built before you approve the spec, and a planning harness records only the decision you make.
- **Every step is checked.** A role whose checklist is not done is sent back (`output-check`), dangerous commands wait for your yes (`bash-confirm`), frozen files are checked before the verification, and the verification checks every acceptance criterion.
- **Results go to the project, notes to `.work/`.** The code, tests or text are project files, and the docs a task made outdated are brought up to date when it passes (with a result doc per feature under `docs/feature/`). Their comments explain the product, never the task that wrote them (`sdd.mjs clean`). Each step also writes a numbered note to the task folder, which is not committed: research, options, specs and handoffs are the process; a finished note is never edited (a revision becomes `_v2`), and an unfinished task resumes where it stopped.

The installed harness works without harness-kit: anyone who clones the repository can run `/<name>` without the plugin.

### Implementation harness (`/feature`, kind: execution)

| Step | Who | What happens |
|---|---|---|
| Task check | leader | A one- or two-file fix is done directly; an unfinished task resumes; anything else gets a folder `.work/sdd/<task>/` with your request verbatim |
| Spec | spec writer | Numbered acceptance criteria and open questions. **You approve** or correct them before anything else happens |
| Contract | spec writer | The domain (terms, entities, rules that must always hold, states), each rule tied to an acceptance criterion, and the names the tests and the code share. The spec and the contract are frozen |
| Acceptance tests | QA engineer | One test per automatic criterion, each seen failing first; the coverage and `clean` checks pass, then the tests are frozen |
| Build | implementer | Unit tests first, until the acceptance tests pass, without changing them |
| Verification | QA engineer | Pass or fail per criterion, and `sdd.mjs clean` on the code and tests the task changed; failures go back to the build for up to 2 fix rounds, then the run stops and reports |
| Docs | spec writer | Only when no criterion failed: the docs the spec named, the result doc `docs/feature/<group>/<feature>.md` and the README or other docs the change made outdated, as they are now; checked by `sdd.mjs docs` |
| Report | leader | Each criterion with pass or fail, the commands run, what to check by hand, and the docs updated |
| Lessons | you | Only when a lesson qualifies: **you choose** which lines go into `CLAUDE.md` |

### Planning harness (`/domain-plan`, kind: planning)

| Step | Who | What happens |
|---|---|---|
| Questions | leader | Asks you the key questions and narrows the topic to one or two decisions, in a folder `.work/plan/<NN>-<topic>/` |
| Research | researcher | One agent per angle, all at once |
| Options and review | planner, reviewer | Two or three options with a recommendation, checked by the reviewer, up to 2 revision rounds |
| Decision | you | **You decide**, and your words are recorded verbatim. A recommendation never becomes a decision on its own |
| Record | planner | `handoff.md` with the decisions, the tasks and the open items, plus a line in `.work/plan/decisions.md` |

Paired with an execution harness (for example `/blog-plan` and `/blog`), `/blog` starts its spec from that `handoff.md`. A planning harness commits nothing: its decisions are process, and once they are built the execution harness's result docs describe them. When the execution harness has result docs, each topic's research and options start from them.

### Verification harness (`/change-review`, kind: execution)

| Step | Who | What happens |
|---|---|---|
| Task check | leader | As in the implementation harness: a folder `.work/sdd/<task>/` with your request verbatim |
| Change analysis | change analyst | Maps the changes you name (a branch, a commit range, a pull request or files) and their risk areas |
| Review | reviewer | Writes each finding as an acceptance criterion. **You choose** which to fix by approving the list, which is then frozen |
| Regression tests | QA engineer | One test per chosen finding, each seen failing first; the coverage and `clean` checks pass, then the tests are frozen |
| Fix | fixer | Unit tests first, until the regression tests pass, without changing them |
| Verification | QA engineer | Pass or fail per finding, and `sdd.mjs clean` on the code and tests the task changed; up to 2 fix rounds, then the run stops and reports |
| Docs | reviewer | Only when no finding failed: the docs the spec named that the fixes made outdated, if any |
| Report | leader | Each finding with pass or fail, the commands run, what to check by hand, and the docs updated |
| Lessons | you | As in the implementation harness |

## Install

```text
/plugin marketplace add dxxpsr/harness-kit
/plugin install harness-kit@harness-kit
```

## Update

```bash
claude plugin update harness-kit@harness-kit
```

Inside Claude Code: `/plugin`, the Installed tab, Update now. Then restart Claude Code to load the new version.

A harness you installed earlier keeps the text it was generated with. To bring it up to date, ask `/harness-kit:edit`, for example "apply the new generated text to my feature harness". The preview shows harness-kit's own text as `[update]`. Your own edits outside the generated sections are kept, and every file it replaces is backed up first. Playbooks are your own design, so an update never rewrites them; if you want one changed, ask for it.

## Usage

| Command | What it does |
|---|---|
| `/harness-kit:new [goal]` | Designs a harness, shows the preview, and installs it after you approve |
| `/harness-kit:edit [change]` | Changes, links, removes or restores an installed harness, or changes the `.env` protection level |
| `/harness-kit:check` | Checks the installed harnesses and explains any problem; changes nothing |

```text
/harness-kit:new build me a feature development harness
/feature password reset API
```

```text
/harness-kit:edit
# or
change my harness
```

Every edit first copies the files it replaces or deletes to `.claude/harness-kit/backups/`; say "undo the last change" to put them back.

```text
/harness-kit:check
# or
check my harness
```

## File layout

```text
.claude/
├── agents/<name>-<role>.md                  # one agent per role
├── skills/<name>/SKILL.md                   # the orchestrator command /<name>
├── skills/<name>-<role>-playbook/SKILL.md   # one playbook per role, hidden from the / menu
├── skills/<name>-conventions/SKILL.md       # the project's code conventions with their evidence (code projects)
├── skills/<name>-sdd/                       # the spec-first method and its helper script (execution harnesses)
├── hooks/harness-kit/*.mjs                  # hook scripts, shared by every harness
├── settings.json                            # .env protection added; existing content kept
├── worktrees/<task>/                        # the git worktree of a task, only when you ask for one, kept out of git by its own .gitignore
└── harness-kit/                             # install records, and backups/ of every edit
docs/feature/<group>/<feature>.md            # result docs: what finished features do now, committed (docsDir)
.work/                                       # process notes, kept out of commits by .work/.gitignore
├── sdd/<task>/                              # one folder per task (execution harnesses)
└── plan/<NN>-<topic>/                       # one folder per topic, decision index .work/plan/decisions.md (planning harnesses)
```

## Hook recipes

| Recipe | What it does |
|---|---|
| `env-guard` | Asks before a Bash command that mentions a secret env file (project-wide, part of the `.env` protection) |
| `output-check` | Sends a role back to work when its checklist is not done |
| `bash-confirm` | Asks before dangerous commands such as recursive deletes, git history rewrites, pushes, publishing and deploys |
| `auto-format` | Formats written files with the project's own formatter (Prettier, Biome, Black, Ruff, gofmt, rustfmt) |
| `lint-feedback` | Lints written files with the project's own linter (ESLint, Biome, Ruff) and has the role fix the problems |
| `protect-paths` | Asks before a role edits a lockfile, a migration or a path you name |

"Asks" means Claude Code shows you a confirmation first, also in bypass mode (`--dangerously-skip-permissions`). Yes is preselected, so read the command before you press Enter. The dialog may name `settings.json`, but a role's hooks are in its agent file, `.claude/agents/<harness>-<role>.md`; change or remove them with `/harness-kit:edit`. To turn every hook off for yourself, add `"disableAllHooks": true` to `.claude/settings.local.json`; the `.env` read-deny rules stay.

## Templates

| Template | Command | Kind | What the harness does |
|---|---|---|---|
| `feature-development` | `/feature` | execution | Writes a spec you approve, failing acceptance tests first, the code, and a verification of every criterion |
| `code-review` | `/change-review` | execution | Reviews changes by severity and fixes only the findings you choose, each proven by a failing test first |
| `domain-planning` | `/domain-plan` | planning | Researches a topic, writes options a reviewer checks, and records your decision as a handoff |
| `content-production` | `/content` | execution | Writes a brief you approve, a draft, the edited final text, and a check against the brief |
| `research` | `/research` | execution | Frames the question with you, cross-checks web sources, and writes a cited report it checks |

## License

MIT. See [LICENSE](LICENSE).
