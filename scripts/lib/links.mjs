// @ts-check
// Links between a planning harness and the execution harness that builds from its handoff.
// The plan-level checks live here (a link may only point to the other blueprint of the same plan, and the two blueprints
// of a pair must fit together), plus a tolerant reader for the links stored in install records.
// Why a module of its own: plan, render, preview, status and validate all read links, and only plan sees both blueprints.
import { isDeepStrictEqual } from 'node:util';
import { agentNameOf, conventionsNameOf, outputDirOf, playbookNameOf } from './blueprint.mjs';
import { PATHS } from './constants.mjs';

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
 * @param {Issue} issue
 * @param {string} label
 * @returns {Issue}
 */
export function withPairLabel(issue, label) {
  return { ...issue, path: issue.path === undefined ? label : `${label} ${issue.path}` };
}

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
 * The segments of an output folder as compared for overlap: `.` and empty segments are dropped and case is ignored.
 * Why ignore case: on a case-insensitive file system `Docs/blog` and `docs/blog` are the same folder.
 * @param {string} dir
 * @returns {string[]}
 */
const folderSegments = (dir) => dir.split('/').filter((s) => s !== '' && s !== '.').map((s) => s.toLowerCase());

/**
 * Whether two output folders are the same folder or one lies inside the other (compared by path segments, so
 * `docs/blog` and `docs/blog-plan` do not overlap). Exported for the link checks of an edit plan, which compare the
 * folders of linked harnesses the same way as a pair.
 * @param {string} a
 * @param {string} b
 * @returns {boolean}
 */
export function foldersOverlap(a, b) {
  const sa = folderSegments(a);
  const sb = folderSegments(b);
  const [short, long] = sa.length <= sb.length ? [sa, sb] : [sb, sa];
  return short.every((s, i) => s === long[i]);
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
  /** @type {(code: string, message: string, path?: string) => void} */
  const err = (code, message, path) => {
    issues.push(path === undefined ? { level: 'error', code, message } : { level: 'error', code, message, path });
  };

  if (bps.length === 1) {
    for (const { path, target } of linkTargetsOf(bps[0])) {
      err('LINK_TARGET_NOT_IN_PLAN', `'${path}' links to '${target}', but links can only point to the other harness of the same install. Install the pair together with two blueprint files (one planning, one execution), or remove the link.`, path);
    }
    return issues;
  }

  const [a, b] = bps;
  const at = (/** @type {Blueprint} */ bp, /** @type {string} */ path) => `[${bp.name}] ${path}`;

  // Every link must name the other blueprint of this plan.
  for (const [self, other] of [[a, b], [b, a]]) {
    for (const { path, target } of linkTargetsOf(self)) {
      if (target === other.name) continue;
      err('LINK_TARGET_NOT_IN_PLAN', `'${path}' of '${self.name}' links to '${target}', but links can only point to the other harness of the same install, '${other.name}'. Name '${other.name}' there, or remove the link.`, at(self, path));
    }
  }

  const sameName = a.name === b.name;
  if (sameName) {
    err('PAIR_INVALID', `Both blueprints are named '${a.name}'. The two harnesses of a pair need different names, such as '<domain>-plan' for the planning harness and '<domain>' for the execution harness.`);
  }

  const planning = bps.find((bp) => bp.kind === 'planning');
  const execution = bps.find((bp) => bp.kind === 'execution');
  if (planning === undefined || execution === undefined) {
    err('PAIR_INVALID', `Two blueprints are installed together only as a linked pair of one planning and one execution blueprint, but '${a.name}' and '${b.name}' are both ${a.kind} blueprints. Install them one at a time, or make one of them the other kind.`);
  } else if (!sameName) {
    // Both sides must name each other. A planFrom that names another harness was reported above.
    if (!(planning.links?.feeds ?? []).includes(execution.name)) {
      err('PAIR_INVALID', `'${planning.name}' and '${execution.name}' are installed together as a linked pair, so the planning blueprint must name the execution harness: add "${execution.name}" to links.feeds of '${planning.name}'.`, at(planning, 'links.feeds'));
    }
    if (typeof execution.links?.planFrom !== 'string') {
      err('PAIR_INVALID', `'${planning.name}' and '${execution.name}' are installed together as a linked pair, so the execution blueprint must name the planning harness: set links.planFrom of '${execution.name}' to "${planning.name}".`, at(execution, 'links.planFrom'));
    }
  }

  // The .env protection belongs to the whole project, so the two blueprints must ask for the same one.
  if (!isDeepStrictEqual(a.projectBaseline, b.projectBaseline)) {
    err('PAIR_INVALID', `'${a.name}' and '${b.name}' have different projectBaseline values. The .env protection is shared by the whole project, so give both blueprints the same projectBaseline.`);
  }

  // Each harness writes its own topic folders, so neither output folder may be the other or lie inside it.
  const dirA = outputDirOf(a);
  const dirB = outputDirOf(b);
  if (foldersOverlap(dirA, dirB)) {
    const field = (/** @type {Blueprint} */ bp) => (bp.kind === 'planning' ? 'outputsDir' : 'workDir');
    err('PAIR_INVALID', `The output folders of the pair overlap: '${dirA}' (${field(a)} of '${a.name}') and '${dirB}' (${field(b)} of '${b.name}'). Give each harness its own folder, neither inside the other, such as docs/<planning name> and work/<execution name>.`);
  }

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
    issues.push({ level: 'error', code: 'NAME_COLLISION', message: `Both harnesses of this pair would install an agent named '${agent}' (role '${roleA}' of '${a.name}' and role '${roleB}' of '${b.name}'). Change one of the role ids or a harness name.`, path: `${PATHS.agents}/${agent}.md` });
  }
  for (const skill of na.skills) {
    if (!nb.skills.has(skill) || clashedPlaybooks.has(skill)) continue;
    issues.push({ level: 'error', code: 'NAME_COLLISION', message: `Both harnesses of this pair would install a skill named '${skill}'. Change a harness name or a role id.`, path: `${PATHS.skills}/${skill}/SKILL.md` });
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
