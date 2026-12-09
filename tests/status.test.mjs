// @ts-check
// Status collection tests: secret files are reported by path only, personal skills and harnesses are listed,
// and malformed user files never make collectStatus throw.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdirSync, symlinkSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { collectStatus } from '../scripts/lib/status.mjs';
import { applyPlan } from '../scripts/lib/apply.mjs';
import { computePlan } from '../scripts/lib/plan.mjs';
import { loadRecipes } from '../scripts/lib/recipes.mjs';
import { makeTempProject, removeTempProject } from './helpers.mjs';

const recipes = loadRecipes(fileURLToPath(new URL('../recipes', import.meta.url)));
const bp = JSON.parse(readFileSync(fileURLToPath(new URL('./fixtures/blog.blueprint.json', import.meta.url)), 'utf8'));

/** Installs the blog harness into dir. @param {string} dir */
function installBlog(dir) {
  const plan = computePlan(dir, bp, { recipes, homeDir: makeTempProject({}), now: '2026-12-09T00:00:00Z', kitVersion: '0.1.0' });
  const r = applyPlan(dir, plan);
  assert.equal(r.ok, true);
}

test('secret files are reported by path only, never by content', () => {
  const dir = makeTempProject({ '.env': 'SECRET=topsecret', 'apps/web/.env.local': 'X=1', 'node_modules/a/.env': 'Y=1', 'sub/.envrc': 'Z=1', 'a/.environment.md': 'n' });
  const home = makeTempProject({});
  const s = collectStatus(dir, home, { kitVersion: '0.1.0' });
  // '.environment.md' does not start with '.env.' so it must not be reported.
  assert.deepEqual([...s.signals.envFiles].sort(), ['.env', 'apps/web/.env.local', 'sub/.envrc']);
  assert.ok(!JSON.stringify(s).includes('topsecret'));
  removeTempProject(dir); removeTempProject(home);
});

test('env scan respects depth 4, the 50-file cap and symlinked directories', () => {
  const files = /** @type {Record<string, string>} */ ({ 'a/b/c/d/.env': '1', 'a/b/c/d/e/.env': '2' });
  for (let i = 0; i < 60; i++) files[`many/.env.f${String(i).padStart(2, '0')}`] = 'x';
  const dir = makeTempProject(files);
  const outside = makeTempProject({ '.env': 'outside' });
  symlinkSync(outside, join(dir, 'link'));
  symlinkSync(dir, join(dir, 'a', 'loop'));
  const s = collectStatus(dir, makeTempProject({}), { kitVersion: '0.1.0' });
  assert.equal(s.signals.envFiles.length, 50);
  assert.ok(!s.signals.envFiles.some((p) => p.startsWith('link/') || p.includes('loop')));
  assert.ok(!s.signals.envFiles.includes('a/b/c/d/e/.env'));
  removeTempProject(dir); removeTempProject(outside);
});

test('project signals and empty project defaults', () => {
  const dir = makeTempProject({ 'package.json': '{}', 'CLAUDE.md': '# x' });
  mkdirSync(join(dir, '.git'));
  const s = collectStatus(dir, makeTempProject({}), { kitVersion: '0.1.0' });
  assert.deepEqual({ ...s.signals, envFiles: [] }, { envFiles: [], hasPackageJson: true, hasGit: true, hasClaudeMd: true });
  assert.equal(s.kitVersion, '0.1.0');
  assert.equal(s.projectDir, dir);
  assert.deepEqual(s.personalSkills, []);
  assert.deepEqual(s.harnesses, []);
  assert.deepEqual(s.protection, { installed: false, settingsParseable: true });
  removeTempProject(dir);
});

test('personal skill names and the harness list', () => {
  const dir = makeTempProject({});
  installBlog(dir);
  const home = makeTempProject({ '.claude/skills/blog/SKILL.md': '# b', '.claude/skills/nofile/readme.md': 'x' });
  const s = collectStatus(dir, home, { kitVersion: '0.1.0' });
  assert.deepEqual(s.personalSkills, ['blog']);
  assert.equal(s.harnesses.length, 1);
  assert.equal(s.harnesses[0].name, 'blog');
  assert.deepEqual(s.harnesses[0].roles, ['planner', 'writer', 'editor']);
  assert.ok(Array.isArray(s.harnesses[0].hooks));
  const agent = s.agents.find((a) => a.path.endsWith('/blog-planner.md'));
  assert.ok(agent);
  assert.equal(agent.owner, 'harness');
  assert.equal(agent.harness, 'blog');
  assert.equal(agent.name, 'blog-planner');
  assert.ok(s.skills.some((k) => k.owner === 'harness' && k.harness === 'blog'));
  assert.deepEqual(s.protection, { installed: true, settingsParseable: true });
  removeTempProject(dir); removeTempProject(home);
});

test('does not throw even when a broken user agent exists', () => {
  const dir = makeTempProject({
    '.claude/agents/broken.md': '---\nname: [unclosed\n',
    '.claude/agents/mine.md': '---\nname: mine\ndescription: d\n---\nbody\n',
    '.claude/agents/plain.md': 'no frontmatter at all',
    '.claude/settings.json': '{ not json',
    '.claude/harness-kit/bad.json': '{',
  });
  const s = collectStatus(dir, makeTempProject({}), { kitVersion: '0.1.0' });
  const broken = s.agents.find((a) => a.path.endsWith('broken.md'));
  assert.equal(broken?.name, null);
  assert.equal(broken?.owner, null);
  assert.equal(s.agents.find((a) => a.path.endsWith('mine.md'))?.name, 'mine');
  assert.ok(s.issues.some((i) => i.level === 'warning' && i.path?.endsWith('broken.md')));
  assert.ok(s.issues.some((i) => i.code === 'RECORD_PARSE'));
  assert.deepEqual(s.protection, { installed: false, settingsParseable: false });
  removeTempProject(dir);
});

// --- Final-review regressions ---

test('I5: status lists project and personal command names (subfolders included)', () => {
  const dir = makeTempProject({ '.claude/commands/deploy.md': 'x', '.claude/commands/tools/lint.md': 'x', '.claude/commands/notes.txt': 'x' });
  const home = makeTempProject({ '.claude/commands/blog.md': 'x', '.claude/commands/blog/blog.md': 'x' });
  const s = collectStatus(dir, home, { kitVersion: '0.1.0' });
  assert.deepEqual(s.commands, { project: ['deploy', 'lint'], personal: ['blog'] });
  const empty = collectStatus(makeTempProject({}), makeTempProject({}), { kitVersion: '0.1.0' });
  assert.deepEqual(empty.commands, { project: [], personal: [] });
  removeTempProject(dir); removeTempProject(home);
});

test('M6: a harness record whose blueprint.roles/hooks are not lists gives an issue, not a crash', () => {
  const record = { schemaVersion: 1, kitVersion: '0.1.0', name: 'odd', kind: 'execution', files: [], blueprint: { roles: { id: 'x' }, hooks: 'output-check' } };
  const odd = { ...record, name: 'odd2', blueprint: { roles: [null, 3, { id: 'ok' }], hooks: [{ recipe: 'output-check' }, 'x'] } };
  const dir = makeTempProject({ '.claude/harness-kit/odd.json': JSON.stringify(record), '.claude/harness-kit/odd2.json': JSON.stringify(odd) });
  const s = collectStatus(dir, makeTempProject({}), { kitVersion: '0.1.0' });
  const h = s.harnesses.find((x) => x.name === 'odd');
  assert.deepEqual(h?.roles, []);
  assert.deepEqual(h?.hooks, []);
  assert.equal(s.issues.filter((i) => i.code === 'STATUS_RECORD_SHAPE').length, 2);
  const h2 = s.harnesses.find((x) => x.name === 'odd2');
  assert.deepEqual(h2?.roles, ['ok']);
  assert.deepEqual(h2?.hooks, ['output-check']);
  removeTempProject(dir);
});
