// @ts-check
// Blueprint validator. It does not stop at the first error; it collects every problem and returns them all at once.
// Why: so everything can be fixed in one pass, which cuts down on round trips.
import {
  BLUEPRINT_SCHEMA_VERSION, NAME_PATTERN, NAME_MIN_LENGTH, NAME_MAX_LENGTH,
  KNOWN_TOOLS, ENV_EXCEPTION_PATTERN, ENV_EXCEPTIONS_MAX, ENV_EXCEPTION_SUFFIXES, CONVENTIONS_CONFIDENCES,
  HANDOFF_FILE, EXECUTION_STAGES, PLANNING_STAGES, DEFAULT_FIX_ROUNDS, MODEL_ALIASES, MODEL_ID_PATTERN, AREA_PATTERN,
  FLOW_OUTPUT_PATTERN, TDD_COMMAND_PATTERN, TDD_COMMAND_MAX, DEFAULT_DOCS_DIR, WORK_ROOT, CLAUDE_ROOT, CLAUDE_MD_SECTIONS,
  WORKTREE_NEVER_COPIED, WORKTREE_PATTERN, WORKTREES_ROOT,
} from './constants.mjs';

import { validateHookParams } from './recipes.mjs';
import { isSecretPath } from './secrets.mjs';
import { copyIssue, issue, issueAt, ref } from './messages.mjs';

/** @typedef {import('./types.mjs').Issue} Issue */
/** @typedef {import('./types.mjs').Recipe} Recipe */
/** @typedef {import('./types.mjs').Tooling} Tooling */
/** @typedef {import('./types.mjs').Blueprint} Blueprint */
/** @typedef {import('./types.mjs').FlowStep} FlowStep */

/**
 * @param {unknown} v
 * @returns {v is Record<string, unknown>}
 */
function isPlainObject(v) {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/**
 * @param {unknown} v
 * @returns {v is string}
 */
function isNonEmptyString(v) {
  return typeof v === 'string' && v.trim() !== '';
}

/** Agent name: `<harness>-<role>` */
export function agentNameOf(/** @type {string} */ harnessName, /** @type {string} */ roleId) {
  return `${harnessName}-${roleId}`;
}

/** Playbook skill name: `<agent>-playbook` */
export function playbookNameOf(/** @type {string} */ agentName) {
  return `${agentName}-playbook`;
}

/** Code conventions skill name: `<harness>-conventions` */
export function conventionsNameOf(/** @type {string} */ harnessName) {
  return `${harnessName}-conventions`;
}

/** Method skill name of an execution harness: `<harness>-sdd` (the spec-driven and test-first rules its agents follow) */
export function methodSkillNameOf(/** @type {string} */ harnessName) {
  return `${harnessName}-sdd`;
}

/**
 * The file a flow step writes in the task or topic folder: `NN_<role>_<output>` (`01_spec-writer_spec.md`), so the
 * folder lists the files in step order and says who wrote each. The record step of a planning harness writes the handoff
 * unprefixed, because the execution side looks for `<outputsDir>/*\/handoff.md` by that name.
 * @param {FlowStep} step a step of a blueprint that passed validateBlueprint
 * @returns {string}
 */
export function stepFileOf(step) {
  if (step.stage === 'record') return HANDOFF_FILE;
  return `${String(step.step).padStart(2, '0')}_${step.role}_${step.output}`;
}

/**
 * The fix rounds (execution) or revision rounds (planning) of a blueprint: its `fixRounds`, or the default.
 * @param {Blueprint} bp
 * @returns {number}
 */
export function fixRoundsOf(bp) {
  return typeof bp.fixRounds === 'number' ? bp.fixRounds : DEFAULT_FIX_ROUNDS;
}

/**
 * Whether a blueprint is a code harness that works test-first: an execution blueprint with `tdd`.
 * @param {Blueprint} bp
 * @returns {boolean}
 */
export function isTddHarness(bp) {
  return bp.kind === 'execution' && bp.tdd !== undefined && bp.tdd !== null;
}

/**
 * The commands verification runs: `tdd.verifyCommands`, or the test command alone.
 * @param {Blueprint} bp a test-first blueprint
 * @returns {string[]}
 */
export function verifyCommandsOf(bp) {
  const tdd = bp.tdd;
  if (!tdd) return [];
  return Array.isArray(tdd.verifyCommands) && tdd.verifyCommands.length > 0 ? tdd.verifyCommands : [tdd.testCommand];
}

/**
 * The build steps of an execution blueprint in groups that run together. Consecutive build steps whose roles all have an
 * `area` form one parallel group (the leader starts them in one message, each only when its area has ACs); a build step
 * whose role has no area is a group of its own and runs after the one before it.
 * @param {Blueprint} bp a blueprint that passed validateBlueprint
 * @returns {FlowStep[][]}
 */
export function buildGroupsOf(bp) {
  /** @type {FlowStep[][]} */
  const groups = [];
  /** @type {FlowStep[] | null} */
  let open = null;
  const hasArea = (/** @type {FlowStep} */ f) => typeof bp.roles.find((r) => r.id === f.role)?.area === 'string';
  for (const f of bp.flow) {
    if (f.stage !== 'build') { open = null; continue; }
    if (hasArea(f) && open !== null) { open.push(f); continue; }
    const group = [f];
    groups.push(group);
    open = hasArea(f) ? group : null;
  }
  return groups;
}

/**
 * The folder a harness writes its topic folders under: `outputsDir` for a planning harness, `workDir` for an execution
 * harness. Why one helper: the renderer and the preview must print the same folder for both kinds.
 * @param {Blueprint} bp a blueprint that passed validateBlueprint
 * @returns {string} e.g. `docs/blog-plan` or `work/feature`
 */
export function outputDirOf(bp) {
  const dir = bp.kind === 'planning' ? bp.outputsDir : bp.workDir;
  // Defensive: validation requires the field of the blueprint's kind, so a missing one means validation was skipped.
  if (typeof dir !== 'string' || dir === '') {
    throw new Error(`The ${bp.kind} blueprint has no ${bp.kind === 'planning' ? 'outputsDir' : 'workDir'} (the blueprint must pass validation first)`);
  }
  return dir;
}

/**
 * The result docs folder of an execution blueprint (`docsDir`), or null when the harness writes no result docs.
 * @param {Blueprint} bp a blueprint that passed validateBlueprint
 * @returns {string | null} e.g. `docs/feature`
 */
export function docsDirOf(bp) {
  return bp.kind === 'execution' && typeof bp.docsDir === 'string' && bp.docsDir !== '' ? bp.docsDir : null;
}

/**
 * Checks whether a path is a relative path that is safe to use inside the project.
 * Absolute paths, `..` segments, backslashes (Windows paths / bypass attempts), and empty strings are rejected.
 * @param {string} p
 * @returns {boolean}
 */
export function isSafeRelativePath(p) {
  if (typeof p !== 'string' || p.trim() === '') return false;
  if (p.startsWith('/') || p.includes('\\') || /^[A-Za-z]:/.test(p)) return false;
  return !p.split('/').includes('..');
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
 * `docs/blog` and `docs/blog-plan` do not overlap). Used by the blueprint's own docsDir check, the pair
 * rules and the link checks of an edit plan, so every folder comparison works the same way.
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

// Claude Code dynamic-context commands: an inline `!` directly followed by a backquoted command, or a fenced block opened with ```!.
// Why: Claude Code runs them as shell commands when the skill loads, so they would run outside the preview and outside env-guard.
// The inline rule is deliberately broad (any `!` followed by a backquote): a false positive only asks for a rewording.
const DYNAMIC_COMMAND_PATTERNS = [/!`/, /```!/];

/**
 * Whether a text contains a Claude Code dynamic-context command.
 * @param {unknown} text
 * @returns {boolean}
 */
export function hasDynamicCommand(text) {
  return typeof text === 'string' && DYNAMIC_COMMAND_PATTERNS.some((re) => re.test(text));
}

/**
 * The BP_DYNAMIC_COMMAND issue for a field. Why one builder: the conventions check runs outside validateBlueprint but
 * must report exactly what the other generated texts report.
 * @param {string} path
 * @returns {Issue}
 */
function dynamicCommandIssue(path) {
  return issueAt('error', 'BP_DYNAMIC_COMMAND', path, 'issue.BP_DYNAMIC_COMMAND', { path });
}

/**
 * A value as the blueprint has it, for a "(current value: ...)" part of a message: its JSON text (`undefined` when it has
 * none, as a template literal prints it).
 * @param {unknown} v
 * @returns {string}
 */
const jsonOf = (v) => String(JSON.stringify(v));

// Optional line reference at the end of a conventions evidence item: `:12` or `:12-30` (lines are counted from 1).
const EVIDENCE_LINES = /:([1-9]\d*)(?:-([1-9]\d*))?$/;
// Control characters (newlines included) would break the single bullet line the evidence is printed on.
const CONTROL_CHARS = /[\u0000-\u001f\u007f]/;

/**
 * The file part of a conventions evidence item: the item without its optional `:N` or `:N-M` line suffix.
 * @param {string} evidence e.g. `src/users.js:12-30`
 * @returns {string} e.g. `src/users.js`
 */
export function evidenceFileOf(evidence) {
  const m = EVIDENCE_LINES.exec(evidence);
  return m ? evidence.slice(0, m.index) : evidence;
}

/**
 * Whether a conventions evidence item is a safe project-relative file path, optionally followed by `:N` or `:N-M`.
 * A colon still left once the suffix is stripped (`src/a.js:`, `src/a.js:x`) is a malformed line reference, so it is
 * rejected rather than guessed at; so is a backwards range (`:30-12`) and a folder (trailing `/`).
 * @param {unknown} evidence
 * @returns {evidence is string}
 */
export function isSafeEvidence(evidence) {
  if (typeof evidence !== 'string' || CONTROL_CHARS.test(evidence)) return false;
  const m = EVIDENCE_LINES.exec(evidence);
  if (m && m[2] !== undefined && Number(m[2]) < Number(m[1])) return false;
  const file = evidenceFileOf(evidence);
  return isSafeRelativePath(file) && !file.includes(':') && !file.endsWith('/');
}

/**
 * Every well-formed evidence item of a conventions value, with its field path and its file part. Malformed parts and
 * unsafe items are skipped, never thrown on. Why: validate reads conventions back from install records a user may have
 * edited, and must neither crash on them nor look up a path outside the project.
 * @param {unknown} conventions
 * @returns {Array<{ path: string, evidence: string, file: string }>}
 */
export function conventionsEvidence(conventions) {
  /** @type {Array<{ path: string, evidence: string, file: string }>} */
  const out = [];
  if (!isPlainObject(conventions) || !Array.isArray(conventions.sections)) return out;
  conventions.sections.forEach((section, i) => {
    if (!isPlainObject(section) || !Array.isArray(section.rules)) return;
    section.rules.forEach((rule, j) => {
      if (!isPlainObject(rule) || !Array.isArray(rule.evidence)) return;
      rule.evidence.forEach((evidence, k) => {
        if (!isSafeEvidence(evidence)) return;
        out.push({ path: `conventions.sections[${i}].rules[${j}].evidence[${k}]`, evidence, file: evidenceFileOf(evidence) });
      });
    });
  });
  return out;
}

/**
 * Base tool name without a permission pattern ('Write(src/**)' -> 'Write').
 * @param {string} tool
 * @returns {string}
 */
const toolBase = (tool) => tool.replace(/\(.*$/, '').trim();

/**
 * Checks that a name follows the rules (lowercase letters, digits, hyphens, length limits).
 * @param {string} name
 */
function isValidName(name) {
  return name.length >= NAME_MIN_LENGTH && name.length <= NAME_MAX_LENGTH && NAME_PATTERN.test(name);
}

// Harness names may not end like the skills harness-kit generates (hidden playbooks, conventions and method skills).
const RESERVED_NAME_ENDING = /-(?:playbook|conventions|sdd)$/;

/**
 * A value that counts as "not given" for an optional field.
 * @param {unknown} v
 * @returns {v is undefined | null}
 */
const isAbsent = (v) => v === undefined || v === null;

/**
 * Checks the parameters of one hook that are tied to the project's tooling (`detected`): every item must be a tool the
 * project really uses. Why: a formatter or linter hook for a tool the project lacks would do nothing at best, and at worst
 * run a different tool found on PATH, so it is stopped before install.
 * A parameter that already has a shape, pattern or choice issue is skipped, so one wrong value is reported once.
 * @param {Recipe} recipe
 * @param {Record<string, unknown>} params
 * @param {Issue[]} paramIssues the validateHookParams result for the same params
 * @param {Tooling} tooling
 * @param {string} base e.g. `hooks[0]`
 * @returns {Issue[]}
 */
function checkDetectedParams(recipe, params, paramIssues, tooling, base) {
  /** @type {Issue[]} */
  const issues = [];
  for (const [name, def] of Object.entries(recipe.params)) {
    if (def.detected === undefined) continue;
    const value = params[name];
    if (!Array.isArray(value)) continue;
    const own = `params.${name}`;
    if (paramIssues.some((i) => i.path === own || (i.path ?? '').startsWith(`${own}[`))) continue;
    const list = Array.isArray(tooling[def.detected]) ? tooling[def.detected] : [];
    for (const item of value) {
      if (typeof item !== 'string' || list.includes(item)) continue;
      // The tooling list's own name (`formatters`, `linters`) is a word of the message, so it follows the language.
      const tools = def.detected === 'formatters' ? ref('phrase.formatters') : def.detected === 'linters' ? ref('phrase.linters') : String(def.detected);
      const params = { value: JSON.stringify(item), name, recipe: recipe.id, tools };
      issues.push(list.length > 0
        ? issueAt('error', 'HOOK_PARAM_NOT_DETECTED', `${base}.${own}`, 'issue.HOOK_PARAM_NOT_DETECTED.listed', { ...params, list: list.join(', ') })
        : issueAt('error', 'HOOK_PARAM_NOT_DETECTED', `${base}.${own}`, 'issue.HOOK_PARAM_NOT_DETECTED.none', params));
    }
  }
  return issues;
}

const ANALYZED_AT_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const COMMIT_PATTERN = /^[0-9a-f]{7,40}$/i;

/**
 * Whether a value is a YYYY-MM-DD string naming a real calendar date (2026-02-30 is not one).
 * @param {unknown} v
 * @returns {boolean}
 */
function isIsoDate(v) {
  if (typeof v !== 'string' || !ANALYZED_AT_PATTERN.test(v)) return false;
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
}

/**
 * A non-empty string on a single line. Why: a section title becomes one heading line and a rule text one bullet line,
 * so a line break would split them and could start unrelated markdown.
 * @param {unknown} v
 * @returns {v is string}
 */
const isSingleLine = (v) => isNonEmptyString(v) && !/[\r\n]/.test(v);

/**
 * Checks the `conventions` field: its shape, the roles it links, and that every rule rests on safe, non-secret files.
 * Whether those files exist is checked by plan, which knows the project folder.
 * @param {unknown} conv
 * @param {Set<string>} roleIds the valid role ids of the blueprint
 * @param {string} name the harness name, or '' when it is invalid (the skill name length check is then skipped)
 * @returns {Issue[]}
 */
function checkConventions(conv, roleIds, name) {
  /** @type {Issue[]} */
  const issues = [];
  /** @type {(code: string, key: string, params: import('./messages.mjs').MessageParams, path: string) => void} */
  const err = (code, key, params, path) => { issues.push(issue('error', code, key, params, path)); };
  /** @type {(path: string, key: string, params?: import('./messages.mjs').MessageParams) => void} */
  const invalid = (path, key, params = { path }) => err('BP_CONVENTIONS_INVALID', key, params, path);

  if (!isPlainObject(conv)) {
    invalid('conventions', 'issue.BP_CONVENTIONS_INVALID.notObject', {});
    return issues;
  }
  if (name !== '') {
    const skill = conventionsNameOf(name);
    if (skill.length > NAME_MAX_LENGTH) {
      err('BP_CONVENTIONS_NAME_TOO_LONG', 'issue.BP_CONVENTIONS_NAME_TOO_LONG', { skill, length: skill.length, max: NAME_MAX_LENGTH }, 'name');
    }
  }
  if (!isIsoDate(conv.analyzedAt)) {
    invalid('conventions.analyzedAt', 'issue.BP_CONVENTIONS_INVALID.analyzedAt', { value: jsonOf(conv.analyzedAt) });
  }
  if (!(conv.commit === null || (typeof conv.commit === 'string' && COMMIT_PATTERN.test(conv.commit)))) {
    invalid('conventions.commit', 'issue.BP_CONVENTIONS_INVALID.commit', { value: jsonOf(conv.commit) });
  }

  if (!Array.isArray(conv.roles) || conv.roles.length === 0) {
    invalid('conventions.roles', 'issue.BP_CONVENTIONS_INVALID.roles', {});
  } else {
    /** @type {Set<unknown>} */
    const seen = new Set();
    conv.roles.forEach((id, i) => {
      const p = `conventions.roles[${i}]`;
      if (typeof id !== 'string' || !roleIds.has(id)) {
        err('BP_CONVENTIONS_ROLE_UNKNOWN', 'issue.BP_CONVENTIONS_ROLE_UNKNOWN', { role: jsonOf(id) }, p);
      } else if (seen.has(id)) {
        invalid(p, 'issue.BP_CONVENTIONS_INVALID.roleTwice', { role: id });
      }
      seen.add(id);
    });
  }

  if (!Array.isArray(conv.sections) || conv.sections.length === 0) {
    invalid('conventions.sections', 'issue.BP_CONVENTIONS_INVALID.sections', {});
    return issues;
  }
  conv.sections.forEach((section, i) => {
    const sp = `conventions.sections[${i}]`;
    if (!isPlainObject(section)) { invalid(sp, 'issue.BP_CONVENTIONS_INVALID.section'); return; }
    if (!isSingleLine(section.title)) invalid(`${sp}.title`, 'issue.BP_CONVENTIONS_INVALID.title');
    else if (hasDynamicCommand(section.title)) issues.push(dynamicCommandIssue(`${sp}.title`));
    if (!Array.isArray(section.rules) || section.rules.length === 0) {
      invalid(`${sp}.rules`, 'issue.BP_CONVENTIONS_INVALID.rules');
      return;
    }
    section.rules.forEach((rule, j) => {
      const rp = `${sp}.rules[${j}]`;
      if (!isPlainObject(rule)) { invalid(rp, 'issue.BP_CONVENTIONS_INVALID.rule'); return; }
      if (!isSingleLine(rule.text)) invalid(`${rp}.text`, 'issue.BP_CONVENTIONS_INVALID.text');
      else if (hasDynamicCommand(rule.text)) issues.push(dynamicCommandIssue(`${rp}.text`));

      const ep = `${rp}.evidence`;
      if (rule.evidence === undefined || rule.evidence === null || (Array.isArray(rule.evidence) && rule.evidence.length === 0)) {
        err('BP_CONVENTIONS_NO_EVIDENCE', 'issue.BP_CONVENTIONS_NO_EVIDENCE', { rule: rp }, ep);
      } else if (!Array.isArray(rule.evidence)) {
        invalid(ep, 'issue.BP_CONVENTIONS_INVALID.evidence');
      } else {
        rule.evidence.forEach((item, k) => {
          const ip = `${ep}[${k}]`;
          if (!isSafeEvidence(item)) {
            err('BP_CONVENTIONS_EVIDENCE_UNSAFE', 'issue.BP_CONVENTIONS_EVIDENCE_UNSAFE', { evidence: jsonOf(item) }, ip);
          } else if (isSecretPath(evidenceFileOf(item))) {
            // The same patterns keep these files out of the scan, so a secret file can never ground a rule.
            err('BP_CONVENTIONS_EVIDENCE_SECRET', 'issue.BP_CONVENTIONS_EVIDENCE_SECRET', { evidence: item }, ip);
          } else if (hasDynamicCommand(item)) {
            issues.push(dynamicCommandIssue(ip));
          }
        });
      }

      if (typeof rule.confidence !== 'string' || !CONVENTIONS_CONFIDENCES.includes(rule.confidence)) {
        // The allowed values are written out in the catalog text (a test checks they are CONVENTIONS_CONFIDENCES), so
        // the word between them follows the language.
        invalid(`${rp}.confidence`, 'issue.BP_CONVENTIONS_INVALID.confidence', { path: rp, value: jsonOf(rule.confidence) });
      }
    });
  });
  return issues;
}

/**
 * Checks the `worktreeInclude` field: a list of patterns, each once and each with a one-line reason, that name nothing a
 * worktree installs itself or that stays in the project folder.
 * @param {unknown} list a value that is neither undefined nor null
 * @returns {Issue[]}
 */
function checkWorktreeInclude(list) {
  /** @type {Issue[]} */
  const issues = [];
  /** @type {(key: string, path: string, params?: import('./messages.mjs').MessageParams) => void} */
  const err = (key, path, params = {}) => { issues.push(issue('error', 'BP_WORKTREEINCLUDE_INVALID', key, params, path)); };
  if (!Array.isArray(list) || list.length === 0) {
    err('issue.BP_WORKTREEINCLUDE_INVALID.list', 'worktreeInclude');
    return issues;
  }
  /** @type {Set<string>} */
  const seen = new Set();
  list.forEach((item, i) => {
    const base = `worktreeInclude[${i}]`;
    if (!isPlainObject(item)) { err('issue.BP_WORKTREEINCLUDE_INVALID.item', base, { path: base }); return; }
    const { pattern, reason } = item;
    if (!isSingleLine(reason)) err('issue.BP_WORKTREEINCLUDE_INVALID.reason', `${base}.reason`, { path: `${base}.reason` });
    if (typeof pattern !== 'string' || !WORKTREE_PATTERN.test(pattern) || /^[*/]+$/.test(pattern)) {
      err('issue.BP_WORKTREEINCLUDE_INVALID.pattern', `${base}.pattern`, { value: jsonOf(pattern) });
      return;
    }
    if (pattern.split('/').some((part) => WORKTREE_NEVER_COPIED.includes(part)) || foldersOverlap(pattern, WORKTREES_ROOT)) err('issue.BP_WORKTREEINCLUDE_INVALID.never', `${base}.pattern`, { value: pattern });
    if (seen.has(pattern)) err('issue.BP_WORKTREEINCLUDE_INVALID.twice', `${base}.pattern`, { value: pattern });
    seen.add(pattern);
  });
  return issues;
}

// An `@` that starts a word: Claude Code imports the file it names (`@README.md`), unless it stands in backquotes.
const IMPORT_PATTERN = /(?:^|[^A-Za-z0-9_.-])@\S/;

/**
 * Whether a line would import a file when it stands in a `CLAUDE.md`. A package name such as `@types/node` outside
 * backquotes looks like an import too.
 * @param {string} text
 * @returns {boolean}
 */
const hasImport = (text) => IMPORT_PATTERN.test(text.replace(/`[^`]*`/g, '``'));

/**
 * Every line of a claudeMd value that is well-formed, with its field path, section and evidence. Malformed parts are
 * skipped (checkClaudeMd reports them).
 * @param {unknown} claudeMd
 * @returns {Array<{ path: string, section: string, text: string, evidence: unknown[] }>}
 */
export function claudeMdLines(claudeMd) {
  if (!isPlainObject(claudeMd)) return [];
  return CLAUDE_MD_SECTIONS.flatMap(({ key }) => {
    const list = claudeMd[key];
    if (!Array.isArray(list)) return [];
    return list.flatMap((line, i) => (isPlainObject(line) && typeof line.text === 'string'
      ? [{ path: `claudeMd.${key}[${i}]`, section: key, text: line.text, evidence: Array.isArray(line.evidence) ? line.evidence : [] }]
      : []));
  });
}

/**
 * Checks the `claudeMd` field: its shape, and that every line is one line of plain text that imports nothing and rests
 * on safe, non-secret files. Whether those files exist, and whether the project may get a `CLAUDE.md` at all, is
 * checked by plan, which knows the project folder.
 * @param {unknown} claudeMd a value that is neither undefined nor null
 * @returns {Issue[]}
 */
function checkClaudeMd(claudeMd) {
  /** @type {Issue[]} */
  const issues = [];
  /** @type {(code: string, key: string, path: string, params?: import('./messages.mjs').MessageParams) => void} */
  const err = (code, key, path, params = { path }) => { issues.push(issue('error', code, key, params, path)); };

  if (!isPlainObject(claudeMd)) {
    err('BP_CLAUDEMD_INVALID', 'issue.BP_CLAUDEMD_INVALID.notObject', 'claudeMd', {});
    return issues;
  }
  let count = 0;
  for (const [key, list] of Object.entries(claudeMd)) {
    const base = `claudeMd.${key}`;
    if (!CLAUDE_MD_SECTIONS.some((s) => s.key === key)) { err('BP_CLAUDEMD_INVALID', 'issue.BP_CLAUDEMD_INVALID.section', base, { key }); continue; }
    if (!Array.isArray(list)) { err('BP_CLAUDEMD_INVALID', 'issue.BP_CLAUDEMD_INVALID.list', base); continue; }
    list.forEach((line, i) => {
      const lp = `${base}[${i}]`;
      count += 1;
      if (!isPlainObject(line)) { err('BP_CLAUDEMD_INVALID', 'issue.BP_CLAUDEMD_INVALID.line', lp); return; }
      if (!isSingleLine(line.text)) err('BP_CLAUDEMD_INVALID', 'issue.BP_CLAUDEMD_INVALID.text', `${lp}.text`);
      else {
        if (hasDynamicCommand(line.text)) issues.push(dynamicCommandIssue(`${lp}.text`));
        if (hasImport(line.text)) err('BP_CLAUDEMD_IMPORT', 'issue.BP_CLAUDEMD_IMPORT', `${lp}.text`);
      }
      const ep = `${lp}.evidence`;
      if (!Array.isArray(line.evidence) || line.evidence.length === 0) { err('BP_CLAUDEMD_EVIDENCE', 'issue.BP_CLAUDEMD_EVIDENCE.none', ep); return; }
      line.evidence.forEach((item, k) => {
        const ip = `${ep}[${k}]`;
        if (!isSafeEvidence(item)) err('BP_CLAUDEMD_EVIDENCE', 'issue.BP_CLAUDEMD_EVIDENCE.unsafe', ip, { evidence: jsonOf(item) });
        else if (isSecretPath(evidenceFileOf(item))) err('BP_CLAUDEMD_EVIDENCE', 'issue.BP_CLAUDEMD_EVIDENCE.secret', ip, { evidence: item });
      });
    });
  }
  if (count === 0 && issues.length === 0) err('BP_CLAUDEMD_INVALID', 'issue.BP_CLAUDEMD_INVALID.empty', 'claudeMd', {});
  return issues;
}

/**
 * Checks the shape of `links`: an object whose only keys are `planFrom` (on an execution blueprint, one planning harness
 * name) and `feeds` (on a planning blueprint, a non-empty list of execution harness names).
 * Whether a named harness really is the other blueprint of the same plan is checked by plan, which sees both blueprints.
 * @param {unknown} links a value that is neither undefined nor null
 * @param {'execution' | 'planning' | null} kind the blueprint kind, or null when it is invalid (the kind checks are skipped)
 * @param {string} name the harness name, for the self-link check
 * @returns {Issue[]}
 */
function checkLinks(links, kind, name) {
  /** @type {Issue[]} */
  const issues = [];
  /** @type {(path: string, key: string, params?: import('./messages.mjs').MessageParams) => void} */
  const invalid = (path, key, params) => { issues.push(issue('error', 'BP_LINKS_INVALID', key, params, path)); };
  /** @type {(path: string, key: string) => void} */
  const notForKind = (path, key) => { issues.push(issue('error', 'BP_FIELD_NOT_FOR_KIND', key, undefined, path)); };

  if (!isPlainObject(links)) {
    invalid('links', 'issue.BP_LINKS_INVALID.notObject', { value: jsonOf(links) });
    return issues;
  }

  /**
   * Reports a linked name that breaks the harness name rule or points back at this harness.
   * @param {unknown} target
   * @param {string} path
   * @returns {boolean} whether the name is usable
   */
  const checkTarget = (target, path) => {
    if (typeof target !== 'string' || !isValidName(target) || RESERVED_NAME_ENDING.test(target)) {
      invalid(path, 'issue.BP_LINKS_INVALID.name', { target: jsonOf(target), path, min: NAME_MIN_LENGTH, max: NAME_MAX_LENGTH });
      return false;
    }
    if (target === name) {
      invalid(path, 'issue.BP_LINKS_INVALID.self', { path, name });
      return false;
    }
    return true;
  };

  for (const [key, value] of Object.entries(links)) {
    const path = `links.${key}`;
    if (key === 'planFrom') {
      if (kind === 'planning') {
        notForKind(path, 'issue.BP_FIELD_NOT_FOR_KIND.planFrom');
      } else {
        checkTarget(value, path);
      }
    } else if (key === 'feeds') {
      if (kind === 'execution') {
        notForKind(path, 'issue.BP_FIELD_NOT_FOR_KIND.feeds');
      } else if (!Array.isArray(value) || value.length === 0) {
        invalid(path, 'issue.BP_LINKS_INVALID.feeds', { value: jsonOf(value) });
      } else {
        /** @type {Set<string>} */
        const seen = new Set();
        value.forEach((target, i) => {
          const p = `${path}[${i}]`;
          if (!checkTarget(target, p)) return;
          if (seen.has(target)) invalid(p, 'issue.BP_LINKS_INVALID.feedsTwice', { target });
          seen.add(target);
        });
      }
    } else {
      invalid(path, 'issue.BP_LINKS_INVALID.unknownKey', { key });
    }
  }
  return issues;
}

// The keys of one `overrides` item, and the form of its baseHash: the lowercase sha256 hex `show` prints as currentSha256.
const OVERRIDE_KEYS = ['path', 'baseHash', 'content'];
const SHA256_HEX = /^[0-9a-f]{64}$/;

/**
 * Checks the shape of `overrides`: an array of `{ path, baseHash, content }` (a non-empty path, a 64-character lowercase
 * hex hash, non-empty content), with no unknown key and no path listed twice (OVERRIDE_INVALID). The content becomes a
 * harness file as written, so it may not hold a dynamic-context command (BP_DYNAMIC_COMMAND at `overrides[i].content`).
 * Whether an override is allowed at all (edit plans of an installed harness, a file the user edited, the hash still
 * current) is checked by plan, which sees the records and the disk.
 * @param {unknown} overrides a value that is neither undefined nor null
 * @returns {Issue[]}
 */
function checkOverrides(overrides) {
  /** @type {Issue[]} */
  const issues = [];
  /** @type {(path: string, key: string, params: import('./messages.mjs').MessageParams) => void} */
  const invalid = (path, key, params) => { issues.push(issue('error', 'OVERRIDE_INVALID', key, params, path)); };
  if (!Array.isArray(overrides)) {
    invalid('overrides', 'issue.OVERRIDE_INVALID.notList', { value: jsonOf(overrides) });
    return issues;
  }
  /** @type {Set<string>} */
  const seen = new Set();
  overrides.forEach((item, i) => {
    const base = `overrides[${i}]`;
    if (!isPlainObject(item)) {
      invalid(base, 'issue.OVERRIDE_INVALID.notObject', { path: base });
      return;
    }
    for (const key of Object.keys(item)) {
      if (!OVERRIDE_KEYS.includes(key)) invalid(`${base}.${key}`, 'issue.OVERRIDE_INVALID.unknownKey', { path: base, key });
    }
    if (!isNonEmptyString(item.path)) {
      invalid(`${base}.path`, 'issue.OVERRIDE_INVALID.path', { path: base, value: jsonOf(item.path) });
    } else if (seen.has(item.path)) {
      invalid(`${base}.path`, 'issue.OVERRIDE_INVALID.pathTwice', { file: item.path });
    } else {
      seen.add(item.path);
    }
    if (typeof item.baseHash !== 'string' || !SHA256_HEX.test(item.baseHash)) {
      invalid(`${base}.baseHash`, 'issue.OVERRIDE_INVALID.baseHash', { path: base, value: jsonOf(item.baseHash) });
    }
    if (!isNonEmptyString(item.content)) {
      invalid(`${base}.content`, 'issue.OVERRIDE_INVALID.content', { path: base });
    } else if (hasDynamicCommand(item.content)) {
      issues.push(dynamicCommandIssue(`${base}.content`));
    }
  });
  return issues;
}

// The keys of `tdd`.
const TDD_KEYS = ['testCommand', 'verifyCommands'];

/**
 * Checks one test or verify command: one line of plain words within TDD_COMMAND_MAX characters, without a watch flag.
 * Why so strict: the helper script splits it on spaces and runs it without a shell, the entry skill prints it inside
 * double quotes, and a watch run never ends, so it would hold the test lock forever.
 * @param {unknown} value
 * @param {string} path
 * @returns {Issue[]}
 */
function checkTddCommand(value, path) {
  if (typeof value !== 'string' || value.length > TDD_COMMAND_MAX || !TDD_COMMAND_PATTERN.test(value)) {
    return [issue('error', 'BP_TDD_INVALID', 'issue.BP_TDD_INVALID.command', { path, value: jsonOf(value), max: TDD_COMMAND_MAX }, path)];
  }
  if (value.split(' ').some((word) => /^--watch/.test(word))) {
    return [issue('error', 'BP_TDD_INVALID', 'issue.BP_TDD_INVALID.watch', { path, value }, path)];
  }
  return [];
}

/**
 * Checks the shape of `tdd`: an object with `testCommand` and an optional non-empty `verifyCommands` list, no other key.
 * @param {unknown} tdd a value that is neither undefined nor null
 * @returns {Issue[]}
 */
function checkTdd(tdd) {
  if (!isPlainObject(tdd)) return [issue('error', 'BP_TDD_INVALID', 'issue.BP_TDD_INVALID.notObject', { value: jsonOf(tdd) }, 'tdd')];
  /** @type {Issue[]} */
  const issues = [];
  for (const key of Object.keys(tdd)) {
    if (!TDD_KEYS.includes(key)) issues.push(issue('error', 'BP_TDD_INVALID', 'issue.BP_TDD_INVALID.unknownKey', { key }, `tdd.${key}`));
  }
  issues.push(...checkTddCommand(tdd.testCommand, 'tdd.testCommand'));
  if (!isAbsent(tdd.verifyCommands)) {
    if (!Array.isArray(tdd.verifyCommands) || tdd.verifyCommands.length === 0) {
      issues.push(issue('error', 'BP_TDD_INVALID', 'issue.BP_TDD_INVALID.verifyCommands', { value: jsonOf(tdd.verifyCommands) }, 'tdd.verifyCommands'));
    } else {
      tdd.verifyCommands.forEach((c, i) => issues.push(...checkTddCommand(c, `tdd.verifyCommands[${i}]`)));
    }
  }
  return issues;
}

/**
 * Checks the stages of a flow as a whole: each kind's required stages once, the optional ones at most once, and the
 * order the generated procedure follows (EXECUTION_STAGES / PLANNING_STAGES). A tests step exists exactly when the
 * harness works test-first. Only the first step out of order is reported.
 * @param {'execution' | 'planning'} kind
 * @param {Array<{ stage: string, index: number }>} steps every step of the flow, all with a valid stage
 * @param {boolean} tdd whether the blueprint has `tdd`
 * @returns {Issue[]}
 */
function checkStageShape(kind, steps, tdd) {
  /** @type {Issue[]} */
  const issues = [];
  const order = kind === 'planning' ? PLANNING_STAGES : EXECUTION_STAGES;
  // Stages a flow must have exactly once, may have at most once, or may repeat (research, build).
  const once = kind === 'planning' ? ['options', 'record'] : ['spec', 'verify', ...(tdd ? ['tests'] : [])];
  const atMostOnce = kind === 'planning' ? ['review'] : ['contract'];
  const required = kind === 'planning' ? once : [...once, 'build'];

  for (const stage of required) {
    if (!steps.some((s) => s.stage === stage)) {
      const key = stage === 'tests' ? 'issue.BP_STAGE_MISSING.tests' : 'issue.BP_STAGE_MISSING.stage';
      issues.push(issue('error', 'BP_STAGE_MISSING', key, { stage, kind }, 'flow'));
    }
  }
  for (const stage of [...once, ...atMostOnce]) {
    const found = steps.filter((s) => s.stage === stage);
    for (const extra of found.slice(1)) {
      const path = `flow[${extra.index}].stage`;
      issues.push(issue('error', 'BP_STAGE_TWICE', 'issue.BP_STAGE_TWICE', { stage, step: extra.index + 1, first: found[0].index + 1 }, path));
    }
  }
  if (kind === 'execution' && !tdd) {
    for (const s of steps.filter((x) => x.stage === 'tests')) {
      const path = `flow[${s.index}].stage`;
      issues.push(issue('error', 'BP_STAGE_INVALID', 'issue.BP_STAGE_INVALID.testsWithoutTdd', { path, step: s.index + 1 }, path));
    }
  }
  for (let i = 1; i < steps.length; i += 1) {
    if (order.indexOf(steps[i].stage) < order.indexOf(steps[i - 1].stage)) {
      const path = `flow[${steps[i].index}].stage`;
      issues.push(issue('error', 'BP_STAGE_ORDER', 'issue.BP_STAGE_ORDER', {
        step: steps[i].index + 1, stage: steps[i].stage, previous: steps[i - 1].stage, order: order.join(' → '),
      }, path));
      break;
    }
  }
  return issues;
}

/**
 * Checks the roles behind the stages: the verify role (execution) or the review role (planning) checks work it did not
 * produce; in a test-first harness every role that writes or runs tests has Bash; areas of one parallel build group
 * differ; and an execution harness whose build role changes code and runs commands is told it could work test-first.
 * The test-first suggestion needs the project's tooling (plan time): it is made only in a project with code.
 * @param {Record<string, unknown>} bp
 * @param {'execution' | 'planning'} kind
 * @param {Array<{ stage: string, index: number, role: string }>} steps every step of the flow, all with a valid stage
 * @param {boolean} tdd
 * @param {Tooling | undefined} tooling
 * @returns {Issue[]}
 */
function checkStageRoles(bp, kind, steps, tdd, tooling) {
  /** @type {Issue[]} */
  const issues = [];
  /** @type {Array<Record<string, unknown>>} */
  const roles = Array.isArray(bp.roles) ? bp.roles.filter(isPlainObject) : [];
  const roleOf = (/** @type {string} */ id) => roles.find((r) => r.id === id);
  const roleIndex = (/** @type {string} */ id) => (Array.isArray(bp.roles) ? bp.roles.findIndex((r) => isPlainObject(r) && r.id === id) : -1);
  const toolsOf = (/** @type {string} */ id) => {
    const tools = roleOf(id)?.tools;
    return Array.isArray(tools) ? tools.filter((t) => typeof t === 'string').map(toolBase) : [];
  };
  const rolesAt = (/** @type {string} */ stage) => [...new Set(steps.filter((s) => s.stage === stage).map((s) => s.role))];

  if (kind === 'execution') {
    const builders = new Set(rolesAt('build'));
    for (const s of steps.filter((x) => x.stage === 'verify' && builders.has(x.role))) {
      const path = `flow[${s.index}].role`;
      issues.push(issue('error', 'BP_VERIFY_NOT_INDEPENDENT', 'issue.BP_VERIFY_NOT_INDEPENDENT.verify', { role: s.role, step: s.index + 1 }, path));
    }
    if (tdd) {
      for (const id of new Set([...rolesAt('tests'), ...rolesAt('build'), ...rolesAt('verify')])) {
        const i = roleIndex(id);
        if (i >= 0 && !toolsOf(id).includes('Bash')) {
          issues.push(issue('error', 'BP_TDD_ROLE_NO_BASH', 'issue.BP_TDD_ROLE_NO_BASH', { role: id }, `roles[${i}].tools`));
        }
      }
    } else if (tooling !== undefined && tooling.languages.length > 0) {
      const coder = rolesAt('build').find((id) => toolsOf(id).includes('Edit') && toolsOf(id).includes('Bash'));
      if (coder !== undefined) issues.push(issue('warning', 'BP_TDD_SUGGESTED', 'issue.BP_TDD_SUGGESTED', { role: coder }, 'tdd'));
    }
    // Areas of one parallel group (consecutive build steps whose roles all have an area) must differ: each role owns its area.
    /** @type {Map<string, number>} area -> step of the open group */
    let seen = new Map();
    let open = false;
    for (const s of steps) {
      const area = roleOf(s.role)?.area;
      if (s.stage !== 'build' || typeof area !== 'string') { seen = new Map(); open = false; continue; }
      if (!open) { seen = new Map(); open = true; }
      const first = seen.get(area);
      if (first !== undefined) {
        const path = `flow[${s.index}].role`;
        issues.push(issue('error', 'BP_AREA_INVALID', 'issue.BP_AREA_INVALID.duplicate', { area, step: s.index + 1, first }, path));
      } else {
        seen.set(area, s.index + 1);
      }
    }
  } else {
    const writers = new Set(rolesAt('options'));
    for (const s of steps.filter((x) => x.stage === 'review' && writers.has(x.role))) {
      const path = `flow[${s.index}].role`;
      issues.push(issue('error', 'BP_VERIFY_NOT_INDEPENDENT', 'issue.BP_VERIFY_NOT_INDEPENDENT.review', { role: s.role, step: s.index + 1 }, path));
    }
  }
  return issues;
}

/**
 * Validates a blueprint and returns the list of problems. An empty array if there are none.
 * @param {unknown} bp The blueprint to validate (the JSON-parsed result)
 * @param {{ recipes: Map<string, Recipe>, tooling?: Tooling }} ctx Available hook recipes (the result of loadRecipes) and,
 *   when known, the project's tooling (detectTooling). Without `tooling` the `detected` parameter check is skipped
 *   (the blueprint alone cannot tell which tools the project has).
 * @returns {Issue[]}
 */
export function validateBlueprint(bp, ctx) {
  /** @type {Issue[]} */
  const issues = [];
  /** @type {(level: 'error'|'warning', code: string, key: string, params?: import('./messages.mjs').MessageParams, path?: string) => void} */
  const add = (level, code, key, params, path) => { issues.push(issue(level, code, key, params, path)); };
  /** @type {(code: string, key: string, params?: import('./messages.mjs').MessageParams, path?: string) => void} */
  const err = (code, key, params, path) => add('error', code, key, params, path);

  /** Reports BP_FIELD_MISSING if a string field is empty. */
  const requireString = (/** @type {unknown} */ value, /** @type {string} */ path) => {
    if (!isNonEmptyString(value)) {
      err('BP_FIELD_MISSING', 'issue.BP_FIELD_MISSING.empty', { path }, path);
      return false;
    }
    return true;
  };

  /** Reports BP_DYNAMIC_COMMAND when text that ends up in a generated body contains a dynamic-context command. */
  const rejectDynamicCommand = (/** @type {unknown} */ value, /** @type {string} */ path) => {
    if (hasDynamicCommand(value)) issues.push(dynamicCommandIssue(path));
  };

  if (!isPlainObject(bp)) {
    err('BP_NOT_OBJECT', 'issue.BP_NOT_OBJECT');
    return issues;
  }

  if (bp.schemaVersion === 1) {
    // A blueprint from before 0.2.0 (an installed harness being edited): its flow has no stages, so it is reshaped, not
    // patched. The message says what the new shape needs (editing.md has the full steps); the field checks would only
    // repeat it one stage at a time, so they are left out.
    err('BP_SCHEMA_VERSION', 'issue.BP_SCHEMA_VERSION.old', { version: BLUEPRINT_SCHEMA_VERSION }, 'schemaVersion');
    return issues;
  }
  if (bp.schemaVersion !== BLUEPRINT_SCHEMA_VERSION) {
    err('BP_SCHEMA_VERSION', 'issue.BP_SCHEMA_VERSION.number', { version: BLUEPRINT_SCHEMA_VERSION, value: jsonOf(bp.schemaVersion) }, 'schemaVersion');
  }

  // --- Name ---
  const name = typeof bp.name === 'string' ? bp.name : '';
  if (!isValidName(name)) {
    err('BP_NAME_INVALID', 'issue.BP_NAME_INVALID.rule', { name: String(bp.name), min: NAME_MIN_LENGTH, max: NAME_MAX_LENGTH }, 'name');
  } else if (RESERVED_NAME_ENDING.test(name)) {
    // The entry skill is named after the harness, and skills ending in these suffixes are the hidden per-role,
    // conventions and method skills: such an entry would be mistaken for one of them (validate warns that it is not hidden).
    err('BP_NAME_INVALID', 'issue.BP_NAME_INVALID.reserved', { name }, 'name');
  } else if (bp.kind === 'execution' && methodSkillNameOf(name).length > NAME_MAX_LENGTH) {
    // An execution harness also installs its method skill `<name>-sdd`, whose name has the same length limit.
    const skill = methodSkillNameOf(name);
    err('BP_AGENT_NAME_TOO_LONG', 'issue.BP_AGENT_NAME_TOO_LONG', { name: skill, length: skill.length, max: NAME_MAX_LENGTH }, 'name');
  }

  // --- Kind, links and not-yet-supported fields ---
  // The kind decides which fields belong to the blueprint. With an invalid kind those checks are skipped (only the
  // fields that are present are checked for safety), so a typo in kind is reported once instead of as missing fields.
  /** @type {'execution' | 'planning' | null} */
  const kind = bp.kind === 'execution' || bp.kind === 'planning' ? bp.kind : null;
  if (kind === null) {
    err('BP_KIND_INVALID', 'issue.BP_KIND_INVALID', { value: jsonOf(bp.kind) }, 'kind');
  }
  // Only the shape of links is checked here; plan checks that a linked harness is the other blueprint of the same run.
  if (!isAbsent(bp.links)) issues.push(...checkLinks(bp.links, kind, name));
  // Only the shape of overrides is checked here; plan checks that they are allowed (edit plans) and still current.
  if (!isAbsent(bp.overrides)) issues.push(...checkOverrides(bp.overrides));
  // `conventions` is supported and checked below with the roles it links.
  const shared = bp.sharedSkills;
  const sharedEmpty = isAbsent(shared)
    || (Array.isArray(shared) && shared.length === 0)
    || (isPlainObject(shared) && Object.keys(shared).length === 0);
  if (!sharedEmpty) err('NOT_SUPPORTED_YET', 'issue.NOT_SUPPORTED_YET', undefined, 'sharedSkills');
  if (bp.language !== 'ko' && bp.language !== 'en') {
    err('BP_LANGUAGE_INVALID', 'issue.BP_LANGUAGE_INVALID', { value: jsonOf(bp.language) }, 'language');
  }

  // --- goal / entry ---
  if (isPlainObject(bp.goal)) {
    requireString(bp.goal.request, 'goal.request');
    requireString(bp.goal.summary, 'goal.summary');
  } else {
    err('BP_FIELD_MISSING', 'issue.BP_FIELD_MISSING.goal', undefined, 'goal');
  }
  if (isPlainObject(bp.entry)) {
    requireString(bp.entry.description, 'entry.description');
    if (requireString(bp.entry.body, 'entry.body')) rejectDynamicCommand(bp.entry.body, 'entry.body');
    // Optional, but when present it must be a non-empty string: any other value cannot be written into the frontmatter.
    if (bp.entry.argumentHint !== undefined && !isNonEmptyString(bp.entry.argumentHint)) {
      err('BP_FIELD_MISSING', 'issue.BP_FIELD_MISSING.argumentHint', { value: jsonOf(bp.entry.argumentHint) }, 'entry.argumentHint');
    }
  } else {
    err('BP_FIELD_MISSING', 'issue.BP_FIELD_MISSING.descriptionBody', { path: 'entry' }, 'entry');
  }

  // --- Output folder: workDir (execution) or outputsDir (planning) ---
  /**
   * Checks one output folder field. On the kind that owns it, it is required and must be a safe relative path; on the
   * other kind it must be absent. With an invalid kind, only a value that is present is checked.
   * @param {'workDir' | 'outputsDir'} field
   * @param {'execution' | 'planning'} owner the kind the field belongs to
   * @param {{ unsafeCode: string, unsafe: string, missing: string, otherKind: string }} keys the code of an unsafe
   *   value and the message keys of an unsafe, missing or other-kind value
   */
  const checkOutputDir = (field, owner, keys) => {
    const value = bp[field];
    if (kind !== null && kind !== owner) {
      if (!isAbsent(value)) err('BP_FIELD_NOT_FOR_KIND', keys.otherKind, undefined, field);
      return;
    }
    if (kind === null && isAbsent(value)) return;
    if (!isNonEmptyString(value)) {
      err('BP_FIELD_MISSING', keys.missing, undefined, field);
    } else if (!isSafeRelativePath(value)) {
      err(keys.unsafeCode, keys.unsafe, { value }, field);
    } else {
      // The folder is printed into the entry skill body by the generated sections.
      rejectDynamicCommand(value, field);
    }
  };
  checkOutputDir('workDir', 'execution', {
    unsafeCode: 'BP_WORKDIR_UNSAFE', unsafe: 'issue.BP_WORKDIR_UNSAFE',
    missing: 'issue.BP_FIELD_MISSING.workDir', otherKind: 'issue.BP_FIELD_NOT_FOR_KIND.workDir',
  });
  checkOutputDir('outputsDir', 'planning', {
    unsafeCode: 'BP_OUTPUTSDIR_UNSAFE', unsafe: 'issue.BP_OUTPUTSDIR_UNSAFE',
    missing: 'issue.BP_FIELD_MISSING.outputsDir', otherKind: 'issue.BP_FIELD_NOT_FOR_KIND.outputsDir',
  });

  // --- Result docs folder: docsDir (execution only, optional) ---
  // Result docs are committed documents about finished work, so they may never go where the process notes go (`.work/`,
  // the task folders) or where the harness files go (`.claude/`).
  if (!isAbsent(bp.docsDir)) {
    const value = bp.docsDir;
    if (kind === 'planning') {
      err('BP_FIELD_NOT_FOR_KIND', 'issue.BP_FIELD_NOT_FOR_KIND.docsDir', undefined, 'docsDir');
    } else if (!isNonEmptyString(value)) {
      err('BP_FIELD_MISSING', 'issue.BP_FIELD_MISSING.docsDir', { default: DEFAULT_DOCS_DIR }, 'docsDir');
    } else if (!isSafeRelativePath(value)) {
      err('BP_DOCSDIR_UNSAFE', 'issue.BP_DOCSDIR_UNSAFE', { value }, 'docsDir');
    } else if (foldersOverlap(value, WORK_ROOT) || foldersOverlap(value, CLAUDE_ROOT)) {
      err('BP_DOCSDIR_NOT_COMMITTED', 'issue.BP_DOCSDIR_NOT_COMMITTED', { value, default: DEFAULT_DOCS_DIR }, 'docsDir');
    } else if (isNonEmptyString(bp.workDir) && foldersOverlap(value, bp.workDir)) {
      err('BP_DOCSDIR_OVERLAP', 'issue.BP_DOCSDIR_OVERLAP', { value, workDir: bp.workDir, default: DEFAULT_DOCS_DIR }, 'docsDir');
    } else {
      // The folder is printed into the entry skill and the method skill.
      rejectDynamicCommand(value, 'docsDir');
    }
  }

  // --- Interview (planning only) ---
  // The agents cannot talk to the user, so a planning harness always asks these questions in the main conversation first.
  // No upper limit on the question count: how much to ask is a design decision.
  if (kind === 'execution') {
    if (!isAbsent(bp.interview)) {
      err('BP_FIELD_NOT_FOR_KIND', 'issue.BP_FIELD_NOT_FOR_KIND.interview', undefined, 'interview');
    }
  } else if (kind === 'planning' || !isAbsent(bp.interview)) {
    if (!Array.isArray(bp.interview) || bp.interview.length === 0) {
      err('BP_INTERVIEW_INVALID', 'issue.BP_INTERVIEW_INVALID.empty', { value: jsonOf(bp.interview) }, 'interview');
    } else {
      bp.interview.forEach((question, i) => {
        const p = `interview[${i}]`;
        // Each question becomes one numbered line of the entry skill, so a line break would split it.
        if (!isSingleLine(question)) {
          err('BP_INTERVIEW_INVALID', 'issue.BP_INTERVIEW_INVALID.question', { path: p, value: jsonOf(question) }, p);
        } else {
          rejectDynamicCommand(question, p);
        }
      });
    }
  }

  // --- Fix rounds (both kinds; optional, default DEFAULT_FIX_ROUNDS) ---
  // No upper bound: how many rounds a team gets before it stops and reports is the user's choice.
  if (!isAbsent(bp.fixRounds) && !(Number.isInteger(bp.fixRounds) && /** @type {number} */ (bp.fixRounds) >= 1)) {
    err('BP_FIX_ROUNDS_INVALID', 'issue.BP_FIX_ROUNDS_INVALID', { value: jsonOf(bp.fixRounds), default: DEFAULT_FIX_ROUNDS }, 'fixRounds');
  }

  // --- Test-first commands (execution only; optional, null counts as absent) ---
  const tdd = isAbsent(bp.tdd) ? null : bp.tdd;
  if (tdd !== null) {
    if (kind === 'planning') err('BP_FIELD_NOT_FOR_KIND', 'issue.BP_FIELD_NOT_FOR_KIND.tdd', undefined, 'tdd');
    else issues.push(...checkTdd(tdd));
  }

  // --- Roles ---
  /** @type {Set<string>} */
  const roleIds = new Set();
  // No upper limit on the role count: a large project may need a large team, so the count is a design decision.
  if (!Array.isArray(bp.roles) || bp.roles.length === 0) {
    err('BP_ROLES_EMPTY', 'issue.BP_ROLES_EMPTY', undefined, 'roles');
  } else {
    bp.roles.forEach((role, i) => {
      const base = `roles[${i}]`;
      if (!isPlainObject(role)) {
        err('BP_FIELD_MISSING', 'issue.BP_FIELD_MISSING.notObject', { path: base }, base);
        return;
      }
      const id = typeof role.id === 'string' ? role.id : '';
      if (!isValidName(id)) {
        err('BP_ROLE_ID_INVALID', 'issue.BP_ROLE_ID_INVALID', { id: String(role.id), min: NAME_MIN_LENGTH, max: NAME_MAX_LENGTH }, `${base}.id`);
      } else if (roleIds.has(id)) {
        err('BP_ROLE_ID_DUPLICATE', 'issue.BP_ROLE_ID_DUPLICATE', { id }, `${base}.id`);
      } else {
        roleIds.add(id);
        // The skill name, which is the agent name plus -playbook, must also stay within the 40-character limit
        if (isValidName(name)) {
          const playbook = playbookNameOf(agentNameOf(name, id));
          if (playbook.length > NAME_MAX_LENGTH) {
            err('BP_AGENT_NAME_TOO_LONG', 'issue.BP_AGENT_NAME_TOO_LONG', { name: playbook, length: playbook.length, max: NAME_MAX_LENGTH }, `${base}.id`);
          }
        }
      }
      for (const f of ['title', 'description', 'responsibility', 'body']) requireString(role[f], `${base}.${f}`);
      rejectDynamicCommand(role.body, `${base}.body`);
      if (isPlainObject(role.playbook)) {
        requireString(role.playbook.description, `${base}.playbook.description`);
        if (requireString(role.playbook.body, `${base}.playbook.body`)) rejectDynamicCommand(role.playbook.body, `${base}.playbook.body`);
      } else {
        err('BP_FIELD_MISSING', 'issue.BP_FIELD_MISSING.descriptionBody', { path: `${base}.playbook` }, `${base}.playbook`);
      }
      if (!Array.isArray(role.tools) || role.tools.length === 0 || !role.tools.every(isNonEmptyString)) {
        err('BP_TOOLS_INVALID', 'issue.BP_TOOLS_INVALID', { path: `${base}.tools` }, `${base}.tools`);
      } else {
        for (const tool of role.tools) {
          if (!KNOWN_TOOLS.includes(tool) && !tool.startsWith('mcp__')) {
            add('warning', 'BP_TOOL_UNKNOWN', 'issue.BP_TOOL_UNKNOWN', { tool }, `${base}.tools`);
          }
        }
      }
      // The model goes into the agent frontmatter as written, so only the documented values are allowed.
      if (!isAbsent(role.model)
        && !(typeof role.model === 'string' && (MODEL_ALIASES.includes(role.model) || MODEL_ID_PATTERN.test(role.model)))) {
        err('BP_MODEL_INVALID', 'issue.BP_MODEL_INVALID', { path: `${base}.model`, value: jsonOf(role.model), aliases: MODEL_ALIASES.join(', ') }, `${base}.model`);
      }
      if (!isAbsent(role.area)) {
        if (kind === 'planning') {
          err('BP_FIELD_NOT_FOR_KIND', 'issue.BP_FIELD_NOT_FOR_KIND.area', { path: `${base}.area` }, `${base}.area`);
        } else if (typeof role.area !== 'string' || !AREA_PATTERN.test(role.area) || role.area.length > NAME_MAX_LENGTH) {
          err('BP_AREA_INVALID', 'issue.BP_AREA_INVALID.shape', { path: `${base}.area`, value: jsonOf(role.area) }, `${base}.area`);
        }
      }
    });
  }

  // --- Flow ---
  /** @type {Set<string>} */
  const rolesInFlow = new Set();
  // First output file of each role in the flow (used for the Write-tool warning below).
  /** @type {Map<string, string>} */
  const firstOutputOf = new Map();
  /** @type {Array<{ stage: string, index: number, role: string }>} the steps with a valid stage, in flow order */
  const stageSteps = [];
  if (!Array.isArray(bp.flow) || bp.flow.length === 0) {
    err('BP_FIELD_MISSING', 'issue.BP_FIELD_MISSING.flow', undefined, 'flow');
  } else {
    const lastIndex = bp.flow.length - 1;
    bp.flow.forEach((step, i) => {
      const base = `flow[${i}]`;
      if (!isPlainObject(step)) {
        err('BP_FIELD_MISSING', 'issue.BP_FIELD_MISSING.notObject', { path: base }, base);
        return;
      }
      // The entry's step list follows array order while the preview sorts by step, so they must agree: 1, 2, 3, ...
      if (step.step !== i + 1) {
        err('BP_FLOW_STEP_INVALID', 'issue.BP_FLOW_STEP_INVALID', { path: `${base}.step`, step: i + 1, value: jsonOf(step.step) }, `${base}.step`);
      }
      if (typeof step.role === 'string' && roleIds.has(step.role)) rolesInFlow.add(step.role);
      else err('BP_FLOW_ROLE_UNKNOWN', 'issue.BP_FLOW_ROLE_UNKNOWN', { role: String(step.role), step: i + 1 }, `${base}.role`);
      // input and output are printed into the entry skill body by the generated workflow section.
      if (requireString(step.input, `${base}.input`)) rejectDynamicCommand(step.input, `${base}.input`);
      // The stage places the step in the generated procedure; which stages a kind has is checked here, their order below.
      const stages = kind === 'planning' ? PLANNING_STAGES : EXECUTION_STAGES;
      if (kind !== null && (typeof step.stage !== 'string' || !stages.includes(step.stage))) {
        err('BP_STAGE_INVALID', 'issue.BP_STAGE_INVALID.value', { path: `${base}.stage`, value: jsonOf(step.stage), kind, stages: stages.join(', ') }, `${base}.stage`);
      } else if (typeof step.stage === 'string') {
        stageSteps.push({ stage: step.stage, index: i, role: typeof step.role === 'string' ? step.role : '' });
      }
      if (!isNonEmptyString(step.output)) {
        err('BP_FIELD_MISSING', 'issue.BP_FIELD_MISSING.output', { path: `${base}.output` }, `${base}.output`);
      } else if (!isSafeRelativePath(step.output)) {
        err('BP_FLOW_OUTPUT_UNSAFE', 'issue.BP_FLOW_OUTPUT_UNSAFE', { output: step.output, step: i + 1 }, `${base}.output`);
      } else if (!FLOW_OUTPUT_PATTERN.test(step.output)) {
        // The task-folder file is derived from this name (`NN_<role>_<output>`), so it must be a plain markdown file name.
        err('BP_FLOW_OUTPUT_INVALID', 'issue.BP_FLOW_OUTPUT_INVALID', { output: step.output, step: i + 1 }, `${base}.output`);
      } else {
        if (typeof step.role === 'string' && !firstOutputOf.has(step.role)) firstOutputOf.set(step.role, step.output);
        // A planning flow ends with the handoff the execution team reads. Why exact for the last step: the execution side
        // looks for `<outputsDir>/<topic>/handoff.md` by that name.
        if (kind === 'planning') {
          if (i === lastIndex) {
            if (step.output !== HANDOFF_FILE) {
              err('BP_HANDOFF_MISSING', 'issue.BP_HANDOFF_MISSING', { path: `${base}.output`, handoff: HANDOFF_FILE, value: jsonOf(step.output) }, `${base}.output`);
            }
          } else if (step.output === HANDOFF_FILE) {
            err('BP_FLOW_OUTPUT_RESERVED', 'issue.BP_FLOW_OUTPUT_RESERVED.handoff', { step: i + 1, output: step.output, handoff: HANDOFF_FILE }, `${base}.output`);
          }
        }
      }
    });
    // Only a flow whose every step has a valid stage is checked as a whole, so one wrong stage is reported once.
    if (kind !== null && stageSteps.length === bp.flow.length) {
      issues.push(...checkStageShape(kind, stageSteps, tdd !== null));
      issues.push(...checkStageRoles(bp, kind, stageSteps, tdd !== null, ctx.tooling));
    }
    // A role that writes a step's output file needs the Write tool: Edit only changes files that already exist.
    if (Array.isArray(bp.roles)) {
      bp.roles.forEach((role, i) => {
        if (!isPlainObject(role) || typeof role.id !== 'string' || !Array.isArray(role.tools)) return;
        const output = firstOutputOf.get(role.id);
        if (output === undefined) return;
        if (!role.tools.some((t) => typeof t === 'string' && toolBase(t) === 'Write')) {
          add('warning', 'BP_ROLE_CANNOT_WRITE', 'issue.BP_ROLE_CANNOT_WRITE', { role: role.id, output }, `roles[${i}].tools`);
        }
      });
    }
    // A role that is not used in the flow would never be called, so warn about it
    for (const id of roleIds) {
      if (!rolesInFlow.has(id)) add('warning', 'BP_ROLE_NOT_IN_FLOW', 'issue.BP_ROLE_NOT_IN_FLOW', { role: id }, 'flow');
    }
  }

  // --- hooks ---
  if (!Array.isArray(bp.hooks)) {
    err('BP_FIELD_MISSING', 'issue.BP_FIELD_MISSING.hooks', undefined, 'hooks');
  } else {
    // No upper limit on the hook count: each hook is chosen by need, and only its own shape is checked below.
    bp.hooks.forEach((hook, i) => {
      const base = `hooks[${i}]`;
      if (!isPlainObject(hook)) {
        err('BP_FIELD_MISSING', 'issue.BP_FIELD_MISSING.notObject', { path: base }, base);
        return;
      }
      const recipe = typeof hook.recipe === 'string' ? ctx.recipes.get(hook.recipe) : undefined;
      if (recipe === undefined) {
        err('BP_HOOK_RECIPE_UNKNOWN', 'issue.BP_HOOK_RECIPE_UNKNOWN', { recipe: String(hook.recipe), available: [...ctx.recipes.keys()].join(', ') }, `${base}.recipe`);
      } else {
        // If the recipe's parameter rules (required, count, item format) are violated, no command can be built at install time, so report it here up front.
        const params = isPlainObject(hook.params) ? hook.params : {};
        const paramIssues = validateHookParams(recipe, params);
        for (const paramIssue of paramIssues) {
          issues.push(copyIssue(paramIssue, { path: `${base}.${paramIssue.path ?? 'params'}` }));
        }
        if (ctx.tooling !== undefined) issues.push(...checkDetectedParams(recipe, params, paramIssues, ctx.tooling, base));
      }
      const scope = hook.scope;
      const roleScoped = typeof scope === 'string' && scope.startsWith('role:');
      if (!(scope === 'entry' || (roleScoped && roleIds.has(scope.slice(5))))) {
        err('BP_HOOK_SCOPE_INVALID', 'issue.BP_HOOK_SCOPE_INVALID.invalid', { scope: jsonOf(scope) }, `${base}.scope`);
      } else if (recipe !== undefined) {
        // The blueprint's hooks[] only holds harness-scoped (entry/role) hooks. Project-wide hooks (e.g. env-guard) are installed only through projectBaseline,
        // so reject the hook if its scope kind is not among the scope kinds the recipe allows.
        const kind = scope === 'entry' ? 'entry' : 'role';
        if (!recipe.scopes.includes(kind)) {
          const scopeParams = { recipe: recipe.id, allowed: recipe.scopes.join(', '), scope: String(scope) };
          err('BP_HOOK_SCOPE_INVALID', recipe.scopes.includes('project')
            ? 'issue.BP_HOOK_SCOPE_INVALID.notAllowedProject' : 'issue.BP_HOOK_SCOPE_INVALID.notAllowed', scopeParams, `${base}.scope`);
        }
      }
    });
  }

  // --- Planning: the handoff should be checked before the execution team builds from it ---
  if (kind === 'planning' && Array.isArray(bp.flow) && bp.flow.length > 0 && Array.isArray(bp.hooks)) {
    const last = bp.flow[bp.flow.length - 1];
    const lastRole = isPlainObject(last) && typeof last.role === 'string' && roleIds.has(last.role) ? last.role : null;
    const checked = lastRole !== null
      && bp.hooks.some((h) => isPlainObject(h) && h.recipe === 'output-check' && h.scope === `role:${lastRole}`);
    if (lastRole !== null && !checked) {
      add('warning', 'BP_HANDOFF_UNCHECKED', 'issue.BP_HANDOFF_UNCHECKED', { role: lastRole, handoff: HANDOFF_FILE }, 'hooks');
    }
  }

  // --- Execution: the spec role also does the docs step, so its output-check needs items for it ---
  // Why: an item without a step label applies to every reply, so a checklist written for the spec alone would send the
  // agent back after the docs step for spec items it had no reason to report.
  if (kind === 'execution' && Array.isArray(bp.flow) && Array.isArray(bp.hooks)) {
    const spec = bp.flow.find((f) => isPlainObject(f) && f.stage === 'spec');
    const specRole = isPlainObject(spec) && typeof spec.role === 'string' && roleIds.has(spec.role) ? spec.role : null;
    const hook = specRole === null ? undefined
      : bp.hooks.find((h) => isPlainObject(h) && h.recipe === 'output-check' && h.scope === `role:${specRole}`);
    const checklist = isPlainObject(hook) && isPlainObject(hook.params) && Array.isArray(hook.params.checklist) ? hook.params.checklist : null;
    if (checklist !== null && !checklist.some((item) => typeof item === 'string' && item.startsWith('Docs:'))) {
      add('warning', 'BP_DOCS_UNCHECKED', 'issue.BP_DOCS_UNCHECKED', { role: specRole ?? '' }, 'hooks');
    }
  }

  // --- Code conventions (optional; null counts as absent) ---
  if (bp.conventions !== undefined && bp.conventions !== null) {
    issues.push(...checkConventions(bp.conventions, roleIds, isValidName(name) ? name : ''));
  }

  // --- The files a new worktree gets a copy of (execution only, optional) ---
  if (!isAbsent(bp.worktreeInclude)) {
    if (kind === 'planning') err('BP_FIELD_NOT_FOR_KIND', 'issue.BP_FIELD_NOT_FOR_KIND.worktreeInclude', undefined, 'worktreeInclude');
    else issues.push(...checkWorktreeInclude(bp.worktreeInclude));
  }

  // --- The project's CLAUDE.md (optional; null counts as absent) ---
  if (!isAbsent(bp.claudeMd)) issues.push(...checkClaudeMd(bp.claudeMd));

  // --- Project baseline protection ---
  if (!isPlainObject(bp.projectBaseline)) {
    err('BP_FIELD_MISSING', 'issue.BP_FIELD_MISSING.projectBaseline', undefined, 'projectBaseline');
  } else {
    if (typeof bp.projectBaseline.envProtection !== 'boolean') {
      err('BP_FIELD_MISSING', 'issue.BP_FIELD_MISSING.envProtection', undefined, 'projectBaseline.envProtection');
    }
    const ex = bp.projectBaseline.envExceptions;
    if (!Array.isArray(ex)) {
      err('BP_FIELD_MISSING', 'issue.BP_FIELD_MISSING.envExceptions', undefined, 'projectBaseline.envExceptions');
    } else {
      issues.push(...checkEnvExceptions(ex, ctx.recipes, {
        listPath: 'projectBaseline.envExceptions',
        itemPath: (i) => `projectBaseline.envExceptions[${i}]`,
        withBashCheck: bp.projectBaseline.envProtection === true,
      }));
    }
  }

  return issues;
}

/**
 * Checks a list of .env exception names: at most ENV_EXCEPTIONS_MAX (BP_ENV_EXCEPTIONS_TOO_MANY), each a template file
 * name (BP_ENV_EXCEPTION_INVALID), and, when the Bash check (env-guard) is installed with them, the parameter rules of
 * the env-guard recipe too. Shared by the blueprint's `projectBaseline.envExceptions` and the `--env-exception` names
 * of a protection plan, so both follow one rule.
 * @param {unknown[]} ex
 * @param {Map<string, Recipe>} recipes
 * @param {{ listPath: string, itemPath: (i: number) => string, withBashCheck: boolean }} where the issue path of the
 *   list and of one item, and whether the env-guard hook is built from these names
 * @returns {Issue[]}
 */
export function checkEnvExceptions(ex, recipes, { listPath, itemPath, withBashCheck }) {
  /** @type {Issue[]} */
  const issues = [];
  if (ex.length > ENV_EXCEPTIONS_MAX) {
    issues.push(issue('error', 'BP_ENV_EXCEPTIONS_TOO_MANY', 'issue.BP_ENV_EXCEPTIONS_TOO_MANY', { count: ex.length, max: ENV_EXCEPTIONS_MAX }, listPath));
  }
  const suffixes = ENV_EXCEPTION_SUFFIXES.map((s) => `.${s}`).join(', ');
  ex.forEach((item, i) => {
    if (typeof item !== 'string' || !ENV_EXCEPTION_PATTERN.test(item)) {
      issues.push(issue('error', 'BP_ENV_EXCEPTION_INVALID', 'issue.BP_ENV_EXCEPTION_INVALID', { value: jsonOf(item), suffixes }, itemPath(i)));
    }
  });
  // Defense in depth: the env-guard recipe builds its command from these names, so its own parameter rules must pass
  // here too. Otherwise a rule mismatch would surface as a crash at render time instead of a blueprint error.
  const envGuard = recipes.get('env-guard');
  if (issues.length === 0 && withBashCheck && envGuard !== undefined) {
    for (const paramIssue of validateHookParams(envGuard, { allow: ex })) {
      issues.push(copyIssue(paramIssue, { path: listPath }));
    }
  }
  return issues;
}
