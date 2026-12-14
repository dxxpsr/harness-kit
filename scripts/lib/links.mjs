// @ts-check
// Links between a planning harness and the execution harness that builds from its handoff.
// The plan-level checks live here (a link may only point to the other blueprint of the same plan, and the two blueprints
// of a pair must fit together), plus a tolerant reader for the links stored in install records.
// Why a module of its own: plan, render, preview, status and validate all read links, and only plan sees both blueprints.
import { isDeepStrictEqual } from 'node:util';
import { agentNameOf, conventionsNameOf, docsDirOf, foldersOverlap, outputDirOf, playbookNameOf } from './blueprint.mjs';
import { PATHS } from './constants.mjs';
import { copyIssue, issue, kindRef, ref } from './messages.mjs';

// Re-exported: the edit plan's link checks import it from here.
export { foldersOverlap };

/** @typedef {import('./types.mjs').Issue} Issue */
/** @typedef {import('./types.mjs').Blueprint} Blueprint */
/** @typedef {import('./types.mjs').BlueprintLinks} BlueprintLinks */

/** @param {unknown} v @returns {v is Record<string, unknown>} */
const isObject = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);

/** @param {unknown} v @returns {v is string} */
const isNonEmptyString = (v) => typeof v === 'string' && v.trim() !== '';

/**
 * The label that tells the blueprints of a pair apart in issue paths: `[<name>]`, or `[blueprint <n>]` (n counted from 1
 * in argument order) when the name is not a non-empty string. Why: both blueprints have the same field paths, so an
 * issue at `roles[0].body` alone would not say which draft to fix.
 * @param {unknown} bp
 * @param {number} index position of the blueprint in the plan input (0-based)
 * @returns {string}
 */
export function pairLabelOf(bp, index) {
  const name = isObject(bp) ? bp.name : undefined;
  return isNonEmptyString(name) ? `[${name}]` : `[blueprint ${index + 1}]`;
}

/**
 * The issue with its path prefixed by a pair label. A path-less issue gets the label alone as its path.
 * @param {Issue} source
 * @param {string} label
 * @returns {Issue}
 */
export function withPairLabel(source, label) {
  return copyIssue(source, { path: source.path === undefined ? label : `${label} ${source.path}` });
}

/**
 * A harness kind with its English article (`an execution`, `a planning`) as a placeholder value of an issue message.
 * Why a phrase: the article belongs to English only, so the other languages give the kind word alone.
 * @param {string} kind
 * @returns {import('./messages.mjs').MessageRef | string}
 */
export const aKindRef = (kind) => (kind === 'execution' ? ref('phrase.anExecution') : kind === 'planning' ? ref('phrase.aPlanning') : `a ${kind}`);

/**
 * Every harness a validated blueprint links to, with the field path of the link.
 * @param {Blueprint} bp
 * @returns {Array<{ path: string, target: string }>}
 */
export function linkTargetsOf(bp) {
  /** @type {Array<{ path: string, target: string }>} */
  const out = [];
  const links = bp.links ?? null;
  if (links === null) return out;
  if (typeof links.planFrom === 'string') out.push({ path: 'links.planFrom', target: links.planFrom });
  (links.feeds ?? []).forEach((target, i) => out.push({ path: `links.feeds[${i}]`, target }));
  return out;
}

/**
 * The linked harness whose name the generated link sections print, and its blueprint among the other blueprints of the
 * plan: the `planFrom` harness of an execution blueprint, or the first `feeds` harness of a planning blueprint (a pair
 * has exactly one). `peer` is undefined when that harness is not among `peers`.
 * @param {Blueprint} bp
 * @param {Map<string, Blueprint>} peers the other blueprints of the plan, by name
 * @returns {{ name: string, peer: Blueprint | undefined } | null} null when the blueprint links to nothing
 */
export function linkedPeerOf(bp, peers) {
  const links = bp.links ?? null;
  if (links === null) return null;
  const target = bp.kind === 'execution' ? links.planFrom : bp.kind === 'planning' ? links.feeds?.[0] : undefined;
  if (typeof target !== 'string') return null;
  return { name: target, peer: peers.get(target) };
}

/**
 * The folders of a planning and an execution blueprint when the planning `outputsDir` overlaps the execution `docsDir`,
 * in the parameters of the folder overlap messages; null when they do not overlap (or the two are not of both kinds).
 * @param {Blueprint} a
 * @param {Blueprint} b
 * @returns {{ a: string, b: string, dirA: string, fieldA: string, dirB: string, fieldB: string } | null}
 */
export function docsOverlapOf(a, b) {
  const planning = a.kind === 'planning' ? a : b.kind === 'planning' ? b : null;
  const execution = a.kind === 'execution' ? a : b.kind === 'execution' ? b : null;
  if (planning === null || execution === null) return null;
  const docs = docsDirOf(execution);
  const notes = outputDirOf(planning);
  if (docs === null || !foldersOverlap(notes, docs)) return null;
  return { a: planning.name, dirA: notes, fieldA: 'outputsDir', b: execution.name, dirB: docs, fieldB: 'docsDir' };
}

/**
 * The agent and skill names a blueprint installs, with the role each agent comes from.
 * @param {Blueprint} bp
 * @returns {{ agents: Map<string, string>, skills: Set<string> }} agents: agent name -> role id
 */
function generatedNamesOf(bp) {
  /** @type {Map<string, string>} */
  const agents = new Map(bp.roles.map((r) => [agentNameOf(bp.name, r.id), r.id]));
  const skills = new Set([bp.name, ...[...agents.keys()].map(playbookNameOf), ...(bp.conventions ? [conventionsNameOf(bp.name)] : [])]);
  return { agents, skills };
}

/**
 * Checks the blueprints of one plan as a whole, after each of them passed validateBlueprint. Every error stops the plan
 * before rendering.
 * - One blueprint: it may not link to anything (LINK_TARGET_NOT_IN_PLAN). Why: in this version a link can only point to
 *   the other blueprint of the same install, because install records are never updated, so a link to an installed
 *   harness could never be made two-sided.
 * - Two blueprints: they must form a linked pair (PAIR_INVALID): one planning and one execution blueprint with different
 *   names, linking each other, with the same projectBaseline and output folders that do not overlap. Every link must
 *   name the other blueprint (LINK_TARGET_NOT_IN_PLAN), and the two may not install an agent or skill of the same name
 *   (NAME_COLLISION).
 * Field paths carry the pair label of their blueprint (see pairLabelOf); issues about both blueprints have no path.
 * @param {Blueprint[]} bps one or two validated blueprints
 * @returns {Issue[]}
 */
export function checkPlanBlueprints(bps) {
  /** @type {Issue[]} */
  const issues = [];
  /** @type {(code: string, key: string, params: import('./messages.mjs').MessageParams, path?: string) => void} */
  const err = (code, key, params, path) => { issues.push(issue('error', code, key, params, path)); };

  if (bps.length === 1) {
    for (const { path, target } of linkTargetsOf(bps[0])) {
      err('LINK_TARGET_NOT_IN_PLAN', 'issue.LINK_TARGET_NOT_IN_PLAN.single', { path, target }, path);
    }
    return issues;
  }

  const [a, b] = bps;
  const at = (/** @type {Blueprint} */ bp, /** @type {string} */ path) => `[${bp.name}] ${path}`;

  // Every link must name the other blueprint of this plan.
  for (const [self, other] of [[a, b], [b, a]]) {
    for (const { path, target } of linkTargetsOf(self)) {
      if (target === other.name) continue;
      err('LINK_TARGET_NOT_IN_PLAN', 'issue.LINK_TARGET_NOT_IN_PLAN.pair', { path, name: self.name, target, other: other.name }, at(self, path));
    }
  }

  const sameName = a.name === b.name;
  if (sameName) {
    err('PAIR_INVALID', 'issue.PAIR_INVALID.sameName', { name: a.name });
  }

  const planning = bps.find((bp) => bp.kind === 'planning');
  const execution = bps.find((bp) => bp.kind === 'execution');
  if (planning === undefined || execution === undefined) {
    err('PAIR_INVALID', 'issue.PAIR_INVALID.sameKind', { a: a.name, b: b.name, kind: kindRef(a.kind) });
  } else if (!sameName) {
    // Both sides must name each other. A planFrom that names another harness was reported above.
    if (!(planning.links?.feeds ?? []).includes(execution.name)) {
      err('PAIR_INVALID', 'issue.PAIR_INVALID.feeds', { planning: planning.name, execution: execution.name }, at(planning, 'links.feeds'));
    }
    if (typeof execution.links?.planFrom !== 'string') {
      err('PAIR_INVALID', 'issue.PAIR_INVALID.planFrom', { planning: planning.name, execution: execution.name }, at(execution, 'links.planFrom'));
    }
  }

  // The .env protection belongs to the whole project, so the two blueprints must ask for the same one.
  if (!isDeepStrictEqual(a.projectBaseline, b.projectBaseline)) {
    err('PAIR_INVALID', 'issue.PAIR_INVALID.baseline', { a: a.name, b: b.name });
  }

  // Each harness of a pair writes its own topic folders, so neither output folder may be the other or lie inside it.
  // Checked only for one planning and one execution blueprint: execution harnesses share `.work/sdd/` by design (each
  // task has its own folder), and two blueprints of one kind are already refused above.
  const dirA = outputDirOf(a);
  const dirB = outputDirOf(b);
  if (a.kind !== b.kind && foldersOverlap(dirA, dirB)) {
    const field = (/** @type {Blueprint} */ bp) => (bp.kind === 'planning' ? 'outputsDir' : 'workDir');
    err('PAIR_INVALID', 'issue.PAIR_INVALID.folders', { dirA, fieldA: field(a), a: a.name, dirB, fieldB: field(b), b: b.name });
  }
  // The planning notes never go into the execution side's result docs: those hold only finished, verified work.
  const docsOverlap = docsOverlapOf(a, b);
  if (docsOverlap !== null) err('PAIR_INVALID', 'issue.PAIR_INVALID.folders', docsOverlap);

  // Names the two harnesses would both install. Skipped for equal harness names: that is already PAIR_INVALID, and
  // every generated name would clash.
  if (!sameName) issues.push(...checkGeneratedNameClashes(a, b));
  return issues;
}

/**
 * NAME_COLLISION for every agent or skill name two blueprints of different names would both install, reported once at
 * its file (a clashing agent covers its playbook too). Why exported: an edit plan does not run the pair rules, but two
 * of its blueprints must still never render the same harness file.
 * @param {Blueprint} a
 * @param {Blueprint} b
 * @returns {Issue[]}
 */
export function checkGeneratedNameClashes(a, b) {
  /** @type {Issue[]} */
  const issues = [];
  const na = generatedNamesOf(a);
  const nb = generatedNamesOf(b);
  /** @type {Set<string>} */
  const clashedPlaybooks = new Set();
  for (const [agent, roleA] of na.agents) {
    const roleB = nb.agents.get(agent);
    if (roleB === undefined) continue;
    // The playbook name comes from the agent name, so it clashes too: one issue covers both.
    clashedPlaybooks.add(playbookNameOf(agent));
    issues.push(issue('error', 'NAME_COLLISION', 'issue.NAME_COLLISION.pairAgent', { agent, roleA, a: a.name, roleB, b: b.name }, `${PATHS.agents}/${agent}.md`));
  }
  for (const skill of na.skills) {
    if (!nb.skills.has(skill) || clashedPlaybooks.has(skill)) continue;
    issues.push(issue('error', 'NAME_COLLISION', 'issue.NAME_COLLISION.pairSkill', { skill }, `${PATHS.skills}/${skill}/SKILL.md`));
  }
  return issues;
}

/**
 * The links stored in a harness record's blueprint, read without trusting it: a record is user-editable JSON.
 * Returns null when the blueprint has no links or they are malformed (links not an object, a planFrom that is not a
 * non-empty string, a feeds that is not a list of non-empty strings). Unknown keys are ignored. Never throws.
 * @param {unknown} blueprint
 * @returns {BlueprintLinks | null}
 */
export function recordLinksOf(blueprint) {
  if (!isObject(blueprint) || !isObject(blueprint.links)) return null;
  const { planFrom, feeds } = blueprint.links;
  /** @type {BlueprintLinks} */
  const out = {};
  if (planFrom !== undefined) {
    if (!isNonEmptyString(planFrom)) return null;
    out.planFrom = planFrom;
  }
  if (feeds !== undefined) {
    if (!Array.isArray(feeds) || !feeds.every(isNonEmptyString)) return null;
    out.feeds = [...feeds];
  }
  return Object.keys(out).length > 0 ? out : null;
}
