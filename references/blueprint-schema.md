# Blueprint schema

The blueprint is the only thing you write for a harness. It is a JSON file; `kit.mjs` validates it, renders every file from it, shows the preview, and installs. Read this before Step 5 of `/harness-kit:new`, together with `writing-agents.md` and `writing-skills.md` (agent, playbook and entry bodies).

You write only text and choices. The script builds all frontmatter, hook configuration, `settings.json` entries, file paths and records. Never add fields to get around that.

## Draft path

- Write the blueprint with the Write tool to `<project-root>/.claude/harness-kit/drafts/<name>.blueprint.json`, where `<name>` is the harness `name` below.
- This draft is the only file under `.claude/` you may create or change yourself. Overwrite it for each revision.
- Pass its absolute path to `plan` and `apply`. A successful `apply` deletes it; on cancel, delete it yourself.

## Fields

Every field below is required unless marked optional. An empty or missing required string gives `BP_FIELD_MISSING`.

| Field | Type | What to put | Rule (error or warning code) |
|---|---|---|---|
| `schemaVersion` | number | `1` | Must be `1` (`BP_SCHEMA_VERSION`) |
| `name` | string | Harness name; also the entry command `/<name>` | Lowercase letters, digits, hyphens; 2-40 characters (`BP_NAME_INVALID`). See "Name derivation" |
| `kind` | string | `"execution"` | `"planning"` is `NOT_SUPPORTED_YET` in this version; anything else is `BP_KIND_INVALID` |
| `language` | string | `"ko"` or `"en"`: the language of the bodies you write | `BP_LANGUAGE_INVALID` otherwise |
| `goal.request` | string | The user's original request, verbatim, in their language | It is stored in the harness record, which is committed |
| `goal.summary` | string | One sentence: the refined goal | |
| `workDir` | string | Where run outputs go. Default `work/<name>` | Relative path inside the project: no leading `/`, no `..`, no backslash, no drive letter (`BP_WORKDIR_UNSAFE`) |
| `roles` | array | 3-5 roles (see `role-design.md`) | Empty: `BP_ROLES_EMPTY`. More than 5: warning `BP_ROLES_MANY`. More than 8: `BP_ROLES_TOO_MANY` |
| `roles[].id` | string | Short job name: `planner`, `writer`, `reviewer` | Same pattern as `name` (`BP_ROLE_ID_INVALID`); unique (`BP_ROLE_ID_DUPLICATE`); `<name>-<id>-playbook` must be 40 characters or fewer (`BP_AGENT_NAME_TOO_LONG`) |
| `roles[].title` | string | Display name in the request language | Kept in the record |
| `roles[].description` | string | The agent's description: what it does and which workflow uses it | See `writing-agents.md` |
| `roles[].responsibility` | string | One line; shown in the preview's `[Roles]` list | |
| `roles[].tools` | string[] | Minimal tool list (see `role-design.md`) | Non-empty array of strings (`BP_TOOLS_INVALID`). Unknown names warn (`BP_TOOL_UNKNOWN`). Known: `Read`, `Write`, `Edit`, `Glob`, `Grep`, `Bash`, `WebSearch`, `WebFetch`, `NotebookEdit`, `Agent`, `Skill`, `TodoWrite`, `AskUserQuestion`, and `mcp__*` |
| `roles[].body` | string | Agent body (markdown) | See `writing-agents.md`. No dynamic-context commands (`BP_DYNAMIC_COMMAND`, see `writing-skills.md`) |
| `roles[].playbook.description` | string | What procedure the playbook holds and when the agent follows it | See `writing-skills.md` |
| `roles[].playbook.body` | string | Playbook body (markdown) | See `writing-skills.md`. No dynamic-context commands (`BP_DYNAMIC_COMMAND`) |
| `flow` | array | One step per output file, in run order | Empty: `BP_FIELD_MISSING`. A role missing from `flow` is never called (warning `BP_ROLE_NOT_IN_FLOW`) |
| `flow[].step` | number | `1`, `2`, `3`, ... matching the array order | Must equal the position in the array, starting at 1 (`BP_FLOW_STEP_INVALID`) |
| `flow[].role` | string | A role `id` | Must exist in `roles` (`BP_FLOW_ROLE_UNKNOWN`) |
| `flow[].input` | string | Plain words: `the topic the user gave` for the first step, otherwise the earlier output file name (`outline.md`) | Printed into the entry skill body, so no dynamic-context commands (`BP_DYNAMIC_COMMAND`) |
| `flow[].output` | string | Output file name, created under `<workDir>/<topic>/` (`draft.md`) | Relative, no `..` (`BP_FLOW_OUTPUT_UNSAFE`). The step's role needs `Write` in its tools to create it (warning `BP_ROLE_CANNOT_WRITE`) |
| `entry.description` | string | What `/<name>` does and what to pass; shown in the `/` menu | See `writing-skills.md` |
| `entry.argumentHint` | string (optional) | Placeholder shown after the command, e.g. `"[topic]"` | If present, a non-empty string (`BP_FIELD_MISSING`); leave the field out otherwise |
| `entry.body` | string | Entry skill body: coordination rules and user checkpoints (not the step list) | See `writing-skills.md`. No dynamic-context commands (`BP_DYNAMIC_COMMAND`) |
| `hooks` | array | Harness-owned hooks; `[]` if none | At most 3 (`BP_HOOKS_TOO_MANY`). See `hook-selection.md` |
| `hooks[].recipe` | string | `"output-check"` | Unknown recipe: `BP_HOOK_RECIPE_UNKNOWN` |
| `hooks[].scope` | string | `"role:<id>"` (or `"entry"`) | Must name a defined role, and the recipe must allow the scope (`BP_HOOK_SCOPE_INVALID`) |
| `hooks[].params` | object | output-check: `{ "checklist": [ ... ] }` with 1-10 non-empty strings copied from that role's playbook checklist | `HOOK_PARAM_MISSING`, `HOOK_PARAM_TYPE` |
| `projectBaseline.envProtection` | boolean | `true` | `false` only when the user explicitly turns protection off |
| `projectBaseline.envExceptions` | string[] | `[".env.example"]`; `[]` is allowed | Only template files with no real values: each name starts with `.env`, uses only letters, digits, `.`, `_`, `-`, and ends with `.example`, `.sample`, `.template` or `.dist` (any case) (`BP_ENV_EXCEPTION_INVALID`). At most 10 (`BP_ENV_EXCEPTIONS_TOO_MANY`). `.env`, `.envrc`, `.env.local` and the like are always rejected |
| `conventions`, `links`, `sharedSkills` | (optional) | Leave them out | Any non-empty value is `NOT_SUPPORTED_YET` in this version |

`plan` reports every problem at once as `[error] CODE (path): message` or `[warning] CODE (path): message`. The `path` names the blueprint field to fix.

## Name derivation

- **Harness `name`**: the domain or deliverable as a short English noun in kebab-case, ideally one or two words, because the user types it as `/<name>`: `blog`, `newsletter`, `api-docs`, `market-research`. Translate or romanize a non-English request (a Korean request about blog posts still gives `blog`).
- **The name must be free.** Check the `status` output: it must not be the name of an installed harness (`harnesses`), an existing skill or agent in `.claude/` (`skills`, `agents`: compare both the file names and the `name` values), an existing command file (`commands.project`, `commands.personal`; the new skill would replace that command, and `plan` reports `NAME_COLLISION`), or a personal skill (`personalSkills`; a personal skill with the same name would hide the entry command, and `plan` reports `ENTRY_SHADOWED`). Also avoid Claude Code's built-in command names such as `help`, `init`, `review`, `status`, `agents` or `config`. If the obvious name is taken, add a qualifier: `blog-team`, `blog-ko`.
- **Role `id`**: the job in one English word or short kebab-case: `planner`, `researcher`, `writer`, `editor`, `reviewer`, `fixer`. Do not repeat the harness name; the script adds it.
- **Derived names** (built by the script): agent `<name>-<id>` (`blog-editor`), playbook skill `<name>-<id>-playbook` (`blog-editor-playbook`), entry skill `<name>`. Because the playbook name has a 40-character limit, the harness name and the role id together may have at most 30 characters.
- **`workDir`**: `work/<name>` unless the user asked for another folder.
- **Output file names**: short kebab-case names for the artifact: `outline.md`, `draft.md`, `final.md`, `findings.md`, `review.md`.

## What gets generated

For the example below, `plan` lists these files (the preview shows each with its status):

| File | Built from |
|---|---|
| `.claude/agents/blog-<id>.md` (one per role) | `roles[].description`, `tools`, `body`, plus hooks scoped to `role:<id>` and the appended `## Procedure` section |
| `.claude/skills/blog-<id>-playbook/SKILL.md` (one per role) | `roles[].playbook`, with the description prefix `Playbook for the blog-<id> agent only. ` and `user-invocable: false` |
| `.claude/skills/blog/SKILL.md` | `entry`, with `disable-model-invocation: true` and the appended `## Workflow (generated by harness-kit)` section built from `flow` |
| `.claude/hooks/harness-kit/env-guard.mjs` and additions to `.claude/settings.json` | `projectBaseline` (project protection, shared by all harnesses) |
| `.claude/harness-kit/blog.json`, `.claude/harness-kit/_project.json` | Install records (the blueprint, owned files and their hashes) |

## Complete example (blog)

A valid execution harness for the request "write blog posts by splitting the work into roles, from planning through proofreading". Copy its shape, not its wording: write bodies for the user's actual goal, in the user's language, and set `language` to match.

```json
{
  "schemaVersion": 1,
  "name": "blog",
  "kind": "execution",
  "language": "en",
  "goal": {
    "request": "I want to write blog posts by splitting the work into roles, from planning through proofreading, instead of handling everything myself",
    "summary": "A blog production harness that takes a topic and produces an outline, a draft and a proofread final version in order"
  },
  "workDir": "work/blog",
  "roles": [
    {
      "id": "planner",
      "title": "Planner",
      "description": "Researches a blog topic and writes the post outline (outline.md). Used as the first step of the /blog workflow.",
      "responsibility": "Topic research and the outline (outline.md)",
      "tools": [
        "Read",
        "Write",
        "WebSearch"
      ],
      "body": "# Planner\n\nYou are the planner of the blog team. You turn a topic into an outline the writer can draft from without guessing.\n\n## Responsibility\n- Settle the audience, the key message and the section structure.\n- Back every key claim in the outline with a source.\n\n## Input\n- The topic and the output path, both given by the /blog workflow.\n\n## Output\n- Exactly one file: the outline.md path you were given.\n\n## What you do not do\n- Do not write the post body; that is the writer's job.\n- Do not create or change any other file, and never open .env files.\n- You cannot ask the user. If something only the user can decide is unclear, list it under Open questions.\n\n## Completion report\nEnd with the output path, one line per checklist item (done, or not done with the reason), and Open questions (or \"none\").\n",
      "playbook": {
        "description": "Steps and checklist for turning a blog topic into outline.md.",
        "body": "# Outline playbook\n\n## Procedure\n1. Restate the topic in one sentence and name the target audience.\n2. Search for 3-5 reliable sources and note the key facts with their links.\n3. Decide the key message: the one thing the reader should take away.\n4. Plan 4-7 sections, each with a heading and 2-3 bullet points.\n5. Write outline.md using the output format below.\n\n## Checklist\n- Audience stated\n- Key message stated\n- Every section has bullet points\n- Sources listed\n\n## Output format\n```markdown\n# <working title>\nAudience: <who>\nKey message: <one sentence>\n\n## <section heading>\n- <point>\n\n## Sources\n- <title>: <link>\n```\n\n## Quality criteria\n- A writer could draft every section from the bullets alone.\n- Every factual bullet can be traced to a listed source.\n\n## Common mistakes\n- Sections that repeat each other.\n- Writing paragraphs of body text instead of bullets.\n\n## Completion report\n```text\nOutput: <output path>\nChecklist:\n- Audience stated: done | not done (reason)\n- Key message stated: done | not done (reason)\n- Every section has bullet points: done | not done (reason)\n- Sources listed: done | not done (reason)\nOpen questions: <list, or none>\n```\n"
      }
    },
    {
      "id": "writer",
      "title": "Writer",
      "description": "Writes the blog draft (draft.md) from the outline. Used as the second step of the /blog workflow.",
      "responsibility": "The draft (draft.md) written from the outline",
      "tools": [
        "Read",
        "Write"
      ],
      "body": "# Writer\n\nYou are the writer of the blog team. You turn the planner's outline into a readable draft.\n\n## Responsibility\n- Cover every section of the outline, in its order, for its audience.\n- Keep the key message visible in the introduction and the conclusion.\n\n## Input\n- The outline.md path and the output path, both given by the /blog workflow.\n\n## Output\n- Exactly one file: the draft.md path you were given.\n\n## What you do not do\n- Do not change outline.md, and do not add facts that are not in its sources.\n- Do not proofread for publication; that is the editor's job.\n- Never open .env files. You cannot ask the user; list open questions in your report.\n\n## Completion report\nEnd with the output path, one line per checklist item (done, or not done with the reason), and Open questions (or \"none\").\n",
      "playbook": {
        "description": "Steps and checklist for writing draft.md from outline.md.",
        "body": "# Drafting playbook\n\n## Procedure\n1. Read outline.md and note the audience and the key message.\n2. Write each section in outline order, turning each bullet into prose.\n3. Write an introduction that states the key message and a conclusion that repeats it.\n4. Save the result to draft.md.\n\n## Checklist\n- Every outline section covered\n- Introduction states the key message\n- Conclusion written\n\n## Output format\nA markdown document: a title (# heading), the introduction, one ## heading per outline section, and the conclusion.\n\n## Quality criteria\n- Sentences a reader in the stated audience understands on the first read.\n- No claim that is missing from the outline's sources.\n\n## Common mistakes\n- Skipping a section that looked minor.\n- Copying the outline bullets instead of writing prose.\n\n## Completion report\n```text\nOutput: <output path>\nChecklist:\n- Every outline section covered: done | not done (reason)\n- Introduction states the key message: done | not done (reason)\n- Conclusion written: done | not done (reason)\nOpen questions: <list, or none>\n```\n"
      }
    },
    {
      "id": "editor",
      "title": "Editor",
      "description": "Proofreads the blog draft and writes the final version (final.md) with a publishing checklist. Used as the last step of the /blog workflow.",
      "responsibility": "Proofreading and the final version (final.md)",
      "tools": [
        "Read",
        "Write",
        "WebSearch"
      ],
      "body": "# Editor\n\nYou are the editor of the blog team. You review the writer's draft independently and produce the version that gets published.\n\n## Responsibility\n- Correct spelling, grammar and style.\n- Check every factual claim and fix or remove what you cannot confirm.\n- Add a publishing checklist at the end of the final version.\n\n## Input\n- The draft.md path and the output path, both given by the /blog workflow.\n\n## Output\n- Exactly one file: the final.md path you were given. Leave draft.md unchanged.\n\n## What you do not do\n- Do not change the structure or the key message; if they are wrong, say so under Open questions.\n- Never open .env files. You cannot ask the user; list open questions in your report.\n\n## Completion report\nEnd with the output path, one line per checklist item (done, or not done with the reason), and Open questions (or \"none\").\n",
      "playbook": {
        "description": "Steps and checklist for proofreading draft.md into final.md.",
        "body": "# Proofreading playbook\n\n## Procedure\n1. Read draft.md from start to end once without editing.\n2. Correct spelling, grammar and awkward sentences.\n3. List every factual claim, check each one with a search, and fix or remove claims you cannot confirm.\n4. Save the corrected text to final.md.\n5. Append a \"Publishing checklist\" section: title, summary line, tags, and any image credits needed.\n\n## Checklist\n- Spelling corrected\n- Facts checked\n- Publishing checklist written\n\n## Output format\nThe corrected post, followed by:\n```markdown\n## Publishing checklist\n- Title: <final title>\n- Summary: <one line>\n- Tags: <tags>\n- Image credits: <list, or none>\n```\n\n## Quality criteria\n- No spelling or grammar errors left.\n- Every remaining factual claim was confirmed by a source.\n\n## Common mistakes\n- Rewriting the post in your own voice instead of correcting it.\n- Marking facts as checked without searching.\n\n## Completion report\n```text\nOutput: <output path>\nChecklist:\n- Spelling corrected: done | not done (reason)\n- Facts checked: done | not done (reason)\n- Publishing checklist written: done | not done (reason)\nOpen questions: <list, or none>\n```\n"
      }
    }
  ],
  "flow": [
    {
      "step": 1,
      "role": "planner",
      "input": "the topic the user gave",
      "output": "outline.md"
    },
    {
      "step": 2,
      "role": "writer",
      "input": "outline.md",
      "output": "draft.md"
    },
    {
      "step": 3,
      "role": "editor",
      "input": "draft.md",
      "output": "final.md"
    }
  ],
  "entry": {
    "description": "Produces a blog post for a topic: outline, draft, then a proofread final version with a publishing checklist.",
    "argumentHint": "[topic]",
    "body": "# Blog production\n\nTopic: $ARGUMENTS\n\nIf the topic above is empty, ask the user for a topic and wait for the answer.\n\n## Topic folder\n- Use a short lowercase folder name for `<topic>` made of letters, digits and hyphens (for example `spring-packing-list`).\n- If that folder already exists, ask the user whether to overwrite it or use a new name.\n\n## Delegation rules\n- Every step is done by its agent. Do not write the outline, the draft or the final version yourself.\n- In each delegation, give the topic, the exact input path and the exact output path.\n- After each step, check that the output file exists and read the completion report. If an item is not done, delegate the same step once more with the missing items. If it is still not done, show the report to the user and ask how to continue.\n- If an agent lists open questions, ask the user before starting the next step.\n\n## User checkpoints\n1. After the outline: show the key message and the section headings, and ask whether to continue or adjust.\n2. At the end: give the path of final.md, a three-line summary of the post, and the publishing checklist.\n"
  },
  "hooks": [
    {
      "recipe": "output-check",
      "scope": "role:editor",
      "params": {
        "checklist": [
          "Spelling corrected",
          "Facts checked",
          "Publishing checklist written"
        ]
      }
    }
  ],
  "projectBaseline": {
    "envProtection": true,
    "envExceptions": [
      ".env.example"
    ]
  }
}
```

Notes on the example:
- Each role's playbook ends with a completion report that repeats its checklist items word for word.
- The editor's `output-check` checklist is the editor playbook's checklist, copied verbatim.
- The entry body has no step list: the `## Workflow` section is appended from `flow`. It keeps `Topic: $ARGUMENTS` on its own line so Claude Code can fill in what the user typed after `/blog`.
- The editor gets `Write` because it creates a new file (`final.md`); `Edit` only changes existing files.
