// @ts-check
// Template contract tests: every blueprint in templates/ must install as written and teach what the references teach.
// Why: /harness-kit:new starts from these files when the goal matches. A template that fails plan, or whose output-check
// drifts from its playbook checklist, would break every harness built from it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { outputDirOf, validateBlueprint } from '../scripts/lib/blueprint.mjs';
import { loadRecipes } from '../scripts/lib/recipes.mjs';
import { computePlan } from '../scripts/lib/plan.mjs';
import { renderHarness } from '../scripts/lib/render.mjs';
import { docsRoleOf } from '../scripts/lib/orchestrator.mjs';
import { makeTempProject, removeTempProject } from './helpers.mjs';

/** @typedef {import('../scripts/lib/types.mjs').Blueprint} Blueprint */

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const recipes = loadRecipes(join(ROOT, 'recipes'));
const CODE_REVIEW = 'templates/code-review.json';
const FEATURE_DEVELOPMENT = 'templates/feature-development.json';
const DOMAIN_PLANNING = 'templates/domain-planning.json';
const CONTENT_PRODUCTION = 'templates/content-production.json';
const RESEARCH = 'templates/research.json';
// Every template file, so a new template is covered by the shared tests below without further edits.
const TEMPLATE_FILES = readdirSync(join(ROOT, 'templates')).filter((f) => f.endsWith('.json')).sort().map((f) => `templates/${f}`);
// The only issues a template may raise when planned as written. Why a list per template: a warning is a notice the user
// sees in every preview built from the template, so each one must be deliberate (the code-review analyst runs git).
/** @type {Record<string, string[]>} */
const EXPECTED_ISSUES = {
  [CODE_REVIEW]: ['analyst', 'qa', 'fixer'].map((id) => `warning AGENT_TOOL_BASH .claude/agents/change-review-${id}.md`),
  [FEATURE_DEVELOPMENT]: ['qa', 'implementer'].map((id) => `warning AGENT_TOOL_BASH .claude/agents/feature-${id}.md`),
};
// A minimal code project: a package manifest and one source file.
const CODE_PROJECT = { 'package.json': `${JSON.stringify({ name: 'shop' })}\n`, 'src/index.js': 'export const app = {};\n' };
// Hangul syllables and jamo, as in docs.test.mjs: templates are English, and translating is a step of templates.md.
const HANGUL = /[ᄀ-ᇿ㄰-㆏가-힯]/;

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
 * The text of a `## <heading>` section of a body, up to the next `## ` heading outside a code fence (or the end).
 * Why fence-aware: an output format section holds a fenced example whose own `## ` headings belong to the section.
 * @param {string} body
 * @param {string} heading e.g. 'Output format'
 * @returns {string}
 */
function sectionOf(body, heading) {
  const lines = body.split('\n');
  const start = lines.indexOf(`## ${heading}`);
  assert.ok(start >= 0, `no ## ${heading} section`);
  let inFence = false;
  let end = lines.length;
  for (let i = start + 1; i < lines.length; i++) {
    if (lines[i].startsWith('```')) inFence = !inFence;
    else if (!inFence && lines[i].startsWith('## ')) { end = i; break; }
  }
  return lines.slice(start + 1, end).join('\n');
}

/**
 * The `## ` headings of a body outside code fences, in order.
 * @param {string} body
 * @returns {string[]}
 */
function headingsOf(body) {
  let inFence = false;
  /** @type {string[]} */
  const out = [];
  for (const line of body.split('\n')) {
    if (line.startsWith('```')) inFence = !inFence;
    else if (!inFence && line.startsWith('## ')) out.push(line.slice(3));
  }
  return out;
}

/**
 * Every text of a template that ends up in a generated file or the preview (the parts Claude writes).
 * @param {Blueprint} bp
 * @returns {string[]}
 */
function textsOf(bp) {
  return [bp.goal.summary, bp.entry.description, bp.entry.argumentHint ?? '', bp.entry.body, ...bp.flow.map((s) => s.input),
    ...(bp.interview ?? []),
    ...bp.roles.flatMap((r) => [r.title, r.description, r.responsibility, r.body, r.playbook.description, r.playbook.body])];
}

/**
 * Removes a role the way templates.md tells Claude to: the role, its flow step (the later steps renumbered) and its
 * hooks. The caller rewrites the inputs that named the removed step's output.
 * @param {Blueprint} bp
 * @param {string} roleId
 * @returns {Blueprint}
 */
function withoutRole(bp, roleId) {
  assert.ok(bp.flow.some((s) => s.role === roleId), `${roleId} is not in the flow`);
  bp.roles = bp.roles.filter((r) => r.id !== roleId);
  bp.flow = bp.flow.filter((s) => s.role !== roleId).map((s, i) => ({ ...s, step: i + 1 }));
  bp.hooks = bp.hooks.filter((h) => h.scope !== `role:${roleId}`);
  return bp;
}

/**
 * Plans a blueprint, or a linked pair, in a fresh temporary project made of `files`.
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

// --- Every template ---

test('every template playbook ends with a completion report that repeats its checklist word for word, in order', () => {
  for (const file of TEMPLATE_FILES) {
    for (const role of loadTemplate(file).roles) {
      const items = checklistOf(role.playbook.body);
      assert.ok(items.length > 0 && items.length <= 10, `${file} ${role.id}: 1-10 checklist items (the output-check limit)`);
      const report = role.playbook.body.slice(role.playbook.body.indexOf('## Completion report'));
      assert.ok(report.startsWith('## Completion report'), `${file} ${role.id} has no completion report`);
      const reported = report.split('\n').filter((l) => l.endsWith(': done | not done (reason)')).map((l) => l.slice(2, -': done | not done (reason)'.length));
      assert.deepEqual(reported, items, `${file} ${role.id}`);
    }
  }
});

test('a role with two steps labels its checklist items by step and says so in its completion report', () => {
  for (const file of TEMPLATE_FILES) {
    const bp = loadTemplate(file);
    for (const role of bp.roles) {
      // The role of the spec step also writes the result docs when the template has docsDir: one more step, one more label.
      const steps = [...bp.flow.filter((s) => s.role === role.id).map((s) => s.stage), ...(docsRoleOf(bp) === role.id ? ['docs'] : [])];
      const items = checklistOf(role.playbook.body);
      if (steps.length < 2) {
        assert.ok(items.every((i) => !/^[A-Z][a-z]+: /.test(i)), `${file} ${role.id}: one step, no labels`);
        continue;
      }
      // Each item starts with the label of one of its steps, so output-check judges only the step the agent reports.
      assert.ok(items.every((i) => /^[A-Z][a-z]+: /.test(i)), `${file} ${role.id}`);
      assert.equal(new Set(items.map((i) => i.split(':')[0])).size, steps.length, `${file} ${role.id}: one label per step`);
      const other = steps.length > 2 ? 'other steps' : 'other step';
      assert.ok(role.playbook.body.includes(`Step: <the step you did>\nChecklist (write "not this step" for the items of the ${other}):`), `${file} ${role.id}`);
    }
  }
});

test('every template plans cleanly as written, in an empty project and in a code project', () => {
  assert.equal(TEMPLATE_FILES.length, 5);
  for (const file of TEMPLATE_FILES) {
    for (const [label, files] of /** @type {Array<[string, Record<string, string>]>} */ ([['empty', {}], ['code', CODE_PROJECT]])) {
      const plan = planIn(loadTemplate(file), files);
      assert.deepEqual(plan.issues.map((i) => `${i.level} ${i.code} ${i.path}`), EXPECTED_ISSUES[file] ?? [], `${file} (${label} project)`);
      assert.equal(plan.ok, true, `${file} (${label} project)`);
      assert.ok(plan.entries.length > 0 && plan.entries.every((e) => e.status === 'new'), `${file} (${label} project): every file is new, no conflict`);
    }
  }
});

test('every template is English only', () => {
  for (const file of TEMPLATE_FILES) {
    assert.equal(loadTemplate(file).language, 'en', file);
    assert.equal(HANGUL.test(read(file)), false, `${file} contains Korean text`);
  }
});

test('every template is a valid schema 2 blueprint with protection on, no conventions or links, and texts that never name the harness', () => {
  for (const file of TEMPLATE_FILES) {
    const bp = loadTemplate(file);
    assert.equal(bp.schemaVersion, 2, file);
    assert.deepEqual(validateBlueprint(bp, { recipes }), [], file);
    assert.deepEqual(bp.projectBaseline, { envProtection: true, envExceptions: ['.env.example'] }, file);
    assert.equal(bp.conventions, undefined, `${file}: conventions come from analyzing a real project, never from the template`);
    assert.equal(bp.links, undefined, `${file}: links are added only when a pair is built`);
    assert.equal(outputDirOf(bp), bp.kind === 'planning' ? '.work/plan' : '.work/sdd', file);
    assert.equal(bp.fixRounds, 2, file);
    // Claude proposes a model for every role (judgment-heavy work opus, formulaic work sonnet).
    for (const r of bp.roles) assert.ok(r.model === 'opus' || r.model === 'sonnet', `${file} ${r.id}`);
    // A rename (templates.md) changes only the name, so no text may name the command, the generated agents and skills,
    // or the folder. A hyphenated name is no ordinary word, so it must not appear at all.
    const forbidden = [`/${bp.name}`, `${bp.name}-`, outputDirOf(bp)];
    if (bp.name.includes('-')) forbidden.push(bp.name);
    for (const t of textsOf(bp)) {
      for (const f of forbidden) assert.ok(!t.includes(f), `${file}: "${f}" in ${JSON.stringify(t.slice(0, 80))}`);
    }
  }
});

test('every template agent and playbook body has the sections of writing-agents.md and writing-skills.md, in order', () => {
  for (const file of TEMPLATE_FILES) {
    for (const role of loadTemplate(file).roles) {
      const where = `${file} ${role.id}`;
      assert.ok(role.body.startsWith(`# ${role.title}\n\n`), `${where}: the body starts with the role title`);
      assert.deepEqual(headingsOf(role.body), ['Responsibility', 'Input', 'Output', 'What you do not do', 'Completion report'], where);
      assert.match(role.body, /never open \.env files/i, where);
      assert.match(role.body, /You cannot ask the user/, where);
      assert.ok(role.playbook.body.startsWith('# '), `${where}: the playbook starts with a title`);
      assert.deepEqual(headingsOf(role.playbook.body),
        ['Procedure', 'Checklist', 'Output format', 'Quality criteria', 'Common mistakes', 'Completion report'], where);
    }
  }
});

test('every template entry body holds only what the generated sections cannot', () => {
  for (const file of TEMPLATE_FILES) {
    const bp = loadTemplate(file);
    assert.match(bp.entry.body, /^# .+\n\nTopic: \$ARGUMENTS\n\nIf the topic above is empty, use the .+ from this conversation; if there is none, ask the user /, file);
    assert.deepEqual(headingsOf(bp.entry.body), bp.kind === 'planning' ? ['Topic', 'Decision', 'Final report'] : ['Task', 'Spec approval', 'Final report'], file);
    // The team, the folders, the procedure, the failures and the link sections are added by the renderer.
    assert.doesNotMatch(bp.entry.body, /generated by harness-kit|^## (Team|Task folder|Topic folder|Procedure|When something fails|Workflow|Interview|Handoff format|Plan handoff|After the handoff)/m, file);
    // The orchestrator is also started from a plain request, so its description says when to use it.
    assert.match(bp.entry.description, /Use it for /, file);
  }
});

test("every template output-check checklist is its role's playbook checklist, word for word", () => {
  for (const file of TEMPLATE_FILES) {
    const bp = loadTemplate(file);
    for (const hook of bp.hooks.filter((h) => h.recipe === 'output-check')) {
      const role = bp.roles.find((r) => `role:${r.id}` === hook.scope);
      assert.ok(role, `${file}: ${hook.scope} names no role`);
      assert.deepEqual(hook.params.checklist, checklistOf(role.playbook.body), `${file} ${hook.scope}`);
    }
  }
});

test('every role that runs commands in a template has bash-confirm', () => {
  for (const file of TEMPLATE_FILES) {
    const bp = loadTemplate(file);
    const withBash = bp.roles.filter((r) => r.tools.includes('Bash')).map((r) => `role:${r.id}`);
    assert.deepEqual(bp.hooks.filter((h) => h.recipe === 'bash-confirm').map((h) => h.scope).sort(), withBash.sort(), file);
  }
});

// --- The shape of each template (templates.md) ---

/** @param {Blueprint} bp @returns {Array<[number, string, string, string]>} */
const flowShape = (bp) => bp.flow.map((s) => [s.step, s.role, s.stage, s.output]);

test('feature-development: spec and contract, failing acceptance tests first, the build, then the verification', () => {
  const bp = loadTemplate(FEATURE_DEVELOPMENT);
  assert.deepEqual([bp.name, bp.kind, bp.tdd], ['feature', 'execution', { testCommand: 'npm test' }]);
  assert.deepEqual(flowShape(bp), [
    [1, 'spec-writer', 'spec', 'spec.md'], [2, 'spec-writer', 'contract', 'contract.md'], [3, 'qa', 'tests', 'tests.md'],
    [4, 'implementer', 'build', 'notes.md'], [5, 'qa', 'verify', 'report.md'],
  ]);
  assert.deepEqual(bp.roles.map((r) => [r.id, r.model, r.tools.join(',')]), [
    ['spec-writer', 'opus', 'Read,Grep,Glob,Write'], ['qa', 'opus', 'Read,Grep,Glob,Edit,Write,Bash'], ['implementer', 'sonnet', 'Read,Grep,Glob,Edit,Write,Bash'],
  ]);
  const implementer = /** @type {import('../scripts/lib/types.mjs').Role} */ (bp.roles.find((r) => r.id === 'implementer'));
  assert.match(implementer.body, /Never change an acceptance test or a frozen file/);
});

test('feature-development: the contract models the domain and ties every rule that must always hold to a criterion', () => {
  // Why: the rules a domain must always keep (a balance never below zero, a cancelled order never paid) become failing
  // acceptance tests only when a criterion decides them. A contract with a one-line data list let them slip past the spec.
  const bp = loadTemplate(FEATURE_DEVELOPMENT);
  const specWriter = /** @type {import('../scripts/lib/types.mjs').Role} */ (bp.roles.find((r) => r.id === 'spec-writer'));
  const format = sectionOf(specWriter.playbook.body, 'Output format');
  const headings = ['## Domain', '### Terms', '### Entities', '### Rules that must always hold', '### States', '## Interfaces'];
  const positions = headings.map((h) => format.indexOf(`\n${h}\n`));
  assert.ok(positions.every((p) => p >= 0), `the contract format has ${headings.join(', ')}`);
  assert.deepEqual([...positions].sort((a, b) => a - b), positions, 'the domain comes before the interfaces');
  assert.ok(format.includes('- <rule>: AC-<n>'), 'every rule names the criterion that decides it');
  assert.ok(!format.includes('## Data'), 'the domain replaces the data list');
  const items = checklistOf(specWriter.playbook.body);
  assert.ok(items.includes('Spec: rules that must always hold written as criteria'));
  assert.ok(items.includes('Contract: every rule that must always hold decided by a criterion'));
  // The generated method skill and orchestrator teach the same contract to any harness with a contract step.
  const files = renderHarness(bp, recipes);
  const method = files.find((f) => f.kind === 'method')?.content ?? '';
  const entry = files.find((f) => f.kind === 'entry')?.content ?? '';
  assert.match(method, /## Contract\nThe contract fixes what the parts share before anything is built: the domain \(/);
  assert.match(method, /A criterion decides every rule that must always hold\./);
  assert.match(entry, /a criterion decides every rule that must always hold before you freeze/);
});

test('code-review: the findings are the spec, the user chooses which to fix, regression tests come first', () => {
  const bp = loadTemplate(CODE_REVIEW);
  // Not "review": the harness must not shadow Claude Code's own review commands.
  assert.deepEqual([bp.name, bp.kind, bp.tdd], ['change-review', 'execution', { testCommand: 'npm test' }]);
  assert.deepEqual(flowShape(bp), [
    [1, 'analyst', 'research', 'scope.md'], [2, 'reviewer', 'spec', 'review.md'], [3, 'qa', 'tests', 'tests.md'],
    [4, 'fixer', 'build', 'fixes.md'], [5, 'qa', 'verify', 'report.md'],
  ]);
  assert.match(sectionOf(bp.entry.body, 'Spec approval'), /Ask which findings to fix; the default is every high and medium finding/);
  assert.match(sectionOf(bp.entry.body, 'Spec approval'), /If the user chooses none, or there are no findings, the run ends with the review/);
});

test('code-review adapted as templates.md describes plans cleanly in a Node project', () => {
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
  assert.deepEqual(plan.issues.map((i) => `${i.level} ${i.code}`), ['warning AGENT_TOOL_BASH', 'warning AGENT_TOOL_BASH', 'warning AGENT_TOOL_BASH']);
  assert.equal(plan.ok, true);
  const fixer = plan.entries.find((e) => e.path === '.claude/agents/change-review-fixer.md');
  assert.ok(fixer);
  for (const text of ['auto-format.mjs', 'lint-feedback.mjs', 'protect-paths.mjs', 'change-review-conventions', 'change-review-sdd']) {
    assert.ok(fixer.content.includes(text), `the fixer agent must include ${text}`);
  }
  // The same formatter is rejected in a project that does not have it, as hook-selection.md says.
  const bare = planIn(bp, { 'src/server.js': 'export const routes = {};\n' });
  assert.ok(bare.issues.some((i) => i.code === 'HOOK_PARAM_NOT_DETECTED'));
});

test('code-review without tests to run: no tdd and no tests step still plans, and the QA verifies by review', () => {
  const bp = withoutStep(loadTemplate(CODE_REVIEW), 'tests');
  delete bp.tdd;
  const plan = planIn(bp, {});
  assert.equal(plan.ok, true, JSON.stringify(plan.issues));
});

test('content-production: the planner writes the brief and checks the text; the writer and the editor build it', () => {
  const bp = loadTemplate(CONTENT_PRODUCTION);
  assert.deepEqual([bp.name, bp.kind, bp.tdd], ['content', 'execution', undefined]);
  assert.deepEqual(flowShape(bp), [
    [1, 'planner', 'spec', 'brief.md'], [2, 'writer', 'build', 'draft-notes.md'], [3, 'editor', 'build', 'edit-notes.md'], [4, 'planner', 'verify', 'check.md'],
  ]);
  assert.deepEqual(bp.hooks.map((h) => [h.recipe, h.scope]), bp.roles.map((r) => ['output-check', `role:${r.id}`]));
});

test('research: the lead frames and checks; the researcher, the analyst and the writer build the report', () => {
  const bp = loadTemplate(RESEARCH);
  assert.deepEqual([bp.name, bp.kind, bp.tdd], ['research', 'execution', undefined]);
  assert.deepEqual(flowShape(bp), [
    [1, 'lead', 'spec', 'brief.md'], [2, 'researcher', 'build', 'sources.md'], [3, 'analyst', 'build', 'findings.md'],
    [4, 'writer', 'build', 'notes.md'], [5, 'lead', 'verify', 'check.md'],
  ]);
  assert.deepEqual(bp.roles.find((r) => r.id === 'researcher')?.tools, ['Read', 'Write', 'WebSearch', 'WebFetch']);
  assert.deepEqual(bp.hooks.map((h) => [h.recipe, h.scope]), bp.roles.map((r) => ['output-check', `role:${r.id}`]));
});

test('domain-planning: research per angle, options and review, the decision, then the record as the handoff', () => {
  const bp = loadTemplate(DOMAIN_PLANNING);
  assert.deepEqual([bp.name, bp.kind, bp.workDir], ['domain-plan', 'planning', undefined]);
  assert.deepEqual(flowShape(bp), [
    [1, 'researcher', 'research', 'research.md'], [2, 'planner', 'options', 'options.md'], [3, 'reviewer', 'review', 'review.md'], [4, 'planner', 'record', 'handoff.md'],
  ]);
  const interview = bp.interview ?? [];
  for (const q of interview) assert.match(q, /^[A-Z][^\n]*\?$/, q);
  const joined = interview.join('\n');
  for (const subject of [/Who will use/, /problem/, /constraints/, /existing system/, /in scope/, /succeeded/]) assert.match(joined, subject);
  // Every planning document but the handoff ends with Decision rationale and Open items.
  for (const role of bp.roles) {
    const items = checklistOf(role.playbook.body);
    const labelled = (/** @type {string} */ item) => items.includes(item) || items.includes(`Options: ${item}`);
    for (const item of ['Decision rationale section filled in', 'Open items section filled in']) assert.ok(labelled(item), `${role.id}: ${item}`);
  }
  // The planner records the handoff in the format the renderer appends to its playbook (it owns the record step).
  const planner = /** @type {import('../scripts/lib/types.mjs').Role} */ (bp.roles.find((r) => r.id === 'planner'));
  for (const section of ['Confirmed decisions', 'Tasks', 'Open items', 'References']) assert.ok(checklistOf(planner.playbook.body).includes(`Record: ${section} section filled in`), section);
  assert.match(planner.body, /Never turn a recommendation into a decision/);
  const plan = planIn(bp, {});
  const rendered = plan.entries.find((e) => e.path === '.claude/skills/domain-plan-planner-playbook/SKILL.md');
  assert.ok(rendered && rendered.content.includes('## Handoff format (generated by harness-kit)'));
});

test('domain-planning renamed blog-plan and content-production plan cleanly together as a linked pair', () => {
  const planning = loadTemplate(DOMAIN_PLANNING);
  planning.name = 'blog-plan';
  planning.links = { feeds: ['blog'] };
  const execution = loadTemplate(CONTENT_PRODUCTION);
  execution.name = 'blog';
  execution.links = { planFrom: 'blog-plan' };
  const plan = planIn([planning, execution], {});
  assert.equal(plan.ok, true, JSON.stringify(plan.issues));
  assert.deepEqual(plan.issues, []);
  const entry = plan.entries.find((e) => e.path === '.claude/skills/blog/SKILL.md');
  assert.ok(entry?.content.includes('## Plan handoff (generated by harness-kit)'));
});

/**
 * Removes the step of a stage, renumbering the later steps; the caller removes what depended on it.
 * @param {Blueprint} bp
 * @param {string} stage
 * @returns {Blueprint}
 */
function withoutStep(bp, stage) {
  bp.flow = bp.flow.filter((s) => s.stage !== stage).map((s, i) => ({ ...s, step: i + 1 }));
  return bp;
}
