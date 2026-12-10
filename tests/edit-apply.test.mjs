// @ts-check
// Apply tests for edit plans: backups (content, backup.json, .gitignore, stamp collisions), deletions with their empty
// folders, the disk check, and the full rollback after a failed write, a failed deletion or a failed validation
// (replaced and deleted files restored, the backup folder removed).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync, writeFileSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { computePlan } from '../scripts/lib/plan.mjs';
import { applyPlan, backupPathOf, backupStamp } from '../scripts/lib/apply.mjs';
import { validateProject } from '../scripts/lib/validate.mjs';
import { defaultIo, hashContent } from '../scripts/lib/fsutil.mjs';
import { loadRecipes } from '../scripts/lib/recipes.mjs';
import { loadFeatureBlueprint, makeTempProject, readText, removeTempProject, withRole, withoutRole } from './helpers.mjs';

/** @typedef {import('../scripts/lib/types.mjs').Blueprint} Blueprint */

const recipes = loadRecipes(fileURLToPath(new URL('../recipes', import.meta.url)));
const home = makeTempProject({});
const INSTALLED_AT = '2026-12-09T00:00:00Z';
const EDITED_AT = '2026-12-10T08:30:05.123Z';
const STAMP = '20261210-083005';
const BACKUPS = '.claude/harness-kit/backups';
const PLANNER = '.claude/agents/feature-planner.md';
const TESTER = '.claude/agents/feature-tester.md';
const TESTER_PLAYBOOK = '.claude/skills/feature-tester-playbook/SKILL.md';
const ENTRY = '.claude/skills/feature/SKILL.md';
const RECORD = '.claude/harness-kit/feature.json';
const PROJECT_RECORD = '.claude/harness-kit/_project.json';
const BASH_CONFIRM = '.claude/hooks/harness-kit/bash-confirm.mjs';

/** @param {Record<string, unknown>} [over] */
const editDeps = (over = {}) => ({ recipes, homeDir: home, now: EDITED_AT, kitVersion: '0.1.0', edit: true, ...over });

/** @param {Blueprint} bp @param {Record<string, string>} [files] @returns {string} */
function installed(bp, files = {}) {
  const dir = makeTempProject(files);
  const plan = computePlan(dir, bp, { recipes, homeDir: home, now: INSTALLED_AT, kitVersion: '0.1.0' });
  assert.equal(applyPlan(dir, plan).ok, true);
  return dir;
}

/** Every directory and file (with content) under root, for exact-restore assertions. @param {string} root @returns {string[]} */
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

/** @param {Blueprint} bp @param {string} id @param {string} text @returns {Blueprint} */
function withRoleBody(bp, id, text) {
  const copy = structuredClone(bp);
  const role = copy.roles.find((r) => r.id === id);
  if (role) role.body += `\n${text}\n`;
  return copy;
}

/** The edit most tests apply: the tester role removed, the planner's body changed. @returns {Blueprint} */
const removeTesterChangePlanner = () => withRoleBody(withoutRole(loadFeatureBlueprint(), 'tester'), 'planner', 'Name the risks too.');

/**
 * An io whose writeFileSync (or rmSync) throws for the first call on a path that ends with `suffix`.
 * @param {'writeFileSync' | 'rmSync'} fn
 * @param {string} suffix
 */
function failingOn(fn, suffix) {
  let failed = false;
  /** @param {unknown} p */
  const hit = (p) => !failed && String(p).endsWith(suffix) && (failed = true);
  if (fn === 'writeFileSync') {
    return { ...defaultIo, writeFileSync: /** @type {typeof defaultIo.writeFileSync} */ ((...a) => { if (hit(a[0])) throw new Error('disk full'); return defaultIo.writeFileSync(...a); }) };
  }
  return { ...defaultIo, rmSync: /** @type {typeof defaultIo.rmSync} */ ((...a) => { if (hit(a[0])) throw new Error('file locked'); return defaultIo.rmSync(...a); }) };
}

test('backupPathOf drops only a leading .claude/', () => {
  assert.equal(backupPathOf('.claude/skills/a/SKILL.md'), 'skills/a/SKILL.md');
  assert.equal(backupPathOf('.claude/settings.json'), 'settings.json');
  assert.equal(backupPathOf('docs/.claude/x.md'), 'docs/.claude/x.md');
});

test('backupStamp is the UTC apply time as YYYYMMDD-HHMMSS', () => {
  assert.equal(backupStamp(EDITED_AT), STAMP);
  assert.equal(backupStamp('2026-01-02T03:04:05+09:00'), '20260101-180405');
  assert.match(backupStamp('not a time'), /^\d{8}-\d{6}$/);
});

test('an edit backs up every replaced and deleted file first, writes backup.json and the .gitignore, then deletes', () => {
  const dir = installed(loadFeatureBlueprint());
  const before = Object.fromEntries([PLANNER, TESTER, TESTER_PLAYBOOK, ENTRY, RECORD].map((p) => [p, readFileSync(join(dir, p))]));
  const plan = computePlan(dir, removeTesterChangePlanner(), editDeps());
  assert.equal(plan.ok, true, JSON.stringify(plan.issues));
  const r = applyPlan(dir, plan, { now: EDITED_AT });
  assert.equal(r.ok, true, JSON.stringify(r.issues));
  const backup = `${BACKUPS}/${STAMP}`;
  assert.equal(r.backupDir, backup);
  assert.deepEqual(r.deleted, [TESTER, TESTER_PLAYBOOK]);
  assert.deepEqual(r.written, [PLANNER, ENTRY, RECORD]);
  // The backup holds the previous bytes at the project paths without the leading .claude/, so no nested
  // .claude/skills folder exists inside it.
  for (const [p, bytes] of Object.entries(before)) assert.ok(readFileSync(join(dir, backup, p.slice('.claude/'.length))).equals(bytes), p);
  assert.equal(existsSync(join(dir, backup, '.claude')), false);
  assert.deepEqual(JSON.parse(readText(dir, `${backup}/backup.json`)), {
    at: EDITED_AT,
    layout: 'Each file is stored in this folder at its project path without the leading .claude/ (for example skills/<name>/SKILL.md).',
    replaced: [PLANNER, ENTRY, RECORD], deleted: [TESTER, TESTER_PLAYBOOK], created: [],
    // The hash of what this apply wrote to each file (restore.test.mjs checks how a restore uses it).
    after: Object.fromEntries([PLANNER, ENTRY, RECORD].map((p) => [p, hashContent(readText(dir, p))])),
  });
  assert.equal(readText(dir, `${BACKUPS}/.gitignore`), '*\n');
  // Deleted: the files, and the skill folder left empty; the agents folder stays.
  assert.equal(existsSync(join(dir, TESTER)), false);
  assert.equal(existsSync(join(dir, '.claude/skills/feature-tester-playbook')), false);
  assert.equal(existsSync(join(dir, '.claude/agents')), true);
  assert.deepEqual(validateProject(dir).filter((i) => i.level === 'error'), []);
  assert.equal(validateProject(dir).some((i) => i.code === 'FILE_MODIFIED'), false);
  removeTempProject(dir);
});

test('backup.json lists created files; a taken stamp gets -2, then -3; an existing .gitignore is kept as it is', () => {
  const dir = installed(loadFeatureBlueprint());
  mkdirSync(join(dir, BACKUPS), { recursive: true });
  writeFileSync(join(dir, `${BACKUPS}/.gitignore`), '# mine\n*\n');
  const first = applyPlan(dir, computePlan(dir, withRole(loadFeatureBlueprint(), 'documenter'), editDeps()), { now: EDITED_AT });
  assert.equal(first.backupDir, `${BACKUPS}/${STAMP}`);
  assert.deepEqual(JSON.parse(readText(dir, `${BACKUPS}/${STAMP}/backup.json`)).created, [
    '.claude/skills/feature-documenter-playbook/SKILL.md', '.claude/agents/feature-documenter.md',
  ]);
  const second = applyPlan(dir, computePlan(dir, withRole(withRole(loadFeatureBlueprint(), 'documenter'), 'translator'), editDeps()), { now: EDITED_AT });
  assert.equal(second.backupDir, `${BACKUPS}/${STAMP}-2`);
  const third = applyPlan(dir, computePlan(dir, loadFeatureBlueprint(), editDeps()), { now: EDITED_AT });
  assert.equal(third.backupDir, `${BACKUPS}/${STAMP}-3`);
  assert.deepEqual(JSON.parse(readText(dir, `${BACKUPS}/${STAMP}-3/backup.json`)).deleted.length, 4);
  assert.equal(readText(dir, `${BACKUPS}/.gitignore`), '# mine\n*\n');
  removeTempProject(dir);
});

test('an edit that changes nothing writes nothing and makes no backup folder', () => {
  const dir = installed(loadFeatureBlueprint());
  const before = tree(dir);
  const r = applyPlan(dir, computePlan(dir, loadFeatureBlueprint(), editDeps()), { now: EDITED_AT });
  assert.deepEqual([r.ok, r.written, r.deleted, r.backupDir], [true, [], [], null]);
  assert.deepEqual(tree(dir), before);
  removeTempProject(dir);
});

test('an override is written as given, recorded with renderedSha256, and validate does not call it modified', () => {
  const dir = installed(loadFeatureBlueprint());
  writeFileSync(join(dir, PLANNER), `${readText(dir, PLANNER)}\nMy own rule.\n`);
  const current = readText(dir, PLANNER);
  const content = `${current}Name the risks too.\n`;
  const bp = withRoleBody(loadFeatureBlueprint(), 'planner', 'Name the risks too.');
  const r = applyPlan(dir, computePlan(dir, { ...bp, overrides: [{ path: PLANNER, baseHash: hashContent(current), content }] }, editDeps()), { now: EDITED_AT });
  assert.equal(r.ok, true, JSON.stringify(r.issues));
  assert.equal(readText(dir, PLANNER), content);
  assert.equal(readText(dir, `${BACKUPS}/${STAMP}/${backupPathOf(PLANNER)}`), current);
  const rec = JSON.parse(readText(dir, RECORD));
  const entry = rec.files.find((/** @type {{ path: string }} */ f) => f.path === PLANNER);
  assert.equal(entry.sha256, hashContent(content));
  assert.match(entry.renderedSha256, /^[0-9a-f]{64}$/);
  assert.deepEqual([rec.createdAt, rec.updatedAt, rec.request], [INSTALLED_AT, EDITED_AT, bp.goal.request]);
  assert.equal('overrides' in rec.blueprint, false);
  assert.equal(validateProject(dir).some((i) => i.code === 'FILE_MODIFIED'), false);
  removeTempProject(dir);
});

test('an unused hook script is deleted to the backup and leaves the project record', () => {
  const withHook = { ...loadFeatureBlueprint(), hooks: [...loadFeatureBlueprint().hooks, { recipe: 'bash-confirm', scope: 'role:implementer', params: {} }] };
  const dir = installed(/** @type {Blueprint} */ (withHook));
  const script = readText(dir, BASH_CONFIRM);
  const r = applyPlan(dir, computePlan(dir, loadFeatureBlueprint(), editDeps()), { now: EDITED_AT });
  assert.equal(r.ok, true, JSON.stringify(r.issues));
  assert.deepEqual(r.deleted, [BASH_CONFIRM]);
  assert.equal(existsSync(join(dir, BASH_CONFIRM)), false);
  // The hook scripts folder stays (env-guard lives there).
  assert.equal(existsSync(join(dir, '.claude/hooks/harness-kit/env-guard.mjs')), true);
  assert.equal(readText(dir, `${BACKUPS}/${STAMP}/${backupPathOf(BASH_CONFIRM)}`), script);
  const project = JSON.parse(readText(dir, PROJECT_RECORD));
  assert.equal(project.files.some((/** @type {{ path: string }} */ f) => f.path === BASH_CONFIRM), false);
  assert.equal(project.scriptUsers, undefined);
  assert.deepEqual(validateProject(dir).filter((i) => i.level === 'error'), []);
  removeTempProject(dir);
});

test('rollback after a failed write restores replaced and deleted files and removes the backup folder and .gitignore', () => {
  const dir = installed(loadFeatureBlueprint());
  const before = tree(dir);
  const plan = computePlan(dir, removeTesterChangePlanner(), editDeps());
  // The entry skill is written after the backup and the planner, so both have happened when it fails.
  const r = applyPlan(dir, plan, { now: EDITED_AT, io: failingOn('writeFileSync', ENTRY) });
  assert.deepEqual([r.ok, r.rolledBack, r.written, r.deleted, r.backupDir], [false, true, [], [], null]);
  assert.ok(r.issues.some((i) => i.code === 'APPLY_WRITE_FAILED' && i.message.includes('all changes were undone')));
  assert.deepEqual(tree(dir), before);
  removeTempProject(dir);
});

test('rollback after a failed deletion writes the deleted files back into their removed folders', () => {
  const dir = installed(loadFeatureBlueprint());
  const before = tree(dir);
  // The playbook (deleted after the agent) fails, after the agent file was removed.
  const r = applyPlan(dir, computePlan(dir, removeTesterChangePlanner(), editDeps()), { now: EDITED_AT, io: failingOn('rmSync', TESTER_PLAYBOOK) });
  assert.deepEqual([r.ok, r.rolledBack], [false, true]);
  assert.ok(r.issues.some((i) => i.code === 'APPLY_WRITE_FAILED' && i.message.includes('file locked')));
  assert.deepEqual(tree(dir), before);
  removeTempProject(dir);
});

test('rollback after a failed validation restores replaced and deleted files, recreates folders, removes the backup', () => {
  const dir = installed(loadFeatureBlueprint());
  // An earlier backup and the .gitignore exist already: the rollback removes only what this apply created.
  mkdirSync(join(dir, `${BACKUPS}/20261201-000000`), { recursive: true });
  writeFileSync(join(dir, `${BACKUPS}/20261201-000000/backup.json`), '{}\n');
  writeFileSync(join(dir, `${BACKUPS}/.gitignore`), '*\n');
  const before = tree(dir);
  let calls = 0;
  /** @type {() => import('../scripts/lib/types.mjs').Issue[]} */
  const validate = () => (++calls === 1 ? [] : [{ level: 'error', code: 'X_BROKEN', message: 'broken', path: PLANNER }]);
  const r = applyPlan(dir, computePlan(dir, removeTesterChangePlanner(), editDeps()), { now: EDITED_AT, validate });
  assert.deepEqual([r.ok, r.rolledBack], [false, true]);
  assert.ok(r.issues.some((i) => i.code === 'APPLY_VALIDATION_FAILED'));
  assert.deepEqual(tree(dir), before);
  assert.equal(existsSync(join(dir, TESTER_PLAYBOOK)), true);
  removeTempProject(dir);
});

test('APPLY_DISK_CHANGED: a file that changed after the plan refuses the apply before anything is written', () => {
  const dir = installed(loadFeatureBlueprint());
  const plan = computePlan(dir, removeTesterChangePlanner(), editDeps());
  writeFileSync(join(dir, TESTER), `${readText(dir, TESTER)}\nChanged after the plan.\n`);
  const before = tree(dir);
  const r = applyPlan(dir, plan, { now: EDITED_AT });
  assert.deepEqual([r.ok, r.rolledBack, r.written], [false, false, []]);
  assert.deepEqual(r.issues.map((i) => [i.code, i.path]), [['APPLY_DISK_CHANGED', TESTER]]);
  assert.deepEqual(tree(dir), before);
  removeTempProject(dir);
});

test('an install result keeps its shape (no deleted or backupDir), and an install makes no backup', () => {
  const dir = makeTempProject({});
  const r = applyPlan(dir, computePlan(dir, loadFeatureBlueprint(), { recipes, homeDir: home, now: INSTALLED_AT, kitVersion: '0.1.0' }), { now: EDITED_AT });
  assert.equal(r.ok, true);
  assert.deepEqual(Object.keys(r).sort(), ['issues', 'ok', 'rolledBack', 'written']);
  // A second install into the same project replaces the project record but still makes no backup.
  const other = { ...loadFeatureBlueprint(), name: 'other' };
  assert.equal(applyPlan(dir, computePlan(dir, other, { recipes, homeDir: home, now: INSTALLED_AT, kitVersion: '0.1.0' }), { now: EDITED_AT }).ok, true);
  assert.equal(existsSync(join(dir, BACKUPS)), false);
  removeTempProject(dir);
});
