// @ts-check
// End-to-end acceptance tests: drive the real CLI as a child process against temp projects.
// Covers the phase-1 acceptance scenarios end to end (the rollback scenario lives in apply.test.mjs).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync, readdirSync, existsSync, mkdirSync, writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { join, relative } from 'node:path';
import { makeTempProject, removeTempProject } from './helpers.mjs';
import { hashContent } from '../scripts/lib/fsutil.mjs';

const repoRoot = fileURLToPath(new URL('..', import.meta.url));
const blueprintPath = join(repoRoot, 'tests', 'fixtures', 'feature.blueprint.json');

/** Temp dirs created by this file; removed in after(). @type {string[]} */
const tempDirs = [];
after(() => { for (const d of tempDirs) removeTempProject(d); });

/** Child-process HOME: keeps the CLI from reading the real ~/.claude/skills. */
const fakeHome = mkdtempSync(join(tmpdir(), 'harness-kit-home-'));
tempDirs.push(fakeHome);

/**
 * Creates a temp project with a 'my project' subfolder (a space in the path) and returns that subfolder.
 * @param {Record<string, string>} files paths relative to the project folder
 * @returns {string}
 */
function makeProject(files = {}) {
  const base = makeTempProject({});
  tempDirs.push(base);
  const dir = join(base, 'my project');
  mkdirSync(dir, { recursive: true });
  for (const [rel, content] of Object.entries(files)) {
    const target = join(dir, rel);
    mkdirSync(join(target, '..'), { recursive: true });
    writeFileSync(target, content, 'utf8');
  }
  return dir;
}

/**
 * Runs the CLI as a real process.
 * @param {string[]} args
 * @returns {{ status: number | null, stdout: string, stderr: string }}
 */
function kit(args) {
  const r = spawnSync(process.execPath, ['scripts/kit.mjs', ...args], {
    cwd: repoRoot, encoding: 'utf8', env: { ...process.env, HOME: fakeHome, USERPROFILE: fakeHome },
  });
  return { status: r.status, stdout: r.stdout, stderr: r.stderr };
}

/** @param {string} dir @returns {{ status: number | null, stdout: string, stderr: string, code: string }} */
function plan(dir) {
  const r = kit(['plan', blueprintPath, '--project', dir]);
  const m = /^Approval code: (\S+)$/m.exec(r.stdout);
  return { ...r, code: m ? m[1] : '' };
}

/** Plans then applies with the shown approval code. @param {string} dir */
function install(dir) {
  const p = plan(dir);
  assert.equal(p.status, 0, `plan failed: ${p.stdout}${p.stderr}`);
  assert.notEqual(p.code, '', 'no approval code in preview');
  return kit(['apply', blueprintPath, '--approved', p.code, '--project', dir]);
}

/**
 * Plans (must exit 1 with a real approval code) then applies with THAT code, so apply is rejected for the plan's own
 * reason and not for a bad code. Returns both results.
 * @param {string} dir
 */
function planBlockedThenApply(dir) {
  const p = plan(dir);
  assert.equal(p.status, 1, p.stdout + p.stderr);
  assert.notEqual(p.code, '', 'blocked plan must still print an approval code');
  const a = kit(['apply', blueprintPath, '--approved', p.code, '--project', dir]);
  assert.equal(a.status, 1);
  assert.ok(!a.stderr.includes('APPROVAL_MISMATCH'), `rejected for the wrong reason: ${a.stderr}`);
  assert.ok(a.stderr.includes('APPLY_PLAN_NOT_OK'), a.stderr);
  assert.ok(a.stderr.includes('Nothing was written.'), a.stderr);
  return { p, a };
}

/** Recursively snapshots relative paths and bytes. @param {string} root @returns {string[]} */
function snapshot(root) {
  /** @type {string[]} */
  const out = [];
  const walk = (/** @type {string} */ d) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, e.name);
      if (e.isDirectory()) { out.push(`D ${relative(root, p)}`); walk(p); } else out.push(`F ${relative(root, p)}:${readFileSync(p).toString('base64')}`);
    }
  };
  walk(root);
  return out.sort();
}

const hasClaudeCli = spawnSync('claude', ['--version'], { encoding: 'utf8' }).status === 0;

test('criterion 1: install into an empty project with .env and a space in its path creates everything and validates clean', () => {
  const dir = makeProject({ '.env': 'SECRET=1\n' });
  assert.ok(dir.includes(' '), 'project path must contain a space');
  const r = install(dir);
  assert.equal(r.status, 0, r.stderr);

  for (const role of ['planner', 'implementer', 'tester', 'reviewer']) {
    assert.ok(existsSync(join(dir, `.claude/agents/feature-${role}.md`)), `agent ${role}`);
    assert.ok(existsSync(join(dir, `.claude/skills/feature-${role}-playbook/SKILL.md`)), `playbook ${role}`);
  }
  assert.ok(existsSync(join(dir, '.claude/skills/feature/SKILL.md')), 'entry skill');
  assert.ok(existsSync(join(dir, '.claude/hooks/harness-kit/env-guard.mjs')), 'env-guard');
  assert.ok(existsSync(join(dir, '.claude/harness-kit/feature.json')), 'harness record');
  assert.ok(existsSync(join(dir, '.claude/harness-kit/_project.json')), 'project record');

  const settingsText = readFileSync(join(dir, '.claude/settings.json'), 'utf8');
  const settings = JSON.parse(settingsText);
  const deny = settings.permissions?.deny;
  assert.ok(Array.isArray(deny) && deny.length > 0, 'deny rules present');
  assert.ok(deny.some((/** @type {string} */ d) => d.includes('.env')), 'a deny rule covers .env');

  // Hook command quoting: exec form, literal ${CLAUDE_PROJECT_DIR}, so the space in the path is harmless.
  const hooks = JSON.stringify(settings.hooks ?? {});
  assert.ok(hooks.includes('env-guard.mjs'), 'env-guard hook registered');
  /** @type {Record<string, Array<{ hooks?: Array<{ command?: string, args?: string[] }> }>>} */
  const hookEvents = settings.hooks ?? {};
  const handlers = Object.values(hookEvents).flatMap((groups) => groups.flatMap((g) => g.hooks ?? []));
  const guard = handlers.find((h) => (h.args ?? []).some((a) => a.includes('env-guard.mjs')));
  assert.ok(guard, 'env-guard handler found');
  assert.equal(guard.command, 'node');
  assert.ok((guard.args ?? []).some((a) => a.startsWith('${CLAUDE_PROJECT_DIR}/')), 'args element starts with literal ${CLAUDE_PROJECT_DIR}/');

  const v = kit(['validate', '--project', dir]);
  assert.equal(v.status, 0, v.stdout + v.stderr);
  const st = kit(['status', '--project', dir]);
  assert.equal(st.status, 0);
  JSON.parse(st.stdout);
});

test('criterion 4: a same-name file makes plan exit 1, and apply writes nothing (directory snapshot identical)', () => {
  const dir = makeProject({ '.claude/agents/feature-planner.md': '---\nname: feature-planner\ndescription: mine\n---\nuser file\n' });
  const before = snapshot(dir);
  const { p } = planBlockedThenApply(dir);
  assert.ok(p.stdout.includes('[conflict] .claude/agents/feature-planner.md'), p.stdout);
  assert.deepEqual(snapshot(dir), before, 'apply must not write');
});

test('criterion 5: existing settings keys are preserved after install', () => {
  const original = { model: 'opus', permissions: { allow: ['Bash(ls)'], deny: ['Read(./secrets/**)'] }, env: { FOO: 'bar' } };
  const dir = makeProject({ '.claude/settings.json': JSON.stringify(original, null, 2) + '\n' });
  const r = install(dir);
  assert.equal(r.status, 0, r.stderr);
  const after = JSON.parse(readFileSync(join(dir, '.claude/settings.json'), 'utf8'));
  assert.equal(after.model, 'opus');
  assert.deepEqual(after.env, { FOO: 'bar' });
  assert.deepEqual(after.permissions.allow, ['Bash(ls)']);
  assert.ok(after.permissions.deny.includes('Read(./secrets/**)'), 'existing deny rule kept');
  assert.ok(after.permissions.deny.length > 1, 'new deny rules added');
});

test('criterion 6: a settings file with comments is not touched; stops with SETTINGS_PARSE, bytes identical', () => {
  const text = '{\n  // my comment\n  "model": "opus"\n}\n';
  const dir = makeProject({ '.claude/settings.json': text });
  const before = snapshot(dir);
  const { p } = planBlockedThenApply(dir);
  assert.ok(p.stdout.includes('SETTINGS_PARSE'), p.stdout);
  assert.deepEqual(snapshot(dir), before);
  assert.equal(readFileSync(join(dir, '.claude/settings.json'), 'utf8'), text);
});

test('criterion 8: a user agent without frontmatter still installs, with a warning only', () => {
  const dir = makeProject({ '.claude/agents/mine.md': 'No frontmatter here.\n' });
  const r = install(dir);
  assert.equal(r.status, 0, r.stderr);
  const v = kit(['validate', '--project', dir, '--json']);
  assert.equal(v.status, 0, v.stdout);
  /** @type {Array<{ level: string, code: string, path?: string, message: string }>} */
  const issues = JSON.parse(v.stdout);
  assert.ok(issues.length > 0, 'expected a warning');
  assert.ok(issues.every((i) => i.level === 'warning'), v.stdout);
  assert.ok(issues.some((i) => `${i.path ?? ''} ${i.message}`.includes('mine.md')), `no warning about mine.md: ${v.stdout}`);
  assert.equal(readFileSync(join(dir, '.claude/agents/mine.md'), 'utf8'), 'No frontmatter here.\n');
});

test('installing the same blueprint again exits 1 because of the harness record conflict', () => {
  const dir = makeProject();
  assert.equal(install(dir).status, 0);
  const before = snapshot(dir);
  const { p } = planBlockedThenApply(dir);
  assert.ok(p.stdout.includes('[conflict] .claude/harness-kit/feature.json'), p.stdout);
  assert.ok(p.stdout.includes('A harness with the same name already exists.'), p.stdout);
  assert.deepEqual(snapshot(dir), before, 'second install must not change anything');
});

test('the install result also passes the official validator', { skip: hasClaudeCli ? false : 'claude CLI is not on PATH' }, () => {
  const dir = makeProject();
  assert.equal(install(dir).status, 0);
  const r = spawnSync('claude', ['plugin', 'validate', dir], { encoding: 'utf8' });
  assert.equal(r.status, 0, (r.stdout ?? '') + (r.stderr ?? ''));
});

test('show --file and render --file print the file byte for byte on stdout as a real process, and nothing else', () => {
  const dir = makeProject();
  assert.equal(install(dir).status, 0);
  const agent = '.claude/agents/feature-tester.md';
  const installedText = readFileSync(join(dir, agent), 'utf8');
  const before = kit(['show', 'feature', '--file', agent, '--project', dir]);
  assert.deepEqual([before.status, before.stderr], [0, '']);
  assert.equal(before.stdout, installedText);
  const now = kit(['render', blueprintPath, '--file', agent, '--project', dir]);
  assert.deepEqual([now.status, now.stderr], [0, '']);
  assert.equal(now.stdout, installedText);
});

test('show --file of a file whose render changed after an update: the warning on stderr, the file alone on stdout', () => {
  const dir = makeProject();
  assert.equal(install(dir).status, 0);
  const agent = '.claude/agents/feature-tester.md';
  const rendered = readFileSync(join(dir, agent), 'utf8');
  // What an older harness-kit would have written: the disk and the record agree, the render of this version differs.
  const older = rendered.replace('\n## Procedure\n', '\n## Steps\n');
  assert.notEqual(older, rendered);
  writeFileSync(join(dir, agent), older);
  const recordPath = join(dir, '.claude/harness-kit/feature.json');
  const record = JSON.parse(readFileSync(recordPath, 'utf8'));
  record.files.find((/** @type {{ path: string }} */ f) => f.path === agent).sha256 = hashContent(older);
  writeFileSync(recordPath, JSON.stringify(record, null, 2));
  const shown = kit(['show', 'feature', '--file', agent, '--project', dir]);
  assert.equal(shown.status, 0);
  assert.equal(shown.stdout, rendered);
  assert.match(shown.stderr, /^Warning: harness-kit was updated after \.claude\/agents\/feature-tester\.md was written, [^\n]*\n$/);
});
