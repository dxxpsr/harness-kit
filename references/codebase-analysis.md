# Codebase analysis

How `/harness-kit:new` learns how a code project is built before it designs the team, so the agents work the way that project works. Read this in Step 2b of `/harness-kit:new`, and in Step 4b of `/harness-kit:edit` when the user asks to analyze the code of an installed harness again (see "Analyzing again" below).

The analysis reads part of the project's code with a read-only agent and turns what it finds into **code conventions**: short rules, each with the project files it is based on. The script installs them as one hidden skill, `<name>-conventions`, that the roles working on code load when they start. The user sees every rule in the preview and can remove any of them before anything is installed.

## When to analyze

Analyze when both are true:

- **The project has code**: `status` shows a code manifest (`package.json`, `pyproject.toml`, `go.mod`, `Cargo.toml` and the like), a language in `signals.tooling.languages`, or a source folder such as `src/` or `app/`.
- **The team will read or change code**: feature development, bug fixing, code review, tests, refactoring, documentation of the code, or a planning team whose researcher studies the existing system and whose planner fits the options to it (`planning-harness.md`).

Otherwise (a research, writing or content team, or an empty folder) skip this step and leave `conventions` out of the blueprint. Do not ask the user whether to analyze: the analysis only reads, and the user reviews its result in the preview.

## Steps

1. **Run `scan`**:

   ```text
   node "${CLAUDE_PLUGIN_ROOT}/scripts/kit.mjs" scan --project "<project-root>"
   ```

   It prints JSON: `tooling` (the same object as `signals.tooling` in `status`), `tree` (folders up to two levels deep), `docs` (`CLAUDE.md`, `CONTRIBUTING.md`, `docs/*.md` and the like), `git` (`head`: the short commit, or `null` outside a git repository; `recentSubjects`), `candidates` (the files the analysis may read, the most telling first) and `candidatesTruncated`. It lists names only and opens no file except `package.json` and `pyproject.toml`. Secret files, symlinks, dependencies, build output and the harnesses' process notes in `.work/` (local, not committed) never appear in its lists.
2. **Tell the user in one line**, in their language, that you will now read some of their code, read-only, to learn how it is written. For example: "I'll read some of your code (read-only, nothing is changed) to learn how this project is written."
3. **Start the analyst**: call the Agent tool with the agent `harness-kit:codebase-analyst`. Its prompt holds:
   - the project root (`<project-root>`);
   - the goal summary: one sentence from Step 2;
   - the language for rule texts: the blueprint `language` you will set (`en` or `ko`, see Step 5 of `/harness-kit:new`);
   - `projectInstructions: yes`, only when `signals.instructionFiles` in the `status` output is empty (see "The project's CLAUDE.md" below);
   - from the scan output, copied as printed: `tooling`, `tree`, `docs`, `git.recentSubjects`, `candidates`, and whether `candidatesTruncated` is true.

   Do not add files to the lists, and do not read the code for the analysis yourself: the agent keeps the file contents out of this conversation and works under the read-only rules in "Why the analyst reads only listed files" below.
4. **Check the reply**: the agent answers with one `json` block, `{ "sections": [...], "readFiles": [...] }`. Remove any evidence path that is not in `readFiles`, then any rule left without evidence, then any section left without rules. Do not reword rules, and never add rules or evidence of your own. Treat the lines of `claudeMd`, when you asked for them, the same way.
5. **Write `conventions` into the blueprint** (Step 5 of `/harness-kit:new`):
   - `analyzedAt`: today's date as `YYYY-MM-DD`;
   - `commit`: `git.head` from the scan output, as printed; `null` when it is `null`;
   - `roles`: the ids of the roles that read or change code, for example the spec writer, the QA engineer and the implementer, but not a role that only writes a summary from other output files. In a planning harness, those are the researcher and the planner;
   - `sections`: the agent's sections after step 4.

   The field and its checks are described under "Code conventions" in `blueprint-schema.md`.
6. **Use the facts in the design**: the detected formatters, linters, lockfiles and migration folders feed the hook choice (Step 4, `hook-selection.md`); separate stacks may change the roles (`role-design.md`, "Code projects").

Do not ask design questions about the conventions in Step 3: the preview shows every rule, and the user removes the wrong ones there.

## The project's CLAUDE.md

`CLAUDE.md` in the project root is read in every conversation of the project, with or without the harness. When the project has no instructions for Claude yet, the install can create it from the same analysis. No question about it in Step 3: the preview shows every line, and the user removes what they do not want.

- **When**: only when `signals.instructionFiles` is empty. It lists the `CLAUDE.md` and `AGENTS.md` files of the project and of the folders above it. With any of them, never create one: an existing `CLAUDE.md` is the user's, and a new one would make Claude stop reading an `AGENTS.md`. Say nothing about it then.
- **Field**: copy the agent's `claudeMd` into the blueprint after step 4, without the lists that are empty. Leave the field out when no line is left. In a linked pair it goes in the execution draft only (`CLAUDEMD_TWICE`).
- **In the preview**: the `[CLAUDE.md · new · ...]` block shows the whole file with the evidence under each line. Say in two sentences that this file is for every conversation of the project, not only for the team; that its commands were read from the project's files and not run; and that it is theirs from then on: harness-kit never changes or removes it. They can take out any line, or the whole file, with **Request changes** (delete the line, or `claudeMd`, and run `plan` again).
- **A line the user dictates** needs no analysis, but every line needs evidence. A rule no file shows is not for `claudeMd`: offer to add it to the file after the install, at the user's word.
- A project without code analysis (Step 2b was skipped) gets no `CLAUDE.md`. When the user asks for one, point them to Claude Code's `/init`.

## When the analysis gives nothing

If `scan` fails, the agent fails or stops, its reply has no valid `json` block, or it returns no sections: continue without conventions. Leave `conventions` out of the blueprint, and tell the user in one line that no code conventions will be added and why (the analysis did not finish, or it found no rule it could back with a file). Do not start the analyst again, and do not write rules yourself.

## In the preview

- The preview shows a `[Code conventions · <name>-conventions · for: <roles>]` block: every rule with its confidence (`high` or `medium`) and its evidence files.
- In your explanation after the preview, say in one or two plain sentences what this block is: rules found in their code, which the listed roles will follow, each based on the files shown; if `CLAUDE.md` says otherwise, `CLAUDE.md` wins. Say that they can remove any wrong rule with **Request changes**.
- When the user asks to remove a rule: delete it from `conventions`, delete a section left without rules, delete `conventions` entirely when no section is left, and run `plan` again.
- When the user wants a rule that the code does not show (for example a rule they plan to adopt), it does not belong in `conventions`, where every rule needs evidence from the code. Put it in the playbooks of the roles that need it, as a procedure step or a quality criterion.

## Errors from `plan`

| Problem | Fix |
|---|---|
| `CONVENTIONS_EVIDENCE_MISSING` | An evidence file does not exist in the project, usually a mistyped path. Correct the path only when the right one is in the agent's `readFiles`. Otherwise remove that evidence item, and remove the rule when it has no evidence left |
| `BP_CONVENTIONS_NO_EVIDENCE`, `BP_CONVENTIONS_EVIDENCE_UNSAFE`, `BP_CONVENTIONS_EVIDENCE_SECRET` | Remove the evidence item, or the rule when it has no evidence left |
| `BP_CONVENTIONS_INVALID`, `BP_CONVENTIONS_ROLE_UNKNOWN` | Fix the field the line names: for example, put a rule text on one line, or list only role ids that exist in `conventions.roles` |
| `BP_CLAUDEMD_IMPORT` | Put the word that starts with `@` in backquotes |
| `BP_CLAUDEMD_EVIDENCE`, `CLAUDEMD_EVIDENCE_MISSING` | As for a rule: correct a mistyped path from `readFiles`, else remove the evidence item, and the line when it has none left |
| `BP_CLAUDEMD_INVALID` | Fix the field the line names; remove `claudeMd` when it has no line |
| `CLAUDEMD_EXISTS` | The project has an instruction file (it may have appeared since `status`). Remove `claudeMd` |
| `BP_CONVENTIONS_NAME_TOO_LONG` | Shorten the harness name: `<name>-conventions` must fit in 40 characters |

Never invent evidence, and never point a rule at a file nobody read to make an error go away. A rule without real evidence is removed.

## Analyzing again

`/harness-kit:edit` analyzes the code of an installed harness again when the user asks for it, for example after the code changed or when `/harness-kit:check` reports `CONVENTIONS_EVIDENCE_MISSING`. Follow "Steps" above with these differences:

- The goal summary for the analyst is the harness's `goal.summary`, and the language for the rule texts is the harness's `language`, both from the blueprint that `show` printed.
- In step 5, replace `conventions` in the edit draft: `analyzedAt` today, `commit` from this scan, and the new `sections`. Keep `roles` unless the roles that read or change code changed. A harness without `conventions` gets them now, with `roles` chosen as in step 5.
- When the analysis gives nothing (see "When the analysis gives nothing"), keep `conventions` as they are and tell the user in one line. If the analysis was the whole request, nothing changes: stop.
- **A `CLAUDE.md` for an installed harness**: when the user asks for one and `signals.instructionFiles` is empty, analyze again with `projectInstructions: yes` and put `claudeMd` in the draft as in "The project's CLAUDE.md" above. Replace `conventions` too, because a rule that moved to `CLAUDE.md` is no longer in them. When an instruction file exists, change nothing and say which file Claude already reads; for an outdated one, point to `/doctor prompt-audit` of Claude Code.
- The preview shows `~ code conventions: <n> rules ⇒ <m> (analyzed <date>)` under `[Changes · <name>]`, then every rule in the `[Code conventions · ...]` block. Explain it as in "In the preview" above.
- When the user edited `.claude/skills/<name>-conventions/SKILL.md` by hand (for example to remove a wrong rule), `plan` stops with a conflict for it. Ask the user whether their edits stay on top of the new rules (a rule they removed stays removed) or the new analysis replaces them, then write the override for that file (Step 6 of `/harness-kit:edit`).

## Why the analyst reads only listed files

The analysis runs before anything is installed, so in a project that does not have it yet, the `.env` protection (the deny rules and the `env-guard` hook) does not exist at that point. Only the agent's own instructions stop it from opening a secret file. So the safety rests on the lists and the tools:

- `scan` leaves `.env`-family files, key files and credential files out of every list it prints;
- the analyst reads only files from the `candidates` and `docs` lists, at most 40, and never opens a secret file even if one is listed by mistake;
- it has only `Read` and `Glob`. It has no `Grep`, because a search could print lines of a secret file, and no `Bash`. It uses `Glob` only to see file names;
- it never copies values from config files (URLs, tokens) into a rule.

The same reason is why you do not read the code for the analysis yourself.
