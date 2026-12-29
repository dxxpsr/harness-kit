// @ts-check
// Docs (0.3.0, 0.3.1): every execution harness ends a finished task by bringing the project docs the spec names up to
// date, and one with `docsDir` also writes a committed result doc per feature. These tests cover the blueprint checks, the
// generated procedure and method skill, the planning side of a pair, the preview, the change list of an edit and the
// `docs` command of the helper script.
// Why: committed documents must hold results only; process details (task paths, AC numbers, handoffs) leaked into a
// user's committed planning folder because no step of the harness wrote result documents.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { execFileSync, spawnSync as spawn } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateBlueprint } from '../scripts/lib/blueprint.mjs';
import { checkPlanBlueprints } from '../scripts/lib/links.mjs';
import { computePlan } from '../scripts/lib/plan.mjs';
import { formatPreview } from '../scripts/lib/preview.mjs';
import { describeChanges } from '../scripts/lib/changes.mjs';
import { loadRecipes } from '../scripts/lib/recipes.mjs';
import {
  docsRoleOf, renderFailureSection, renderFolderSection, renderMethodBody, renderProcedureSection, renderTeamSection,
} from '../scripts/lib/orchestrator.mjs';
import { loadBlogPair, makeTempProject, removeTempProject } from './helpers.mjs';

/** @typedef {import('../scripts/lib/types.mjs').Blueprint} Blueprint */

const recipes = loadRecipes(fileURLToPath(new URL('../recipes', import.meta.url)));
const TOOL = fileURLToPath(new URL('../tools/sdd.mjs', import.meta.url));
/** @returns {Blueprint} the feature-development template, which has docsDir */
const template = () => JSON.parse(readFileSync(fileURLToPath(new URL('../templates/feature-development.json', import.meta.url)), 'utf8'));
/** @param {Blueprint} bp @returns {Blueprint} the same blueprint without docsDir */
const withoutDocs = (bp) => { const copy = structuredClone(bp); delete copy.docsDir; return copy; };
/** @param {Blueprint} bp @returns {string[]} */
const codesOf = (bp) => validateBlueprint(bp, { recipes }).map((i) => `${i.code} ${i.path}`);

test('docsDir: a safe folder outside .work/, .claude/ and the task folders, on execution blueprints only', () => {
  const bp = template();
  assert.equal(bp.docsDir, 'docs/feature');
  assert.deepEqual(codesOf(bp), []);
  assert.deepEqual(codesOf(withoutDocs(bp)), [], 'optional');
  assert.deepEqual(codesOf({ ...bp, docsDir: null }), [], 'null counts as absent');
  const cases = /** @type {Array<[unknown, string]>} */ ([
    ['', 'BP_FIELD_MISSING docsDir'],
    [7, 'BP_FIELD_MISSING docsDir'],
    ['/docs', 'BP_DOCSDIR_UNSAFE docsDir'],
    ['../docs', 'BP_DOCSDIR_UNSAFE docsDir'],
    ['docs\\feature', 'BP_DOCSDIR_UNSAFE docsDir'],
    ['.work', 'BP_DOCSDIR_NOT_COMMITTED docsDir'],
    ['.work/docs', 'BP_DOCSDIR_NOT_COMMITTED docsDir'],
    ['.Claude/docs', 'BP_DOCSDIR_NOT_COMMITTED docsDir'],
    ['docs/!`ls`', 'BP_DYNAMIC_COMMAND docsDir'],
  ]);
  for (const [docsDir, code] of cases) assert.deepEqual(codesOf({ ...bp, docsDir: /** @type {any} */ (docsDir) }), [code], String(docsDir));
  // The task folders and the result docs never share a folder, either way round.
  assert.deepEqual(codesOf({ ...bp, workDir: 'work', docsDir: 'work/docs' }), ['BP_DOCSDIR_OVERLAP docsDir']);
  assert.deepEqual(codesOf({ ...bp, workDir: 'docs/feature/tasks' }), ['BP_DOCSDIR_OVERLAP docsDir']);
  assert.deepEqual(codesOf({ ...bp, docsDir: 'docs/feature-notes' }), [], 'segments, not prefixes');
  const [planning] = loadBlogPair();
  assert.deepEqual(codesOf({ ...planning, docsDir: 'docs/feature' }), ['BP_FIELD_NOT_FOR_KIND docsDir']);
});

test('a pair: the planning notes never go into the execution side\'s result docs', () => {
  const [planning, execution] = loadBlogPair();
  const docs = { ...execution, docsDir: 'docs/blog' };
  assert.deepEqual(checkPlanBlueprints([planning, docs]).map((i) => i.code), []);
  const issues = checkPlanBlueprints([{ ...planning, outputsDir: 'docs/blog/plan' }, docs]);
  assert.deepEqual(issues.map((i) => i.code), ['PAIR_INVALID']);
  assert.match(issues[0].message, /'docs\/blog\/plan' \(outputsDir of 'blog-plan'\) and 'docs\/blog' \(docsDir of 'blog'\)/);
});

test('the procedure: the docs step by the spec agent after a verification without failures, checked, then the report', () => {
  const bp = template();
  const procedure = renderProcedureSection(bp);
  const verify = procedure.indexOf('### 5. Verification');
  const docs = procedure.indexOf('### Docs — `feature-spec-writer`');
  const report = procedure.indexOf('### Report (you)');
  assert.ok(verify > 0 && docs > verify && report > docs, 'verification, docs, report');
  const step = procedure.slice(docs, report);
  assert.match(step, /Only after a verification without a failed criterion/);
  assert.match(step, /A stopped task changes no doc/);
  assert.match(step, /with SendMessage/);
  assert.match(step, /the result docs under `docs\/feature\/` and the project docs the change made outdated/);
  assert.ok(step.includes('`node .claude/skills/feature-sdd/sdd.mjs docs --work .work/sdd <the docs>`'));
  assert.match(step, /a doc of the list left unchanged without a reason/);
  assert.match(procedure, /Show the user the acceptance criteria \(number and one line each\), where the result goes, the docs it creates or updates, and the open questions\./);
  assert.match(procedure.slice(report), /the docs created or updated \(and any doc of the list left unchanged, with the reason\)/);
  assert.match(renderTeamSection(bp), /\| `feature-spec-writer` \| opus \| 1 spec, 2 contract, docs \| `01_spec-writer_spec\.md`, `02_spec-writer_contract\.md`, the docs the spec names, result docs in `docs\/feature\/` included \|/);
  assert.match(renderFolderSection(bp), /with the project docs kept current and the result docs in `docs\/feature\/` \(committed; see the Docs step\)/);
  assert.match(renderFailureSection(bp), /The docs check still finds process details/);
  assert.equal(docsRoleOf(bp), 'spec-writer');

  // Without docsDir the docs step stays, for the project docs only; a planning harness has none.
  const plain = withoutDocs(bp);
  const plainStep = renderProcedureSection(plain);
  assert.match(plainStep, /### Docs — `feature-spec-writer`/);
  assert.match(plainStep, /output: the project docs the spec's `Docs` line names, which the change made outdated/);
  assert.match(renderTeamSection(plain), /1 spec, 2 contract, docs \| `01_spec-writer_spec\.md`, `02_spec-writer_contract\.md`, the docs the spec names \|/);
  assert.doesNotMatch([plainStep, renderTeamSection(plain), renderFolderSection(plain), renderMethodBody(plain)].join('\n'), /result docs|Result docs/);
  assert.equal(docsRoleOf(loadBlogPair()[0]), null);
});

test('the method skill: the Docs line of the spec, the docs rules, the result doc format, and the check', () => {
  const body = renderMethodBody(template());
  assert.ok(body.includes('- Docs: <the result docs it creates or updates (docs/feature/<group>/<feature>.md) and the project docs the change makes outdated (README, docs/, API docs), each new or updated>, or none and why'));
  const section = body.slice(body.indexOf('\n## Docs\n'), body.indexOf('## What each step records'));
  assert.match(section, /look through the project's docs \(`README\*`, `docs\/`, API references, usage guides\)/);
  assert.match(section, /\*\*The current state only\*\*/);
  assert.match(section, /\*\*`CHANGELOG\.md`\*\*: only when the project already keeps one, add one entry/);
  assert.match(section, /\*\*`CLAUDE\.md`\*\* and other instruction files for agents: only when the spec names one/);
  for (const never of ['`.work/`', 'task names', '`AC-<n>` numbers', '`_v2` files', '`00_input.md`', '`handoff.md`', 'dates of changes outside a changelog', "the user's words", 'change history']) {
    assert.ok(section.includes(never), never);
  }
  assert.ok(section.includes('`node .claude/skills/feature-sdd/sdd.mjs docs --work .work/sdd <file>...`'));
  const result = section.slice(section.indexOf('### Result docs'));
  for (const heading of ['# <feature>', '## What it does', '## Rules', '## States', '## Limits', '## Code']) {
    assert.ok(result.includes(`\n${heading}\n`), heading);
  }
  assert.ok(result.includes('- <a rule that always holds> (checked by <the test file>)'));
  assert.match(result, /`<group>` is a product area .*not the area column of the AC table/);
  // Without tests the rules name how they are checked instead; without docsDir there is no result doc format.
  const review = { ...template(), tdd: undefined, flow: template().flow.filter((f) => f.stage !== 'tests').map((f, i) => ({ ...f, step: i + 1 })) };
  assert.ok(renderMethodBody(review).includes('(checked by <how it is checked>)'));
  const plain = renderMethodBody(withoutDocs(template()));
  assert.ok(plain.includes('- Docs: <the project docs the change makes outdated (README, docs/, API docs), each new or updated>, or none and why'));
  assert.ok(plain.includes('\n## Docs\n'));
  assert.equal(plain.includes('### Result docs'), false);
});

test('an execution spec role whose output-check has no Docs item gets BP_DOCS_UNCHECKED', () => {
  const bp = template();
  assert.deepEqual(codesOf(bp), []);
  const hooks = bp.hooks.map((h) => (h.scope === 'role:spec-writer' ? { ...h, params: { checklist: h.params.checklist.filter((/** @type {string} */ i) => !i.startsWith('Docs:')) } } : h));
  assert.deepEqual(codesOf({ ...bp, hooks }), ['BP_DOCS_UNCHECKED hooks']);
  assert.deepEqual(codesOf({ ...bp, hooks: hooks.filter((h) => h.scope !== 'role:spec-writer') }), [], 'no output-check: nothing to label');
});

test('a planning harness that feeds an execution harness with docsDir starts its research and options from the result docs', () => {
  const [planning] = loadBlogPair();
  const line = ' Also give it `docs/blog/`: the result docs, which describe what is built now.';
  const linked = renderProcedureSection(planning, { docsDir: 'docs/blog' });
  assert.equal(linked.split(line).length - 1, 2, 'research and options');
  assert.ok(linked.split('\n').find((l) => l.startsWith('1. Choose the angles'))?.endsWith(line));
  assert.ok(linked.split('\n').find((l) => l.startsWith('1. Delegate the options'))?.endsWith(line));
  assert.equal(renderProcedureSection(planning, { docsDir: null }), renderProcedureSection(planning));
  assert.doesNotMatch(renderProcedureSection(planning), /result docs/);

  // Installed as a pair, the planning entry skill names the execution harness's folder.
  const [p, e] = loadBlogPair();
  const dir = makeTempProject({});
  const plan = computePlan(dir, [p, { ...e, docsDir: 'docs/blog' }], { recipes, homeDir: makeTempProject({}), now: '2026-12-14T00:00:00Z', kitVersion: '0.3.0' });
  assert.equal(plan.ok, true, JSON.stringify(plan.issues));
  const entry = plan.entries.find((x) => x.path === '.claude/skills/blog-plan/SKILL.md');
  assert.ok(entry?.content?.includes(line));
  removeTempProject(dir);
});

test('the preview shows the docs step and the result docs folder; an edit lists the folder change', () => {
  const bp = template();
  const dir = makeTempProject({});
  const deps = { recipes, homeDir: makeTempProject({}), now: '2026-12-14T00:00:00Z', kitVersion: '0.3.0' };
  const out = formatPreview(bp, computePlan(dir, bp, deps), recipes);
  assert.ok(out.includes('→ qa (verification: .work/sdd/<task>/05_qa_report.md, up to 2 fix rounds) → spec-writer (docs: docs/feature/<group>/<feature>.md and the project docs the spec names) → report → lessons (only when there are any; you choose what goes into the project\'s instruction file)'));
  assert.ok(out.includes('- Docs: after a verification without failures, the project docs the change made outdated (README, docs/) are brought up to date; the user approves the list with the spec'));
  assert.ok(out.includes('- Result docs: docs/feature/<group>/<feature>.md (committed; one per finished feature, describing what it does now)'));
  assert.ok(out.includes('- Not committed: .work/.gitignore keeps .work/ out of git (the process notes stay on this machine)'));
  const plain = withoutDocs(bp);
  const outPlain = formatPreview(plain, computePlan(dir, plain, deps), recipes);
  assert.ok(outPlain.includes('up to 2 fix rounds) → spec-writer (docs: the project docs the spec names) → report → lessons (only when there are any; you choose what goes into the project\'s instruction file)'));
  assert.doesNotMatch(outPlain, /- Result docs: /);
  removeTempProject(dir);

  assert.ok(describeChanges(plain, bp, recipes).includes('~ result docs folder: none ⇒ docs/feature'));
  assert.ok(describeChanges(bp, { ...bp, docsDir: 'docs/product' }, recipes).includes('~ result docs folder: docs/feature ⇒ docs/product'));
  assert.ok(describeChanges(bp, plain, recipes, 'ko').includes('~ 결과 문서 폴더: docs/feature ⇒ 없음'));
});

test('sdd.mjs docs: passes a doc, lists every process detail with its line, and refuses wrong usage', () => {
  const dir = makeTempProject({});
  /** @param {string[]} args */
  const run = (args) => {
    const r = spawnSync(process.execPath, [TOOL, 'docs', ...args], { cwd: dir, encoding: 'utf8' });
    return { code: r.status, out: r.stdout, err: r.stderr };
  };
  writeFileSync(join(dir, 'ok.md'), [
    '# Coupons', '', '## What it does', 'One coupon per order; an expired one is refused with a message.', '',
    '## Rules', '- A total never goes below zero (checked by tests/coupon.test.js)', '', '## Code', '- src/coupon.js',
    '- notes in docs/work.md, a v2 API, handoff of shifts, AC power', '',
  ].join('\n'));
  const ok = run(['ok.md']);
  assert.equal(ok.code, 0, ok.out + ok.err);
  assert.match(ok.out, /1 doc checked: no process details found\./);

  writeFileSync(join(dir, 'bad.md'), [
    '# Coupons',
    'Based on .work/sdd/coupon/01_spec-writer_spec.md',
    'AC-3 holds; see spec_v2.md, handoff.md, 00_input.md and freeze_02.sha',
    'Notes in tasks/coupon/',
  ].join('\n'));
  const bad = run(['--work', 'tasks', 'ok.md', 'bad.md']);
  assert.equal(bad.code, 1);
  const lines = bad.out.split('\n').filter((l) => l.startsWith('  x  '));
  assert.deepEqual(lines.map((l) => l.split('  ')[2]), [
    'bad.md:2', 'bad.md:2', 'bad.md:3', 'bad.md:3', 'bad.md:3', 'bad.md:3', 'bad.md:3', 'bad.md:4',
  ]);
  for (const what of ['a .work/ path (.work/)', 'a step file (01_spec-writer_spec.md)', 'an acceptance criterion number (AC-3)', 'a versioned file (spec_v2.md)',
    'the task input file (00_input.md)', 'a plan handoff (handoff.md)', 'a freeze file (freeze_02.sha)', 'a task folder path (tasks/)']) {
    assert.ok(bad.out.includes(what), what);
  }
  // The default work folder under .work/ needs no --work; a custom one is matched only when given.
  assert.equal(run(['bad.md']).out.includes('a task folder path'), false);

  for (const args of [[], ['--work'], ['--work', 'tasks'], ['missing.md']]) assert.equal(run(args).code, 2, args.join(' '));
  removeTempProject(dir);
});

test('sdd.mjs docs: in a doc git tracks, only the lines added since the last commit are checked', () => {
  const dir = makeTempProject({});
  const git = (/** @type {string[]} */ ...args) => execFileSync('git', ['-c', 'user.email=t@example.com', '-c', 'user.name=t', ...args], { cwd: dir, stdio: 'ignore' });
  git('init', '-q');
  writeFileSync(join(dir, 'README.md'), '# Shop\nThe legacy note mentions AC-1.\n');
  git('add', '.');
  git('commit', '-qm', 'init');
  const run = () => spawn(process.execPath, [TOOL, 'docs', 'README.md'], { cwd: dir, encoding: 'utf8' });
  writeFileSync(join(dir, 'README.md'), '# Shop\nThe legacy note mentions AC-1.\nOrders have a summary.\n');
  const clean = run();
  assert.equal(clean.status, 0, clean.stdout);
  assert.match(clean.stdout, /1 doc checked \(1 tracked by git: only the lines added since the last commit\)/);
  writeFileSync(join(dir, 'README.md'), '# Shop\nThe legacy note mentions AC-1.\nOrders have a summary (AC-4).\n');
  const dirty = run();
  assert.equal(dirty.status, 1);
  assert.deepEqual(dirty.stdout.split('\n').filter((l) => l.startsWith('  x  ')).map((l) => l.split('  ')[2]), ['README.md:3']);
  removeTempProject(dir);
});

test('the method skill: comments in code and tests say why in terms of the product; clean runs before the freeze and in the verification', () => {
  const body = renderMethodBody(template());
  const section = body.slice(body.indexOf('## Comments in code and tests'), body.indexOf('\n## Docs\n'));
  for (const never of ['`.work/`', 'step files (`02_spec-writer_contract.md`)', 'question numbers ("contract Q5")', 'the task\'s history', "the user's words"]) {
    assert.ok(section.includes(never), never);
  }
  assert.match(section, /the acceptance tests keep their `\[<task>\]` tag and `AC-<n>:` titles, which the coverage check reads/);
  assert.ok(section.includes('`node .claude/skills/feature-sdd/sdd.mjs clean --task <task> --work .work/sdd`'));
  const procedure = renderProcedureSection(template());
  assert.ok(procedure.includes('and `node .claude/skills/feature-sdd/sdd.mjs clean --task <task> --work .work/sdd`, which must both pass.'));
  assert.ok(procedure.includes('Then run `node .claude/skills/feature-sdd/sdd.mjs clean --task <task> --work .work/sdd`: each finding counts as a failure of the role that wrote the line'));
  // Without tests the exception is gone: AC numbers never leave the task folder.
  const review = { ...template(), tdd: undefined, flow: template().flow.filter((f) => f.stage !== 'tests').map((f, i) => ({ ...f, step: i + 1 })) };
  assert.ok(renderMethodBody(review).includes('- `AC-<n>` numbers belong to the task folder: never in code or in the result files.'));
});

test('sdd.mjs clean: checks the added lines of the code the task changed; AC numbers only in the task\'s acceptance tests', () => {
  const dir = makeTempProject({});
  const git = (/** @type {string[]} */ ...args) => execFileSync('git', ['-c', 'user.email=t@example.com', '-c', 'user.name=t', ...args], { cwd: dir, stdio: 'ignore' });
  const run = (/** @type {string[]} */ ...args) => spawn(process.execPath, [TOOL, 'clean', ...args], { cwd: dir, encoding: 'utf8' });
  // Before git: nothing to compare with, so the check says so and passes.
  const noGit = run('--task', 'fee');
  assert.equal(noGit.status, 0);
  assert.match(noGit.stdout, /No git repository or no commit yet/);
  git('init', '-q');
  writeFileSync(join(dir, 'fee.js'), '// See 02_spec-writer_contract.md\nexport const FEE = 3000;\n');
  writeFileSync(join(dir, 'README.md'), 'notes in .work/\n');
  git('add', '.');
  git('commit', '-qm', 'init');
  assert.equal(run('--task', 'fee').status, 0, 'nothing changed');
  writeFileSync(join(dir, 'fee.js'), '// See 02_spec-writer_contract.md\nexport const FEE = 3000; // changed in .work/sdd/fee/04_implementer_notes.md\n');
  writeFileSync(join(dir, 'fee.test.js'), "// [fee]\ntest('AC-1: the fee is 3000', () => {});\n");
  writeFileSync(join(dir, 'other.test.js'), "test('AC-2: elsewhere', () => {});\n");
  const r = run('--task', 'fee');
  assert.equal(r.status, 1);
  assert.deepEqual(r.stdout.split('\n').filter((l) => l.startsWith('  x  ')).map((l) => l.split('  ')[2]), ['fee.js:2', 'fee.js:2', 'other.test.js:1']);
  // A named file is checked alone; the task is required.
  assert.equal(run('--task', 'fee', 'fee.test.js').status, 0);
  // The acceptance tests of an earlier task (a folder in the work folder) keep their AC titles when this task edits them.
  writeFileSync(join(dir, 'other.test.js'), "// [old-task]\ntest('AC-2: elsewhere', () => {});\n");
  assert.equal(run('--task', 'fee', 'other.test.js').status, 1, 'no folder for old-task yet');
  mkdirSync(join(dir, '.work', 'sdd', 'old-task'), { recursive: true });
  assert.equal(run('--task', 'fee', 'other.test.js').status, 0, 'old-task has a folder in .work/sdd');
  mkdirSync(join(dir, 'tasks', 'old-task'), { recursive: true });
  assert.equal(run('--task', 'fee', '--work', 'tasks', 'other.test.js').status, 0, 'a custom work folder');
  assert.equal(run().status, 2);
  assert.equal(run('--task', 'Bad Task').status, 2);
  removeTempProject(dir);
});
