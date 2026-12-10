// @ts-check
// The change summary of an edit preview (`[Changes · <name>]`): what the new blueprint of an installed harness changes
// against the blueprint its install record holds, one line per change.
// Why: the harness sections of the preview show the harness as it will be, which does not say what is different; this
// summary lets the user check that the edit changes what they asked for and nothing else.
import { isDeepStrictEqual } from 'node:util';
import { agentNameOf, outputDirOf } from './blueprint.mjs';
import { scopeLabel } from './recipes.mjs';

/** @typedef {import('./types.mjs').Blueprint} Blueprint */
/** @typedef {import('./types.mjs').Role} Role */
/** @typedef {import('./types.mjs').HookSpec} HookSpec */
/** @typedef {import('./types.mjs').Recipe} Recipe */
/** @typedef {'same' | 'changed' | 'added'} PairState how a new hook was paired with a previous one */

/** The role fields a `~ role` line names, in this order. */
const ROLE_FIELDS = /** @type {const} */ (['title', 'description', 'responsibility', 'tools', 'body', 'playbook']);
/** The entry fields a `~ entry` line names, with the words it uses for them. */
const ENTRY_FIELDS = /** @type {const} */ ([['description', 'description'], ['body', 'body'], ['argumentHint', 'argument hint']]);
/** The flow step fields a `~ workflow step` line names (the role and the step number are its order). */
const STEP_FIELDS = /** @type {const} */ (['input', 'output']);

/**
 * The workflow order: the role ids of the steps, in step order.
 * @param {Blueprint} bp
 * @returns {string}
 */
const orderOf = (bp) => bp.flow.map((s) => s.role).join(' → ');

/**
 * The links of a blueprint in the words of the preview's links block (`none` without links).
 * @param {Blueprint} bp
 * @returns {string}
 */
function linksText(bp) {
  const links = bp.links ?? null;
  /** @type {string[]} */
  const parts = [];
  if (links !== null && typeof links.planFrom === 'string') parts.push(`builds from /${links.planFrom}`);
  if (links !== null && Array.isArray(links.feeds) && links.feeds.length > 0) parts.push(`feeds ${links.feeds.map((f) => `/${f}`).join(', ')}`);
  return parts.length > 0 ? parts.join('; ') : 'none';
}

/**
 * The number of rules in a blueprint's code conventions (0 without conventions).
 * @param {Blueprint} bp
 * @returns {number}
 */
const ruleCountOf = (bp) => (bp.conventions ?? null)?.sections.reduce((n, s) => n + s.rules.length, 0) ?? 0;

/**
 * The hook lines: each new hook is paired with a previous hook of the same recipe and scope, an identical one first (so
 * of two hooks with the same recipe and scope, the one that did not change is not reported). A pair whose parameters
 * differ is `~ ... : parameters`; an unpaired new hook is `+`, an unpaired previous one `-`. When the paired hooks are in
 * another order than before, `~ hook order` follows. Why: the order of hooks in a scope is the order of the agent's or
 * entry's frontmatter hooks, so a reordering updates files that no other line would explain.
 * @param {Blueprint} prev
 * @param {Blueprint} next
 * @param {Map<string, Recipe>} recipes
 * @returns {string[]}
 */
function hookLines(prev, next, recipes) {
  /** @param {HookSpec} h @returns {string} */
  const label = (h) => `${recipes.get(h.recipe)?.title ?? h.recipe} on ${scopeLabel(h.scope)}`;
  /** @type {Array<HookSpec | null>} previous hooks not paired yet (null once paired) */
  const unpaired = [...prev.hooks];
  /** @type {PairState[]} */
  const state = next.hooks.map(() => /** @type {PairState} */ ('added'));
  /** @type {number[]} the index of the previous hook each new hook was paired with (-1 when added) */
  const pairedWith = next.hooks.map(() => -1);
  /** @param {(p: HookSpec, h: HookSpec) => boolean} matches @param {'same' | 'changed'} as */
  const pair = (matches, as) => {
    next.hooks.forEach((h, i) => {
      if (state[i] !== 'added') return;
      const k = unpaired.findIndex((p) => p !== null && matches(p, h));
      if (k === -1) return;
      unpaired[k] = null;
      state[i] = as;
      pairedWith[i] = k;
    });
  };
  pair((p, h) => p.recipe === h.recipe && p.scope === h.scope && isDeepStrictEqual(p.params, h.params), 'same');
  pair((p, h) => p.recipe === h.recipe && p.scope === h.scope, 'changed');

  /** @type {string[]} */
  const out = [];
  for (const p of unpaired) if (p !== null) out.push(`- hook ${label(p)}`);
  next.hooks.forEach((h, i) => {
    if (state[i] === 'changed') out.push(`~ hook ${label(h)}: parameters`);
    else if (state[i] === 'added') out.push(`+ hook ${label(h)}`);
  });
  const order = pairedWith.filter((k) => k !== -1);
  if (order.some((k, i) => i > 0 && k < order[i - 1])) out.push('~ hook order');
  return out;
}

/**
 * The role lines: a removed role (`-`, in the previous order), then each role of the new blueprint in its order, as a
 * changed role (`~`, naming the fields that differ) or a new one (`+`, with its agent and responsibility), then
 * `~ role order: <old ids> ⇒ <new ids>` when the roles both blueprints have are in another order. Why the last one:
 * the role order is the order of the roles in the preview and the record, which no other line would explain.
 * @param {Blueprint} prev
 * @param {Blueprint} next
 * @returns {string[]}
 */
function roleLines(prev, next) {
  /** @type {Map<string, Role>} */
  const before = new Map(prev.roles.map((r) => [r.id, r]));
  const nextIds = new Set(next.roles.map((r) => r.id));
  /** @type {string[]} */
  const out = [];
  for (const r of prev.roles) if (!nextIds.has(r.id)) out.push(`- role ${r.id}`);
  for (const r of next.roles) {
    const old = before.get(r.id);
    if (old === undefined) {
      out.push(`+ role ${r.id} (${agentNameOf(next.name, r.id)} · ${r.responsibility})`);
      continue;
    }
    const fields = ROLE_FIELDS.filter((f) => !isDeepStrictEqual(old[f], r[f]));
    if (fields.length > 0) out.push(`~ role ${r.id}: ${fields.join(', ')}`);
  }
  const keptBefore = prev.roles.map((r) => r.id).filter((id) => nextIds.has(id));
  const keptAfter = next.roles.map((r) => r.id).filter((id) => before.has(id));
  if (keptBefore.join('\n') !== keptAfter.join('\n')) {
    out.push(`~ role order: ${prev.roles.map((r) => r.id).join(', ')} ⇒ ${next.roles.map((r) => r.id).join(', ')}`);
  }
  return out;
}

/**
 * The workflow lines. A different order of roles is one `~ workflow: <old order> ⇒ <new order>` line; with the same
 * order, each step whose input or output changed gets a `~ workflow step <n> (<role>): <fields>` line (an output file
 * renamed, for example). Why the second form: with an unchanged order the first one would show the same text twice.
 * @param {Blueprint} prev
 * @param {Blueprint} next
 * @returns {string[]}
 */
function workflowLines(prev, next) {
  if (isDeepStrictEqual(prev.flow, next.flow)) return [];
  if (orderOf(prev) !== orderOf(next)) return [`~ workflow: ${orderOf(prev)} ⇒ ${orderOf(next)}`];
  /** @type {string[]} */
  const out = [];
  next.flow.forEach((s, i) => {
    const old = prev.flow[i];
    const fields = STEP_FIELDS.filter((f) => old[f] !== s[f]);
    if (fields.length > 0) out.push(`~ workflow step ${s.step} (${s.role}): ${fields.join(', ')}`);
  });
  return out;
}

/**
 * The change summary of an installed harness's edit: the lines of the `[Changes · <name>]` block, comparing the
 * recorded blueprint with the new one field by field (isDeepStrictEqual), in this order: kind, roles (and their order),
 * workflow, hooks (matched by recipe and scope, and their order), interview, code conventions, links, entry, output
 * folder. `(no changes)` when none of these differ. Fields the renderer does not use (goal, language) and the project protection (shown in its own block)
 * are not compared.
 * @param {Blueprint} prev the recorded blueprint (one that passed validateBlueprint)
 * @param {Blueprint} next the new blueprint (one that passed validateBlueprint)
 * @param {Map<string, Recipe>} recipes for the hook titles (an unknown recipe shows its id)
 * @returns {string[]}
 */
export function describeChanges(prev, next, recipes) {
  /** @type {string[]} */
  const out = [];
  // Not one of the plan's line kinds, but a harness that changes kind changes almost every file, so it is said first.
  if (prev.kind !== next.kind) out.push(`~ kind: ${prev.kind} ⇒ ${next.kind}`);
  out.push(...roleLines(prev, next), ...workflowLines(prev, next), ...hookLines(prev, next, recipes));

  const interviewBefore = prev.interview ?? [];
  const interviewAfter = next.interview ?? [];
  if (!isDeepStrictEqual(interviewBefore, interviewAfter)) out.push(`~ interview: ${interviewBefore.length} questions ⇒ ${interviewAfter.length}`);

  const conventionsAfter = next.conventions ?? null;
  if (!isDeepStrictEqual(prev.conventions ?? null, conventionsAfter)) {
    const analyzed = conventionsAfter === null ? '' : ` (analyzed ${conventionsAfter.analyzedAt})`;
    out.push(`~ code conventions: ${ruleCountOf(prev)} rules ⇒ ${ruleCountOf(next)}${analyzed}`);
  }

  if (linksText(prev) !== linksText(next)) out.push(`~ links: ${linksText(prev)} ⇒ ${linksText(next)}`);

  const entryFields = ENTRY_FIELDS.filter(([key]) => prev.entry[key] !== next.entry[key]).map(([, words]) => words);
  if (entryFields.length > 0) out.push(`~ entry: ${entryFields.join(', ')}`);

  if (outputDirOf(prev) !== outputDirOf(next)) out.push(`~ output folder: ${outputDirOf(prev)} ⇒ ${outputDirOf(next)}`);
  return out.length > 0 ? out : ['(no changes)'];
}
