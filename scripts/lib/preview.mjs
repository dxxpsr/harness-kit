// @ts-check
// Preview text shown to the user before approval. Everything the install will do must be visible here, because the approval code covers exactly this plan.
import { agentNameOf, conventionsNameOf, outputDirOf } from './blueprint.mjs';
import { buildHookGroup, hookScriptPath } from './recipes.mjs';
import { renderSettingsAdditions } from './render.mjs';
import { linkedPeerOf } from './links.mjs';
import { HANDOFF_FILE, INTERVIEW_FILE } from './constants.mjs';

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
 * Plain-language description of a hook's scope.
 * @param {string} scope
 * @returns {string}
 */
const scopeLabel = (scope) => (scope === 'entry' ? 'entry skill scope' : scope.startsWith('role:') ? `${scope.slice(5)} scope` : 'whole project');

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

/**
 * Renders the preview of one blueprint, or of a linked pair (an array of two, in the order they were planned). The last
 * line is always the approval code. An array of one previews exactly like the blueprint alone.
 * A pair shows one header line for the install, then a `== <name>` block per harness, then the shared protection, files
 * and issues: one preview and one approval code cover both harnesses.
 * @param {Blueprint | Blueprint[]} bpInput
 * @param {PlanResult} plan
 * @param {Map<string, Recipe>} recipes
 * @returns {string}
 */
export function formatPreview(bpInput, plan, recipes) {
  const bps = Array.isArray(bpInput) ? bpInput : [bpInput];
  // The protection is shared by the whole project; the plan checks keep it equal for both blueprints of a pair.
  const baseline = bps[0].projectBaseline;
  const fileCount = plan.entries.filter((e) => e.kind !== 'record').length;
  // A blueprint without protection never removes protection that is already installed, so "off" would be misleading there.
  const keepsExisting = !baseline.envProtection && plan.protectionInstalled;
  const protectionLabel = baseline.envProtection ? 'on' : keepsExisting ? 'already installed, kept' : 'off';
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

  out.push('', '[Project protection (shared) · installed once, kept when harnesses are removed]');
  if (keepsExisting) {
    out.push(` already installed in this project; ${bps.length === 1 ? 'this harness adds' : 'these harnesses add'} nothing, and the existing protection stays as it is`);
  } else if (!baseline.envProtection) {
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
      for (const { event, group } of plan.settings.added.hooks) {
        const cmd = commandOf(group);
        out.push(`   + hooks.${event}${group.matcher ? ` (${group.matcher})` : ''}: ${cmd ?? 'prompt'}`);
      }
    }
    for (const { event, group } of additions.hooks) {
      const recipe = [...recipes.values()].find((r) => r.event === event && r.scopes.includes('project'));
      if (!recipe) continue;
      out.push(` · ${recipe.title} · ${recipe.event} · whole project`);
      out.push(`   What it does: ${recipe.summary}`);
      out.push(`   ${typeLine(recipe, group)}`);
    }
  }

  out.push('', '[Files]');
  for (const e of plan.entries) {
    out.push(` [${e.status}] ${e.path}`);
    if (e.status === 'conflict' && e.reason) out.push(`   ${e.reason}`);
  }
  if (plan.settings) out.push(' [changed] .claude/settings.json (additions only)');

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
