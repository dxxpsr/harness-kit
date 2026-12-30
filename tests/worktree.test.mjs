// @ts-check
// Worktrees of an execution harness: the helper script creates `.claude/worktrees/<task>/` when the user asks for one, and its
// commands work on it with `--worktree <task>` while the task folder stays in the project folder. Real git repositories,
// because what these tests guard is what git ignores, tracks and refuses.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { renderFolderSection, renderMethodBody, renderProcedureSection, renderWorktreeSection } from '../scripts/lib/orchestrator.mjs';
import { makeTempProject, removeTempProject } from './helpers.mjs';

/** @typedef {import('../scripts/lib/types.mjs').Blueprint} Blueprint */

const TOOL = fileURLToPath(new URL('../tools/sdd.mjs', import.meta.url));
const SPEC = '| AC | Area | Criterion | Verification |\n|---|---|---|---|\n| AC-1 | api | pays | auto: e2e |\n';

/** @param {string} dir @param {string[]} args */
const git = (dir, ...args) => execFileSync('git', args, { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

/** @param {string} dir @param {string[]} args */
function sdd(dir, ...args) {
  const r = spawnSync(process.execPath, [TOOL, ...args], { cwd: dir, encoding: 'utf8' });
  return { code: r.status, out: r.stdout, err: r.stderr };
}

/** @param {string} dir */
function commitAll(dir) {
  git(dir, 'add', '-A');
  git(dir, '-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', 'commit', '-qm', 'init');
}

/** A repository with one commit and the notes of the task `pay`, as an installed harness leaves them. */
function repo(files = {}) {
  const dir = makeTempProject({ 'README.md': 'See AC-9 in the old notes.\n', 'src/a.js': '// a\n', ...files });
  git(dir, 'init', '-q');
  commitAll(dir);
  mkdirSync(join(dir, '.work/sdd/pay'), { recursive: true });
  writeFileSync(join(dir, '.work/.gitignore'), '*\n');
  writeFileSync(join(dir, '.work/sdd/pay/01_spec.md'), SPEC);
  return dir;
}

test('worktree creates .claude/worktrees/<task> on a new branch, out of git, without touching the root .gitignore', () => {
  const dir = repo({ '.gitignore': 'node_modules/\n' });
  const made = sdd(dir, 'worktree', 'pay');
  assert.equal(made.code, 0, made.err);
  assert.match(made.out, /^Created \.claude\/worktrees\/pay on the new branch pay\.\n/);
  assert.doesNotMatch(made.out, /uncommitted/);
  assert.equal(git(join(dir, '.claude/worktrees/pay'), 'branch', '--show-current'), 'pay');
  assert.equal(readFileSync(join(dir, '.claude/worktrees/.gitignore'), 'utf8'), '*\n');
  assert.equal(readFileSync(join(dir, '.gitignore'), 'utf8'), 'node_modules/\n');
  assert.equal(git(dir, 'status', '--porcelain'), '');
  // Again: the same worktree goes on. Another task: its own branch name, and the uncommitted change is reported.
  assert.match(sdd(dir, 'worktree', 'pay').out, /^\.claude\/worktrees\/pay is there already, on branch pay\./);
  writeFileSync(join(dir, 'src/a.js'), '// b\n');
  const second = sdd(dir, 'worktree', 'cart', '--branch', 'feature/cart');
  assert.equal(second.code, 0, second.err);
  assert.match(second.out, /new branch feature\/cart\.\nThe project folder has 1 uncommitted change, not in the worktree/);
  removeTempProject(dir);
});

test('worktree copies the ignored files a root .worktreeinclude names, and never the notes or another worktree', () => {
  const dir = repo({
    '.gitignore': '.env*\n!.env.example\nnode_modules/\n',
    '.worktreeinclude': '# local settings\n.env\n.env.*\n!.env.production\n.work/sdd/\nplain.txt\n',
    '.env.example': 'committed\n',
  });
  for (const [file, text] of [['.env', 'SECRET=hunter2\n'], ['.env.production', 'P=1\n'], ['apps/m/.env.local', 'M=1\n'], ['plain.txt', 'untracked, not ignored\n'], ['node_modules/x.js', '']]) {
    mkdirSync(join(dir, file, '..'), { recursive: true });
    writeFileSync(join(dir, file), text);
  }
  const made = sdd(dir, 'worktree', 'pay');
  assert.equal(made.code, 0, made.err);
  assert.match(made.out, /\nCopied from \.worktreeinclude: \.env, apps\/m\/\.env\.local\.\n/);
  assert.doesNotMatch(made.out + made.err, /hunter2/, 'names only, never contents');
  const wt = join(dir, '.claude/worktrees/pay');
  assert.equal(readFileSync(join(wt, '.env'), 'utf8'), 'SECRET=hunter2\n');
  for (const absent of ['.work', '.env.production', 'plain.txt', 'node_modules']) assert.equal(existsSync(join(wt, absent)), false, absent);
  assert.equal(git(wt, 'status', '--porcelain'), '', 'a copied file is never a change of the task');
  // The next worktree gets the project's files again, not those of the first worktree.
  assert.match(sdd(dir, 'worktree', 'cart').out, /\nCopied from \.worktreeinclude: \.env, apps\/m\/\.env\.local\.\n/);
  assert.equal(existsSync(join(dir, '.claude/worktrees/cart/.claude')), false);
  // The list beside the worktrees is read instead of the one in the root; its paths are from the project folder.
  writeFileSync(join(dir, '.claude/worktrees/.worktreeinclude'), 'apps/m/.env.local\n');
  assert.match(sdd(dir, 'worktree', 'ship').out, /\nCopied from \.claude\/worktrees\/\.worktreeinclude: apps\/m\/\.env\.local\.\nIgnored by git and not copied: \.env, \.env\.production\./);
  removeTempProject(dir);
});

test('worktree refuses what it cannot do, and leaves an existing branch or folder alone', () => {
  const dir = repo({ 'pkg/b.js': '' });
  git(dir, 'branch', 'taken');
  mkdirSync(join(dir, '.claude/worktrees/plain'), { recursive: true });
  /** @type {Array<[string, string[], number, RegExp]>} */
  const cases = [
    [dir, [], 2, /needs one task name/],
    [dir, ['pay', '--branch'], 2, /--branch a branch name/],
    [dir, ['../out'], 2, /must be lowercase/],
    [dir, ['plain'], 2, /exists and is not a git worktree/],
    [dir, ['taken'], 1, /name another one with --branch/],
    [join(dir, 'pkg'), ['pay'], 2, /only from the top folder/],
  ];
  for (const [cwd, args, code, message] of cases) {
    const r = sdd(cwd, 'worktree', ...args);
    assert.equal(r.code, code, args.join(' '));
    assert.match(r.err, message);
  }
  assert.equal(existsSync(join(dir, '.claude/worktrees/taken')), false);
  assert.equal(sdd(dir, 'worktree', 'pay').code, 0);
  assert.match(sdd(join(dir, '.claude/worktrees/pay'), 'worktree', 'cart').err, /is a git worktree itself/);
  const plain = makeTempProject({});
  assert.match(sdd(plain, 'worktree', 'pay').err, /needs a git repository/);
  git(plain, 'init', '-q');
  assert.match(sdd(plain, 'worktree', 'pay').err, /starts from a commit/);
  removeTempProject(plain);
  removeTempProject(dir);
});

test('coverage, run, verify and clean work on the worktree, with the notes and the lock in the project folder', () => {
  const dir = repo();
  assert.equal(sdd(dir, 'worktree', 'pay').code, 0);
  const wt = join(dir, '.claude/worktrees/pay');
  mkdirSync(join(wt, 'tests'));
  writeFileSync(join(wt, 'tests/pay.test.js'), "describe('[pay] pay', () => { it('AC-1: pays', () => {}); });\n");

  const spec = '.work/sdd/pay/01_spec.md';
  const covered = sdd(dir, 'coverage', '--worktree', 'pay', spec, 'pay');
  assert.equal(covered.code, 0, covered.out + covered.err);
  assert.match(covered.out, /AC-1 <- \.claude\/worktrees\/pay\/tests\/pay\.test\.js/);

  const where = 'const fs = require("node:fs"); console.log(process.cwd() + " " + (process.env.PWD === process.cwd()) + " " + fs.existsSync(process.argv[1]))';
  const ran = sdd(dir, 'run', '--worktree', 'pay', '--', process.execPath, '-e', where, join(dir, '.work/.locks/tests/owner.json'));
  assert.equal(ran.code, 0, ran.err);
  assert.match(ran.out, /\.claude\/worktrees\/pay \S+ true\n$/, 'the command runs in the worktree while the lock is held in the project folder');
  assert.equal(existsSync(join(wt, '.work')), false, 'notes in a worktree are lost with it and show up in git');
  // After `--` the option belongs to the test command.
  assert.match(sdd(dir, 'run', '--', process.execPath, '-p', 'process.argv.slice(1).join()', '--', '--worktree', 'pay').out, /--worktree,pay/);
  writeFileSync(join(wt, 'ok.mjs'), '');
  assert.equal(sdd(dir, 'verify', '--worktree', 'pay', 'node ok.mjs').code, 0);
  assert.equal(sdd(dir, 'verify', 'node ok.mjs').code, 1, 'the file exists only in the worktree');

  assert.equal(sdd(dir, 'clean', '--worktree', 'pay', '--task', 'pay', '--work', '.work/sdd').code, 0);
  writeFileSync(join(wt, 'src/a.js'), '// a\n// see .work/sdd/pay and .claude/worktrees/pay/src\n');
  const dirty = sdd(dir, 'clean', '--task', 'pay', '--work', '.work/sdd', '--worktree', 'pay');
  assert.equal(dirty.code, 1);
  assert.match(dirty.out, /\.claude\/worktrees\/pay\/src\/a\.js:2 {2}a \.work\/ path/);
  assert.match(dirty.out, /a worktree path/);
  removeTempProject(dir);
});

test('a check that forgets the worktree of its task stops instead of passing on the project folder', () => {
  const dir = repo();
  assert.equal(sdd(dir, 'clean', '--task', 'pay').code, 0, 'without a worktree the project folder is checked');
  sdd(dir, 'worktree', 'pay');
  for (const args of [['clean', '--task', 'pay'], ['coverage', '.work/sdd/pay/01_spec.md', 'pay']]) {
    const r = sdd(dir, ...args);
    assert.equal(r.code, 2);
    assert.match(r.err, new RegExp(`Check it there: ${args[0]} --worktree pay`));
  }
  assert.match(sdd(dir, 'verify', '--worktree', 'nope', 'node -v').err, /no git worktree at \.claude\/worktrees\/nope/);
  assert.match(sdd(dir, 'verify', '--worktree', '../x', 'node -v').err, /needs the task name/);
  removeTempProject(dir);
});

test('docs, freeze and check take the paths of a worktree as they are', () => {
  const dir = repo();
  sdd(dir, 'worktree', 'pay');
  // The README holds an old AC number: git tracks it in the worktree, so only the added line counts.
  writeFileSync(join(dir, '.claude/worktrees/pay/README.md'), 'See AC-9 in the old notes.\nPayments work.\n');
  const docs = sdd(dir, 'docs', '--work', '.work/sdd', '.claude/worktrees/pay/README.md');
  assert.equal(docs.code, 0, docs.out);
  assert.match(docs.out, /only the lines added/);
  const sha = '.work/sdd/pay/freeze_02.sha';
  assert.equal(sdd(dir, 'freeze', sha, '.claude/worktrees/pay/src/a.js', '.work/sdd/pay/01_spec.md').code, 0);
  assert.equal(sdd(dir, 'check', sha).code, 0);
  writeFileSync(join(dir, '.claude/worktrees/pay/src/a.js'), 'changed\n');
  assert.match(sdd(dir, 'check', sha).out, /changed: \.claude\/worktrees\/pay\/src\/a\.js/);
  removeTempProject(dir);
});

test('removing a worktree keeps the notes of its task, and git refuses while changes are uncommitted', () => {
  const dir = repo();
  sdd(dir, 'worktree', 'pay');
  writeFileSync(join(dir, '.claude/worktrees/pay/src/a.js'), 'changed\n');
  assert.throws(() => git(dir, 'worktree', 'remove', '.claude/worktrees/pay'));
  commitAll(join(dir, '.claude/worktrees/pay'));
  git(dir, 'worktree', 'remove', '.claude/worktrees/pay');
  assert.equal(readFileSync(join(dir, '.work/sdd/pay/01_spec.md'), 'utf8'), SPEC);
  removeTempProject(dir);
});

test('every execution harness has the worktree rules, only on request; a planning one has none', () => {
  const root = fileURLToPath(new URL('../templates/', import.meta.url));
  for (const file of readdirSync(root).filter((n) => n.endsWith('.json'))) {
    /** @type {Blueprint} */
    const bp = JSON.parse(readFileSync(root + file, 'utf8'));
    const procedure = renderProcedureSection(bp);
    if (bp.kind === 'planning') {
      assert.doesNotMatch(procedure + renderFolderSection(bp), /worktree/i, file);
      continue;
    }
    assert.match(procedure, /\n5\. \*\*Worktree\*\*: only when the user asked for one/, file);
    assert.match(renderProcedureSection(bp, { planFrom: 'plan' }), /\n5\. \*\*Plan handoff\*\*.*\n6\. \*\*Worktree\*\*/, file);
    const section = renderWorktreeSection(bp);
    for (const phrase of ['Only when the user asks for a worktree', 'Never propose or create one on your own', 'do not switch the session with EnterWorktree',
      `sdd.mjs worktree <task>\``, 'write it only when the user agrees', 'Never read or copy a `.env` file yourself', 'never with `--force`']) assert.ok(section.includes(phrase), `${file}: ${phrase}`);
    const method = renderMethodBody(bp);
    assert.match(method, /\n## Worktree\nOnly when the leader names the worktree/, file);
    // A harness without tests is never told about commands it does not have.
    for (const text of [section, method.slice(method.indexOf('## Worktree'), method.indexOf('## Comments'))]) {
      assert.equal(text.includes('`coverage`'), bp.tdd !== undefined, file);
    }
  }
});
