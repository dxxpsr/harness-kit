# harness-kit

[![version](https://img.shields.io/github/package-json/v/dxxpsr/harness-kit)](https://github.com/dxxpsr/harness-kit)
[![license: MIT](https://img.shields.io/badge/license-MIT-blue)](LICENSE)
[![Claude Code plugin](https://img.shields.io/badge/Claude%20Code-plugin-D97757)](https://code.claude.com/docs/en/plugins)
[![node >= 18.3](https://img.shields.io/badge/node-%3E%3D18.3-339933)](https://nodejs.org)

**English** | [한국어](README.ko.md)

A Claude Code plugin that turns a goal in plain language into a **harness**: a project-scoped AI work team (role agents, their playbooks and an entry command) installed in your project's `.claude/` folder after you approve an exact preview.

```text
set up a harness team
# or
set up an agent team
```

## Key features

- **A team from a goal**: one agent per role, each with a playbook skill (procedure, checklist, output format), run in order by an entry command such as `/feature`. Without a goal, harness-kit looks at the project and suggests teams.
- **Planning teams**: a planning harness interviews you, writes the domain analysis, spec, design and work plan, and ends with `handoff.md`. Paired with an execution harness (for example `/blog-plan` and `/blog`), the execution team builds from that handoff.
- **Fits your code**: in a code project, a read-only agent learns the project's conventions, each rule with the files it is based on.
- **Safe by design**: nothing is written until you approve the preview, hooks come only from vetted recipes, `.env` files are protected, and a failed install is rolled back.
- **Change it later**: `/harness-kit:edit` changes, links or removes a harness, keeps the edits you made by hand, backs up every file it replaces, and can undo a change.
- **Korean or English**: write in Korean and the previews, results and errors are in Korean.

The installed harness works without harness-kit: teammates who clone the repository can run `/<name>` without the plugin.

## Install

```text
/plugin marketplace add dxxpsr/harness-kit
/plugin install harness-kit@harness-kit
```

## Update

```bash
claude plugin update harness-kit@harness-kit
```

Inside Claude Code: `/plugin`, the Installed tab, Update now.

## Usage

| Command | What it does |
|---|---|
| `/harness-kit:new [goal]` | Designs a harness, shows the preview, and installs it after you approve |
| `/harness-kit:edit [change]` | Changes, links, removes or restores an installed harness, or changes the `.env` protection level |
| `/harness-kit:check` | Checks the installed harnesses and explains any problem; changes nothing |

```text
/harness-kit:new build me a feature development team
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
├── skills/<name>/SKILL.md                   # the entry command /<name>
├── skills/<name>-<role>-playbook/SKILL.md   # one playbook per role, hidden from the / menu
├── hooks/harness-kit/*.mjs                  # hook scripts, shared by every harness
├── settings.json                            # .env protection added; existing content kept
└── harness-kit/                             # install records
work/<name>/<topic>/                         # files the roles hand to each other (docs/<name>/ for planning teams)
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

"Asks" means Claude Code shows you a confirmation first. To turn every hook off for yourself, add `"disableAllHooks": true` to `.claude/settings.local.json`; the `.env` read-deny rules stay.

## .env protection

Installed once per project: `permissions.deny` rules that stop Claude from reading `.env`, `.env.*` and `.envrc` (`.env.example` stays readable), plus the `env-guard` hook. `/harness-kit:edit` changes the level: `full`, `deny-only` (rules without the hook) or `off`. Claude Code's optional sandbox can also block programs that open these files themselves; see https://code.claude.com/docs/en/sandboxing.

## Templates

| Template | Command | Kind | What the team does |
|---|---|---|---|
| `code-review` | `/change-review` | execution | Reviews changes by severity and fixes only the findings you choose |
| `domain-planning` | `/domain-plan` | planning | Interviews you, then writes the domain analysis, spec, design, work plan and handoff |
| `content-production` | `/content` | execution | Writes an outline you confirm, a draft, and the edited final text |
| `research` | `/research` | execution | Collects and cross-checks web sources, then writes a cited report |

## License

MIT. See [LICENSE](LICENSE).
