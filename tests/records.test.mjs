// @ts-check
// Tests for the file I/O helpers (fsutil) and harness records (records).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { makeTempProject, removeTempProject } from './helpers.mjs';
import { hashContent, normalizeEol, resolveInProject, listAgentPaths, listSkillPaths, readTextOrNull } from '../scripts/lib/fsutil.mjs';
import { readRecords, buildHarnessRecord, buildProjectRecord, ownedPaths, harnessRecordPath } from '../scripts/lib/records.mjs';
import { renderHarness, renderSettingsAdditions } from '../scripts/lib/render.mjs';
import { loadRecipes } from '../scripts/lib/recipes.mjs';

/** @typedef {import('../scripts/lib/types.mjs').Blueprint} Blueprint */

const recipes = loadRecipes(fileURLToPath(new URL('../recipes', import.meta.url)));
/** @type {Blueprint} */
const bp = JSON.parse(readFileSync(fileURLToPath(new URL('./fixtures/feature.blueprint.json', import.meta.url)), 'utf8'));
const files = renderHarness(bp, recipes);
const meta = { now: '2026-12-09T00:00:00.000Z', kitVersion: '0.1.0' };

test('CRLF and LF hash the same', () => assert.equal(hashContent('a\r\nb\r\n'), hashContent('a\nb\n')));
test('a lone CR is also normalized to LF', () => assert.equal(normalizeEol('a\rb\r\nc'), 'a\nb\nc'));

test('record round trip: reading a written record with readRecords gives the same name and file list', () => {
  const rec = buildHarnessRecord(bp, files, meta);
  const dir = makeTempProject({ [harnessRecordPath(bp.name)]: JSON.stringify(rec) });
  try {
    const r = readRecords(dir);
    assert.deepEqual(r.issues, []);
    assert.equal(r.project, null);
    assert.deepEqual([...r.harnesses.keys()], [bp.name]);
    assert.deepEqual(r.harnesses.get(bp.name)?.files, rec.files);
    assert.equal(rec.files.length, files.filter((f) => f.owner === 'harness').length);
  } finally { removeTempProject(dir); }
});

test('a broken record becomes a RECORD_PARSE error issue and does not throw', () => {
  const dir = makeTempProject({ '.claude/harness-kit/feature.json': '{' });
  try {
    const r = readRecords(dir);
    assert.deepEqual(r.issues.map((i) => i.code), ['RECORD_PARSE']);
    assert.equal(r.issues[0].level, 'error');
    assert.equal(r.issues[0].path, '.claude/harness-kit/feature.json');
  } finally { removeTempProject(dir); }
});

test('malformed records (missing name, schemaVersion mismatch) also give RECORD_PARSE', () => {
  const dir = makeTempProject({
    '.claude/harness-kit/a.json': JSON.stringify({ schemaVersion: 1, files: [] }),
    // A version this kit does not know and that is not newer (a newer one is RECORD_TOO_NEW, tested below).
    '.claude/harness-kit/b.json': JSON.stringify({ schemaVersion: 0, name: 'b', files: [] }),
    '.claude/harness-kit/_project.json': '[]',
  });
  try {
    const r = readRecords(dir);
    assert.deepEqual(r.issues.map((i) => i.code), ['RECORD_PARSE', 'RECORD_PARSE', 'RECORD_PARSE']);
    assert.equal(r.harnesses.size, 0);
    assert.equal(r.project, null);
  } finally { removeTempProject(dir); }
});

test('no record folder gives an empty result; drafts and non-json files are ignored', () => {
  const empty = makeTempProject({ 'x.txt': '' });
  const dir = makeTempProject({ '.claude/harness-kit/drafts/d.json': '{', '.claude/harness-kit/notes.txt': 'x' });
  try {
    const r0 = readRecords(empty);
    assert.deepEqual([r0.harnesses.size, r0.project, r0.issues], [0, null, []]);
    const r1 = readRecords(dir);
    assert.deepEqual([r1.harnesses.size, r1.project, r1.issues], [0, null, []]);
  } finally { removeTempProject(empty); removeTempProject(dir); }
});

test('ownedPaths distinguishes harness-owned and project-owned files', () => {
  const hrec = buildHarnessRecord(bp, files, meta);
  const prec = buildProjectRecord(null, files, renderSettingsAdditions(bp, recipes), { kitVersion: '0.1.0' });
  const owned = ownedPaths(new Map([[bp.name, hrec]]), prec);
  const guard = owned.get('.claude/hooks/harness-kit/env-guard.mjs');
  assert.equal(guard?.owner, 'project');
  assert.equal(guard?.harness, undefined);
  const planner = owned.get('.claude/agents/feature-planner.md');
  assert.equal(planner?.owner, 'harness');
  assert.equal(planner?.harness, 'feature');
  assert.match(planner?.sha256 ?? '', /^[0-9a-f]{64}$/);
});

test('buildProjectRecord: protection settings and merging with the previous record', () => {
  const adds = renderSettingsAdditions(bp, recipes);
  const rec = buildProjectRecord(null, files, adds, { kitVersion: '0.1.0' });
  assert.equal(rec.envProtection.enabled, adds.denyRules.length > 0);
  assert.deepEqual(rec.files.map((f) => f.path), ['.claude/hooks/harness-kit/env-guard.mjs', '.work/.gitignore']);
  // Other files from the previous record stay, and for the same path the new hash wins
  const prev = { ...rec, files: [{ path: 'old.mjs', kind: /** @type {const} */ ('hook-script'), sha256: 'x' }, { path: rec.files[0].path, kind: /** @type {const} */ ('hook-script'), sha256: 'stale' }] };
  const merged = buildProjectRecord(prev, files, adds, { kitVersion: '0.1.0' });
  assert.deepEqual(merged.files.map((f) => f.path).sort(), ['.claude/hooks/harness-kit/env-guard.mjs', '.work/.gitignore', 'old.mjs']);
  assert.equal(merged.files.find((f) => f.path === rec.files[0].path)?.sha256, rec.files[0].sha256);
  // Previous protection is kept even when the additions are empty
  const kept = buildProjectRecord(rec, [], { denyRules: [], hooks: [] }, { kitVersion: '0.1.0' });
  assert.deepEqual(kept.envProtection, rec.envProtection);
  // With no previous protection and empty additions, protection is disabled
  const none = buildProjectRecord(null, [], { denyRules: [], hooks: [] }, { kitVersion: '0.1.0' });
  assert.deepEqual(none.envProtection, { enabled: false, denyRules: [], hookEvent: null });
});

test('resolveInProject rejects paths outside the project', () => {
  assert.throws(() => resolveInProject('/p', '../etc/passwd'), /project/);
  assert.throws(() => resolveInProject('/p', '/etc/passwd'), /project/);
  assert.throws(() => resolveInProject('/p', 'a/../../x'), /project/);
  assert.equal(resolveInProject('/p', '.claude/a.md'), '/p/.claude/a.md');
});

test('listAgentPaths/listSkillPaths return sorted relative POSIX paths', () => {
  const dir = makeTempProject({
    '.claude/agents/b.md': '', '.claude/agents/a.md': '', '.claude/agents/c.txt': '',
    '.claude/skills/z/SKILL.md': '', '.claude/skills/y/SKILL.md': '', '.claude/skills/nofile/README.md': '',
  });
  try {
    assert.deepEqual(listAgentPaths(dir), ['.claude/agents/a.md', '.claude/agents/b.md']);
    assert.deepEqual(listSkillPaths(dir), ['.claude/skills/y/SKILL.md', '.claude/skills/z/SKILL.md']);
    assert.deepEqual(listAgentPaths(dir + '/none'), []);
    assert.equal(readTextOrNull(dir + '/nope'), null);
    assert.equal(readTextOrNull(dir + '/.claude/agents/a.md'), '');
  } finally { removeTempProject(dir); }
});

// --- Script users (phase 2) ---

test('buildProjectRecord: scriptUsers merges harness names per script path, sorted and unique, and is omitted when empty', () => {
  const adds = renderSettingsAdditions(bp, recipes);
  const A = '.claude/hooks/harness-kit/a.mjs';
  const B = '.claude/hooks/harness-kit/b.mjs';
  // No harness scripts: the key is absent, so protection-only records keep their old text.
  const plain = buildProjectRecord(null, files, adds, { kitVersion: '0.1.0', users: [{ harness: 'feature', scriptPaths: [] }] });
  assert.equal('scriptUsers' in plain, false);
  const first = buildProjectRecord(null, files, adds, { kitVersion: '0.1.0', users: [{ harness: 'zeta', scriptPaths: [B, A] }] });
  assert.deepEqual(first.scriptUsers, { [A]: ['zeta'], [B]: ['zeta'] });
  assert.deepEqual(Object.keys(first.scriptUsers ?? {}), [A, B]);
  const second = buildProjectRecord(first, [], adds, { kitVersion: '0.1.0', users: [{ harness: 'alpha', scriptPaths: [A, A] }] });
  assert.deepEqual(second.scriptUsers, { [A]: ['alpha', 'zeta'], [B]: ['zeta'] });
  // The same harness again changes nothing; no users (or an empty list) keeps the previous map as it is.
  assert.deepEqual(buildProjectRecord(second, [], adds, { kitVersion: '0.1.0', users: [{ harness: 'alpha', scriptPaths: [A] }] }).scriptUsers, second.scriptUsers);
  assert.deepEqual(buildProjectRecord(second, [], adds, { kitVersion: '0.1.0' }).scriptUsers, second.scriptUsers);
  assert.deepEqual(buildProjectRecord(second, [], adds, { kitVersion: '0.1.0', users: [] }).scriptUsers, second.scriptUsers);
});

test('buildProjectRecord: every user of a pair is recorded for its own scripts, a shared script lists both', () => {
  const adds = renderSettingsAdditions(bp, recipes);
  const A = '.claude/hooks/harness-kit/a.mjs';
  const B = '.claude/hooks/harness-kit/b.mjs';
  const C = '.claude/hooks/harness-kit/c.mjs';
  const users = [{ harness: 'blog-plan', scriptPaths: [A, B] }, { harness: 'blog', scriptPaths: [B, C] }];
  const rec = buildProjectRecord(null, files, adds, { kitVersion: '0.1.0', users });
  assert.deepEqual(rec.scriptUsers, { [A]: ['blog-plan'], [B]: ['blog', 'blog-plan'], [C]: ['blog'] });
  // The order of the users does not change the record text.
  assert.deepEqual(buildProjectRecord(null, files, adds, { kitVersion: '0.1.0', users: [...users].reverse() }), rec);
  // A user without a harness name is ignored.
  assert.deepEqual(buildProjectRecord(null, files, adds, { kitVersion: '0.1.0', users: [{ harness: '', scriptPaths: [A] }] }).scriptUsers, undefined);
});

test('readRecords: a project record with a malformed scriptUsers is RECORD_PARSE; a valid or absent one reads fine', () => {
  const base = buildProjectRecord(null, files, renderSettingsAdditions(bp, recipes), { kitVersion: '0.1.0' });
  for (const bad of [null, [], 'x', { a: 'feature' }, { a: [1] }, { a: [['feature']] }]) {
    const dir = makeTempProject({ '.claude/harness-kit/_project.json': JSON.stringify({ ...base, scriptUsers: bad }) });
    try {
      const r = readRecords(dir);
      assert.deepEqual(r.issues.map((i) => [i.code, i.level, i.path]), [['RECORD_PARSE', 'error', '.claude/harness-kit/_project.json']], JSON.stringify(bad));
      assert.match(r.issues[0].message, /scriptUsers malformed/);
      assert.equal(r.project, null);
    } finally { removeTempProject(dir); }
  }
  const users = { '.claude/hooks/harness-kit/a.mjs': ['feature'] };
  for (const good of [{ ...base, scriptUsers: users }, { ...base, scriptUsers: {} }, base]) {
    const dir = makeTempProject({ '.claude/harness-kit/_project.json': JSON.stringify(good) });
    try {
      const r = readRecords(dir);
      assert.deepEqual(r.issues, []);
      assert.deepEqual(r.project?.scriptUsers, good.scriptUsers);
    } finally { removeTempProject(dir); }
  }
});

// --- Phase 4: record versions and edits ---

test('a record newer than this kit is RECORD_TOO_NEW (update the plugin), not a format mismatch; migrateRecord is the identity for version 1', async () => {
  const { migrateRecord } = await import('../scripts/lib/records.mjs');
  const rec = buildHarnessRecord(bp, files, meta);
  const dir = makeTempProject({
    [harnessRecordPath('feature')]: JSON.stringify({ ...rec, schemaVersion: 2 }),
    '.claude/harness-kit/_project.json': JSON.stringify({ schemaVersion: 5, kitVersion: '9.0.0', envProtection: {}, files: [] }),
  });
  try {
    const r = readRecords(dir);
    assert.deepEqual(r.issues.map((i) => [i.code, i.level, i.path]), [
      ['RECORD_TOO_NEW', 'error', '.claude/harness-kit/_project.json'],
      ['RECORD_TOO_NEW', 'error', harnessRecordPath('feature')],
    ]);
    assert.match(r.issues[0].message, /written by a newer harness-kit; update the plugin/);
    assert.deepEqual([r.harnesses.size, r.project], [0, null]);
  } finally { removeTempProject(dir); }
  const data = { schemaVersion: 1, name: 'x', files: [] };
  assert.equal(migrateRecord(data), data);
});

test('renderedSha256 is read when it is a string; any other value makes the record unreadable', () => {
  const rec = buildHarnessRecord(bp, files, meta);
  const ok = { ...rec, files: rec.files.map((f, i) => (i === 0 ? { ...f, renderedSha256: 'a'.repeat(64) } : f)) };
  const bad = { ...rec, name: 'bad', files: rec.files.map((f, i) => (i === 0 ? { ...f, renderedSha256: 1 } : f)) };
  const dir = makeTempProject({ [harnessRecordPath('feature')]: JSON.stringify(ok), [harnessRecordPath('bad')]: JSON.stringify(bad) });
  try {
    const r = readRecords(dir);
    assert.equal(r.harnesses.get('feature')?.files[0].renderedSha256, 'a'.repeat(64));
    assert.deepEqual(r.issues.map((i) => [i.code, i.path]), [['RECORD_PARSE', harnessRecordPath('bad')]]);
  } finally { removeTempProject(dir); }
});

test('buildHarnessRecord for an edit keeps createdAt and request, uses the given file entries, and never stores overrides', () => {
  const prev = buildHarnessRecord(bp, files, meta);
  const next = { ...bp, goal: { ...bp.goal, request: 'reworded' }, overrides: [{ path: 'p', baseHash: 'h', content: 'c' }] };
  const fileRecords = [{ path: '.claude/agents/feature-planner.md', kind: /** @type {const} */ ('agent'), sha256: 'b', renderedSha256: 'c' }];
  const rec = buildHarnessRecord(next, files, { now: '2027-01-01T00:00:00Z', kitVersion: '0.2.0', prev, fileRecords });
  assert.deepEqual([rec.createdAt, rec.updatedAt, rec.request, rec.kitVersion], [meta.now, '2027-01-01T00:00:00Z', bp.goal.request, '0.2.0']);
  assert.deepEqual(rec.files, fileRecords);
  assert.notEqual(rec.files[0], fileRecords[0]);
  assert.equal('overrides' in rec.blueprint, false);
  assert.equal(rec.blueprint.goal.request, 'reworded');
  // A malformed previous value is not kept.
  const odd = buildHarnessRecord(bp, files, { ...meta, prev: /** @type {import('../scripts/lib/types.mjs').HarnessRecord} */ (/** @type {unknown} */ ({ ...prev, createdAt: 5, request: null })) });
  assert.deepEqual([odd.createdAt, odd.request], [meta.now, bp.goal.request]);
});

test('buildProjectRecord for an edit: rebuilt harnesses list only their current scripts, and dropped files leave the record', () => {
  const A = '.claude/hooks/harness-kit/a.mjs';
  const B = '.claude/hooks/harness-kit/b.mjs';
  const adds = renderSettingsAdditions(bp, recipes);
  const prev = buildProjectRecord(null, files, adds, { kitVersion: '0.1.0', users: [{ harness: 'feature', scriptPaths: [A, B] }, { harness: 'other', scriptPaths: [B] }] });
  prev.files.push({ path: A, kind: 'hook-script', sha256: 'x' });
  const rec = buildProjectRecord(prev, [], adds, { kitVersion: '0.1.0', users: [{ harness: 'feature', scriptPaths: [] }], rebuiltUsers: ['feature'], dropFiles: [A] });
  assert.deepEqual(rec.scriptUsers, { [B]: ['other'] });
  assert.equal(rec.files.some((f) => f.path === A), false);
  // Without rebuiltUsers the previous users stay (an install only adds).
  assert.deepEqual(buildProjectRecord(prev, [], adds, { kitVersion: '0.1.0', users: [] }).scriptUsers, prev.scriptUsers);
});

test('the protection choice: a known level is read and kept by every later project record; an unknown one is RECORD_PARSE', () => {
  const prev = buildProjectRecord(null, [], renderSettingsAdditions(bp, recipes), { kitVersion: '0.1.0' });
  for (const choice of ['full', 'deny-only', 'off']) {
    const withChoice = { ...prev, envProtection: { ...prev.envProtection, choice } };
    const dir = makeTempProject({ '.claude/harness-kit/_project.json': JSON.stringify(withChoice) });
    try {
      const r = readRecords(dir);
      assert.deepEqual(r.issues, []);
      assert.equal(r.project?.envProtection.choice, choice);
    } finally { removeTempProject(dir); }
    // An install with protection additions, and one without, keep the choice (only a protection plan changes it).
    const typed = /** @type {import('../scripts/lib/types.mjs').ProjectRecord} */ (withChoice);
    assert.equal(buildProjectRecord(typed, [], renderSettingsAdditions(bp, recipes), { kitVersion: '0.1.0' }).envProtection.choice, choice);
    assert.equal(buildProjectRecord(typed, [], { denyRules: [], hooks: [] }, { kitVersion: '0.1.0' }).envProtection.choice, choice);
  }
  // Without a choice the record keeps its shape (no key).
  assert.equal('choice' in buildProjectRecord(prev, [], { denyRules: [], hooks: [] }, { kitVersion: '0.1.0' }).envProtection, false);
  for (const choice of ['on', 3, null]) {
    const dir = makeTempProject({ '.claude/harness-kit/_project.json': JSON.stringify({ ...prev, envProtection: { ...prev.envProtection, choice } }) });
    try {
      const r = readRecords(dir);
      assert.equal(r.project, null);
      assert.deepEqual(r.issues.map((i) => [i.code, i.message]), [['RECORD_PARSE', 'The install record could not be parsed (envProtection.choice malformed): .claude/harness-kit/_project.json']]);
    } finally { removeTempProject(dir); }
  }
});
