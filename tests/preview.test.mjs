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
  CONVENTIONS_PROJECT_FILES, loadConventionsBlueprint, loadRecipesWithFakes, makeTempProject, removeTempProject,
} from './helpers.mjs';

const recipes = loadRecipes(fileURLToPath(new URL('../recipes', import.meta.url)));
const bp = JSON.parse(readFileSync(fileURLToPath(new URL('./fixtures/feature.blueprint.json', import.meta.url)), 'utf8'));
const deps = () => ({ recipes, homeDir: makeTempProject({}), now: '2026-12-09T00:00:00Z', kitVersion: '0.1.0' });

test('the preview has the sections, status labels, the actual hook command, and the approval code', () => {
  const dir = makeTempProject({});
  const plan = computePlan(dir, bp, deps());
  const out = formatPreview(bp, plan, recipes);
  for (const s of ['[Roles]', '[Workflow]', '[Hooks · owned by this harness]', '[Project protection (shared) · installed once, kept when harnesses are removed]', '[Files]',
    '[new] .claude/agents/feature-reviewer.md', '[changed] .claude/settings.json (additions only)', 'env-guard.mjs',
    'node ${CLAUDE_PROJECT_DIR}/.claude/hooks/harness-kit/env-guard.mjs --allow .env.example', 'Harness plan: feature  (execution harness · 4 roles · 10 files · 1 hooks · project protection on)']) {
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
    '/feature → planner (work/feature/<topic>/plan.md) → implementer (work/feature/<topic>/changes.md) → tester (work/feature/<topic>/test-report.md) → reviewer (work/feature/<topic>/review.md) → user review',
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
  assert.ok(out.includes('· 11 files ·'));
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
