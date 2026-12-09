// @ts-check
// Blueprint validator. It does not stop at the first error; it collects every problem and returns them all at once.
// Why: so everything can be fixed in one pass, which cuts down on round trips.
import {
  SCHEMA_VERSION, NAME_PATTERN, NAME_MIN_LENGTH, NAME_MAX_LENGTH, ROLE_COUNT_WARN, ROLE_COUNT_MAX,
  HARNESS_HOOKS_MAX, KNOWN_TOOLS, ENV_EXCEPTION_PATTERN, ENV_EXCEPTIONS_MAX, ENV_EXCEPTION_SUFFIXES,
} from './constants.mjs';

import { validateHookParams } from './recipes.mjs';

/** @typedef {import('./types.mjs').Issue} Issue */
/** @typedef {import('./types.mjs').Recipe} Recipe */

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

/**
 * Validates a blueprint and returns the list of problems. An empty array if there are none.
 * @param {unknown} bp The blueprint to validate (the JSON-parsed result)
 * @param {{ recipes: Map<string, Recipe> }} ctx Available hook recipes (the result of loadRecipes)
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
    if (hasDynamicCommand(value)) {
      err('BP_DYNAMIC_COMMAND', `'${path}' contains a Claude Code dynamic-context command (!\`...\` or a code block opened with \`\`\`!). Claude Code would run it as a shell command when the file loads, outside the preview and outside the env-guard check. Remove it and describe the step in words instead.`, path);
    }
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
    err('BP_NAME_INVALID', `The harness name '${String(bp.name)}' cannot be used. Use only lowercase letters, digits, and hyphens, ${NAME_MIN_LENGTH}-${NAME_MAX_LENGTH} characters long (e.g. blog-team).`, 'name');
  }

  // --- Kind and not-yet-supported fields ---
  if (bp.kind !== 'execution' && bp.kind !== 'planning') {
    err('BP_KIND_INVALID', `kind must be 'execution' or 'planning' (current value: ${JSON.stringify(bp.kind)}).`, 'kind');
  } else if (bp.kind === 'planning') {
    err('NOT_SUPPORTED_YET', "kind 'planning' is not supported yet. Change it to 'execution'.", 'kind');
  }
  for (const key of ['conventions', 'links', 'sharedSkills']) {
    const v = bp[key];
    const isEmpty = v === undefined || v === null
      || (Array.isArray(v) && v.length === 0)
      || (isPlainObject(v) && Object.keys(v).length === 0);
    if (!isEmpty) err('NOT_SUPPORTED_YET', `'${key}' is not supported yet. Leave it empty or remove it.`, key);
  }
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

  // --- workDir ---
  if (!isNonEmptyString(bp.workDir)) {
    err('BP_FIELD_MISSING', "'workDir' is empty. Give the relative path where outputs go (e.g. work/blog).", 'workDir');
  } else if (!isSafeRelativePath(bp.workDir)) {
    err('BP_WORKDIR_UNSAFE', `workDir '${bp.workDir}' is not safe. Only relative paths inside the project are allowed (no absolute paths, '..', or backslashes).`, 'workDir');
  } else {
    // workDir is printed into the entry skill body by the generated workflow section.
    rejectDynamicCommand(bp.workDir, 'workDir');
  }

  // --- Roles ---
  /** @type {Set<string>} */
  const roleIds = new Set();
  if (!Array.isArray(bp.roles) || bp.roles.length === 0) {
    err('BP_ROLES_EMPTY', 'There are no roles. Add at least one role to roles.', 'roles');
  } else {
    if (bp.roles.length > ROLE_COUNT_MAX) {
      err('BP_ROLES_TOO_MANY', `There are ${bp.roles.length} roles. Reduce them to ${ROLE_COUNT_MAX} or fewer.`, 'roles');
    } else if (bp.roles.length > ROLE_COUNT_WARN) {
      add('warning', 'BP_ROLES_MANY', `There are ${bp.roles.length} roles. ${ROLE_COUNT_WARN} or fewer is easier to manage.`, 'roles');
    }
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
        err('BP_FIELD_MISSING', `'${base}.output' is empty. Give the output file name (e.g. draft.md).`, `${base}.output`);
      } else if (!isSafeRelativePath(step.output)) {
        err('BP_FLOW_OUTPUT_UNSAFE', `The output '${step.output}' in step ${i + 1} is not safe. Only relative file names inside the work folder are allowed.`, `${base}.output`);
      } else {
        rejectDynamicCommand(step.output, `${base}.output`);
        if (typeof step.role === 'string' && !firstOutputOf.has(step.role)) firstOutputOf.set(step.role, step.output);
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
    if (bp.hooks.length > HARNESS_HOOKS_MAX) {
      err('BP_HOOKS_TOO_MANY', `There are ${bp.hooks.length} hooks. Reduce them to ${HARNESS_HOOKS_MAX} or fewer.`, 'hooks');
    }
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
        for (const issue of validateHookParams(recipe, params)) {
          add(issue.level, issue.code, issue.message, `${base}.${issue.path ?? 'params'}`);
        }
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
      const before = issues.length;
      if (ex.length > ENV_EXCEPTIONS_MAX) {
        err('BP_ENV_EXCEPTIONS_TOO_MANY', `There are ${ex.length} env exceptions. Keep ${ENV_EXCEPTIONS_MAX} or fewer.`, 'projectBaseline.envExceptions');
      }
      const suffixes = ENV_EXCEPTION_SUFFIXES.map((s) => `.${s}`).join(', ');
      ex.forEach((item, i) => {
        if (typeof item !== 'string' || !ENV_EXCEPTION_PATTERN.test(item)) {
          err('BP_ENV_EXCEPTION_INVALID', `The env exception ${JSON.stringify(item)} cannot be used. Only template files that hold no real values can be exempted from the protection: the name must start with .env, use only letters, digits, dots, underscores and hyphens, and end with one of ${suffixes} (for example '.env.example'). Secret files such as .env, .envrc or .env.local can never be exceptions.`, `projectBaseline.envExceptions[${i}]`);
        }
      });
      // Defense in depth: the env-guard recipe builds its command from these names, so its own parameter rules must pass
      // here too. Otherwise a rule mismatch would surface as a crash at render time instead of a blueprint error.
      const envGuard = ctx.recipes.get('env-guard');
      if (issues.length === before && bp.projectBaseline.envProtection === true && envGuard !== undefined) {
        for (const issue of validateHookParams(envGuard, { allow: ex })) {
          add(issue.level, issue.code, issue.message, 'projectBaseline.envExceptions');
        }
      }
    }
  }

  return issues;
}
