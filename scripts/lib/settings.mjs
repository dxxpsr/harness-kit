// @ts-check
// Additive merge of harness additions (deny rules, hooks) into the text of .claude/settings.json. Pure: string in, string out.
import { isDeepStrictEqual } from 'node:util';
import { ENV_DENY_RULES } from './constants.mjs';

/** @typedef {import('./types.mjs').SettingsAdditions} SettingsAdditions */
/** @typedef {import('./types.mjs').HookGroup} HookGroup */

/** @param {unknown} v @returns {v is Record<string, unknown>} */
const isObject = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);

/**
 * Why a settings.json could not be merged. Each cause needs a different fix from the user, so callers word them differently.
 * - 'syntax': not parseable JSON (comments, a byte-order mark, a syntax error);
 * - 'shape': valid JSON, but a key harness-kit adds to has an unexpected type;
 * - 'lossy': valid JSON that cannot be re-serialized without changing values; `snippet` holds the entries to add by hand.
 * @typedef {'syntax' | 'shape' | 'lossy'} SettingsProblem
 */

/** Thrown when the existing settings.json cannot be safely merged. Callers must leave the file untouched. */
export class SettingsParseError extends Error {
  /**
   * @param {string} message
   * @param {SettingsProblem} kind
   * @param {string} [snippet] for 'lossy': the missing entries as paste-ready settings.json JSON
   */
  constructor(message, kind, snippet) {
    super(message);
    this.name = 'SettingsParseError';
    /** @type {SettingsProblem} */
    this.kind = kind;
    /** @type {string | undefined} */
    this.snippet = snippet;
  }
}

/**
 * The additions in the same shape as settings.json, so a user can paste them in by hand:
 * `{"permissions":{"deny":[...]},"hooks":{"PreToolUse":[<group>]}}`. Empty parts are left out.
 * Why: the internal `{event, group}` form is not something a user can put into settings.json as is.
 * @param {SettingsAdditions} added
 * @returns {string}
 */
export function settingsSnippet(added) {
  /** @type {Record<string, unknown>} */
  const out = {};
  if (added.denyRules.length > 0) out.permissions = { deny: [...added.denyRules] };
  if (added.hooks.length > 0) {
    /** @type {Record<string, HookGroup[]>} */
    const hooks = {};
    for (const { event, group } of added.hooks) (hooks[event] ??= []).push(group);
    out.hooks = hooks;
  }
  return JSON.stringify(out);
}

/**
 * Whether settings.json text already holds every default .env deny rule. Never throws.
 * A missing file is parseable and not installed; text that is not JSON is not parseable.
 * @param {string | null} text
 * @returns {{ installed: boolean, settingsParseable: boolean }}
 */
export function readEnvProtection(text) {
  if (text === null) return { installed: false, settingsParseable: true };
  try {
    const data = JSON.parse(text);
    const deny = isObject(data) && isObject(data.permissions) ? data.permissions.deny : undefined;
    const installed = Array.isArray(deny) && ENV_DENY_RULES.every((r) => deny.includes(r));
    return { installed, settingsParseable: true };
  } catch {
    return { installed: false, settingsParseable: false };
  }
}

/**
 * Indentation of the first indented line (spaces or tab); 2 spaces when there is none.
 * Reusing it keeps the diff of a user's hand-formatted file minimal.
 * @param {string} text
 * @returns {string}
 */
export function detectIndent(text) {
  const m = /^([ \t]+)\S/m.exec(text);
  return m ? m[1] : '  ';
}

/**
 * Strip insignificant whitespace outside of string literals, leaving every token byte-for-byte as written.
 * @param {string} text
 * @returns {string}
 */
function stripJsonWhitespace(text) {
  let out = '';
  let inString = false;
  let escaped = false;
  for (const ch of text) {
    if (inString) {
      out += ch;
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inString = false;
    } else if (ch === '"') {
      inString = true;
      out += ch;
    } else if (ch !== ' ' && ch !== '\t' && ch !== '\n' && ch !== '\r') {
      out += ch;
    }
  }
  return out;
}

/**
 * Merge additions into settings.json text. Existing entries are never reordered, dropped, or rewritten.
 * @param {string | null} originalText null when the file does not exist
 * @param {SettingsAdditions} additions
 * @returns {{ text: string, changed: boolean, added: SettingsAdditions }}
 */
export function mergeSettings(originalText, additions) {
  const blank = originalText === null || originalText.trim() === '';
  /** @type {unknown} */
  let parsed = {};
  if (!blank) {
    try {
      parsed = JSON.parse(/** @type {string} */ (originalText));
    } catch (e) {
      // JSON with comments, trailing commas or a byte-order mark lands here; rewriting it would destroy the user's comments, so refuse.
      throw new SettingsParseError(`settings.json is not valid JSON: ${e instanceof Error ? e.message : String(e)}`, 'syntax');
    }
  }
  if (!isObject(parsed)) throw new SettingsParseError('The top level of settings.json must be a JSON object.', 'shape');
  const root = parsed;
  // Snapshot before the in-place merge below mutates the parsed tree (used by the lossless-rewrite check).
  const canonicalOriginal = JSON.stringify(parsed);

  /** @type {SettingsAdditions} */
  const added = { denyRules: [], hooks: [] };

  // permissions.deny: append only missing rules, so the order of existing rules (and exception rules after them) holds.
  const permissionsRaw = root.permissions;
  if (permissionsRaw !== undefined && !isObject(permissionsRaw)) throw new SettingsParseError('"permissions" in settings.json must be an object.', 'shape');
  const denyRaw = permissionsRaw?.deny;
  if (denyRaw !== undefined && !Array.isArray(denyRaw)) throw new SettingsParseError('"permissions.deny" in settings.json must be an array.', 'shape');
  /** @type {unknown[]} */
  const deny = denyRaw ? denyRaw : [];
  for (const rule of additions.denyRules) {
    if (deny.includes(rule)) continue;
    deny.push(rule);
    added.denyRules.push(rule);
  }

  // hooks: append a group only when no structurally identical group exists for that event.
  const hooksRaw = root.hooks;
  if (hooksRaw !== undefined && !isObject(hooksRaw)) throw new SettingsParseError('"hooks" in settings.json must be an object.', 'shape');
  const hooksRoot = hooksRaw ?? {};
  /** @type {Map<string, unknown[]>} */
  const touched = new Map();
  for (const { event, group } of additions.hooks) {
    const existing = hooksRoot[event];
    if (existing !== undefined && !Array.isArray(existing)) throw new SettingsParseError(`"hooks.${event}" in settings.json must be an array.`, 'shape');
    const groups = touched.get(event) ?? existing ?? [];
    touched.set(event, groups);
    // isDeepStrictEqual ignores object key order, which is what "same group" means here.
    if (groups.some((g) => isDeepStrictEqual(g, group))) continue;
    groups.push(group);
    added.hooks.push({ event, group });
  }

  if (!blank && added.denyRules.length === 0 && added.hooks.length === 0) {
    return { text: /** @type {string} */ (originalText), changed: false, added };
  }
  if (blank && added.denyRules.length === 0 && added.hooks.length === 0) {
    // Nothing to add and no file: do not create an empty settings.json.
    return { text: originalText ?? '', changed: false, added };
  }

  // Re-serializing is only safe when it changes whitespace alone. Big integers (precision loss), 1.0 / 1e2 (rewritten
  // as 1 / 100), duplicate keys (collapsed) and non-canonical string escapes would be silently altered, so refuse
  // and let the user apply the additions by hand. Whitespace-only changes (e.g. inline arrays expanded) are accepted.
  if (!blank && stripJsonWhitespace(/** @type {string} */ (originalText)) !== canonicalOriginal) {
    const snippet = settingsSnippet(added);
    throw new SettingsParseError(
      'settings.json contains values that cannot be re-written without changing them (large integers, numbers like 1.0 or 1e2, duplicate keys, or escaped characters). '
      + `Add these entries by hand instead, merging them into the existing keys of .claude/settings.json, then run again: ${snippet}`,
      'lossy',
      snippet,
    );
  }

  // Assign (new keys land after existing ones; existing keys keep their position).
  if (added.denyRules.length > 0) {
    root.permissions = { ...(permissionsRaw ?? {}), deny };
  }
  if (added.hooks.length > 0) {
    const nextHooks = { ...hooksRoot };
    for (const [event, groups] of touched) nextHooks[event] = groups;
    root.hooks = nextHooks;
  }

  const body = JSON.stringify(root, null, detectIndent(blank ? '' : /** @type {string} */ (originalText)));
  // Keep the original's final-newline habit; a new file always gets one.
  const keepsNewline = blank || /** @type {string} */ (originalText).endsWith('\n');
  const text = keepsNewline ? `${body}\n` : body;
  // Keep CRLF files CRLF; raw newlines never occur inside JSON strings, so this only touches line breaks.
  const crlf = !blank && /** @type {string} */ (originalText).includes('\r\n');
  return { text: crlf ? text.replace(/\n/g, '\r\n') : text, changed: true, added };
}
