// @ts-check
// Tests for the settings.json merge (settings). Merging must be additive and must never touch a file it cannot parse.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mergeSettings, editSettings, SettingsParseError, detectIndent, settingsSnippet, readEnvProtection } from '../scripts/lib/settings.mjs';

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

// --- editSettings: removals of recorded entries, then additions (protection plans) ---

/** @type {import('../scripts/lib/types.mjs').SettingsAdditions} */
const none = { denyRules: [], hooks: [] };
const guard = { matcher: 'Bash', hooks: [{ type: 'command', command: 'node', args: ['g.mjs', '--allow', '.env.example'] }] };
const guardEntry = { event: 'PreToolUse', group: guard };
const userHook = { matcher: 'Edit', hooks: [{ type: 'command', command: 'node mine.mjs' }] };

test('editSettings removes exact deny rules and identical hook groups (key order ignored), keeping everything else in place', () => {
  const before = `${JSON.stringify({
    model: 'x',
    permissions: { allow: ['Bash(npm test)'], deny: ['Read(./secrets/**)', 'Read(**/.env)', 'Read(!**/.env.example)'] },
    hooks: { PreToolUse: [userHook, { hooks: [{ args: guard.hooks[0].args, command: 'node', type: 'command' }], matcher: 'Bash' }] },
    env: { A: '1' },
  }, null, 2)}\n`;
  const r = editSettings(before, { add: none, remove: { denyRules: ['Read(**/.env)', 'Read(!**/.env.example)'], hooks: [guardEntry] } });
  assert.equal(r.changed, true);
  assert.deepEqual(JSON.parse(r.text), {
    model: 'x', permissions: { allow: ['Bash(npm test)'], deny: ['Read(./secrets/**)'] }, hooks: { PreToolUse: [userHook] }, env: { A: '1' },
  });
  assert.deepEqual(Object.keys(JSON.parse(r.text)), ['model', 'permissions', 'hooks', 'env']);
  assert.deepEqual(r.removed, { denyRules: ['Read(**/.env)', 'Read(!**/.env.example)'], hooks: [guardEntry] });
  assert.deepEqual(r.notFound, none);
  assert.deepEqual(r.added, none);
});

test('editSettings: a removal that empties a list removes the key, and the parent when that empties it too', () => {
  const only = JSON.stringify({ permissions: { deny: ['Read(**/.env)'] }, hooks: { PreToolUse: [guard] } }, null, 2);
  const r = editSettings(only, { add: none, remove: { denyRules: ['Read(**/.env)'], hooks: [guardEntry] } });
  assert.equal(r.text, '{}');
  // Other keys of permissions and other hook events stay; so does a list that was empty before.
  const mixed = JSON.stringify({ permissions: { deny: ['Read(**/.env)'], allow: [] }, hooks: { Stop: [], PreToolUse: [guard] } });
  const m = editSettings(mixed, { add: none, remove: { denyRules: ['Read(**/.env)'], hooks: [guardEntry] } });
  assert.deepEqual(JSON.parse(m.text), { permissions: { allow: [] }, hooks: { Stop: [] } });
  // An event emptied by the removal and filled again by an addition keeps its key and position.
  const next = { matcher: 'Bash', hooks: [{ type: 'command', command: 'node', args: ['g.mjs'] }] };
  const swap = editSettings(JSON.stringify({ hooks: { PreToolUse: [guard], Stop: [userHook] } }), {
    add: { denyRules: [], hooks: [{ event: 'PreToolUse', group: next }] }, remove: { denyRules: [], hooks: [guardEntry] },
  });
  assert.deepEqual(JSON.parse(swap.text), { hooks: { PreToolUse: [next], Stop: [userHook] } });
});

test('editSettings removes every occurrence of a rule, then appends only the additions that are missing', () => {
  const r = editSettings('{"permissions":{"deny":["A","B","A","C"]}}', {
    add: { denyRules: ['C', 'D'], hooks: [] }, remove: { denyRules: ['A'], hooks: [] },
  });
  assert.deepEqual(JSON.parse(r.text).permissions.deny, ['B', 'C', 'D']);
  assert.deepEqual(r.removed.denyRules, ['A']);
  assert.deepEqual(r.added.denyRules, ['D']);
});

test('editSettings reports entries it cannot find as written and leaves them alone', () => {
  const changedHook = { ...guard, hooks: [{ ...guard.hooks[0], args: [...guard.hooks[0].args, '--verbose'] }] };
  const before = JSON.stringify({ permissions: { deny: ['Read(**/.env.*)'] }, hooks: { PreToolUse: [changedHook] } }, null, 2);
  const r = editSettings(before, { add: none, remove: { denyRules: ['Read(**/.env)'], hooks: [guardEntry, { event: 'Stop', group: guard }] } });
  assert.equal(r.changed, false);
  assert.equal(r.text, before);
  assert.deepEqual(r.notFound, { denyRules: ['Read(**/.env)'], hooks: [guardEntry, { event: 'Stop', group: guard }] });
  assert.deepEqual(r.removed, none);
  // A missing file has nothing to remove and is not created for that.
  const missing = editSettings(null, { add: none, remove: { denyRules: ['Read(**/.env)'], hooks: [] } });
  assert.deepEqual([missing.changed, missing.text, missing.notFound.denyRules], [false, '', ['Read(**/.env)']]);
});

test('editSettings creates a missing file for additions, like mergeSettings', () => {
  const r = editSettings(null, { add, remove: none });
  assert.equal(r.text, mergeSettings(null, add).text);
  assert.deepEqual(r.added, add);
});

test('editSettings keeps the indentation, the missing final newline and CRLF of the original', () => {
  const tabs = editSettings('{\n\t"a": 1,\n\t"permissions": {\n\t\t"deny": ["X", "Read(**/.env)"]\n\t}\n}', { add: none, remove: { denyRules: ['Read(**/.env)'], hooks: [] } });
  assert.equal(tabs.text, '{\n\t"a": 1,\n\t"permissions": {\n\t\t"deny": [\n\t\t\t"X"\n\t\t]\n\t}\n}');
  const crlf = editSettings('{\r\n  "permissions": {"deny": ["X", "Read(**/.env)"]}\r\n}\r\n', { add: none, remove: { denyRules: ['Read(**/.env)'], hooks: [] } });
  assert.ok(crlf.text.endsWith('}\r\n'));
  assert.ok(!/(?<!\r)\n/.test(crlf.text));
});

test('editSettings refuses what mergeSettings refuses; a lossy rewrite names what to remove and add by hand', () => {
  /** @param {string} text @param {{ add: typeof add, remove: typeof add }} change */
  const failure = (text, change) => {
    try { editSettings(text, change); } catch (e) { if (e instanceof SettingsParseError) return e; throw e; }
    throw new Error('no SettingsParseError');
  };
  const remove = { denyRules: ['Read(**/.env)'], hooks: [] };
  assert.equal(failure('{\n // c\n}', { add: none, remove }).kind, 'syntax');
  assert.equal(failure('{"permissions": {"deny": "x"}}', { add: none, remove }).kind, 'shape');
  assert.equal(failure('{"hooks": {"PreToolUse": {}}}', { add: none, remove: { denyRules: [], hooks: [guardEntry] } }).kind, 'shape');
  const lossy = failure('{"a": 1.0, "permissions": {"deny": ["Read(**/.env)"]}}', { add: { denyRules: ['Read(**/.envrc)'], hooks: [] }, remove });
  assert.equal(lossy.kind, 'lossy');
  assert.match(lossy.message, /Change \.claude\/settings\.json by hand instead, then run again\. Remove: \{"permissions":\{"deny":\["Read\(\*\*\/\.env\)"\]\}\} Add: \{"permissions":\{"deny":\["Read\(\*\*\/\.envrc\)"\]\}\}$/);
  // Nothing to change: no refusal, the text is returned as is.
  const quiet = editSettings('{"a": 1.0}', { add: none, remove });
  assert.deepEqual([quiet.changed, quiet.text], [false, '{"a": 1.0}']);
});
