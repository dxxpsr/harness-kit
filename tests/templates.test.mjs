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
import { makeTempProject, removeTempProject } from './helpers.mjs';

/** @typedef {import('../scripts/lib/types.mjs').Blueprint} Blueprint */

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const recipes = loadRecipes(join(ROOT, 'recipes'));
const CODE_REVIEW = 'templates/code-review.json';
const DOMAIN_PLANNING = 'templates/domain-planning.json';
const CONTENT_PRODUCTION = 'templates/content-production.json';
const RESEARCH = 'templates/research.json';
// Every template file, so a new template is covered by the shared tests below without further edits.
const TEMPLATE_FILES = readdirSync(join(ROOT, 'templates')).filter((f) => f.endsWith('.json')).sort().map((f) => `templates/${f}`);
// The only issues a template may raise when planned as written. Why a list per template: a warning is a notice the user
// sees in every preview built from the template, so each one must be deliberate (the code-review analyst runs git).
/** @type {Record<string, string[]>} */
const EXPECTED_ISSUES = {
  [CODE_REVIEW]: ['warning AGENT_TOOL_BASH .claude/agents/change-review-analyst.md'],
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

// --- Every template ---

test('every template plans cleanly as written, in an empty project and in a code project', () => {
  assert.ok(TEMPLATE_FILES.includes(DOMAIN_PLANNING) && TEMPLATE_FILES.includes(CONTENT_PRODUCTION) && TEMPLATE_FILES.includes(RESEARCH));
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

test('every template is a valid blueprint with protection on, no conventions or links, and texts that never name the harness', () => {
  for (const file of TEMPLATE_FILES) {
    const bp = loadTemplate(file);
    assert.equal(bp.schemaVersion, 1, file);
    assert.deepEqual(validateBlueprint(bp, { recipes }), [], file);
    assert.deepEqual(bp.projectBaseline, { envProtection: true, envExceptions: ['.env.example'] }, file);
    assert.equal(bp.conventions, undefined, `${file}: conventions come from analyzing a real project, never from the template`);
    assert.equal(bp.links, undefined, `${file}: links are added only when a pair is built`);
    // A rename (templates.md) changes only the name and the output folder, so no text may name the command, the generated
    // agents and skills, or the folder. A hyphenated name is no ordinary word, so it must not appear at all.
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
    const body = loadTemplate(file).entry.body;
    assert.match(body, /^# .+\n\nTopic: \$ARGUMENTS\n\nIf the topic above is empty, /, file);
    assert.deepEqual(headingsOf(body), ['Topic folder', 'Delegation rules', 'User checkpoint', 'Final report'], file);
    // The step list, the interview, the handoff format and the link sections are added by the renderer.
    assert.doesNotMatch(body, /generated by harness-kit|^## (Workflow|Interview|Handoff format|Plan handoff|After the handoff)/m, file);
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

test('the domain-planning, content-production and research templates put an output-check on every role', () => {
  for (const file of [DOMAIN_PLANNING, CONTENT_PRODUCTION, RESEARCH]) {
    const bp = loadTemplate(file);
    assert.deepEqual(bp.hooks.map((h) => [h.recipe, h.scope]), bp.roles.map((r) => ['output-check', `role:${r.id}`]), file);
  }
});

// --- domain-planning ---

test('the domain-planning template is a planning blueprint for domain-plan with its interview', () => {
  const bp = loadTemplate(DOMAIN_PLANNING);
  assert.equal(bp.kind, 'planning');
  assert.equal(bp.name, 'domain-plan');
  assert.equal(bp.outputsDir, 'docs/domain-plan');
  assert.equal(bp.workDir, undefined);
  const interview = bp.interview ?? [];
  assert.ok(interview.length > 0);
  for (const q of interview) assert.match(q, /^[A-Z][^\n]*\?$/, q);
  // Users, the problem, the constraints, the existing system, the scope and success.
  const joined = interview.join('\n');
  for (const subject of [/Who will use/, /problem/, /constraints/, /existing system/, /in scope/, /succeeded/]) assert.match(joined, subject);
});

test('the domain-planning roles write one document each, in the order the documents build on each other', () => {
  const bp = loadTemplate(DOMAIN_PLANNING);
  const tools = ['Read', 'Grep', 'Glob', 'Write'];
  assert.deepEqual(bp.roles.map((r) => ({ id: r.id, tools: r.tools })),
    ['analyst', 'planner', 'designer', 'plan-writer', 'reviewer'].map((id) => ({ id, tools })));
  assert.deepEqual(bp.flow.map((s) => [s.step, s.role, s.output]), [
    [1, 'analyst', 'domain.md'], [2, 'planner', 'spec.md'], [3, 'designer', 'design.md'], [4, 'plan-writer', 'plan.md'], [5, 'reviewer', 'handoff.md'],
  ]);
});

test('every domain-planning document but the handoff ends with Decision rationale and Open items; the reviewer checks the handoff sections', () => {
  const bp = loadTemplate(DOMAIN_PLANNING);
  for (const role of bp.roles.filter((r) => r.id !== 'reviewer')) {
    const lines = sectionOf(role.playbook.body, 'Output format').split('\n');
    const open = lines.indexOf('```markdown');
    const close = lines.indexOf('```', open + 1);
    assert.ok(open >= 0 && close > open, `${role.id}: the output format is a fenced example`);
    const docHeadings = lines.slice(open + 1, close).filter((l) => l.startsWith('## ')).map((l) => l.slice(3));
    assert.deepEqual(docHeadings.slice(-2), ['Decision rationale', 'Open items'], role.id);
    const items = checklistOf(role.playbook.body);
    for (const item of ['Decision rationale section filled in', 'Open items section filled in']) assert.ok(items.includes(item), `${role.id}: ${item}`);
  }
  // The reviewer writes handoff.md in the format the renderer appends to its playbook (it owns the last step).
  const reviewer = bp.roles.find((r) => r.id === 'reviewer');
  assert.ok(reviewer);
  const items = checklistOf(reviewer.playbook.body);
  for (const section of ['Confirmed decisions', 'Tasks', 'Open items', 'References']) assert.ok(items.includes(`${section} section filled in`), section);
  assert.ok(items.includes('Contradictions, omissions and unfounded decisions listed as open items'));
  assert.equal(sectionOf(reviewer.playbook.body, 'Output format').trim(), 'Write handoff.md in the format of the Handoff format section below.');
  const plan = planIn(bp, {});
  const rendered = plan.entries.find((e) => e.path === '.claude/skills/domain-plan-reviewer-playbook/SKILL.md');
  assert.ok(rendered && rendered.content.includes('## Handoff format (generated by harness-kit)'));
});

test('the domain-planning designer is for code projects, reads the existing code and follows the code conventions', () => {
  const designer = loadTemplate(DOMAIN_PLANNING).roles.find((r) => r.id === 'designer');
  assert.ok(designer);
  assert.match(designer.description, /^For code projects: reads the existing code/);
  assert.match(designer.body, /This role is for code projects/);
  assert.match(designer.body, /Read the existing code the design builds on, and design around it/);
  assert.match(designer.body, /When you have a code conventions skill, follow its rules in the design/);
});

test('the domain-planning entry stops after the spec so the user confirms or corrects the requirements and the scope', () => {
  const checkpoint = sectionOf(loadTemplate(DOMAIN_PLANNING).entry.body, 'User checkpoint');
  assert.match(checkpoint, /^After the spec, before the design and the plan:\n/);
  assert.match(checkpoint, /Show the requirements, the scope/);
  assert.match(checkpoint, /delegate the spec step once more with the corrections/);
  assert.match(checkpoint, /Go on to the next step only after the user confirms\./);
});

test('the domain-planning template without the designer (a project without code) still plans cleanly', () => {
  const bp = withoutRole(loadTemplate(DOMAIN_PLANNING), 'designer');
  assert.deepEqual(bp.flow.map((s) => [s.step, s.role, s.output]), [[1, 'analyst', 'domain.md'], [2, 'planner', 'spec.md'], [3, 'plan-writer', 'plan.md'], [4, 'reviewer', 'handoff.md']]);
  // Only the inputs that named design.md change; the later roles read design.md "when the workflow gives it".
  assert.deepEqual(bp.flow.slice(2).map((s) => s.input), ['domain.md, spec.md, and design.md', 'domain.md, spec.md, design.md, and plan.md']);
  bp.flow[2].input = 'domain.md and spec.md';
  bp.flow[3].input = 'domain.md, spec.md, and plan.md';
  for (const id of ['plan-writer', 'reviewer']) {
    const role = bp.roles.find((r) => r.id === id);
    assert.ok(role);
    assert.match(role.playbook.body, /design\.md when the workflow gives it/, id);
  }
  const plan = planIn(bp, {});
  assert.deepEqual(plan.issues, []);
  assert.equal(plan.ok, true);
  assert.equal(plan.entries.filter((e) => e.path.includes('designer')).length, 0);
});

test('the domain-planning template with code conventions linked to the designer plans cleanly in a code project', () => {
  const bp = loadTemplate(DOMAIN_PLANNING);
  bp.conventions = {
    analyzedAt: '2026-12-10', commit: null, roles: ['designer'],
    sections: [{ title: 'Architecture', rules: [{ text: 'The app object is exported from src/index.js', evidence: ['src/index.js:1'], confidence: 'medium' }] }],
  };
  const plan = planIn(bp, CODE_PROJECT);
  assert.deepEqual(plan.issues, []);
  assert.equal(plan.ok, true);
  const designer = plan.entries.find((e) => e.path === '.claude/agents/domain-plan-designer.md');
  assert.ok(designer && designer.content.includes('domain-plan-conventions'));
});

// --- content-production and research ---

test('the content-production template is an execution blueprint for content: planner, writer and editor', () => {
  const bp = loadTemplate(CONTENT_PRODUCTION);
  assert.equal(bp.kind, 'execution');
  assert.equal(bp.name, 'content');
  assert.equal(bp.workDir, 'work/content');
  assert.equal(bp.outputsDir, undefined);
  assert.deepEqual(bp.roles.map((r) => ({ id: r.id, tools: r.tools })), [
    { id: 'planner', tools: ['Read', 'Grep', 'Glob', 'Write'] },
    { id: 'writer', tools: ['Read', 'Write'] },
    { id: 'editor', tools: ['Read', 'Grep', 'Glob', 'Write'] },
  ]);
  assert.deepEqual(bp.flow.map((s) => [s.step, s.role, s.output]), [[1, 'planner', 'outline.md'], [2, 'writer', 'draft.md'], [3, 'editor', 'final.md']]);
  // The user confirms the outline before anything is written.
  assert.match(sectionOf(bp.entry.body, 'User checkpoint'), /^After the outline, before the draft:\n/);
  // The edit notes go in the editor's report, so final.md holds only the publishable text.
  const editor = bp.roles.find((r) => r.id === 'editor');
  assert.ok(editor);
  assert.ok(checklistOf(editor.playbook.body).includes('Edit notes listed in the report'));
  assert.match(editor.playbook.body, /\nEdit notes:\n/);
});

test('the research template is an execution blueprint for research: researcher, analyst and report writer', () => {
  const bp = loadTemplate(RESEARCH);
  assert.equal(bp.kind, 'execution');
  assert.equal(bp.name, 'research');
  assert.equal(bp.workDir, 'work/research');
  assert.deepEqual(bp.roles.map((r) => ({ id: r.id, tools: r.tools })), [
    { id: 'researcher', tools: ['Read', 'Write', 'WebSearch', 'WebFetch'] },
    { id: 'analyst', tools: ['Read', 'Write', 'WebFetch'] },
    { id: 'writer', tools: ['Read', 'Write'] },
  ]);
  assert.deepEqual(bp.flow.map((s) => [s.step, s.role, s.output]), [[1, 'researcher', 'sources.md'], [2, 'analyst', 'findings.md'], [3, 'writer', 'report.md']]);
  // The user is asked first only when the question is vague.
  const checkpoint = sectionOf(bp.entry.body, 'User checkpoint');
  assert.match(checkpoint, /^Before step 1, only when the question is vague/);
  assert.match(checkpoint, /When the question is clear, start step 1 without asking\./);
});

// --- A linked pair from two templates ---

test('domain-planning renamed blog-plan and content-production plan cleanly together as a linked pair', () => {
  const planning = loadTemplate(DOMAIN_PLANNING);
  planning.name = 'blog-plan';
  planning.outputsDir = 'docs/blog-plan';
  planning.links = { feeds: ['content'] };
  const execution = loadTemplate(CONTENT_PRODUCTION);
  execution.links = { planFrom: 'blog-plan' };
  const plan = planIn([planning, execution], {});
  assert.deepEqual(plan.issues, []);
  assert.equal(plan.ok, true);
  assert.ok(plan.entries.every((e) => e.status === 'new'));
  /** @param {string} p */
  const contentOf = (p) => {
    const entry = plan.entries.find((e) => e.path === p);
    assert.ok(entry, p);
    return entry.content;
  };
  const entry = contentOf('.claude/skills/content/SKILL.md');
  assert.ok(entry.includes('## Plan handoff (generated by harness-kit)'));
  assert.ok(entry.includes('1. Find the handoff documents: `docs/blog-plan/*/handoff.md`.'));
  assert.ok(contentOf('.claude/skills/blog-plan/SKILL.md').includes('## After the handoff (generated by harness-kit)'));
  for (const id of ['planner', 'writer', 'editor']) {
    assert.ok(contentOf(`.claude/agents/content-${id}.md`).includes('If the workflow gives you a plan handoff (handoff.md), read it first'), id);
  }
});
