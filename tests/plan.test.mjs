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
  CONVENTIONS_PROJECT_FILES, loadBlogPair, loadConventionsBlueprint, loadPlanningBlueprint, loadRecipesWithFakes, makeTempProject, removeTempProject,
} from './helpers.mjs';

const recipes = loadRecipes(fileURLToPath(new URL('../recipes', import.meta.url)));
const bp = JSON.parse(readFileSync(fileURLToPath(new URL('./fixtures/feature.blueprint.json', import.meta.url)), 'utf8'));
const GUARD = '.claude/hooks/harness-kit/env-guard.mjs';
const WORK_IGNORE = '.work/.gitignore';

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
  assert.equal(p.entries.length, 15);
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
  const rec = buildProjectRecord(null, files, renderSettingsAdditions(bp, fakes), { kitVersion: '0.1.0', users: [{ harness: 'other', scriptPaths: [SCRIPT] }] });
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

// --- Planning blueprints (phase 3) ---

test('the planning fixture plans cleanly in an empty project, without any issue, and is recorded as a planning harness', () => {
  const dir = makeTempProject({});
  const before = snapshot(dir);
  const p = computePlan(dir, loadPlanningBlueprint(), deps());
  assert.equal(p.ok, true, JSON.stringify(p.issues));
  assert.deepEqual(p.issues, []);
  assert.deepEqual(p.entries.map((e) => [e.path, e.status]), [
    [GUARD, 'new'],
    ['.claude/skills/blog-plan-analyst-playbook/SKILL.md', 'new'], ['.claude/skills/blog-plan-planner-playbook/SKILL.md', 'new'],
    ['.claude/skills/blog-plan-plan-writer-playbook/SKILL.md', 'new'], ['.claude/skills/blog-plan-reviewer-playbook/SKILL.md', 'new'],
    ['.claude/agents/blog-plan-analyst.md', 'new'], ['.claude/agents/blog-plan-planner.md', 'new'],
    ['.claude/agents/blog-plan-plan-writer.md', 'new'], ['.claude/agents/blog-plan-reviewer.md', 'new'],
    ['.claude/skills/blog-plan/SKILL.md', 'new'], [WORK_IGNORE, 'new'],
    ['.claude/harness-kit/blog-plan.json', 'new'], ['.claude/harness-kit/_project.json', 'new'],
  ]);
  assert.ok(p.settings);
  const hrec = JSON.parse(entryOf(p, '.claude/harness-kit/blog-plan.json')?.content ?? '{}');
  assert.equal(hrec.kind, 'planning');
  assert.deepEqual(hrec.blueprint, loadPlanningBlueprint());
  // Planning never writes, whatever the kind.
  assert.deepEqual(snapshot(dir), before);
  removeTempProject(dir);
});

test('a planning blueprint with a blueprint error renders nothing, like an execution one', () => {
  const dir = makeTempProject({});
  const broken = { ...loadPlanningBlueprint(), interview: [] };
  const p = computePlan(dir, broken, deps());
  assert.equal(p.ok, false);
  assert.deepEqual(p.entries, []);
  assert.deepEqual(p.issues.map((i) => [i.code, i.path]), [['BP_INTERVIEW_INVALID', 'interview']]);
  removeTempProject(dir);
});

// --- Linked pairs (phase 3) ---

const BLOG_PLAN_FILES = [
  '.claude/skills/blog-plan-analyst-playbook/SKILL.md', '.claude/skills/blog-plan-planner-playbook/SKILL.md',
  '.claude/skills/blog-plan-plan-writer-playbook/SKILL.md', '.claude/skills/blog-plan-reviewer-playbook/SKILL.md',
  '.claude/agents/blog-plan-analyst.md', '.claude/agents/blog-plan-planner.md',
  '.claude/agents/blog-plan-plan-writer.md', '.claude/agents/blog-plan-reviewer.md',
  '.claude/skills/blog-plan/SKILL.md',
];
const BLOG_FILES = [
  '.claude/skills/blog-writer-playbook/SKILL.md', '.claude/skills/blog-editor-playbook/SKILL.md',
  '.claude/skills/blog-sdd/SKILL.md', '.claude/skills/blog-sdd/sdd.mjs',
  '.claude/agents/blog-writer.md', '.claude/agents/blog-editor.md',
  '.claude/skills/blog/SKILL.md',
];
/** @param {import('../scripts/lib/types.mjs').PlanResult} p */
const codePaths = (p) => p.issues.map((i) => [i.level, i.code, i.path]);

test('the blog pair plans cleanly in an empty project: one plan, both harnesses, shared files once, two harness records', () => {
  const dir = makeTempProject({});
  const before = snapshot(dir);
  const p = computePlan(dir, loadBlogPair(), deps());
  assert.equal(p.ok, true, JSON.stringify(p.issues));
  assert.deepEqual(p.issues, []);
  assert.deepEqual(p.entries.map((e) => [e.path, e.status]), [
    [GUARD, 'new'], ...BLOG_PLAN_FILES.map((f) => [f, 'new']), [WORK_IGNORE, 'new'], ...BLOG_FILES.map((f) => [f, 'new']),
    ['.claude/harness-kit/blog-plan.json', 'new'], ['.claude/harness-kit/blog.json', 'new'], [PROJECT_RECORD, 'new'],
  ]);
  assert.equal(p.digest.length, 12);
  assert.deepEqual(snapshot(dir), before);
  removeTempProject(dir);
});

test('each harness record stores its own blueprint with links and lists only its own files', () => {
  const dir = makeTempProject({});
  const p = computePlan(dir, loadBlogPair(), deps());
  const [planning, execution] = loadBlogPair();
  const plan = JSON.parse(entryOf(p, '.claude/harness-kit/blog-plan.json')?.content ?? '{}');
  const exec = JSON.parse(entryOf(p, '.claude/harness-kit/blog.json')?.content ?? '{}');
  assert.deepEqual([plan.name, plan.kind, exec.name, exec.kind], ['blog-plan', 'planning', 'blog', 'execution']);
  assert.deepEqual(plan.blueprint, planning);
  assert.deepEqual(plan.blueprint.links, { feeds: ['blog'] });
  assert.deepEqual(exec.blueprint, execution);
  assert.deepEqual(exec.blueprint.links, { planFrom: 'blog-plan' });
  assert.deepEqual(plan.files.map((/** @type {{ path: string }} */ f) => f.path), BLOG_PLAN_FILES);
  assert.deepEqual(exec.files.map((/** @type {{ path: string }} */ f) => f.path), BLOG_FILES);
  // The shared env-guard script and .work/.gitignore belong to the project record only, once.
  assert.deepEqual(plannedProjectRecord(p).files.map((/** @type {{ path: string }} */ f) => f.path), [GUARD, WORK_IGNORE]);
  removeTempProject(dir);
});

test('a pair keeps the argument order of its blueprints; an array of one plans exactly like the blueprint alone', () => {
  const dir = makeTempProject({});
  const [planning, execution] = loadBlogPair();
  const reversed = computePlan(dir, [execution, planning], deps());
  assert.equal(reversed.ok, true, JSON.stringify(reversed.issues));
  assert.deepEqual(reversed.entries.map((e) => e.path), [
    GUARD, ...BLOG_FILES, WORK_IGNORE, ...BLOG_PLAN_FILES, '.claude/harness-kit/blog.json', '.claude/harness-kit/blog-plan.json', PROJECT_RECORD,
  ]);
  for (const single of [bp, loadPlanningBlueprint()]) {
    assert.deepEqual(computePlan(dir, [single], deps()), computePlan(dir, single, deps()));
  }
  removeTempProject(dir);
});

test('a pair whose harnesses share a hook recipe plans its script once and records both harnesses as its users', () => {
  const dir = makeTempProject({ '.prettierrc': '{}\n' });
  const [planning, execution] = loadBlogPair();
  planning.hooks.push({ recipe: 'fake-format', scope: 'role:plan-writer', params: { formatter: ['prettier'] } });
  execution.hooks.push({ recipe: 'fake-format', scope: 'role:writer', params: { formatter: ['prettier'] } });
  const p = computePlan(dir, [planning, execution], fakeDeps());
  assert.equal(p.ok, true, JSON.stringify(p.issues));
  assert.equal(p.entries.filter((e) => e.path === SCRIPT).length, 1);
  assert.equal(p.entries.filter((e) => e.path === GUARD).length, 1);
  assert.deepEqual(p.entries.slice(0, 2).map((e) => [e.path, e.owner]), [[GUARD, 'project'], [SCRIPT, 'project']]);
  const rec = plannedProjectRecord(p);
  assert.deepEqual(rec.scriptUsers, { [SCRIPT]: ['blog', 'blog-plan'] });
  assert.deepEqual(rec.files.map((/** @type {{ path: string }} */ f) => f.path), [GUARD, SCRIPT, WORK_IGNORE]);
  removeTempProject(dir);
});

test('a script only one harness of the pair uses lists only that harness', () => {
  const dir = makeTempProject({ '.prettierrc': '{}\n' });
  const [planning, execution] = loadBlogPair();
  execution.hooks.push({ recipe: 'fake-format', scope: 'role:writer', params: { formatter: ['prettier'] } });
  const p = computePlan(dir, [planning, execution], fakeDeps());
  assert.equal(p.ok, true, JSON.stringify(p.issues));
  assert.deepEqual(plannedProjectRecord(p).scriptUsers, { [SCRIPT]: ['blog'] });
  // The script comes with the execution harness's files, after the planning harness's (and its .work/.gitignore).
  assert.equal(p.entries.findIndex((e) => e.path === SCRIPT), 1 + BLOG_PLAN_FILES.length + 1);
  removeTempProject(dir);
});

test('one blueprint with a link is LINK_TARGET_NOT_IN_PLAN at each link, and nothing is rendered', () => {
  const dir = makeTempProject({});
  const [planning, execution] = loadBlogPair();
  const e = computePlan(dir, execution, deps());
  assert.deepEqual([e.ok, e.entries, e.digest], [false, [], '']);
  assert.deepEqual(e.issues, [{
    level: 'error', code: 'LINK_TARGET_NOT_IN_PLAN', path: 'links.planFrom',
    message: "'links.planFrom' links to 'blog-plan', but links can only point to the other harness of the same install. Install the pair together with two blueprint files (one planning, one execution), or remove the link.",
  }]);
  planning.links = { feeds: ['blog', 'blog-social'] };
  const p = computePlan(dir, planning, deps());
  assert.deepEqual(codePaths(p), [['error', 'LINK_TARGET_NOT_IN_PLAN', 'links.feeds[0]'], ['error', 'LINK_TARGET_NOT_IN_PLAN', 'links.feeds[1]']]);
  assert.deepEqual(p.entries, []);
  // An empty or null links value is no link.
  for (const links of [{}, null]) assert.equal(computePlan(dir, { ...execution, links }, deps()).ok, true, JSON.stringify(links));
  removeTempProject(dir);
});

test('PAIR_INVALID: not one planning and one execution blueprint', () => {
  const dir = makeTempProject({});
  const [planning, execution] = loadBlogPair();
  const twoExec = computePlan(dir, [bp, { ...execution, links: null }], deps());
  assert.deepEqual([twoExec.ok, twoExec.entries, twoExec.digest], [false, [], '']);
  assert.deepEqual(twoExec.issues.filter((i) => i.code === 'PAIR_INVALID'), [{
    level: 'error', code: 'PAIR_INVALID',
    message: "Two blueprints are installed together only as a linked pair of one planning and one execution blueprint, but 'feature' and 'blog' are both execution blueprints. Install them one at a time, or make one of them the other kind.",
  }]);
  const otherPlan = { ...loadPlanningBlueprint(), name: 'news-plan', outputsDir: 'docs/news-plan' };
  const twoPlans = computePlan(dir, [{ ...planning, links: null }, otherPlan], deps());
  assert.deepEqual(codePaths(twoPlans), [['error', 'PAIR_INVALID', undefined]]);
  assert.match(twoPlans.issues[0].message, /are both planning blueprints/);
  removeTempProject(dir);
});

test('PAIR_INVALID: the two blueprints must link each other', () => {
  const dir = makeTempProject({});
  const [planning, execution] = loadBlogPair();
  const noFeeds = computePlan(dir, [{ ...planning, links: null }, execution], deps());
  assert.deepEqual(noFeeds.issues, [{
    level: 'error', code: 'PAIR_INVALID', path: '[blog-plan] links.feeds',
    message: "'blog-plan' and 'blog' are installed together as a linked pair, so the planning blueprint must name the execution harness: add \"blog\" to links.feeds of 'blog-plan'.",
  }]);
  const noPlanFrom = computePlan(dir, [planning, { ...execution, links: {} }], deps());
  assert.deepEqual(noPlanFrom.issues, [{
    level: 'error', code: 'PAIR_INVALID', path: '[blog] links.planFrom',
    message: "'blog-plan' and 'blog' are installed together as a linked pair, so the execution blueprint must name the planning harness: set links.planFrom of 'blog' to \"blog-plan\".",
  }]);
  const neither = computePlan(dir, [{ ...planning, links: null }, { ...execution, links: null }], deps());
  assert.deepEqual(codePaths(neither), [['error', 'PAIR_INVALID', '[blog-plan] links.feeds'], ['error', 'PAIR_INVALID', '[blog] links.planFrom']]);
  assert.deepEqual(neither.entries, []);
  removeTempProject(dir);
});

test('LINK_TARGET_NOT_IN_PLAN in a pair: a link that does not name the other blueprint', () => {
  const dir = makeTempProject({});
  const [planning, execution] = loadBlogPair();
  // planFrom names another harness: one issue at the link (it is also why the pair is not linked both ways).
  const wrongPlanFrom = computePlan(dir, [planning, { ...execution, links: { planFrom: 'news-plan' } }], deps());
  assert.deepEqual(wrongPlanFrom.issues, [{
    level: 'error', code: 'LINK_TARGET_NOT_IN_PLAN', path: '[blog] links.planFrom',
    message: "'links.planFrom' of 'blog' links to 'news-plan', but links can only point to the other harness of the same install, 'blog-plan'. Name 'blog-plan' there, or remove the link.",
  }]);
  // An extra feeds item is not in the plan; a feeds list without the other blueprint also misses the pair link.
  const extra = computePlan(dir, [{ ...planning, links: { feeds: ['blog', 'blog-social'] } }, execution], deps());
  assert.deepEqual(codePaths(extra), [['error', 'LINK_TARGET_NOT_IN_PLAN', '[blog-plan] links.feeds[1]']]);
  const wrong = computePlan(dir, [{ ...planning, links: { feeds: ['blog-social'] } }, execution], deps());
  assert.deepEqual(codePaths(wrong), [['error', 'LINK_TARGET_NOT_IN_PLAN', '[blog-plan] links.feeds[0]'], ['error', 'PAIR_INVALID', '[blog-plan] links.feeds']]);
  removeTempProject(dir);
});

test('PAIR_INVALID: the same name, or a different projectBaseline', () => {
  const dir = makeTempProject({});
  const [planning, execution] = loadBlogPair();
  const same = computePlan(dir, [{ ...planning, name: 'blog', links: null }, { ...execution, links: null }], deps());
  assert.deepEqual(codePaths(same), [['error', 'PAIR_INVALID', undefined]]);
  assert.equal(same.issues[0].message, "Both blueprints are named 'blog'. The two harnesses of a pair need different names, such as '<domain>-plan' for the planning harness and '<domain>' for the execution harness.");
  for (const baseline of [{ envProtection: false, envExceptions: [] }, { envProtection: true, envExceptions: [] }, { envProtection: true, envExceptions: ['.env.example', '.env.sample'] }]) {
    const p = computePlan(dir, [planning, { ...execution, projectBaseline: baseline }], deps());
    assert.deepEqual(p.issues, [{
      level: 'error', code: 'PAIR_INVALID',
      message: "'blog-plan' and 'blog' have different projectBaseline values. The .env protection is shared by the whole project, so give both blueprints the same projectBaseline.",
    }], JSON.stringify(baseline));
    assert.deepEqual(p.entries, []);
  }
  removeTempProject(dir);
});

test('PAIR_INVALID: output folders that are the same or nested, compared by path segments', () => {
  const dir = makeTempProject({});
  const [planning, execution] = loadBlogPair();
  /** @type {Array<[string, string, boolean]>} [outputsDir, workDir, overlap] */
  const cases = [
    ['docs/blog-plan', 'docs/blog-plan', true],
    ['docs/blog-plan', 'docs/blog-plan/work', true],
    ['docs', 'docs/blog', true],
    ['./docs/blog-plan/', 'docs//blog-plan', true],
    ['Docs/Blog-Plan', 'docs/blog-plan/x', true],
    ['docs/blog', 'docs/blog-plan', false],
    ['docs/blog-plan', 'work/blog', false],
  ];
  for (const [outputsDir, workDir, overlap] of cases) {
    const p = computePlan(dir, [{ ...planning, outputsDir }, { ...execution, workDir }], deps());
    if (!overlap) { assert.equal(p.ok, true, `${outputsDir} ${workDir}: ${JSON.stringify(p.issues)}`); continue; }
    assert.deepEqual(p.issues, [{
      level: 'error', code: 'PAIR_INVALID',
      message: `The output folders of the pair overlap: '${outputsDir}' (outputsDir of 'blog-plan') and '${workDir}' (workDir of 'blog'). Give each harness its own folder, neither inside the other, such as .work/plan for the planning harness and .work/sdd for the execution harness.`,
    }], `${outputsDir} ${workDir}`);
  }
  removeTempProject(dir);
});

test('NAME_COLLISION across the pair: an agent both harnesses would install, reported once at its file', () => {
  const dir = makeTempProject({});
  const [planning, execution] = loadBlogPair();
  // blog-plan + role "writer" and blog + role "plan-writer" both give the agent blog-plan-writer (and its playbook).
  planning.roles[2].id = 'writer';
  planning.flow[2].role = 'writer';
  planning.hooks[2].scope = 'role:writer';
  execution.roles[0].id = 'plan-writer';
  for (const f of execution.flow) if (f.role === 'writer') f.role = 'plan-writer';
  execution.hooks[0].scope = 'role:plan-writer';
  const p = computePlan(dir, [planning, execution], deps());
  assert.deepEqual([p.ok, p.entries, p.digest], [false, [], '']);
  assert.deepEqual(p.issues, [{
    level: 'error', code: 'NAME_COLLISION', path: '.claude/agents/blog-plan-writer.md',
    message: "Both harnesses of this pair would install an agent named 'blog-plan-writer' (role 'writer' of 'blog-plan' and role 'plan-writer' of 'blog'). Change one of the role ids or a harness name.",
  }]);
  removeTempProject(dir);
});

test('in a pair, blueprint issue paths carry the blueprint label; file paths do not', () => {
  const dir = makeTempProject({});
  const [planning, execution] = loadBlogPair();
  execution.roles[0].tools = ['Read', 'Write', 'Bash', 'Frobnicate'];
  planning.interview = [];
  const broken = computePlan(dir, [planning, execution], deps());
  assert.deepEqual(codePaths(broken), [
    ['error', 'BP_INTERVIEW_INVALID', '[blog-plan] interview'],
    ['warning', 'BP_TOOL_UNKNOWN', '[blog] roles[0].tools'],
  ]);
  assert.deepEqual(broken.entries, []);
  // A name that is not a non-empty string is labelled by position; a path-less issue gets the label as its path.
  const unnamed = computePlan(dir, [{ ...planning, name: 7 }, null], deps());
  assert.deepEqual(unnamed.issues.filter((i) => i.code === 'BP_NAME_INVALID' || i.code === 'BP_NOT_OBJECT').map((i) => [i.code, i.path]), [
    ['BP_NAME_INVALID', '[blueprint 1] name'], ['BP_NOT_OBJECT', '[blueprint 2]'],
  ]);
  // Once the pair plans, file issues keep their plain paths.
  const p = computePlan(dir, [loadBlogPair()[0], execution], deps());
  assert.equal(p.ok, true, JSON.stringify(p.issues));
  assert.deepEqual(codePaths(p), [
    ['warning', 'BP_TOOL_UNKNOWN', '[blog] roles[0].tools'],
    ['warning', 'AGENT_TOOL_BASH', '.claude/agents/blog-writer.md'],
    ['warning', 'AGENT_TOOL_UNKNOWN', '.claude/agents/blog-writer.md'],
  ]);
  removeTempProject(dir);
});

test('in a pair, CONVENTIONS_EVIDENCE_MISSING carries the label of its blueprint', () => {
  const dir = makeTempProject({});
  const [planning, execution] = loadBlogPair();
  execution.conventions = {
    analyzedAt: '2026-12-09', commit: null, roles: ['editor'],
    sections: [{ title: 'Style', rules: [{ text: 'Posts use sentence-case headings.', evidence: ['posts/a.md:3'], confidence: 'high' }] }],
  };
  const p = computePlan(dir, [planning, execution], deps());
  assert.deepEqual(codePaths(p), [['error', 'CONVENTIONS_EVIDENCE_MISSING', '[blog] conventions.sections[0].rules[0].evidence[0]']]);
  // Unlike the link checks, missing evidence does not stop the rendering (the preview shows everything at once).
  assert.ok(p.entries.length > 0);
  removeTempProject(dir);
});

test('in a pair, the disk checks run for both harnesses and name the harness', () => {
  const dir = makeTempProject({
    '.claude/commands/blog.md': 'mine\n',
    '.claude/agents/mine.md': '---\nname: blog-plan-reviewer\ndescription: mine\n---\nbody\n',
    '.claude/harness-kit/blog.json': '{"old":true}',
  });
  const homeDir = makeTempProject({ '.claude/skills/blog-plan/SKILL.md': '---\nname: blog-plan\ndescription: mine\n---\nx\n' });
  const p = computePlan(dir, loadBlogPair(), deps({ homeDir }));
  assert.equal(p.ok, false);
  // The stand-in record of 'blog' is not a valid record, so it is also a RECORD_PARSE warning.
  assert.deepEqual(codePaths(p), [
    ['warning', 'RECORD_PARSE', '.claude/harness-kit/blog.json'],
    ['error', 'ENTRY_SHADOWED', join(homeDir, '.claude', 'skills', 'blog-plan', 'SKILL.md')],
    ['error', 'NAME_COLLISION', '.claude/agents/mine.md'],
    ['error', 'NAME_COLLISION', '.claude/commands/blog.md'],
  ]);
  assert.match(p.issues[1].message, /would shadow the 'blog-plan' harness\. Change the harness name\.$/);
  assert.equal(p.issues[2].message, "The agent file .claude/agents/mine.md is already named 'blog-plan-reviewer', the same name as an agent the 'blog-plan' harness would install. Change the harness name or the role id.");
  assert.match(p.issues[3].message, /and the 'blog' harness would install a skill with the same name/);
  assert.equal(entryOf(p, '.claude/harness-kit/blog.json')?.status, 'conflict');
  assert.equal(entryOf(p, '.claude/harness-kit/blog-plan.json')?.status, 'new');
  removeTempProject(dir); removeTempProject(homeDir);
});

test('a plan input of zero or three blueprints is PAIR_INVALID, not a crash', () => {
  const dir = makeTempProject({});
  for (const input of [[], [...loadBlogPair(), bp]]) {
    const p = computePlan(dir, input, deps());
    assert.deepEqual([p.ok, p.entries, p.digest], [false, [], '']);
    assert.deepEqual(codePaths(p), [['error', 'PAIR_INVALID', undefined]]);
    assert.match(p.issues[0].message, new RegExp(`one blueprint, or two that form a linked planning and execution pair \\(got ${input.length}\\)`));
  }
  removeTempProject(dir);
});
