// @ts-check
// Additive merge of harness additions (deny rules, hooks) into the text of .claude/settings.json. Pure: string in, string out.
import { isDeepStrictEqual } from 'node:util';
import { ENV_DENY_RULES } from './constants.mjs';
import { ref, t } from './messages.mjs';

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

/**
 * Thrown when the existing settings.json cannot be safely merged. Callers must leave the file untouched.
 * The message is the English catalog text of `key`; `key` and `params` let the SETTINGS_PARSE issue that reports it
 * print it in the chosen language (see settingsParseIssue in plan.mjs).
 */
export class SettingsParseError extends Error {
  /**
   * @param {SettingsProblem} kind
   * @param {string} key the catalog key of the message
   * @param {import('./messages.mjs').MessageParams} [params]
   * @param {string} [snippet] for 'lossy': the missing entries as paste-ready settings.json JSON
   */
  constructor(kind, key, params, snippet) {
    super(t('en', key, params));
    this.name = 'SettingsParseError';
    /** @type {SettingsProblem} */
    this.kind = kind;
    /** @type {string} */
    this.key = key;
    /** @type {import('./messages.mjs').MessageParams | undefined} */
    this.params = params;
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
 * Parses settings.json text into its top-level object. A missing or blank file is `{}`.
 * `canonicalOriginal` is the parsed tree serialized before any change, for the lossless-rewrite check.
 * @param {string | null} originalText
 * @returns {{ blank: boolean, root: Record<string, unknown>, canonicalOriginal: string }}
 */
function parseSettingsRoot(originalText) {
  const blank = originalText === null || originalText.trim() === '';
  /** @type {unknown} */
  let parsed = {};
  if (!blank) {
    try {
      parsed = JSON.parse(/** @type {string} */ (originalText));
    } catch (e) {
      // JSON with comments, trailing commas or a byte-order mark lands here; rewriting it would destroy the user's comments, so refuse.
      throw new SettingsParseError('syntax', 'settingsError.notJson', { error: e instanceof Error ? e.message : String(e) });
    }
  }
  if (!isObject(parsed)) throw new SettingsParseError('shape', 'settingsError.topLevel');
  // Snapshot before the caller changes the parsed tree (used by the lossless-rewrite check).
  return { blank, root: parsed, canonicalOriginal: JSON.stringify(parsed) };
}

/**
 * The `permissions` object and its `deny` array as they are (undefined when absent), after checking their types.
 * @param {Record<string, unknown>} root
 * @returns {{ permissionsRaw: Record<string, unknown> | undefined, denyRaw: unknown[] | undefined }}
 */
function denyOf(root) {
  const permissionsRaw = root.permissions;
  if (permissionsRaw !== undefined && !isObject(permissionsRaw)) throw new SettingsParseError('shape', 'settingsError.permissions');
  const denyRaw = permissionsRaw?.deny;
  if (denyRaw !== undefined && !Array.isArray(denyRaw)) throw new SettingsParseError('shape', 'settingsError.deny');
  return { permissionsRaw, denyRaw };
}

/**
 * The `hooks` object as it is (undefined when absent), after checking its type.
 * @param {Record<string, unknown>} root
 * @returns {Record<string, unknown> | undefined}
 */
function hooksOf(root) {
  const hooksRaw = root.hooks;
  if (hooksRaw !== undefined && !isObject(hooksRaw)) throw new SettingsParseError('shape', 'settingsError.hooks');
  return hooksRaw;
}

/**
 * The groups of one hook event as they are, after checking the type (an empty list when absent).
 * @param {Record<string, unknown>} hooksRoot
 * @param {string} event
 * @returns {unknown[]}
 */
function groupsOf(hooksRoot, event) {
  const existing = hooksRoot[event];
  if (existing !== undefined && !Array.isArray(existing)) throw new SettingsParseError('shape', 'settingsError.event', { event });
  return existing ?? [];
}

/**
 * Serializes the changed tree the way the original was written: its indentation, its final-newline habit (a new file
 * always gets one) and its CRLF line breaks.
 * @param {Record<string, unknown>} root
 * @param {string | null} originalText
 * @param {boolean} blank
 * @returns {string}
 */
function serializeLike(root, originalText, blank) {
  const body = JSON.stringify(root, null, detectIndent(blank ? '' : /** @type {string} */ (originalText)));
  const keepsNewline = blank || /** @type {string} */ (originalText).endsWith('\n');
  const text = keepsNewline ? `${body}\n` : body;
  // Keep CRLF files CRLF; raw newlines never occur inside JSON strings, so this only touches line breaks.
  const crlf = !blank && /** @type {string} */ (originalText).includes('\r\n');
  return crlf ? text.replace(/\n/g, '\r\n') : text;
}

// Why a rewrite is refused (both mergeSettings and editSettings): re-serializing is only safe when it changes whitespace
// alone. The sentence starts the message of both refusals.
const LOSSY_CAUSE = ref('settingsError.lossyCause');

/**
 * Whether re-serializing the original changes more than whitespace. Big integers (precision loss), 1.0 / 1e2
 * (rewritten as 1 / 100), duplicate keys (collapsed) and non-canonical string escapes would be silently altered.
 * Whitespace-only changes (e.g. inline arrays expanded) are accepted.
 * @param {string | null} originalText
 * @param {boolean} blank
 * @param {string} canonicalOriginal
 * @returns {boolean}
 */
const isLossy = (originalText, blank, canonicalOriginal) => !blank && stripJsonWhitespace(/** @type {string} */ (originalText)) !== canonicalOriginal;

/**
 * Merge additions into settings.json text. Existing entries are never reordered, dropped, or rewritten.
 * @param {string | null} originalText null when the file does not exist
 * @param {SettingsAdditions} additions
 * @returns {{ text: string, changed: boolean, added: SettingsAdditions }}
 */
export function mergeSettings(originalText, additions) {
  const { blank, root, canonicalOriginal } = parseSettingsRoot(originalText);

  /** @type {SettingsAdditions} */
  const added = { denyRules: [], hooks: [] };

  // permissions.deny: append only missing rules, so the order of existing rules (and exception rules after them) holds.
  const { permissionsRaw, denyRaw } = denyOf(root);
  /** @type {unknown[]} */
  const deny = denyRaw ? denyRaw : [];
  for (const rule of additions.denyRules) {
    if (deny.includes(rule)) continue;
    deny.push(rule);
    added.denyRules.push(rule);
  }

  // hooks: append a group only when no structurally identical group exists for that event.
  const hooksRoot = hooksOf(root) ?? {};
  /** @type {Map<string, unknown[]>} */
  const touched = new Map();
  for (const { event, group } of additions.hooks) {
    const groups = touched.get(event) ?? groupsOf(hooksRoot, event);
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

  // Refuse a lossy rewrite and let the user apply the additions by hand.
  if (isLossy(originalText, blank, canonicalOriginal)) {
    const snippet = settingsSnippet(added);
    throw new SettingsParseError('lossy', 'settingsError.lossyAdd', { cause: LOSSY_CAUSE, snippet }, snippet);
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

  return { text: serializeLike(root, originalText, blank), changed: true, added };
}

/** @returns {SettingsAdditions} */
const noEntries = () => ({ denyRules: [], hooks: [] });

/**
 * Removes entries from settings.json text, then adds entries like mergeSettings (only those not already there).
 * `remove` holds the entries harness-kit recorded and no longer wants: a deny rule is removed where `permissions.deny`
 * holds exactly that string (every occurrence), a hook group where `hooks.<event>` holds a structurally identical group
 * (key order ignored). An entry that is not there as written is reported in `notFound` and nothing else is touched for
 * it (the user changed or removed it by hand; it is theirs now).
 * When a removal empties `permissions.deny` or `hooks.<event>`, that key goes, and when that empties `permissions` or
 * `hooks`, that key goes too; a list or object that was already empty stays as it was. Everything else keeps its value
 * and position, and the same rules as mergeSettings apply: the original's indentation, final newline and CRLF are kept,
 * text that is not valid JSON or has an unexpected shape is refused, and so is a rewrite that would change more than
 * whitespace ('lossy', with what to change by hand in the message).
 * @param {string | null} originalText null when the file does not exist
 * @param {{ add: SettingsAdditions, remove: SettingsAdditions }} change
 * @returns {{ text: string, changed: boolean, added: SettingsAdditions, removed: SettingsAdditions, notFound: SettingsAdditions }}
 */
export function editSettings(originalText, { add, remove }) {
  const { blank, root, canonicalOriginal } = parseSettingsRoot(originalText);
  const added = noEntries();
  const removed = noEntries();
  const notFound = noEntries();

  // permissions.deny, on a copy: the parsed tree is only changed once the rewrite is known to be safe.
  const { permissionsRaw, denyRaw } = denyOf(root);
  /** @type {unknown[]} */
  let deny = denyRaw ? [...denyRaw] : [];
  for (const rule of remove.denyRules) {
    if (!deny.includes(rule)) { notFound.denyRules.push(rule); continue; }
    deny = deny.filter((r) => r !== rule);
    removed.denyRules.push(rule);
  }
  for (const rule of add.denyRules) {
    if (deny.includes(rule)) continue;
    deny.push(rule);
    added.denyRules.push(rule);
  }

  // hooks, per event on a copy: removals first, then additions skip a group that is already there.
  const hooksRaw = hooksOf(root);
  const hooksRoot = hooksRaw ?? {};
  /** @type {Map<string, unknown[]>} */
  const touched = new Map();
  /** @type {Set<string>} the events a removal took a group from */
  const removedFrom = new Set();
  const groupsCopy = (/** @type {string} */ event) => touched.get(event) ?? [...groupsOf(hooksRoot, event)];
  for (const { event, group } of remove.hooks) {
    const groups = groupsCopy(event);
    const kept = groups.filter((g) => !isDeepStrictEqual(g, group));
    touched.set(event, kept);
    if (kept.length === groups.length) { notFound.hooks.push({ event, group }); continue; }
    removed.hooks.push({ event, group });
    removedFrom.add(event);
  }
  for (const { event, group } of add.hooks) {
    const groups = groupsCopy(event);
    touched.set(event, groups);
    if (groups.some((g) => isDeepStrictEqual(g, group))) continue;
    groups.push(group);
    added.hooks.push({ event, group });
  }

  const denyChanged = removed.denyRules.length > 0 || added.denyRules.length > 0;
  const hooksChanged = removed.hooks.length > 0 || added.hooks.length > 0;
  if (!denyChanged && !hooksChanged) {
    // Nothing to change: the text stays as it is, and a missing file is not created.
    return { text: originalText ?? '', changed: false, added, removed, notFound };
  }

  if (isLossy(originalText, blank, canonicalOriginal)) {
    // What to remove and what to add by hand; at least one of them, since this is only reached with a change.
    const removing = removed.denyRules.length > 0 || removed.hooks.length > 0;
    const adding = added.denyRules.length > 0 || added.hooks.length > 0;
    const snippets = { cause: LOSSY_CAUSE, remove: settingsSnippet(removed), add: settingsSnippet(added) };
    const key = removing && adding ? 'settingsError.lossyEdit' : removing ? 'settingsError.lossyEditRemove' : 'settingsError.lossyEditAdd';
    throw new SettingsParseError('lossy', key, snippets, settingsSnippet(added));
  }

  // Assign in place, so existing keys keep their position and new keys land after them.
  if (denyChanged) {
    if (deny.length === 0 && removed.denyRules.length > 0) {
      // The removal emptied the list: the key goes, and so does `permissions` when nothing else is in it.
      const { deny: _deny, ...rest } = permissionsRaw ?? {};
      if (Object.keys(rest).length > 0) root.permissions = rest;
      else delete root.permissions;
    } else {
      root.permissions = { ...(permissionsRaw ?? {}), deny };
    }
  }
  if (hooksChanged) {
    /** @type {Record<string, unknown>} */
    const nextHooks = { ...hooksRoot };
    for (const [event, groups] of touched) {
      if (groups.length === 0 && removedFrom.has(event)) delete nextHooks[event];
      else if (groups.length > 0 || Object.hasOwn(hooksRoot, event)) nextHooks[event] = groups;
    }
    if (Object.keys(nextHooks).length === 0 && removedFrom.size > 0) delete root.hooks;
    else root.hooks = nextHooks;
  }

  return { text: serializeLike(root, originalText, blank), changed: true, added, removed, notFound };
}
