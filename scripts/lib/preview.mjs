// @ts-check
// Preview text shown to the user before approval. Everything the install will do must be visible here, because the approval code covers exactly this plan.
import { agentNameOf, conventionsNameOf } from './blueprint.mjs';
import { buildHookGroup, hookScriptPath } from './recipes.mjs';
import { renderSettingsAdditions } from './render.mjs';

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
 * Renders the preview. The last line is always the approval code.
 * @param {Blueprint} bp
 * @param {PlanResult} plan
 * @param {Map<string, Recipe>} recipes
 * @returns {string}
 */
export function formatPreview(bp, plan, recipes) {
  const fileCount = plan.entries.filter((e) => e.kind !== 'record').length;
  // A blueprint without protection never removes protection that is already installed, so "off" would be misleading there.
  const keepsExisting = !bp.projectBaseline.envProtection && plan.protectionInstalled;
  const protectionLabel = bp.projectBaseline.envProtection ? 'on' : keepsExisting ? 'already installed, kept' : 'off';
  const out = [];
  out.push(`Harness plan: ${bp.name}  (${bp.kind} harness · ${bp.roles.length} roles · ${fileCount} files · ${bp.hooks.length} hooks · project protection ${protectionLabel})`);

  out.push('', '[Roles]');
  for (const r of bp.roles) out.push(`- ${agentNameOf(bp.name, r.id)} · ${r.responsibility} · ${r.tools.join(', ')}`);

  out.push('', '[Workflow]');
  const steps = [...bp.flow].sort((a, b) => a.step - b.step).map((s) => `${s.role} (${bp.workDir}/<topic>/${s.output})`);
  out.push(`/${bp.name} → ${steps.join(' → ')} → user review`);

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

  out.push('', '[Project protection (shared) · installed once, kept when harnesses are removed]');
  if (keepsExisting) {
    out.push(' already installed in this project; this harness adds nothing, and the existing protection stays as it is');
  } else if (!bp.projectBaseline.envProtection) {
    out.push(' (off)');
  } else if (!plan.settings && plan.entries.filter((e) => e.path === hookScriptPath('env-guard')).every((e) => e.status === 'same')) {
    // Only the env-guard script belongs to the protection. Harness hook scripts are project-owned too, but a new one must
    // not make the existing protection look not installed.
    out.push(' installed');
  } else {
    const additions = renderSettingsAdditions(bp, recipes);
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
