// @ts-check
// Validator. A safety net both before installation (rendered output, preview of files owned by others) and after it (disk state).
// Policy rules apply only to files owned by harness-kit. Files owned by others get format warnings only and never block installation.
import path from 'node:path';
import { parseFrontmatter } from './frontmatter.mjs';
import {
  NAME_PATTERN, FORBIDDEN_AGENT_KEYS, HOOK_EVENTS, GENERATED_HOOK_TYPES,
  SKILL_DESCRIPTION_MAX, SKILL_BODY_WARN_LINES, KNOWN_TOOLS, PATHS,
} from './constants.mjs';
import { agentNameOf, playbookNameOf } from './blueprint.mjs';
import { defaultIo, hashContent, listAgentPaths, listSkillPaths, readTextOrNull } from './fsutil.mjs';
import { readRecords, ownedPaths } from './records.mjs';

/** @typedef {import('./types.mjs').Io} Io */
/** @typedef {import('./types.mjs').Issue} Issue */
/** @typedef {{ path: string, content: string, owned: boolean }} ValidateFile */
/** @typedef {{ skillNames: Set<string>, fileExists: (rel: string) => boolean }} ValidateContext */

const AGENT_PATH = /^\.claude\/agents\/([^/]+)\.md$/;
const SKILL_PATH = /^\.claude\/skills\/([^/]+)\/SKILL\.md$/;
// Marker for hook script paths created by harness-kit. It is how our hooks are told apart in settings.json.
const KIT_HOOK_MARKER = `${PATHS.hookScripts}/`;
// The form without braces. Measured on Claude Code 2.1.340: it is not substituted in exec-form args and is passed through literally.
const UNBRACED_VAR = /\$CLAUDE_PROJECT_DIR(?![A-Za-z0-9_])/;
const PROJECT_DIR_PATH = /\$(?:\{CLAUDE_PROJECT_DIR\}|CLAUDE_PROJECT_DIR)\/([^\s"'`;|&<>]+)/g;

/** @param {unknown} v @returns {v is Record<string, unknown>} */
const isObject = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);
/** @param {unknown} v @returns {boolean} */
const isNonEmptyString = (v) => typeof v === 'string' && v.trim() !== '';

/**
 * Turns a comma-separated string or an array value into a list of strings.
 * @param {unknown} v
 * @returns {string[]}
 */
function toList(v) {
  if (Array.isArray(v)) return v.filter((x) => typeof x === 'string').map((x) => x.trim()).filter(Boolean);
  if (typeof v === 'string') return v.split(',').map((x) => x.trim()).filter(Boolean);
  return [];
}

/**
 * @param {Issue[]} issues
 * @param {'error' | 'warning'} level
 * @param {string} code
 * @param {string} p
 * @param {string} message
 */
function add(issues, level, code, p, message) {
  issues.push({ level, code, path: p, message });
}

/**
 * Whether a handler is a harness-kit-owned hook (whether command or args contains the script folder marker).
 * @param {Record<string, unknown>} handler
 * @returns {boolean}
 */
function isKitHandler(handler) {
  return handlerStrings(handler).some((s) => s.includes(KIT_HOOK_MARKER));
}

/**
 * Collects the command and args strings of a handler.
 * @param {Record<string, unknown>} handler
 * @returns {string[]}
 */
function handlerStrings(handler) {
  /** @type {string[]} */
  const out = [];
  if (typeof handler.command === 'string') out.push(handler.command);
  if (Array.isArray(handler.args)) for (const a of handler.args) if (typeof a === 'string') out.push(a);
  return out;
}

/**
 * Applies the policy rules to a hooks object ({event: [group, ...]}).
 * Why: agent/skill frontmatter and settings.json share the same structure, so the rules live in one place.
 * A malformed hook is not silently dropped but reported as HOOK_BAD_STRUCTURE (dropping it would also skip the other rules and open a hole in the checks).
 * An empty group `{hooks: []}` has no handler to run and is harmless, so it is allowed.
 * @param {unknown} hooks
 * @param {string} filePath
 * @param {ValidateContext} ctx
 * @param {Issue[]} issues
 * @param {boolean} kitOnly if true, applies only to harness-kit-owned entries (for settings.json; the user's own hooks are left alone)
 */
function checkHooks(hooks, filePath, ctx, issues, kitOnly) {
  if (hooks === undefined) return;
  /** @param {unknown} v */
  const mentionsKit = (v) => { try { return (JSON.stringify(v) ?? '').includes(KIT_HOOK_MARKER); } catch { return false; } };
  /** @param {string} msg @param {unknown} v */
  const bad = (msg, v) => {
    if (!kitOnly || mentionsKit(v)) add(issues, 'error', 'HOOK_BAD_STRUCTURE', filePath, `The hooks structure is invalid: ${msg}`);
  };
  if (!isObject(hooks)) { bad('hooks must be an object of the form {event: [group]}.', hooks); return; }
  for (const [event, groups] of Object.entries(hooks)) {
    /** @type {Record<string, unknown>[]} */
    const handlers = [];
    let flawed = false;
    if (!Array.isArray(groups)) {
      flawed = true;
      bad(`The value of ${event} must be a list of groups.`, groups);
    } else {
      for (const g of groups) {
        if (!isObject(g)) { flawed = true; bad(`A group of ${event} must be an object.`, g); continue; }
        if (Array.isArray(g.hooks)) {
          for (const h of g.hooks) {
            if (isObject(h)) handlers.push(h);
            else { flawed = true; bad(`A handler of ${event} must be an object.`, h); }
          }
        } else {
          // When a handler sits directly in the group: report a structure error but keep applying the content rules too.
          flawed = true;
          bad(`A group of ${event} must have a hooks list (a handler placed directly in the group is not applied).`, g);
          if (!kitOnly || isKitHandler(g)) handlers.push(g);
        }
      }
    }
    const targets = kitOnly ? handlers.filter(isKitHandler) : handlers;
    const relevant = !kitOnly || targets.length > 0 || (flawed && mentionsKit(groups));
    if (relevant && !HOOK_EVENTS.includes(event)) {
      add(issues, 'error', 'HOOK_UNKNOWN_EVENT', filePath, `Unknown hook event: ${event}`);
    }
    for (const h of targets) {
      if (typeof h.type !== 'string' || !GENERATED_HOOK_TYPES.includes(h.type)) {
        add(issues, 'error', 'HOOK_BAD_TYPE', filePath, `Disallowed hook type (${event}): ${String(h.type)}. Allowed: ${GENERATED_HOOK_TYPES.join(', ')}`);
        continue;
      }
      if (Array.isArray(h.args)) {
        for (const a of h.args) {
          if (typeof a === 'string' && UNBRACED_VAR.test(a)) {
            add(issues, 'error', 'HOOK_UNBRACED_VAR', filePath, `$CLAUDE_PROJECT_DIR in args is not substituted. It must be written as \${CLAUDE_PROJECT_DIR}: ${a}`);
          }
        }
      }
      for (const s of handlerStrings(h)) {
        for (const m of s.matchAll(PROJECT_DIR_PATH)) {
          const rel = m[1];
          if (!ctx.fileExists(rel)) {
            add(issues, 'error', 'HOOK_SCRIPT_MISSING', filePath, `The file the hook points to does not exist (${event}): ${rel}`);
          }
        }
      }
    }
  }
}

/**
 * @param {ValidateFile} file
 * @param {ValidateContext} ctx
 * @param {Issue[]} issues
 */
function validateOne(file, ctx, issues) {
  const agentMatch = AGENT_PATH.exec(file.path);
  const skillMatch = SKILL_PATH.exec(file.path);
  if (!agentMatch && !skillMatch) return;
  const fmLevel = file.owned ? 'error' : 'warning';
  const p = file.path;

  let parsed;
  try {
    parsed = parseFrontmatter(file.content);
  } catch (e) {
    const line = e && typeof e === 'object' && 'line' in e ? ` (line ${String(/** @type {{ line: unknown }} */ (e).line)})` : '';
    const msg = e instanceof Error ? e.message : String(e);
    add(issues, fmLevel, 'FM_PARSE', p, `The frontmatter could not be parsed${line}: ${msg}`);
    return;
  }
  if (!parsed.hasFrontmatter) {
    add(issues, fmLevel, 'FM_MISSING', p, 'The frontmatter (the header enclosed in ---) is missing.');
    return;
  }
  const { data, body } = parsed;

  if (agentMatch) {
    const fileName = agentMatch[1];
    if (!isNonEmptyString(data.name)) add(issues, fmLevel, 'AGENT_NAME_MISSING', p, 'The agent name is missing.');
    if (!isNonEmptyString(data.description)) add(issues, fmLevel, 'AGENT_DESCRIPTION_MISSING', p, 'The agent description is missing.');
    if (!file.owned) return;

    if (isNonEmptyString(data.name)) {
      const name = /** @type {string} */ (data.name);
      if (!NAME_PATTERN.test(name)) add(issues, 'error', 'AGENT_NAME_INVALID', p, `An agent name must be lowercase letters, digits, and hyphens: ${name}`);
      if (name !== fileName) add(issues, 'error', 'AGENT_NAME_MISMATCH', p, `The agent name (${name}) differs from the file name (${fileName}).`);
    }
    for (const key of FORBIDDEN_AGENT_KEYS) {
      if (key in data) add(issues, 'error', 'AGENT_FORBIDDEN_KEY', p, `Disallowed key: ${key}`);
    }
    for (const s of toList(data.skills)) {
      if (!ctx.skillNames.has(s)) add(issues, 'error', 'AGENT_SKILL_MISSING', p, `The skill listed in skills does not exist: ${s}`);
    }
    for (const tool of toList(data.tools)) {
      const base = tool.replace(/\(.*$/, '').trim();
      if (base === 'Bash') add(issues, 'warning', 'AGENT_TOOL_BASH', p, 'tools includes Bash, so shell commands can be run. Review it in the preview.');
      if (!KNOWN_TOOLS.includes(base) && !base.startsWith('mcp__')) {
        add(issues, 'warning', 'AGENT_TOOL_UNKNOWN', p, `Unknown tool name: ${tool}`);
      }
    }
    checkHooks(data.hooks, p, ctx, issues, false);
    return;
  }

  // Skill
  const dirName = /** @type {RegExpExecArray} */ (skillMatch)[1];
  if (!isNonEmptyString(data.description)) add(issues, fmLevel, 'SKILL_DESCRIPTION_MISSING', p, 'The skill description is missing.');
  else if (/** @type {string} */ (data.description).length > SKILL_DESCRIPTION_MAX) {
    add(issues, 'warning', 'SKILL_DESCRIPTION_TOO_LONG', p, `The skill description exceeds ${SKILL_DESCRIPTION_MAX} characters and may be truncated.`);
  }
  const bodyLines = body.split('\n').length;
  if (bodyLines > SKILL_BODY_WARN_LINES) {
    add(issues, 'warning', 'SKILL_BODY_TOO_LONG', p, `The skill body is ${bodyLines} lines, over the recommended limit (${SKILL_BODY_WARN_LINES} lines).`);
  }
  if (!file.owned) return;
  if (isNonEmptyString(data.name) && data.name !== dirName) {
    add(issues, 'error', 'SKILL_NAME_MISMATCH', p, `The skill name (${String(data.name)}) differs from the directory name (${dirName}).`);
  }
  checkHooks(data.hooks, p, ctx, issues, false);
}

/**
 * Validates file contents (a pure function). It does not throw; it returns issues.
 * @param {ValidateFile[]} files
 * @param {ValidateContext} ctx
 * @returns {Issue[]}
 */
export function validateFiles(files, ctx) {
  /** @type {Issue[]} */
  const issues = [];
  for (const f of files) {
    try {
      validateOne(f, ctx, issues);
    } catch (e) {
      add(issues, f.owned ? 'error' : 'warning', 'VALIDATE_INTERNAL', f.path, `An unexpected error occurred during validation: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  return issues;
}

/**
 * Validates the project state on disk (after installation, `kit.mjs validate`).
 * @param {string} projectDir
 * @param {Io} [io]
 * @returns {Issue[]}
 */
export function validateProject(projectDir, io = defaultIo) {
  /** @type {Issue[]} */
  const issues = [];
  const { harnesses, project, issues: recordIssues } = readRecords(projectDir, io);
  issues.push(...recordIssues);
  const owned = ownedPaths(harnesses, project);
  const exists = (/** @type {string} */ rel) => {
    try { return io.existsSync(path.join(projectDir, rel)); } catch { return false; }
  };

  // Whether owned files exist and whether they changed. hashContent absorbs line-ending differences.
  for (const [rel, info] of owned) {
    const text = readTextOrNull(path.join(projectDir, rel), io);
    if (text === null) {
      add(issues, 'error', 'FILE_MISSING', rel, `The installed file does not exist: ${rel}`);
    } else if (hashContent(text) !== info.sha256) {
      add(issues, 'warning', 'FILE_MODIFIED', rel, `The file's content changed after installation: ${rel}`);
    }
  }

  // Validate every agent and skill file on disk.
  const skillPaths = listSkillPaths(projectDir, io);
  const skillNames = new Set(skillPaths.map((p) => /** @type {RegExpExecArray} */ (SKILL_PATH.exec(p))[1]));
  /** @type {ValidateFile[]} */
  const files = [];
  for (const rel of [...listAgentPaths(projectDir, io), ...skillPaths]) {
    const content = readTextOrNull(path.join(projectDir, rel), io);
    if (content === null) continue;
    files.push({ path: rel, content, owned: owned.has(rel) });
  }
  const ctx = { skillNames, fileExists: exists };
  issues.push(...validateFiles(files, ctx));

  // Whether the agents and playbooks the harness record points to exist
  for (const [name, rec] of harnesses) {
    const bp = rec.blueprint;
    if (!isObject(bp)) continue;
    const flow = Array.isArray(bp.flow) ? bp.flow : [];
    const roles = Array.isArray(bp.roles) ? bp.roles : [];
    const seen = new Set();
    for (const step of flow) {
      if (!isObject(step) || typeof step.role !== 'string') continue;
      const rel = `${PATHS.agents}/${agentNameOf(name, step.role)}.md`;
      if (seen.has(rel)) continue;
      seen.add(rel);
      if (!exists(rel)) add(issues, 'error', 'HARNESS_FLOW_AGENT_MISSING', rel, `The agent file used in the flow of the harness '${name}' does not exist: ${rel}`);
    }
    for (const role of roles) {
      if (!isObject(role) || typeof role.id !== 'string') continue;
      const rel = `${PATHS.skills}/${playbookNameOf(agentNameOf(name, role.id))}/SKILL.md`;
      if (!exists(rel)) add(issues, 'error', 'HARNESS_PLAYBOOK_MISSING', rel, `The playbook file for the role '${role.id}' of the harness '${name}' does not exist: ${rel}`);
    }
  }

  // settings.json: parse failure, missing .env deny rules, harness-kit hook policy
  const settingsText = readTextOrNull(path.join(projectDir, PATHS.settings), io);
  /** @type {Record<string, unknown> | null} */
  let settings = null;
  if (settingsText !== null) {
    try {
      const parsed = JSON.parse(settingsText);
      if (isObject(parsed)) settings = parsed;
      else add(issues, 'error', 'SETTINGS_PARSE', PATHS.settings, 'The top level of settings.json is not an object.');
    } catch (e) {
      add(issues, 'error', 'SETTINGS_PARSE', PATHS.settings, `settings.json could not be parsed: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  if (project?.envProtection.enabled) {
    const perms = settings && isObject(settings.permissions) ? settings.permissions : null;
    const deny = perms && Array.isArray(perms.deny) ? perms.deny : [];
    const wanted = Array.isArray(project.envProtection.denyRules) ? project.envProtection.denyRules : [];
    const missing = wanted.filter((r) => !deny.includes(r));
    if (missing.length > 0 && !(settingsText !== null && settings === null)) {
      add(issues, 'warning', 'ENV_RULES_MISSING', PATHS.settings, `The .env protection record is enabled, but these rules are missing from permissions.deny in settings.json: ${missing.join(', ')}`);
    }
  }
  if (settings) checkHooks(settings.hooks, PATHS.settings, ctx, issues, true);

  return issues;
}
