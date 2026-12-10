// @ts-check
// Blueprint validator. It does not stop at the first error; it collects every problem and returns them all at once.
// Why: so everything can be fixed in one pass, which cuts down on round trips.
import {
  SCHEMA_VERSION, NAME_PATTERN, NAME_MIN_LENGTH, NAME_MAX_LENGTH,
  KNOWN_TOOLS, ENV_EXCEPTION_PATTERN, ENV_EXCEPTIONS_MAX, ENV_EXCEPTION_SUFFIXES, CONVENTIONS_CONFIDENCES,
  HANDOFF_FILE, INTERVIEW_FILE,
} from './constants.mjs';

import { validateHookParams } from './recipes.mjs';
import { isSecretPath } from './secrets.mjs';

/** @typedef {import('./types.mjs').Issue} Issue */
/** @typedef {import('./types.mjs').Recipe} Recipe */
/** @typedef {import('./types.mjs').Tooling} Tooling */
/** @typedef {import('./types.mjs').Blueprint} Blueprint */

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
  return {
    level: 'error', code: 'BP_DYNAMIC_COMMAND', path,
    message: `'${path}' contains a Claude Code dynamic-context command (!\`...\` or a code block opened with \`\`\`!). Claude Code would run it as a shell command when the file loads, outside the preview and outside the env-guard check. Remove it and describe the step in words instead.`,
  };
}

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

// Harness names may not end like the skills harness-kit generates (hidden playbooks and conventions skills).
const RESERVED_NAME_ENDING = /-(?:playbook|conventions)$/;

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
      const found = list.length > 0
        ? `Detected ${def.detected}: ${list.join(', ')}. Use one of them.`
        : `No ${def.detected} were detected in this project, so remove this hook.`;
      issues.push({
        level: 'error', code: 'HOOK_PARAM_NOT_DETECTED', path: `${base}.${own}`,
        message: `The value ${JSON.stringify(item)} in '${name}' of the recipe '${recipe.id}' was not found in this project. ${found}`,
      });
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
  /** @type {(code: string, message: string, path: string) => void} */
  const err = (code, message, path) => { issues.push({ level: 'error', code, message, path }); };
  /** @type {(path: string, message: string) => void} */
  const invalid = (path, message) => err('BP_CONVENTIONS_INVALID', message, path);

  if (!isPlainObject(conv)) {
    invalid('conventions', "'conventions' must be an object with analyzedAt, commit, roles and sections. Remove the field if the code was not analyzed.");
    return issues;
  }
  if (name !== '') {
    const skill = conventionsNameOf(name);
    if (skill.length > NAME_MAX_LENGTH) {
      err('BP_CONVENTIONS_NAME_TOO_LONG', `The conventions skill name '${skill}' (${skill.length} characters) exceeds ${NAME_MAX_LENGTH} characters. Shorten the harness name.`, 'name');
    }
  }
  if (!isIsoDate(conv.analyzedAt)) {
    invalid('conventions.analyzedAt', `'conventions.analyzedAt' must be the analysis date as YYYY-MM-DD (current value: ${JSON.stringify(conv.analyzedAt)}).`);
  }
  if (!(conv.commit === null || (typeof conv.commit === 'string' && COMMIT_PATTERN.test(conv.commit)))) {
    invalid('conventions.commit', `'conventions.commit' must be the analyzed commit as 7-40 hex characters, or null when the project is not a git repository (current value: ${JSON.stringify(conv.commit)}).`);
  }

  if (!Array.isArray(conv.roles) || conv.roles.length === 0) {
    invalid('conventions.roles', "'conventions.roles' must list at least one role id: the roles whose agents follow the conventions.");
  } else {
    /** @type {Set<unknown>} */
    const seen = new Set();
    conv.roles.forEach((id, i) => {
      const p = `conventions.roles[${i}]`;
      if (typeof id !== 'string' || !roleIds.has(id)) {
        err('BP_CONVENTIONS_ROLE_UNKNOWN', `The role ${JSON.stringify(id)} in conventions.roles is not in roles. Use an id defined in roles.`, p);
      } else if (seen.has(id)) {
        invalid(p, `The role '${id}' is listed more than once in conventions.roles. List each role once.`);
      }
      seen.add(id);
    });
  }

  if (!Array.isArray(conv.sections) || conv.sections.length === 0) {
    invalid('conventions.sections', "'conventions.sections' must be a non-empty array of sections ({ title, rules }).");
    return issues;
  }
  conv.sections.forEach((section, i) => {
    const sp = `conventions.sections[${i}]`;
    if (!isPlainObject(section)) { invalid(sp, `'${sp}' must be an object with title and rules.`); return; }
    if (!isSingleLine(section.title)) invalid(`${sp}.title`, `'${sp}.title' must be a non-empty title on a single line.`);
    else if (hasDynamicCommand(section.title)) issues.push(dynamicCommandIssue(`${sp}.title`));
    if (!Array.isArray(section.rules) || section.rules.length === 0) {
      invalid(`${sp}.rules`, `'${sp}.rules' must be a non-empty array of rules ({ text, evidence, confidence }). Remove a section without rules.`);
      return;
    }
    section.rules.forEach((rule, j) => {
      const rp = `${sp}.rules[${j}]`;
      if (!isPlainObject(rule)) { invalid(rp, `'${rp}' must be an object with text, evidence and confidence.`); return; }
      if (!isSingleLine(rule.text)) invalid(`${rp}.text`, `'${rp}.text' must be a non-empty rule on a single line.`);
      else if (hasDynamicCommand(rule.text)) issues.push(dynamicCommandIssue(`${rp}.text`));

      const ep = `${rp}.evidence`;
      if (rule.evidence === undefined || rule.evidence === null || (Array.isArray(rule.evidence) && rule.evidence.length === 0)) {
        err('BP_CONVENTIONS_NO_EVIDENCE', `The rule at '${rp}' has no evidence. Every rule must name the project files it is based on; remove a rule that the code does not show.`, ep);
      } else if (!Array.isArray(rule.evidence)) {
        invalid(ep, `'${ep}' must be an array of project file paths (e.g. ["src/server.js", "src/users.js:12-30"]).`);
      } else {
        rule.evidence.forEach((item, k) => {
          const ip = `${ep}[${k}]`;
          if (!isSafeEvidence(item)) {
            err('BP_CONVENTIONS_EVIDENCE_UNSAFE', `The evidence ${JSON.stringify(item)} is not a safe project file path. Use a relative path inside the project (no absolute paths, '..' or backslashes), optionally followed by :N or :N-M for the lines.`, ip);
          } else if (isSecretPath(evidenceFileOf(item))) {
            // The same patterns keep these files out of the scan, so a secret file can never ground a rule.
            err('BP_CONVENTIONS_EVIDENCE_SECRET', `The evidence '${item}' is a secret file (such as .env or a private key). Secret files are never read, so they cannot ground a rule. Remove it.`, ip);
          } else if (hasDynamicCommand(item)) {
            issues.push(dynamicCommandIssue(ip));
          }
        });
      }

      if (typeof rule.confidence !== 'string' || !CONVENTIONS_CONFIDENCES.includes(rule.confidence)) {
        invalid(`${rp}.confidence`, `'${rp}.confidence' must be ${CONVENTIONS_CONFIDENCES.map((c) => `'${c}'`).join(' or ')} (current value: ${JSON.stringify(rule.confidence)}). Leave out a rule the code does not clearly show.`);
      }
    });
  });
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
  /** @type {(path: string, message: string) => void} */
  const invalid = (path, message) => { issues.push({ level: 'error', code: 'BP_LINKS_INVALID', message, path }); };
  /** @type {(path: string, message: string) => void} */
  const notForKind = (path, message) => { issues.push({ level: 'error', code: 'BP_FIELD_NOT_FOR_KIND', message, path }); };

  if (!isPlainObject(links)) {
    invalid('links', `'links' must be an object: { "planFrom": "<planning harness>" } on an execution blueprint, or { "feeds": ["<execution harness>"] } on a planning blueprint (current value: ${JSON.stringify(links)}). Remove the field if the harness is not linked.`);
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
      invalid(path, `The linked harness name ${JSON.stringify(target)} at '${path}' is not a valid harness name. Use the other harness's name: lowercase letters, digits and hyphens, ${NAME_MIN_LENGTH}-${NAME_MAX_LENGTH} characters, not ending in -playbook or -conventions.`);
      return false;
    }
    if (target === name) {
      invalid(path, `'${path}' links the harness '${name}' to itself. Name the other harness of the pair instead.`);
      return false;
    }
    return true;
  };

  for (const [key, value] of Object.entries(links)) {
    const path = `links.${key}`;
    if (key === 'planFrom') {
      if (kind === 'planning') {
        notForKind(path, "'links.planFrom' is only for execution blueprints. On a planning blueprint, name the execution harnesses that build from its handoff with links.feeds instead.");
      } else {
        checkTarget(value, path);
      }
    } else if (key === 'feeds') {
      if (kind === 'execution') {
        notForKind(path, "'links.feeds' is only for planning blueprints. On an execution blueprint, name the planning harness it builds from with links.planFrom instead.");
      } else if (!Array.isArray(value) || value.length === 0) {
        invalid(path, `'links.feeds' must be a non-empty array of execution harness names, such as ["blog"] (current value: ${JSON.stringify(value)}). Remove it if no execution harness builds from this plan.`);
      } else {
        /** @type {Set<string>} */
        const seen = new Set();
        value.forEach((target, i) => {
          const p = `${path}[${i}]`;
          if (!checkTarget(target, p)) return;
          if (seen.has(target)) invalid(p, `The harness '${target}' is listed more than once in links.feeds. List each harness once.`);
          seen.add(target);
        });
      }
    } else {
      invalid(path, `'links' has an unknown key '${key}'. Use only 'planFrom' (on an execution blueprint) or 'feeds' (on a planning blueprint).`);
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
  /** @type {(path: string, message: string) => void} */
  const invalid = (path, message) => { issues.push({ level: 'error', code: 'OVERRIDE_INVALID', message, path }); };
  if (!Array.isArray(overrides)) {
    invalid('overrides', `'overrides' must be an array of { "path", "baseHash", "content" } objects, one per file you changed by hand (current value: ${JSON.stringify(overrides)}). Remove the field if there are none.`);
    return issues;
  }
  /** @type {Set<string>} */
  const seen = new Set();
  overrides.forEach((item, i) => {
    const base = `overrides[${i}]`;
    if (!isPlainObject(item)) {
      invalid(base, `'${base}' must be an object { "path", "baseHash", "content" }.`);
      return;
    }
    for (const key of Object.keys(item)) {
      if (!OVERRIDE_KEYS.includes(key)) invalid(`${base}.${key}`, `'${base}' has an unknown key '${key}'. Use only path, baseHash and content.`);
    }
    if (!isNonEmptyString(item.path)) {
      invalid(`${base}.path`, `'${base}.path' must be the project-relative path of the harness file, as show lists it (current value: ${JSON.stringify(item.path)}).`);
    } else if (seen.has(item.path)) {
      invalid(`${base}.path`, `The file '${item.path}' has more than one override. Give each file one override with its full new content.`);
    } else {
      seen.add(item.path);
    }
    if (typeof item.baseHash !== 'string' || !SHA256_HEX.test(item.baseHash)) {
      invalid(`${base}.baseHash`, `'${base}.baseHash' must be the 64-character lowercase hex hash of the file as you read it: its currentSha256 in show (current value: ${JSON.stringify(item.baseHash)}).`);
    }
    if (!isNonEmptyString(item.content)) {
      invalid(`${base}.content`, `'${base}.content' must be the full new content of the file, not empty.`);
    } else if (hasDynamicCommand(item.content)) {
      issues.push(dynamicCommandIssue(`${base}.content`));
    }
  });
  return issues;
}

/**
 * How a flow output is compared with the reserved file names of a planning topic folder: `.` and empty segments are
 * dropped and case is ignored. Why: `./interview.md`, or `Interview.md` on a case-insensitive file system, is the same file.
 * @param {string} output
 * @returns {string}
 */
const topicFileKey = (output) => output.split('/').filter((s) => s !== '' && s !== '.').join('/').toLowerCase();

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
  /** @type {(level: 'error'|'warning', code: string, message: string, path?: string) => void} */
  const add = (level, code, message, path) => {
    issues.push(path === undefined ? { level, code, message } : { level, code, message, path });
  };
  /** @type {(code: string, message: string, path?: string) => void} */
  const err = (code, message, path) => add('error', code, message, path);

  /** Reports BP_FIELD_MISSING if a string field is empty. */
  const requireString = (/** @type {unknown} */ value, /** @type {string} */ path) => {
    if (!isNonEmptyString(value)) {
      err('BP_FIELD_MISSING', `'${path}' is empty. Fill in a value.`, path);
      return false;
    }
    return true;
  };

  /** Reports BP_DYNAMIC_COMMAND when text that ends up in a generated body contains a dynamic-context command. */
  const rejectDynamicCommand = (/** @type {unknown} */ value, /** @type {string} */ path) => {
    if (hasDynamicCommand(value)) issues.push(dynamicCommandIssue(path));
  };

  if (!isPlainObject(bp)) {
    err('BP_NOT_OBJECT', 'The blueprint must be a JSON object. Check that the file content has the form { ... }.');
    return issues;
  }

  if (bp.schemaVersion !== SCHEMA_VERSION) {
    err('BP_SCHEMA_VERSION', `schemaVersion must be ${SCHEMA_VERSION} (current value: ${JSON.stringify(bp.schemaVersion)}).`, 'schemaVersion');
  }

  // --- Name ---
  const name = typeof bp.name === 'string' ? bp.name : '';
  if (!isValidName(name)) {
    err('BP_NAME_INVALID', `The harness name '${String(bp.name)}' cannot be used. Use only lowercase letters, digits, and hyphens, ${NAME_MIN_LENGTH}-${NAME_MAX_LENGTH} characters long (e.g. feature-team).`, 'name');
  } else if (RESERVED_NAME_ENDING.test(name)) {
    // The entry skill is named after the harness, and skills ending in these suffixes are the hidden per-role and
    // conventions skills: such an entry would be mistaken for one of them (validate warns that it is not hidden).
    err('BP_NAME_INVALID', `The harness name '${name}' cannot end with -playbook or -conventions: those endings are reserved for the skills harness-kit generates. Choose another name.`, 'name');
  }

  // --- Kind, links and not-yet-supported fields ---
  // The kind decides which fields belong to the blueprint. With an invalid kind those checks are skipped (only the
  // fields that are present are checked for safety), so a typo in kind is reported once instead of as missing fields.
  /** @type {'execution' | 'planning' | null} */
  const kind = bp.kind === 'execution' || bp.kind === 'planning' ? bp.kind : null;
  if (kind === null) {
    err('BP_KIND_INVALID', `kind must be 'execution' or 'planning' (current value: ${JSON.stringify(bp.kind)}).`, 'kind');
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
  if (!sharedEmpty) err('NOT_SUPPORTED_YET', "'sharedSkills' is not supported yet. Leave it empty or remove it.", 'sharedSkills');
  if (bp.language !== 'ko' && bp.language !== 'en') {
    err('BP_LANGUAGE_INVALID', `language must be 'ko' or 'en' (current value: ${JSON.stringify(bp.language)}).`, 'language');
  }

  // --- goal / entry ---
  if (isPlainObject(bp.goal)) {
    requireString(bp.goal.request, 'goal.request');
    requireString(bp.goal.summary, 'goal.summary');
  } else {
    err('BP_FIELD_MISSING', "'goal' is missing. Fill in request and summary.", 'goal');
  }
  if (isPlainObject(bp.entry)) {
    requireString(bp.entry.description, 'entry.description');
    if (requireString(bp.entry.body, 'entry.body')) rejectDynamicCommand(bp.entry.body, 'entry.body');
    // Optional, but when present it must be a non-empty string: any other value cannot be written into the frontmatter.
    if (bp.entry.argumentHint !== undefined && !isNonEmptyString(bp.entry.argumentHint)) {
      err('BP_FIELD_MISSING', `'entry.argumentHint' must be a non-empty string such as "[topic]" (current value: ${JSON.stringify(bp.entry.argumentHint)}). Remove the field if no hint is needed.`, 'entry.argumentHint');
    }
  } else {
    err('BP_FIELD_MISSING', "'entry' is missing. Fill in description and body.", 'entry');
  }

  // --- Output folder: workDir (execution) or outputsDir (planning) ---
  /**
   * Checks one output folder field. On the kind that owns it, it is required and must be a safe relative path; on the
   * other kind it must be absent. With an invalid kind, only a value that is present is checked.
   * @param {'workDir' | 'outputsDir'} field
   * @param {'execution' | 'planning'} owner the kind the field belongs to
   * @param {string} unsafeCode
   * @param {string} missingMessage
   * @param {string} otherKindMessage
   */
  const checkOutputDir = (field, owner, unsafeCode, missingMessage, otherKindMessage) => {
    const value = bp[field];
    if (kind !== null && kind !== owner) {
      if (!isAbsent(value)) err('BP_FIELD_NOT_FOR_KIND', otherKindMessage, field);
      return;
    }
    if (kind === null && isAbsent(value)) return;
    if (!isNonEmptyString(value)) {
      err('BP_FIELD_MISSING', missingMessage, field);
    } else if (!isSafeRelativePath(value)) {
      err(unsafeCode, `${field} '${value}' is not safe. Only relative paths inside the project are allowed (no absolute paths, '..', or backslashes).`, field);
    } else {
      // The folder is printed into the entry skill body by the generated sections.
      rejectDynamicCommand(value, field);
    }
  };
  checkOutputDir('workDir', 'execution', 'BP_WORKDIR_UNSAFE',
    "'workDir' is empty. Give the relative path where outputs go (e.g. work/feature).",
    "'workDir' is only for execution blueprints. A planning harness writes its documents under outputsDir: put the folder there (e.g. docs/<name>) and remove workDir.");
  checkOutputDir('outputsDir', 'planning', 'BP_OUTPUTSDIR_UNSAFE',
    "'outputsDir' is empty. Give the relative path where the planning documents go (e.g. docs/blog-plan).",
    "'outputsDir' is only for planning blueprints. An execution harness writes its outputs under workDir, so remove outputsDir.");

  // --- Interview (planning only) ---
  // The agents cannot talk to the user, so a planning harness always asks these questions in the main conversation first.
  // No upper limit on the question count: how much to ask is a design decision.
  if (kind === 'execution') {
    if (!isAbsent(bp.interview)) {
      err('BP_FIELD_NOT_FOR_KIND', "'interview' is only for planning blueprints. Remove it from this execution blueprint.", 'interview');
    }
  } else if (kind === 'planning' || !isAbsent(bp.interview)) {
    if (!Array.isArray(bp.interview) || bp.interview.length === 0) {
      err('BP_INTERVIEW_INVALID', `'interview' must list at least one question: the key questions the entry skill asks the user before step 1, one string per question (current value: ${JSON.stringify(bp.interview)}).`, 'interview');
    } else {
      bp.interview.forEach((question, i) => {
        const p = `interview[${i}]`;
        // Each question becomes one numbered line of the entry skill, so a line break would split it.
        if (!isSingleLine(question)) {
          err('BP_INTERVIEW_INVALID', `'${p}' must be a non-empty question on a single line (current value: ${JSON.stringify(question)}). Split a question that needs several lines into separate items.`, p);
        } else {
          rejectDynamicCommand(question, p);
        }
      });
    }
  }

  // --- Roles ---
  /** @type {Set<string>} */
  const roleIds = new Set();
  // No upper limit on the role count: a large project may need a large team, so the count is a design decision.
  if (!Array.isArray(bp.roles) || bp.roles.length === 0) {
    err('BP_ROLES_EMPTY', 'There are no roles. Add at least one role to roles.', 'roles');
  } else {
    bp.roles.forEach((role, i) => {
      const base = `roles[${i}]`;
      if (!isPlainObject(role)) {
        err('BP_FIELD_MISSING', `'${base}' is not an object.`, base);
        return;
      }
      const id = typeof role.id === 'string' ? role.id : '';
      if (!isValidName(id)) {
        err('BP_ROLE_ID_INVALID', `The role id '${String(role.id)}' may only use lowercase letters, digits, and hyphens (${NAME_MIN_LENGTH}-${NAME_MAX_LENGTH} characters).`, `${base}.id`);
      } else if (roleIds.has(id)) {
        err('BP_ROLE_ID_DUPLICATE', `The role id '${id}' is duplicated. Give each role a different id.`, `${base}.id`);
      } else {
        roleIds.add(id);
        // The skill name, which is the agent name plus -playbook, must also stay within the 40-character limit
        if (isValidName(name)) {
          const playbook = playbookNameOf(agentNameOf(name, id));
          if (playbook.length > NAME_MAX_LENGTH) {
            err('BP_AGENT_NAME_TOO_LONG', `'${playbook}' (${playbook.length} characters) exceeds ${NAME_MAX_LENGTH} characters. Shorten the harness name or the role id.`, `${base}.id`);
          }
        }
      }
      for (const f of ['title', 'description', 'responsibility', 'body']) requireString(role[f], `${base}.${f}`);
      rejectDynamicCommand(role.body, `${base}.body`);
      if (isPlainObject(role.playbook)) {
        requireString(role.playbook.description, `${base}.playbook.description`);
        if (requireString(role.playbook.body, `${base}.playbook.body`)) rejectDynamicCommand(role.playbook.body, `${base}.playbook.body`);
      } else {
        err('BP_FIELD_MISSING', `'${base}.playbook' is missing. Fill in description and body.`, `${base}.playbook`);
      }
      if (!Array.isArray(role.tools) || role.tools.length === 0 || !role.tools.every(isNonEmptyString)) {
        err('BP_TOOLS_INVALID', `'${base}.tools' must be a non-empty array of tool-name strings (e.g. ["Read","Write"]).`, `${base}.tools`);
      } else {
        for (const tool of role.tools) {
          if (!KNOWN_TOOLS.includes(tool) && !tool.startsWith('mcp__')) {
            add('warning', 'BP_TOOL_UNKNOWN', `The tool '${tool}' is not in the list of known tools. Check that the name is correct.`, `${base}.tools`);
          }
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
  if (!Array.isArray(bp.flow) || bp.flow.length === 0) {
    err('BP_FIELD_MISSING', "'flow' is empty. Add at least one workflow step.", 'flow');
  } else {
    const lastIndex = bp.flow.length - 1;
    bp.flow.forEach((step, i) => {
      const base = `flow[${i}]`;
      if (!isPlainObject(step)) {
        err('BP_FIELD_MISSING', `'${base}' is not an object.`, base);
        return;
      }
      // The entry's step list follows array order while the preview sorts by step, so they must agree: 1, 2, 3, ...
      if (step.step !== i + 1) {
        err('BP_FLOW_STEP_INVALID', `'${base}.step' must be ${i + 1} (steps are numbered 1, 2, 3, ... in array order; current value: ${JSON.stringify(step.step)}).`, `${base}.step`);
      }
      if (typeof step.role === 'string' && roleIds.has(step.role)) rolesInFlow.add(step.role);
      else err('BP_FLOW_ROLE_UNKNOWN', `The role '${String(step.role)}' in step ${i + 1} is not in roles. Use an id defined in roles.`, `${base}.role`);
      // input and output are printed into the entry skill body by the generated workflow section.
      if (requireString(step.input, `${base}.input`)) rejectDynamicCommand(step.input, `${base}.input`);
      if (!isNonEmptyString(step.output)) {
        err('BP_FIELD_MISSING', `'${base}.output' is empty. Give the output file name (e.g. plan.md).`, `${base}.output`);
      } else if (!isSafeRelativePath(step.output)) {
        err('BP_FLOW_OUTPUT_UNSAFE', `The output '${step.output}' in step ${i + 1} is not safe. Only relative file names inside the work folder are allowed.`, `${base}.output`);
      } else {
        rejectDynamicCommand(step.output, `${base}.output`);
        if (typeof step.role === 'string' && !firstOutputOf.has(step.role)) firstOutputOf.set(step.role, step.output);
        // A planning flow ends with the handoff the execution team reads, and the entry skill owns the interview file.
        // Why exact for the last step: the execution side looks for `<outputsDir>/<topic>/handoff.md` by that name.
        if (kind === 'planning') {
          const file = topicFileKey(step.output);
          if (i === lastIndex) {
            if (step.output !== HANDOFF_FILE) {
              err('BP_HANDOFF_MISSING', `The last step of a planning flow must write the handoff: set '${base}.output' to "${HANDOFF_FILE}" (current value: ${JSON.stringify(step.output)}). The execution team reads <outputsDir>/<topic>/${HANDOFF_FILE}, and harness-kit adds its format to the playbook of that step's role.`, `${base}.output`);
            }
          } else if (file === HANDOFF_FILE) {
            err('BP_FLOW_OUTPUT_RESERVED', `Step ${i + 1} writes '${step.output}', but only the last step of a planning flow may write ${HANDOFF_FILE} (the execution team reads it as the finished plan). Give this step another output file name.`, `${base}.output`);
          } else if (file === INTERVIEW_FILE) {
            err('BP_FLOW_OUTPUT_RESERVED', `Step ${i + 1} writes '${step.output}', but ${INTERVIEW_FILE} holds the user's interview answers, which the entry skill writes, so no step may write it. Give this step another output file name.`, `${base}.output`);
          }
        }
      }
    });
    // A role that writes a step's output file needs the Write tool: Edit only changes files that already exist.
    if (Array.isArray(bp.roles)) {
      bp.roles.forEach((role, i) => {
        if (!isPlainObject(role) || typeof role.id !== 'string' || !Array.isArray(role.tools)) return;
        const output = firstOutputOf.get(role.id);
        if (output === undefined) return;
        if (!role.tools.some((t) => typeof t === 'string' && toolBase(t) === 'Write')) {
          add('warning', 'BP_ROLE_CANNOT_WRITE', `The role '${role.id}' produces '${output}' in the flow, but its tools do not include Write, so it cannot create that file (Edit only changes existing files). Add "Write" to its tools.`, `roles[${i}].tools`);
        }
      });
    }
    // A role that is not used in the flow would never be called, so warn about it
    for (const id of roleIds) {
      if (!rolesInFlow.has(id)) add('warning', 'BP_ROLE_NOT_IN_FLOW', `The role '${id}' is not used in flow. Add it to a step or remove the role.`, 'flow');
    }
  }

  // --- hooks ---
  if (!Array.isArray(bp.hooks)) {
    err('BP_FIELD_MISSING', "'hooks' must be an array (use an empty array [] if there are none).", 'hooks');
  } else {
    // No upper limit on the hook count: each hook is chosen by need, and only its own shape is checked below.
    bp.hooks.forEach((hook, i) => {
      const base = `hooks[${i}]`;
      if (!isPlainObject(hook)) {
        err('BP_FIELD_MISSING', `'${base}' is not an object.`, base);
        return;
      }
      const recipe = typeof hook.recipe === 'string' ? ctx.recipes.get(hook.recipe) : undefined;
      if (recipe === undefined) {
        err('BP_HOOK_RECIPE_UNKNOWN', `The hook recipe '${String(hook.recipe)}' is not available. Available: ${[...ctx.recipes.keys()].join(', ')}`, `${base}.recipe`);
      } else {
        // If the recipe's parameter rules (required, count, item format) are violated, no command can be built at install time, so report it here up front.
        const params = isPlainObject(hook.params) ? hook.params : {};
        const paramIssues = validateHookParams(recipe, params);
        for (const issue of paramIssues) {
          add(issue.level, issue.code, issue.message, `${base}.${issue.path ?? 'params'}`);
        }
        if (ctx.tooling !== undefined) issues.push(...checkDetectedParams(recipe, params, paramIssues, ctx.tooling, base));
      }
      const scope = hook.scope;
      const roleScoped = typeof scope === 'string' && scope.startsWith('role:');
      if (!(scope === 'entry' || (roleScoped && roleIds.has(scope.slice(5))))) {
        err('BP_HOOK_SCOPE_INVALID', `The hook scope ${JSON.stringify(scope)} is invalid. Only 'entry' or 'role:<role id>' of a defined role is allowed.`, `${base}.scope`);
      } else if (recipe !== undefined) {
        // The blueprint's hooks[] only holds harness-scoped (entry/role) hooks. Project-wide hooks (e.g. env-guard) are installed only through projectBaseline,
        // so reject the hook if its scope kind is not among the scope kinds the recipe allows.
        const kind = scope === 'entry' ? 'entry' : 'role';
        if (!recipe.scopes.includes(kind)) {
          const allowed = recipe.scopes.join(', ');
          const hint = recipe.scopes.includes('project') ? ' Project-wide hooks can only be set through projectBaseline.' : '';
          err('BP_HOOK_SCOPE_INVALID', `The recipe '${recipe.id}' can only be used with these scopes: ${allowed}. It cannot be attached to '${String(scope)}'.${hint}`, `${base}.scope`);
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
      add('warning', 'BP_HANDOFF_UNCHECKED', `No output-check hook is scoped to 'role:${lastRole}', the role of the last step, which writes ${HANDOFF_FILE}. Add an output-check hook with scope 'role:${lastRole}' and that role's playbook checklist, so an incomplete handoff is sent back before the execution team builds from it.`, 'hooks');
    }
  }

  // --- Code conventions (optional; null counts as absent) ---
  if (bp.conventions !== undefined && bp.conventions !== null) {
    issues.push(...checkConventions(bp.conventions, roleIds, isValidName(name) ? name : ''));
  }

  // --- Project baseline protection ---
  if (!isPlainObject(bp.projectBaseline)) {
    err('BP_FIELD_MISSING', "'projectBaseline' is missing. Fill in envProtection and envExceptions.", 'projectBaseline');
  } else {
    if (typeof bp.projectBaseline.envProtection !== 'boolean') {
      err('BP_FIELD_MISSING', "'projectBaseline.envProtection' must be true or false.", 'projectBaseline.envProtection');
    }
    const ex = bp.projectBaseline.envExceptions;
    if (!Array.isArray(ex)) {
      err('BP_FIELD_MISSING', "'projectBaseline.envExceptions' must be an array (use [] if there are none).", 'projectBaseline.envExceptions');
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
  const err = (/** @type {string} */ code, /** @type {string} */ message, /** @type {string} */ path) => {
    issues.push({ level: 'error', code, message, path });
  };
  if (ex.length > ENV_EXCEPTIONS_MAX) {
    err('BP_ENV_EXCEPTIONS_TOO_MANY', `There are ${ex.length} env exceptions. Keep ${ENV_EXCEPTIONS_MAX} or fewer.`, listPath);
  }
  const suffixes = ENV_EXCEPTION_SUFFIXES.map((s) => `.${s}`).join(', ');
  ex.forEach((item, i) => {
    if (typeof item !== 'string' || !ENV_EXCEPTION_PATTERN.test(item)) {
      err('BP_ENV_EXCEPTION_INVALID', `The env exception ${JSON.stringify(item)} cannot be used. Only template files that hold no real values can be exempted from the protection: the name must start with .env, use only letters, digits, dots, underscores and hyphens, and end with one of ${suffixes} (for example '.env.example'). Secret files such as .env, .envrc or .env.local can never be exceptions.`, itemPath(i));
    }
  });
  // Defense in depth: the env-guard recipe builds its command from these names, so its own parameter rules must pass
  // here too. Otherwise a rule mismatch would surface as a crash at render time instead of a blueprint error.
  const envGuard = recipes.get('env-guard');
  if (issues.length === 0 && withBashCheck && envGuard !== undefined) {
    for (const issue of validateHookParams(envGuard, { allow: ex })) {
      issues.push({ level: issue.level, code: issue.code, message: issue.message, path: listPath });
    }
  }
  return issues;
}
