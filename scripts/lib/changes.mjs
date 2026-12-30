// @ts-check
// The change summary of an edit preview (`[Changes · <name>]`): what the new blueprint of an installed harness changes
// against the blueprint its install record holds, one line per change.
// Why: the harness sections of the preview show the harness as it will be, which does not say what is different; this
// summary lets the user check that the edit changes what they asked for and nothing else.
import { isDeepStrictEqual } from 'node:util';
import { agentNameOf, claudeMdLines, docsDirOf, fixRoundsOf, outputDirOf } from './blueprint.mjs';
import { CLAUDE_MD_FILE, WORKTREE_INCLUDE_FILE } from './constants.mjs';
import { scopeLabel } from './recipes.mjs';
import { kindText, recipeText, t } from './messages.mjs';

/** @typedef {import('./types.mjs').Blueprint} Blueprint */
/** @typedef {import('./types.mjs').Role} Role */
/** @typedef {import('./types.mjs').HookSpec} HookSpec */
/** @typedef {import('./types.mjs').Recipe} Recipe */
/** @typedef {import('./types.mjs').Lang} Lang */
/** @typedef {'same' | 'changed' | 'added'} PairState how a new hook was paired with a previous one */

/** The role fields a `~ role` line names, in this order. */
const ROLE_FIELDS = /** @type {const} */ (['title', 'description', 'responsibility', 'tools', 'body', 'playbook', 'model', 'area']);
/** The entry fields a `~ entry` line names, in this order (the words for them are `changes.field.<field>`). */
const ENTRY_FIELDS = /** @type {const} */ (['description', 'body', 'argumentHint']);
/** The flow step fields a `~ workflow step` line names (the role and the step number are its order). */
const STEP_FIELDS = /** @type {const} */ (['stage', 'input', 'output']);

/**
 * The words of the fields a change line names, joined with `, `.
 * @param {readonly string[]} fields
 * @param {Lang} lang
 * @returns {string}
 */
const fieldWords = (fields, lang) => fields.map((f) => t(lang, `changes.field.${f}`)).join(', ');

/**
 * The workflow order: the role ids of the steps, in step order.
 * @param {Blueprint} bp
 * @returns {string}
 */
const orderOf = (bp) => bp.flow.map((s) => s.role).join(' → ');

/**
 * The links of a blueprint in the words of the preview's links block (`none` without links).
 * @param {Blueprint} bp
 * @param {Lang} lang
 * @returns {string}
 */
function linksText(bp, lang) {
  const links = bp.links ?? null;
  /** @type {string[]} */
  const parts = [];
  if (links !== null && typeof links.planFrom === 'string') parts.push(t(lang, 'changes.linksBuildsFrom', { name: links.planFrom }));
  if (links !== null && Array.isArray(links.feeds) && links.feeds.length > 0) {
    parts.push(t(lang, 'changes.linksFeeds', { names: links.feeds.map((f) => `/${f}`).join(', ') }));
  }
  return parts.length > 0 ? parts.join('; ') : t(lang, 'changes.linksNone');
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
 * @param {Lang} lang
 * @returns {string[]}
 */
function hookLines(prev, next, recipes, lang) {
  /** @param {HookSpec} h @returns {string} */
  const label = (h) => {
    const recipe = recipes.get(h.recipe);
    return t(lang, 'changes.hookLabel', { title: recipe === undefined ? h.recipe : recipeText(lang, recipe, 'title'), scope: scopeLabel(h.scope, lang) });
  };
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
  for (const p of unpaired) if (p !== null) out.push(`- ${t(lang, 'changes.hook', { hook: label(p) })}`);
  next.hooks.forEach((h, i) => {
    if (state[i] === 'changed') out.push(`~ ${t(lang, 'changes.hookParams', { hook: label(h) })}`);
    else if (state[i] === 'added') out.push(`+ ${t(lang, 'changes.hook', { hook: label(h) })}`);
  });
  const order = pairedWith.filter((k) => k !== -1);
  if (order.some((k, i) => i > 0 && k < order[i - 1])) out.push(`~ ${t(lang, 'changes.hookOrder')}`);
  return out;
}

/**
 * The role lines: a removed role (`-`, in the previous order), then each role of the new blueprint in its order, as a
 * changed role (`~`, naming the fields that differ) or a new one (`+`, with its agent and responsibility), then
 * `~ role order: <old ids> ⇒ <new ids>` when the roles both blueprints have are in another order. Why the last one:
 * the role order is the order of the roles in the preview and the record, which no other line would explain.
 * @param {Blueprint} prev
 * @param {Blueprint} next
 * @param {Lang} lang
 * @returns {string[]}
 */
function roleLines(prev, next, lang) {
  /** @type {Map<string, Role>} */
  const before = new Map(prev.roles.map((r) => [r.id, r]));
  const nextIds = new Set(next.roles.map((r) => r.id));
  /** @type {string[]} */
  const out = [];
  for (const r of prev.roles) if (!nextIds.has(r.id)) out.push(`- ${t(lang, 'changes.role', { id: r.id })}`);
  for (const r of next.roles) {
    const old = before.get(r.id);
    if (old === undefined) {
      out.push(`+ ${t(lang, 'changes.roleAdded', { id: r.id, agent: agentNameOf(next.name, r.id), responsibility: r.responsibility })}`);
      continue;
    }
    const fields = ROLE_FIELDS.filter((f) => !isDeepStrictEqual(old[f], r[f]));
    if (fields.length > 0) out.push(`~ ${t(lang, 'changes.roleChanged', { id: r.id, fields: fieldWords(fields, lang) })}`);
  }
  const keptBefore = prev.roles.map((r) => r.id).filter((id) => nextIds.has(id));
  const keptAfter = next.roles.map((r) => r.id).filter((id) => before.has(id));
  if (keptBefore.join('\n') !== keptAfter.join('\n')) {
    out.push(`~ ${t(lang, 'changes.roleOrder', { before: prev.roles.map((r) => r.id).join(', '), after: next.roles.map((r) => r.id).join(', ') })}`);
  }
  return out;
}

/**
 * The workflow lines. A different order of roles is one `~ workflow: <old order> ⇒ <new order>` line; with the same
 * order, each step whose input or output changed gets a `~ workflow step <n> (<role>): <fields>` line (an output file
 * renamed, for example). Why the second form: with an unchanged order the first one would show the same text twice.
 * @param {Blueprint} prev
 * @param {Blueprint} next
 * @param {Lang} lang
 * @returns {string[]}
 */
function workflowLines(prev, next, lang) {
  if (isDeepStrictEqual(prev.flow, next.flow)) return [];
  if (orderOf(prev) !== orderOf(next)) return [`~ ${t(lang, 'changes.workflow', { before: orderOf(prev), after: orderOf(next) })}`];
  /** @type {string[]} */
  const out = [];
  next.flow.forEach((s, i) => {
    const old = prev.flow[i];
    const fields = STEP_FIELDS.filter((f) => old[f] !== s[f]);
    if (fields.length > 0) out.push(`~ ${t(lang, 'changes.workflowStep', { step: s.step, role: s.role, fields: fieldWords(fields, lang) })}`);
  });
  return out;
}

/**
 * The change summary of an installed harness's edit: the lines of the `[Changes · <name>]` block, comparing the
 * recorded blueprint with the new one field by field (isDeepStrictEqual), in this order: kind, roles (and their order),
 * workflow, hooks (matched by recipe and scope, and their order), interview, code conventions, the project's CLAUDE.md, links, entry, output
 * folder. `(no changes)` when none of these differ. Fields the renderer does not use (goal, language) and the project protection (shown in its own block)
 * are not compared.
 * @param {Blueprint} prev the recorded blueprint (one that passed validateBlueprint)
 * @param {Blueprint} next the new blueprint (one that passed validateBlueprint)
 * @param {Map<string, Recipe>} recipes for the hook titles (an unknown recipe shows its id)
 * @param {Lang} [lang] the language of the lines (default English); the ids, names and paths in them stay as they are
 * @returns {string[]}
 */
export function describeChanges(prev, next, recipes, lang = 'en') {
  /** @type {string[]} */
  const out = [];
  // Not one of the plan's line kinds, but a harness that changes kind changes almost every file, so it is said first.
  if (prev.kind !== next.kind) out.push(`~ ${t(lang, 'changes.kind', { before: kindText(lang, prev.kind), after: kindText(lang, next.kind) })}`);
  out.push(...roleLines(prev, next, lang), ...workflowLines(prev, next, lang), ...hookLines(prev, next, recipes, lang));

  const interviewBefore = prev.interview ?? [];
  const interviewAfter = next.interview ?? [];
  if (!isDeepStrictEqual(interviewBefore, interviewAfter)) {
    out.push(`~ ${t(lang, 'changes.interview', { before: interviewBefore.length, after: interviewAfter.length })}`);
  }

  const conventionsAfter = next.conventions ?? null;
  if (!isDeepStrictEqual(prev.conventions ?? null, conventionsAfter)) {
    const counts = { before: ruleCountOf(prev), after: ruleCountOf(next) };
    out.push(`~ ${conventionsAfter === null
      ? t(lang, 'changes.conventions', counts)
      : t(lang, 'changes.conventionsAnalyzed', { ...counts, date: conventionsAfter.analyzedAt })}`);
  }

  // Never in a recorded blueprint, so an edit that has one of them creates the file.
  if (next.worktreeInclude) out.push(`+ ${t(lang, 'changes.worktreeInclude', { path: WORKTREE_INCLUDE_FILE, patterns: next.worktreeInclude.map((i) => i.pattern).join(', ') })}`);
  if (next.claudeMd) out.push(`+ ${t(lang, 'changes.claudeMd', { path: CLAUDE_MD_FILE, count: claudeMdLines(next.claudeMd).length })}`);

  // Compared in English: whether the links changed must not depend on the language they are printed in.
  if (linksText(prev, 'en') !== linksText(next, 'en')) {
    out.push(`~ ${t(lang, 'changes.links', { before: linksText(prev, lang), after: linksText(next, lang) })}`);
  }

  const entryFields = ENTRY_FIELDS.filter((key) => prev.entry[key] !== next.entry[key]);
  if (entryFields.length > 0) out.push(`~ ${t(lang, 'changes.entry', { fields: fieldWords(entryFields, lang) })}`);

  if (outputDirOf(prev) !== outputDirOf(next)) {
    out.push(`~ ${t(lang, 'changes.outputFolder', { before: outputDirOf(prev), after: outputDirOf(next) })}`);
  }
  // The result docs folder: added, moved or dropped (the word for none follows the language).
  const docsText = (/** @type {Blueprint} */ bp) => docsDirOf(bp) ?? t(lang, 'changes.docsNone');
  if (docsDirOf(prev) !== docsDirOf(next)) {
    out.push(`~ ${t(lang, 'changes.docsFolder', { before: docsText(prev), after: docsText(next) })}`);
  }
  if (fixRoundsOf(prev) !== fixRoundsOf(next)) {
    out.push(`~ ${t(lang, 'changes.fixRounds', { before: fixRoundsOf(prev), after: fixRoundsOf(next) })}`);
  }
  // The commands are shown as written (they run as is); the word for no commands follows the language.
  const tddText = (/** @type {Blueprint} */ bp) => (bp.tdd
    ? [bp.tdd.testCommand, ...(bp.tdd.verifyCommands ?? [])].join(' · ')
    : t(lang, 'changes.tddNone'));
  if (!isDeepStrictEqual(prev.tdd ?? null, next.tdd ?? null)) {
    out.push(`~ ${t(lang, 'changes.tdd', { before: tddText(prev), after: tddText(next) })}`);
  }
  return out.length > 0 ? out : [t(lang, 'changes.none')];
}
