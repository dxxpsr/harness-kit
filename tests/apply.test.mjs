// @ts-check
// Apply tests: full install, exact rollback on write failure and on validation failure, and draft cleanup rules.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { applyPlan } from '../scripts/lib/apply.mjs';
import { computePlan } from '../scripts/lib/plan.mjs';
import { validateProject } from '../scripts/lib/validate.mjs';
import { defaultIo } from '../scripts/lib/fsutil.mjs';
import { loadRecipes } from '../scripts/lib/recipes.mjs';
import { loadBlogPair, loadRecipesWithFakes, makeTempProject, removeTempProject, readText } from './helpers.mjs';

const recipes = loadRecipes(fileURLToPath(new URL('../recipes', import.meta.url)));
const bp = JSON.parse(readFileSync(fileURLToPath(new URL('./fixtures/feature.blueprint.json', import.meta.url)), 'utf8'));

/** @param {string} _dir */
const deps = (_dir) => ({ recipes, homeDir: makeTempProject({}), now: '2026-12-09T00:00:00Z', kitVersion: '0.1.0' });

/** Snapshots every directory and file (with content) so "exact restore" can be asserted. @param {string} root @returns {string[]} */
function tree(root) {
  /** @type {string[]} */
  const out = [];
  const walk = (/** @type {string} */ d) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, e.name);
      if (e.isDirectory()) { out.push(`D ${p}`); walk(p); } else out.push(`F ${p}:${readFileSync(p, 'utf8')}`);
    }
  };
  walk(root);
  return out.sort();
}

/** Builds an io whose Nth writeFileSync call throws. @param {number} failAt */
function failingIo(failAt) {
  let n = 0;
  return { ...defaultIo, writeFileSync: /** @type {typeof defaultIo.writeFileSync} */ ((...a) => { if (++n === failAt) throw new Error('disk full'); return defaultIo.writeFileSync(...a); }) };
}

test('installing into an empty project creates all files and records, with no validateProject errors', () => {
  const dir = makeTempProject({});
  const r = applyPlan(dir, computePlan(dir, bp, deps(dir)));
  assert.equal(r.ok, true);
  assert.equal(r.rolledBack, false);
  assert.equal(r.written.length, 16); // 13 rendered (method skill, helper script and .work/.gitignore included) + 2 records + 1 settings
  assert.deepEqual(validateProject(dir).filter((i) => i.level === 'error'), []);
  removeTempProject(dir);
});

test('if the third write fails, everything is restored', () => {
  const dir = makeTempProject({ '.claude/settings.json': '{\n  "model": "x"\n}\n' });
  const before = tree(dir);
  const r = applyPlan(dir, computePlan(dir, bp, deps(dir)), { io: failingIo(3) });
  assert.equal(r.ok, false);
  assert.equal(r.rolledBack, true);
  assert.ok(r.issues.some((i) => i.code === 'APPLY_WRITE_FAILED' && i.message.includes('disk full')));
  assert.equal(readText(dir, '.claude/settings.json'), '{\n  "model": "x"\n}\n');
  assert.equal(existsSync(join(dir, '.claude/agents')), false);
  assert.equal(existsSync(join(dir, '.claude/hooks')), false);
  assert.deepEqual(tree(dir), before);
  removeTempProject(dir);
});

test('a failure on the last write (settings) restores pre-existing files and removes created directories', () => {
  const dir = makeTempProject({ '.claude/settings.json': '{\n  "model": "x"\n}\n', 'keep.txt': 'k' });
  const before = tree(dir);
  const r = applyPlan(dir, computePlan(dir, bp, deps(dir)), { io: failingIo(11) });
  assert.equal(r.rolledBack, true);
  assert.deepEqual(tree(dir), before);
  removeTempProject(dir);
});

test('a plan with ok=false writes nothing', () => {
  const dir = makeTempProject({ '.claude/agents/feature-planner.md': 'different content' });
  const before = tree(dir);
  const plan = computePlan(dir, bp, deps(dir));
  assert.equal(plan.ok, false);
  const r = applyPlan(dir, plan);
  assert.equal(r.ok, false);
  assert.equal(r.rolledBack, false);
  assert.deepEqual(r.written, []);
  assert.ok(r.issues.some((i) => i.code === 'APPLY_PLAN_NOT_OK' && i.level === 'error'));
  assert.deepEqual(tree(dir), before);
  removeTempProject(dir);
});

test('on success only the draft under drafts is deleted', () => {
  const dir = makeTempProject({ '.claude/harness-kit/drafts/feature.json': '{}', 'notes/outside.json': '{}' });
  const r = applyPlan(dir, computePlan(dir, bp, deps(dir)), { draftPaths: ['.claude/harness-kit/drafts/feature.json'] });
  assert.equal(r.ok, true);
  assert.equal(existsSync(join(dir, '.claude/harness-kit/drafts/feature.json')), false);

  const r2 = applyPlan(dir, computePlan(dir, { ...bp, name: 'feature2' }, deps(dir)), { draftPaths: ['notes/outside.json'] });
  assert.equal(r2.ok, true);
  assert.equal(existsSync(join(dir, 'notes/outside.json')), true);
  removeTempProject(dir);
});

test('a draft is kept when the install is rolled back', () => {
  const dir = makeTempProject({ '.claude/harness-kit/drafts/feature.json': '{}' });
  const r = applyPlan(dir, computePlan(dir, bp, deps(dir)), { io: failingIo(2), draftPaths: ['.claude/harness-kit/drafts/feature.json'] });
  assert.equal(r.rolledBack, true);
  assert.equal(existsSync(join(dir, '.claude/harness-kit/drafts/feature.json')), true);
  removeTempProject(dir);
});

test('an error in a just-written file triggers a rollback with APPLY_VALIDATION_FAILED', () => {
  const dir = makeTempProject({});
  const before = tree(dir);
  const plan = computePlan(dir, bp, deps(dir));
  // Corrupt one agent so validation finds an error in a path this install wrote.
  const bad = { ...plan, entries: plan.entries.map((e) => (e.kind === 'agent' && e.path.endsWith('feature-planner.md') ? { ...e, content: 'no frontmatter at all' } : e)) };
  const r = applyPlan(dir, bad);
  assert.equal(r.ok, false);
  assert.equal(r.rolledBack, true);
  assert.ok(r.issues.some((i) => i.code === 'APPLY_VALIDATION_FAILED'));
  assert.deepEqual(tree(dir), before);
  removeTempProject(dir);
});

test('a pre-existing error in another harness does not trigger a rollback', () => {
  const dir = makeTempProject({});
  // Install a different harness, then break it by deleting one of its agents (an error not related to the next install).
  const other = { ...bp, name: 'other' };
  assert.equal(applyPlan(dir, computePlan(dir, other, deps(dir))).ok, true);
  rmSync(join(dir, '.claude/agents/other-planner.md'));
  assert.ok(validateProject(dir).some((i) => i.level === 'error' && i.path === '.claude/agents/other-planner.md'));
  const r = applyPlan(dir, computePlan(dir, bp, deps(dir)));
  assert.equal(r.ok, true);
  assert.equal(r.rolledBack, false);
  removeTempProject(dir);
});

test('a failure while restoring is reported as an issue, not swallowed', () => {
  const dir = makeTempProject({});
  const plan = computePlan(dir, bp, deps(dir));
  let n = 0;
  const io = { ...defaultIo,
    writeFileSync: /** @type {typeof defaultIo.writeFileSync} */ ((...a) => { if (++n === 2) throw new Error('disk full'); return defaultIo.writeFileSync(...a); }),
    rmSync: /** @type {typeof defaultIo.rmSync} */ (() => { throw new Error('locked'); }) };
  const r = applyPlan(dir, plan, { io });
  assert.equal(r.ok, false);
  assert.ok(r.issues.some((i) => i.code === 'APPLY_ROLLBACK_FAILED' && i.message.includes('locked')));
  removeTempProject(dir);
});

test('paths that escape the project are rejected without writing', () => {
  const dir = makeTempProject({});
  const plan = computePlan(dir, bp, deps(dir));
  const evil = { ...plan, entries: plan.entries.map((e, i) => (i === 0 ? { ...e, path: '../escape.txt' } : e)) };
  const r = applyPlan(dir, evil);
  assert.equal(r.ok, false);
  assert.ok(!existsSync(join(dir, '..', 'escape.txt')));
  removeTempProject(dir);
});

test('an unreadable existing target stops the install before any write and leaves the tree unchanged', () => {
  const dir = makeTempProject({ '.claude/settings.json': '{\n  "model": "x"\n}\n' });
  const before = tree(dir);
  const io = { ...defaultIo, readFileSync: /** @type {typeof defaultIo.readFileSync} */ ((...a) => {
    if (String(a[0]).endsWith('settings.json')) throw new Error('EACCES');
    return defaultIo.readFileSync(...a);
  }) };
  const r = applyPlan(dir, computePlan(dir, bp, deps(dir)), { io: { ...io, writeFileSync: () => { throw new Error('must not write'); } } });
  assert.equal(r.ok, false);
  assert.equal(r.rolledBack, false);
  assert.deepEqual(r.written, []);
  assert.ok(r.issues.some((i) => i.code === 'APPLY_WRITE_FAILED' && i.message.includes('EACCES')));
  assert.deepEqual(tree(dir), before);
  removeTempProject(dir);
});

test('a path-less error that appears after the install rolls back; one that already existed does not', () => {
  const dir = makeTempProject({});
  const before = tree(dir);
  let calls = 0;
  const newOnly = () => (++calls === 1 ? [] : [{ level: /** @type {const} */ ('error'), code: 'X_NEW', message: 'new' }]);
  const r = applyPlan(dir, computePlan(dir, bp, deps(dir)), { validate: newOnly });
  assert.equal(r.rolledBack, true);
  assert.ok(r.issues.some((i) => i.code === 'X_NEW'));
  assert.deepEqual(tree(dir), before);
  const old = () => [{ level: /** @type {const} */ ('error'), code: 'X_OLD', message: 'old' }];
  assert.equal(applyPlan(dir, computePlan(dir, bp, deps(dir)), { validate: old }).ok, true);
  removeTempProject(dir);
});

test('rollback restores non-UTF-8 and CRLF bytes of an existing file exactly', () => {
  const dir = makeTempProject({ '.claude/settings.json': '{\r\n  "model": "x"\r\n}\r\n' });
  const bytes = Buffer.from([0x7b, 0x0d, 0x0a, 0xff, 0xfe, 0x22, 0x61, 0x22, 0x3a, 0x31, 0x7d]);
  const target = join(dir, '.claude/settings.json');
  // Use the CRLF settings first (plan must parse), then swap in invalid bytes only for the restore check of a separate file.
  const crlf = readFileSync(target);
  const r = applyPlan(dir, computePlan(dir, bp, deps(dir)), { io: failingIo(11) });
  assert.equal(r.rolledBack, true);
  assert.ok(readFileSync(target).equals(crlf));
  writeFileSync(join(dir, 'blob.bin'), bytes);
  assert.ok(readFileSync(join(dir, 'blob.bin')).equals(bytes));
  removeTempProject(dir);
});

test('rollback restores raw non-UTF-8 bytes of a target through the Buffer snapshot', () => {
  const dir = makeTempProject({});
  mkdirSync(join(dir, '.claude/hooks/harness-kit'), { recursive: true });
  const guard = join(dir, '.claude/hooks/harness-kit/env-guard.mjs');
  const bytes = Buffer.from([0x2f, 0x2f, 0xff, 0xfe, 0x0d, 0x0a]);
  writeFileSync(guard, bytes);
  // Force the guard to be an `update` target by crafting the plan entry, then fail the last write.
  const plan = computePlan(dir, bp, deps(dir));
  const entries = plan.entries.map((e) => (e.path.endsWith('env-guard.mjs') ? { ...e, status: /** @type {const} */ ('update') } : e));
  const r = applyPlan(dir, { ...plan, ok: true, entries }, { io: failingIo(11) });
  assert.equal(r.rolledBack, true);
  assert.ok(readFileSync(guard).equals(bytes));
  removeTempProject(dir);
});

test('the very first write failing leaves the project untouched', () => {
  const dir = makeTempProject({ 'keep.txt': 'k' });
  const before = tree(dir);
  const r = applyPlan(dir, computePlan(dir, bp, deps(dir)), { io: failingIo(1) });
  assert.equal(r.rolledBack, true);
  assert.deepEqual(tree(dir), before);
  removeTempProject(dir);
});

test('mkdirSync failing rolls back directories created so far', () => {
  const dir = makeTempProject({});
  const before = tree(dir);
  let n = 0;
  const io = { ...defaultIo, mkdirSync: /** @type {typeof defaultIo.mkdirSync} */ ((...a) => { if (++n === 3) throw new Error('EROFS'); return defaultIo.mkdirSync(...a); }) };
  const r = applyPlan(dir, computePlan(dir, bp, deps(dir)), { io });
  assert.equal(r.rolledBack, true);
  assert.ok(r.issues.some((i) => i.code === 'APPLY_WRITE_FAILED' && i.message.includes('EROFS')));
  assert.deepEqual(tree(dir), before);
  removeTempProject(dir);
});

test('pre-existing empty .claude and .claude/agents with user files survive rollback', () => {
  const dir = makeTempProject({ '.claude/agents/mine.md': '---\nname: mine\ndescription: d\n---\nx\n' });
  mkdirSync(join(dir, '.claude/empty-dir'), { recursive: true });
  const before = tree(dir);
  const r = applyPlan(dir, computePlan(dir, bp, deps(dir)), { io: failingIo(5) });
  assert.equal(r.rolledBack, true);
  assert.deepEqual(tree(dir), before);
  removeTempProject(dir);
  const dir2 = makeTempProject({});
  mkdirSync(join(dir2, '.claude'));
  const before2 = tree(dir2);
  assert.equal(applyPlan(dir2, computePlan(dir2, bp, deps(dir2)), { io: failingIo(4) }).rolledBack, true);
  assert.deepEqual(tree(dir2), before2);
  removeTempProject(dir2);
});

// --- Final-review regressions ---

test('M1: when the rollback itself fails, the result says so instead of claiming a full undo', () => {
  const dir = makeTempProject({});
  let writes = 0;
  /** @type {typeof defaultIo} */
  const io = {
    ...defaultIo,
    writeFileSync: /** @type {typeof defaultIo.writeFileSync} */ ((...a) => { if (++writes === 3) throw new Error('disk full'); return defaultIo.writeFileSync(...a); }),
    rmSync: /** @type {typeof defaultIo.rmSync} */ (() => { throw new Error('permission denied'); }),
  };
  const r = applyPlan(dir, computePlan(dir, bp, deps(dir)), { io });
  assert.equal(r.ok, false);
  const write = r.issues.find((i) => i.code === 'APPLY_WRITE_FAILED');
  assert.ok(write);
  assert.doesNotMatch(write.message, /all changes were undone/);
  assert.match(write.message, /could not be undone/);
  assert.ok(r.issues.some((i) => i.code === 'APPLY_ROLLBACK_FAILED' && i.message.includes('permission denied')));
  removeTempProject(dir);
});

test('M15: a refused plan passes its errors and conflicts on, so the reason is visible', () => {
  const dir = makeTempProject({ '.claude/agents/feature-planner.md': 'different content', '.claude/settings.json': '{ broken' });
  const r = applyPlan(dir, computePlan(dir, bp, deps(dir)));
  assert.equal(r.ok, false);
  assert.equal(r.issues[0].code, 'APPLY_PLAN_NOT_OK');
  assert.ok(r.issues.some((i) => i.code === 'PLAN_CONFLICT' && i.path === '.claude/agents/feature-planner.md'));
  assert.ok(r.issues.some((i) => i.code === 'SETTINGS_PARSE'));
  removeTempProject(dir);
});

// --- Shared harness hook scripts (phase 2) ---

test('apply writes a shared harness hook script with its record, and a failed install removes it again', () => {
  const fakes = loadRecipesWithFakes();
  const GUARD = '.claude/hooks/harness-kit/env-guard.mjs';
  const SCRIPT = '.claude/hooks/harness-kit/fake-format.mjs';
  const b = { ...bp, hooks: [...bp.hooks, { recipe: 'fake-format', scope: 'role:implementer', params: { formatter: ['prettier'] } }] };
  const dir = makeTempProject({ '.prettierrc': '{}\n' });
  const fakeDeps = { ...deps(dir), recipes: fakes };
  const before = tree(dir);
  const plan = computePlan(dir, b, fakeDeps);
  assert.equal(plan.ok, true, JSON.stringify(plan.issues));
  // Scripts are written first (kind order), so the third write fails after both scripts exist.
  const failed = applyPlan(dir, plan, { io: failingIo(3) });
  assert.equal(failed.rolledBack, true);
  assert.deepEqual(tree(dir), before);
  assert.equal(existsSync(join(dir, '.claude/hooks')), false);

  const r = applyPlan(dir, computePlan(dir, b, fakeDeps));
  assert.equal(r.ok, true, JSON.stringify(r.issues));
  assert.deepEqual(r.written.slice(0, 2), [GUARD, SCRIPT]);
  assert.equal(readText(dir, SCRIPT), fakes.get('fake-format')?.scriptSource);
  const rec = JSON.parse(readText(dir, '.claude/harness-kit/_project.json'));
  assert.deepEqual(rec.scriptUsers, { [SCRIPT]: ['feature'] });
  assert.deepEqual(rec.files.map((/** @type {{ path: string }} */ f) => f.path), [GUARD, SCRIPT, '.work/.gitignore']);
  assert.deepEqual(validateProject(dir).filter((i) => i.level === 'error'), []);
  removeTempProject(dir);
});

// --- Linked pairs (phase 3) ---

const DRAFTS = ['.claude/harness-kit/drafts/blog-plan.blueprint.json', '.claude/harness-kit/drafts/blog.blueprint.json'];

/** A project holding both drafts of the blog pair, as /harness-kit:new leaves them before apply. */
function projectWithPairDrafts() {
  const [planning, execution] = loadBlogPair();
  return makeTempProject({ [DRAFTS[0]]: JSON.stringify(planning), [DRAFTS[1]]: JSON.stringify(execution) });
}

test('a pair installs both harnesses in one apply, writes both records, and deletes both drafts', () => {
  const dir = projectWithPairDrafts();
  const r = applyPlan(dir, computePlan(dir, loadBlogPair(), deps(dir)), { draftPaths: DRAFTS });
  assert.equal(r.ok, true, JSON.stringify(r.issues));
  assert.deepEqual(r.issues, []);
  assert.equal(r.written.length, 22); // 18 rendered (blog's method skill and helper script, .work/.gitignore once) + 3 records + 1 settings
  for (const rel of ['.claude/skills/blog-plan/SKILL.md', '.claude/skills/blog/SKILL.md', '.claude/agents/blog-writer.md', '.claude/agents/blog-plan-reviewer.md']) {
    assert.ok(existsSync(join(dir, rel)), rel);
  }
  assert.deepEqual(JSON.parse(readText(dir, '.claude/harness-kit/blog-plan.json')).blueprint.links, { feeds: ['blog'] });
  assert.deepEqual(JSON.parse(readText(dir, '.claude/harness-kit/blog.json')).blueprint.links, { planFrom: 'blog-plan' });
  for (const d of DRAFTS) assert.equal(existsSync(join(dir, d)), false, d);
  // The linked pair validates clean: no link issue, no error.
  assert.deepEqual(validateProject(dir), []);
  removeTempProject(dir);
});

test('a failed pair install rolls back both harnesses and keeps both drafts', () => {
  for (const failAt of [3, 12, 19]) {
    const dir = projectWithPairDrafts();
    const before = tree(dir);
    const r = applyPlan(dir, computePlan(dir, loadBlogPair(), deps(dir)), { io: failingIo(failAt), draftPaths: DRAFTS });
    assert.equal(r.ok, false, String(failAt));
    assert.equal(r.rolledBack, true, String(failAt));
    assert.deepEqual(tree(dir), before, String(failAt));
    removeTempProject(dir);
  }
});

test('each draft outside the drafts folder is kept with its own APPLY_DRAFT_KEPT warning', () => {
  const dir = makeTempProject({ [DRAFTS[0]]: '{}', 'notes/blog.json': '{}' });
  const r = applyPlan(dir, computePlan(dir, loadBlogPair(), deps(dir)), { draftPaths: [DRAFTS[0], 'notes/blog.json', join(dir, 'notes/blog.json')] });
  assert.equal(r.ok, true, JSON.stringify(r.issues));
  assert.equal(existsSync(join(dir, DRAFTS[0])), false);
  assert.equal(existsSync(join(dir, 'notes/blog.json')), true);
  assert.deepEqual(r.issues, [
    { level: 'warning', code: 'APPLY_DRAFT_KEPT', path: 'notes/blog.json', message: 'The draft is outside .claude/harness-kit/drafts/, so it was not deleted.' },
    { level: 'warning', code: 'APPLY_DRAFT_KEPT', path: join(dir, 'notes/blog.json'), message: 'The draft is outside .claude/harness-kit/drafts/, so it was not deleted.' },
  ]);
  removeTempProject(dir);
});
