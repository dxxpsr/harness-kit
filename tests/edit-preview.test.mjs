// @ts-check
// Edit preview tests (formatPreview of a plan made with deps.edit): the edit header, the change summary against the
// recorded blueprint, the harness sections with the installed linked harnesses, `[Your edited files]` (an override's
// line diff and the files kept as the user edited them), the reasons and `[delete]` entries in the file list, and the
// backup line. An install preview is pinned elsewhere (preview.test.mjs, the golden test in edit.test.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { computePlan } from '../scripts/lib/plan.mjs';
import { formatPreview } from '../scripts/lib/preview.mjs';
import { applyPlan } from '../scripts/lib/apply.mjs';
import { loadRecipes } from '../scripts/lib/recipes.mjs';
import { hashContent } from '../scripts/lib/fsutil.mjs';
import {
  loadBlogPair, loadFeatureBlueprint, loadPlanningBlueprint, makeTempProject, readText, removeTempProject, withRole, withoutRole,
} from './helpers.mjs';

/** @typedef {import('../scripts/lib/types.mjs').Blueprint} Blueprint */
/** @typedef {import('../scripts/lib/types.mjs').PlanResult} PlanResult */

const recipes = loadRecipes(fileURLToPath(new URL('../recipes', import.meta.url)));
const home = makeTempProject({});
const PLANNER = '.claude/agents/feature-planner.md';
const TESTER = '.claude/agents/feature-tester.md';
const IMPLEMENTER_PLAYBOOK = '.claude/skills/feature-implementer-playbook/SKILL.md';
const RECORD = '.claude/harness-kit/feature.json';
const BACKUP_LINE = 'Backup: every replaced or deleted file is copied to .claude/harness-kit/backups/<apply time>/ first.';
const OUTPUT_CHECK = [
  '   What it does: When a role finishes, checks that every checklist item is done and sends it back to work if not.',
  '   Type: prompt (no script)',
];

/** @param {boolean} edit */
const deps = (edit) => ({ recipes, homeDir: home, now: '2026-12-10T08:30:00Z', kitVersion: '0.1.0', edit });

/**
 * A temporary project with the blueprint(s) installed through plan and apply, one install after another (each item one
 * blueprint or a pair).
 * @param {Array<Blueprint | Blueprint[]>} installs
 * @returns {string}
 */
function installed(...installs) {
  const dir = makeTempProject({});
  for (const bps of installs) {
    const plan = computePlan(dir, bps, deps(false));
    assert.equal(plan.ok, true, JSON.stringify(plan.issues));
    assert.equal(applyPlan(dir, plan).ok, true);
  }
  return dir;
}

/**
 * The edit plan of `input` in `dir` and its preview.
 * @param {string} dir
 * @param {Blueprint | Blueprint[]} input
 * @returns {{ plan: PlanResult, out: string }}
 */
function editPreview(dir, input) {
  const plan = computePlan(dir, input, deps(true));
  return { plan, out: formatPreview(input, plan, recipes) };
}

/**
 * The lines of one block of a preview: from its title line up to the next empty line.
 * @param {string} out
 * @param {string} title
 * @returns {string[]}
 */
function blockOf(out, title) {
  const lines = out.split('\n');
  const start = lines.indexOf(title);
  assert.ok(start >= 0, `no ${title} block in:\n${out}`);
  const end = lines.indexOf('', start);
  return lines.slice(start, end === -1 ? undefined : end);
}

/** @param {Blueprint} bp @param {string} id @param {string} from @param {string} to @returns {Blueprint} */
function withRoleBodyReplaced(bp, id, from, to) {
  const copy = structuredClone(bp);
  const role = copy.roles.find((r) => r.id === id);
  if (role) role.body = role.body.replace(from, to);
  return copy;
}

test('an edit of one harness: the edit header, its change summary, then the harness sections as in an install', () => {
  const bp = loadFeatureBlueprint();
  const dir = installed(bp);
  const { plan, out } = editPreview(dir, withRole(bp, 'documenter'));
  assert.equal(plan.ok, true, JSON.stringify(plan.issues));
  assert.ok(out.startsWith([
    'Harness plan: feature  (edit · execution harness · 5 roles · 15 files · 1 hooks · project protection on)',
    '',
    '[Changes · feature]',
    '+ role documenter (feature-documenter · Writing the documentation (documenter.md))',
    '~ workflow: planner → implementer → tester → reviewer ⇒ planner → implementer → tester → documenter → reviewer',
    '',
    '[Roles]',
    '- feature-planner · Writing the implementation plan (plan.md) · Read, Grep, Glob, Write · model: inherit',
  ].join('\n')), out);
  assert.ok(out.includes([
    '[Workflow]',
    '/feature → task check (.work/sdd/<task>/00_input.md) → planner (spec: .work/sdd/<task>/01_planner_plan.md) → user approval → freeze → implementer (build: .work/sdd/<task>/02_implementer_changes.md) → tester (build: .work/sdd/<task>/03_tester_test-report.md) → documenter (build: .work/sdd/<task>/04_documenter_documenter.md) → reviewer (verification: .work/sdd/<task>/05_reviewer_review.md, up to 2 fix rounds) → planner (docs: the project docs the spec names) → report → lessons (only when there are any; you choose what goes into the project\'s instruction file)',
  ].join('\n')), out);
  // The replaced entry skill makes a backup; nothing the user edited, so no [Your edited files] block.
  assert.ok(out.includes([
    ' [update] .claude/skills/feature/SKILL.md',
    ' [same] .work/.gitignore',
    ` [update] ${RECORD}`,
    ' [same] .claude/harness-kit/_project.json',
    '',
    BACKUP_LINE,
    '',
    '[warning] AGENT_TOOL_BASH',
  ].join('\n')), out);
  assert.ok(!out.includes('[Your edited files]'));
  assert.ok(out.trimEnd().endsWith(`Approval code: ${plan.digest}`));
  removeTempProject(dir);
});

test('an unchanged blueprint says (no changes) and needs no backup; a change only the record holds needs none either', () => {
  const bp = loadFeatureBlueprint();
  const dir = installed(bp);
  const same = editPreview(dir, bp);
  assert.deepEqual(blockOf(same.out, '[Changes · feature]'), ['[Changes · feature]', '(no changes)']);
  assert.ok(same.plan.entries.every((e) => e.status === 'same'));
  assert.ok(!same.out.includes('Backup:'), same.out);
  // The summary is stored only in the record: its entry is replaced, but no harness or project file is.
  const summary = structuredClone(bp);
  summary.goal.summary = 'A shorter summary';
  const recordOnly = editPreview(dir, summary);
  assert.equal(recordOnly.plan.entries.find((e) => e.path === RECORD)?.status, 'update');
  assert.deepEqual(blockOf(recordOnly.out, '[Changes · feature]'), ['[Changes · feature]', '(no changes)']);
  assert.ok(!recordOnly.out.includes('Backup:'), recordOnly.out);
  removeTempProject(dir);
});

test('[Your edited files]: the line diff of an override (current ⇒ proposed) and the files kept as the user edited them', () => {
  const bp = loadFeatureBlueprint();
  const dir = installed(bp);
  // The user added a principle to the planner, and a note to the implementer's playbook (saved with CRLF line endings).
  writeFileSync(join(dir, PLANNER), readText(dir, PLANNER).replace('## Principles\n', '## Principles\n- Ask me before touching the database.\n'));
  writeFileSync(join(dir, IMPLEMENTER_PLAYBOOK), `${readText(dir, IMPLEMENTER_PLAYBOOK)}\nMy own note.\n`.replace(/\n/g, '\r\n'));
  const current = readText(dir, PLANNER);
  const next = withRoleBodyReplaced(bp, 'planner', '- Do not change any code.\n', '- Do not change any code.\n- Name the risks too.\n');
  next.overrides = [{
    path: PLANNER, baseHash: hashContent(current),
    content: current.replace('- Do not change any code.\n', '- Do not change any code.\n- Name the risks too.\n'),
  }];
  const { plan, out } = editPreview(dir, next);
  assert.equal(plan.ok, true, JSON.stringify(plan.issues));
  const at = current.split('\n').indexOf('- Do not change any code.') + 1;
  assert.ok(at > 1);
  // The override first, though the playbook comes before the agent in the files: its content is what is approved.
  assert.deepEqual(blockOf(out, '[Your edited files]'), [
    '[Your edited files]',
    `${PLANNER} (current ⇒ proposed)`,
    `@@ line ${at}`,
    '  - Do not change any code.',
    '+ - Name the risks too.',
    '  - Leave the result as a single file, plan.md.',
    `${IMPLEMENTER_PLAYBOOK}: kept as you edited it`,
  ]);
  assert.ok(out.includes('~ role planner: body'));
  // The block comes right before the files, which list the skipped file with its reason and the override as an update.
  assert.ok(out.indexOf('[Your edited files]') > out.indexOf('[Project protection (shared)'));
  assert.ok(out.indexOf('[Your edited files]') < out.indexOf('[Files]'));
  assert.ok(out.includes([
    ` [skip] ${IMPLEMENTER_PLAYBOOK}`,
    '   You edited this file after it was installed. This change does not touch it, so it stays as you edited it.',
  ].join('\n')), out);
  assert.ok(out.includes(` [update] ${PLANNER}\n`), out);
  assert.ok(out.includes(`\n\n${BACKUP_LINE}\n`), out);
  removeTempProject(dir);
});

test('an override with the content the file already has shows no changed lines', () => {
  const bp = loadFeatureBlueprint();
  const dir = installed(bp);
  writeFileSync(join(dir, PLANNER), `${readText(dir, PLANNER)}\n- Name the risks too.\n`);
  const current = readText(dir, PLANNER);
  const next = withRoleBodyReplaced(bp, 'planner', '- Do not change any code.\n', '- Do not change any code.\n- Name the risks too.\n');
  next.overrides = [{ path: PLANNER, baseHash: hashContent(current), content: current }];
  const { plan, out } = editPreview(dir, next);
  assert.equal(plan.entries.find((e) => e.path === PLANNER)?.status, 'same');
  assert.deepEqual(blockOf(out, '[Your edited files]'), ['[Your edited files]', `${PLANNER} (current ⇒ proposed)`, '(no changed lines)']);
  removeTempProject(dir);
});

test('deleted files are listed with their reasons, an edited one says the backup keeps it, and the backup line follows', () => {
  const bp = loadFeatureBlueprint();
  const dir = installed(bp);
  writeFileSync(join(dir, TESTER), `${readText(dir, TESTER)}\nMine.\n`);
  const { plan, out } = editPreview(dir, withoutRole(bp, 'tester'));
  assert.equal(plan.ok, true, JSON.stringify(plan.issues));
  assert.deepEqual(blockOf(out, '[Changes · feature]'), [
    '[Changes · feature]',
    '- role tester',
    '~ workflow: planner → implementer → tester → reviewer ⇒ planner → implementer → reviewer',
  ]);
  assert.ok(out.includes([
    ' [delete] .claude/skills/feature-tester-playbook/SKILL.md',
    '   The harness no longer has this file, so it moves to the backup.',
    ` [delete] ${TESTER}`,
    '   The harness no longer has this file, so it moves to the backup. You edited it after it was installed; the backup keeps your version.',
  ].join('\n')), out);
  // A file the harness no longer has is not a file the user keeps: no [Your edited files] block.
  assert.ok(!out.includes('[Your edited files]'));
  const files = blockOf(out, '[Files]');
  assert.equal(out.split('\n')[out.split('\n').indexOf(files[files.length - 1]) + 2], BACKUP_LINE);
  removeTempProject(dir);
});

test('a harness file that went missing shows why it is written again', () => {
  const bp = loadFeatureBlueprint();
  const dir = installed(bp);
  rmSync(join(dir, PLANNER));
  const { out } = editPreview(dir, bp);
  assert.ok(out.includes(` [new] ${PLANNER}\n   This file of the harness was missing, so it is written again.\n`), out);
  // Nothing is replaced or deleted, so there is nothing to back up.
  assert.ok(!out.includes('Backup:'), out);
  removeTempProject(dir);
});

test('an edit of one side of an installed pair shows its links, rendered with the recorded linked harness', () => {
  const [planning, execution] = loadBlogPair();
  const dir = installed([planning, execution]);
  const next = withRole(execution, 'social');
  const { plan, out } = editPreview(dir, next);
  assert.equal(plan.ok, true, JSON.stringify(plan.issues));
  assert.ok(out.startsWith('Harness plan: blog  (edit · execution harness · 3 roles · 11 files · 2 hooks · project protection on)\n'), out);
  assert.ok(out.includes([
    '[Workflow]',
    '/blog → task check (.work/sdd/<task>/00_input.md) → plan handoff (.work/plan/<NN>-<topic>/handoff.md) → writer (spec: .work/sdd/<task>/01_writer_draft.md) → user approval → freeze → editor (build: .work/sdd/<task>/02_editor_final.md) → social (build: .work/sdd/<task>/03_social_social.md) → writer (verification: .work/sdd/<task>/04_writer_check.md, up to 2 fix rounds) → writer (docs: the project docs the spec names) → report → lessons (only when there are any; you choose what goes into the project\'s instruction file)',
  ].join('\n')), out);
  assert.ok(out.includes([
    '[Links]',
    'builds from /blog-plan: reads .work/plan/<NN>-<topic>/handoff.md in its task check',
  ].join('\n')), out);
  removeTempProject(dir);
});

test('several harnesses: one header naming what happens to each, a change summary per installed one, then a block per harness', () => {
  const pair = loadBlogPair();
  const dir = installed(pair);
  const [planning, execution] = pair;
  const next = withRole(execution, 'social');
  const { plan, out } = editPreview(dir, [planning, next]);
  assert.equal(plan.ok, true, JSON.stringify(plan.issues));
  const fileCount = plan.entries.filter((e) => e.kind !== 'record').length;
  assert.ok(out.startsWith([
    `Harness plan: edit blog-plan, blog  (2 harnesses · ${fileCount} files · project protection on)`,
    '',
    '[Changes · blog-plan]',
    '(no changes)',
    '',
    '[Changes · blog]',
    '+ role social (blog-social · Writing the documentation (social.md))',
    '~ workflow: writer → editor → writer ⇒ writer → editor → social → writer',
    '',
    '== blog-plan  (planning harness · 4 roles · 4 hooks)',
    '',
    '[Roles]',
  ].join('\n')), out);
  assert.ok(out.includes([
    '[Links]',
    'feeds /blog: each run of /blog starts from a handoff.md in .work/plan/<NN>-<topic>/',
    '',
    '[Hooks · owned by this harness]',
    '1. Output check · Stop · analyst scope', ...OUTPUT_CHECK,
  ].join('\n')), out);
  assert.ok(out.includes('\n== blog  (execution harness · 3 roles · 2 hooks)\n'), out);
  assert.ok(out.indexOf('== blog-plan  (') < out.indexOf('== blog  ('));
  removeTempProject(dir);
});

test('an installed harness and a new one: edit and install in the header, and no change summary for the new one', () => {
  const bp = loadFeatureBlueprint();
  const dir = installed(bp);
  const planning = loadPlanningBlueprint();
  const { plan, out } = editPreview(dir, [withRole(bp, 'documenter'), planning]);
  assert.equal(plan.ok, true, JSON.stringify(plan.issues));
  assert.ok(out.startsWith('Harness plan: edit feature; install blog-plan  (2 harnesses · 24 files · project protection on)\n\n[Changes · feature]\n'), out);
  assert.ok(!out.includes('[Changes · blog-plan]'));
  assert.ok(out.includes('\n== feature  (execution harness · 5 roles · 1 hooks)\n'));
  assert.ok(out.includes('\n== blog-plan  (planning harness · 4 roles · 4 hooks)\n'));
  removeTempProject(dir);
});

test('a single new harness in an edit plan previews exactly like its install', () => {
  const dir = makeTempProject({});
  const bp = loadFeatureBlueprint();
  const install = computePlan(dir, bp, deps(false));
  const { plan, out } = editPreview(dir, bp);
  assert.equal(plan.edit, true);
  assert.equal(out, formatPreview(bp, install, recipes));
  removeTempProject(dir);
});

test('a record without a valid blueprint: the change summary says it cannot be listed, the rest of the preview stays', () => {
  const bp = loadFeatureBlueprint();
  const dir = installed(bp);
  const record = JSON.parse(readText(dir, RECORD));
  record.blueprint.roles = 'broken';
  writeFileSync(join(dir, RECORD), `${JSON.stringify(record, null, 2)}\n`);
  const { out } = editPreview(dir, withRole(bp, 'documenter'));
  assert.deepEqual(blockOf(out, '[Changes · feature]'), [
    '[Changes · feature]',
    '(the install record does not hold a valid blueprint, so the changes cannot be listed)',
  ]);
  assert.ok(out.includes('\n[Roles]\n- feature-planner · '), out);
  removeTempProject(dir);
});

test('the edit context is only on edit plans, and an install preview has none of the edit blocks', () => {
  const bp = loadFeatureBlueprint();
  const dir = installed(bp);
  writeFileSync(join(dir, PLANNER), `${readText(dir, PLANNER)}\nMine.\n`);
  const again = computePlan(dir, bp, deps(false));
  assert.equal('editContext' in again, false);
  const out = formatPreview(bp, again, recipes);
  for (const text of ['[Changes', '[Your edited files]', 'Backup:', '(edit ·']) assert.ok(!out.includes(text), text);
  const edit = computePlan(dir, bp, deps(true));
  assert.deepEqual(edit.editContext, { previous: { feature: JSON.parse(readText(dir, RECORD)).blueprint }, linked: {}, overridden: {}, removed: [] });
  removeTempProject(dir);
});

// --- Removals (phase 4, task 3) ---

/**
 * The edit plan of `input` with removals, and its preview.
 * @param {string} dir
 * @param {Blueprint[]} input
 * @param {string[]} remove
 * @returns {{ plan: PlanResult, out: string }}
 */
function removalPreview(dir, input, remove) {
  const plan = computePlan(dir, input, { ...deps(true), remove });
  return { plan, out: formatPreview(input, plan, recipes) };
}

test('a removal with an edit: remove in the header, the removed line after the change summaries, then a block per harness', () => {
  const [planning, execution] = loadBlogPair();
  const dir = installed([planning, execution]);
  const unlinked = structuredClone(planning);
  delete unlinked.links;
  const { plan, out } = removalPreview(dir, [unlinked], ['blog']);
  assert.equal(plan.ok, true, JSON.stringify(plan.issues));
  const fileCount = plan.entries.filter((e) => e.kind !== 'record').length;
  assert.ok(out.startsWith([
    `Harness plan: edit blog-plan; remove blog  (2 harnesses · ${fileCount} files · project protection on)`,
    '',
    '[Changes · blog-plan]',
    '~ links: feeds /blog ⇒ none',
    '',
    '== removed: blog  (execution harness · its 7 files move to the backup)',
    '',
    '== blog-plan  (planning harness · 4 roles · 4 hooks)',
    '',
    '[Roles]',
  ].join('\n')), out);
  assert.ok(!out.includes('[Links]'), out);
  assert.ok(out.includes([
    ' [delete] .claude/agents/blog-writer.md',
    "   The harness 'blog' is removed, so this file moves to the backup.",
  ].join('\n')), out);
  assert.ok(out.includes([
    ' [delete] .claude/harness-kit/blog.json',
    "   The harness 'blog' is removed, so its install record moves to the backup.",
    ' [same] .claude/harness-kit/_project.json',
    '',
    BACKUP_LINE,
  ].join('\n')), out);
  removeTempProject(dir);
});

test('a removal-only plan previews without a blueprint: header, removed line, the protection kept, files and backup', () => {
  const dir = installed(loadFeatureBlueprint());
  const { plan, out } = removalPreview(dir, [], ['feature']);
  assert.equal(plan.ok, true, JSON.stringify(plan.issues));
  const lines = out.split('\n');
  assert.deepEqual(lines.slice(0, 8), [
    'Harness plan: remove feature  (1 harnesses · 11 files · project protection already installed, kept)',
    '',
    '== removed: feature  (execution harness · its 11 files move to the backup)',
    '',
    '[Project protection (shared) · installed once, kept when harnesses are removed]',
    ' already installed in this project; removing harnesses keeps it as it is',
    '',
    '[Files]',
  ]);
  assert.ok(out.includes(`\n\n${BACKUP_LINE}\n\nApproval code: ${plan.digest}`), out);
  // Without protection installed, the label and the block say off.
  const off = loadFeatureBlueprint();
  off.projectBaseline = { envProtection: false, envExceptions: [] };
  const bare = installed(off);
  const unprotected = removalPreview(bare, [], ['feature']).out;
  assert.ok(unprotected.startsWith('Harness plan: remove feature  (1 harnesses · 11 files · project protection off)\n'), unprotected);
  assert.ok(unprotected.includes('\n[Project protection (shared) · installed once, kept when harnesses are removed]\n (off)\n'), unprotected);
  removeTempProject(dir);
  removeTempProject(bare);
});

test('one blueprint and a removal take the layout of several harnesses; a failed removal plan shows no preview', () => {
  const dir = installed(loadFeatureBlueprint(), loadPlanningBlueprint());
  const { plan, out } = removalPreview(dir, [withRole(loadFeatureBlueprint(), 'documenter')], ['blog-plan']);
  assert.equal(plan.ok, true, JSON.stringify(plan.issues));
  assert.ok(out.startsWith(`Harness plan: edit feature; remove blog-plan  (2 harnesses · ${plan.entries.filter((e) => e.kind !== 'record').length} files · project protection on)\n\n[Changes · feature]\n`), out);
  assert.ok(out.includes('\n== removed: blog-plan  (planning harness · its 9 files move to the backup)\n\n== feature  (execution harness · 5 roles · 1 hooks)\n'), out);
  assert.equal(removalPreview(dir, [], ['nope']).plan.digest, '');
  removeTempProject(dir);
});

test('the backup line also follows an edit that changes an existing settings.json, not one that creates it', () => {
  const off = loadFeatureBlueprint();
  off.projectBaseline = { envProtection: false, envExceptions: [] };
  const dir = installed(off);
  const on = loadFeatureBlueprint();
  const created = editPreview(dir, on);
  assert.equal(created.plan.settings?.before, null);
  assert.ok(!created.out.includes('Backup:'), created.out);
  writeFileSync(join(dir, '.claude/settings.json'), '{}\n');
  const changed = editPreview(dir, on);
  assert.equal(changed.plan.settings?.before, '{}\n');
  // Only records are updated besides settings.json, so the line comes from settings.json alone.
  assert.ok(changed.plan.entries.every((e) => e.kind === 'record' || e.status === 'same' || e.status === 'new'));
  assert.ok(changed.out.includes(`\n [changed] .claude/settings.json (additions only)\n\n${BACKUP_LINE}\n`), changed.out);
  removeTempProject(dir);
});

test('an edit that only reorders roles or hooks says so in its change summary', () => {
  const bp = loadFeatureBlueprint();
  bp.hooks.push({ recipe: 'output-check', scope: 'role:reviewer', params: { checklist: ['Second list'] } });
  const dir = installed(bp);
  const reordered = structuredClone(bp);
  reordered.hooks.reverse();
  const { plan, out } = editPreview(dir, reordered);
  // The reviewer's frontmatter hooks are in the new order, so the file is updated, and the summary says why.
  assert.equal(plan.entries.find((e) => e.path === '.claude/agents/feature-reviewer.md')?.status, 'update');
  assert.deepEqual(blockOf(out, '[Changes · feature]'), ['[Changes · feature]', '~ hook order']);
  removeTempProject(dir);
});
