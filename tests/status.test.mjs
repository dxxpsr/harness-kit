// @ts-check
// Status collection tests: secret files are reported by path only, personal skills and harnesses are listed,
// and malformed user files never make collectStatus throw.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { collectStatus } from '../scripts/lib/status.mjs';
import { detectTooling } from '../scripts/lib/tooling.mjs';
import { applyPlan } from '../scripts/lib/apply.mjs';
import { computePlan } from '../scripts/lib/plan.mjs';
import { computeProtectionPlan } from '../scripts/lib/protection.mjs';
import { loadRecipes } from '../scripts/lib/recipes.mjs';
import { loadBlogPair, makeTempProject, removeTempProject } from './helpers.mjs';

const recipes = loadRecipes(fileURLToPath(new URL('../recipes', import.meta.url)));
const bp = JSON.parse(readFileSync(fileURLToPath(new URL('./fixtures/feature.blueprint.json', import.meta.url)), 'utf8'));

/** Installs the feature harness into dir. @param {string} dir */
function installFeature(dir) {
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
  assert.deepEqual({ ...s.signals, envFiles: [] }, {
    envFiles: [], hasPackageJson: true, hasGit: true, instructionFiles: ['CLAUDE.md'],
    manifests: ['package.json'], folders: [], packageScripts: [],
    tooling: { languages: ['javascript'], packageManager: null, lockfiles: [], formatters: [], linters: [], migrationDirs: [] },
    ignoredFiles: [], hasWorktreeInclude: false,
  });
  assert.equal(s.kitVersion, '0.1.0');
  assert.equal(s.projectDir, dir);
  assert.deepEqual(s.personalSkills, []);
  assert.deepEqual(s.harnesses, []);
  // No project record: harness-kit installed no protection, and the user never set a level.
  assert.deepEqual(s.protection, { installed: false, settingsParseable: true, level: 'off', choice: null });
  removeTempProject(dir);
});

test('project signals list manifest files, top-level folders and package.json script names only', () => {
  // Why: with no goal, the skill suggests teams from these signals, so they must be exact and must never carry secrets.
  const dir = makeTempProject({
    'package.json': JSON.stringify({ name: 'app', scripts: { test: 'node --test', lint: 'eslint .', deploy: 'TOKEN=fake-token-123 ./deploy.sh' } }),
    'pyproject.toml': '[project]\nname = "app"\n',
    'Dockerfile': 'FROM node:20\n',
    'src/index.js': '',
    'tests/index.test.js': '',
    'docs/guide.md': '',
    '.github/workflows/ci.yml': 'on: push\n',
    'notes/todo.md': '',
    'lib': 'a file, not a folder',
    '.env': 'SECRET=fake-secret-456\n',
  });
  const home = makeTempProject({});
  try {
    const s = collectStatus(dir, home, { kitVersion: '0.1.0' });
    assert.deepEqual(s.signals.manifests, ['Dockerfile', 'package.json', 'pyproject.toml']);
    assert.deepEqual(s.signals.folders, ['.github/workflows', 'docs', 'src', 'tests']);
    assert.deepEqual(s.signals.packageScripts, ['deploy', 'lint', 'test']);
    assert.deepEqual(s.signals.tooling, {
      languages: ['javascript', 'python'], packageManager: null, lockfiles: [], formatters: [], linters: [], migrationDirs: [],
    });
    const json = JSON.stringify(s);
    assert.ok(!json.includes('fake-token-123'), 'script values must never be reported');
    assert.ok(!json.includes('fake-secret-456'), 'env file contents must never be reported');
  } finally {
    removeTempProject(dir); removeTempProject(home);
  }
});

test('a package.json that cannot be parsed or has no scripts object gives no script names and no crash', () => {
  for (const text of ['{ broken', '[]', '"x"', '{"scripts": "npm test"}', '{"scripts": ["test"]}', '{"name": "app"}']) {
    const dir = makeTempProject({ 'package.json': text });
    try {
      const s = collectStatus(dir, makeTempProject({}), { kitVersion: '0.1.0' });
      assert.deepEqual(s.signals.packageScripts, [], text);
      assert.deepEqual(s.signals.manifests, ['package.json'], text);
    } finally {
      removeTempProject(dir);
    }
  }
});

test('personal skill names and the harness list', () => {
  const dir = makeTempProject({});
  installFeature(dir);
  const home = makeTempProject({ '.claude/skills/feature/SKILL.md': '# b', '.claude/skills/nofile/readme.md': 'x' });
  const s = collectStatus(dir, home, { kitVersion: '0.1.0' });
  assert.deepEqual(s.personalSkills, ['feature']);
  assert.equal(s.harnesses.length, 1);
  assert.equal(s.harnesses[0].name, 'feature');
  assert.deepEqual(s.harnesses[0].roles, ['planner', 'implementer', 'tester', 'reviewer']);
  assert.ok(Array.isArray(s.harnesses[0].hooks));
  const agent = s.agents.find((a) => a.path.endsWith('/feature-planner.md'));
  assert.ok(agent);
  assert.equal(agent.owner, 'harness');
  assert.equal(agent.harness, 'feature');
  assert.equal(agent.name, 'feature-planner');
  assert.ok(s.skills.some((k) => k.owner === 'harness' && k.harness === 'feature'));
  assert.deepEqual(s.protection, { installed: true, settingsParseable: true, level: 'full', choice: null });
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
  assert.deepEqual(s.protection, { installed: false, settingsParseable: false, level: 'off', choice: null });
  removeTempProject(dir);
});

// --- Final-review regressions ---

test('I5: status lists project and personal command names (subfolders included)', () => {
  const dir = makeTempProject({ '.claude/commands/deploy.md': 'x', '.claude/commands/tools/lint.md': 'x', '.claude/commands/notes.txt': 'x' });
  const home = makeTempProject({ '.claude/commands/feature.md': 'x', '.claude/commands/feature/feature.md': 'x' });
  const s = collectStatus(dir, home, { kitVersion: '0.1.0' });
  assert.deepEqual(s.commands, { project: ['deploy', 'lint'], personal: ['feature'] });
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

test('signals.tooling is the detectTooling object for the same project', () => {
  // Why: the skill reads tooling from status before it decides to scan, so both must report the same facts.
  const dir = makeTempProject({
    'package.json': JSON.stringify({ devDependencies: { prettier: '3', eslint: '9' } }),
    'pnpm-lock.yaml': '', 'tsconfig.json': '{}', 'prisma/migrations/0001/migration.sql': '', '.env': 'SECRET=fake-tooling-secret',
  });
  try {
    const s = collectStatus(dir, makeTempProject({}), { kitVersion: '0.1.0' });
    assert.deepEqual(s.signals.tooling, {
      languages: ['javascript', 'typescript'], packageManager: 'pnpm', lockfiles: ['pnpm-lock.yaml'],
      formatters: ['prettier'], linters: ['eslint'], migrationDirs: ['prisma/migrations'],
    });
    assert.deepEqual(s.signals.tooling, detectTooling(dir));
    assert.ok(!JSON.stringify(s).includes('fake-tooling-secret'));
  } finally {
    removeTempProject(dir);
  }
});

// --- Linked pairs (phase 3) ---

test('each harness entry carries the links of its record: the pair both ways, null for an unlinked harness', () => {
  const dir = makeTempProject({});
  installFeature(dir);
  const r = applyPlan(dir, computePlan(dir, loadBlogPair(), { recipes, homeDir: makeTempProject({}), now: '2026-12-09T00:00:00Z', kitVersion: '0.1.0' }));
  assert.equal(r.ok, true, JSON.stringify(r.issues));
  const s = collectStatus(dir, makeTempProject({}), { kitVersion: '0.1.0' });
  assert.deepEqual(s.harnesses.map((h) => [h.name, h.kind, h.links]), [
    ['blog-plan', 'planning', { feeds: ['blog'] }],
    ['blog', 'execution', { planFrom: 'blog-plan' }],
    ['feature', 'execution', null],
  ]);
  assert.deepEqual(Object.keys(s.harnesses[0]), ['name', 'kind', 'roles', 'hooks', 'links']);
  assert.deepEqual(s.issues, []);
  removeTempProject(dir);
});

test('malformed links in a harness record give null, never a crash', () => {
  const base = { schemaVersion: 1, kitVersion: '0.1.0', kind: 'execution', files: [] };
  /** @type {Array<[unknown, unknown]>} [blueprint, expected links] */
  const cases = [
    [undefined, null], ['x', null], [{}, null], [{ links: null }, null], [{ links: [] }, null], [{ links: 'blog-plan' }, null],
    [{ links: {} }, null], [{ links: { planFrom: 3 } }, null], [{ links: { planFrom: '' } }, null], [{ links: { feeds: 'blog' } }, null],
    [{ links: { feeds: ['blog', 1] } }, null], [{ links: { feeds: [] } }, { feeds: [] }],
    [{ links: { planFrom: 'p', feeds: ['e'], other: true } }, { planFrom: 'p', feeds: ['e'] }],
  ];
  /** @type {Record<string, string>} */
  const files = {};
  cases.forEach(([blueprint], i) => { files[`.claude/harness-kit/h${String(i).padStart(2, '0')}.json`] = JSON.stringify({ ...base, name: `h${String(i).padStart(2, '0')}`, blueprint }); });
  const dir = makeTempProject(files);
  const s = collectStatus(dir, makeTempProject({}), { kitVersion: '0.1.0' });
  assert.deepEqual(s.harnesses.map((h) => h.links), cases.map(([, expected]) => expected));
  removeTempProject(dir);
});

test('protection.level is the level the project record says harness-kit installed, and choice the level the user set', () => {
  const dir = makeTempProject({});
  const home = makeTempProject({});
  try {
    installFeature(dir);
    const fresh = collectStatus(dir, home, { kitVersion: '0.1.0' }).protection;
    assert.deepEqual(fresh, { installed: true, settingsParseable: true, level: 'full', choice: null });
    /** @param {'full' | 'deny-only' | 'off'} level */
    const setLevel = (level) => {
      const plan = computeProtectionPlan(dir, { level }, { recipes, kitVersion: '0.1.0' });
      assert.equal(applyPlan(dir, plan, { now: '2026-12-10T00:00:00Z' }).ok, true, JSON.stringify(plan.issues));
      return collectStatus(dir, home, { kitVersion: '0.1.0' }).protection;
    };
    assert.deepEqual(setLevel('deny-only'), { installed: true, settingsParseable: true, level: 'deny-only', choice: 'deny-only' });
    assert.deepEqual(setLevel('off'), { installed: false, settingsParseable: true, level: 'off', choice: 'off' });
    assert.deepEqual(setLevel('full'), { installed: true, settingsParseable: true, level: 'full', choice: 'full' });
    // Deny rules the user added by hand, with no project record: installed, but harness-kit installed nothing.
    const byHand = makeTempProject({ '.claude/settings.json': JSON.stringify({ permissions: { deny: ['Read(**/.env)', 'Read(**/.env.*)', 'Read(**/.envrc)'] } }) });
    assert.deepEqual(collectStatus(byHand, home, { kitVersion: '0.1.0' }).protection, { installed: true, settingsParseable: true, level: 'off', choice: null });
    // A broken settings.json does not change what the record says.
    writeFileSync(join(dir, '.claude/settings.json'), '{ broken');
    assert.deepEqual(collectStatus(dir, home, { kitVersion: '0.1.0' }).protection, { installed: false, settingsParseable: false, level: 'full', choice: 'full' });
    removeTempProject(byHand);
  } finally {
    removeTempProject(dir);
    removeTempProject(home);
  }
});
