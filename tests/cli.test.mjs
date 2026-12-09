// @ts-check
// CLI tests: the plan -> apply (approval code) -> validate flow, error exit codes, and the JSON/usage contracts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { existsSync, rmSync, symlinkSync, writeFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { main, formatApplyResult, ROLLBACK_INCOMPLETE } from '../scripts/kit.mjs';
import { makeTempProject, removeTempProject } from './helpers.mjs';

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
