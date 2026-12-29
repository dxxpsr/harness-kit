// @ts-check
// Preview tests: the user must see sections, statuses, the exact hook command, and the approval code.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { computePlan } from '../scripts/lib/plan.mjs';
import { formatPreview, formatIssues } from '../scripts/lib/preview.mjs';
import { loadRecipes } from '../scripts/lib/recipes.mjs';
import {
  CONVENTIONS_PROJECT_FILES, loadBlogPair, loadConventionsBlueprint, loadPlanningBlueprint, loadRecipesWithFakes, makeTempProject, removeTempProject,
} from './helpers.mjs';

const recipes = loadRecipes(fileURLToPath(new URL('../recipes', import.meta.url)));
const bp = JSON.parse(readFileSync(fileURLToPath(new URL('./fixtures/feature.blueprint.json', import.meta.url)), 'utf8'));
const deps = () => ({ recipes, homeDir: makeTempProject({}), now: '2026-12-09T00:00:00Z', kitVersion: '0.1.0' });

test('the preview has the sections, status labels, the actual hook command, and the approval code', () => {
  const dir = makeTempProject({});
  const plan = computePlan(dir, bp, deps());
  const out = formatPreview(bp, plan, recipes);
  for (const s of ['[Roles]', '[Workflow]', '[Method]', '[Hooks · owned by this harness]', '[Project protection (shared) · installed once, kept when harnesses are removed]', '[Files]',
    '[new] .claude/agents/feature-reviewer.md', '[changed] .claude/settings.json (additions only)', 'env-guard.mjs',
    'node ${CLAUDE_PROJECT_DIR}/.claude/hooks/harness-kit/env-guard.mjs --allow .env.example', 'Harness plan: feature  (execution harness · 4 roles · 13 files · 1 hooks · project protection on)']) {
    assert.ok(out.includes(s), s);
  }
  assert.ok(out.trimEnd().endsWith(`Approval code: ${plan.digest}`));
  removeTempProject(dir);
});

test('shows installed when protection already exists, and the conflict reason under a conflict', () => {
  const dir = makeTempProject({});
  const first = computePlan(dir, bp, deps());
  const dir2 = makeTempProject({
    '.claude/settings.json': first.settings?.after ?? '',
    '.claude/hooks/harness-kit/env-guard.mjs': first.entries.find((e) => e.kind === 'hook-script')?.content ?? '',
    '.claude/agents/feature-planner.md': 'different',
  });
  const out = formatPreview(bp, computePlan(dir2, bp, deps()), recipes);
  assert.ok(out.includes(' installed'));
  assert.ok(!out.includes('[changed] .claude/settings.json'));
  assert.ok(out.includes('[conflict] .claude/agents/feature-planner.md\n   This file already exists. Change the harness name or role id.'));
  removeTempProject(dir); removeTempProject(dir2);
});

test('formatIssues lists errors before warnings', () => {
  const t = formatIssues([{ level: 'warning', code: 'W', message: 'w' }, { level: 'error', code: 'E', message: 'e' }]);
  assert.ok(t.indexOf('E') < t.indexOf('W'));
});

// --- Final-review regressions ---

test('M3: a blueprint without protection in a project that already has it says the protection is kept, not off', () => {
  const dir = makeTempProject({});
  const first = computePlan(dir, bp, deps());
  const dir2 = makeTempProject({ '.claude/settings.json': first.settings?.after ?? '' });
  const off = { ...bp, projectBaseline: { envProtection: false, envExceptions: [] } };
  const out = formatPreview(off, computePlan(dir2, off, deps()), recipes);
  assert.ok(out.includes('project protection already installed, kept)'), out);
  assert.ok(out.includes('this harness adds nothing, and the existing protection stays as it is'), out);
  assert.ok(!out.includes('(off)'), out);
  assert.ok(!out.includes('project protection off'), out);
  // Without existing protection, "off" is still the truth.
  const fresh = formatPreview(off, computePlan(dir, off, deps()), recipes);
  assert.ok(fresh.includes('project protection off)'));
  assert.ok(fresh.includes(' (off)'));
  removeTempProject(dir); removeTempProject(dir2);
});

// --- Shared harness hook scripts (phase 2) ---

const fakes = loadRecipesWithFakes();
const GUARD = '.claude/hooks/harness-kit/env-guard.mjs';
const SCRIPT = '.claude/hooks/harness-kit/fake-format.mjs';
const formatBp = { ...bp, hooks: [...bp.hooks, { recipe: 'fake-format', scope: 'role:implementer', params: { formatter: ['prettier'] } }] };
const fakeDeps = () => ({ ...deps(), recipes: fakes });

test('a command hook shows its shared Script line after the exact command; a prompt hook has none', () => {
  const dir = makeTempProject({ '.prettierrc': '{}\n' });
  const plan = computePlan(dir, formatBp, fakeDeps());
  assert.equal(plan.ok, true, JSON.stringify(plan.issues));
  const out = formatPreview(formatBp, plan, fakes);
  assert.ok(out.includes([
    '2. Fake formatter · PostToolUse · implementer scope',
    '   What it does: Runs the project\'s formatter on written files (test stand-in).',
    '   Command: node ${CLAUDE_PROJECT_DIR}/.claude/hooks/harness-kit/fake-format.mjs --formatter prettier',
    '   Script: .claude/hooks/harness-kit/fake-format.mjs (shared: one copy serves every harness that uses this recipe)',
  ].join('\n')), out);
  // Only the command hook has a Script line (the output-check prompt hook does not).
  assert.equal(out.split('   Script: ').length - 1, 1);
  assert.ok(out.includes(` [new] ${SCRIPT}`));
  removeTempProject(dir);
});

test('the protection block still says installed when only a harness hook script is new', () => {
  const dir = makeTempProject({});
  const first = computePlan(dir, bp, deps());
  const dir2 = makeTempProject({
    '.prettierrc': '{}\n',
    '.claude/settings.json': first.settings?.after ?? '',
    [GUARD]: first.entries.find((e) => e.path === GUARD)?.content ?? '',
  });
  const plan = computePlan(dir2, formatBp, fakeDeps());
  assert.equal(plan.settings, null);
  assert.equal(plan.entries.find((e) => e.path === SCRIPT)?.status, 'new');
  const out = formatPreview(formatBp, plan, fakes);
  assert.ok(out.includes('[Project protection (shared) · installed once, kept when harnesses are removed]\n installed\n'), out);
  removeTempProject(dir); removeTempProject(dir2);
});

// --- Code conventions (phase 2) ---

test('conventions show as a block after the workflow, listing every rule with its confidence and evidence', () => {
  const dir = makeTempProject(CONVENTIONS_PROJECT_FILES);
  const conv = loadConventionsBlueprint();
  const plan = computePlan(dir, conv, deps());
  assert.equal(plan.ok, true, JSON.stringify(plan.issues));
  const out = formatPreview(conv, plan, recipes);
  assert.ok(out.includes([
    '/feature → task check (.work/sdd/<task>/00_input.md) → planner (spec: .work/sdd/<task>/01_planner_plan.md) → user approval → freeze → implementer (build: .work/sdd/<task>/02_implementer_changes.md) → tester (build: .work/sdd/<task>/03_tester_test-report.md) → reviewer (verification: .work/sdd/<task>/04_reviewer_review.md, up to 2 fix rounds) → planner (docs: the project docs the spec names) → report → lessons (only when there are any; you choose what goes into the project\'s instruction file)',
    '',
    '[Method]',
    '- Task folder: .work/sdd/<task>/ (one per task; the results are the project files)',
    '- Docs: after a verification without failures, the project docs the change made outdated (README, docs/) are brought up to date; the user approves the list with the spec',
    '- Not committed: .work/.gitignore keeps .work/ out of git (the process notes stay on this machine)',
    '- Spec approval: the user approves the acceptance criteria before anything is built',
    '- Fix rounds after a failed verification: 2, then stop and report',
    '- Helper script: .claude/skills/feature-sdd/sdd.mjs (freeze, check, coverage, run, verify, docs, clean)',
    '',
    '[Code conventions · feature-conventions · for: implementer, tester, reviewer]',
    'Analyzed 2026-12-09 (commit a1b2c3d)',
    'Architecture',
    '- (high) Routes are registered in src/server.js, and each route calls a handler from the module of its resource.',
    '  evidence: src/server.js, src/users.js:12-30',
    '- (medium) Handlers return plain objects; only src/server.js turns them into HTTP responses.',
    '  evidence: src/users.js:3',
    '- (medium) Shared helpers live in src/lib/ and never import a resource module.',
    '  evidence: src/lib/http.js, src/users.js:1',
    'Testing',
    '- (high) Each module has a node:test file with the same base name under tests/.',
    '  evidence: tests/users.test.js',
    '',
    '[Hooks · owned by this harness]',
  ].join('\n')), out);
  assert.ok(out.includes(' [new] .claude/skills/feature-conventions/SKILL.md'));
  assert.ok(out.includes('· 14 files ·'));
  removeTempProject(dir);
});

test('a long rule is shown in full, a missing commit is left out, and no block appears without conventions', () => {
  const dir = makeTempProject(CONVENTIONS_PROJECT_FILES);
  const conv = loadConventionsBlueprint();
  const long = `Every handler validates its input before it touches the store. ${'It never trusts the request body. '.repeat(20).trim()}`;
  const conventions = /** @type {import('../scripts/lib/types.mjs').Conventions} */ (conv.conventions);
  conventions.commit = null;
  conventions.sections[1].rules[0].text = long;
  const out = formatPreview(conv, computePlan(dir, conv, deps()), recipes);
  assert.ok(out.includes('\nAnalyzed 2026-12-09\n'), out);
  assert.ok(out.includes(`\n- (high) ${long}\n`), out);
  assert.ok(!formatPreview(bp, computePlan(dir, bp, deps()), recipes).includes('[Code conventions'));
  removeTempProject(dir);
});

// --- Planning blueprints (phase 3) ---

test('a planning preview says planning harness, lists every interview question after the roles, and starts the workflow with the interview', () => {
  const dir = makeTempProject({});
  const plan = loadPlanningBlueprint();
  const result = computePlan(dir, plan, deps());
  assert.equal(result.ok, true, JSON.stringify(result.issues));
  const out = formatPreview(plan, result, recipes);
  assert.ok(out.startsWith([
    'Harness plan: blog-plan  (planning harness · 4 roles · 11 files · 4 hooks · project protection on)',
    '',
    '[Roles]',
    '- blog-plan-analyst · Writing the domain notes: readers, key concepts, existing posts and sources (domain.md) · Read, Grep, Glob, Write · model: inherit',
    '- blog-plan-planner · Writing the post spec: goal, key messages and scope (spec.md) · Read, Grep, Glob, Write · model: inherit',
    '- blog-plan-plan-writer · Writing the outline and the ordered writing tasks (plan.md) · Read, Grep, Glob, Write · model: inherit',
    '- blog-plan-reviewer · Cross-checking the documents and writing the handoff (handoff.md) · Read, Grep, Glob, Write · model: inherit',
    '',
    '[Interview · asked by /blog-plan while framing the topic]',
    '1. Who is the post for, and what should a reader be able to do after reading it?',
    '2. What is the one point the post must get across?',
    '3. Which sources, examples or earlier posts should it build on?',
    '4. How long should it be, and is there a publishing date?',
    '',
    '[Workflow]',
    '/blog-plan → status check → question framing (.work/plan/<NN>-<topic>/00_input.md) → analyst (research: .work/plan/<NN>-<topic>/01_analyst_<angle>.md) → planner (options: .work/plan/<NN>-<topic>/02_planner_spec.md) → plan-writer (review: .work/plan/<NN>-<topic>/03_plan-writer_plan.md, up to 2 revision rounds) → user decision → reviewer (record: .work/plan/<NN>-<topic>/handoff.md)',
    '',
    '[Method]',
    '- Topic folder: .work/plan/<NN>-<topic>/ (one per topic; decisions indexed in .work/plan/decisions.md)',
    '- Not committed: .work/.gitignore keeps .work/ out of git (the process notes stay on this machine)',
    '- Revision rounds after the review: 2; the user decides',
    '',
    '[Hooks · owned by this harness]',
    '1. Output check · Stop · analyst scope',
  ].join('\n')), out);
  assert.ok(out.includes(' [new] .claude/skills/blog-plan-reviewer-playbook/SKILL.md'));
  assert.ok(out.trimEnd().endsWith(`Approval code: ${result.digest}`));
  removeTempProject(dir);
});

test('a long interview question is shown in full', () => {
  const dir = makeTempProject({});
  const plan = loadPlanningBlueprint();
  const interview = /** @type {string[]} */ (plan.interview);
  interview[2] = `Which sources should it build on? ${'List every one, with the part of it that matters. '.repeat(10).trim()}`;
  const out = formatPreview(plan, computePlan(dir, plan, deps()), recipes);
  assert.ok(out.includes(`\n3. ${interview[2]}\n`), out);
  removeTempProject(dir);
});

test('an execution preview has no interview block: the workflow starts with the task check and shows the gates', () => {
  const dir = makeTempProject({});
  const out = formatPreview(bp, computePlan(dir, bp, deps()), recipes);
  assert.ok(out.startsWith([
    'Harness plan: feature  (execution harness · 4 roles · 13 files · 1 hooks · project protection on)',
    '',
    '[Roles]',
    '- feature-planner · Writing the implementation plan (plan.md) · Read, Grep, Glob, Write · model: inherit',
    '- feature-implementer · Implementing the plan and summarizing the changes (changes.md) · Read, Grep, Glob, Edit, Write, Bash · model: inherit',
    '- feature-tester · Adding tests and reporting the test results (test-report.md) · Read, Grep, Glob, Edit, Write, Bash · model: inherit',
    '- feature-reviewer · Reviewing the changes and writing the review report (review.md) · Read, Grep, Glob, Write · model: inherit',
    '',
    '[Workflow]',
    '/feature → task check (.work/sdd/<task>/00_input.md) → planner (spec: .work/sdd/<task>/01_planner_plan.md) → user approval → freeze → implementer (build: .work/sdd/<task>/02_implementer_changes.md) → tester (build: .work/sdd/<task>/03_tester_test-report.md) → reviewer (verification: .work/sdd/<task>/04_reviewer_review.md, up to 2 fix rounds) → planner (docs: the project docs the spec names) → report → lessons (only when there are any; you choose what goes into the project\'s instruction file)',
    '',
    '[Method]',
    '- Task folder: .work/sdd/<task>/ (one per task; the results are the project files)',
    '- Docs: after a verification without failures, the project docs the change made outdated (README, docs/) are brought up to date; the user approves the list with the spec',
    '- Not committed: .work/.gitignore keeps .work/ out of git (the process notes stay on this machine)',
    '- Spec approval: the user approves the acceptance criteria before anything is built',
    '- Fix rounds after a failed verification: 2, then stop and report',
    '- Helper script: .claude/skills/feature-sdd/sdd.mjs (freeze, check, coverage, run, verify, docs, clean)',
    '',
    '[Hooks · owned by this harness]',
  ].join('\n')), out);
  assert.ok(!out.includes('[Interview'));
  removeTempProject(dir);
});

// --- Linked pairs (phase 3) ---

const OUTPUT_CHECK = [
  '   What it does: When a role finishes, checks that every checklist item is done and sends it back to work if not.',
  '   Type: prompt (no script)',
];

test('a pair preview: one header, a block per harness with links, then the shared protection, files and approval code', () => {
  const dir = makeTempProject({});
  const pair = loadBlogPair();
  const plan = computePlan(dir, pair, deps());
  assert.equal(plan.ok, true, JSON.stringify(plan.issues));
  const out = formatPreview(pair, plan, recipes);
  assert.equal(out, [
    'Harness plan: blog-plan + blog  (linked pair · 2 harnesses · 18 files · 6 hooks · project protection on)',
    '',
    '== blog-plan  (planning harness · 4 roles · 4 hooks)',
    '',
    '[Roles]',
    '- blog-plan-analyst · Writing the domain notes: readers, key concepts, existing posts and sources (domain.md) · Read, Grep, Glob, Write · model: inherit',
    '- blog-plan-planner · Writing the post spec: goal, key messages and scope (spec.md) · Read, Grep, Glob, Write · model: inherit',
    '- blog-plan-plan-writer · Writing the outline and the ordered writing tasks (plan.md) · Read, Grep, Glob, Write · model: inherit',
    '- blog-plan-reviewer · Cross-checking the documents and writing the handoff (handoff.md) · Read, Grep, Glob, Write · model: inherit',
    '',
    '[Interview · asked by /blog-plan while framing the topic]',
    '1. Who is the post for, and what should a reader be able to do after reading it?',
    '2. What is the one point the post must get across?',
    '3. Which sources, examples or earlier posts should it build on?',
    '4. How long should it be, and is there a publishing date?',
    '',
    '[Workflow]',
    '/blog-plan → status check → question framing (.work/plan/<NN>-<topic>/00_input.md) → analyst (research: .work/plan/<NN>-<topic>/01_analyst_<angle>.md) → planner (options: .work/plan/<NN>-<topic>/02_planner_spec.md) → plan-writer (review: .work/plan/<NN>-<topic>/03_plan-writer_plan.md, up to 2 revision rounds) → user decision → reviewer (record: .work/plan/<NN>-<topic>/handoff.md)',
    '',
    '[Method]',
    '- Topic folder: .work/plan/<NN>-<topic>/ (one per topic; decisions indexed in .work/plan/decisions.md)',
    '- Not committed: .work/.gitignore keeps .work/ out of git (the process notes stay on this machine)',
    '- Revision rounds after the review: 2; the user decides',
    '',
    '[Links]',
    'feeds /blog: each run of /blog starts from a handoff.md in .work/plan/<NN>-<topic>/',
    '',
    '[Hooks · owned by this harness]',
    '1. Output check · Stop · analyst scope', ...OUTPUT_CHECK,
    '2. Output check · Stop · planner scope', ...OUTPUT_CHECK,
    '3. Output check · Stop · plan-writer scope', ...OUTPUT_CHECK,
    '4. Output check · Stop · reviewer scope', ...OUTPUT_CHECK,
    '',
    '== blog  (execution harness · 2 roles · 2 hooks)',
    '',
    '[Roles]',
    '- blog-writer · Writing the first draft of the post (draft.md) · Read, Grep, Glob, Write · model: inherit',
    '- blog-editor · Editing the draft into the final post (final.md) · Read, Grep, Glob, Write · model: inherit',
    '',
    '[Workflow]',
    '/blog → task check (.work/sdd/<task>/00_input.md) → plan handoff (.work/plan/<NN>-<topic>/handoff.md) → writer (spec: .work/sdd/<task>/01_writer_draft.md) → user approval → freeze → editor (build: .work/sdd/<task>/02_editor_final.md) → writer (verification: .work/sdd/<task>/03_writer_check.md, up to 2 fix rounds) → writer (docs: the project docs the spec names) → report → lessons (only when there are any; you choose what goes into the project\'s instruction file)',
    '',
    '[Method]',
    '- Task folder: .work/sdd/<task>/ (one per task; the results are the project files)',
    '- Docs: after a verification without failures, the project docs the change made outdated (README, docs/) are brought up to date; the user approves the list with the spec',
    '- Not committed: .work/.gitignore keeps .work/ out of git (the process notes stay on this machine)',
    '- Spec approval: the user approves the acceptance criteria before anything is built',
    '- Fix rounds after a failed verification: 2, then stop and report',
    '- Helper script: .claude/skills/blog-sdd/sdd.mjs (freeze, check, coverage, run, verify, docs, clean)',
    '',
    '[Links]',
    'builds from /blog-plan: reads .work/plan/<NN>-<topic>/handoff.md in its task check',
    '',
    '[Hooks · owned by this harness]',
    '1. Output check · Stop · writer scope', ...OUTPUT_CHECK,
    '2. Output check · Stop · editor scope', ...OUTPUT_CHECK,
    '',
    '[Project protection (shared) · installed once, kept when harnesses are removed]',
    ' [changed] .claude/settings.json (additions only)',
    '   + permissions.deny: "Read(**/.env)"',
    '   + permissions.deny: "Read(**/.env.*)"',
    '   + permissions.deny: "Read(**/.envrc)"',
    '   + permissions.deny: "Read(!**/.env.example)"',
    '   + hooks.PreToolUse (Bash): node ${CLAUDE_PROJECT_DIR}/.claude/hooks/harness-kit/env-guard.mjs --allow .env.example',
    ' · Secret-file Bash check · PreToolUse · whole project',
    '   What it does: Asks before running a Bash command that mentions a secret env file (.env, .env.*, .envrc) and is not already blocked by the deny rules.',
    '   Command: node ${CLAUDE_PROJECT_DIR}/.claude/hooks/harness-kit/env-guard.mjs --allow .env.example',
    '',
    '[Files]',
    ...plan.entries.map((e) => ` [new] ${e.path}`),
    ' [changed] .claude/settings.json (additions only)',
    '',
    `Approval code: ${plan.digest}`,
  ].join('\n'));
  assert.equal(out.split(' [new] .claude/hooks/harness-kit/env-guard.mjs').length, 2);
  removeTempProject(dir);
});

test('a pair preview follows the argument order; conventions come after the links; issues are listed before the code', () => {
  const dir = makeTempProject({ 'posts/a.md': '# A\n' });
  const [planning, execution] = loadBlogPair();
  execution.conventions = {
    analyzedAt: '2026-12-09', commit: null, roles: ['editor'],
    sections: [{ title: 'Style', rules: [{ text: 'Posts use sentence-case headings.', evidence: ['posts/a.md'], confidence: 'high' }] }],
  };
  execution.roles[0].tools = ['Read', 'Write', 'Frobnicate'];
  const plan = computePlan(dir, [execution, planning], deps());
  assert.equal(plan.ok, true, JSON.stringify(plan.issues));
  const out = formatPreview([execution, planning], plan, recipes);
  assert.ok(out.startsWith('Harness plan: blog + blog-plan  (linked pair · 2 harnesses · 19 files · 6 hooks · project protection on)\n\n== blog  (execution harness · 2 roles · 2 hooks)\n'), out);
  assert.ok(out.indexOf('== blog  (') < out.indexOf('== blog-plan  ('));
  assert.ok(out.includes([
    '[Links]',
    'builds from /blog-plan: reads .work/plan/<NN>-<topic>/handoff.md in its task check',
    '',
    '[Code conventions · blog-conventions · for: editor]',
    'Analyzed 2026-12-09',
    'Style',
    '- (high) Posts use sentence-case headings.',
    '  evidence: posts/a.md',
    '',
    '[Hooks · owned by this harness]',
  ].join('\n')), out);
  assert.ok(out.includes('\n[warning] BP_TOOL_UNKNOWN ([blog] roles[0].tools): '), out);
  assert.ok(out.trimEnd().endsWith(`Approval code: ${plan.digest}`));
  removeTempProject(dir);
});

test('a pair preview without protection in a project that has it says these harnesses add nothing', () => {
  const dir = makeTempProject({});
  const first = computePlan(dir, bp, deps());
  const dir2 = makeTempProject({ '.claude/settings.json': first.settings?.after ?? '' });
  const pair = loadBlogPair().map((b) => ({ ...b, projectBaseline: { envProtection: false, envExceptions: [] } }));
  const plan = computePlan(dir2, pair, deps());
  assert.equal(plan.ok, true, JSON.stringify(plan.issues));
  const out = formatPreview(pair, plan, recipes);
  assert.ok(out.includes('project protection already installed, kept)'), out);
  assert.ok(out.includes(' already installed in this project; these harnesses add nothing, and the existing protection stays as it is'), out);
  removeTempProject(dir); removeTempProject(dir2);
});

test('a single-harness preview shows no links block and no plan handoff step, and an array of one previews the same', () => {
  const dir = makeTempProject({});
  const plan = loadPlanningBlueprint();
  const result = computePlan(dir, plan, deps());
  const out = formatPreview(plan, result, recipes);
  assert.equal(formatPreview([plan], result, recipes), out);
  assert.ok(!out.includes('[Links]') && !out.includes('== ') && !out.includes('plan handoff'));
  removeTempProject(dir);
});

test('an edit plan with delete entries previews without crashing and prints each one with its reason', async () => {
  const { applyPlan } = await import('../scripts/lib/apply.mjs');
  const { withoutRole } = await import('./helpers.mjs');
  const dir = makeTempProject({});
  assert.equal(applyPlan(dir, computePlan(dir, bp, deps())).ok, true);
  const next = withoutRole(bp, 'tester');
  const out = formatPreview(next, computePlan(dir, next, { ...deps(), edit: true }), recipes);
  assert.ok(out.includes('[delete] .claude/agents/feature-tester.md\n   The harness no longer has this file, so it moves to the backup.'), out);
  assert.ok(out.includes('[delete] .claude/skills/feature-tester-playbook/SKILL.md\n   The harness no longer has this file'));
  assert.ok(out.includes('[update] .claude/skills/feature/SKILL.md\n'));
  removeTempProject(dir);
});
