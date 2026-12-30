// @ts-check
// Preview text shown to the user before approval. Everything the install will do must be visible here, because the approval code covers exactly this plan.
import {
  agentNameOf, claudeMdLines, conventionsNameOf, docsDirOf, fixRoundsOf, isTddHarness, outputDirOf, stepFileOf, verifyCommandsOf,
} from './blueprint.mjs';
import { buildHookGroup, hookScriptPath, scopeLabel } from './recipes.mjs';
import { renderSettingsAdditions } from './render.mjs';
import { linkedPeerOf } from './links.mjs';
import { CLAUDE_MD_FILE, CLAUDE_MD_SECTIONS, DECISIONS_FILE, HANDOFF_FILE, INPUT_FILE, WORK_GITIGNORE, WORK_ROOT, WORKTREE_INCLUDE_FILE } from './constants.mjs';
import { docsRoleOf, freezePointsOf, isUnderWork, taskDirOf, toolPathOf } from './orchestrator.mjs';
import { BACKUPS_DIR } from './apply.mjs';
import { describeChanges } from './changes.mjs';
import { formatHunks, lineDiff } from './diff.mjs';
import { hasMessage, kindText, recipeText, t } from './messages.mjs';

/** @typedef {import('./types.mjs').Blueprint} Blueprint */
/** @typedef {import('./types.mjs').Issue} Issue */
/** @typedef {import('./types.mjs').Recipe} Recipe */
/** @typedef {import('./types.mjs').HookGroup} HookGroup */
/** @typedef {import('./types.mjs').PlanResult} PlanResult */
/** @typedef {import('./types.mjs').Conventions} Conventions */
/** @typedef {import('./types.mjs').Lang} Lang */
/** @typedef {import('./types.mjs').PlanEntry} PlanEntry */

/**
 * Quotes an argument only when it contains whitespace, so the shown command can be copied as-is.
 * @param {string} arg
 * @returns {string}
 */
const quoteArg = (arg) => (/\s/.test(arg) ? `"${arg.replace(/"/g, '\\"')}"` : arg);

/**
 * The exact command string a group's command handler will run (command followed by args).
 * @param {HookGroup} group
 * @returns {string | null} null when the group has no command handler
 */
function commandOf(group) {
  const h = group.hooks.find((x) => x.type === 'command');
  if (!h || typeof h.command !== 'string') return null;
  return [h.command, ...(h.args ?? []).map(quoteArg)].join(' ');
}

/**
 * The line that says what a hook runs: the exact command (never translated), or that it is a prompt hook.
 * @param {HookGroup} group
 * @param {Lang} lang
 * @returns {string}
 */
function typeLine(group, lang) {
  const cmd = commandOf(group);
  return cmd === null ? t(lang, 'preview.hook.typePrompt') : t(lang, 'preview.hook.command', { command: cmd });
}

/**
 * The lines of a hook after its title line: what it does and what it runs (each indented by three spaces).
 * @param {Recipe} recipe
 * @param {HookGroup} group
 * @param {Lang} lang
 * @returns {string[]}
 */
const hookDetailLines = (recipe, group, lang) => [
  `   ${t(lang, 'preview.hook.whatItDoes', { summary: recipeText(lang, recipe, 'summary') })}`,
  `   ${typeLine(group, lang)}`,
];

/**
 * The code conventions block: which roles get the skill and every rule with its confidence and evidence.
 * Why every rule, never shortened: these rules become instructions for the linked agents, so the user approves each one.
 * The section titles and rule texts are the blueprint's (already in the user's language); the confidence is a token.
 * @param {string} harnessName
 * @param {Conventions} conventions
 * @param {Lang} lang
 * @returns {string[]}
 */
function conventionsLines(harnessName, conventions, lang) {
  const out = [t(lang, 'preview.section.conventions', { name: conventionsNameOf(harnessName), roles: conventions.roles.join(', ') })];
  out.push(conventions.commit === null
    ? t(lang, 'preview.conventions.analyzed', { date: conventions.analyzedAt })
    : t(lang, 'preview.conventions.analyzedCommit', { date: conventions.analyzedAt, commit: conventions.commit }));
  for (const section of conventions.sections) {
    out.push(section.title);
    for (const rule of section.rules) {
      out.push(`- (${rule.confidence}) ${rule.text}`, `  ${t(lang, 'preview.conventions.evidence', { files: rule.evidence.join(', ') })}`);
    }
  }
  return out;
}

/**
 * The `[CLAUDE.md]` block: the whole file the plan creates, with the evidence under each line. In a block of its own,
 * because the file concerns every conversation of the project and not only the harness.
 * @param {import('./types.mjs').ClaudeMd} claudeMd
 * @param {Lang} lang
 * @returns {string[]}
 */
function claudeMdPreview(claudeMd, lang) {
  const out = ['', t(lang, 'preview.section.claudeMd', { path: CLAUDE_MD_FILE })];
  const lines = claudeMdLines(claudeMd);
  for (const { key, heading } of CLAUDE_MD_SECTIONS) {
    const own = lines.filter((l) => l.section === key);
    if (own.length === 0) continue;
    out.push(`# ${heading}`);
    for (const l of own) out.push(`- ${l.text}`, `  ${t(lang, 'preview.conventions.evidence', { files: l.evidence.join(', ') })}`);
  }
  return out;
}

/**
 * The workflow of a harness as the preview's one line: the leader's checks and gates between the agents' steps, each
 * step with its stage and the file it writes, so the user sees who works when, where the results go and where the run
 * stops for them.
 * @param {Blueprint} bp
 * @param {Blueprint | undefined} peer the linked harness, when the plan has one
 * @param {Lang} lang
 * @returns {string[]}
 */
function workflowSteps(bp, peer, lang) {
  const dir = taskDirOf(bp);
  const rounds = fixRoundsOf(bp);
  /** @type {string[]} */
  const steps = [];
  /** @param {import('./types.mjs').FlowStep} f */
  const key = (f) => (f.stage === 'verify' ? 'preview.workflow.stepFixRounds'
    : f.stage === 'review' ? 'preview.workflow.stepRevisionRounds' : 'preview.workflow.step');
  /** @param {import('./types.mjs').FlowStep} f */
  const stepText = (f) => t(lang, key(f), {
    role: f.role, stage: t(lang, `stage.${f.stage}`),
    path: `${dir}/${f.stage === 'research' ? `${String(f.step).padStart(2, '0')}_${f.role}_<angle>.md` : stepFileOf(f)}`,
    rounds,
  });
  const flow = [...bp.flow].sort((a, b) => a.step - b.step);
  if (bp.kind === 'planning') {
    steps.push(t(lang, 'preview.workflow.statusCheck'), t(lang, 'preview.workflow.interview', { path: `${dir}/${INPUT_FILE}` }));
    for (const f of flow) {
      if (f.stage === 'record') steps.push(t(lang, 'preview.workflow.decision'));
      steps.push(stepText(f));
    }
    return steps;
  }
  steps.push(t(lang, 'preview.workflow.taskCheck', { path: `${dir}/${INPUT_FILE}` }));
  if (peer !== undefined) steps.push(t(lang, 'preview.workflow.handoff', { path: `${taskDirOf(peer)}/${HANDOFF_FILE}` }));
  const freezes = freezePointsOf(bp);
  for (const f of flow) {
    steps.push(stepText(f));
    if (f.stage === 'spec') steps.push(t(lang, 'preview.workflow.approval'));
    if (freezes.some((p) => p.after === f)) steps.push(t(lang, 'preview.workflow.freeze'));
  }
  const docs = docsDirOf(bp);
  const docsRole = docsRoleOf(bp);
  if (docsRole !== null) {
    steps.push(docs !== null
      ? t(lang, 'preview.workflow.docsWithResult', { role: docsRole, path: `${docs}/<group>/<feature>.md` })
      : t(lang, 'preview.workflow.docs', { role: docsRole }));
  }
  steps.push(t(lang, 'preview.workflow.report'), t(lang, 'preview.workflow.lessons'));
  return steps;
}

/**
 * The method block: the folder, whether it is committed, the gates, the test-first commands, the rounds and the helper
 * script. Commands and paths are shown exactly as the generated files hold them.
 * @param {Blueprint} bp
 * @param {Lang} lang
 * @returns {string[]}
 */
function methodLines(bp, lang) {
  const root = outputDirOf(bp);
  /** @type {string[]} */
  const out = [];
  if (bp.kind === 'planning') {
    out.push(t(lang, 'preview.method.topicFolder', { dir: taskDirOf(bp), decisions: `${root}/${DECISIONS_FILE}` }));
  } else {
    out.push(t(lang, 'preview.method.taskFolder', { dir: taskDirOf(bp) }));
    out.push(t(lang, 'preview.method.docs'));
    const docs = docsDirOf(bp);
    if (docs !== null) out.push(t(lang, 'preview.method.resultDocs', { path: `${docs}/<group>/<feature>.md` }));
  }
  if (isUnderWork(bp)) out.push(t(lang, 'preview.method.notCommitted', { path: WORK_GITIGNORE, root: WORK_ROOT }));
  if (bp.kind === 'planning') {
    out.push(t(lang, 'preview.method.revisionRounds', { count: fixRoundsOf(bp) }));
    return out.map((l) => `- ${l}`);
  }
  out.push(t(lang, 'preview.method.approval'));
  if (isTddHarness(bp)) {
    out.push(t(lang, 'preview.method.testFirst', { command: bp.tdd?.testCommand ?? '' }));
    out.push(t(lang, 'preview.method.verify', { commands: verifyCommandsOf(bp).join(' · ') }));
  }
  out.push(t(lang, 'preview.method.fixRounds', { count: fixRoundsOf(bp) }));
  out.push(t(lang, 'preview.method.tool', { path: toolPathOf(bp) }));
  return out.map((l) => `- ${l}`);
}

/**
 * The blocks of one harness: roles, interview (planning), workflow, links (linked pair), code conventions and hooks.
 * Every block starts with an empty line. `peers` are the other blueprints of the plan (empty for a single harness, so
 * no link block or plan handoff step appears).
 * The role responsibilities, interview questions and output names are the blueprint's (already in the user's language).
 * @param {Blueprint} bp
 * @param {Map<string, Blueprint>} peers
 * @param {Map<string, Recipe>} recipes
 * @param {Lang} lang
 * @returns {string[]}
 */
function harnessLines(bp, peers, recipes, lang) {
  const out = [];
  out.push('', t(lang, 'preview.section.roles'));
  for (const r of bp.roles) {
    const model = t(lang, 'preview.role.model', { model: r.model ?? 'inherit' });
    out.push(`- ${agentNameOf(bp.name, r.id)} · ${r.responsibility} · ${r.tools.join(', ')} · ${model}`);
  }

  // Every question is shown in full: the entry skill asks exactly these, so the user approves each one.
  const isPlanning = bp.kind === 'planning';
  if (isPlanning) {
    out.push('', t(lang, 'preview.section.interview', { name: bp.name }));
    (bp.interview ?? []).forEach((q, i) => out.push(`${i + 1}. ${q}`));
  }

  // The linked harness of a pair (its blueprint is among the peers once the plan checks passed).
  const link = linkedPeerOf(bp, peers);
  const peer = link?.peer;

  out.push('', t(lang, 'preview.section.workflow'));
  const dir = outputDirOf(bp);
  // The command and the arrows are the same in every language, so the line is joined here, not in the catalog.
  out.push([`/${bp.name}`, ...workflowSteps(bp, peer, lang)].join(' → '));

  out.push('', t(lang, 'preview.section.method'), ...methodLines(bp, lang));

  if (peer !== undefined) {
    out.push('', t(lang, 'preview.section.links'));
    out.push(isPlanning
      ? t(lang, 'preview.links.feeds', { peer: peer.name, file: HANDOFF_FILE, dir: taskDirOf(bp) })
      : t(lang, 'preview.links.buildsFrom', { peer: peer.name, path: `${taskDirOf(peer)}/${HANDOFF_FILE}` }));
  }

  if (bp.conventions) out.push('', ...conventionsLines(bp.name, bp.conventions, lang));

  out.push('', t(lang, 'preview.section.hooks'));
  if (bp.hooks.length === 0) out.push(` ${t(lang, 'preview.hooks.none')}`);
  bp.hooks.forEach((h, i) => {
    const recipe = recipes.get(h.recipe);
    if (!recipe) { out.push(`${i + 1}. ${t(lang, 'preview.hooks.unknownRecipe', { recipe: h.recipe })}`); return; }
    out.push(`${i + 1}. ${recipeText(lang, recipe, 'title')} · ${recipe.event} · ${scopeLabel(h.scope, lang)}`);
    out.push(...hookDetailLines(recipe, buildHookGroup(recipe, h.params), lang));
    // The script is a project file shared by harnesses, so the user should know removing this harness does not remove it.
    if (recipe.type === 'command') {
      out.push(`   ${t(lang, 'preview.hook.script', { path: hookScriptPath(recipe.id) })}`);
    }
  });
  return out;
}

/**
 * Shown after the files of an edit plan that replaces or deletes a file (apply copies each one there first).
 * @param {Lang} lang
 * @returns {string}
 */
const backupLine = (lang) => t(lang, 'preview.backup', { dir: BACKUPS_DIR });

/**
 * The `== <name>` line of one harness of a pair or of an edit plan with several harnesses.
 * @param {Blueprint} bp
 * @param {Lang} lang
 * @returns {string}
 */
const harnessHeader = (bp, lang) => t(lang, 'preview.harness', { name: bp.name, kind: kindText(lang, bp.kind), roles: bp.roles.length, hooks: bp.hooks.length });

/**
 * The head of an install preview: the header line and the harness sections (a `== <name>` block per harness of a pair).
 * @param {Blueprint[]} bps
 * @param {Map<string, Recipe>} recipes
 * @param {{ fileCount: number, protectionLabel: string, lang: Lang }} counts
 * @returns {string[]}
 */
function installHeadLines(bps, recipes, { fileCount, protectionLabel, lang }) {
  const out = [];
  if (bps.length === 1) {
    const [bp] = bps;
    out.push(t(lang, 'preview.header.single', {
      name: bp.name, kind: kindText(lang, bp.kind), roles: bp.roles.length, files: fileCount, hooks: bp.hooks.length, protection: protectionLabel,
    }));
    out.push(...harnessLines(bp, new Map(), recipes, lang));
  } else {
    const hookCount = bps.reduce((n, bp) => n + bp.hooks.length, 0);
    out.push(t(lang, 'preview.header.pair', {
      names: bps.map((bp) => bp.name).join(' + '), harnesses: bps.length, files: fileCount, hooks: hookCount, protection: protectionLabel,
    }));
    for (const bp of bps) {
      const peers = new Map(bps.filter((o) => o !== bp).map((o) => [o.name, o]));
      out.push('', harnessHeader(bp, lang));
      out.push(...harnessLines(bp, peers, recipes, lang));
    }
  }
  return out;
}

/**
 * The head of an edit preview: the header line, a `[Changes · <name>]` block per installed harness the plan updates
 * (a new harness has none: its sections show all of it), a `== removed: <name>` line per harness the plan removes, then
 * the harness sections as in an install preview. One harness and no removal keeps the install layout (and the install
 * header when it is new); otherwise every harness gets a `== <name>` block and the header names what happens to each
 * (`edit` for an installed harness, `install` for a new one, `remove` for a removed one). The link sections use the
 * plan's other blueprints and the recorded blueprints of the linked installed harnesses, as the files were rendered.
 * @param {Blueprint[]} bps
 * @param {PlanResult} plan
 * @param {Map<string, Recipe>} recipes
 * @param {{ fileCount: number, protectionLabel: string, lang: Lang }} counts
 * @returns {string[]}
 */
function editHeadLines(bps, plan, recipes, { fileCount, protectionLabel, lang }) {
  const ctx = plan.editContext ?? { previous: {}, linked: {}, overridden: {}, removed: [] };
  const isUpdate = (/** @type {Blueprint} */ bp) => Object.hasOwn(ctx.previous, bp.name);
  /** @param {Blueprint} bp @returns {Map<string, Blueprint>} */
  const peersOf = (bp) => new Map([...Object.entries(ctx.linked), ...bps.filter((o) => o !== bp).map((o) => /** @type {[string, Blueprint]} */ ([o.name, o]))]);
  // Why a removal always takes the layout of several harnesses: the header must say what is removed, and a removal-only
  // plan has no blueprint whose header line could be used.
  const single = bps.length === 1 && ctx.removed.length === 0;
  const out = [];
  if (single) {
    const [bp] = bps;
    out.push(t(lang, isUpdate(bp) ? 'preview.header.singleEdit' : 'preview.header.single', {
      name: bp.name, kind: kindText(lang, bp.kind), roles: bp.roles.length, files: fileCount, hooks: bp.hooks.length, protection: protectionLabel,
    }));
  } else {
    const parts = [];
    const edited = bps.filter(isUpdate).map((bp) => bp.name);
    const added = bps.filter((bp) => !isUpdate(bp)).map((bp) => bp.name);
    if (edited.length > 0) parts.push(t(lang, 'preview.header.partEdit', { names: edited.join(', ') }));
    if (added.length > 0) parts.push(t(lang, 'preview.header.partInstall', { names: added.join(', ') }));
    if (ctx.removed.length > 0) parts.push(t(lang, 'preview.header.partRemove', { names: ctx.removed.map((r) => r.name).join(', ') }));
    out.push(t(lang, 'preview.header.multi', {
      parts: parts.join('; '), harnesses: bps.length + ctx.removed.length, files: fileCount, protection: protectionLabel,
    }));
  }

  for (const bp of bps) {
    if (!isUpdate(bp)) continue;
    const previous = ctx.previous[bp.name];
    out.push('', t(lang, 'preview.section.changes', { name: bp.name }));
    // A record is user-editable JSON: without a valid recorded blueprint there is nothing to compare with.
    out.push(...(previous === null ? [t(lang, 'preview.changes.noBlueprint')] : describeChanges(previous, bp, recipes, lang)));
  }

  for (const r of ctx.removed) out.push('', t(lang, 'preview.removed', { name: r.name, kind: kindText(lang, r.kind), files: r.files }));

  if (single) {
    out.push(...harnessLines(bps[0], peersOf(bps[0]), recipes, lang));
  } else {
    for (const bp of bps) {
      out.push('', harnessHeader(bp, lang));
      out.push(...harnessLines(bp, peersOf(bp), recipes, lang));
    }
  }
  return out;
}

/**
 * The `[Your edited files]` block of an edit preview: first each file an override writes, with its line diff from the
 * current file to the proposed content (every changed line, never shortened), then each file left as the user edited it
 * (`skip`), one line each; both in the order of the files. Why the overrides first: their content is what the user
 * approves. Empty when there are neither.
 * @param {PlanResult} plan
 * @param {Lang} lang
 * @returns {string[]}
 */
function editedFilesLines(plan, lang) {
  const overridden = plan.editContext?.overridden ?? {};
  const out = [];
  for (const e of plan.entries) {
    if (!Object.hasOwn(overridden, e.path)) continue;
    out.push(t(lang, 'preview.edited.diffTitle', { path: e.path }));
    // The hunks are file lines in diff form (`@@ line <n>`, `- `, `+ `): a format, never translated.
    const hunks = formatHunks(lineDiff(overridden[e.path], e.content));
    out.push(...(hunks.length > 0 ? hunks : [t(lang, 'preview.edited.noChangedLines')]));
  }
  for (const e of plan.entries) {
    if (e.status === 'skip' && !Object.hasOwn(overridden, e.path)) out.push(t(lang, 'preview.edited.kept', { path: e.path }));
  }
  return out.length > 0 ? ['', t(lang, 'preview.section.editedFiles'), ...out] : [];
}

/**
 * The settings.json entry a preview line names: `hooks.<event> (<matcher>): <command>` (`prompt` for a prompt hook).
 * @param {string} event
 * @param {HookGroup} group
 * @returns {string}
 */
const hookEntryText = (event, group) => `hooks.${event}${group.matcher ? ` (${group.matcher})` : ''}: ${commandOf(group) ?? 'prompt'}`;

/**
 * The reason of an entry in the chosen language: from its catalog key when it has one, else its (English) text.
 * Why the fallback: an entry made without a key (or with a key the catalogs no longer have) must still show why.
 * @param {PlanEntry} e an entry with a reason
 * @param {Lang} lang
 * @returns {string}
 */
const reasonText = (e, lang) => (typeof e.reasonKey === 'string' && hasMessage(e.reasonKey)
  ? t(lang, e.reasonKey, e.reasonParams ?? {})
  : e.reason ?? '');

/**
 * The `[Files]` block: every entry with its reason (when it has one), and settings.json when the plan changes it. The
 * status tokens (`[new]`, `[changed]`, ...), the paths and the code of a conflict that has one (`RESTORE_CHANGED_SINCE`,
 * printed before its reason) are anchors, never translated.
 * @param {PlanResult} plan
 * @param {string} settingsNote what the settings line adds after the path ('' for none)
 * @param {Lang} lang
 * @returns {string[]}
 */
function filesLines(plan, settingsNote, lang) {
  const out = ['', t(lang, 'preview.section.files')];
  for (const e of plan.entries) {
    out.push(` [${e.status}] ${e.path}`);
    // Every entry with a reason shows it: a conflict, and in an edit plan a deleted, skipped or restored file. An
    // install plan sets a reason on conflicts only, so its file list does not change.
    if (e.reason) out.push(`   ${e.code ? `${e.code}: ` : ''}${reasonText(e, lang)}`);
  }
  if (plan.settings) out.push(` [changed] .claude/settings.json${settingsNote}`);
  return out;
}

/**
 * Whether apply copies a file the user works with to the backup: a harness or project file it replaces or deletes, or
 * settings.json when it exists. Updated records alone are left out: they change with every edit.
 * @param {PlanResult} plan
 * @returns {boolean}
 */
const backsUp = (plan) => plan.entries.some((e) => e.status === 'delete' || (e.status === 'update' && e.kind !== 'record'))
  || (plan.settings !== null && plan.settings.before !== null);

/** @param {string[]} names @param {Lang} lang @returns {string} */
const exceptionList = (names, lang) => (names.length === 0 ? t(lang, 'protection.exceptionsNone') : names.join(', '));

/**
 * The preview of a protection plan (`plan --protection`): the header with the level before and after, what the target
 * level does and its exceptions, each settings.json entry removed (`- `) or added (`+ `), the files, the backup line,
 * the issues and the approval code.
 * The level names (`full`, `deny-only`, `off`) are the values of `--protection`, so they stay as they are.
 * @param {PlanResult} plan a plan with `protection`
 * @param {Lang} lang
 * @returns {string}
 */
function formatProtectionPreview(plan, lang) {
  const ctx = /** @type {import('./types.mjs').ProtectionContext} */ (plan.protection);
  const out = [t(lang, 'protection.header', { current: ctx.current, target: ctx.target })];
  // What the target level does, as the protection preview states it.
  out.push(` ${t(lang, `protection.level.${ctx.target}`)}`);
  const before = exceptionList(ctx.currentExceptions, lang);
  const after = exceptionList(ctx.targetExceptions, lang);
  out.push(` ${t(lang, 'protection.exceptions', { list: before === after ? after : `${before} ⇒ ${after}` })}`);
  // Every level the user sets is kept, `full` included (see keptProtectionChoice), so the line is said for each.
  out.push(` ${t(lang, 'protection.laterKept')}`);

  out.push('', t(lang, 'preview.section.settings', { path: '.claude/settings.json' }));
  if (plan.settings) {
    const removed = plan.settings.removed ?? { denyRules: [], hooks: [] };
    for (const rule of removed.denyRules) out.push(`- permissions.deny: "${rule}"`);
    for (const { event, group } of removed.hooks) out.push(`- ${hookEntryText(event, group)}`);
    for (const rule of plan.settings.added.denyRules) out.push(`+ permissions.deny: "${rule}"`);
    for (const { event, group } of plan.settings.added.hooks) out.push(`+ ${hookEntryText(event, group)}`);
  } else {
    out.push(t(lang, plan.issues.some((i) => i.code === 'SETTINGS_PARSE') ? 'protection.settingsParse' : 'protection.noChanges'));
  }

  out.push(...filesLines(plan, '', lang));
  if (backsUp(plan)) out.push('', backupLine(lang));
  const problems = plan.issues.filter((i) => i.level === 'error' || i.level === 'warning');
  if (problems.length > 0) out.push('', formatIssues(problems, lang));
  // The approval line is an anchor the skills read in every language.
  out.push('', `Approval code: ${plan.digest}`);
  return out.join('\n');
}

/**
 * The `[Restored content]` block of a restore preview: what the restore writes, for every file it writes, in the order
 * of the files. A file it puts back over the current one (`update`) shows every changed line from the current file to
 * the backup copy, a file it writes again (`new`) its whole content as added lines; neither is ever shortened. An
 * install record shows one line instead: it is long JSON that holds no hook, and it is put back exactly as the backup
 * holds it. Empty when the restore writes nothing.
 * Why every line: a backup is local and anyone can change it, so the user must see what the approval writes.
 * @param {PlanResult} plan a plan with `restore` (and `restoreCurrent`)
 * @param {Lang} lang
 * @returns {string[]}
 */
function restoredContentLines(plan, lang) {
  const current = plan.restoreCurrent ?? {};
  const out = [];
  for (const e of plan.entries) {
    if (e.status !== 'update' && e.status !== 'new') continue;
    if (e.kind === 'record') {
      out.push(t(lang, 'restore.content.record', { path: e.path }));
      continue;
    }
    // The diff lines are file lines in diff form (`@@ line <n>`, `- `, `+ `): a format, never translated.
    if (e.status === 'new') {
      out.push(t(lang, 'restore.content.newTitle', { path: e.path }));
      const lines = lineDiff('', e.content).map((d) => `+ ${d.line}`);
      out.push(...(lines.length > 0 ? lines : [t(lang, 'restore.content.empty')]));
    } else {
      out.push(t(lang, 'restore.content.diffTitle', { path: e.path }));
      const hunks = formatHunks(lineDiff(current[e.path] ?? '', e.content));
      out.push(...(hunks.length > 0 ? hunks : [t(lang, 'preview.edited.noChangedLines')]));
    }
  }
  return out.length > 0 ? ['', t(lang, 'preview.section.restoredContent'), ...out] : [];
}

/**
 * The preview of a restore plan (`plan --restore`): the header with the backup and the time of the change it undoes,
 * what a restore does (or that there is nothing to restore), what it writes (restoredContentLines), the files with the
 * reason of each (a conflict with its code), the backup line when the restore replaces or deletes a file (apply backs
 * it up, records included), the issues (the checks of what it writes) and the approval code.
 * @param {PlanResult} plan a plan with `restore`
 * @param {Lang} lang
 * @returns {string}
 */
function formatRestorePreview(plan, lang) {
  const ctx = /** @type {import('./types.mjs').RestoreContext} */ (plan.restore);
  const out = [t(lang, 'restore.header', { stamp: ctx.stamp, at: ctx.at })];
  out.push(` ${t(lang, plan.entries.some((e) => e.status !== 'same') ? 'restore.summary' : 'restore.nothing')}`);
  if (ctx.kept !== undefined) out.push(` ${t(lang, 'restore.kept', { files: ctx.kept.join(', ') })}`);
  out.push(...restoredContentLines(plan, lang));
  out.push(...filesLines(plan, '', lang));
  if (plan.entries.some((e) => e.status === 'update' || e.status === 'delete')) out.push('', backupLine(lang));
  const problems = plan.issues.filter((i) => i.level === 'error' || i.level === 'warning');
  if (problems.length > 0) out.push('', formatIssues(problems, lang));
  // The approval line is an anchor the skills read in every language.
  out.push('', `Approval code: ${plan.digest}`);
  return out.join('\n');
}

/**
 * Renders the preview of one blueprint, or of a linked pair (an array of two, in the order they were planned). The last
 * line is always the approval code. An array of one previews exactly like the blueprint alone.
 * A pair shows one header line for the install, then a `== <name>` block per harness, then the shared protection, files
 * and issues: one preview and one approval code cover both harnesses.
 * An edit plan (`plan.edit`) adds the edit header, the change summaries and the removed harnesses (editHeadLines), the
 * `[Your edited files]` block before the files, and after the files the backup line when a file or settings.json is
 * replaced or deleted. It may hold any number of blueprints, none when it only removes harnesses. An install preview
 * does not change.
 * When the user set the protection level (`plan.protectionChoice`: `full`, `deny-only` or `off`), the protection block
 * says it is kept as set. A protection plan (`plan.protection`, no blueprints) has a preview of its own (formatProtectionPreview),
 * and so does a restore plan (`plan.restore`, formatRestorePreview).
 * `opts.lang` is the language of the text (default English, which is byte-identical to the output before languages
 * existed); the anchors (codes, `[error]`/`[warning]`, status tokens, paths, commands, `Approval code:`) never change.
 * @param {Blueprint | Blueprint[]} bpInput
 * @param {PlanResult} plan
 * @param {Map<string, Recipe>} recipes
 * @param {{ lang?: Lang }} [opts]
 * @returns {string}
 */
export function formatPreview(bpInput, plan, recipes, opts = {}) {
  const lang = opts.lang ?? 'en';
  if (plan.protection !== undefined) return formatProtectionPreview(plan, lang);
  if (plan.restore !== undefined) return formatRestorePreview(plan, lang);
  const bps = Array.isArray(bpInput) ? bpInput : [bpInput];
  const edit = plan.edit === true;
  // The protection is shared by the whole project; the plan checks keep it equal for both blueprints of a pair. An edit
  // plan that only removes harnesses has no blueprint, and asks for no protection: it keeps whatever is installed.
  const asksProtection = bps.length > 0 && bps[0].projectBaseline.envProtection;
  const fileCount = plan.entries.filter((e) => e.kind !== 'record').length;
  // A blueprint without protection never removes protection that is already installed, so "off" would be misleading there.
  const keepsExisting = !asksProtection && plan.protectionInstalled;
  // The level the user set with `plan --protection` wins over the blueprint: this plan leaves the protection alone.
  const choice = plan.protectionChoice;
  const protectionLabel = choice !== undefined
    ? t(lang, 'preview.protectionLabel.choice', { level: choice })
    : t(lang, asksProtection ? 'preview.protectionLabel.on' : keepsExisting ? 'preview.protectionLabel.kept' : 'preview.protectionLabel.off');
  const out = edit
    ? editHeadLines(bps, plan, recipes, { fileCount, protectionLabel, lang })
    : installHeadLines(bps, recipes, { fileCount, protectionLabel, lang });
  const additionsOnly = ` ${t(lang, 'preview.files.additionsOnly')}`;

  out.push('', t(lang, 'preview.section.protection'));
  if (choice !== undefined) {
    out.push(` ${t(lang, 'preview.protection.choiceKept', { level: choice })}`);
  } else if (keepsExisting && bps.length === 0) {
    out.push(` ${t(lang, 'preview.protection.keptByRemoval')}`);
  } else if (keepsExisting) {
    out.push(` ${t(lang, bps.length === 1 ? 'preview.protection.keptOne' : 'preview.protection.keptMany')}`);
  } else if (!asksProtection) {
    out.push(` ${t(lang, 'preview.protection.off')}`);
  } else if (!plan.settings && plan.entries.filter((e) => e.path === hookScriptPath('env-guard')).every((e) => e.status === 'same')) {
    // Only the env-guard script belongs to the protection. Harness hook scripts are project-owned too, but a new one must
    // not make the existing protection look not installed.
    out.push(` ${t(lang, 'preview.protection.installed')}`);
  } else {
    const additions = renderSettingsAdditions(bps[0], recipes);
    if (plan.settings) {
      out.push(` [changed] .claude/settings.json${additionsOnly}`);
      for (const rule of plan.settings.added.denyRules) out.push(`   + permissions.deny: "${rule}"`);
      for (const { event, group } of plan.settings.added.hooks) out.push(`   + ${hookEntryText(event, group)}`);
    }
    for (const { event, group } of additions.hooks) {
      const recipe = [...recipes.values()].find((r) => r.event === event && r.scopes.includes('project'));
      if (!recipe) continue;
      out.push(` · ${recipeText(lang, recipe, 'title')} · ${recipe.event} · ${scopeLabel('project', lang)}`);
      out.push(...hookDetailLines(recipe, group, lang));
    }
  }

  // Each pattern on a line of its own with its reason: the user approves which local files get copied.
  const include = bps.find((bp) => bp.worktreeInclude)?.worktreeInclude;
  if (include) {
    out.push('', t(lang, 'preview.section.worktreeInclude', { path: WORKTREE_INCLUDE_FILE }));
    for (const { pattern, reason } of include) out.push(` · ${pattern} — ${reason}`);
  }

  const claudeMd = bps.find((bp) => bp.claudeMd)?.claudeMd;
  if (claudeMd) out.push(...claudeMdPreview(claudeMd, lang));

  if (edit) out.push(...editedFilesLines(plan, lang));

  out.push(...filesLines(plan, additionsOnly, lang));
  // Shown when apply copies a harness or project file, or settings.json, to the backup (see backsUp).
  if (edit && backsUp(plan)) out.push('', backupLine(lang));

  const problems = plan.issues.filter((i) => i.level === 'error' || i.level === 'warning');
  if (problems.length > 0) out.push('', formatIssues(problems, lang));

  // The approval line is an anchor the skills read in every language.
  out.push('', `Approval code: ${plan.digest}`);
  return out.join('\n');
}

/**
 * The message of an issue in the chosen language: from its catalog key and parameters when it has a key the catalogs
 * know, else its `message` (always English). Why the fallback: `message` is always set, so an issue made without a key
 * still prints, and a wrong key never hides an error from the user. The same holds for a message inside it (a
 * MessageRef parameter) whose key the catalogs do not know: the English message is printed instead of failing.
 * @param {Issue} issue
 * @param {Lang} [lang]
 * @returns {string}
 */
export function issueMessage(issue, lang = 'en') {
  if (typeof issue.key !== 'string' || !hasMessage(issue.key)) return issue.message;
  try {
    return t(lang, issue.key, issue.params ?? {});
  } catch {
    return issue.message;
  }
}

/**
 * One line per issue, errors first. The `[error]` / `[warning]` tags, the codes and the paths are anchors the skills act
 * on, so only the message after them follows the language.
 * @param {Issue[]} issues
 * @param {Lang} [lang] default English
 * @returns {string}
 */
export function formatIssues(issues, lang = 'en') {
  const sorted = [...issues.filter((i) => i.level === 'error'), ...issues.filter((i) => i.level !== 'error')];
  return sorted.map((i) => `${i.level === 'error' ? '[error]' : '[warning]'} ${i.code}${i.path ? ` (${i.path})` : ''}: ${issueMessage(i, lang)}`).join('\n');
}
