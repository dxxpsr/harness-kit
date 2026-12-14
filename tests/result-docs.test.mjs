// @ts-check
// Result docs (0.3.0): an execution harness with `docsDir` ends a finished task with committed documents about what the
// work produced. These tests cover the blueprint checks, the generated procedure and method skill, the planning side of a
// pair, the preview, the change list of an edit and the `docs` command of the helper script.
// Why: committed documents must hold results only; process details (task paths, AC numbers, handoffs) leaked into a
// user's committed planning folder because no step of the harness wrote result documents.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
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

test('the procedure: result docs by the spec agent after a verification without failures, checked, then the report', () => {
  const bp = template();
  const procedure = renderProcedureSection(bp);
  const verify = procedure.indexOf('### 5. Verification');
  const docs = procedure.indexOf('### Result docs — `feature-spec-writer`');
  const report = procedure.indexOf('### Report (you)');
  assert.ok(verify > 0 && docs > verify && report > docs, 'verification, result docs, report');
  const step = procedure.slice(docs, report);
  assert.match(step, /Only after a verification without a failed criterion/);
  assert.match(step, /A stopped task writes no result doc/);
  assert.match(step, /with SendMessage/);
  assert.match(step, /the result docs the spec's `Docs` line names under `docs\/feature\/`/);
  assert.ok(step.includes('`node .claude/skills/feature-sdd/sdd.mjs docs --work .work/sdd <the result docs>`'));
  assert.match(procedure, /Show the user the acceptance criteria \(number and one line each\), where the result goes, the result docs it creates or updates, and the open questions\./);
  assert.match(procedure.slice(report), /the result docs written, and the files the task changed or created\./);
  // The other generated sections name the step too.
  assert.match(renderTeamSection(bp), /\| `feature-spec-writer` \| opus \| 1 spec, 2 contract, result docs \| `01_spec-writer_spec\.md`, `02_spec-writer_contract\.md`, the result docs in `docs\/feature\/` \|/);
  assert.match(renderFolderSection(bp), /with the result docs in `docs\/feature\/` \(committed; see the Result docs step\)/);
  assert.match(renderFailureSection(bp), /The result docs check still finds process details/);
  assert.equal(docsRoleOf(bp), 'spec-writer');

  // Without docsDir nothing of it is generated.
  const plain = withoutDocs(bp);
  assert.equal(docsRoleOf(plain), null);
  const text = [renderProcedureSection(plain), renderTeamSection(plain), renderFolderSection(plain), renderFailureSection(plain), renderMethodBody(plain)].join('\n');
  assert.doesNotMatch(text, /result docs|Result docs|Docs:/);
});

test('the method skill: the Docs line of the spec, the result doc format, what never goes in, and the check', () => {
  const body = renderMethodBody(template());
  assert.ok(body.includes('- Docs: <the result docs it creates or updates: docs/feature/<group>/<feature>.md>, or none and why'));
  const section = body.slice(body.indexOf('## Result docs'), body.indexOf('## What each step records'));
  for (const heading of ['# <feature>', '## What it does', '## Rules', '## States', '## Limits', '## Code']) {
    assert.ok(section.includes(`\n${heading}\n`), heading);
  }
  assert.ok(section.includes('- <a rule that always holds> (checked by <the test file>)'));
  assert.match(section, /`<group>` is a product area .*not the area column of the AC table/);
  assert.match(section, /\*\*The current state only\*\*/);
  for (const never of ['`.work/`', 'task names', '`AC-<n>` numbers', '`_v2` files', '`00_input.md`', '`handoff.md`', 'dates of changes', "the user's words", 'change history']) {
    assert.ok(section.includes(never), never);
  }
  assert.ok(section.includes('`node .claude/skills/feature-sdd/sdd.mjs docs --work .work/sdd <file>...`'));
  // Without tests the rules name how they are checked instead.
  const review = { ...template(), tdd: undefined, flow: template().flow.filter((f) => f.stage !== 'tests').map((f, i) => ({ ...f, step: i + 1 })) };
  assert.ok(renderMethodBody(review).includes('(checked by <how it is checked>)'));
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

test('the preview shows the result docs step and folder; an edit lists the folder change', () => {
  const bp = template();
  const dir = makeTempProject({});
  const deps = { recipes, homeDir: makeTempProject({}), now: '2026-12-14T00:00:00Z', kitVersion: '0.3.0' };
  const out = formatPreview(bp, computePlan(dir, bp, deps), recipes);
  assert.ok(out.includes('→ qa (verification: .work/sdd/<task>/05_qa_report.md, up to 2 fix rounds) → spec-writer (result docs: docs/feature/<group>/<feature>.md) → report'));
  assert.ok(out.includes('- Result docs: docs/feature/<group>/<feature>.md (committed; written after a verification without failures, about what the work produced)'));
  assert.ok(out.includes('- Not committed: .work/.gitignore keeps .work/ out of git (the process notes stay on this machine)'));
  const plain = withoutDocs(bp);
  const outPlain = formatPreview(plain, computePlan(dir, plain, deps), recipes);
  assert.doesNotMatch(outPlain, /\(result docs: |- Result docs: /, 'the generated workflow step and method line only');
  removeTempProject(dir);

  assert.ok(describeChanges(plain, bp, recipes).includes('~ result docs folder: none ⇒ docs/feature'));
  assert.ok(describeChanges(bp, { ...bp, docsDir: 'docs/product' }, recipes).includes('~ result docs folder: docs/feature ⇒ docs/product'));
  assert.ok(describeChanges(bp, plain, recipes, 'ko').includes('~ 결과 문서 폴더: docs/feature ⇒ 없음'));
});

test('sdd.mjs docs: passes a result doc, lists every process detail with its line, and refuses wrong usage', () => {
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
  assert.match(ok.out, /1 result doc checked: no process details found\./);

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
