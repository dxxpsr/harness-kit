// @ts-check
// CLI tests: the plan -> apply (approval code) -> validate flow, error exit codes, and the JSON/usage contracts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { existsSync, mkdirSync, rmSync, symlinkSync, writeFileSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { main, formatApplyResult, ROLLBACK_INCOMPLETE } from '../scripts/kit.mjs';
import { loadBlogPair, makeTempProject, removeTempProject } from './helpers.mjs';

const NOW = '2026-12-09T00:00:00Z';
const bpPath = fileURLToPath(new URL('./fixtures/feature.blueprint.json', import.meta.url));
const home = makeTempProject({});

/** @param {string[]} args @param {string} cwd */
const run = async (args, cwd) => {
  /** @type {string[]} */ const out = [];
  /** @type {string[]} */ const err = [];
  const code = await main(args, { cwd, homeDir: home, now: NOW, out: (s) => out.push(s), err: (s) => err.push(s) });
  return { code, out: out.join('\n'), err: err.join('\n') };
};
/** @param {string} out */
const digestOf = (out) => /** @type {RegExpMatchArray} */ (out.match(/Approval code: (\w+)/))[1];

test('plan -> apply (approval code) -> validate success flow', async () => {
  const dir = makeTempProject({});
  const p = await run(['plan', bpPath], dir);
  assert.equal(p.code, 0);
  const a = await run(['apply', bpPath, '--approved', digestOf(p.out)], dir);
  assert.equal(a.code, 0);
  assert.match(a.out, /^Installed\./);
  assert.equal((await run(['validate'], dir)).code, 0);
  // The implementer and tester carry Bash on purpose, so a healthy install reports exactly these two warnings and no errors.
  assert.equal((await run(['validate'], dir)).out, [
    '[warning] AGENT_TOOL_BASH (.claude/agents/feature-implementer.md): tools includes Bash, so shell commands can be run. Review it in the preview.',
    '[warning] AGENT_TOOL_BASH (.claude/agents/feature-tester.md): tools includes Bash, so shell commands can be run. Review it in the preview.',
  ].join('\n'));
  removeTempProject(dir);
});

test('a different approval code writes nothing and exits 1', async () => {
  const dir = makeTempProject({});
  const r = await run(['apply', bpPath, '--approved', 'deadbeef0000'], dir);
  assert.equal(r.code, 1);
  assert.match(r.err + r.out, /Run plan again/);
  assert.match(r.err + r.out, /APPROVAL_MISMATCH/);
  assert.equal(existsSync(join(dir, '.claude')), false);
  removeTempProject(dir);
});

test('apply without an approval code exits 2', async () => assert.equal((await run(['apply', bpPath], process.cwd())).code, 2));
test('status prints JSON', async () => { const dir = makeTempProject({}); JSON.parse((await run(['status', '--project', dir], dir)).out); removeTempProject(dir); });

test('scan prints the scan report as JSON and exits 0', async () => {
  const dir = makeTempProject({
    'package.json': JSON.stringify({ devDependencies: { prettier: '3' } }), 'src/index.js': '', 'README.md': '# app\n',
    '.env': 'SECRET=fake-cli-secret', 'id_rsa': 'fake-cli-key',
  });
  try {
    const r = await run(['scan', '--project', dir], dir);
    assert.equal(r.code, 0, r.err);
    const report = JSON.parse(r.out);
    assert.deepEqual(Object.keys(report), ['projectDir', 'tooling', 'tree', 'docs', 'git', 'candidates', 'candidatesTruncated']);
    assert.equal(report.projectDir, dir);
    assert.deepEqual(report.tooling.formatters, ['prettier']);
    assert.deepEqual(report.tree, ['src/']);
    assert.deepEqual(report.docs, ['README.md']);
    assert.deepEqual(report.candidates, ['package.json', 'src/index.js', 'README.md']);
    assert.equal(report.candidatesTruncated, false);
    // The real git runs here; the temp folder may or may not sit inside a repository, so only the shape is checked.
    assert.ok(report.git.head === null || typeof report.git.head === 'string');
    assert.ok(Array.isArray(report.git.recentSubjects));
    for (const secret of ['fake-cli-secret', 'fake-cli-key', '".env"', 'id_rsa']) assert.ok(!r.out.includes(secret), secret);
  } finally {
    removeTempProject(dir);
  }
});

test('scan with a positional argument is a usage error (exit 2)', async () => {
  const dir = makeTempProject({});
  try {
    const r = await run(['scan', 'extra', '--project', dir], dir);
    assert.equal(r.code, 2);
    assert.match(r.err, /scan takes no positional arguments\./);
    assert.match(r.err, /kit\.mjs scan \[--project <dir>\]/);
    assert.equal(r.out, '');
  } finally {
    removeTempProject(dir);
  }
});
test('an unknown command exits 2', async () => assert.equal((await run(['oops'], process.cwd())).code, 2));

test('a missing or non-JSON blueprint exits 2', async () => {
  const dir = makeTempProject({ 'bad.json': 'not json' });
  assert.equal((await run(['plan', join(dir, 'nope.json')], dir)).code, 2);
  assert.equal((await run(['plan', join(dir, 'bad.json')], dir)).code, 2);
  removeTempProject(dir);
});

test('plan --json omits file contents; relative --project resolves against cwd', async () => {
  const dir = makeTempProject({});
  const r = await run(['plan', bpPath, '--json', '--project', '.'], dir);
  assert.equal(r.code, 0);
  const parsed = JSON.parse(r.out);
  assert.ok(parsed.entries.length > 0);
  assert.ok(parsed.entries.every((/** @type {object} */ e) => !('content' in e)));
  removeTempProject(dir);
});

/** Installs the feature harness into a fresh project, then deletes one agent file so validate has a real error. */
async function installedProjectMissingEditor() {
  const dir = makeTempProject({});
  const p = await run(['plan', bpPath], dir);
  assert.equal((await run(['apply', bpPath, '--approved', digestOf(p.out)], dir)).code, 0);
  rmSync(join(dir, '.claude/agents/feature-reviewer.md'));
  return dir;
}

test('validate exits exactly 1 and names the missing file', async () => {
  const dir = await installedProjectMissingEditor();
  const r = await run(['validate'], dir);
  assert.equal(r.code, 1);
  assert.match(r.out, /FILE_MISSING/);
  assert.match(r.out, /feature-reviewer\.md/);
  removeTempProject(dir);
});

test('validate --json parses and contains a FILE_MISSING issue', async () => {
  const dir = await installedProjectMissingEditor();
  const r = await run(['validate', '--json'], dir);
  assert.equal(r.code, 1);
  const issues = JSON.parse(r.out);
  assert.ok(issues.some((/** @type {{ code: string }} */ i) => i.code === 'FILE_MISSING'));
  removeTempProject(dir);
});

test('validate checks hooks against the recipes: a hand-changed hook prompt is a warning, so the exit code stays 0', async () => {
  const dir = makeTempProject({});
  const p = await run(['plan', bpPath], dir);
  assert.equal((await run(['apply', bpPath, '--approved', digestOf(p.out)], dir)).code, 0);
  const rel = '.claude/agents/feature-reviewer.md';
  const text = readFileSync(join(dir, rel), 'utf8');
  assert.ok(text.includes('one rework round only'));
  writeFileSync(join(dir, rel), text.replace('one rework round only', 'no rework limit'), 'utf8');
  const r = await run(['validate', '--json'], dir);
  assert.equal(r.code, 0);
  const found = JSON.parse(r.out).filter((/** @type {{ code: string }} */ i) => i.code === 'HOOK_NOT_FROM_RECIPE');
  assert.deepEqual(found.map((/** @type {{ level: string, path: string }} */ i) => [i.level, i.path]), [['warning', rel]]);
  removeTempProject(dir);
});

test('plan on a schema-invalid blueprint exits 1 with issues, not a crash', async () => {
  const dir = makeTempProject({ 'a.json': '{"name":1}', 'n.json': 'null', 'l.json': '[]' });
  for (const f of ['a.json', 'n.json', 'l.json']) {
    const r = await run(['plan', join(dir, f)], dir);
    assert.equal(r.code, 1, f);
    assert.doesNotMatch(r.err + r.out, /Unexpected error/);
    assert.match(r.err + r.out, /\[error\] \w+/);
  }
  assert.match((await run(['plan', join(dir, 'a.json')], dir)).err, /BP_NAME_INVALID/);
  removeTempProject(dir);
});

test('apply on an invalid blueprint reports validation issues, not APPROVAL_MISMATCH', async () => {
  const dir = makeTempProject({ 'n.json': 'null' });
  const r = await run(['apply', join(dir, 'n.json'), '--approved', 'x'], dir);
  assert.equal(r.code, 1);
  assert.doesNotMatch(r.err + r.out, /APPROVAL_MISMATCH/);
  assert.match(r.err, /\[error\]/);
  removeTempProject(dir);
});

test('plan --json on an invalid blueprint still prints parseable JSON and exits 1', async () => {
  const dir = makeTempProject({ 'a.json': '{"name":1}' });
  const r = await run(['plan', join(dir, 'a.json'), '--json'], dir);
  assert.equal(r.code, 1);
  assert.equal(JSON.parse(r.out).ok, false);
  removeTempProject(dir);
});

// --- Final-review regressions ---

const repoRoot = fileURLToPath(new URL('..', import.meta.url));

test('I2: kit.mjs run through a symlinked plugin folder still runs (no silent exit 0)', () => {
  const tmp = makeTempProject({});
  try {
    const link = join(tmp, 'plugin-link');
    symlinkSync(repoRoot, link, 'dir');
    const project = makeTempProject({});
    const r = spawnSync(process.execPath, [join(link, 'scripts', 'kit.mjs'), 'status', '--project', project], {
      encoding: 'utf8', env: { ...process.env, HOME: home, USERPROFILE: home },
    });
    assert.equal(r.status, 0, r.stderr);
    assert.notEqual(r.stdout, '', 'status printed nothing');
    assert.equal(JSON.parse(r.stdout).projectDir, project);
    removeTempProject(project);
  } finally {
    removeTempProject(tmp);
  }
});

test('M14: a --project folder that does not exist exits 2 for every command, and apply creates nothing', async () => {
  const base = makeTempProject({});
  const missing = join(base, 'no-such-project');
  for (const args of [['status'], ['scan'], ['validate'], ['plan', bpPath], ['apply', bpPath, '--approved', 'abc']]) {
    const r = await run([...args, '--project', missing], base);
    assert.equal(r.code, 2, args[0]);
    assert.match(r.err, /The project directory does not exist or is not a directory/, args[0]);
  }
  assert.equal(existsSync(missing), false);
  // A file is not a project folder either.
  writeFileSync(join(base, 'file.txt'), 'x');
  assert.equal((await run(['status', '--project', join(base, 'file.txt')], base)).code, 2);
  removeTempProject(base);
});

test('M15: a successful apply prints its warnings (the draft outside drafts/ is kept)', async () => {
  const dir = makeTempProject({});
  const p = await run(['plan', bpPath], dir);
  const a = await run(['apply', bpPath, '--approved', digestOf(p.out)], dir);
  assert.equal(a.code, 0);
  assert.match(a.out, /^Installed\./);
  assert.match(a.out, /\[warning\] APPLY_DRAFT_KEPT/);
  removeTempProject(dir);
});

test('M15: apply refused by the plan shows the plan errors and conflicts', async () => {
  const dir = makeTempProject({ '.claude/agents/feature-planner.md': 'different content' });
  const p = await run(['plan', bpPath], dir);
  assert.equal(p.code, 1);
  const a = await run(['apply', bpPath, '--approved', digestOf(p.out)], dir);
  assert.equal(a.code, 1);
  assert.match(a.err, /APPLY_PLAN_NOT_OK/);
  assert.match(a.err, /\[error\] PLAN_CONFLICT \(\.claude\/agents\/feature-planner\.md\)/);
  assert.match(a.err, /Nothing was written\.$/);
  assert.equal(readFileSync(join(dir, '.claude/agents/feature-planner.md'), 'utf8'), 'different content');
  removeTempProject(dir);
});

test('M1: an incomplete rollback is never reported as "Everything was rolled back."', () => {
  /** @type {import('../scripts/lib/types.mjs').ApplyResult} */
  const broken = {
    ok: false, written: [], rolledBack: true,
    issues: [
      { level: 'error', code: 'APPLY_WRITE_FAILED', message: 'Writing failed and some changes could not be undone: disk full' },
      { level: 'error', code: 'APPLY_ROLLBACK_FAILED', message: 'Could not restore .claude/settings.json: EACCES', path: '.claude/settings.json' },
    ],
  };
  const r = formatApplyResult(broken);
  assert.equal(r.stream, 'err');
  assert.ok(r.text.includes(ROLLBACK_INCOMPLETE));
  assert.ok(r.text.includes('  - .claude/settings.json: Could not restore .claude/settings.json: EACCES'));
  assert.ok(!r.text.includes('Everything was rolled back.'));
  // The two honest endings stay as they were.
  const undone = formatApplyResult({ ...broken, issues: [broken.issues[0]] });
  assert.ok(undone.text.endsWith('Everything was rolled back.'));
  const refused = formatApplyResult({ ok: false, written: [], rolledBack: false, issues: [{ level: 'error', code: 'APPLY_PLAN_NOT_OK', message: 'x' }] });
  assert.ok(refused.text.endsWith('Nothing was written.'));
});

test('I3: plan with envExceptions [] exits 0; with 11 exceptions it exits 1 with a blueprint error (no crash)', async () => {
  const bp = JSON.parse(readFileSync(bpPath, 'utf8'));
  const dir = makeTempProject({});
  bp.projectBaseline.envExceptions = [];
  writeFileSync(join(dir, 'empty.json'), JSON.stringify(bp));
  const ok = await run(['plan', join(dir, 'empty.json')], dir);
  assert.equal(ok.code, 0, ok.err);
  assert.doesNotMatch(ok.out, /--allow/);
  bp.projectBaseline.envExceptions = Array.from({ length: 11 }, (_, i) => `.env.n${i}.example`);
  writeFileSync(join(dir, 'many.json'), JSON.stringify(bp));
  const many = await run(['plan', join(dir, 'many.json')], dir);
  assert.equal(many.code, 1);
  assert.doesNotMatch(many.err + many.out, /Unexpected error/);
  assert.match(many.err, /BP_ENV_EXCEPTIONS_TOO_MANY/);
  removeTempProject(dir);
});

// --- Linked pairs (phase 3) ---

const PLAN_DRAFT = '.claude/harness-kit/drafts/blog-plan.blueprint.json';
const EXEC_DRAFT = '.claude/harness-kit/drafts/blog.blueprint.json';

/** A project with both drafts of the blog pair in the drafts folder; returns it with the absolute draft paths. */
function pairProject() {
  const [planning, execution] = loadBlogPair();
  const dir = makeTempProject({ [PLAN_DRAFT]: JSON.stringify(planning, null, 2), [EXEC_DRAFT]: JSON.stringify(execution, null, 2) });
  return { dir, planPath: join(dir, PLAN_DRAFT), execPath: join(dir, EXEC_DRAFT) };
}

test('plan and apply with two blueprint files install the linked pair; validate is clean and status shows the links', async () => {
  const { dir, planPath, execPath } = pairProject();
  const p = await run(['plan', planPath, execPath], dir);
  assert.equal(p.code, 0, p.err);
  assert.match(p.out, /^Harness plan: blog-plan \+ blog {2}\(linked pair · 2 harnesses · /);
  const a = await run(['apply', planPath, execPath, '--approved', digestOf(p.out)], dir);
  assert.equal(a.code, 0, a.err);
  assert.match(a.out, /^Installed\./);
  assert.doesNotMatch(a.out, /APPLY_DRAFT_KEPT/);
  assert.equal(existsSync(planPath), false);
  assert.equal(existsSync(execPath), false);
  const v = await run(['validate'], dir);
  assert.deepEqual([v.code, v.out], [0, 'No problems found.']);
  const status = JSON.parse((await run(['status'], dir)).out);
  assert.deepEqual(status.harnesses.map((/** @type {{ name: string, kind: string, links: unknown }} */ h) => [h.name, h.kind, h.links]), [
    ['blog-plan', 'planning', { feeds: ['blog'] }],
    ['blog', 'execution', { planFrom: 'blog-plan' }],
  ]);
  removeTempProject(dir);
});

test('the approval code of a pair covers both files: changing either one is APPROVAL_MISMATCH, and nothing is written', async () => {
  const { dir, planPath, execPath } = pairProject();
  const code = digestOf((await run(['plan', planPath, execPath], dir)).out);
  // The other order is a different plan (entries follow the argument order).
  const swapped = await run(['apply', execPath, planPath, '--approved', code], dir);
  assert.equal(swapped.code, 1);
  assert.match(swapped.err, /APPROVAL_MISMATCH/);
  const execution = JSON.parse(readFileSync(execPath, 'utf8'));
  execution.roles[1].body += '\nOne more line.\n';
  writeFileSync(execPath, JSON.stringify(execution));
  const changed = await run(['apply', planPath, execPath, '--approved', code], dir);
  assert.equal(changed.code, 1);
  assert.match(changed.err, /APPROVAL_MISMATCH/);
  assert.equal(existsSync(join(dir, '.claude/agents')), false);
  removeTempProject(dir);
});

test('plan and apply take one or two blueprint files: none or three is a usage error with the new usage lines', async () => {
  const { dir, planPath, execPath } = pairProject();
  for (const args of [['plan'], ['plan', planPath, execPath, bpPath], ['apply', '--approved', 'x'], ['apply', planPath, execPath, bpPath, '--approved', 'x']]) {
    const r = await run(args, dir);
    assert.equal(r.code, 2, args.join(' '));
    assert.ok(r.err.startsWith(`${args[0]} needs one blueprint file, or two for a linked planning and execution pair.\n`), r.err);
    assert.ok(r.err.includes('  kit.mjs plan <blueprint.json> [<blueprint.json>] [--project <dir>] [--json]'), r.err);
    assert.ok(r.err.includes('  kit.mjs apply <blueprint.json> [<blueprint.json>] --approved <approval-code> [--project <dir>]'), r.err);
  }
  assert.equal(existsSync(join(dir, '.claude/agents')), false);
  removeTempProject(dir);
});

test('a second blueprint file that is not valid JSON keeps the usual message', async () => {
  const { dir, planPath } = pairProject();
  writeFileSync(join(dir, 'bad.json'), '{ not json');
  const r = await run(['plan', planPath, join(dir, 'bad.json')], dir);
  assert.equal(r.code, 2);
  assert.match(r.err, /^Blueprint file is not valid JSON: /);
  removeTempProject(dir);
});

test('one linked blueprint alone exits 1 with LINK_TARGET_NOT_IN_PLAN; a broken pair exits 1 with the pair issues', async () => {
  const { dir, planPath, execPath } = pairProject();
  const alone = await run(['plan', execPath], dir);
  assert.equal(alone.code, 1);
  assert.match(alone.err, /^\[error\] LINK_TARGET_NOT_IN_PLAN \(links\.planFrom\): /);
  const two = await run(['plan', execPath, bpPath], dir);
  assert.equal(two.code, 1);
  assert.match(two.err, /\[error\] PAIR_INVALID: Two blueprints are installed together only as a linked pair/);
  assert.match(two.err, /\[error\] LINK_TARGET_NOT_IN_PLAN \(\[blog\] links\.planFrom\): /);
  const json = await run(['plan', planPath, execPath, '--json'], dir);
  assert.equal(json.code, 0);
  const parsed = JSON.parse(json.out);
  assert.equal(parsed.entries.filter((/** @type {{ kind: string }} */ e) => e.kind === 'record').length, 3);
  removeTempProject(dir);
});

test('a file whose JSON is an array of blueprints is one invalid blueprint, never a pair', async () => {
  const dir = makeTempProject({ 'both.json': JSON.stringify(loadBlogPair()) });
  const r = await run(['plan', join(dir, 'both.json')], dir);
  assert.equal(r.code, 1);
  assert.match(r.err, /^\[error\] BP_NOT_OBJECT: /);
  removeTempProject(dir);
});

// --- Edits (phase 4) ---

const EDIT_DRAFT = '.claude/harness-kit/drafts/feature.blueprint.json';
const PLANNER_AGENT = '.claude/agents/feature-planner.md';

/** A project with the feature harness installed through the CLI; returns it with the absolute edit draft path. */
async function installedFeature() {
  const dir = makeTempProject({});
  const code = digestOf((await run(['plan', bpPath], dir)).out);
  assert.equal((await run(['apply', bpPath, '--approved', code], dir)).code, 0);
  return { dir, draft: join(dir, EDIT_DRAFT) };
}

/** Writes the edit draft: the fixture with one more sentence in the planner body. @param {string} draft @param {object} [extra] */
function writeEditDraft(draft, extra = {}) {
  const bp = JSON.parse(readFileSync(bpPath, 'utf8'));
  bp.roles[0].body += '\nName the risks too.\n';
  mkdirSync(dirname(draft), { recursive: true });
  writeFileSync(draft, JSON.stringify({ ...bp, ...extra }, null, 2));
}

test('plan --edit and apply --edit change an installed harness: Updated., the backup folder, the draft consumed, validate clean', async () => {
  const { dir, draft } = await installedFeature();
  writeEditDraft(draft);
  // Without --edit the installed name is still a conflict (an install never replaces a harness).
  assert.equal((await run(['plan', draft], dir)).code, 1);
  const p = await run(['plan', draft, '--edit'], dir);
  assert.equal(p.code, 0, p.err);
  assert.match(p.out, /\[update\] \.claude\/agents\/feature-planner\.md/);
  const a = await run(['apply', draft, '--edit', '--approved', digestOf(p.out)], dir);
  assert.equal(a.code, 0, a.err);
  assert.equal(a.out, [
    'Updated.', `  ${PLANNER_AGENT}`, '  .claude/harness-kit/feature.json',
    'Backup: .claude/harness-kit/backups/20261209-000000/ (backup.json lists what changed)',
  ].join('\n'));
  assert.equal(existsSync(draft), false);
  assert.match(readFileSync(join(dir, PLANNER_AGENT), 'utf8'), /Name the risks too\./);
  assert.equal((await run(['validate'], dir)).code, 0);
  removeTempProject(dir);
});

test('plan --edit prints the edit preview; with --json it leaves out the edit context (blueprints and file contents)', async () => {
  const { dir, draft } = await installedFeature();
  writeEditDraft(draft);
  const p = await run(['plan', '--edit', draft], dir);
  assert.equal(p.code, 0, p.err);
  assert.ok(p.out.startsWith('Harness plan: feature  (edit · execution harness · 4 roles · 13 files · 1 hooks · project protection on)\n\n[Changes · feature]\n~ role planner: body\n'), p.out);
  const j = await run(['plan', '--edit', draft, '--json'], dir);
  assert.equal(j.code, 0, j.err);
  const parsed = JSON.parse(j.out);
  assert.equal(parsed.edit, true);
  assert.equal('editContext' in parsed, false);
  assert.equal(parsed.digest, digestOf(p.out));
  removeTempProject(dir);
});

test('apply --edit is refused with APPROVAL_MISMATCH when a file changed again after the preview', async () => {
  const { dir, draft } = await installedFeature();
  const agent = join(dir, PLANNER_AGENT);
  writeFileSync(agent, `${readFileSync(agent, 'utf8')}\nMine.\n`);
  const current = readFileSync(agent, 'utf8');
  const { hashContent } = await import('../scripts/lib/fsutil.mjs');
  writeEditDraft(draft, { overrides: [{ path: PLANNER_AGENT, baseHash: hashContent(current), content: `${current}Name the risks too.\n` }] });
  const p = await run(['plan', '--edit', draft], dir);
  assert.equal(p.code, 0, p.err);
  writeFileSync(agent, `${current}Changed again.\n`);
  const a = await run(['apply', '--edit', draft, '--approved', digestOf(p.out)], dir);
  assert.equal(a.code, 1);
  assert.match(a.err, /APPROVAL_MISMATCH/);
  assert.equal(readFileSync(agent, 'utf8'), `${current}Changed again.\n`);
  assert.equal(existsSync(join(dir, '.claude/harness-kit/backups')), false);
  removeTempProject(dir);
});

test('show prints the harness as JSON; an unknown name exits 1 with HARNESS_NOT_FOUND; a missing name exits 2', async () => {
  const { dir } = await installedFeature();
  const s = await run(['show', 'feature'], dir);
  assert.equal(s.code, 0, s.err);
  const report = JSON.parse(s.out);
  assert.deepEqual([report.name, report.kind, report.createdAt, report.files.length], ['feature', 'execution', NOW, 11]);
  assert.ok(report.files.every((/** @type {{ state: string }} */ f) => f.state === 'unchanged'));
  const missing = await run(['show', 'nope', '--project', dir], process.cwd());
  assert.equal(missing.code, 1);
  assert.match(missing.err, /^\[error\] HARNESS_NOT_FOUND: No harness named 'nope' is installed in this project\./);
  for (const args of [['show'], ['show', 'a', 'b']]) {
    const r = await run(args, dir);
    assert.equal(r.code, 2);
    assert.ok(r.err.startsWith('show needs exactly one harness name.\n'), r.err);
    assert.ok(r.err.includes('  kit.mjs show <name> [--project <dir>]'));
  }
  removeTempProject(dir);
});

/**
 * Runs the CLI with a `write` that keeps the printed file exactly as it is (show --file and render print there).
 * @param {string[]} args
 * @param {string} cwd
 */
const runFile = async (args, cwd) => {
  /** @type {string[]} */ const out = [];
  /** @type {string[]} */ const err = [];
  /** @type {string[]} */ const written = [];
  const code = await main(args, {
    cwd, homeDir: home, now: NOW, out: (s) => out.push(s), err: (s) => err.push(s), write: (s) => written.push(s),
  });
  return { code, out: out.join('\n'), err: err.join('\n'), file: written.join('') };
};

test('show --file and render --file print the file before and now as plain text; a conflict plan still renders; nothing is written', async () => {
  const { dir, draft } = await installedFeature();
  const agent = join(dir, PLANNER_AGENT);
  const installedText = readFileSync(agent, 'utf8');
  writeFileSync(agent, `${installedText}\nMine.\n`);
  writeEditDraft(draft);
  // The change touches the planner, which the user edited: a conflict whose reason names both commands.
  const p = await run(['plan', '--edit', draft], dir);
  assert.equal(p.code, 1);
  assert.ok(p.out.includes(`Run kit.mjs show feature --file ${PLANNER_AGENT} (what harness-kit wrote before) and kit.mjs render <your drafts> --edit --file ${PLANNER_AGENT} (what it would write now)`), p.out);

  const before = await runFile(['show', 'feature', '--file', PLANNER_AGENT], dir);
  assert.deepEqual([before.code, before.out, before.err], [0, '', '']);
  assert.equal(before.file, installedText);
  // An absolute path inside the project names the same file.
  assert.equal((await runFile(['show', 'feature', '--file', agent], dir)).file, installedText);

  const now = await runFile(['render', '--edit', draft, '--file', PLANNER_AGENT], dir);
  assert.deepEqual([now.code, now.out, now.err], [0, '', '']);
  // The requested change and the generated text, without the user's change.
  assert.match(now.file, /\nName the risks too\.\n/);
  assert.doesNotMatch(now.file, /Mine\./);
  assert.equal(now.file.split('# Planner')[0], installedText.split('# Planner')[0]);
  assert.ok(now.file.endsWith(installedText.slice(installedText.indexOf('## Procedure'))), now.file);
  // The same file through an override: the plan writes the override, render still prints the render.
  const { hashContent } = await import('../scripts/lib/fsutil.mjs');
  const merged = now.file.replace('## Procedure', 'Mine.\n\n## Procedure');
  writeEditDraft(draft, { overrides: [{ path: PLANNER_AGENT, baseHash: hashContent(readFileSync(agent, 'utf8')), content: merged }] });
  assert.equal((await run(['plan', '--edit', draft], dir)).code, 0);
  assert.equal((await runFile(['render', '--edit', draft, '--file', PLANNER_AGENT], dir)).file, now.file);

  // Without `write`, the file goes to out without its last line break.
  assert.equal((await run(['show', 'feature', '--file', PLANNER_AGENT], dir)).out, installedText.slice(0, -1));
  // Read-only: the draft is still there, nothing was backed up, the user's file is unchanged.
  assert.equal(existsSync(draft), true);
  assert.equal(existsSync(join(dir, '.claude/harness-kit/backups')), false);
  assert.equal(readFileSync(agent, 'utf8'), `${installedText}\nMine.\n`);
  removeTempProject(dir);
});

test('show --file and render --file errors: unknown harness or path, blueprint errors like plan (exit 1)', async () => {
  const { dir, draft } = await installedFeature();
  writeEditDraft(draft);
  const unknown = await runFile(['show', 'nope', '--file', PLANNER_AGENT], dir);
  assert.deepEqual([unknown.code, unknown.file], [1, '']);
  assert.match(unknown.err, /^\[error\] HARNESS_NOT_FOUND: No harness named 'nope'/);
  for (const args of [['show', 'feature'], ['render', '--edit', draft]]) {
    const r = await runFile([...args, '--file', '.claude/agents/feature-nope.md'], dir);
    assert.deepEqual([r.code, r.file], [1, ''], args.join(' '));
    assert.match(r.err, /^\[error\] FILE_NOT_RENDERED \(\.claude\/agents\/feature-nope\.md\): '\.claude\/agents\/feature-nope\.md' is not an agent or skill file /);
    assert.ok(r.err.includes(PLANNER_AGENT), r.err);
  }
  // A draft that fails its checks renders nothing: its issues are printed as plan prints them.
  writeFileSync(draft, JSON.stringify({ ...JSON.parse(readFileSync(bpPath, 'utf8')), roles: [] }));
  const broken = await runFile(['render', '--edit', draft, '--file', PLANNER_AGENT], dir);
  const brokenPlan = await run(['plan', '--edit', draft], dir);
  assert.deepEqual([broken.code, broken.file, brokenPlan.code], [1, '', 1]);
  assert.match(broken.err, /^\[error\] BP_/);
  assert.equal(broken.err, brokenPlan.err);
  // Without --edit, render prints what the install plan of the same blueprint renders (here every file is a conflict).
  const install = await runFile(['render', bpPath, '--file', PLANNER_AGENT], dir);
  assert.equal(install.code, 0, install.err);
  assert.equal(install.file, readFileSync(join(dir, PLANNER_AGENT), 'utf8'));
  removeTempProject(dir);
});

test('--file is only for show and render; render needs --file and takes no --approved, --json or --protection', async () => {
  const dir = makeTempProject({});
  /** @type {Array<[string[], string]>} */
  const cases = [
    [['render', bpPath], 'render needs --file <path>: the agent or skill file to print.'],
    [['render', bpPath, '--file', 'x', '--approved', 'abc'], 'render takes no --approved: it prints a file and writes nothing.'],
    [['render', bpPath, '--file', 'x', '--json'], 'render takes no --json: it prints the file itself.'],
    [['render', '--protection', 'off', '--file', 'x'], 'render does not take --protection.'],
    [['render', '--file', 'x'], 'render needs one blueprint file, or two for a linked planning and execution pair.'],
    [['render', '--edit', '--file', 'x'], 'render --edit needs at least one blueprint file or --remove <name>.'],
    [['plan', bpPath, '--file', 'x'], 'plan does not take --file.'],
    [['status', '--file', 'x'], 'status does not take --file.'],
    [['show', 'feature', '--file', ''], '--file needs the path of an agent or skill file, such as .claude/agents/<name>.md.'],
    [['show', 'feature', '--file', 'x', '--json'], 'show --file takes no --json: it prints the file itself.'],
  ];
  for (const [args, message] of cases) {
    const r = await run([...args, '--project', dir], dir);
    assert.equal(r.code, 2, args.join(' '));
    assert.ok(r.err.startsWith(`${message}\n`), r.err);
    assert.ok(r.err.includes('  kit.mjs show <name> --file <path> [--project <dir>]'), r.err);
    assert.ok(r.err.includes('  kit.mjs render --edit [<blueprint.json>...] [--remove <name>]... --file <path> [--project <dir>]'), r.err);
  }
  assert.equal(existsSync(join(dir, '.claude')), false);
  removeTempProject(dir);
});

test('--edit and --remove are only for plan and apply; the usage lists the edit forms', async () => {
  const dir = makeTempProject({});
  for (const [flag, args] of [['--edit', ['--edit']], ['--remove', ['--remove', 'feature']]]) {
    for (const command of ['status', 'scan', 'validate', 'show']) {
      const r = await run([command, ...args], dir);
      assert.equal(r.code, 2, command);
      assert.ok(r.err.startsWith(`${command} does not take ${flag}.\n`), r.err);
      assert.ok(r.err.includes('  kit.mjs plan --edit [<blueprint.json>...] [--remove <name>]... [--project <dir>] [--json]'), r.err);
      assert.ok(r.err.includes('  kit.mjs apply --edit [<blueprint.json>...] [--remove <name>]... --approved <approval-code> [--project <dir>]'), r.err);
      assert.ok(r.err.includes('    (--remove implies --edit; an edit takes at least one blueprint file or --remove)'), r.err);
    }
  }
  removeTempProject(dir);
});

test('an edit needs at least one blueprint or --remove, and --remove needs a name', async () => {
  const dir = makeTempProject({});
  for (const args of [['plan', '--edit'], ['apply', '--edit', '--approved', 'x']]) {
    const r = await run(args, dir);
    assert.equal(r.code, 2, args.join(' '));
    assert.ok(r.err.startsWith(`${args[0]} --edit needs at least one blueprint file or --remove <name>.\n`), r.err);
  }
  const empty = await run(['plan', '--remove', ''], dir);
  assert.equal(empty.code, 2);
  assert.ok(empty.err.startsWith('--remove needs a harness name.\n'), empty.err);
  // Without --edit and --remove, the install forms keep their rule and message.
  const install = await run(['plan', bpPath, bpPath, bpPath], dir);
  assert.ok(install.err.startsWith('plan needs one blueprint file, or two for a linked planning and execution pair.\n'), install.err);
  removeTempProject(dir);
});

test('plan --remove and apply --remove take a harness out: Updated., Deleted, the backup, validate clean; unknown names exit 1', async () => {
  const { dir } = await installedFeature();
  const unknown = await run(['plan', '--remove', 'nope'], dir);
  assert.equal(unknown.code, 1);
  assert.match(unknown.err, /^\[error\] HARNESS_NOT_FOUND: --remove names 'nope', but no harness of that name is installed in this project\. Installed harnesses: feature\./);
  // --remove implies --edit.
  const p = await run(['plan', '--remove', 'feature'], dir);
  assert.equal(p.code, 0, p.err);
  assert.ok(p.out.startsWith('Harness plan: remove feature  (1 harnesses · 11 files · project protection already installed, kept)\n\n== removed: feature  (execution harness · its 11 files move to the backup)\n'), p.out);
  const j = await run(['plan', '--remove', 'feature', '--json'], dir);
  assert.equal(JSON.parse(j.out).digest, digestOf(p.out));
  assert.equal(JSON.parse(j.out).edit, true);
  const a = await run(['apply', '--remove', 'feature', '--approved', digestOf(p.out)], dir);
  assert.equal(a.code, 0, a.err);
  const lines = a.out.split('\n');
  assert.deepEqual(lines.slice(0, 2), ['Updated.', 'Deleted (moved to the backup):']);
  assert.ok(lines.includes('  .claude/harness-kit/feature.json'));
  assert.ok(lines.includes(`  ${PLANNER_AGENT}`));
  assert.equal(lines[lines.length - 1], 'Backup: .claude/harness-kit/backups/20261209-000000/ (backup.json lists what changed)');
  assert.equal(existsSync(join(dir, PLANNER_AGENT)), false);
  assert.equal(existsSync(join(dir, '.claude/hooks/harness-kit/env-guard.mjs')), true);
  assert.equal((await run(['validate'], dir)).out, 'No problems found.');
  removeTempProject(dir);
});

test('several blueprints and a removal in one edit: unlink a pair side and remove the other, approved as one', async () => {
  const { dir, planPath, execPath } = pairProject();
  const install = await run(['plan', planPath, execPath], dir);
  assert.equal((await run(['apply', planPath, execPath, '--approved', digestOf(install.out)], dir)).code, 0);
  // The planning side without its link, plus a new harness, while removing the execution side.
  const [planning] = loadBlogPair();
  delete planning.links;
  const draftPlan = join(dir, '.claude/harness-kit/drafts/blog-plan.blueprint.json');
  mkdirSync(dirname(draftPlan), { recursive: true });
  writeFileSync(draftPlan, JSON.stringify(planning));
  const before = await run(['plan', '--remove', 'blog'], dir);
  assert.equal(before.code, 1);
  assert.match(before.err, /^\[error\] LINKED_PEER_NOT_IN_PLAN: The installed harness 'blog-plan' links to 'blog'/);
  const p = await run(['plan', draftPlan, bpPath, '--remove', 'blog'], dir);
  assert.equal(p.code, 0, p.err);
  assert.ok(p.out.startsWith('Harness plan: edit blog-plan; install feature; remove blog  (3 harnesses · '), p.out);
  const a = await run(['apply', draftPlan, bpPath, '--remove', 'blog', '--approved', digestOf(p.out)], dir);
  assert.equal(a.code, 0, a.err);
  assert.equal(existsSync(draftPlan), false, 'the draft is consumed');
  assert.equal(existsSync(join(dir, '.claude/skills/blog/SKILL.md')), false);
  assert.equal(existsSync(join(dir, '.claude/skills/feature/SKILL.md')), true);
  assert.doesNotMatch(readFileSync(join(dir, '.claude/skills/blog-plan/SKILL.md'), 'utf8'), /After the handoff/);
  assert.equal((await run(['validate'], dir)).code, 0);
  removeTempProject(dir);
});

test('formatApplyResult of an edit lists the deleted files and the backup; an install result is unchanged', () => {
  const edit = formatApplyResult({ ok: true, written: ['a'], rolledBack: false, issues: [], deleted: ['b', 'c'], backupDir: '.claude/harness-kit/backups/x' });
  assert.deepEqual(edit, { stream: 'out', text: 'Updated.\n  a\nDeleted (moved to the backup):\n  b\n  c\nBackup: .claude/harness-kit/backups/x/ (backup.json lists what changed)' });
  assert.equal(formatApplyResult({ ok: true, written: [], rolledBack: false, issues: [], deleted: [], backupDir: null }).text, 'Updated.');
  assert.equal(formatApplyResult({ ok: true, written: ['a'], rolledBack: false, issues: [] }).text, 'Installed.\n  a');
});

test('plan --protection and apply --protection change the protection: preview, Updated., the backup, validate clean; a later install keeps it', async () => {
  const dir = makeTempProject({});
  try {
    const install = await run(['plan', bpPath, '--project', dir], dir);
    assert.equal((await run(['apply', bpPath, '--approved', digestOf(install.out), '--project', dir], dir)).code, 0);

    const p = await run(['plan', '--protection', 'deny-only', '--project', dir], dir);
    assert.equal(p.code, 0, p.err);
    assert.ok(p.out.startsWith('Protection plan  (full ⇒ deny-only)\n'), p.out);
    const json = await run(['plan', '--protection', 'deny-only', '--project', dir, '--json'], dir);
    const parsed = JSON.parse(json.out);
    assert.equal(parsed.digest, digestOf(p.out));
    assert.deepEqual(parsed.protection, { current: 'full', target: 'deny-only', currentExceptions: ['.env.example'], targetExceptions: ['.env.example'] });
    assert.equal(parsed.entries.every((/** @type {Record<string, unknown>} */ e) => !('content' in e)), true);

    // Another level than the one previewed is another plan.
    const wrong = await run(['apply', '--protection', 'off', '--approved', digestOf(p.out), '--project', dir], dir);
    assert.equal(wrong.code, 1);
    assert.match(wrong.err, /^APPROVAL_MISMATCH/);
    const a = await run(['apply', '--protection', 'deny-only', '--approved', digestOf(p.out), '--project', dir], dir);
    assert.equal(a.code, 0, a.err);
    assert.equal(a.out, [
      'Updated.', '  .claude/harness-kit/_project.json', '  .claude/settings.json',
      'Deleted (moved to the backup):', '  .claude/hooks/harness-kit/env-guard.mjs',
      'Backup: .claude/harness-kit/backups/20261209-000000/ (backup.json lists what changed)',
    ].join('\n'));
    assert.equal((await run(['validate', '--project', dir], dir)).code, 0);

    const exceptions = await run(['plan', '--protection', 'full', '--env-exception', '.env.sample', '--env-exception', '.env.example', '--project', dir], dir);
    assert.equal(exceptions.code, 0, exceptions.err);
    assert.ok(exceptions.out.includes('\n Exceptions: .env.example ⇒ .env.sample, .env.example\n'), exceptions.out);
    const invalid = await run(['plan', '--protection', 'full', '--env-exception', '.env.local', '--project', dir], dir);
    assert.equal(invalid.code, 1);
    assert.match(invalid.err, /^\[error\] BP_ENV_EXCEPTION_INVALID \(--env-exception\): The env exception "\.env\.local" cannot be used\./);

    // A later install of another harness follows the choice.
    const other = join(dir, 'other.json');
    writeFileSync(other, JSON.stringify({ ...JSON.parse(readFileSync(bpPath, 'utf8')), name: 'other', workDir: 'work/other' }));
    const later = await run(['plan', other, '--project', dir], dir);
    assert.equal(later.code, 0, later.err);
    assert.ok(later.out.includes('\n kept as you set it (deny-only); this plan does not change it\n'), later.out);
  } finally {
    removeTempProject(dir);
  }
});

test('--protection takes a known level and no blueprint, --edit or --remove; --env-exception needs it; other commands refuse both', async () => {
  const dir = makeTempProject({});
  /** @type {Array<[string[], string]>} */
  const cases = [
    [['plan', '--protection', 'on'], '--protection takes one of full, deny-only, off.'],
    [['plan', '--protection', ''], '--protection takes one of full, deny-only, off.'],
    [['plan', bpPath, '--protection', 'off'], '--protection takes no blueprint files: it changes the project protection only.'],
    [['plan', '--protection', 'off', '--edit'], '--protection cannot be combined with --edit or --remove: change the protection in a plan of its own.'],
    [['apply', '--protection', 'full', '--remove', 'feature', '--approved', 'x'], '--protection cannot be combined with --edit or --remove: change the protection in a plan of its own.'],
    [['plan', '--protection', 'off', '--env-exception', '.env.example'], '--protection off takes no --env-exception: with the protection off there is nothing to make an exception to.'],
    [['plan', '--env-exception', '.env.example'], '--env-exception needs --protection <full|deny-only>.'],
    [['plan', bpPath, '--env-exception', '.env.example'], '--env-exception needs --protection <full|deny-only>.'],
    [['apply', '--protection', 'full'], 'apply needs --approved <approval-code>.'],
    [['validate', '--protection', 'off'], 'validate does not take --protection.'],
    [['status', '--env-exception', '.env.example'], 'status does not take --env-exception.'],
  ];
  for (const [args, message] of cases) {
    const r = await run([...args, '--project', dir], dir);
    assert.equal(r.code, 2, args.join(' '));
    assert.ok(r.err.startsWith(`${message}\n`), r.err);
    assert.ok(r.err.includes('  kit.mjs plan --protection <full|deny-only|off> [--env-exception <name>]... [--project <dir>] [--json]'), r.err);
    assert.ok(r.err.includes('  kit.mjs apply --protection <full|deny-only|off> [--env-exception <name>]... --approved <approval-code> [--project <dir>]'), r.err);
  }
  assert.equal(existsSync(join(dir, '.claude')), false);
  removeTempProject(dir);
});
