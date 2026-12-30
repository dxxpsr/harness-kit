// @ts-check
// .claude/worktrees/.worktreeinclude (0.5.1): the optional `worktreeInclude` field creates it once, with the ignored files this
// project needs in a new worktree. These tests cover the candidates `status` lists, the checks of the field, the file, the
// preview, and that the file is the user's from then on. Why: the list decides which local files, secrets among them, get
// copied, so it must hold only what the user saw, and a value must never reach the output.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { validateBlueprint } from '../scripts/lib/blueprint.mjs';
import { computePlan } from '../scripts/lib/plan.mjs';
import { computeRestorePlan } from '../scripts/lib/restore.mjs';
import { applyPlan } from '../scripts/lib/apply.mjs';
import { formatPreview } from '../scripts/lib/preview.mjs';
import { collectStatus } from '../scripts/lib/status.mjs';
import { listIgnoredFiles } from '../scripts/lib/ignored.mjs';
import { readRecords } from '../scripts/lib/records.mjs';
import { validateProject } from '../scripts/lib/validate.mjs';
import { defaultIo } from '../scripts/lib/fsutil.mjs';
import { loadRecipes } from '../scripts/lib/recipes.mjs';
import { loadFeatureBlueprint, loadPlanningBlueprint, makeTempProject, readText, removeTempProject } from './helpers.mjs';

/** @typedef {import('../scripts/lib/types.mjs').Blueprint} Blueprint */

const recipes = loadRecipes(fileURLToPath(new URL('../recipes', import.meta.url)));
const home = makeTempProject({});
const FILE = '.claude/worktrees/.worktreeinclude';
const IGNORE = '.claude/worktrees/.gitignore';
const ROOT_FILE = '.worktreeinclude';
const ITEMS = [
  { pattern: 'apps/api/.env', reason: 'The API reads its database URL from it' },
  { pattern: 'certs/', reason: 'The local HTTPS server loads its certificate' },
];
const CONTENT = `# Files git ignores that a new git worktree gets a copy of (.gitignore syntax).
# Paths are from the project folder. Names only: never write a value here.

# The API reads its database URL from it
apps/api/.env

# The local HTTPS server loads its certificate
certs/
`;

/** @param {string} now @param {Record<string, unknown>} [extra] */
const deps = (now, extra = {}) => ({ recipes, homeDir: home, now, kitVersion: '0.5.1', ...extra });
/** @param {unknown} [list] @returns {Blueprint} */
const withList = (list = ITEMS) => ({ ...loadFeatureBlueprint(), worktreeInclude: /** @type {any} */ (list) });
/** @param {string} dir @param {Blueprint | Blueprint[]} bps @param {string} now @param {Record<string, unknown>} [extra] */
function run(dir, bps, now, extra) {
  const plan = computePlan(dir, bps, deps(now, extra));
  assert.equal(plan.ok, true, JSON.stringify(plan.issues));
  assert.equal(applyPlan(dir, plan, { now }).ok, true);
  return plan;
}

test('status lists what git ignores by name, without what a worktree makes itself', () => {
  const dir = makeTempProject({
    '.gitignore': '.env\n.env.*\n!.env.example\nnode_modules/\ndist/\n*.log\n*.tsbuildinfo\ncerts/\nlocal.settings.json\n.work/\n.claude/\n',
    '.env.example': 'A=\n', 'apps/api/.env': 'DB=topsecret\n', '.env.test': 'T=1\n', 'certs/dev.pem': 'x', 'local.settings.json': '{}',
    'node_modules/a/.env': '', 'apps/api/dist/x.js': '', 'debug.log': '', 'tsconfig.tsbuildinfo': '', '.work/sdd/a/00_input.md': '', '.claude/settings.local.json': '{}',
    'notes.txt': 'untracked, not ignored',
  });
  assert.deepEqual(listIgnoredFiles(dir), [], 'not a git repository');
  execFileSync('git', ['init', '-q'], { cwd: dir });
  assert.deepEqual(listIgnoredFiles(dir), ['.env.test', 'apps/api/.env', 'certs/', 'local.settings.json']);
  const status = collectStatus(dir, home, { kitVersion: '0' });
  assert.deepEqual(status.signals.ignoredFiles, listIgnoredFiles(dir));
  assert.equal(status.signals.hasWorktreeInclude, false);
  assert.doesNotMatch(JSON.stringify(status), /topsecret/);
  mkdirSync(join(dir, '.claude/worktrees'));
  for (const file of [FILE, ROOT_FILE]) {
    writeFileSync(join(dir, file), '');
    assert.equal(collectStatus(dir, home, { kitVersion: '0' }).signals.hasWorktreeInclude, true, file);
    rmSync(join(dir, file));
  }
  removeTempProject(dir);
});

test('worktreeInclude: safe patterns, each once with a reason, only on an execution blueprint', () => {
  const codes = (/** @type {unknown} */ list) => validateBlueprint(withList(list), { recipes }).map((i) => `${i.code} ${i.path}`);
  assert.deepEqual(codes(ITEMS), []);
  assert.deepEqual(codes(null), [], 'null counts as absent');
  for (const pattern of ['.env', '.env.*', 'apps/*/.env', '**/local.json', 'config/local settings'.replace(' ', '-'), 'app/[id]/x.json']) {
    assert.deepEqual(codes([{ pattern, reason: 'r' }]), [], pattern);
  }
  for (const pattern of ['', '/etc/passwd', '../x', 'a/../b', './x', 'a b', '#x', '!x', '*', '**/', 'a\nb', 'a\\b', 3,
    'node_modules/', 'apps/*/node_modules', '.git/config', '.work/', '.work/sdd/', '.claude/worktrees/', '.claude/worktrees/x', '.claude/']) {
    assert.deepEqual(codes([{ pattern, reason: 'r' }]), ['BP_WORKTREEINCLUDE_INVALID worktreeInclude[0].pattern'], String(pattern));
  }
  assert.deepEqual(codes([]), ['BP_WORKTREEINCLUDE_INVALID worktreeInclude']);
  assert.deepEqual(codes([ITEMS[0], ITEMS[0]]), ['BP_WORKTREEINCLUDE_INVALID worktreeInclude[1].pattern']);
  assert.deepEqual(codes([{ pattern: '.env', reason: 'a\nb' }]), ['BP_WORKTREEINCLUDE_INVALID worktreeInclude[0].reason'], 'a second line would become a pattern');
  const planning = { ...loadPlanningBlueprint(), worktreeInclude: ITEMS };
  assert.deepEqual(validateBlueprint(planning, { recipes }).filter((i) => i.level === 'error').map((i) => `${i.code} ${i.path}`), ['BP_FIELD_NOT_FOR_KIND worktreeInclude']);
});

test('an install creates the file, shows every pattern with its reason, and leaves it to the user', () => {
  const dir = makeTempProject({});
  const bp = withList();
  const plan = run(dir, bp, '2026-12-09T00:00:00Z');
  assert.equal(readText(dir, FILE), CONTENT);
  const preview = formatPreview(bp, plan, recipes);
  for (const { pattern, reason } of ITEMS) assert.ok(preview.includes(` · ${pattern} — ${reason}`), preview);
  for (const file of [FILE, IGNORE]) assert.ok(preview.includes(`\n [new] ${file}\n`), file);
  assert.equal(readText(dir, IGNORE), '*\n');
  assert.equal(existsSync(join(dir, ROOT_FILE)), false);
  assert.equal('worktreeInclude' in (readRecords(dir).harnesses.get('feature')?.blueprint ?? {}), false);
  for (const rel of ['_project.json', 'feature.json']) assert.equal(readText(dir, `.claude/harness-kit/${rel}`).includes('.claude/worktrees'), false);
  const clean = validateProject(dir, defaultIo, { recipes });
  writeFileSync(join(dir, FILE), 'mine\n');
  assert.deepEqual(validateProject(dir, defaultIo, { recipes }), clean, 'changed by hand');
  run(dir, [], '2026-12-10T00:00:00Z', { edit: true, remove: ['feature'] });
  assert.equal(readText(dir, FILE), 'mine\n');
  removeTempProject(dir);
});

test('a list the project has is never replaced, also when it appears after the preview', () => {
  const dir = makeTempProject({});
  const plan = computePlan(dir, withList(), deps('2026-12-09T00:00:00Z'));
  mkdirSync(join(dir, '.claude/worktrees'), { recursive: true });
  writeFileSync(join(dir, FILE), 'mine\n');
  assert.deepEqual(applyPlan(dir, plan, { now: '2026-12-09T00:00:00Z' }).issues.map((i) => `${i.code} ${i.path}`), [`APPLY_DISK_CHANGED ${FILE}`]);
  assert.deepEqual(computePlan(dir, withList(), deps('2026-12-09T00:00:00Z')).issues.filter((i) => i.level === 'error').map((i) => i.code), ['WORKTREEINCLUDE_EXISTS']);
  assert.equal(computePlan(dir, loadFeatureBlueprint(), deps('2026-12-09T00:00:00Z')).ok, true);
  assert.equal(readText(dir, FILE), 'mine\n');
  removeTempProject(dir);
  // One in the project root counts too: the new file would be read instead of it.
  const root = makeTempProject({ [ROOT_FILE]: 'mine\n' });
  assert.deepEqual(computePlan(root, withList(), deps('2026-12-09T00:00:00Z')).issues.filter((i) => i.level === 'error').map((i) => `${i.code} ${i.path}`), [`WORKTREEINCLUDE_EXISTS ${ROOT_FILE}`]);
  removeTempProject(root);
});

test('a .gitignore the worktrees folder has already stays as it is', () => {
  const dir = makeTempProject({ [IGNORE]: '*\n# mine\n' });
  const plan = run(dir, withList(), '2026-12-09T00:00:00Z');
  assert.equal(plan.entries.some((e) => e.path === IGNORE), false);
  assert.equal(readText(dir, IGNORE), '*\n# mine\n');
  assert.equal(readText(dir, FILE), CONTENT);
  removeTempProject(dir);
});

test('an edit can add the file to an installed harness, and undoing that edit keeps it', () => {
  const dir = makeTempProject({});
  run(dir, loadFeatureBlueprint(), '2026-12-09T00:00:00Z');
  const bp = { ...withList(), fixRounds: 3 };
  const plan = run(dir, bp, '2026-12-10T08:30:05Z', { edit: true });
  assert.ok(formatPreview(bp, plan, recipes).includes('+ .claude/worktrees/.worktreeinclude created with apps/api/.env, certs/'));
  const restore = computeRestorePlan(dir, '20261210-083005');
  assert.deepEqual([...restore.restore?.kept ?? []].sort(), [IGNORE, FILE]);
  assert.equal(applyPlan(dir, restore, { now: '2026-12-10T09:00:00Z' }).ok, true);
  assert.equal(readText(dir, FILE), CONTENT);
  removeTempProject(dir);
});

test('the file an install writes is what the helper script copies from', () => {
  const dir = makeTempProject({ '.gitignore': '.env\ncerts/\nlocal.json\n', 'apps/api/.env': 'DB=topsecret\n', 'certs/dev.pem': 'k', 'local.json': '{}' });
  run(dir, withList(), '2026-12-09T00:00:00Z');
  const git = (/** @type {string[]} */ ...a) => execFileSync('git', a, { cwd: dir });
  git('init', '-q');
  git('add', '-A');
  git('-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', 'commit', '-qm', 'i');
  assert.equal(git('ls-files', '.claude/worktrees').toString(), '', 'neither the list nor its .gitignore is committed');
  const out = execFileSync(process.execPath, ['.claude/skills/feature-sdd/sdd.mjs', 'worktree', 'pay'], { cwd: dir, encoding: 'utf8' });
  assert.match(out, /Copied from \.claude\/worktrees\/\.worktreeinclude: apps\/api\/\.env, certs\/dev\.pem\.\nIgnored by git and not copied: local\.json\. \.claude\/worktrees\/\.worktreeinclude names/);
  assert.doesNotMatch(out, /topsecret/);
  assert.equal(readFileSync(join(dir, '.claude/worktrees/pay/apps/api/.env'), 'utf8'), 'DB=topsecret\n');
  assert.equal(existsSync(join(dir, '.claude/worktrees/pay/local.json')), false);
  removeTempProject(dir);
});
