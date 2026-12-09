// @ts-check
// Template contract tests: every blueprint in templates/ must install as written and teach what the references teach.
// Why: /harness-kit:new starts from these files when the goal matches. A template that fails plan, or whose output-check
// drifts from its playbook checklist, would break every harness built from it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { validateBlueprint } from '../scripts/lib/blueprint.mjs';
import { loadRecipes } from '../scripts/lib/recipes.mjs';
import { computePlan } from '../scripts/lib/plan.mjs';
import { makeTempProject, removeTempProject } from './helpers.mjs';

/** @typedef {import('../scripts/lib/types.mjs').Blueprint} Blueprint */

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const recipes = loadRecipes(join(ROOT, 'recipes'));
const CODE_REVIEW = 'templates/code-review.json';

/** @param {string} rel @returns {string} */
const read = (rel) => readFileSync(join(ROOT, rel), 'utf8');
/** Reads a template fresh each time, so tests do not share objects. @param {string} rel @returns {Blueprint} */
const loadTemplate = (rel) => JSON.parse(read(rel));

/**
 * The items of a playbook's `## Checklist` section, in order.
 * @param {string} body playbook body
 * @returns {string[]}
 */
function checklistOf(body) {
  const m = body.match(/\n## Checklist\n([\s\S]*?)(?:\n## |$)/);
  assert.ok(m, 'the playbook has no ## Checklist section');
  return m[1].split('\n').filter((line) => line.startsWith('- ')).map((line) => line.slice(2));
}

/**
 * Plans a blueprint in a fresh temporary project made of `files`.
 * @param {unknown} bp
 * @param {Record<string, string>} files
 */
function planIn(bp, files) {
  const dir = makeTempProject(files);
  const home = makeTempProject({});
  try {
    return computePlan(dir, bp, { recipes, homeDir: home, now: '2026-12-09T00:00:00Z', kitVersion: '0.1.0' });
  } finally {
    removeTempProject(dir);
    removeTempProject(home);
  }
}

test('templates.md lists every template file, and only those', () => {
  const files = readdirSync(join(ROOT, 'templates')).filter((f) => f.endsWith('.json')).sort();
  const md = read('references/templates.md');
  const listed = [...md.matchAll(/^\| `([a-z0-9-]+)` \| `\$\{CLAUDE_PLUGIN_ROOT\}\/templates\/([a-z0-9-]+\.json)` \|/gm)];
  assert.deepEqual(listed.map((m) => m[2]).sort(), files);
  // The template id in the first column is the file name without .json.
  for (const m of listed) assert.equal(`${m[1]}.json`, m[2]);
});

test('the code-review template is a valid English execution blueprint for change-review', () => {
  const bp = loadTemplate(CODE_REVIEW);
  assert.equal(bp.schemaVersion, 1);
  assert.equal(bp.kind, 'execution');
  assert.equal(bp.language, 'en');
  // Not "review": the harness must not shadow Claude Code's own review commands.
  assert.equal(bp.name, 'change-review');
  assert.equal(bp.workDir, 'work/change-review');
  assert.equal(bp.entry.argumentHint, '[branch, commit range, PR or files to review]');
  assert.match(bp.entry.body, /^Topic: \$ARGUMENTS$/m);
  assert.deepEqual(bp.projectBaseline, { envProtection: true, envExceptions: ['.env.example'] });
  assert.equal(bp.conventions, undefined, 'conventions come from analyzing a real project, never from the template');
  assert.deepEqual(validateBlueprint(bp, { recipes }), []);
  // The template texts never name the harness, so renaming it (templates.md, step 5) changes nothing else.
  const texts = [bp.goal.summary, bp.entry.description, bp.entry.body, ...bp.flow.map((s) => s.input),
    ...bp.roles.flatMap((r) => [r.description, r.body, r.playbook.description, r.playbook.body])];
  for (const t of texts) assert.doesNotMatch(t, /change-review/);
});

test('the code-review roles have the tools and outputs templates.md describes', () => {
  const bp = loadTemplate(CODE_REVIEW);
  const shape = bp.roles.map((r) => ({ id: r.id, tools: r.tools }));
  assert.deepEqual(shape, [
    { id: 'analyst', tools: ['Read', 'Grep', 'Glob', 'Write', 'Bash'] },
    { id: 'reviewer', tools: ['Read', 'Grep', 'Glob', 'Write'] },
    { id: 'fixer', tools: ['Read', 'Grep', 'Glob', 'Edit', 'Write'] },
  ]);
  assert.deepEqual(bp.flow.map((s) => [s.step, s.role, s.output]), [[1, 'analyst', 'scope.md'], [2, 'reviewer', 'review.md'], [3, 'fixer', 'fixes.md']]);
});

test('the code-review hooks: bash-confirm on the analyst, output-check on the reviewer with its checklist verbatim', () => {
  const bp = loadTemplate(CODE_REVIEW);
  assert.deepEqual(bp.hooks.map((h) => [h.recipe, h.scope]), [['bash-confirm', 'role:analyst'], ['output-check', 'role:reviewer']]);
  assert.deepEqual(bp.hooks[0].params, {});
  const reviewer = bp.roles.find((r) => r.id === 'reviewer');
  assert.ok(reviewer);
  assert.deepEqual(bp.hooks[1].params.checklist, checklistOf(reviewer.playbook.body));
});

test('every code-review playbook ends with a completion report that repeats its checklist word for word', () => {
  for (const role of loadTemplate(CODE_REVIEW).roles) {
    const items = checklistOf(role.playbook.body);
    assert.ok(items.length > 0, `${role.id} has an empty checklist`);
    const report = role.playbook.body.slice(role.playbook.body.indexOf('## Completion report'));
    assert.ok(report.startsWith('## Completion report'), `${role.id} has no completion report`);
    for (const item of items) assert.ok(report.includes(`- ${item}: done | not done (reason)`), `${role.id}: ${item}`);
  }
});

test('the code-review template plans cleanly in an empty project (installable as written)', () => {
  const plan = planIn(loadTemplate(CODE_REVIEW), {});
  // The only issue is the expected Bash notice: the analyst reads the changes with git.
  assert.deepEqual(plan.issues.map((i) => `${i.level} ${i.code} ${i.path}`), ['warning AGENT_TOOL_BASH .claude/agents/change-review-analyst.md']);
  assert.equal(plan.ok, true);
  assert.ok(plan.entries.every((e) => e.status === 'new'));
});

test('the code-review template adapted as templates.md describes plans cleanly in a Node project', () => {
  // A project with Prettier, ESLint, a lockfile and a migrations folder, and the code the conventions cite.
  const files = {
    'package.json': `${JSON.stringify({ name: 'shop', devDependencies: { prettier: '^3.0.0', eslint: '^9.0.0' } })}\n`,
    'package-lock.json': '{}\n',
    'migrations/001-init.sql': 'create table orders (id int);\n',
    'src/server.js': "export const routes = {};\n",
  };
  const bp = loadTemplate(CODE_REVIEW);
  bp.hooks.push(
    { recipe: 'auto-format', scope: 'role:fixer', params: { formatter: ['prettier'] } },
    { recipe: 'lint-feedback', scope: 'role:fixer', params: { linter: ['eslint'] } },
    { recipe: 'protect-paths', scope: 'role:fixer', params: { paths: ['package-lock.json', 'migrations/'] } },
  );
  bp.conventions = {
    analyzedAt: '2026-12-09', commit: null, roles: ['reviewer', 'fixer'],
    sections: [{ title: 'Architecture', rules: [{ text: 'Routes are exported from src/server.js', evidence: ['src/server.js:1'], confidence: 'medium' }] }],
  };
  const plan = planIn(bp, files);
  assert.deepEqual(plan.issues.map((i) => `${i.level} ${i.code}`), ['warning AGENT_TOOL_BASH']);
  assert.equal(plan.ok, true);
  const fixer = plan.entries.find((e) => e.path === '.claude/agents/change-review-fixer.md');
  assert.ok(fixer);
  for (const text of ['auto-format.mjs', 'lint-feedback.mjs', 'protect-paths.mjs', 'change-review-conventions']) {
    assert.ok(fixer.content.includes(text), `the fixer agent must include ${text}`);
  }
  // The same formatter is rejected in a project that does not have it, as hook-selection.md says.
  const bare = planIn(bp, { 'src/server.js': 'export const routes = {};\n' });
  assert.ok(bare.issues.some((i) => i.code === 'HOOK_PARAM_NOT_DETECTED'));
});
