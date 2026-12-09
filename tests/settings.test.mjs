// @ts-check
// Tests for the settings.json merge (settings). Merging must be additive and must never touch a file it cannot parse.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mergeSettings, SettingsParseError, detectIndent, settingsSnippet, readEnvProtection } from '../scripts/lib/settings.mjs';

/** @type {import('../scripts/lib/types.mjs').SettingsAdditions} */
const add = { denyRules: ['Read(**/.env)', 'Read(!**/.env.example)'], hooks: [{ event: 'PreToolUse', group: { matcher: 'Bash', hooks: [{ type: 'command', command: 'node x' }] } }] };

test('creates a new file when none exists', () => { const r = mergeSettings(null, add); assert.equal(r.changed, true); assert.ok(r.text.endsWith('\n')); });
test('preserves existing keys, allow, and order', () => {
  const r = mergeSettings('{\n  "model": "x",\n  "permissions": { "allow": ["Bash(npm test)"], "deny": ["Read(./secrets/**)"] }\n}\n', add);
  const j = JSON.parse(r.text);
  assert.deepEqual(Object.keys(j), ['model', 'permissions', 'hooks']);
  assert.deepEqual(Object.keys(j.permissions), ['allow', 'deny']);
  assert.equal(j.model, 'x'); assert.deepEqual(j.permissions.allow, ['Bash(npm test)']);
  assert.deepEqual(j.permissions.deny, ['Read(./secrets/**)', 'Read(**/.env)', 'Read(!**/.env.example)']);
});
test('if everything is already there, changed=false and the original text is returned as is', () => { const once = mergeSettings(null, add).text; const r = mergeSettings(once, add); assert.equal(r.changed, false); assert.equal(r.text, once); });
test('keeps tab indentation and no final newline', () => { const r = mergeSettings('{\n\t"a": 1\n}', add); assert.match(r.text, /^\t"a": 1/m); assert.ok(!r.text.endsWith('\n')); });
test('an empty file is treated as {}', () => assert.equal(mergeSettings('  \n', add).changed, true));
test('comments give SettingsParseError', () => assert.throws(() => mergeSettings('{\n // c\n}', add), SettingsParseError));

test('a non-object top level gives SettingsParseError', () => assert.throws(() => mergeSettings('[1]', add), SettingsParseError));
test('an unexpected permissions.deny shape gives SettingsParseError instead of being overwritten', () => {
  assert.throws(() => mergeSettings('{"permissions":{"deny":"x"}}', add), SettingsParseError);
});
test('only missing rules are added and reported', () => {
  const r = mergeSettings('{"permissions":{"deny":["Read(**/.env)"]}}', add);
  assert.deepEqual(r.added.denyRules, ['Read(!**/.env.example)']);
  assert.equal(r.added.hooks.length, 1);
});
test('an identical hook group with a different key order is not added twice', () => {
  const orig = JSON.stringify({ hooks: { PreToolUse: [{ hooks: [{ command: 'node x', type: 'command' }], matcher: 'Bash' }] } });
  const r = mergeSettings(orig, { denyRules: [], hooks: add.hooks });
  assert.equal(r.changed, false);
  assert.equal(r.text, orig);
});
test('a different group for the same event is appended after the existing ones', () => {
  const other = { matcher: 'Edit', hooks: [{ type: 'command', command: 'node y' }] };
  const r = mergeSettings(JSON.stringify({ hooks: { PreToolUse: [other] } }), add);
  const j = JSON.parse(r.text);
  assert.equal(j.hooks.PreToolUse.length, 2);
  assert.deepEqual(j.hooks.PreToolUse[0], other);
});
test('detectIndent returns 2 spaces by default and the first indent otherwise', () => {
  assert.equal(detectIndent('{}'), '  ');
  assert.equal(detectIndent('{\n    "a": 1\n}'), '    ');
  assert.equal(detectIndent('{\n\t"a": 1\n}'), '\t');
});

test('a large integer that would lose precision makes the merge refuse', () => {
  assert.throws(() => mergeSettings('{"id": 12345678901234567890}', add), SettingsParseError);
});
test('numbers that would be rewritten (1.0, 1e2) make the merge refuse', () => {
  assert.throws(() => mergeSettings('{"a": 1.0}', add), SettingsParseError);
  assert.throws(() => mergeSettings('{"a": 1e2}', add), SettingsParseError);
});
test('duplicate keys make the merge refuse', () => {
  assert.throws(() => mergeSettings('{"a": 1, "a": 2}', add), SettingsParseError);
});
test('the refusal message lists what to add by hand', () => {
  assert.throws(() => mergeSettings('{"a": 1.0}', add), /Read\(\*\*\/\.env\)/);
});
test('refusal does not apply when there is nothing to add', () => {
  const orig = '{"a": 1.0}';
  const r = mergeSettings(orig, { denyRules: [], hooks: [] });
  assert.equal(r.changed, false); assert.equal(r.text, orig);
});
test('a CRLF file keeps CRLF line endings', () => {
  const r = mergeSettings('{\r\n  "a": 1\r\n}\r\n', add);
  assert.ok(r.text.endsWith('}\r\n'));
  assert.ok(!/(?<!\r)\n/.test(r.text));
});

// --- Final-review regressions ---

/** Runs mergeSettings and returns the SettingsParseError it throws. @param {string} text */
const failureOf = (text) => {
  try {
    mergeSettings(text, add);
  } catch (e) {
    if (e instanceof SettingsParseError) return e;
    throw e;
  }
  throw new Error(`no SettingsParseError for ${text}`);
};

test('M2: the error says which cause it is (syntax, shape, lossy)', () => {
  assert.equal(failureOf('{\n // c\n}').kind, 'syntax');
  assert.equal(failureOf('\uFEFF{"a": 1}').kind, 'syntax');
  assert.equal(failureOf('[1]').kind, 'shape');
  assert.equal(failureOf('{"hooks": {"PreToolUse": {}}}').kind, 'shape');
  const lossy = failureOf('{"a": 1e2}');
  assert.equal(lossy.kind, 'lossy');
  assert.equal(typeof lossy.snippet, 'string');
  assert.ok(lossy.message.endsWith(String(lossy.snippet)));
});

test('M2: the by-hand snippet has the settings.json shape, not the internal {event, group} form', () => {
  const parsed = JSON.parse(settingsSnippet(add));
  assert.deepEqual(parsed, { permissions: { deny: add.denyRules }, hooks: { PreToolUse: [add.hooks[0].group] } });
  assert.equal(JSON.stringify(parsed).includes('"event"'), false);
  assert.deepEqual(JSON.parse(settingsSnippet({ denyRules: [], hooks: add.hooks })), { hooks: { PreToolUse: [add.hooks[0].group] } });
});

test('readEnvProtection: missing, broken, partial and complete settings', () => {
  assert.deepEqual(readEnvProtection(null), { installed: false, settingsParseable: true });
  assert.deepEqual(readEnvProtection('{ broken'), { installed: false, settingsParseable: false });
  assert.deepEqual(readEnvProtection('{"permissions":{"deny":["Read(**/.env)"]}}'), { installed: false, settingsParseable: true });
  const full = JSON.stringify({ permissions: { deny: ['Read(**/.env)', 'Read(**/.env.*)', 'Read(**/.envrc)'] } });
  assert.deepEqual(readEnvProtection(full), { installed: true, settingsParseable: true });
  assert.deepEqual(readEnvProtection('{"permissions": 3}'), { installed: false, settingsParseable: true });
});
