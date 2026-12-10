// @ts-check
// Preview text shown to the user before approval. Everything the install will do must be visible here, because the approval code covers exactly this plan.
import { agentNameOf, conventionsNameOf, outputDirOf } from './blueprint.mjs';
import { buildHookGroup, hookScriptPath, scopeLabel } from './recipes.mjs';
import { renderSettingsAdditions } from './render.mjs';
import { linkedPeerOf } from './links.mjs';
import { HANDOFF_FILE, INTERVIEW_FILE } from './constants.mjs';
import { BACKUPS_DIR } from './apply.mjs';
import { describeChanges } from './changes.mjs';
import { formatHunks, lineDiff } from './diff.mjs';

/** @typedef {import('./types.mjs').Blueprint} Blueprint */
/** @typedef {import('./types.mjs').Issue} Issue */
/** @typedef {import('./types.mjs').Recipe} Recipe */
/** @typedef {import('./types.mjs').HookGroup} HookGroup */
/** @typedef {import('./types.mjs').PlanResult} PlanResult */
/** @typedef {import('./types.mjs').Conventions} Conventions */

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
 * @param {Recipe} recipe
 * @param {HookGroup} group
 * @returns {string}
 */
function typeLine(recipe, group) {
  const cmd = commandOf(group);
  return cmd === null ? 'Type: prompt (no script)' : `Command: ${cmd}`;
}

/**
 * The code conventions block: which roles get the skill and every rule with its confidence and evidence.
 * Why every rule, never shortened: these rules become instructions for the linked agents, so the user approves each one.
 * @param {string} harnessName
 * @param {Conventions} conventions
 * @returns {string[]}
 */
function conventionsLines(harnessName, conventions) {
  const out = [`[Code conventions · ${conventionsNameOf(harnessName)} · for: ${conventions.roles.join(', ')}]`];
  out.push(`Analyzed ${conventions.analyzedAt}${conventions.commit === null ? '' : ` (commit ${conventions.commit})`}`);
  for (const section of conventions.sections) {
    out.push(section.title);
    for (const rule of section.rules) {
      out.push(`- (${rule.confidence}) ${rule.text}`, `  evidence: ${rule.evidence.join(', ')}`);
    }
  }
  return out;
}

/**
 * The blocks of one harness: roles, interview (planning), workflow, links (linked pair), code conventions and hooks.
 * Every block starts with an empty line. `peers` are the other blueprints of the plan (empty for a single harness, so
 * no link block or plan handoff step appears).
 * @param {Blueprint} bp
 * @param {Map<string, Blueprint>} peers
 * @param {Map<string, Recipe>} recipes
 * @returns {string[]}
 */
function harnessLines(bp, peers, recipes) {
  const out = [];
  out.push('', '[Roles]');
  for (const r of bp.roles) out.push(`- ${agentNameOf(bp.name, r.id)} · ${r.responsibility} · ${r.tools.join(', ')}`);

  // Every question is shown in full: the entry skill asks exactly these, so the user approves each one.
  const isPlanning = bp.kind === 'planning';
  if (isPlanning) {
    out.push('', `[Interview · asked by /${bp.name} before step 1]`);
    (bp.interview ?? []).forEach((q, i) => out.push(`${i + 1}. ${q}`));
  }

  // The linked harness of a pair (its blueprint is among the peers once the plan checks passed).
  const link = linkedPeerOf(bp, peers);
  const peer = link?.peer;

  out.push('', '[Workflow]');
  const dir = outputDirOf(bp);
  const steps = [...bp.flow].sort((a, b) => a.step - b.step).map((s) => `${s.role} (${dir}/<topic>/${s.output})`);
  if (isPlanning) steps.unshift(`interview (${dir}/<topic>/${INTERVIEW_FILE})`);
  if (!isPlanning && peer !== undefined) steps.unshift(`plan handoff (${outputDirOf(peer)}/<topic>/${HANDOFF_FILE})`);
  out.push(`/${bp.name} → ${steps.join(' → ')} → user review`);

  if (peer !== undefined) {
    out.push('', '[Links]');
    out.push(isPlanning
      ? `feeds /${peer.name}: each run of /${peer.name} starts from a ${HANDOFF_FILE} in ${dir}/<topic>/`
      : `builds from /${peer.name}: reads ${outputDirOf(peer)}/<topic>/${HANDOFF_FILE} before step 1`);
  }

  if (bp.conventions) out.push('', ...conventionsLines(bp.name, bp.conventions));

  out.push('', '[Hooks · owned by this harness]');
  if (bp.hooks.length === 0) out.push(' (none)');
  bp.hooks.forEach((h, i) => {
    const recipe = recipes.get(h.recipe);
    if (!recipe) { out.push(`${i + 1}. ${h.recipe} (unknown recipe)`); return; }
    out.push(`${i + 1}. ${recipe.title} · ${recipe.event} · ${scopeLabel(h.scope)}`);
    out.push(`   What it does: ${recipe.summary}`);
    out.push(`   ${typeLine(recipe, buildHookGroup(recipe, h.params))}`);
    // The script is a project file shared by harnesses, so the user should know removing this harness does not remove it.
    if (recipe.type === 'command') {
      out.push(`   Script: ${hookScriptPath(recipe.id)} (shared: one copy serves every harness that uses this recipe)`);
    }
  });
  return out;
}

// Shown after the files of an edit plan that replaces or deletes a file (apply copies each one there first).
const BACKUP_LINE = `Backup: every replaced or deleted file is copied to ${BACKUPS_DIR}/<apply time>/ first.`;

/**
 * The head of an install preview: the header line and the harness sections (a `== <name>` block per harness of a pair).
 * @param {Blueprint[]} bps
 * @param {Map<string, Recipe>} recipes
 * @param {{ fileCount: number, protectionLabel: string }} counts
 * @returns {string[]}
 */
function installHeadLines(bps, recipes, { fileCount, protectionLabel }) {
  const out = [];
  if (bps.length === 1) {
    const [bp] = bps;
    out.push(`Harness plan: ${bp.name}  (${bp.kind} harness · ${bp.roles.length} roles · ${fileCount} files · ${bp.hooks.length} hooks · project protection ${protectionLabel})`);
    out.push(...harnessLines(bp, new Map(), recipes));
  } else {
    const hookCount = bps.reduce((n, bp) => n + bp.hooks.length, 0);
    out.push(`Harness plan: ${bps.map((bp) => bp.name).join(' + ')}  (linked pair · ${bps.length} harnesses · ${fileCount} files · ${hookCount} hooks · project protection ${protectionLabel})`);
    for (const bp of bps) {
      const peers = new Map(bps.filter((o) => o !== bp).map((o) => [o.name, o]));
      out.push('', `== ${bp.name}  (${bp.kind} harness · ${bp.roles.length} roles · ${bp.hooks.length} hooks)`);
      out.push(...harnessLines(bp, peers, recipes));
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
 * @param {{ fileCount: number, protectionLabel: string }} counts
 * @returns {string[]}
 */
function editHeadLines(bps, plan, recipes, { fileCount, protectionLabel }) {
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
    out.push(`Harness plan: ${bp.name}  (${isUpdate(bp) ? 'edit · ' : ''}${bp.kind} harness · ${bp.roles.length} roles · ${fileCount} files · ${bp.hooks.length} hooks · project protection ${protectionLabel})`);
  } else {
    const parts = [];
    const edited = bps.filter(isUpdate).map((bp) => bp.name);
    const added = bps.filter((bp) => !isUpdate(bp)).map((bp) => bp.name);
    if (edited.length > 0) parts.push(`edit ${edited.join(', ')}`);
    if (added.length > 0) parts.push(`install ${added.join(', ')}`);
    if (ctx.removed.length > 0) parts.push(`remove ${ctx.removed.map((r) => r.name).join(', ')}`);
    out.push(`Harness plan: ${parts.join('; ')}  (${bps.length + ctx.removed.length} harnesses · ${fileCount} files · project protection ${protectionLabel})`);
  }

  for (const bp of bps) {
    if (!isUpdate(bp)) continue;
    const previous = ctx.previous[bp.name];
    out.push('', `[Changes · ${bp.name}]`);
    // A record is user-editable JSON: without a valid recorded blueprint there is nothing to compare with.
    out.push(...(previous === null ? ['(the install record does not hold a valid blueprint, so the changes cannot be listed)'] : describeChanges(previous, bp, recipes)));
  }

  for (const r of ctx.removed) out.push('', `== removed: ${r.name}  (${r.kind} harness · its ${r.files} files move to the backup)`);

  if (single) {
    out.push(...harnessLines(bps[0], peersOf(bps[0]), recipes));
  } else {
    for (const bp of bps) {
      out.push('', `== ${bp.name}  (${bp.kind} harness · ${bp.roles.length} roles · ${bp.hooks.length} hooks)`);
      out.push(...harnessLines(bp, peersOf(bp), recipes));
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
 * @returns {string[]}
 */
function editedFilesLines(plan) {
  const overridden = plan.editContext?.overridden ?? {};
  const out = [];
  for (const e of plan.entries) {
    if (!Object.hasOwn(overridden, e.path)) continue;
    out.push(`${e.path} (current ⇒ proposed)`);
    const hunks = formatHunks(lineDiff(overridden[e.path], e.content));
    out.push(...(hunks.length > 0 ? hunks : ['(no changed lines)']));
  }
  for (const e of plan.entries) {
    if (e.status === 'skip' && !Object.hasOwn(overridden, e.path)) out.push(`${e.path}: kept as you edited it`);
  }
  return out.length > 0 ? ['', '[Your edited files]', ...out] : [];
}

/**
 * The settings.json entry a preview line names: `hooks.<event> (<matcher>): <command>` (`prompt` for a prompt hook).
 * @param {string} event
 * @param {HookGroup} group
 * @returns {string}
 */
const hookEntryText = (event, group) => `hooks.${event}${group.matcher ? ` (${group.matcher})` : ''}: ${commandOf(group) ?? 'prompt'}`;

/**
 * The `[Files]` block: every entry with its reason (when it has one), and settings.json when the plan changes it.
 * @param {PlanResult} plan
 * @param {string} settingsNote what the settings line adds after the path ('' for none)
 * @returns {string[]}
 */
function filesLines(plan, settingsNote) {
  const out = ['', '[Files]'];
  for (const e of plan.entries) {
    out.push(` [${e.status}] ${e.path}`);
    // Every entry with a reason shows it: a conflict, and in an edit plan a deleted, skipped or restored file. An
    // install plan sets a reason on conflicts only, so its file list does not change.
    if (e.reason) out.push(`   ${e.reason}`);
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

// What each protection level does, as the protection preview states it.
/** @type {Record<import('./types.mjs').ProtectionLevel, string>} */
const LEVEL_TEXT = {
  full: 'full: deny rules keep Claude from reading .env files, and the Bash check asks before a Bash command that mentions one',
  'deny-only': 'deny-only: deny rules keep Claude from reading .env files; no Bash check',
  off: 'off: no .env protection; Claude can read .env files',
};

/** @param {string[]} names @returns {string} */
const exceptionList = (names) => (names.length === 0 ? 'none' : names.join(', '));

/**
 * The preview of a protection plan (`plan --protection`): the header with the level before and after, what the target
 * level does and its exceptions, each settings.json entry removed (`- `) or added (`+ `), the files, the backup line,
 * the issues and the approval code.
 * @param {PlanResult} plan a plan with `protection`
 * @returns {string}
 */
function formatProtectionPreview(plan) {
  const ctx = /** @type {import('./types.mjs').ProtectionContext} */ (plan.protection);
  const out = [`Protection plan  (${ctx.current} ⇒ ${ctx.target})`];
  out.push(` ${LEVEL_TEXT[ctx.target]}`);
  const before = exceptionList(ctx.currentExceptions);
  const after = exceptionList(ctx.targetExceptions);
  out.push(` Exceptions: ${before === after ? after : `${before} ⇒ ${after}`}`);
  // Every level the user sets is kept, `full` included (see keptProtectionChoice), so the line is said for each.
  out.push(' Later harness installs and edits keep this level; they add no protection of their own.');

  out.push('', '[Settings · .claude/settings.json]');
  if (plan.settings) {
    const removed = plan.settings.removed ?? { denyRules: [], hooks: [] };
    for (const rule of removed.denyRules) out.push(`- permissions.deny: "${rule}"`);
    for (const { event, group } of removed.hooks) out.push(`- ${hookEntryText(event, group)}`);
    for (const rule of plan.settings.added.denyRules) out.push(`+ permissions.deny: "${rule}"`);
    for (const { event, group } of plan.settings.added.hooks) out.push(`+ ${hookEntryText(event, group)}`);
  } else {
    out.push(plan.issues.some((i) => i.code === 'SETTINGS_PARSE') ? '(cannot be changed: see SETTINGS_PARSE below)' : '(no changes)');
  }

  out.push(...filesLines(plan, ''));
  if (backsUp(plan)) out.push('', BACKUP_LINE);
  const problems = plan.issues.filter((i) => i.level === 'error' || i.level === 'warning');
  if (problems.length > 0) out.push('', formatIssues(problems));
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
 * says it is kept as set. A protection plan (`plan.protection`, no blueprints) has a preview of its own (formatProtectionPreview).
 * @param {Blueprint | Blueprint[]} bpInput
 * @param {PlanResult} plan
 * @param {Map<string, Recipe>} recipes
 * @returns {string}
 */
export function formatPreview(bpInput, plan, recipes) {
  if (plan.protection !== undefined) return formatProtectionPreview(plan);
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
  const protectionLabel = choice !== undefined ? `kept as you set it (${choice})` : asksProtection ? 'on' : keepsExisting ? 'already installed, kept' : 'off';
  const out = edit
    ? editHeadLines(bps, plan, recipes, { fileCount, protectionLabel })
    : installHeadLines(bps, recipes, { fileCount, protectionLabel });

  out.push('', '[Project protection (shared) · installed once, kept when harnesses are removed]');
  if (choice !== undefined) {
    out.push(` kept as you set it (${choice}); this plan does not change it`);
  } else if (keepsExisting && bps.length === 0) {
    out.push(' already installed in this project; removing harnesses keeps it as it is');
  } else if (keepsExisting) {
    out.push(` already installed in this project; ${bps.length === 1 ? 'this harness adds' : 'these harnesses add'} nothing, and the existing protection stays as it is`);
  } else if (!asksProtection) {
    out.push(' (off)');
  } else if (!plan.settings && plan.entries.filter((e) => e.path === hookScriptPath('env-guard')).every((e) => e.status === 'same')) {
    // Only the env-guard script belongs to the protection. Harness hook scripts are project-owned too, but a new one must
    // not make the existing protection look not installed.
    out.push(' installed');
  } else {
    const additions = renderSettingsAdditions(bps[0], recipes);
    if (plan.settings) {
      out.push(' [changed] .claude/settings.json (additions only)');
      for (const rule of plan.settings.added.denyRules) out.push(`   + permissions.deny: "${rule}"`);
      for (const { event, group } of plan.settings.added.hooks) out.push(`   + ${hookEntryText(event, group)}`);
    }
    for (const { event, group } of additions.hooks) {
      const recipe = [...recipes.values()].find((r) => r.event === event && r.scopes.includes('project'));
      if (!recipe) continue;
      out.push(` · ${recipe.title} · ${recipe.event} · whole project`);
      out.push(`   What it does: ${recipe.summary}`);
      out.push(`   ${typeLine(recipe, group)}`);
    }
  }

  if (edit) out.push(...editedFilesLines(plan));

  out.push(...filesLines(plan, ' (additions only)'));
  // Shown when apply copies a harness or project file, or settings.json, to the backup (see backsUp).
  if (edit && backsUp(plan)) out.push('', BACKUP_LINE);

  const problems = plan.issues.filter((i) => i.level === 'error' || i.level === 'warning');
  if (problems.length > 0) out.push('', formatIssues(problems));

  out.push('', `Approval code: ${plan.digest}`);
  return out.join('\n');
}

/**
 * One line per issue, errors first.
 * @param {Issue[]} issues
 * @returns {string}
 */
export function formatIssues(issues) {
  const sorted = [...issues.filter((i) => i.level === 'error'), ...issues.filter((i) => i.level !== 'error')];
  return sorted.map((i) => `${i.level === 'error' ? '[error]' : '[warning]'} ${i.code}${i.path ? ` (${i.path})` : ''}: ${i.message}`).join('\n');
}
