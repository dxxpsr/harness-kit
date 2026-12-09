// @ts-check
// Plan tests: conflict decisions, shared-file rules, settings handling, and the approval code. Planning must never write to disk.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, writeFileSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join, dirname } from 'node:path';
import { computePlan } from '../scripts/lib/plan.mjs';
import { renderHarness } from '../scripts/lib/render.mjs';
import { loadRecipes } from '../scripts/lib/recipes.mjs';
import { buildProjectRecord } from '../scripts/lib/records.mjs';
import { renderSettingsAdditions } from '../scripts/lib/render.mjs';
import { applyPlan } from '../scripts/lib/apply.mjs';
import {
  CONVENTIONS_PROJECT_FILES, loadConventionsBlueprint, loadRecipesWithFakes, makeTempProject, removeTempProject,
} from './helpers.mjs';

const recipes = loadRecipes(fileURLToPath(new URL('../recipes', import.meta.url)));
const bp = JSON.parse(readFileSync(fileURLToPath(new URL('./fixtures/feature.blueprint.json', import.meta.url)), 'utf8'));
const GUARD = '.claude/hooks/harness-kit/env-guard.mjs';

/** @param {Record<string, unknown>} [over] */
const deps = (over = {}) => ({ recipes, homeDir: makeTempProject({}), now: '2026-12-09T00:00:00Z', kitVersion: '0.1.0', ...over });

/** Lists every file under a folder, for the "no writes" assertion. @param {string} dir @returns {string[]} */
function snapshot(dir) {
  /** @type {string[]} */
  const out = [];
  const walk = (/** @type {string} */ d) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, e.name);
      if (e.isDirectory()) walk(p); else out.push(`${p}:${readFileSync(p, 'utf8')}`);
    }
  };
  walk(dir);
  return out.sort();
}

test('empty project: all new, settings created, ok, nothing written', () => {
  const dir = makeTempProject({});
  const before = snapshot(dir);
  const p = computePlan(dir, bp, deps());
  assert.equal(p.ok, true);
  assert.equal(p.entries.length, 12);
  assert.ok(p.entries.every((e) => e.status === 'new'));
  assert.ok(p.settings);
  assert.equal(p.settings?.before, null);
  assert.equal(p.digest.length, 12);
  assert.deepEqual(snapshot(dir), before);
  removeTempProject(dir);
});

test('an agent file with the same name gives conflict, ok=false', () => {
  const dir = makeTempProject({ '.claude/agents/feature-planner.md': 'different content' });
  const p = computePlan(dir, bp, deps());
  const e = p.entries.find((x) => x.path === '.claude/agents/feature-planner.md');
  assert.equal(e?.status, 'conflict');
  assert.equal(e?.reason, 'This file already exists. Change the harness name or role id.');
  assert.equal(p.ok, false);
  removeTempProject(dir);
});

test('an existing harness record gives conflict with the same-name reason', () => {
  const dir = makeTempProject({ '.claude/harness-kit/feature.json': '{"old":true}' });
  const p = computePlan(dir, bp, deps());
  const e = p.entries.find((x) => x.path === '.claude/harness-kit/feature.json');
  assert.equal(e?.status, 'conflict');
  assert.equal(e?.reason, 'A harness with the same name already exists.');
  assert.equal(p.ok, false);
  removeTempProject(dir);
});

test('a CRLF file with the same content is same', () => {
  const planner = renderHarness(bp, recipes).find((f) => f.path === '.claude/agents/feature-planner.md');
  const dir = makeTempProject({ '.claude/agents/feature-planner.md': (planner?.content ?? '').replace(/\n/g, '\r\n') });
  const p = computePlan(dir, bp, deps());
  assert.equal(p.entries.find((x) => x.path === '.claude/agents/feature-planner.md')?.status, 'same');
  assert.equal(p.ok, true);
  removeTempProject(dir);
});

/** Builds a project with an installed (recorded) env-guard whose disk content is `diskContent`. */
function projectWithGuard(/** @type {string} */ diskContent) {
  const files = renderHarness(bp, recipes);
  const rec = buildProjectRecord(null, files, renderSettingsAdditions(bp, recipes), { kitVersion: '0.1.0' });
  return makeTempProject({ [GUARD]: diskContent, '.claude/harness-kit/_project.json': JSON.stringify(rec) });
}

test('a user-edited env-guard is skip + warning, and installation proceeds', () => {
  const dir = projectWithGuard('// edited by user\n');
  const p = computePlan(dir, bp, deps());
  assert.equal(p.entries.find((x) => x.path === GUARD)?.status, 'skip');
  assert.equal(p.ok, true);
  assert.ok(p.issues.some((i) => i.code === 'BASELINE_MODIFIED_SKIPPED' && i.level === 'warning'));
  removeTempProject(dir);
});

test('an env-guard that still matches the recorded baseline is updated', () => {
  const old = '// old baseline\n';
  const files = renderHarness(bp, recipes).map((f) => (f.path === GUARD ? { ...f, content: old } : f));
  const rec = buildProjectRecord(null, files, renderSettingsAdditions(bp, recipes), { kitVersion: '0.1.0' });
  const dir = makeTempProject({ [GUARD]: old, '.claude/harness-kit/_project.json': JSON.stringify(rec) });
  const p = computePlan(dir, bp, deps());
  assert.equal(p.entries.find((x) => x.path === GUARD)?.status, 'update');
  assert.equal(p.ok, true);
  removeTempProject(dir);
});

test('a personal skill with the same name as the entry gives ENTRY_SHADOWED', () => {
  const dir = makeTempProject({});
  const homeDir = makeTempProject({ '.claude/skills/feature/SKILL.md': '---\nname: feature\ndescription: mine\n---\nx\n' });
  const p = computePlan(dir, bp, deps({ homeDir }));
  assert.ok(p.issues.some((i) => i.code === 'ENTRY_SHADOWED' && i.level === 'error'));
  assert.equal(p.ok, false);
  removeTempProject(dir);
});

test('a settings.json with comments gives SETTINGS_PARSE, ok=false, and stays untouched', () => {
  const text = '{\n // note\n "a": 1\n}\n';
  const dir = makeTempProject({ '.claude/settings.json': text });
  const p = computePlan(dir, bp, deps());
  const issue = p.issues.find((i) => i.code === 'SETTINGS_PARSE');
  assert.ok(issue);
  assert.ok(issue?.message.startsWith('.claude/settings.json could not be parsed (comments, a byte-order mark, or a syntax error), so it was left untouched. Fix it and run again.'));
  assert.equal(p.ok, false);
  assert.equal(p.settings, null);
  assert.equal(readFileSync(join(dir, '.claude/settings.json'), 'utf8'), text);
  removeTempProject(dir);
});

test('when protection is already in settings.json, settings is null', () => {
  const dir = makeTempProject({});
  const first = computePlan(dir, bp, deps());
  mkdirSync(dirname(join(dir, '.claude/settings.json')), { recursive: true });
  writeFileSync(join(dir, '.claude/settings.json'), first.settings?.after ?? '');
  const second = computePlan(dir, bp, deps());
  assert.equal(second.settings, null);
  removeTempProject(dir);
});

test('the user\'s malformed agent file is a warning, never an error', () => {
  const dir = makeTempProject({ '.claude/agents/mine.md': 'no frontmatter' });
  const p = computePlan(dir, bp, deps());
  assert.ok(p.issues.some((i) => i.path === '.claude/agents/mine.md' && i.level === 'warning'));
  assert.equal(p.ok, true);
  removeTempProject(dir);
});

test('the approval code is the same even if the time differs, and changes with the plan', () => {
  const dir = makeTempProject({});
  assert.equal(computePlan(dir, bp, deps()).digest, computePlan(dir, bp, deps({ now: '2027-01-01T00:00:00Z' })).digest);
  const other = makeTempProject({ '.claude/agents/feature-planner.md': 'x' });
  assert.notEqual(computePlan(dir, bp, deps()).digest, computePlan(other, bp, deps()).digest);
  removeTempProject(dir); removeTempProject(other);
});

test('does not render when the blueprint has errors', () => {
  const dir = makeTempProject({});
  const p = computePlan(dir, { ...bp, name: 'X X' }, deps());
  assert.equal(p.entries.length, 0);
  assert.equal(p.ok, false);
  assert.ok(p.issues.length > 0);
  removeTempProject(dir);
});

test('a corrupt _project.json is a conflict (never overwritten), ok=false, and nothing is written', () => {
  const dir = makeTempProject({ '.claude/harness-kit/_project.json': '{ broken' });
  const before = snapshot(dir);
  const p = computePlan(dir, bp, deps());
  const e = p.entries.find((x) => x.path === '.claude/harness-kit/_project.json');
  assert.equal(e?.status, 'conflict');
  assert.ok(e?.reason?.includes('could not be read'));
  assert.equal(p.ok, false);
  assert.ok(p.issues.some((i) => i.code === 'RECORD_PARSE'));
  assert.deepEqual(snapshot(dir), before);
  removeTempProject(dir);
});

test('a corrupt record of another harness is only a warning and its files are not planned for writing', () => {
  const dir = makeTempProject({
    '.claude/harness-kit/other.json': '{ broken',
    '.claude/agents/other-a.md': '---\nname: other-a\ndescription: d\n---\nbody\n',
  });
  const p = computePlan(dir, bp, deps());
  assert.equal(p.ok, true);
  assert.ok(p.issues.some((i) => i.code === 'RECORD_PARSE' && i.level === 'warning'));
  assert.ok(!p.entries.some((e) => e.path.includes('other')));
  assert.ok(p.entries.every((e) => e.status === 'new'));
  removeTempProject(dir);
});

// --- Final-review regressions ---

/** A fresh deep copy of the fixture, for tests that change it. */
const freshBp = () => JSON.parse(JSON.stringify(bp));

test('I3: envProtection with envExceptions [] plans cleanly (env-guard without --allow); 11 is an error, not a throw', () => {
  const dir = makeTempProject({});
  const empty = freshBp();
  empty.projectBaseline.envExceptions = [];
  const p = computePlan(dir, empty, deps());
  assert.equal(p.ok, true, JSON.stringify(p.issues));
  const after = JSON.parse(p.settings?.after ?? '{}');
  assert.deepEqual(after.permissions.deny, ['Read(**/.env)', 'Read(**/.env.*)', 'Read(**/.envrc)']);
  assert.deepEqual(after.hooks.PreToolUse[0].hooks[0].args, ['${CLAUDE_PROJECT_DIR}/.claude/hooks/harness-kit/env-guard.mjs']);
  const many = freshBp();
  many.projectBaseline.envExceptions = Array.from({ length: 11 }, (_, i) => `.env.n${i}.example`);
  const m = computePlan(dir, many, deps());
  assert.equal(m.ok, false);
  assert.ok(m.issues.some((i) => i.code === 'BP_ENV_EXCEPTIONS_TOO_MANY'));
  removeTempProject(dir);
});

test('M5: an argumentHint of {} is a blueprint error, not a crash', () => {
  const dir = makeTempProject({});
  const b = freshBp();
  b.entry.argumentHint = {};
  const p = computePlan(dir, b, deps());
  assert.equal(p.ok, false);
  assert.ok(p.issues.some((i) => i.path === 'entry.argumentHint'));
  removeTempProject(dir);
});

test('I5: a project command with the entry name is a NAME_COLLISION (a skill would replace it)', () => {
  for (const rel of ['.claude/commands/feature.md', '.claude/commands/tools/feature.md']) {
    const dir = makeTempProject({ [rel]: 'Implement a feature.\n' });
    const p = computePlan(dir, bp, deps());
    const hit = p.issues.find((i) => i.code === 'NAME_COLLISION');
    assert.equal(hit?.level, 'error', rel);
    assert.equal(hit?.path, rel);
    assert.match(hit?.message ?? '', /\/feature/);
    assert.equal(p.ok, false);
    removeTempProject(dir);
  }
  const unrelated = makeTempProject({ '.claude/commands/deploy.md': 'x' });
  assert.equal(computePlan(unrelated, bp, deps()).ok, true);
  removeTempProject(unrelated);
});

test('I5: a personal command with the entry or a playbook name is a NAME_COLLISION', () => {
  const dir = makeTempProject({});
  for (const name of ['feature', 'feature-reviewer-playbook']) {
    const homeDir = makeTempProject({ [`.claude/commands/${name}.md`]: 'mine\n' });
    const p = computePlan(dir, bp, deps({ homeDir }));
    const hit = p.issues.find((i) => i.code === 'NAME_COLLISION');
    assert.equal(hit?.level, 'error', name);
    assert.equal(hit?.path, join(homeDir, '.claude', 'commands', `${name}.md`));
    assert.equal(p.ok, false);
    removeTempProject(homeDir);
  }
  removeTempProject(dir);
});

test('I5: a user agent or skill whose frontmatter name equals a generated name is a NAME_COLLISION', () => {
  const cases = {
    '.claude/agents/my-planner.md': '---\nname: feature-planner\ndescription: mine\n---\nbody\n',
    '.claude/skills/my-feature/SKILL.md': '---\nname: feature\ndescription: mine\n---\nbody\n',
    '.claude/skills/pb/SKILL.md': '---\nname: feature-implementer-playbook\ndescription: mine\n---\nbody\n',
  };
  for (const [rel, content] of Object.entries(cases)) {
    const dir = makeTempProject({ [rel]: content });
    const p = computePlan(dir, bp, deps());
    const hit = p.issues.find((i) => i.code === 'NAME_COLLISION');
    assert.equal(hit?.level, 'error', rel);
    assert.equal(hit?.path, rel);
    assert.equal(p.ok, false);
    removeTempProject(dir);
  }
  // A user agent with an unrelated name (or a broken frontmatter) does not block.
  const fine = makeTempProject({ '.claude/agents/mine.md': '---\nname: mine\ndescription: d\n---\nb\n', '.claude/agents/broken.md': '---\nname: [x\n' });
  assert.equal(computePlan(fine, bp, deps()).ok, true);
  removeTempProject(fine);
});

test('M2: a byte-order mark gives the "could not be parsed" SETTINGS_PARSE message', () => {
  const dir = makeTempProject({ '.claude/settings.json': '\uFEFF{"model": "x"}\n' });
  const issue = computePlan(dir, bp, deps()).issues.find((i) => i.code === 'SETTINGS_PARSE');
  assert.match(issue?.message ?? '', /could not be parsed \(comments, a byte-order mark, or a syntax error\)/);
  removeTempProject(dir);
});

test('M2: valid JSON that cannot be rewritten says so and gives a paste-ready settings.json snippet', () => {
  const text = '{"cleanupPeriodDays": 30.0}\n';
  const dir = makeTempProject({ '.claude/settings.json': text });
  const p = computePlan(dir, bp, deps());
  const issue = p.issues.find((i) => i.code === 'SETTINGS_PARSE');
  assert.equal(issue?.level, 'error');
  const message = issue?.message ?? '';
  assert.ok(message.startsWith('.claude/settings.json is valid JSON, but harness-kit cannot rewrite it without changing some of its values'), message);
  assert.doesNotMatch(message, /could not be parsed/);
  assert.match(message, /Add these entries by hand instead/);
  const snippet = JSON.parse(message.slice(message.indexOf('{"permissions"')));
  assert.deepEqual(Object.keys(snippet), ['permissions', 'hooks']);
  assert.deepEqual(snippet.permissions.deny, ['Read(**/.env)', 'Read(**/.env.*)', 'Read(**/.envrc)', 'Read(!**/.env.example)']);
  assert.equal(snippet.hooks.PreToolUse[0].matcher, 'Bash');
  assert.equal(snippet.hooks.PreToolUse[0].hooks[0].command, 'node');
  assert.equal(readFileSync(join(dir, '.claude/settings.json'), 'utf8'), text);
  removeTempProject(dir);
});

test('M2: a wrong structure gets its own SETTINGS_PARSE message', () => {
  const dir = makeTempProject({ '.claude/settings.json': '{"permissions": {"deny": "Read(x)"}}\n' });
  const issue = computePlan(dir, bp, deps()).issues.find((i) => i.code === 'SETTINGS_PARSE');
  assert.match(issue?.message ?? '', /is valid JSON but has an unexpected structure/);
  assert.match(issue?.message ?? '', /permissions\.deny/);
  removeTempProject(dir);
});

test('M3: protectionInstalled reports whether settings.json already holds the .env rules', () => {
  const dir = makeTempProject({});
  const first = computePlan(dir, bp, deps());
  assert.equal(first.protectionInstalled, false);
  mkdirSync(dirname(join(dir, '.claude/settings.json')), { recursive: true });
  writeFileSync(join(dir, '.claude/settings.json'), first.settings?.after ?? '');
  const off = freshBp();
  off.projectBaseline.envProtection = false;
  assert.equal(computePlan(dir, off, deps()).protectionInstalled, true);
  removeTempProject(dir);
});

// --- Shared harness hook scripts and detected tooling (phase 2) ---

const fakes = loadRecipesWithFakes();
const SCRIPT = '.claude/hooks/harness-kit/fake-format.mjs';
const PROJECT_RECORD = '.claude/harness-kit/_project.json';
const UNRECORDED_REASON = 'This hook script already exists but was not installed by harness-kit. Move it away or remove it, then run plan again.';
/** The fixture plus a fake-format hook on the implementer. @param {string} [name] */
const formatBp = (name = 'feature') => {
  const b = freshBp();
  b.name = name;
  b.hooks.push({ recipe: 'fake-format', scope: 'role:implementer', params: { formatter: ['prettier'] } });
  return b;
};
/** @param {Record<string, unknown>} [over] */
const fakeDeps = (over = {}) => deps({ recipes: fakes, ...over });
/** @param {import('../scripts/lib/types.mjs').PlanResult} p @param {string} rel */
const entryOf = (p, rel) => p.entries.find((e) => e.path === rel);
/** The project record a plan would write. @param {import('../scripts/lib/types.mjs').PlanResult} p */
const plannedProjectRecord = (p) => JSON.parse(entryOf(p, PROJECT_RECORD)?.content ?? '{}');
/** A project with prettier detected and the `feature` harness (with the fake-format hook) installed. */
function projectWithFormatHarness() {
  const dir = makeTempProject({ '.prettierrc': '{}\n' });
  const r = applyPlan(dir, computePlan(dir, formatBp(), fakeDeps()));
  assert.equal(r.ok, true, JSON.stringify(r.issues));
  return dir;
}

test('computePlan checks detected tooling: an undetected formatter is HOOK_PARAM_NOT_DETECTED, a .prettierrc makes it pass', () => {
  const bare = makeTempProject({});
  const p = computePlan(bare, formatBp(), fakeDeps());
  assert.equal(p.ok, false);
  assert.deepEqual(p.entries, []);
  const hit = p.issues.find((i) => i.code === 'HOOK_PARAM_NOT_DETECTED');
  assert.equal(hit?.level, 'error');
  assert.equal(hit?.path, 'hooks[1].params.formatter');
  assert.match(hit?.message ?? '', /No formatters were detected in this project/);

  const dir = makeTempProject({ '.prettierrc': '{}\n' });
  const q = computePlan(dir, formatBp(), fakeDeps());
  assert.equal(q.ok, true, JSON.stringify(q.issues));
  const script = entryOf(q, SCRIPT);
  assert.deepEqual([script?.status, script?.owner, script?.kind], ['new', 'project', 'hook-script']);
  const rec = plannedProjectRecord(q);
  assert.deepEqual(rec.scriptUsers, { [SCRIPT]: ['feature'] });
  assert.ok(rec.files.some((/** @type {{ path: string }} */ f) => f.path === SCRIPT));
  // The shared script belongs to the project record, not to the harness record.
  const hrec = JSON.parse(entryOf(q, '.claude/harness-kit/feature.json')?.content ?? '{}');
  assert.ok(!hrec.files.some((/** @type {{ path: string }} */ f) => f.path === SCRIPT));
  removeTempProject(bare); removeTempProject(dir);
});

test('a second harness reuses the shared script (same), and the project record lists both harnesses', () => {
  const dir = projectWithFormatHarness();
  const second = computePlan(dir, formatBp('feature2'), fakeDeps());
  assert.equal(second.ok, true, JSON.stringify(second.issues));
  assert.equal(entryOf(second, SCRIPT)?.status, 'same');
  assert.equal(entryOf(second, GUARD)?.status, 'same');
  assert.equal(entryOf(second, PROJECT_RECORD)?.status, 'update');
  assert.deepEqual(plannedProjectRecord(second).scriptUsers, { [SCRIPT]: ['feature', 'feature2'] });
  assert.equal(applyPlan(dir, second).ok, true);
  assert.deepEqual(JSON.parse(readFileSync(join(dir, PROJECT_RECORD), 'utf8')).scriptUsers, { [SCRIPT]: ['feature', 'feature2'] });
  removeTempProject(dir);
});

test('a user-edited recorded harness script is skip + warning, and the new harness is still recorded as its user', () => {
  const dir = projectWithFormatHarness();
  const recordedHash = JSON.parse(readFileSync(join(dir, PROJECT_RECORD), 'utf8')).files
    .find((/** @type {{ path: string }} */ f) => f.path === SCRIPT).sha256;
  writeFileSync(join(dir, SCRIPT), '// edited by user\n');
  const p = computePlan(dir, formatBp('feature2'), fakeDeps());
  assert.equal(p.ok, true, JSON.stringify(p.issues));
  assert.equal(entryOf(p, SCRIPT)?.status, 'skip');
  assert.ok(p.issues.some((i) => i.code === 'BASELINE_MODIFIED_SKIPPED' && i.level === 'warning' && i.path === SCRIPT));
  const rec = plannedProjectRecord(p);
  assert.deepEqual(rec.scriptUsers, { [SCRIPT]: ['feature', 'feature2'] });
  // The skipped file keeps its recorded baseline hash (the user's edit is not adopted as ours).
  assert.equal(rec.files.find((/** @type {{ path: string }} */ f) => f.path === SCRIPT).sha256, recordedHash);
  removeTempProject(dir);
});

test('a recorded harness script still at its old baseline is updated', () => {
  const old = '// old fake-format script\n';
  const files = renderHarness(formatBp(), fakes).map((f) => (f.path === SCRIPT ? { ...f, content: old } : f));
  const rec = buildProjectRecord(null, files, renderSettingsAdditions(bp, fakes), { kitVersion: '0.1.0', harness: 'other', scriptPaths: [SCRIPT] });
  const dir = makeTempProject({ '.prettierrc': '{}\n', [SCRIPT]: old, [PROJECT_RECORD]: JSON.stringify(rec) });
  const p = computePlan(dir, formatBp(), fakeDeps());
  assert.equal(p.ok, true, JSON.stringify(p.issues));
  assert.equal(entryOf(p, SCRIPT)?.status, 'update');
  assert.deepEqual(plannedProjectRecord(p).scriptUsers, { [SCRIPT]: ['feature', 'other'] });
  removeTempProject(dir);
});

test('an unrecorded different file at a harness script path is a conflict; env-guard keeps its skip rule; identical is same', () => {
  const dir = makeTempProject({ '.prettierrc': '{}\n', [SCRIPT]: 'console.log("not from harness-kit");\n', [GUARD]: '// mine\n' });
  const p = computePlan(dir, formatBp(), fakeDeps());
  const e = entryOf(p, SCRIPT);
  assert.equal(e?.status, 'conflict');
  assert.equal(e?.reason, UNRECORDED_REASON);
  assert.equal(entryOf(p, GUARD)?.status, 'skip');
  assert.equal(p.ok, false);
  const same = makeTempProject({ '.prettierrc': '{}\n', [SCRIPT]: fakes.get('fake-format')?.scriptSource ?? '' });
  const q = computePlan(same, formatBp(), fakeDeps());
  assert.equal(entryOf(q, SCRIPT)?.status, 'same');
  assert.equal(q.ok, true, JSON.stringify(q.issues));
  removeTempProject(dir); removeTempProject(same);
});

test('a project record with a malformed scriptUsers is treated like any corrupt project record (conflict)', () => {
  const rec = buildProjectRecord(null, renderHarness(bp, recipes), renderSettingsAdditions(bp, recipes), { kitVersion: '0.1.0' });
  const dir = makeTempProject({ [PROJECT_RECORD]: JSON.stringify({ ...rec, scriptUsers: { [SCRIPT]: 'feature' } }) });
  const p = computePlan(dir, bp, deps());
  assert.equal(entryOf(p, PROJECT_RECORD)?.status, 'conflict');
  assert.ok(p.issues.some((i) => i.code === 'RECORD_PARSE' && i.path === PROJECT_RECORD));
  assert.equal(p.ok, false);
  removeTempProject(dir);
});

// --- Code conventions (phase 2) ---

const CONVENTIONS_SKILL = '.claude/skills/feature-conventions/SKILL.md';

test('conventions whose evidence files all exist plan cleanly; the skill is new and recorded with the harness', () => {
  const dir = makeTempProject(CONVENTIONS_PROJECT_FILES);
  const p = computePlan(dir, loadConventionsBlueprint(), deps());
  assert.equal(p.ok, true, JSON.stringify(p.issues));
  assert.ok(!p.issues.some((i) => i.code === 'CONVENTIONS_EVIDENCE_MISSING'));
  const skill = entryOf(p, CONVENTIONS_SKILL);
  assert.deepEqual([skill?.status, skill?.kind, skill?.owner], ['new', 'conventions', 'harness']);
  const hrec = JSON.parse(entryOf(p, '.claude/harness-kit/feature.json')?.content ?? '{}');
  assert.ok(hrec.files.some((/** @type {{ path: string, kind: string }} */ f) => f.path === CONVENTIONS_SKILL && f.kind === 'conventions'));
  assert.deepEqual(hrec.blueprint.conventions, loadConventionsBlueprint().conventions);
  removeTempProject(dir);
});

test('every missing evidence file is a CONVENTIONS_EVIDENCE_MISSING error at its field path (line suffix stripped)', () => {
  const files = { ...CONVENTIONS_PROJECT_FILES };
  delete files['src/users.js'];
  // A folder at an evidence path is not a file either.
  delete files['tests/users.test.js'];
  files['tests/users.test.js/keep.txt'] = 'x\n';
  const dir = makeTempProject(files);
  const p = computePlan(dir, loadConventionsBlueprint(), deps());
  assert.equal(p.ok, false);
  const missing = p.issues.filter((i) => i.code === 'CONVENTIONS_EVIDENCE_MISSING');
  assert.deepEqual(missing.map((i) => [i.level, i.path]), [
    ['error', 'conventions.sections[0].rules[0].evidence[1]'],
    ['error', 'conventions.sections[0].rules[1].evidence[0]'],
    ['error', 'conventions.sections[0].rules[2].evidence[1]'],
    ['error', 'conventions.sections[1].rules[0].evidence[0]'],
  ]);
  assert.equal(missing[0].message, 'The evidence file src/users.js does not exist in this project, so this rule cannot be grounded in the code. Fix the path or remove the rule.');
  // The files are still planned, so the preview can show everything at once.
  assert.equal(entryOf(p, CONVENTIONS_SKILL)?.status, 'new');
  removeTempProject(dir);
});

test('the conventions skill name joins the collision checks', () => {
  const user = '---\nname: feature-conventions\ndescription: mine\n---\nbody\n';
  // Another skill folder with that frontmatter name, and a project command of that name.
  for (const rel of ['.claude/skills/my-rules/SKILL.md', '.claude/commands/feature-conventions.md']) {
    const dir = makeTempProject({ ...CONVENTIONS_PROJECT_FILES, [rel]: user });
    const p = computePlan(dir, loadConventionsBlueprint(), deps());
    const hit = p.issues.find((i) => i.code === 'NAME_COLLISION');
    assert.equal(hit?.level, 'error', rel);
    assert.equal(hit?.path, rel);
    assert.match(hit?.message ?? '', /Change the harness name\.$/, rel);
    assert.equal(p.ok, false);
    // Without conventions the same file is no collision.
    assert.equal(computePlan(dir, bp, deps()).ok, true, rel);
    removeTempProject(dir);
  }
  // A different file at the skill's own path is a conflict.
  const dir = makeTempProject({ ...CONVENTIONS_PROJECT_FILES, [CONVENTIONS_SKILL]: user });
  const p = computePlan(dir, loadConventionsBlueprint(), deps());
  assert.equal(entryOf(p, CONVENTIONS_SKILL)?.status, 'conflict');
  assert.equal(p.ok, false);
  removeTempProject(dir);
});
