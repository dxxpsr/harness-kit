// @ts-check
// Hook recipe loader, validator, and builder. Installed hooks are built only from the vetted recipes under recipes/.
import { readdirSync, readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { PATHS } from './constants.mjs';
import { issue, t } from './messages.mjs';

/** @typedef {import('./types.mjs').Issue} Issue */
/** @typedef {import('./types.mjs').Recipe} Recipe */
/** @typedef {import('./types.mjs').HookGroup} HookGroup */

// Measured on Claude Code 2.1.340: in exec form, `$CLAUDE_PROJECT_DIR` (no braces) was
// not expanded and was passed through literally, which failed; only the braced placeholder `${CLAUDE_PROJECT_DIR}` was expanded.
// Exec form, which bypasses the shell, is also safe for paths containing spaces or quotes, so we settle on it.
/** @type {'exec' | 'shell'} */
export const HOOK_COMMAND_STYLE = 'exec';

// Placeholder pointing at the project root. It must be the braced form (see the measurement above).
const PROJECT_DIR_PLACEHOLDER = '${CLAUDE_PROJECT_DIR}';

const RECIPE_TYPES = ['command', 'prompt'];
const RECIPE_SCOPES = ['project', 'entry', 'role'];
// Tooling lists a parameter can be tied to with `detected` (keys of the Tooling object from detectTooling).
// Why: a formatter or linter hook may only run a tool the project really uses, so the blueprint check needs to know which list to look in.
export const DETECTED_KINDS = ['formatters', 'linters'];

/**
 * @param {unknown} v
 * @returns {v is Record<string, unknown>}
 */
function isPlainObject(v) {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/**
 * Checks that the recipe.json content has the Recipe shape and throws the reason if it does not.
 * @param {string} id Folder name (must equal the recipe id)
 * @param {unknown} raw
 * @returns {Recipe}
 */
function parseRecipe(id, raw) {
  /** @param {string} reason @returns {never} */
  const fail = (reason) => { throw new Error(`The recipe '${id}' is invalid: ${reason}`); };
  if (!isPlainObject(raw)) return fail('recipe.json is not an object');
  if (raw.id !== id) return fail(`the id '${String(raw.id)}' differs from the folder name`);
  for (const key of ['title', 'summary', 'event']) {
    if (typeof raw[key] !== 'string' || raw[key] === '') return fail(`'${key}' is empty`);
  }
  if (raw.matcher !== null && typeof raw.matcher !== 'string') return fail("'matcher' must be a string or null");
  if (typeof raw.type !== 'string' || !RECIPE_TYPES.includes(raw.type)) return fail("'type' must be command or prompt");
  if (!Array.isArray(raw.scopes) || raw.scopes.length === 0 || !raw.scopes.every((s) => RECIPE_SCOPES.includes(s))) {
    return fail("'scopes' must contain at least one of project/entry/role");
  }
  if (raw.runtime !== 'node' && raw.runtime !== null) return fail("'runtime' must be 'node' or null");
  if (!isPlainObject(raw.params)) return fail("'params' is not an object");
  for (const [name, p] of Object.entries(raw.params)) {
    if (!isPlainObject(p) || p.type !== 'string[]' || typeof p.required !== 'boolean') {
      return fail(`the parameter '${name}' must have the form { type: 'string[]', required: boolean }`);
    }
    if (p.maxItems !== undefined && (!Number.isInteger(p.maxItems) || /** @type {number} */ (p.maxItems) < 1)) {
      return fail(`maxItems of the parameter '${name}' must be an integer of 1 or more`);
    }
    if (p.itemPattern !== undefined) {
      try { new RegExp(String(p.itemPattern)); } catch { return fail(`itemPattern of the parameter '${name}' is not a valid regular expression`); }
    }
    // An empty or malformed choice list would make every value invalid (or let anything through), so it is a recipe bug.
    if (p.choices !== undefined
      && (!Array.isArray(p.choices) || p.choices.length === 0 || !p.choices.every((c) => typeof c === 'string' && c !== ''))) {
      return fail(`choices of the parameter '${name}' must be a non-empty array of non-empty strings`);
    }
    if (p.detected !== undefined && (typeof p.detected !== 'string' || !DETECTED_KINDS.includes(p.detected))) {
      return fail(`detected of the parameter '${name}' must be one of ${DETECTED_KINDS.join(', ')}`);
    }
  }
  if (raw.type === 'prompt' && (typeof raw.prompt !== 'string' || raw.prompt === '')) return fail('a prompt-type recipe requires prompt');
  if (raw.type === 'command') {
    if (typeof raw.script !== 'string' || raw.script === '') return fail('a command-type recipe requires script');
    if (raw.runtime !== 'node') return fail("runtime of a command-type recipe must be 'node'");
  }
  if (raw.argFlags !== undefined && (!isPlainObject(raw.argFlags) || !Object.values(raw.argFlags).every((f) => typeof f === 'string'))) {
    return fail("'argFlags' must be an object mapping parameter names to flag strings");
  }
  return /** @type {Recipe} */ (/** @type {unknown} */ (raw));
}

/**
 * Reads every recipe in the recipes folder. If a recipe has a script, the file content is stored in scriptSource.
 * @param {string} recipesDir
 * @returns {Map<string, Recipe>}
 */
export function loadRecipes(recipesDir) {
  /** @type {Map<string, Recipe>} */
  const map = new Map();
  for (const entry of readdirSync(recipesDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const id = entry.name;
    const file = join(recipesDir, id, 'recipe.json');
    if (!existsSync(file)) continue;
    /** @type {unknown} */
    let raw;
    try {
      raw = JSON.parse(readFileSync(file, 'utf8'));
    } catch (e) {
      throw new Error(`Cannot read recipe.json of the recipe '${id}': ${e instanceof Error ? e.message : String(e)}`);
    }
    const recipe = parseRecipe(id, raw);
    if (recipe.script) {
      const scriptFile = join(recipesDir, id, recipe.script);
      if (!existsSync(scriptFile)) throw new Error(`The script '${recipe.script}' of the recipe '${id}' does not exist`);
      recipe.scriptSource = readFileSync(scriptFile, 'utf8');
    }
    map.set(id, recipe);
  }
  return map;
}

/**
 * Validates recipe parameters. Collects missing required values, type errors (not a string array, too many items),
 * item-format errors, and items outside the allowed choices.
 * Whether a `detected` value exists in the project is not checked here: that needs the project's tooling (see validateBlueprint).
 * @param {Recipe} recipe
 * @param {Record<string, unknown>} params
 * @returns {Issue[]}
 */
export function validateHookParams(recipe, params) {
  /** @type {Issue[]} */
  const issues = [];
  const given = params && typeof params === 'object' ? params : {};
  for (const [name, def] of Object.entries(recipe.params)) {
    const path = `params.${name}`;
    const value = given[name];
    if (value === undefined || value === null) {
      if (def.required) {
        issues.push(issue('error', 'HOOK_PARAM_MISSING', 'issue.HOOK_PARAM_MISSING.required', { recipe: recipe.id, name }, path));
      }
      continue;
    }
    if (!Array.isArray(value) || !value.every((v) => typeof v === 'string' && v.trim() !== '')) {
      issues.push(issue('error', 'HOOK_PARAM_TYPE', 'issue.HOOK_PARAM_TYPE.notList', { name }, path));
      continue;
    }
    if (def.required && value.length === 0) {
      issues.push(issue('error', 'HOOK_PARAM_MISSING', 'issue.HOOK_PARAM_MISSING.empty', { recipe: recipe.id, name }, path));
      continue;
    }
    if (def.maxItems !== undefined && value.length > def.maxItems) {
      issues.push(issue('error', 'HOOK_PARAM_TYPE', 'issue.HOOK_PARAM_TYPE.tooMany', { name, max: def.maxItems, count: value.length }, path));
      continue;
    }
    if (def.itemPattern !== undefined) {
      const re = new RegExp(def.itemPattern);
      value.forEach((item, i) => {
        if (!re.test(item)) {
          issues.push(issue('error', 'HOOK_PARAM_PATTERN', 'issue.HOOK_PARAM_PATTERN', { item: JSON.stringify(item), name, pattern: String(def.itemPattern) }, `${path}[${i}]`));
        }
      });
    }
    const choices = def.choices;
    if (choices !== undefined) {
      value.forEach((item, i) => {
        if (!choices.includes(item)) {
          issues.push(issue('error', 'HOOK_PARAM_CHOICE', 'issue.HOOK_PARAM_CHOICE', { item: JSON.stringify(item), name, choices: choices.join(', ') }, `${path}[${i}]`));
        }
      });
    }
  }
  return issues;
}

/**
 * Project-relative path of the installed hook script.
 * @param {string} recipeId
 * @returns {string} e.g. `.claude/hooks/harness-kit/env-guard.mjs`
 */
export function hookScriptPath(recipeId) {
  return `${PATHS.hookScripts}/${recipeId}.mjs`;
}

/**
 * Plain-language description of a hook's scope, as the preview shows it (the hooks block and the change summary).
 * @param {string} scope `entry`, `role:<id>` or `project`
 * @param {import('./types.mjs').Lang} [lang] the language of the words (default English)
 * @returns {string} e.g. `entry skill scope`, `reviewer scope`, `whole project`
 */
export const scopeLabel = (scope, lang = 'en') => (scope === 'entry'
  ? t(lang, 'scope.entry')
  : scope.startsWith('role:') ? t(lang, 'scope.role', { role: scope.slice(5) }) : t(lang, 'scope.project'));

/**
 * Builds a hook group from a recipe and parameters. Throws if validation fails (so unvalidated values never get mixed into a command).
 * @param {Recipe} recipe
 * @param {Record<string, unknown>} params
 * @returns {HookGroup}
 */
export function buildHookGroup(recipe, params) {
  const errors = validateHookParams(recipe, params).filter((i) => i.level === 'error');
  if (errors.length > 0) {
    throw new Error(`The parameters of the recipe '${recipe.id}' are invalid: ${errors.map((e) => e.message).join('; ')}`);
  }

  /** @type {import('./types.mjs').HookHandler} */
  let handler;
  if (recipe.type === 'prompt') {
    // Collapse each item onto one line so an item containing newlines cannot break the list structure or inject instructions.
    const toLine = (/** @type {string} */ item) => `- ${item.replace(/\s*[\r\n]+\s*/g, ' ').trim()}`;
    let prompt = String(recipe.prompt);
    for (const name of Object.keys(recipe.params)) {
      const items = Array.isArray(params[name]) ? /** @type {string[]} */ (params[name]) : [];
      // Use split/join so replace special patterns such as `$&` inside an item are not interpreted.
      prompt = prompt.split(`{{${name}}}`).join(items.map(toLine).join('\n'));
    }
    handler = { type: 'prompt', prompt };
  } else {
    if (HOOK_COMMAND_STYLE !== 'exec') throw new Error("Unsupported HOOK_COMMAND_STYLE (only 'exec' is implemented)");
    const args = [`${PROJECT_DIR_PLACEHOLDER}/${hookScriptPath(recipe.id)}`];
    for (const [name, flag] of Object.entries(recipe.argFlags ?? {})) {
      const items = Array.isArray(params[name]) ? /** @type {string[]} */ (params[name]) : [];
      for (const item of items) args.push(flag, item);
    }
    handler = { type: 'command', command: 'node', args };
  }
  return recipe.matcher === null ? { hooks: [handler] } : { matcher: recipe.matcher, hooks: [handler] };
}
