// @ts-check
// The generated parts of the orchestrator (the entry skill) and of the method skill. The entry skill is run by the main
// conversation as the leader of the team; these sections bind the team: who works (Team), where the results go (Task or
// Topic folder), when and in which order (Procedure) and what happens on failure (When something fails). They are built
// from the blueprint only, in English, so they always match the roles and the flow; Claude writes the domain parts of the
// entry body. Precondition: the blueprint passed validateBlueprint.
import {
  agentNameOf, buildGroupsOf, docsDirOf, fixRoundsOf, isTddHarness, methodSkillNameOf, outputDirOf, stepFileOf,
  verifyCommandsOf,
} from './blueprint.mjs';
import { DECISIONS_FILE, HANDOFF_FILE, INPUT_FILE, PATHS, ROOT_WORKTREE_INCLUDE_FILE, SDD_TOOL_FILE, WORK_ROOT, WORKTREE_INCLUDE_FILE, WORKTREES_ROOT } from './constants.mjs';

/** @typedef {import('./types.mjs').Blueprint} Blueprint */
/** @typedef {import('./types.mjs').FlowStep} FlowStep */

// Starts each lesson line in `00_input.md`; the Lessons step finds the lines of earlier tasks by it.
const LESSON_TOKEN = 'LESSON';

/** How each stage is named in the generated text. */
const STAGE_LABEL = {
  research: 'research',
  spec: 'spec',
  contract: 'contract',
  tests: 'acceptance tests',
  build: 'build',
  verify: 'verification',
  options: 'options',
  review: 'review',
  record: 'record',
};

/**
 * @param {FlowStep} f
 * @returns {string}
 */
const labelOf = (f) => STAGE_LABEL[f.stage] ?? f.stage;

/**
 * The project path of the helper script of an execution harness, as the agents run it from the project root.
 * @param {Blueprint} bp
 * @returns {string} e.g. `.claude/skills/feature-sdd/sdd.mjs`
 */
export function toolPathOf(bp) {
  return `${PATHS.skills}/${methodSkillNameOf(bp.name)}/${SDD_TOOL_FILE}`;
}

/**
 * Whether the output folder lies under `.work/`, the folder harness-kit keeps out of commits with its own .gitignore.
 * @param {Blueprint} bp
 * @returns {boolean}
 */
export function isUnderWork(bp) {
  const dir = outputDirOf(bp);
  return dir === WORK_ROOT || dir.startsWith(`${WORK_ROOT}/`);
}

/**
 * The folder placeholder of a blueprint's task (execution) or topic (planning) folder.
 * @param {Blueprint} bp
 * @returns {string} e.g. `.work/sdd/<task>` or `.work/plan/<NN>-<topic>`
 */
export function taskDirOf(bp) {
  return bp.kind === 'planning' ? `${outputDirOf(bp)}/<NN>-<topic>` : `${outputDirOf(bp)}/<task>`;
}

/**
 * The file a step writes, as the generated text names it: a research step writes one file per angle.
 * @param {FlowStep} f
 * @returns {string}
 */
function fileOf(f) {
  if (f.stage === 'research') return `${String(f.step).padStart(2, '0')}_${f.role}_<angle>.md`;
  return stepFileOf(f);
}

/**
 * The freeze points of an execution flow: after the last of the spec and contract steps, and after the tests step. Each
 * lists the step whose number names the freeze file and the files it covers.
 * @param {Blueprint} bp
 * @returns {Array<{ after: FlowStep, file: string, covers: string[] }>}
 */
export function freezePointsOf(bp) {
  const dir = taskDirOf(bp);
  const specSteps = bp.flow.filter((f) => f.stage === 'spec' || f.stage === 'contract');
  /** @type {Array<{ after: FlowStep, file: string, covers: string[] }>} */
  const points = [];
  if (specSteps.length > 0) {
    const last = specSteps[specSteps.length - 1];
    points.push({ after: last, file: `freeze_${String(last.step).padStart(2, '0')}.sha`, covers: specSteps.map((f) => `${dir}/${stepFileOf(f)}`) });
  }
  const tests = bp.flow.find((f) => f.stage === 'tests');
  if (tests) {
    points.push({ after: tests, file: `freeze_${String(tests.step).padStart(2, '0')}.sha`, covers: ['<the acceptance test files>', `${dir}/${stepFileOf(tests)}`] });
  }
  return points;
}

/**
 * The steps of one role, as "1 spec, 2 contract".
 * @param {Blueprint} bp
 * @param {string} roleId
 * @returns {string}
 */
function stepsOfRole(bp, roleId) {
  const steps = bp.flow.filter((f) => f.role === roleId).map((f) => `${f.step} ${labelOf(f)}`);
  if (docsRoleOf(bp) === roleId) steps.push('docs');
  return steps.join(', ');
}

/**
 * The role that brings the docs up to date after a verification without failures: the role of the spec step of an
 * execution harness, which already holds the spec, the contract's domain and the list of docs the user approved.
 * Null for a planning harness.
 * @param {Blueprint} bp
 * @returns {string | null}
 */
export function docsRoleOf(bp) {
  if (bp.kind !== 'execution') return null;
  return bp.flow.find((f) => f.stage === 'spec')?.role ?? null;
}

/**
 * What one role writes, for the Team table: its task-folder files and, for the tests and build stages, the project files.
 * @param {Blueprint} bp
 * @param {string} roleId
 * @returns {string}
 */
function writesOfRole(bp, roleId) {
  const tdd = isTddHarness(bp);
  /** @type {string[]} */
  const out = [];
  for (const f of bp.flow.filter((x) => x.role === roleId)) {
    if (f.stage === 'tests') out.push('the acceptance tests');
    if (f.stage === 'build') {
      const area = bp.roles.find((r) => r.id === roleId)?.area;
      const what = tdd ? 'project files and their unit tests' : 'the result files the spec names';
      out.push(area ? `${what} in its area (${area})` : what);
    }
    out.push(`\`${fileOf(f)}\``);
  }
  if (docsRoleOf(bp) === roleId) {
    const docs = docsDirOf(bp);
    out.push(docs !== null ? `the docs the spec names, result docs in \`${docs}/\` included` : 'the docs the spec names');
  }
  return [...new Set(out)].join(', ');
}

/**
 * The Team section: who works, with which model, on which steps, writing what, and how the leader runs them.
 * @param {Blueprint} bp
 * @returns {string}
 */
export function renderTeamSection(bp) {
  const lines = [
    '## Team (generated by harness-kit)',
    '',
    bp.kind === 'planning'
      ? 'You are the leader of this team. You run this procedure in the main conversation: you talk to the user, keep `00_input.md` and the decision index, and delegate every other step to its agent. The agents cannot talk to the user or start other agents, so everything between them goes through you and the topic folder. The user makes the decisions; the agents prepare research, options and reviews.'
      : 'You are the leader of this team. You run this procedure in the main conversation: you talk to the user, keep `00_input.md`, run the freezes, and delegate every other step to its agent. The agents cannot talk to the user or start other agents, so everything between them goes through you and the task folder.',
    '',
    '| Agent | Model | Steps | Writes |',
    '|---|---|---|---|',
  ];
  for (const role of bp.roles) {
    if (!bp.flow.some((f) => f.role === role.id)) continue;
    lines.push(`| \`${agentNameOf(bp.name, role.id)}\` | ${role.model ?? 'inherit'} | ${stepsOfRole(bp, role.id)} | ${writesOfRole(bp, role.id)} |`);
  }
  // Why: a role's output-check hook judges every finish of its agent, so a side question sent to it comes back once
  // with the checklist restated (finding K8). A new agent of the same type has the same hook, so the leader answers
  // from the folder. An entry-scoped output-check checks the leader itself, so it gives no reason here.
  const hasRoleCheck = bp.hooks.some((h) => h.recipe === 'output-check' && h.scope.startsWith('role:'));
  const folderWord = bp.kind === 'planning' ? 'topic folder' : 'task folder';
  const sideQuestions = `Answer side questions about the work (why an agent did something, what a step found) yourself from the ${folderWord}, without continuing or starting an agent${
    hasRoleCheck ? ': an agent\'s checklist hook judges every reply it ends with, so a side question would come back once with its checklist restated.' : '.'}`;
  lines.push(
    '',
    `- **Delegating**: the first step of an agent starts it with the Agent tool (its \`subagent_type\` is the agent name); keep the agent ID it returns. Later steps, corrections and fix requests for the same agent go to it with SendMessage, so it keeps its context. If SendMessage is not available, or the agent does not answer, start a new agent of the same type and give it the paths of its earlier files. ${sideQuestions}`,
    '- **Wait for every report**: run each agent in the foreground (`run_in_background: false`), so its report comes back before you go on; agents of one step that run together are started in one message, each in the foreground. Never end your turn while an agent is still working: your turn ends only at a user gate or with the report.',
  );
  if (bp.flow.some((f) => f.stage === 'research')) {
    lines.push('- **Research steps are one-shot**: start one agent per research angle you choose, all in one message. They end when they report.');
  }
  for (const group of bp.kind === 'execution' ? buildGroupsOf(bp) : []) {
    if (group.length < 2) continue;
    const steps = group.map((f) => f.step).join(', ');
    lines.push(`- **Steps ${steps} run in parallel**: start their agents together in one message, only those whose area appears in the AC table, and tell each to change only the files of its area.`);
  }
  lines.push(bp.kind === 'execution'
    ? `- Every agent follows its playbook and the \`${methodSkillNameOf(bp.name)}\` skill. Give each delegation the task folder, the exact input and output paths, and the acceptance criteria it covers.`
    : '- Every agent follows its playbook. Give each delegation the topic folder and the exact input and output paths.');
  return lines.join('\n');
}

/**
 * The Task folder (execution) or Topic folder (planning) section: the folder rule and every file in it.
 * @param {Blueprint} bp
 * @returns {string}
 */
export function renderFolderSection(bp) {
  const dir = taskDirOf(bp);
  const notCommitted = isUnderWork(bp)
    ? `\`${WORK_ROOT}/\` is not committed (\`${WORK_ROOT}/.gitignore\`)`
    : 'harness-kit does not decide whether this folder is committed';
  const lines = bp.kind === 'planning'
    ? [
      '## Topic folder (generated by harness-kit)',
      '',
      `Each topic has its own folder \`${dir}/\`: \`<NN>\` is the next two-digit number in \`${outputDirOf(bp)}/\` (01, 02, ...), \`<topic>\` a short lowercase name of letters, digits and hyphens (for example \`target-users\`). ${notCommitted}; the decisions stay in the topic folders and in the index \`${outputDirOf(bp)}/${DECISIONS_FILE}\`.`,
      '',
      '| File | Written by | Contents |',
      '|---|---|---|',
      `| \`${INPUT_FILE}\` | you | Status (\`in progress\`, \`done (YYYY-MM-DD)\`), the user's words verbatim, the questions and answers, and under \`## Decision\` the user's decision verbatim |`,
    ]
    : [
      '## Task folder (generated by harness-kit)',
      '',
      `Each task has its own folder \`${dir}/\`. \`<task>\` is a short lowercase name of letters, digits and hyphens (for example \`login-rate-limit\`)${isTddHarness(bp) ? '; the acceptance tests are tagged with it' : ''}. ${notCommitted}: the folder holds the process notes, and the results are the project files themselves, with the project docs kept current${docsDirOf(bp) !== null ? ` and the result docs in \`${docsDirOf(bp)}/\`` : ''} (committed; see the Docs step).`,
      '',
      '| File | Written by | Contents |',
      '|---|---|---|',
      `| \`${INPUT_FILE}\` | you | Status (\`in progress\`, \`done (YYYY-MM-DD)\` or \`stopped (YYYY-MM-DD): <reason>\`), the user's request verbatim, the user's answers and decisions verbatim, a short log of the steps, the lessons (\`- ${LESSON_TOKEN} noted: ...\`, below) |`,
    ];
  const freezes = bp.kind === 'execution' ? freezePointsOf(bp) : [];
  for (const f of bp.flow) {
    const agent = `\`${agentNameOf(bp.name, f.role)}\``;
    let contents = `Step ${f.step} (${labelOf(f)}), from: ${f.input}`;
    if (f.stage === 'research') contents += '; one file per research angle';
    if (f.stage === 'verify' || f.stage === 'options' || f.stage === 'review') contents += '; `_v2`, `_v3` for each later round';
    if (f.stage === 'record') contents += '; in the Handoff format, from the decision only';
    lines.push(`| \`${fileOf(f)}\` | ${agent} | ${contents} |`);
    for (const p of freezes.filter((x) => x.after === f)) {
      lines.push(`| \`${p.file}\` | you | Hashes of ${p.covers.map((c) => (c.startsWith('<') ? c.slice(1, -1) : `\`${c.slice(c.lastIndexOf('/') + 1)}\``)).join(' and ')}, taken after step ${f.step} |`);
    }
  }
  if (bp.kind === 'planning') {
    lines.push(`| \`../${DECISIONS_FILE}\` | you | One line per decided topic: the date, the topic folder and the decision |`);
  }
  lines.push(
    '',
    '- A file of a finished step is never edited: write `<name>_v2.md` (then `_v3`) instead; the highest version counts.'
      + (bp.kind === 'execution' ? ' A frozen file changes only through a `_v2` the user confirmed, followed by a new freeze.' : ''),
    '- Never write secrets (.env values, tokens, keys) or personal data into the folder. Record commands and one or two lines of results, not full logs.',
  );
  if (bp.kind === 'execution') {
    // Written at once: a long run may be summarized before its end. The token is fixed English because the leader writes
    // the rest of the file, headings included, in the user's language, and later tasks must find the line.
    lines.push(
      `- **Lessons**: add the line \`- ${LESSON_TOKEN} noted: <the rule in one line> | <what happened>\` to \`${INPUT_FILE}\` as soon as the user corrects how the work is done (not what the result should do: that is the spec), or a fix round or a review finding comes from a fact about the project that neither the code nor the project's instruction file (\`CLAUDE.md\` or \`AGENTS.md\`) states. Keep the token \`${LESSON_TOKEN}\` in English. The Lessons step decides what becomes of them.`,
    );
  }
  return lines.join('\n');
}

/** The helper commands that work on the worktree with `--worktree <task>`; the others take paths and need no option. */
const worktreeCommandsOf = (/** @type {Blueprint} */ bp) => (isTddHarness(bp) ? '`coverage`, `run`, `verify` and `clean`' : '`clean`');

/**
 * The Worktree section of an execution harness: where a task's git worktree goes and how the team works in it.
 * Why the leader stays in the project folder instead of switching the session (EnterWorktree): measured on Claude Code
 * 2.1.358, the switch moves the session's write access into the worktree, away from the task folder, which must stay in
 * the project folder because removing a worktree deletes what is not committed.
 * @param {Blueprint} bp
 * @returns {string}
 */
export function renderWorktreeSection(bp) {
  const tool = toolPathOf(bp);
  const dir = `${WORKTREES_ROOT}/<task>`;
  const example = isTddHarness(bp) ? `\`node ${tool} run --worktree <task> -- ${bp.tdd?.testCommand ?? ''}\`` : `\`node ${tool} clean --worktree <task> --task <task> --work ${outputDirOf(bp)}\``;
  return [
    '## Worktree (generated by harness-kit)',
    '',
    'Only when the user asks for a worktree, for this task or as a standing rule in the project\'s instruction file. Never propose or create one on your own; without one, skip this section.',
    '',
    `1. **Create it** in the task check, from the project folder: \`node ${tool} worktree <task>\` makes \`${dir}/\` on the new branch \`<task>\` (\`--branch <name>\` when the user or the project names branches another way) and keeps \`${WORKTREES_ROOT}/\` out of git. Add \`Worktree: ${dir}, branch <name>\` to \`${INPUT_FILE}\`, so a later run goes on in it. Tell the user about uncommitted changes the command reports: they are not in the worktree.`,
    '2. **Stay in the project folder**: do not switch the session with EnterWorktree and do not `cd` into the worktree. Every path is written from the project folder.',
    `3. **Project files are in the worktree**: read and write code, tests, docs and the instruction file as \`${dir}/<path>\`, never the copies in the project folder. The task folder, earlier task folders, plan handoffs and the helper script stay in the project folder: a removed worktree takes with it what is not committed.`,
    `4. **Commands**: add \`--worktree <task>\` right after ${worktreeCommandsOf(bp)}, for example ${example}. The other commands of the helper script take \`${dir}/<path>\` as it is.`,
    `5. **Ignored files**: the command copies the files \`${WORKTREE_INCLUDE_FILE}\` lists (such as \`.env\`; without that file, the \`${ROOT_WORKTREE_INCLUDE_FILE}\` of the project root) and names them. Install the dependencies in the worktree the way the project does before the first command that needs them. It also names the ignored files it did not copy: when the task needs one of them, propose the line for the list it names (a new list goes in \`${WORKTREE_INCLUDE_FILE}\`) and write it only when the user agrees; for this worktree, ask the user to copy the file. Never read or copy a \`.env\` file yourself.`,
    `6. **Tell every agent** the worktree in its delegation, and that the Worktree section of the \`${methodSkillNameOf(bp.name)}\` skill applies.`,
    `7. **In the report**, name the worktree and its branch, and say that nothing in it is committed yet unless the user had you commit. Committing, merging and removing it are the user's to ask for. Remove it with \`git worktree remove ${dir}\`, never with \`--force\`: git refuses while it holds uncommitted changes.`,
  ].join('\n');
}

/**
 * The agent name of a step, in backquotes.
 * @param {Blueprint} bp
 * @param {FlowStep} f
 * @returns {string}
 */
const agentOf = (bp, f) => `\`${agentNameOf(bp.name, f.role)}\``;

/**
 * The Lessons step of an execution harness: after the report, the leader proposes lines for the project's instruction
 * file, rarely and only with the user's approval. Why the leader and not an agent: only the leader heard the user's
 * corrections. Why after the report: an unanswered question must never leave a finished task `in progress`.
 * @param {Blueprint} bp
 * @returns {string[]}
 */
function lessonsStep(bp) {
  const root = outputDirOf(bp);
  return ['', '### Lessons (you)',
    `The project's instruction file is read in every conversation, so most tasks add nothing to it. It is \`CLAUDE.md\` in the project root, else \`.claude/CLAUDE.md\`, else the \`AGENTS.md\` Claude reads; never the user's own \`~/.claude/CLAUDE.md\`.`,
    `1. **Look**: run \`grep -h "^- ${LESSON_TOKEN}" ${root}/*/${INPUT_FILE}\` (the lessons of every task so far) and read the instruction file. When this task noted no lesson and made no line of the file wrong, end here without mentioning this step.`,
    '2. **Choose**: propose a lesson only for one of these reasons: it is noted for the second time (in an earlier task or in this one); the user stated it as a standing rule ("from now on", "always"); something failed in this task (a command, a test, a fix round) because of a fact about the project that would make it fail for anyone new too; or a line of the instruction file is wrong now and the docs step did not correct it. What the user corrected or asked for once is none of these, however useful it looks as a rule: it stays noted and waits for the second time. And propose it only when it is true for the whole project, cannot be seen in the code, is not in the file already, and is neither a personal preference nor a fact about one feature (that belongs in the docs). Never propose again what any task marked `declined`. When nothing is left, end here without mentioning this step.',
    '3. **Ask**: show the file, each exact line, whether it is new or which line it replaces, and the reason. Let the user choose which to apply (AskUserQuestion, several can be chosen, with "none" as an option; recommend none of them). Without an answer, or when nobody can answer, list them in your reply and change nothing.',
    `4. **Write** only the lines the user chose, exactly as shown, in the section that fits and in the language of the file; replace the line a new one contradicts. When the project has no instruction file, create \`CLAUDE.md\` with them, but never a \`CLAUDE.md\` or \`CLAUDE.local.md\` where an \`AGENTS.md\` is read (Claude would stop reading it). Run \`node ${toolPathOf(bp)} docs --work ${root} <the file>\` and correct what it finds in your lines.`,
    `5. In \`${INPUT_FILE}\`, change \`${LESSON_TOKEN} noted\` to \`${LESSON_TOKEN} added\` or \`${LESSON_TOKEN} declined\` for each proposed lesson (add the line when it has none), and tell the user which file changed and that it is not committed.`,
  ];
}

/**
 * The procedure of an execution harness.
 * @param {Blueprint} bp
 * @param {{ planFrom?: string }} link the planning harness the team builds from, when linked
 * @returns {string[]}
 */
function executionProcedure(bp, link) {
  const dir = taskDirOf(bp);
  const tdd = isTddHarness(bp);
  const tool = toolPathOf(bp);
  const rounds = fixRoundsOf(bp);
  const spec = bp.flow.find((f) => f.stage === 'spec');
  const specPath = spec ? `${dir}/${stepFileOf(spec)}` : '';
  const freezes = freezePointsOf(bp);
  const docs = docsDirOf(bp);
  const lines = [
    '## Procedure (generated by harness-kit)',
    '',
    '### 0. Task check (you)',
    `1. **Small edit?** When the request changes one or two files, adds no acceptance criterion and changes no contract (a typo, a one-line fix), do it yourself without the team${tdd ? ', starting a bug fix with a test that reproduces the bug' : ''}, and tell the user you did.`,
    `2. **Continuation?** Look for \`${outputDirOf(bp)}/*/${INPUT_FILE}\` with the status \`in progress\`. A follow-up on that task resumes its folder at the step it concerns (for example "verify again" is the verification step); give the agents the paths of the earlier files.`,
    '3. **Rework of a finished task** starts a new task whose `00_input.md` names the earlier folder.',
    `4. **New task**: choose \`<task>\` (when the folder exists for another task, choose another name), create \`${dir}/\` and write \`${INPUT_FILE}\`: status \`in progress\` and the user's request verbatim.`,
  ];
  if (link.planFrom !== undefined) {
    lines.push('5. **Plan handoff**: pick the handoff as the Plan handoff section above says, write its path in `00_input.md`, and give it to the spec step as an extra input.');
  }

  lines.push(`${link.planFrom === undefined ? 5 : 6}. **Worktree**: only when the user asked for one, create it and work as the Worktree section above says.`);

  /** @type {Set<FlowStep>} */
  const done = new Set();
  for (const f of bp.flow) {
    if (done.has(f)) continue;
    const out = `\`${dir}/${fileOf(f)}\``;
    if (f.stage === 'research') {
      lines.push('', `### ${f.step}. Research — ${agentOf(bp, f)} (one-shot, one per angle)`,
        `1. Choose the angles the task needs, one line each. Start one agent per angle in one message: input: ${f.input}; output: ${out} (with one angle, name it after \`${f.output.replace(/\.md$/, '')}\`).`,
        '2. Wait for every report and do not redo the research yourself. An angle that failed runs once more; if it fails again, go on without it and give the spec step the gap as an open question.');
    } else if (f.stage === 'spec') {
      lines.push('', `### ${f.step}. Spec — ${agentOf(bp, f)}`,
        `1. Delegate: input: ${f.input}; output: ${out}, in the spec format of the \`${methodSkillNameOf(bp.name)}\` skill, with every open question in the spec.`,
        `2. **User approval (hard gate).** Show the user the acceptance criteria (number and one line each), where the result goes, the docs it creates or updates, and the open questions. Write the user's answers verbatim in \`00_input.md\`. Send corrections to the same agent; it updates the spec. When the user approves, have it set the spec status to \`approved (YYYY-MM-DD)\`. Never go on before the user approves: every later step is built on the spec.`,
        '3. If the approved spec leaves nothing to build (the user dropped every criterion), go to the report.');
    } else if (f.stage === 'contract') {
      lines.push('', `### ${f.step}. Contract — ${agentOf(bp, f)}`,
        `1. Delegate: input: ${f.input}; output: ${out}: the domain (terms, entities, rules that must always hold, states) and the interfaces the parts share (functions, endpoints, data types, error cases) with the criteria each serves. The tests and the build use exactly these names.`,
        '2. Check that the contract covers every criterion of the spec and that a criterion decides every rule that must always hold before you freeze. A rule no criterion decides goes to the user first; a criterion the user adds is a `_v2` of the spec, which the user approves.');
    } else if (f.stage === 'tests') {
      lines.push('', `### ${f.step}. Acceptance tests first — ${agentOf(bp, f)}`,
        `1. Delegate: input: ${f.input}; output: ${out}. The agent writes one acceptance test per \`auto:\` criterion (one file per task, tagged \`[<task>]\`, each test named \`AC-<n>: ...\`), runs them with \`node ${tool} run -- ${bp.tdd?.testCommand ?? ''}\`, sees every one fail because the behavior does not exist yet (a typo, an import path or a setup error is not red), and runs \`node ${tool} coverage ${specPath} <task>\` and \`node ${tool} clean --task <task> --work ${outputDirOf(bp)}\`, which must both pass.`,
        '2. A test that passes already verifies nothing or finds the behavior already built: have the agent find out which; a behavior that already exists goes back to the user as a spec question.');
    } else if (f.stage === 'build') {
      const group = buildGroupsOf(bp).find((g) => g.includes(f)) ?? [f];
      group.forEach((g) => done.add(g));
      const who = group.map((g) => agentOf(bp, g)).join(', ');
      const title = group.length > 1 ? `### ${group.map((g) => g.step).join(', ')}. Build — ${who} (in parallel)` : `### ${f.step}. Build — ${who}`;
      lines.push('', title);
      if (group.length > 1) {
        lines.push(`1. Start the agents whose area has criteria, together in one message. Each gets: input: ${f.input}; the criteria of its area; output: \`${dir}/${group.map((g) => fileOf(g)).join('`, `' + dir + '/')}\` (its own file).`);
      } else {
        lines.push(`1. Delegate: input: ${f.input}; the criteria to build; output: ${out}.`);
      }
      lines.push(tdd
        ? `2. Tell the agent${group.length > 1 ? 's' : ''}: unit tests first, run tests only through \`node ${tool} run -- ...\`, never change an acceptance test (report a test that looks wrong instead), and report when done.`
        : '2. Tell the agent where the result goes (the spec\'s scope) and to report when done.');
      const hasContract = bp.flow.some((x) => x.stage === 'contract');
      lines.push(`3. Questions about the spec${hasContract ? ' or the contract' : ''} go through you to the agent that wrote it.${hasContract ? ' A contract change is a `_v2`.' : ''} A changed criterion needs the user's confirmation first${tdd ? ', then updated acceptance tests and a new freeze.' : ', then a new freeze.'}`);
    } else if (f.stage === 'verify') {
      lines.push('', `### ${f.step}. Verification — ${agentOf(bp, f)} (up to ${rounds} fix round${rounds === 1 ? '' : 's'})`);
      const checks = freezes.map((p) => `\`node ${tool} check ${dir}/${p.file}\``).join(' and ');
      lines.push(`1. Check the freezes first: ${checks}. A changed frozen file is an integrity failure: have it put back (or handled as a \`_v2\` the user confirmed) before anything else. Then run \`node ${tool} clean --task <task> --work ${outputDirOf(bp)}\`: each finding counts as a failure of the role that wrote the line, fixed in the fix rounds below.`);
      const verify = tdd
        ? ` runs \`node ${tool} verify ${verifyCommandsOf(bp).map((c) => `"${c}"`).join(' ')}\` and \`node ${tool} coverage ${specPath} <task>\`,`
        : '';
      lines.push(`2. Delegate: input: ${f.input}; output: ${out}. The agent checks every criterion:${verify} decides each \`review:\` criterion itself, and lists each \`user:\` criterion as left for the user, with pass or fail per criterion and the build role responsible for each failure.`);
      lines.push(`3. **Fix rounds** (at most ${rounds}): send each failure to the build agent responsible for it with SendMessage; when they report, have the verification agent check again and write \`${stepFileOf(f).replace(/\.md$/, '_v2.md')}\` (then \`_v3\`). If failures remain after ${rounds} round${rounds === 1 ? '' : 's'}, stop: set the status to \`stopped (YYYY-MM-DD): <reason>\` and report the failures per criterion with their causes.`);
    }
    // A freeze follows the last of the spec and contract steps, and the tests step.
    for (const p of freezes.filter((x) => x.after === f)) {
      lines.push(`${f.stage === 'spec' ? 4 : 3}. **Freeze**: run \`node ${tool} freeze ${dir}/${p.file} ${p.covers.join(' ')}\`, and tell the agent that later changes go to a \`_v2\`.`);
    }
    done.add(f);
  }
  {
    const spec = bp.flow.find((f) => f.stage === 'spec');
    const writer = spec ? agentOf(bp, spec) : 'the spec agent';
    const what = docs !== null ? `the docs the spec's \`Docs\` line names: the result docs under \`${docs}/\` and the project docs the change made outdated` : 'the project docs the spec\'s `Docs` line names, which the change made outdated';
    lines.push('', `### Docs — ${writer}`,
      '1. Only after a verification without a failed criterion (a `user:` criterion left for the user does not count as failed). A stopped task changes no doc: its work is not a result. A spec whose `Docs` line says `none` skips this step.',
      `2. Send it to ${writer} with SendMessage (it already holds the spec and the contract): input: the frozen spec and contract, the last verification report and the files the task changed; output: ${what}, following the Docs rules of the \`${methodSkillNameOf(bp.name)}\` skill. Every doc describes the project as it is now; nothing about the task, the process or who decided goes in.`,
      `3. Run \`node ${tool} docs --work ${outputDirOf(bp)} <the docs>\` (for a doc git already tracks it checks only the lines this task added) and send its findings back to the agent, at most twice (then see When something fails). Then read the docs against the spec once: a behavior the verification did not confirm, a doc of the list left unchanged without a reason, or anything about the process goes back too.`);
  }
  lines.push('', '### Report (you)',
    '1. Set the status in `00_input.md` to `done (YYYY-MM-DD)`, or keep `stopped (YYYY-MM-DD): <reason>`.',
    `2. Report to the user: each criterion with pass or fail, the \`user:\` criteria left for the user to check${tdd ? ', the verification commands with their results' : ''}, what is left, the docs created or updated (and any doc of the list left unchanged, with the reason), and the files the task changed or created.`);
  lines.push(...lessonsStep(bp));
  return lines;
}

/**
 * The procedure of a planning harness.
 * @param {Blueprint} bp
 * @param {{ docsDir?: string | null }} link the result docs folder of the execution harness the planning harness feeds
 * @returns {string[]}
 */
function planningProcedure(bp, link) {
  // What is built now: the result docs of the linked execution harness. The research and the options start from them, so
  // a topic never re-decides what already exists without saying so.
  const built = typeof link.docsDir === 'string' && link.docsDir !== ''
    ? ` Also give it \`${link.docsDir}/\`: the result docs, which describe what is built now.`
    : '';
  const dir = taskDirOf(bp);
  const root = outputDirOf(bp);
  const rounds = fixRoundsOf(bp);
  const options = bp.flow.find((f) => f.stage === 'options');
  const review = bp.flow.find((f) => f.stage === 'review');
  const record = bp.flow.find((f) => f.stage === 'record');
  const research = bp.flow.filter((f) => f.stage === 'research');
  const lines = [
    '## Procedure (generated by harness-kit)',
    '',
    '### 0. Status check (you)',
    `1. Read \`${root}/${DECISIONS_FILE}\` if it exists, and find \`${root}/*/${INPUT_FILE}\` with the status \`in progress\`.`,
    `2. A follow-up on an in-progress topic resumes its folder at the step it concerns. Changing a decided topic starts a new folder \`<NN>-<topic>-revisit\` whose \`${INPUT_FILE}\` names the earlier folder; the earlier folder stays as it is. A new topic goes to step 1.`,
    '',
    '### 1. Question framing (you, with the user)',
    '1. Ask these questions in this conversation. Skip what the topic already answers and follow up when an answer is unclear; use AskUserQuestion when a question has clear options, otherwise ask in plain text and wait:',
    ...(bp.interview ?? []).map((q, i) => `   ${i + 1}. ${q}`),
    `2. Narrow the topic down to one or two questions the user will decide, and say how earlier decisions in \`${DECISIONS_FILE}\` narrow them. A question of taste the user can answer right away goes straight to the user decision.`,
    `3. Create \`${dir}/\` and write \`${INPUT_FILE}\`: status \`in progress\`, the user's words verbatim (a summary can change the meaning), and the questions and answers. Give its path to every step below.`,
  ];
  // Headings are numbered in the order they appear, so a planning flow without research or review reads 1, 2, 3, ...
  let n = 2;
  for (const f of research) {
    lines.push('', `### ${n++}. Research — ${agentOf(bp, f)} (one-shot, one per angle)`,
      `1. Choose the angles the questions need, one line each (for example the users, similar products, the existing system). Start one agent per angle in one message: input: ${f.input}; output: \`${dir}/${fileOf(f)}\` (with one angle, name it after \`${f.output.replace(/\.md$/, '')}\`).${built}`,
      '2. Wait for every report and do not redo the research yourself. An angle that failed runs once more; if it fails again, go on without it and have the options say "not researched: <angle>".');
  }
  if (options) {
    lines.push('', `### ${n++}. Options${review ? ' ↔ review' : ''} — ${agentOf(bp, options)}${review ? `, ${agentOf(bp, review)} (up to ${rounds} revision round${rounds === 1 ? '' : 's'})` : ''}`,
      `1. Delegate the options: input: ${options.input}; output: \`${dir}/${fileOf(options)}\`: two or three options, each with its evidence, and a recommendation with its reasons. Keep it short: each option in a few lines, evidence cited by file and section instead of copied, details only where the choice depends on them. Every later step reads the whole document again, so its length is paid at every round.${built}`);
    if (review) {
      lines.push(`2. Delegate the review: input: ${review.input}; output: \`${dir}/${fileOf(review)}\`: findings ranked blocking, important or minor, each in a few lines, without restating the options.`,
        `3. When the review has blocking or important findings, send it to the options agent with SendMessage: it writes \`${fileOf(options).replace(/\.md$/, '_v2.md')}\`, changing only what the findings ask and keeping the rest as it was, and says why for each finding it did not apply; then the reviewer reviews again (\`${fileOf(review).replace(/\.md$/, '_v2.md')}\`). After ${rounds} round${rounds === 1 ? '' : 's'}, disagreement that remains stays in the options document, both views side by side.`);
    }
  }
  const decisionStep = n++;
  lines.push('', `### ${decisionStep}. User decision (you)`,
    '1. Summarize the options for the user: one line each, a comparison, the recommendation and why, unresolved review findings, and the question to decide.',
    `2. Write the user's choice, with any condition, verbatim under \`## Decision\` in \`${INPUT_FILE}\`. A recommendation is never a decision: if the user does not choose, write nothing there, keep the status \`in progress\` and note why.`);
  if (record) {
    lines.push('', `### ${n++}. Record — ${agentOf(bp, record)}`,
      `1. Delegate the record: input: ${record.input}, with the \`## Decision\` section of \`${INPUT_FILE}\`; output: \`${dir}/${HANDOFF_FILE}\`, in the Handoff format, from the decision only: nothing that is not in the decision. It reads the decision and the last version of the options, and points to the documents for details instead of copying them.`,
      '2. Read the handoff against the decision and send back anything that goes beyond it.',
      `3. Add one line to \`${root}/${DECISIONS_FILE}\`: \`- YYYY-MM-DD <NN>-<topic>: <the decision in one line> (see <NN>-<topic>/${HANDOFF_FILE})\`. Set the status in \`${INPUT_FILE}\` to \`done (YYYY-MM-DD)\`.`);
  }
  return lines;
}

/**
 * The Procedure section of either kind.
 * @param {Blueprint} bp
 * @param {{ planFrom?: string, docsDir?: string | null }} [link] an execution harness: the planning harness it builds
 *   from; a planning harness: the result docs folder of the execution harness it feeds
 * @returns {string}
 */
export function renderProcedureSection(bp, link = {}) {
  return (bp.kind === 'planning' ? planningProcedure(bp, link) : executionProcedure(bp, link)).join('\n');
}

/**
 * The When something fails section: the situations the procedure does not already settle, and the response to each.
 * @param {Blueprint} bp
 * @returns {string}
 */
export function renderFailureSection(bp) {
  const rounds = fixRoundsOf(bp);
  const rows = [
    ['An agent does not answer, or its file is missing', 'Ask it once more with SendMessage; if that fails, start a new agent of the same type with the paths of its earlier files. If the file is still missing, tell the user what is missing and ask how to go on.'],
    ['Usage limit, expired login or permission denied', `Do not retry. Record in \`${INPUT_FILE}\` how far the work got and what is missing, and tell the user (for a usage limit, when it resets). Never fill in an agent's work by guessing.`],
  ];
  if (bp.kind === 'planning') {
    rows.push(
      ['Web search is not available', 'The research says so and uses only the project\'s files and what the user gave; sources are never invented.'],
      [`The review and the options still disagree after ${rounds} round${rounds === 1 ? '' : 's'}`, 'Keep both views side by side in the options document; the user decides.'],
      ['The user does not choose, or defers', `Keep the status \`in progress\` and note why in \`${INPUT_FILE}\`.`],
    );
  } else {
    rows.push(['The user does not approve the spec', 'Do not go on. Ask again with the open questions; keep the status `in progress`.']);
    if (isTddHarness(bp)) {
      rows.push(
        ['An acceptance test is not red, or red for the wrong reason', 'The tests agent finds the cause: a broken test is fixed; a behavior that already exists goes back to the user as a question about the spec\'s scope.'],
        ['An acceptance test changed after its freeze', 'Have the change put back. The reason of the agent that changed it goes to the spec agent and the user; only a criterion the user confirmed changes, with new tests and a new freeze.'],
        ['Tests wait for the lock for a long time', 'Another test run holds it. Tell the user which runs are going; never kill a process on your own.'],
      );
    } else {
      rows.push(['A frozen file changed', 'Have the change put back, or handle it as a `_v2` the user confirmed, followed by a new freeze.']);
    }
    rows.push(
      [`Verification still fails after ${rounds} fix round${rounds === 1 ? '' : 's'}`, 'Stop and report the failures per criterion with their causes.'],
      ['The spec and the result disagree', 'Keep both views side by side in the report and let the user decide; never settle it by guessing.'],
    );
    rows.push(['The docs check still finds process details after two tries', 'Do not commit the docs as they are. Report the findings to the user with the docs; committed docs hold only what the work produced.']);
  }
  return ['## When something fails (generated by harness-kit)', '', '| Situation | What to do |', '|---|---|', ...rows.map(([a, b]) => `| ${a} | ${b} |`)].join('\n');
}

/**
 * The body of the method skill `<name>-sdd` of an execution harness: the task folder, the spec and acceptance criteria
 * format, and for a test-first harness the test rules and the helper script. Renderer text, English in every language;
 * the agents write their files in the language of the user's request and keep the tokens the helper script reads.
 * @param {Blueprint} bp an execution blueprint
 * @returns {string}
 */
export function renderMethodBody(bp) {
  const tdd = isTddHarness(bp);
  const tool = toolPathOf(bp);
  const dir = taskDirOf(bp);
  const hasContract = bp.flow.some((f) => f.stage === 'contract');
  const docs = docsDirOf(bp);
  const areas = bp.roles.filter((r) => typeof r.area === 'string' && bp.flow.some((f) => f.role === r.id && f.stage === 'build'));
  const lines = [
    `# Spec-driven method: ${bp.name}`,
    '',
    `Every task of the ${bp.name} team is spec-driven: a spec with acceptance criteria is approved by the user before anything is built${tdd ? ', acceptance tests are written and seen failing before the build,' : ''} and verification checks every criterion. The leader (the main conversation) runs the procedure and gives you your step; you do that step.`,
    '',
    '## Task folder',
    `- Your files go in \`${dir}/\` under the names the leader gives (\`NN_<role>_<content>.md\`). \`${INPUT_FILE}\` is the leader's: read it for the user's words and decisions.`,
    '- Never edit a file of a finished step: write `_v2` (then `_v3`) instead; the highest version counts. Files listed in a `freeze_*.sha` change only when the leader asks for a `_v2`.',
    '- Never write secrets (.env values, tokens, keys) or personal data. Record commands and one or two lines of results, not full logs.',
    '- Write in the language of the user\'s request, but keep the tokens `AC-<n>`, `auto:`, `review:`, `user:` and `(deleted)` in English: the leader and the helper script read them.',
    '',
    '## Spec format',
    'Write the spec in this shape (headings in the language of the spec):',
    '',
    '```markdown',
    '# <task> spec',
    '',
    'Status: draft | approved (YYYY-MM-DD)',
    'Based on: <the request, a plan handoff, earlier tasks>',
    '',
    '## Purpose',
    'Who it is for, what they want to do, and what is better once it exists.',
    '',
    '## Scope',
    '- In: ...',
    '- Out: ... (and why)',
    '- Result: <where the result goes: the files or folders it creates or changes>',
    `- Docs: <${docs !== null ? `the result docs it creates or updates (${docs}/<group>/<feature>.md) and ` : ''}the project docs the change makes outdated (README, docs/, API docs), each new or updated>, or none and why`,
    '',
    '## Flow',
    '1. ... (with the failure and empty branches)',
    '',
    '## Acceptance criteria',
    '| AC | Area | Criterion | Verification |',
    '|---|---|---|---|',
    `| AC-1 | <area> | Given ... / when ... / then ... | ${tdd ? 'auto: <test kind>' : 'review: <how the verification checks it>'} |`,
    `| AC-2 | <area> | ... | ${tdd ? 'review: <how the verification checks it>' : 'user: <what the user checks>'} |`,
    '',
    '## Changed behavior',
    '- (when the task changes what an earlier task built) <earlier task> AC-<n>: what changes',
    '',
    '## Non-functional requirements',
    'Whichever apply: security, performance, data integrity, cost.',
    '',
    '## Open questions',
    'What the user must answer before approval.',
    '```',
    '',
    '### Acceptance criteria rules',
    '- **One behavior per criterion**: one check decides pass or fail. "Does X and Y" is two criteria.',
    '- **Observable outcomes**: what a user or a caller sees (a response, a message, a file, a screen), never how it is built.',
    '- **Failure branches too**: no permission, missing or empty input, boundary values, duplicates, an outside service failing.',
    tdd
      ? '- **Verification**: `auto: <kind>` when a test can decide it (most criteria); `review: <how>` when the verification agent decides it by reading or trying; `user: <how>` only for what only the user can judge (look and feel), reported as left for the user.'
      : '- **Verification**: `review: <how>` when the verification agent decides it by reading or checking the result; `user: <how>` only for what only the user can judge, reported as left for the user.',
    areas.length > 0
      ? `- **Area**: one of ${areas.map((r) => `\`${r.area}\``).join(', ')}; the build role of that area builds the criterion.`
      : '- **Area**: a short word for the part of the work the criterion belongs to.',
    '- **Never renumber**: tests and reports point at `AC-<n>`. To drop a criterion, change its criterion cell to `(deleted) <reason>` and keep the row; never reuse its number.',
    '- No `|` inside a cell (the table is read by splitting on it).',
  ];
  if (hasContract) {
    lines.push('', '## Contract',
      'The contract fixes what the parts share before anything is built: the domain (each term with one meaning and its name in the code, the entities with their fields, the rules that must always hold, the states with the allowed and forbidden transitions) and each function, endpoint or command with its inputs and outputs, the data types, the error cases, and the criteria each one serves. A criterion decides every rule that must always hold. Later steps use exactly these names; a change is a `_v2` through the leader.');
  }
  if (tdd) {
    lines.push('', '## Test-first rules', '',
      '### Two kinds of tests',
      '| | Acceptance test | Unit test |',
      '|---|---|---|',
      '| What | One `auto:` criterion: behavior a user or a caller sees | One function\'s behavior and its edge cases |',
      '| Who | The tests role, before the build | The build role, during the build |',
      '| Where | One file per task. Its suite title starts with `[<task>]` (or, where a framework has no titles, a comment `[<task>]` at the top), and each test\'s title or the comment right above it starts with `AC-<n>:` | Next to the code it tests, as the project does |',
      '| Changed by | The tests role only | The build role |',
      '',
      '### Red, green, refactor',
      '1. **Red**: write the test, run it, and see it fail with your own eyes because the behavior does not exist yet. A failure from a typo, an import path or the setup is not red: fix the test first. A failure because a module of the contract does not exist yet is red; say so.',
      '2. **Green**: make the smallest change that passes. Leave generalizing to a later test that needs it.',
      '3. **Refactor** while green, then run again.',
      'A bug fix starts with a test that reproduces the bug and fails.',
      '',
      '### Good tests',
      '- Check observable behavior, not private details that break with every refactor.',
      '- Mock only at the outside boundaries (network services, payments, time); never call a real outside service from a test.',
      '- Cover the failure cases; one behavior per test, so its title says what broke.',
      '- No snapshot-only checks, no skipped or focused tests (`.skip`, `.only`, `xit`, `xdescribe`, `@pytest.mark.skip`, `t.Skip`), and never a weakened assertion to make a test pass.',
      '',
      '### An acceptance test looks wrong (build role)',
      'Do not change it: changing a test to pass changes the spec silently. Tell the leader which test, which criterion, which sentence of the spec it contradicts and why, and what you propose. The leader decides with the spec and tests roles and, when the spec changes, the user. Write the outcome in your notes.',
      '',
      '### Running tests',
      'Always through the helper script, never the test runner directly, never in watch mode and never in the background (a run that does not end holds the lock):',
      `- \`node ${tool} run -- ${bp.tdd?.testCommand ?? ''}\` runs the tests, one run at a time across all agents (a lock keeps parallel agents from running tests together). Runner arguments, such as one test file, go after the command.`,
      `- \`node ${tool} verify ${verifyCommandsOf(bp).map((c) => `"${c}"`).join(' ')}\` runs the verification commands and prints a pass or fail summary.`,
      `- \`node ${tool} coverage ${dir}/<spec file> <task>\` checks that every \`auto:\` criterion has an acceptance test, that no test names an unknown or deleted criterion, and that nothing is skipped or focused.`,
      `- \`node ${tool} check ${dir}/freeze_<NN>.sha\` tells whether frozen files changed.`);
  }
  lines.push('', '## Worktree',
    `Only when the leader names the worktree \`${WORKTREES_ROOT}/<task>/\` for your task:`,
    `- **Project files are in the worktree**: read, search and write code, tests and docs as \`${WORKTREES_ROOT}/<task>/<path>\`, never the copies in the project folder, which belong to other work.`,
    `- **The task folder and the helper script stay in the project folder**: write \`${dir}/...\` and \`node ${tool}\` as always, and run every command from the project folder, without \`cd\`.`,
    `- **Commands**: add \`--worktree <task>\` right after ${worktreeCommandsOf(bp)}${tdd ? `, for example \`node ${tool} run --worktree <task> -- ${bp.tdd?.testCommand ?? ''}\`; the test command runs inside the worktree, so its own file arguments start there` : ''}. The other commands of the helper script take \`${WORKTREES_ROOT}/<task>/<path>\` as it is.`,
    `- In code, tests and docs, write paths from the project root, without \`${WORKTREES_ROOT}/<task>/\`.`);
  lines.push('', '## Comments in code and tests',
    'Code and tests are committed: their comments say why in terms of the product (a rule, a constraint, a trade-off), so a teammate understands them without the task folders.',
    '- **Never in code or tests**: task folder paths or `.work/`, `.claude/worktrees/` paths, step files (`02_spec-writer_contract.md`), `_v2` files, `00_input.md`, `handoff.md`, freeze files, the spec\'s or the contract\'s question numbers ("contract Q5"), the task\'s history ("changed from 50000 in task X"; git keeps it), the user\'s words or who decided what.',
    tdd
      ? '- **The one exception**: the acceptance tests keep their `[<task>]` tag and `AC-<n>:` titles, which the coverage check reads, also when a later task edits them. Nowhere else does an `AC-<n>` appear.'
      : '- `AC-<n>` numbers belong to the task folder: never in code or in the result files.',
    `- \`node ${tool} clean --task <task> --work ${outputDirOf(bp)}\` finds those details in the code files the task changed (only the lines added since the last commit in a file git tracks) and fails until they are gone.`);
  lines.push('', '## Docs',
    'The project docs are what teammates read to understand the project: they must match it when a task ends. After a verification without a failed criterion, the docs the spec names are created or brought up to date, from the frozen spec and contract, the verification report and the code: never before, and never for a stopped task.',
    '',
    '- **The spec names them**: its `Docs` line lists every doc the task creates or updates, or says `none` and why (a refactor that changes no behavior), so the user approves them with the criteria. To find them, look through the project\'s docs (`README*`, `docs/`, API references, usage guides) for statements the change makes wrong or incomplete.',
    '- **The current state only**: write what is true now. Where the behavior changed, rewrite the text instead of adding a note; git keeps the history. Keep each doc\'s own structure, style and language.',
    '- **`CHANGELOG.md`**: only when the project already keeps one, add one entry for the change in its own format (under its unreleased section when it has one); never rewrite earlier entries.',
    '- **`CLAUDE.md`** and other instruction files for agents: only when the spec names one, and then only the statements the change made wrong; never their working rules: those change only in the leader\'s Lessons step, with the user\'s approval.',
    '- **Never in a doc**: task folder paths or `.work/`, `.claude/worktrees/` paths, task names, `AC-<n>` numbers (they belong to one task), `_v2` files, `00_input.md`, `handoff.md`, freeze or step files, dates of changes outside a changelog, the user\'s words or who decided what, change history ("changed from ..."), secrets or personal data.',
    `- \`node ${tool} docs --work ${outputDirOf(bp)} <file>...\` finds those process details (work folder paths, \`AC-<n>\`, versioned or step files, \`00_input.md\`, \`handoff.md\`, freeze files) and fails until they are gone; in a doc git already tracks it checks only the lines the task added.`);
  if (docs !== null) {
    lines.push('', '### Result docs',
      `Result docs are the committed description of each finished feature, one per file: \`${docs}/<group>/<feature>.md\`. \`<group>\` is a product area (\`checkout\`, \`accounts\`), not the area column of the AC table; \`<feature>\` is one feature unit, in lowercase letters, digits and hyphens. A later task that changes the feature rewrites its file. Write it in the language of the user's request, with the headings in that language:`,
      '',
      '```markdown',
      '# <feature>',
      '',
      '## What it does',
      'What a user or a caller sees and can do now, with the failure and empty cases.',
      '',
      '## Rules',
      `- <a rule that always holds> (checked by <${tdd ? 'the test file' : 'how it is checked'}>)`,
      '',
      '## States',
      '(only when there are states) each state and what moves it to another.',
      '',
      '## Limits',
      'Constraints accepted on purpose, and what it does not do.',
      '',
      '## Code',
      'The main modules, endpoints or screens, by path.',
      '```');
  }
  lines.push('', '## What each step records',
    '- **Spec**: the spec above.',
    ...(hasContract ? ['- **Contract**: the contract above, naming the spec it is based on.'] : []),
    ...(tdd ? ['- **Acceptance tests**: a table `| AC | File | Test | Why it fails (red) |` and the coverage result.'] : []),
    `- **Build**: what changed and where, ${tdd ? 'the unit tests added and seen green, ' : ''}the decisions you made, and what is left.`,
    `- **Verification**: each criterion with pass, fail or left for the user; ${tdd ? 'the commands with one or two lines of results; ' : ''}for each failure, its cause and the build role that should fix it.`);
  return `${lines.join('\n')}\n`;
}
