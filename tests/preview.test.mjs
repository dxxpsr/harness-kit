// @ts-check
// Preview tests: the user must see sections, statuses, the exact hook command, and the approval code.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { computePlan } from '../scripts/lib/plan.mjs';
import { formatPreview, formatIssues } from '../scripts/lib/preview.mjs';
import { loadRecipes } from '../scripts/lib/recipes.mjs';
import { makeTempProject, removeTempProject } from './helpers.mjs';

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
