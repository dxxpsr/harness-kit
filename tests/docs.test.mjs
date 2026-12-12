// @ts-check
// Documentation contract tests: the plugin's skill, reference docs and manifests must agree with the code.
// Why: these markdown files are the instructions Claude follows to build every harness. A broken example blueprint,
// a dangling reference path or mismatched manifests would silently degrade every generated harness.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync, readdirSync, mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { parseFrontmatter } from '../scripts/lib/frontmatter.mjs';
import { validateBlueprint } from '../scripts/lib/blueprint.mjs';
import { loadRecipes } from '../scripts/lib/recipes.mjs';
import { computePlan } from '../scripts/lib/plan.mjs';
import {
  renderHandoffFormatSection, renderPlanHandoffSection, renderAfterHandoffSection,
} from '../scripts/lib/render.mjs';
import { renderFailureSection, renderFolderSection, renderProcedureSection, renderTeamSection } from '../scripts/lib/orchestrator.mjs';
import { SKILL_DESCRIPTION_MAX, SKILL_BODY_WARN_LINES } from '../scripts/lib/constants.mjs';
import { applyPlan, backupPathOf, BACKUPS_DIR } from '../scripts/lib/apply.mjs';
import { listBackups } from '../scripts/lib/restore.mjs';
import { main } from '../scripts/kit.mjs';
import { EN, t } from '../scripts/lib/messages.mjs';
import { makeTempProject, removeTempProject, loadBlogPair, loadFeatureBlueprint, withRole } from './helpers.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const recipes = loadRecipes(join(ROOT, 'recipes'));

/** @param {string} rel @returns {string} */
const read = (rel) => readFileSync(join(ROOT, rel), 'utf8');
/** @param {string} rel @returns {Record<string, unknown>} */
const readJson = (rel) => JSON.parse(read(rel));

const REFERENCE_DOCS = [
  'role-design', 'blueprint-schema', 'writing-agents', 'writing-skills', 'hook-selection', 'usage-guide', 'codebase-analysis', 'templates',
  'planning-harness',
];
// Every reference doc, including the ones only /harness-kit:edit reads (editing.md). The language and limit checks cover all.
const ALL_REFERENCE_DOCS = readdirSync(join(ROOT, 'references')).filter((f) => f.endsWith('.md')).map((f) => f.replace(/\.md$/, '')).sort();
const ANALYST_AGENT = 'agents/codebase-analyst.md';
const EDIT_SKILL = 'skills/edit/SKILL.md';
// Hangul syllables and jamo. Docs are English; Korean is allowed only for trigger phrases in the skill description,
// and in a skill body only as the Korean half of a quoted output sentence (`English` / `Korean`, checked against the
// catalogs below).
const HANGUL = /[ᄀ-ᇿ㄰-㆏가-힯]/;
const KO = /** @type {Record<string, string>} */ (readJson('locales/ko.json'));
const SKILLS = ['skills/new/SKILL.md', 'skills/edit/SKILL.md', 'skills/check/SKILL.md'];

/**
 * The inline code spans of a markdown text, in order.
 * @param {string} text
 * @returns {Array<{ text: string, start: number, end: number }>}
 */
function codeSpans(text) {
  return [...text.matchAll(/`([^`\n]+)`/g)].map((m) => ({ text: m[1], start: m.index ?? 0, end: (m.index ?? 0) + m[0].length }));
}

/**
 * The output sentences a skill body quotes in both languages: a code span with Korean text right after an English one,
 * joined by ` / ` (`Installed.` / `설치했습니다.`). Why pairs: with `--lang ko` kit.mjs prints the Korean sentence, so a
 * skill that has to recognize or relay a sentence names both forms, and both must be the catalog's text.
 * @param {string} body
 * @returns {Array<{ en: string, ko: string, start: number, end: number }>} start/end: the Korean span
 */
function koreanQuotePairs(body) {
  const spans = codeSpans(body);
  /** @type {Array<{ en: string, ko: string, start: number, end: number }>} */
  const pairs = [];
  for (let i = 1; i < spans.length; i++) {
    if (HANGUL.test(spans[i].text) && body.slice(spans[i - 1].end, spans[i].start) === ' / ') {
      pairs.push({ en: spans[i - 1].text, ko: spans[i].text, start: spans[i].start, end: spans[i].end });
    }
  }
  return pairs;
}

/**
 * Whether a quote is a piece of a catalog template. A `<name>` in the quote stands for a placeholder (`{dir}`) or for
 * an angle-bracket word the template holds itself (`<apply time>`); everything else must match exactly.
 * @param {string} template
 * @param {string} quote
 * @returns {boolean}
 */
function quoteMatches(template, quote) {
  const pattern = quote.split(/(<[^<>]+>)/)
    .map((part, i) => (i % 2 === 1 ? '(?:\\{[A-Za-z]+\\}|<[^<>]+>)' : part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')))
    .join('');
  return new RegExp(pattern).test(template);
}

/**
 * The catalog keys whose English text holds the English quote and whose Korean text holds the Korean one.
 * @param {{ en: string, ko: string }} pair
 * @returns {string[]}
 */
function pairKeys({ en, ko }) {
  return Object.keys(EN).filter((key) => quoteMatches(EN[key], en) && typeof KO[key] === 'string' && quoteMatches(KO[key], ko));
}

/**
 * A skill body without the Korean halves of its quote pairs: what must be free of Korean.
 * @param {string} body
 * @returns {string}
 */
function withoutKoreanQuotes(body) {
  let out = '';
  let at = 0;
  for (const { start, end } of koreanQuotePairs(body)) {
    out += body.slice(at, start);
    at = end;
  }
  return out + body.slice(at);
}

test('blueprint-schema.md points to the feature-development template as the complete example and shows its fields', () => {
  const md = read('references/blueprint-schema.md');
  assert.ok(md.includes('`${CLAUDE_PLUGIN_ROOT}/templates/feature-development.json`'), 'the complete example is the checked template');
  assert.equal((md.match(/```json\n/g) ?? []).length, 0, 'no second, unchecked copy of a blueprint');
  const template = /** @type {Record<string, unknown>} */ (readJson('templates/feature-development.json'));
  assert.deepEqual(validateBlueprint(template, { recipes }), []);
  // The abbreviated example names every field of the template.
  const example = md.slice(md.indexOf('## Complete example (feature)'));
  for (const key of Object.keys(template)) assert.ok(example.includes(`"${key}"`), key);
  for (const field of ['"stage"', '"model"', '"tdd"', '"fixRounds"']) assert.ok(example.includes(field), field);
});

test('SKILL.md frontmatter', () => {
  const { hasFrontmatter, data, body } = parseFrontmatter(read('skills/new/SKILL.md'));
  assert.equal(hasFrontmatter, true);
  assert.equal(data.name, 'new');
  assert.ok(typeof data.description === 'string' && data.description.trim() !== '');
  const description = /** @type {string} */ (data.description);
  assert.ok(description.length <= SKILL_DESCRIPTION_MAX, `description is ${description.length} characters`);
  assert.equal(data['argument-hint'], '[goal for the team you want]');
  // Model invocation must stay allowed so a plain-language request ("build me an agent team") can trigger the skill.
  assert.equal('disable-model-invocation' in data, false);
  for (const phrase of [
    'build me an agent team', 'set up a harness team', '하네스 만들어줘', '하네스 팀 구성해줘', '에이전트 팀 구성해줘',
    // The README examples (user decision, 2026-12-12: the READMEs no longer say "team").
    'set up a harness', 'build me a harness', '하네스 구성해줘',
    // Planning harnesses and linked pairs must be reachable in plain language too.
    'make a planning team', 'a team from planning to implementation', '기획 팀 만들어줘', '설계 팀 만들어줘', '기획부터 구현까지 팀 만들어줘',
  ]) {
    assert.ok(description.includes(phrase), `description must list the trigger phrase: ${phrase}`);
  }
  assert.ok(body.split('\n').length <= SKILL_BODY_WARN_LINES, 'SKILL.md body must stay within the recommended line limit');
});

test('every reference file that SKILL.md refers to exists', () => {
  const { body } = parseFrontmatter(read('skills/new/SKILL.md'));
  const referenced = new Set([...body.matchAll(/references\/([A-Za-z0-9_-]+)\.md/g)].map((m) => m[1]));
  // Each reference doc must actually be wired into the procedure, not just exist on disk.
  for (const name of REFERENCE_DOCS) assert.ok(referenced.has(name), `SKILL.md does not refer to references/${name}.md`);
  for (const name of referenced) {
    assert.ok(existsSync(join(ROOT, 'references', `${name}.md`)), `references/${name}.md is referenced but missing`);
  }
});

test('SKILL.md drives kit.mjs through the plugin root with an explicit project and approval code', () => {
  const { body } = parseFrontmatter(read('skills/new/SKILL.md'));
  assert.ok(body.includes('node "${CLAUDE_PLUGIN_ROOT}/scripts/kit.mjs"'), 'kit.mjs must be invoked via ${CLAUDE_PLUGIN_ROOT}');
  for (const command of ['status', 'scan', 'plan', 'apply']) {
    assert.match(body, new RegExp(`kit\\.mjs" ${command} [^\\n]*--project "`), `the ${command} command must pass --project`);
  }
  assert.ok(body.includes('node "${CLAUDE_PLUGIN_ROOT}/scripts/kit.mjs" scan --project "<project-root>"'), 'the scan command form must be given exactly');
  assert.match(body, /--approved <approval-code>/);
  assert.match(body, /APPROVAL_MISMATCH/);
  assert.ok(body.includes('.claude/harness-kit/drafts/<name>.blueprint.json'), 'the draft path must be stated');
  // A linked pair: both drafts, the planning draft first, in the same order for plan and apply (the approval code
  // depends on the order).
  const drafts = '"<project-root>/.claude/harness-kit/drafts/<p>.blueprint.json" "<project-root>/.claude/harness-kit/drafts/<e>.blueprint.json"';
  assert.ok(body.includes(`node "\${CLAUDE_PLUGIN_ROOT}/scripts/kit.mjs" plan ${drafts} --project "<project-root>"`), 'the pair plan form must be given exactly');
  assert.ok(body.includes(`node "\${CLAUDE_PLUGIN_ROOT}/scripts/kit.mjs" apply ${drafts} --approved <approval-code> --project "<project-root>"`), 'the pair apply form must be given exactly');
  // Cancel deletes both drafts of a pair.
  assert.ok(body.includes(`rm -f ${drafts}`), 'cancel must delete both drafts of a pair');
});

test('SKILL.md builds planning harnesses and linked pairs, and never links to an installed harness', () => {
  const { body } = parseFrontmatter(read('skills/new/SKILL.md'));
  // Phase 3: planning harnesses are no longer "planned for a later version".
  assert.doesNotMatch(body, /planning harness(?:es)? (?:are|is) planned|offer an execution harness for the same goal/i);
  assert.ok(body.includes('`kind: "planning"`') && body.includes('`kind: "execution"`'), 'Step 2 must name both kinds');
  assert.ok(body.includes('the kind is the first question of Step 3'), 'an unclear kind is the first design question');
  assert.ok(body.includes('${CLAUDE_PLUGIN_ROOT}/references/planning-harness.md'), 'Step 2 must read planning-harness.md');
  assert.ok(body.includes('Never put a link to an already installed harness in a blueprint'), 'Rule 5 must forbid links to installed harnesses');
  assert.ok(body.includes('`<p>.blueprint.json`') && body.includes('`<e>.blueprint.json`'), 'Step 5 must name the two pair drafts');
});

test('I1: SKILL.md uses no dynamic-context commands; the Node check is a normal Bash call', () => {
  const { body } = parseFrontmatter(read('skills/new/SKILL.md'));
  // Why: outside auto mode, a dynamic-context command whose permission check is not "allow" aborts the whole skill.
  assert.doesNotMatch(body, /!`/, 'SKILL.md must not contain an inline dynamic-context command');
  assert.doesNotMatch(body, /```!/, 'SKILL.md must not contain a dynamic-context code block');
  assert.ok(body.includes('Run `node --version` with the Bash tool.'), 'Step 0 must run node --version with Bash');
  assert.ok(body.includes('v18.3.0') && body.includes('Node.js 18.3 or later'), 'Step 0 must check for Node.js 18.3');
  assert.doesNotMatch(body, /NODE_MISSING/);
});

test('M13: the Node.js requirement (util.parseArgs) is 18.3 everywhere', () => {
  const pkg = /** @type {{ engines?: { node?: string } }} */ (readJson('package.json'));
  assert.equal(pkg.engines?.node, '>=18.3');
  // The new skill checks the version first and tells the user how to install Node (the READMEs no longer state it).
  assert.ok(read('skills/new/SKILL.md').includes('Node.js 18.3 or later') && read('skills/new/SKILL.md').includes('v18.3.0'));
  // The READMEs state the version only as a badge (user decision, 2026-12-11), which must match package.json.
  for (const file of ['README.md', 'README.ko.md']) {
    assert.doesNotMatch(read(file), /Node\.js \d/, `${file} states a Node.js version in prose`);
    assert.ok(read(file).includes('[![node >= 18.3](https://img.shields.io/badge/node-%3E%3D18.3-339933)](https://nodejs.org)'), `${file}: node badge`);
  }
});

test('the CLI messages SKILL.md tells Claude to react to are the ones the code actually emits', () => {
  const { body } = parseFrontmatter(read('skills/new/SKILL.md'));
  // Why: the skill branches on these exact strings (rewrite a broken draft; relay by-hand settings entries).
  // If the code's wording changes, the skill would silently take the wrong branch. The result sentences and the issue
  // messages are in the English message catalog (messages.mjs), which the code prints them from; the codes stay where
  // the issues are made.
  const contracts = [
    { text: 'Blueprint file is not valid JSON', source: 'scripts/kit.mjs' },
    { text: 'Add these entries by hand instead', source: 'scripts/lib/messages.mjs' },
    { text: 'APPROVAL_MISMATCH', source: 'scripts/kit.mjs' },
    { text: 'Everything was rolled back.', source: 'scripts/lib/messages.mjs' },
    { text: 'Nothing was written.', source: 'scripts/lib/messages.mjs' },
    { text: 'WARNING: Rollback incomplete.', source: 'scripts/lib/messages.mjs' },
    { text: 'APPLY_WRITE_FAILED', source: 'scripts/lib/apply.mjs' },
    { text: 'APPLY_DRAFT_KEPT', source: 'scripts/lib/apply.mjs' },
    { text: 'NAME_COLLISION', source: 'scripts/lib/plan.mjs' },
    { text: 'byte-order mark', source: 'scripts/lib/messages.mjs' },
    { text: 'CONVENTIONS_EVIDENCE_MISSING', source: 'scripts/lib/plan.mjs' },
    { text: 'HOOK_PARAM_NOT_DETECTED', source: 'scripts/lib/blueprint.mjs' },
    { text: 'HOOK_PARAM_CHOICE', source: 'scripts/lib/recipes.mjs' },
  ];
  for (const { text, source } of contracts) {
    assert.ok(body.includes(text), `SKILL.md must mention: ${text}`);
    assert.ok(read(source).includes(text), `${source} no longer emits: ${text}`);
  }
});

/**
 * The first-column ids of the table under a `## ` heading: rows that start with `| \`id\` |`.
 * @param {string} md
 * @param {string} heading the full heading line
 * @returns {string[]}
 */
function tableIds(md, heading) {
  const start = md.indexOf(`${heading}\n`);
  assert.ok(start >= 0, `missing heading: ${heading}`);
  const rest = md.slice(start + heading.length + 1);
  const end = rest.search(/^## /m);
  const section = end < 0 ? rest : rest.slice(0, end);
  return [...section.matchAll(/^\| `([a-z0-9-]+)` \|/gm)].map((m) => m[1]);
}

test('hook-selection.md documents every recipe in its recipes table, and no other id', () => {
  // Why the folder names: a recipe exists when its folder does, so a new recipe cannot ship undocumented, and a removed
  // one cannot stay in the table Claude picks from.
  const folders = readdirSync(join(ROOT, 'recipes'), { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name).sort();
  assert.deepEqual(folders, [...recipes.keys()].sort());
  const ids = tableIds(read('references/hook-selection.md'), '## Recipes in this version');
  assert.deepEqual([...ids].sort(), folders);
  assert.equal(new Set(ids).size, ids.length, 'a recipe is listed twice');
});

test('hook-selection.md and the schema no longer call the phase-2 features planned', () => {
  const md = read('references/hook-selection.md');
  assert.doesNotMatch(md, /planned for later versions|do not exist yet/);
  for (const text of ['HOOK_PARAM_NOT_DETECTED', 'signals.tooling.formatters', 'signals.tooling.linters', 'signals.tooling.lockfiles', 'signals.tooling.migrationDirs']) {
    assert.ok(md.includes(text), `hook-selection.md must mention ${text}`);
  }
  // `conventions`, `kind: "planning"` and `links` are supported now; only `sharedSkills` remains unsupported.
  const schema = read('references/blueprint-schema.md');
  assert.doesNotMatch(schema, /`conventions`[^\n]*NOT_SUPPORTED_YET/);
  assert.doesNotMatch(schema, /`links`[^\n]*NOT_SUPPORTED_YET/);
  assert.doesNotMatch(schema, /"planning"[^\n]*NOT_SUPPORTED_YET/);
  assert.match(schema, /^\| `sharedSkills` \|[^\n]*NOT_SUPPORTED_YET/m);
});

/**
 * Every upper-case code literal in the given source files.
 * @param {string[]} files
 * @returns {Set<string>}
 */
function codesIn(files) {
  const literal = /'([A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+)'/g;
  return new Set(files.flatMap((f) => [...read(f).matchAll(literal)].map((m) => m[1])));
}

// The codes phase 3 added for planning blueprints and linked pairs.
const PLANNING_BLUEPRINT_CODES = [
  'BP_FIELD_NOT_FOR_KIND', 'BP_OUTPUTSDIR_UNSAFE', 'BP_INTERVIEW_INVALID', 'BP_HANDOFF_MISSING', 'BP_FLOW_OUTPUT_RESERVED',
  'BP_HANDOFF_UNCHECKED', 'BP_LINKS_INVALID',
];
const PLAN_LEVEL_CODES = ['LINK_TARGET_NOT_IN_PLAN', 'PAIR_INVALID', 'NAME_COLLISION'];
// The codes phase 4 added for edit and protection plans (guards the collectors below against missing a module).
const EDIT_PLAN_CODES = [
  'OVERRIDE_NOT_IN_EDIT', 'OVERRIDE_PATH_UNKNOWN', 'OVERRIDE_NOT_NEEDED', 'OVERRIDE_STALE', 'OVERRIDE_HOOKS_CHANGED', 'EDIT_DUPLICATE',
  'HARNESS_NOT_FOUND', 'LINK_TARGET_UNKNOWN', 'LINK_NOT_MUTUAL', 'LINKED_PEER_NOT_IN_PLAN', 'LINK_FOLDERS_OVERLAP',
  'PROJECT_BASELINE_MISMATCH', 'HOOK_SCRIPT_KEPT', 'PROTECTION_ENTRY_NOT_FOUND',
];
// The codes phase 5 added for restore plans.
const RESTORE_CODES = ['RESTORE_NOT_FOUND', 'RESTORE_UNSUPPORTED', 'RESTORE_CHANGED_SINCE', 'RESTORE_HOOK_NOT_ALLOWED'];

test('blueprint-schema.md names every blueprint and plan-level code the code emits', () => {
  // Why: Claude looks each [error] code up in this file to fix the draft. blueprint.mjs holds the per-blueprint checks,
  // links.mjs the checks of a plan as a whole (links and pairs), edit.mjs those of an edit plan (overrides, removals,
  // links between installed harnesses) and protection.mjs those of a protection plan.
  const emitted = codesIn(['scripts/lib/blueprint.mjs', 'scripts/lib/links.mjs', 'scripts/lib/edit.mjs', 'scripts/lib/protection.mjs']);
  for (const code of [...PLANNING_BLUEPRINT_CODES, ...PLAN_LEVEL_CODES, ...EDIT_PLAN_CODES, 'BP_NOT_OBJECT', 'OVERRIDE_INVALID']) {
    assert.ok(emitted.has(code), `the code collector missed ${code}`);
  }
  const schema = read('references/blueprint-schema.md');
  assert.deepEqual([...emitted].filter((c) => !schema.includes(c)).sort(), [], 'codes missing from blueprint-schema.md');
});

test('SKILL.md says how to fix every planning and pair code', () => {
  // Why: Step 6 is the table Claude follows on exit 1 (and on the BP_HANDOFF_UNCHECKED warning before approval).
  const { body } = parseFrontmatter(read('skills/new/SKILL.md'));
  const emitted = codesIn(['scripts/lib/blueprint.mjs', 'scripts/lib/links.mjs']);
  for (const code of [...PLANNING_BLUEPRINT_CODES, ...codesIn(['scripts/lib/links.mjs'])]) {
    assert.ok(emitted.has(code), `the code is no longer emitted: ${code}`);
    assert.ok(body.includes(`\`${code}\``), `SKILL.md must name ${code}`);
  }
});

test('the docs name the sections the renderer generates for planning harnesses and pairs, as rendered', () => {
  // Why: Claude must recognize these sections as generated (and never write or translate them), so the docs have to
  // quote the exact headings. They are read from the renderer, not copied, so a renamed heading fails here.
  const [planning, execution] = loadBlogPair();
  const firstLine = (/** @type {string} */ text) => text.split('\n')[0];
  const headings = [
    renderTeamSection(planning), renderFolderSection(planning), renderFolderSection(execution), renderProcedureSection(planning),
    renderFailureSection(planning), renderHandoffFormatSection(), renderPlanHandoffSection(planning), renderAfterHandoffSection(execution),
  ].map(firstLine);
  for (const h of headings) assert.match(h, /^## .+ \(generated by harness-kit\)$/);
  // The four fixed headings of handoff.md, from the rendered format.
  const handoffHeadings = [...renderHandoffFormatSection().matchAll(/^## (?!.*generated by harness-kit).+$/gm)].map((m) => m[0]);
  assert.deepEqual(handoffHeadings, ['## Confirmed decisions', '## Tasks', '## Open items', '## References']);
  for (const file of ['references/planning-harness.md', 'references/writing-skills.md']) {
    const md = read(file);
    for (const h of headings) assert.ok(md.includes(h), `${file} must name ${h}`);
  }
  const guide = read('references/planning-harness.md');
  for (const h of handoffHeadings) assert.ok(guide.includes(h), `planning-harness.md must name the handoff heading ${h}`);
  // The schema lists the generated files and sections too.
  const schema = read('references/blueprint-schema.md');
  for (const h of headings.slice(1)) assert.ok(schema.includes(h), `blueprint-schema.md must name ${h}`);
});

test('the planning checklist items the docs prescribe are the ones the domain-planning template uses', () => {
  // Why: hook-selection.md and planning-harness.md tell Claude which items every planning checklist carries; the
  // checked template must agree, or Claude would copy wording that no playbook uses.
  const template = /** @type {{ hooks: Array<{ recipe: string, scope: string, params: { checklist?: string[] } }>, flow: Array<{ role: string, stage: string }> }} */ (readJson('templates/domain-planning.json'));
  const checklistOf = (/** @type {string} */ role) => template.hooks.find((h) => h.recipe === 'output-check' && h.scope === `role:${role}`)?.params.checklist ?? [];
  const documentItems = ['Decision rationale section filled in', 'Open items section filled in'];
  const handoffItems = ['Confirmed decisions section filled in', 'Tasks section filled in', 'Open items section filled in', 'References section filled in'];
  // A role with two steps labels each item with its step (Options:, Record:), as hook-selection.md says.
  for (const step of template.flow) {
    const items = checklistOf(step.role);
    const twoSteps = template.flow.filter((f) => f.role === step.role).length > 1;
    const label = twoSteps ? `${step.stage[0].toUpperCase()}${step.stage.slice(1)}: ` : '';
    for (const item of step.stage === 'record' ? handoffItems : documentItems) assert.ok(items.includes(`${label}${item}`), `${step.role}: ${label}${item}`);
  }
  for (const file of ['references/hook-selection.md', 'references/planning-harness.md']) {
    const md = read(file);
    for (const item of [...documentItems, ...handoffItems]) assert.ok(md.includes(`\`${item}\``), `${file} must name the checklist item ${item}`);
  }
});

test('every template file a reference doc points to exists', () => {
  const docs = ALL_REFERENCE_DOCS.map((name) => read(`references/${name}.md`)).join('\n');
  const paths = [...docs.matchAll(/\$\{CLAUDE_PLUGIN_ROOT\}\/templates\/([a-z0-9-]+\.json)/g)].map((m) => m[1]);
  assert.ok(paths.includes('domain-planning.json'), 'the schema points to the planning template as the complete planning example');
  for (const file of paths) assert.ok(existsSync(join(ROOT, 'templates', file)), `templates/${file} is referenced but missing`);
});

test('templates.md explains the test commands, the removal of the tests step and the linked pair the way the templates support them', () => {
  const md = read('references/templates.md');
  // A code template takes the project's test command; without tests to run, tdd and the tests step go (tests/templates.test.mjs plans that).
  for (const text of ['`tdd.testCommand`', '`tdd.verifyCommands`', 'remove `tdd` and the `tests` step']) assert.ok(md.includes(text), text);
  const start = md.indexOf('## Linked pair from two templates\n');
  assert.ok(start >= 0, 'templates.md must have the linked pair section');
  const pair = md.slice(start);
  for (const text of ['`<domain>-plan`', '"links": { "feeds": ["<domain>"] }', '"links": { "planFrom": "<domain>-plan" }', '`.work/plan`', '`.work/sdd`', 'projectBaseline']) {
    assert.ok(pair.includes(text), `the linked pair section must mention ${text}`);
  }
});

test('blueprint-schema.md names every conventions and hook parameter code the code emits', () => {
  // Why: Claude fixes plan errors by looking the code up in this file; an undocumented code leaves it guessing.
  const literal = /'((?:BP_CONVENTIONS|HOOK_PARAM|CONVENTIONS)_[A-Z0-9_]+)'/g;
  const emitted = new Set(['scripts/lib/blueprint.mjs', 'scripts/lib/recipes.mjs', 'scripts/lib/plan.mjs'].flatMap((f) => [...read(f).matchAll(literal)].map((m) => m[1])));
  for (const code of ['BP_CONVENTIONS_INVALID', 'BP_CONVENTIONS_NO_EVIDENCE', 'CONVENTIONS_EVIDENCE_MISSING', 'HOOK_PARAM_CHOICE', 'HOOK_PARAM_NOT_DETECTED']) {
    assert.ok(emitted.has(code), `the code collector missed ${code}`);
  }
  const schema = read('references/blueprint-schema.md');
  assert.deepEqual([...emitted].filter((c) => !schema.includes(c)).sort(), [], 'codes missing from blueprint-schema.md');
  // The fixes for the conventions codes live in codebase-analysis.md.
  const analysis = read('references/codebase-analysis.md');
  assert.deepEqual([...emitted].filter((c) => !c.startsWith('HOOK_PARAM') && !analysis.includes(c)).sort(), [], 'codes missing from codebase-analysis.md');
});

// --- The codebase analysis agent ---

test('the codebase-analyst agent can only read: tools Read and Glob, nothing else', () => {
  const text = read(ANALYST_AGENT);
  const { hasFrontmatter, data, body } = parseFrontmatter(text);
  assert.equal(hasFrontmatter, true);
  // Why only these keys: plugin agents ignore hooks, mcpServers and permissionMode, and a model is left to the user.
  assert.deepEqual(Object.keys(data).sort(), ['description', 'name', 'tools']);
  assert.equal(data.name, 'codebase-analyst');
  assert.match(String(data.description), /\/harness-kit:new/);
  // The analysis runs before the .env deny rules exist: Grep could print lines of a secret file, Bash could run anything.
  assert.match(text, /^tools: Read, Glob$/m);
  assert.equal(data.tools, 'Read, Glob');
  assert.doesNotMatch(String(data.tools), /Grep|Bash|Write|Edit/);
  for (const text of ['at most 40 files', '`candidates`', '`docs`', '.env', 'Never copy a value from a config file', '"readFiles"', '"confidence": "high"']) {
    assert.ok(body.includes(text), `the agent body must mention: ${text}`);
  }
  assert.equal(HANGUL.test(text), false, 'the agent file contains Korean text');
  assert.doesNotMatch(body, /!`/);
});

test('SKILL.md and the analysis reference start the plugin agent by its full name', () => {
  const { body } = parseFrontmatter(read('skills/new/SKILL.md'));
  assert.ok(body.includes('harness-kit:codebase-analyst'));
  assert.ok(body.includes('### Step 2b. Analyze the codebase (code projects only)'));
  assert.ok(body.includes('references/templates.md') && body.includes('references/codebase-analysis.md'));
  const analysis = read('references/codebase-analysis.md');
  assert.ok(analysis.includes('harness-kit:codebase-analyst'));
  assert.ok(analysis.includes('node "${CLAUDE_PLUGIN_ROOT}/scripts/kit.mjs" scan --project "<project-root>"'));
  assert.ok(existsSync(join(ROOT, ANALYST_AGENT)));
});

// --- /harness-kit:check ---

const CHECK_SKILL = 'skills/check/SKILL.md';
// The one command form the check skill may run: it must stay read-only.
const CHECK_COMMAND = 'node "${CLAUDE_PLUGIN_ROOT}/scripts/kit.mjs" validate --project "<project-root>" --json';

/**
 * The issue codes `kit.mjs validate` can emit: every upper-case code literal in validate.mjs, plus records.mjs, whose
 * record issues validateProject passes on.
 * @returns {Set<string>}
 */
function validateCodes() {
  const literal = /'([A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+)'/g;
  return new Set(['scripts/lib/validate.mjs', 'scripts/lib/records.mjs'].flatMap((f) => [...read(f).matchAll(literal)].map((m) => m[1])));
}

test('check SKILL.md frontmatter and trigger phrases', () => {
  const { hasFrontmatter, data, body } = parseFrontmatter(read(CHECK_SKILL));
  assert.equal(hasFrontmatter, true);
  assert.equal(data.name, 'check');
  assert.ok(typeof data.description === 'string' && data.description.trim() !== '');
  const description = /** @type {string} */ (data.description);
  assert.ok(description.length <= SKILL_DESCRIPTION_MAX, `description is ${description.length} characters`);
  // A plain-language request must be able to trigger it, so model invocation stays allowed.
  assert.equal('disable-model-invocation' in data, false);
  assert.match(description, /changes no files/);
  for (const phrase of ['check my harness', 'validate my harness', 'is my agent team set up correctly', '하네스 점검해줘', '하네스 검사해줘', '에이전트 팀 점검해줘']) {
    assert.ok(description.includes(phrase), `description must list the trigger phrase: ${phrase}`);
  }
  assert.ok(body.split('\n').length <= SKILL_BODY_WARN_LINES, 'check SKILL.md body must stay within the recommended line limit');
  assert.equal(HANGUL.test(withoutKoreanQuotes(body)), false, 'check SKILL.md body contains Korean text');
});

test('the check skill runs only the read-only validate command and changes no files', () => {
  const { body } = parseFrontmatter(read(CHECK_SKILL));
  assert.ok(body.includes(CHECK_COMMAND), 'the validate command must be given exactly');
  // Every kit.mjs invocation in the body is that form, in English or with --lang ko, so no other command (apply,
  // plan, ...) can be run.
  const allowed = ['kit.mjs" validate --project "<project-root>" --json', 'kit.mjs" validate --project "<project-root>" --json --lang ko'];
  const invocations = [...body.matchAll(/kit\.mjs"[^\n`]*/g)].map((m) => m[0]);
  assert.deepEqual([...new Set(invocations)].sort(), [...allowed].sort());
  assert.ok(body.includes('Never run `apply`'), 'the skill must forbid apply');
  assert.ok(body.includes('Do not create, edit or delete any file'), 'the skill must forbid changing files');
  assert.ok(body.includes('Do not read `.env`-family files'), 'the skill must forbid reading .env files');
  // Fixes that regenerate or change harness files go through /harness-kit:edit (no longer "planned").
  assert.ok(body.includes('/harness-kit:edit'), 'the skill must point to /harness-kit:edit for fixes that rebuild files');
  assert.doesNotMatch(body, /guided edit command|planned for a later version|cannot be rebuilt under the same name/);
  // Same Node.js check as the new skill, and no dynamic-context commands (they abort the skill when not allowed).
  assert.ok(body.includes('Run `node --version` with the Bash tool.') && body.includes('v18.3.0'));
  assert.doesNotMatch(body, /!`/);
  assert.doesNotMatch(body, /```!/);
});

test('the check skill explains every issue code validate can emit, and only those', () => {
  const emitted = validateCodes();
  // Guards the collector itself: an empty set would make the comparison below pass for nothing.
  for (const code of ['FILE_MISSING', 'RECORD_PARSE', 'HOOK_NOT_FROM_RECIPE', 'CONVENTIONS_EVIDENCE_MISSING', 'FM_UNKNOWN_KEY']) {
    assert.ok(emitted.has(code), `the code collector missed ${code}`);
  }
  const { body } = parseFrontmatter(read(CHECK_SKILL));
  const documented = new Set([...body.matchAll(/^\| `([A-Z0-9_]+)` \|/gm)].map((m) => m[1]));
  assert.deepEqual([...emitted].filter((c) => !documented.has(c)).sort(), [], 'codes missing from the check skill table');
  assert.deepEqual([...documented].filter((c) => !emitted.has(c)).sort(), [], 'table rows for codes validate no longer emits');
});

// --- /harness-kit:edit ---

// The references the edit skill must wire in: editing.md for the edit rules, plus every guide a change may need.
const EDIT_REFERENCE_DOCS = [
  'editing', 'blueprint-schema', 'role-design', 'writing-agents', 'writing-skills', 'hook-selection', 'planning-harness',
  'codebase-analysis', 'templates', 'usage-guide',
];

test('edit SKILL.md frontmatter and trigger phrases', () => {
  const { hasFrontmatter, data, body } = parseFrontmatter(read(EDIT_SKILL));
  assert.equal(hasFrontmatter, true);
  assert.equal(data.name, 'edit');
  assert.equal(data['argument-hint'], '[what to change]');
  assert.ok(typeof data.description === 'string' && data.description.trim() !== '');
  // Claude Code cuts description + when_to_use together at the limit; validate warns past it.
  const listed = `${String(data.description)}${typeof data.when_to_use === 'string' ? data.when_to_use : ''}`;
  assert.ok(listed.length <= SKILL_DESCRIPTION_MAX, `description and when_to_use are ${listed.length} characters`);
  // A plain-language request ("add a role to my harness") must be able to trigger it, so model invocation stays allowed.
  assert.equal('disable-model-invocation' in data, false);
  for (const phrase of [
    'change my harness', 'add a role to my harness', 'remove a hook', 'delete my harness', 'analyze the code again', 'change the .env protection',
    'undo the last change',
    '하네스 수정해줘', '역할 추가해줘', '훅 빼줘', '하네스 삭제해줘', '규칙 다시 분석해줘', '보호 설정 바꿔줘', '마지막 변경 되돌려줘',
  ]) {
    assert.ok(listed.includes(phrase), `description must list the trigger phrase: ${phrase}`);
  }
  assert.ok(body.split('\n').length <= SKILL_BODY_WARN_LINES, 'edit SKILL.md body must stay within the recommended line limit');
  assert.equal(HANGUL.test(withoutKoreanQuotes(body)), false, 'edit SKILL.md body contains Korean text (outside catalog quotes)');
  // Same Node.js check as the other skills, and no dynamic-context commands (they abort the skill when not allowed).
  assert.ok(body.includes('Run `node --version` with the Bash tool.') && body.includes('v18.3.0') && body.includes('Node.js 18.3 or later'));
  assert.doesNotMatch(body, /!`/);
  assert.doesNotMatch(body, /```!/);
});

test('the edit skill states its safety rules', () => {
  const { body } = parseFrontmatter(read(EDIT_SKILL));
  for (const text of [
    'Do not create or modify files under `.claude/` directly',
    '.claude/harness-kit/drafts/<name>.blueprint.json',
    'Do not run `apply` without the user\'s approval',
    'Do not read `.env`-family files',
    'Do not invent hooks that are not in the recipes.',
    'Never add an override for a file the change does not touch.',
    'as `baseHash`',
    'Do not commit anything.',
    // Re-analysis uses the plugin's read-only analyst, never Claude reading the code itself.
    'harness-kit:codebase-analyst',
  ]) {
    assert.ok(body.includes(text), `the edit skill must say: ${text}`);
  }
});

test('every reference file the edit skill refers to exists, and it reads the edit guide', () => {
  const { body } = parseFrontmatter(read(EDIT_SKILL));
  const referenced = new Set([...body.matchAll(/references\/([A-Za-z0-9_-]+)\.md|`([a-z-]+)\.md`/g)].map((m) => m[1] ?? m[2]));
  for (const name of EDIT_REFERENCE_DOCS) assert.ok(referenced.has(name), `the edit skill does not refer to ${name}.md`);
  assert.ok(body.includes('${CLAUDE_PLUGIN_ROOT}/references/editing.md'), 'the edit skill must read editing.md by its plugin path');
  for (const name of [...body.matchAll(/references\/([A-Za-z0-9_-]+)\.md/g)].map((m) => m[1])) {
    assert.ok(existsSync(join(ROOT, 'references', `${name}.md`)), `references/${name}.md is referenced but missing`);
  }
  // The sections the skill sends Claude to must exist in those files.
  const sections = [
    ['references/editing.md', ['## How an edit works', '## What show prints', '## What happens to each file', '## Files the user edited: overrides',
      '## Removing roles, hooks and harnesses', '## Links between installed harnesses', '## Backups and undo', '## Changing the protection',
      '## Reading the edit preview']],
    ['references/codebase-analysis.md', ['## Analyzing again']],
    ['references/planning-harness.md', ['## Linking installed harnesses', '## Linked pairs']],
    ['references/blueprint-schema.md', ['## Edit plans']],
  ];
  for (const [file, headings] of sections) {
    const md = read(file);
    for (const h of headings) assert.ok(md.includes(`\n${h}\n`), `${file} must have the section ${h}`);
  }
});

/**
 * The kit.mjs invocations of a skill body: every line that starts with the plugin-root command.
 * @param {string} body
 * @returns {string[]} the arguments after `kit.mjs"`, as written
 */
function kitInvocations(body) {
  const prefix = 'node "${CLAUDE_PLUGIN_ROOT}/scripts/kit.mjs" ';
  return body.split('\n').filter((l) => l.startsWith(prefix)).map((l) => l.slice(prefix.length));
}

/**
 * Splits a command line into arguments, honoring double quotes (the skill quotes every path).
 * @param {string} line
 * @returns {string[]}
 */
function splitArgs(line) {
  return [...line.matchAll(/"([^"]*)"|(\S+)/g)].map((m) => m[1] ?? m[2]);
}

test('every kit.mjs command form in the edit skill is one the CLI accepts', async () => {
  const { body } = parseFrontmatter(read(EDIT_SKILL));
  const forms = kitInvocations(body);
  // Every mention of the script is one of these full-line forms: no inline variant can slip past this check.
  assert.equal((body.match(/kit\.mjs"/g) ?? []).length, forms.length, 'every kit.mjs" invocation must be a full command line');
  for (const needed of ['status --project', 'show <name> --project', 'scan --project', 'plan --edit "', 'apply --edit "', 'validate --project',
    'plan --edit --remove <name>', '--remove <name> --approved', 'plan --protection <level> --project', '--env-exception <file>',
    // The two renders an override is merged from: the file before (from the record) and now (from the drafts).
    'show <name> --file "<path>" --project', 'render --edit "',
    // Undoing a change puts back the files of a backup, with no draft.
    'plan --restore <backup> --project', 'apply --restore <backup> --approved <approval-code> --project']) {
    assert.ok(forms.some((f) => f.includes(needed)), `the edit skill must give the form: ${needed}`);
  }
  // render prints a file of the same plan, so it takes the plan's --edit; it never needs --approved.
  for (const f of forms.filter((x) => x.startsWith('render '))) {
    assert.match(f, /^render --edit .* --file "<path>" --project "<project-root>"$/, f);
  }
  // apply always takes exactly the arguments of the plan the user approved, plus --approved.
  for (const f of forms.filter((x) => x.startsWith('plan '))) {
    const apply = `apply ${f.slice('plan '.length).replace(' --project "<project-root>"', ' --approved <approval-code> --project "<project-root>"')}`;
    assert.ok(forms.includes(apply), `the edit skill must give the apply form of: ${f}`);
  }
  assert.ok(forms.every((f) => !/^(plan|apply) /.test(f) || /--edit|--protection|--restore/.test(f)), 'every plan and apply form is an edit, a protection or a restore plan');

  const dir = makeTempProject({});
  const home = makeTempProject({});
  try {
    // Real drafts, so the CLI reads them: a planning and an execution blueprint that link each other.
    const [planning, execution] = loadBlogPair();
    for (const bp of [planning, execution]) {
      const file = join(dir, '.claude', 'harness-kit', 'drafts', `${bp.name}.blueprint.json`);
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, JSON.stringify(bp), 'utf8');
    }
    const values = {
      '<project-root>': dir, '<name>': execution.name, '<p>': planning.name, '<e>': execution.name, '<other>': planning.name,
      '<approval-code>': '000000000000', '<file>': '.env.sample', '<path>': '.claude/agents/blog-writer.md',
      // No backup by that name here: the CLI accepts the form and the plan reports RESTORE_NOT_FOUND (exit 1).
      '<backup>': '20261210-000000',
    };
    for (const form of forms) {
      // `off` takes no exception, so a form with --env-exception is tried with the two levels that take one.
      const levels = form.includes('<level>') ? (form.includes('--env-exception') ? ['full', 'deny-only'] : ['full', 'deny-only', 'off']) : [null];
      for (const level of levels) {
        let line = form;
        for (const [k, v] of Object.entries(values)) line = line.split(k).join(v);
        if (level !== null) line = line.split('<level>').join(level);
        assert.doesNotMatch(line, /<[a-z-]+>/, `unfilled placeholder in: ${form}`);
        /** @type {string[]} */
        const err = [];
        const code = await main(splitArgs(line), { cwd: dir, homeDir: home, now: '2026-12-10T00:00:00Z', out: () => {}, err: (t) => err.push(t) });
        // Exit 2 is a command-line problem; 0 and 1 mean the CLI accepted the form (1: the plan has errors, a wrong code...).
        assert.notEqual(code, 2, `the CLI refused: ${form} (${level ?? ''})\n${err.join('\n')}`);
      }
    }
  } finally {
    removeTempProject(dir);
    removeTempProject(home);
  }
});

test('the edit skill says what to do for every code an edit or a protection change can stop or warn on', () => {
  // Why: Steps 5, 6 and 8 and the protection steps are the tables Claude follows; an undocumented code leaves it guessing.
  const { body } = parseFrontmatter(read(EDIT_SKILL));
  // restore.mjs: the codes of a restore plan ("Undoing a change").
  const emitted = codesIn(['scripts/lib/edit.mjs', 'scripts/lib/protection.mjs', 'scripts/lib/apply.mjs', 'scripts/lib/restore.mjs']);
  for (const code of [...EDIT_PLAN_CODES, ...RESTORE_CODES, 'APPLY_DISK_CHANGED', 'APPLY_WRITE_FAILED']) assert.ok(emitted.has(code), `the code collector missed ${code}`);
  const expected = [...emitted, 'OVERRIDE_INVALID', 'RECORD_PARSE', 'RECORD_TOO_NEW', 'NAME_COLLISION', 'ENTRY_SHADOWED', 'CONVENTIONS_EVIDENCE_MISSING',
    'BP_ENV_EXCEPTION_INVALID', 'BP_ENV_EXCEPTIONS_TOO_MANY'];
  assert.deepEqual(expected.filter((c) => !body.includes(`\`${c}\``)).sort(), [], 'codes the edit skill does not name');
});

test('every code the plan, edit, link, protection, show and apply modules emit is documented', () => {
  // Why: these are the codes `plan` and `apply` print. Claude looks each one up in the docs it was given.
  const emitted = codesIn([
    'scripts/lib/plan.mjs', 'scripts/lib/edit.mjs', 'scripts/lib/links.mjs', 'scripts/lib/protection.mjs', 'scripts/lib/apply.mjs',
    'scripts/lib/show.mjs', 'scripts/lib/records.mjs', 'scripts/lib/restore.mjs',
  ]);
  for (const code of [...EDIT_PLAN_CODES, ...RESTORE_CODES, 'APPLY_DISK_CHANGED', 'RECORD_TOO_NEW', 'PAIR_INVALID']) assert.ok(emitted.has(code), `the code collector missed ${code}`);
  const docs = ['references/blueprint-schema.md', 'references/editing.md', 'references/codebase-analysis.md', EDIT_SKILL, 'skills/new/SKILL.md', CHECK_SKILL]
    .map(read).join('\n');
  assert.deepEqual([...emitted].filter((c) => !docs.includes(c)).sort(), [], 'codes no doc explains');
});

test('the CLI output the edit docs tell Claude to react to is what the code prints', () => {
  // Why: the skill branches on these exact strings; if the code's wording changes, it would take the wrong branch. The
  // preview, change, reason, issue and result texts are in the English message catalog (messages.mjs), which the code
  // prints them from.
  const skill = parseFrontmatter(read(EDIT_SKILL)).body;
  const guide = read('references/editing.md');
  const MESSAGES = 'scripts/lib/messages.mjs';
  const contracts = [
    { doc: skill, text: 'Blueprint file is not valid JSON', source: 'scripts/kit.mjs' },
    { doc: skill, text: 'APPROVAL_MISMATCH', source: 'scripts/kit.mjs' },
    { doc: skill, text: 'Everything was rolled back.', source: MESSAGES },
    { doc: skill, text: 'Nothing was written.', source: MESSAGES },
    { doc: skill, text: 'WARNING: Rollback incomplete.', source: MESSAGES },
    { doc: skill, text: '`Updated.`', source: MESSAGES, literal: 'Updated.' },
    { doc: skill, text: 'Deleted (moved to the backup):', source: MESSAGES },
    { doc: skill, text: '(backup.json lists what changed)', source: MESSAGES },
    { doc: skill, text: '[Your edited files]', source: MESSAGES },
    { doc: skill, text: '(current ⇒ proposed)', source: MESSAGES },
    { doc: skill, text: '[Changes · <name>]', source: MESSAGES, literal: '[Changes · ' },
    { doc: skill, text: '(no changes)', source: MESSAGES },
    { doc: skill, text: 'Protection plan  (<current> ⇒ <target>)', source: MESSAGES, literal: 'Protection plan  (' },
    { doc: skill, text: 'This file already exists, but the install record of this harness does not list it', source: MESSAGES },
    { doc: skill, text: 'This file already exists.', source: MESSAGES },
    { doc: guide, text: 'kept as you edited it', source: MESSAGES },
    { doc: guide, text: 'This file of the harness was missing, so it is written again.', source: MESSAGES },
    { doc: guide, text: 'The harness no longer has this file, so it moves to the backup.', source: MESSAGES },
    { doc: guide, text: 'this plan does not change it', source: MESSAGES },
    { doc: guide, text: 'Change .claude/settings.json by hand instead, then run again.', source: MESSAGES },
    { doc: guide, text: '[Settings · .claude/settings.json]', source: MESSAGES, literal: '[Settings · {path}]' },
  ];
  // The settings title is filled with the path the guide quotes.
  assert.equal(t('en', 'preview.section.settings', { path: '.claude/settings.json' }), '[Settings · .claude/settings.json]');
  for (const { doc, text, source, literal } of contracts) {
    assert.ok(doc.includes(text), `the edit docs must mention: ${text}`);
    assert.ok(read(source).includes(literal ?? text), `${source} no longer emits: ${literal ?? text}`);
  }
  // The backup line is built from the backups folder; the guide quotes it whole.
  assert.ok(guide.includes(`Backup: every replaced or deleted file is copied to ${BACKUPS_DIR}/<apply time>/ first.`));
});

test('overrides are merged from show --file and render: the conflict reason, the skill and the guide agree, and nothing says to guess', () => {
  // Why: the conflict reason is what Claude sees first; it must name the commands the skill gives, in their real form.
  // The reasons live in the message catalog (edit.mjs picks the key); the Korean ones name the same commands.
  for (const key of ['reason.ownContentEdited', 'reason.ownContentOverride']) {
    const params = { harness: '<name>', path: '<path>', hash: '<hash>' };
    assert.ok(t('en', key, params).includes('Run kit.mjs show <name> --file <path> (what harness-kit wrote before)'), key);
    assert.ok(t('en', key, params).includes('kit.mjs render <your drafts> --edit --file <path> (what it would write now)'), key);
    for (const command of ['kit.mjs show <name> --file <path> ', 'kit.mjs render <your drafts> --edit --file <path> ']) {
      assert.ok(t('ko', key, params).includes(command), `${key} (ko): ${command}`);
    }
  }
  assert.ok(read('scripts/lib/edit.mjs').includes("reasonOf(edited ? 'reason.ownContentEdited' : 'reason.ownContentOverride'"));
  const skill = parseFrontmatter(read(EDIT_SKILL)).body;
  const guide = read('references/editing.md');
  for (const doc of [skill, guide]) {
    for (const text of ['show <name> --file', 'render', 'FILE_NOT_RENDERED', 'RENDER_UNAVAILABLE', 'generated sections']) {
      assert.ok(doc.includes(text), `the override docs must mention: ${text}`);
    }
  }
  // The skill's Step 5 row recognizes the reason by the commands it names.
  assert.ok(skill.includes('names `kit.mjs show <name> --file`, `kit.mjs render` and a hash'));
  // The three versions, and where the user's changes come from.
  assert.ok(guide.includes('The user\'s changes are exactly what differs between before and now.'));
  assert.ok(skill.includes('The user\'s changes are exactly what differs between before and now'));
  // No instruction to imitate generated text, or to send the user to choose because the hook block is unknown.
  const stale = /the way harness-kit writes it|same headings, wording and layout|If you cannot be sure of it|do not guess|giving up their own changes/i;
  for (const [name, doc] of [['edit skill', skill], ['editing.md', guide], ['blueprint-schema.md', read('references/blueprint-schema.md')]]) {
    assert.doesNotMatch(doc, stale, name);
  }
  // The protection steps read the current level from status.
  assert.ok(skill.includes('`protection.level`') && skill.includes('`protection.choice`'));
});

test('the undo instructions use the layout apply writes the backup in', () => {
  // Why: apply stores `.claude/x` at `<backup>/x` (a nested .claude/skills folder would be found by Claude Code); undo
  // instructions with the full path would send the user to files that do not exist.
  assert.equal(backupPathOf('.claude/skills/blog/SKILL.md'), 'skills/blog/SKILL.md');
  assert.equal(backupPathOf('.claude/agents/blog-writer.md'), 'agents/blog-writer.md');
  assert.match(read('scripts/lib/apply.mjs'), /without the leading \.claude\//);
  const skill = parseFrontmatter(read(EDIT_SKILL)).body;
  const guide = read('references/editing.md');
  assert.ok(skill.includes('`<backup>/skills/<name>/SKILL.md` goes back to `.claude/skills/<name>/SKILL.md`'));
  assert.ok(guide.includes('`<backup>/skills/blog/SKILL.md` back to `.claude/skills/blog/SKILL.md`'));
  for (const text of ['without the leading `.claude/`', 'backup.json', '`layout`', '`replaced`', '`deleted`', '`created`', '.gitignore']) {
    assert.ok(guide.includes(text), `editing.md must mention ${text}`);
  }
  for (const file of [EDIT_SKILL, 'references/editing.md', 'README.md', 'README.ko.md', 'references/usage-guide.md']) {
    assert.doesNotMatch(read(file), /backups\/[^\s`]*\/\.claude\//, `${file} shows a backup path with .claude/ inside`);
  }
});

// --- Phase 5: languages, restore, updated renders, guidance ---

const INSTALLED_AT = '2026-12-09T00:00:00Z';
const EDITED_AT = '2026-12-10T08:30:05Z';

/**
 * A temporary project with one backup: the feature harness installed, then a documenter role added by an edit.
 * @returns {{ dir: string, home: string, backup: string }}
 */
function projectWithBackup() {
  const dir = makeTempProject({});
  const home = makeTempProject({});
  /** @param {string} now @param {Record<string, unknown>} [extra] */
  const deps = (now, extra = {}) => ({ recipes, homeDir: home, now, kitVersion: '0.1.0', ...extra });
  assert.equal(applyPlan(dir, computePlan(dir, loadFeatureBlueprint(), deps(INSTALLED_AT)), { now: INSTALLED_AT }).ok, true);
  const edit = computePlan(dir, withRole(loadFeatureBlueprint(), 'documenter'), deps(EDITED_AT, { edit: true }));
  assert.equal(edit.ok, true);
  assert.equal(applyPlan(dir, edit, { now: EDITED_AT }).ok, true);
  const backups = listBackups(dir);
  assert.equal(backups.length, 1);
  return { dir, home, backup: backups[0] };
}

test('the skills quote output sentences in both languages, exactly as the catalogs hold them', () => {
  // Why: with --lang ko, kit.mjs prints the Korean catalog text. Where a skill recognizes or relays a sentence it names
  // both forms (`English` / `Korean`); a Korean half that is not the catalog's text would never match the output, and
  // neither would an English half that drifted from the English catalog.
  /** @type {Map<string, Set<string>>} the catalog keys each skill quotes in both languages */
  const quoted = new Map();
  for (const file of SKILLS) {
    const { body } = parseFrontmatter(read(file));
    const pairs = koreanQuotePairs(body);
    /** @type {Set<string>} */
    const keys = new Set();
    for (const pair of pairs) {
      const found = pairKeys(pair);
      assert.ok(found.length > 0, `${file}: \`${pair.en}\` / \`${pair.ko}\` is not the English and the Korean text of one catalog message`);
      for (const key of found) keys.add(key);
    }
    // Every Korean code span is the Korean half of such a pair.
    const loose = codeSpans(body).filter((span) => HANGUL.test(span.text) && !pairs.some((p) => p.start === span.start));
    assert.deepEqual(loose.map((span) => span.text), [], `${file}: Korean text outside a quote pair`);
    quoted.set(file, keys);
  }
  // The result sentences and titles each skill reacts to or relays are quoted in both languages.
  /** @type {Record<string, string[]>} */
  const expected = {
    'skills/new/SKILL.md': [
      'result.installed', 'result.noProblems', 'result.rollbackIncomplete', 'result.rolledBack', 'result.nothingWritten', 'reason.sameName',
      'settingsError.lossyAdd',
    ],
    [EDIT_SKILL]: [
      'result.updated', 'result.deleted', 'result.backup', 'result.noProblems', 'result.rollbackIncomplete', 'result.rolledBack',
      'result.nothingWritten', 'result.restoredFrom', 'restore.header', 'restore.nothing', 'preview.section.restoredContent',
      'preview.section.changes', 'preview.section.editedFiles', 'preview.edited.diffTitle', 'changes.none', 'reason.notRecorded',
      'reason.exists', 'protection.header', 'show.renderChanged',
    ],
  };
  for (const [file, keys] of Object.entries(expected)) {
    const have = quoted.get(file) ?? new Set();
    assert.deepEqual(keys.filter((key) => !have.has(key)), [], `${file}: sentences not quoted in both languages`);
  }
  // The skills react to exit codes, codes and tags, and say so; the one English-only sentence they quote is a usage
  // error, which is never translated.
  for (const file of ['skills/new/SKILL.md', EDIT_SKILL]) {
    const { body } = parseFrontmatter(read(file));
    assert.ok(body.includes('react to exit codes, codes and tags, never to the wording'), file);
    assert.ok(body.includes('`Blueprint file is not valid JSON` (this line is English in every language)'), file);
  }
  assert.ok(read('scripts/kit.mjs').includes('throw new UsageError(`Blueprint file is not valid JSON'));
  assert.ok(Object.values(EN).every((text) => !text.includes('Blueprint file is not valid JSON')));
  // APPROVAL_MISMATCH leads its line in every language, which is what the skills say.
  assert.ok(read('scripts/kit.mjs').includes('env.err(`APPROVAL_MISMATCH: ${t(lang, '));
});

test('every --lang and --restore command form in the skills is one the CLI accepts', async () => {
  // Why: in a Korean run the skills add --lang ko to every command, and the edit skill undoes a change with --restore;
  // a form the CLI refuses (exit 2) would stop the run.
  const forms = SKILLS.flatMap((file) => kitInvocations(parseFrontmatter(read(file)).body).map((form) => ({ file, form })));
  for (const file of SKILLS) {
    assert.ok(forms.some((f) => f.file === file && f.form.endsWith(' --lang ko')), `${file} must show the --lang ko form`);
  }
  // --lang only ever takes ko, at the end of a form; a form without it is English, the default.
  for (const { file, form } of forms) {
    assert.doesNotMatch(form.replace(/ --lang ko$/, ''), /--lang/, `${file}: ${form}`);
  }
  const special = forms.filter(({ form }) => /--lang|--restore/.test(form));
  for (const start of ['plan --restore <backup> ', 'apply --restore <backup> --approved <approval-code> ']) {
    assert.ok(special.some(({ form }) => form.startsWith(start)), `a restore form starting with: ${start}`);
  }

  const { dir, home, backup } = projectWithBackup();
  try {
    const [planning, execution] = loadBlogPair();
    for (const bp of [loadFeatureBlueprint(), planning, execution]) {
      const file = join(dir, '.claude', 'harness-kit', 'drafts', `${bp.name}.blueprint.json`);
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, JSON.stringify(bp), 'utf8');
    }
    const values = {
      '<project-root>': dir, '<name>': 'feature', '<p>': planning.name, '<e>': execution.name, '<other>': planning.name,
      '<approval-code>': '000000000000', '<file>': '.env.sample', '<path>': '.claude/agents/feature-planner.md', '<backup>': backup,
      '<level>': 'full',
    };
    for (const { file, form } of special) {
      let line = form;
      for (const [k, v] of Object.entries(values)) line = line.split(k).join(v);
      assert.doesNotMatch(line, /<[a-z-]+>/, `unfilled placeholder in: ${form}`);
      /** @type {string[]} */
      const out = [];
      /** @type {string[]} */
      const err = [];
      const code = await main(splitArgs(line), { cwd: dir, homeDir: home, now: '2026-12-10T09:00:00Z', out: (x) => out.push(x), err: (x) => err.push(x) });
      assert.notEqual(code, 2, `${file}: the CLI refused: ${form}\n${err.join('\n')}`);
      // The restore preview of the real backup, in the language the form asks for.
      if (form.startsWith('plan --restore ')) {
        const lang = form.endsWith(' --lang ko') ? 'ko' : 'en';
        assert.equal(code, 0, err.join('\n'));
        assert.equal(out.join('\n').split('\n')[0], t(lang, 'restore.header', { stamp: backup, at: EDITED_AT }), form);
      }
    }
  } finally {
    removeTempProject(dir);
    removeTempProject(home);
  }
});

test('editing.md documents restore, updated renders and the languages as the code implements them', () => {
  const guide = read('references/editing.md');
  for (const text of [
    '## Undoing a change (restore)', '## Languages', '`files[].renderChanged`', 'plan --restore <backup>', 'apply --restore <backup> --approved <code>',
    'Restoring by hand', '--lang <en|ko>', '**After a harness-kit update.**', '(`## Procedure` and the `(generated by harness-kit)` sections)',
  ]) {
    assert.ok(guide.includes(text), `editing.md must mention ${text}`);
  }
  // Every restore code has a row in the restore table.
  for (const code of RESTORE_CODES) assert.match(guide, new RegExp(`^\\| \`${code}\` \\|`, 'm'), code);
  // The preview, result and warning texts it quotes are the English catalog's.
  /** @type {Array<[string, string]>} */
  const quotes = [
    ['restore.header', 'Restore plan  (<backup>, made <at>)'], ['restore.nothing', 'Nothing to restore: '], ['restore.content.diffTitle', '<path> (current ⇒ restored)'],
    ['restore.content.newTitle', '<path> (restored)'], ['preview.section.restoredContent', '[Restored content]'], ['result.restoredFrom', 'Restored from: <backup>/'],
    ['show.renderChanged', 'Warning: harness-kit was updated after <path> was written'],
  ];
  for (const [key, quote] of quotes) {
    assert.ok(guide.includes(quote), `editing.md must quote ${quote}`);
    assert.ok(quoteMatches(EN[key], quote), `${key} no longer reads: ${quote}`);
  }
  // show reports the field the docs name.
  assert.ok(read('scripts/lib/show.mjs').includes('renderChanged'));
  // Every field of a real backup.json is explained, `after` included.
  const { dir, home, backup } = projectWithBackup();
  try {
    const manifest = JSON.parse(readFileSync(join(dir, BACKUPS_DIR, backup, 'backup.json'), 'utf8'));
    assert.ok('after' in manifest);
    for (const key of Object.keys(manifest)) assert.ok(guide.includes(`\`${key}\``), `editing.md must explain backup.json's ${key}`);
  } finally {
    removeTempProject(dir);
    removeTempProject(home);
  }
});

test('the usage guide covers the sandbox layer, teammates without Node, languages and undo, and both READMEs undo', () => {
  // Why: phase 5 guidance. The sandbox is never configured by harness-kit, so the docs show only the documented switch
  // and describe the rest; a teammate without Node must know which protections stop working.
  const guide = read('references/usage-guide.md');
  for (const text of [
    '### Optional layer 3: the sandbox', '### Teammates without Node.js', '### Languages', '`sandbox.enabled`', '`sandbox.filesystem.denyRead`',
    '`/sandbox`', 'native Windows', 'bubblewrap', 'never configure it', 'https://code.claude.com/docs/en/sandboxing', '"disableAllHooks": true',
    'every `output-check`', 'Node.js 18.3 or later', 'non-blocking error', 'undo the last change', '`--lang ko`',
  ]) {
    assert.ok(guide.includes(text), `usage-guide.md must mention ${text}`);
  }
  for (const [file, phrase] of [['README.md', 'undo the last change'], ['README.ko.md', '마지막 변경 되돌려줘']]) {
    const md = read(file);
    // The READMEs are kept short (user decision, 2026-12-11): the details live in the usage guide, which the skills
    // relay after an install. No ".env protection" section (user decision, 2026-12-12): the protection, its levels
    // and the sandbox pointer are in the install preview and the usage guide, so the READMEs no longer link the
    // sandbox docs. No Node.js line (user decision, 2026-12-11): the new skill checks Node first and explains how
    // to install it.
    for (const text of ['"disableAllHooks": true', '`output-check`']) {
      assert.ok(md.includes(text), `${file} must mention ${text}`);
    }
    // The undo example is a phrase the edit skill triggers on.
    assert.ok(md.includes(`"${phrase}"`), `${file}: ${phrase}`);
    assert.ok(String(parseFrontmatter(read(EDIT_SKILL)).data.description).includes(phrase), phrase);
  }
  // The only sandbox setting shown as JSON is the documented switch, verbatim; the READMEs show none.
  const sandboxBlocks = (/** @type {string} */ file) => [...read(file).matchAll(/```json\n([\s\S]*?)```/g)].map((m) => m[1]).filter((b) => b.includes('sandbox'));
  const guideBlocks = sandboxBlocks('references/usage-guide.md');
  assert.equal(guideBlocks.length, 1);
  assert.deepEqual(JSON.parse(guideBlocks[0]), { sandbox: { enabled: true } });
  for (const file of ['README.md', 'README.ko.md']) assert.equal(sandboxBlocks(file).length, 0, file);
  // harness-kit itself never writes sandbox settings.
  for (const name of readdirSync(join(ROOT, 'scripts', 'lib'))) {
    assert.doesNotMatch(read(`scripts/lib/${name}`), /['"]sandbox['"]/, name);
  }
});

test('no doc calls changing, linking or removing an installed harness planned', () => {
  // Phase 4: /harness-kit:edit exists, so every "planned" or "later version" pointer to it must be gone.
  const stale = /guided edit command|planned for a later version|comes with the edit command|a later version|cannot be linked|cannot modify an existing harness/i;
  for (const file of ['skills/new/SKILL.md', CHECK_SKILL, EDIT_SKILL, ...ALL_REFERENCE_DOCS.map((n) => `references/${n}.md`), 'README.md', ANALYST_AGENT]) {
    assert.doesNotMatch(read(file), stale, file);
  }
  assert.doesNotMatch(read('README.ko.md'), /예정입니다|이후 버전/, 'README.ko.md');
  const newBody = parseFrontmatter(read('skills/new/SKILL.md')).body;
  assert.ok(newBody.includes('/harness-kit:edit'), 'the new skill must point to /harness-kit:edit');
  // The analyst may be started by the edit skill too (re-analysis), and says so.
  assert.match(String(parseFrontmatter(read(ANALYST_AGENT)).data.description), /\/harness-kit:edit/);
});

test('both READMEs describe /harness-kit:edit and its backups', () => {
  const editDescription = String(parseFrontmatter(read(EDIT_SKILL)).data.description);
  for (const [file, phrase] of [['README.md', 'change my harness'], ['README.ko.md', '하네스 수정해줘']]) {
    const md = read(file);
    // The protection levels (`full`, `deny-only`, `off`) are no longer listed: the ".env protection" section was
    // dropped (user decision, 2026-12-12); the edit skill and the usage guide still explain them.
    for (const text of ['/harness-kit:edit', '.claude/harness-kit/backups/']) {
      assert.ok(md.includes(text), `${file} must mention ${text}`);
    }
    // The edit example in each README is a phrase the edit skill triggers on.
    assert.ok(readmeStructure(md).fences.includes(`/harness-kit:edit\n# or\n${phrase}`), `${file}: /harness-kit:edit example`);
    assert.ok(editDescription.includes(phrase), phrase);
  }
});

// --- README.md and README.ko.md ---

const READMES = ['README.md', 'README.ko.md'];

/**
 * The structure of a README outside fenced code blocks, plus the fenced blocks themselves.
 * @param {string} md
 * @returns {{ headings: number, fences: string[], tableRows: number, bullets: number, numbered: number }}
 */
function readmeStructure(md) {
  const result = { headings: 0, fences: /** @type {string[]} */ ([]), tableRows: 0, bullets: 0, numbered: 0 };
  /** @type {string[] | null} */
  let fence = null;
  for (const line of md.split('\n')) {
    if (line.startsWith('```')) {
      if (fence) { result.fences.push(fence.join('\n')); fence = null; } else fence = [];
      continue;
    }
    if (fence) { fence.push(line); continue; }
    if (/^#{1,6} /.test(line)) result.headings++;
    else if (line.startsWith('|')) result.tableRows++;
    else if (/^\s*[-*] /.test(line)) result.bullets++;
    else if (/^\s*\d+\. /.test(line)) result.numbered++;
  }
  assert.equal(fence, null, 'a code block is not closed');
  return result;
}

// The section headings of the tables the README tests read, per language.
const README_SECTIONS = {
  'README.md': { recipes: '## Hook recipes', templates: '## Templates', kinds: { execution: 'execution', planning: 'planning' } },
  'README.ko.md': { recipes: '## Hook 레시피', templates: '## 템플릿', kinds: { execution: '실행', planning: '기획' } },
};

test('both READMEs list every hook recipe in a table, and no other id', () => {
  // Why: the READMEs tell users which automatic rules a harness can have. A recipe added or removed in recipes/ must
  // show up in both languages, and the README must not promise a hook that does not exist.
  const folders = readdirSync(join(ROOT, 'recipes'), { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name).sort();
  for (const file of READMES) {
    const ids = tableIds(read(file), README_SECTIONS[/** @type {'README.md' | 'README.ko.md'} */ (file)].recipes);
    assert.deepEqual([...ids].sort(), folders, `${file}: recipe table`);
  }
});

test('both READMEs list every template with its real command and kind, and no other', () => {
  // Why: users pick a team by these rows. A template added to templates/ must show up in both languages, and the
  // command and kind shown must be the ones the template installs.
  const files = readdirSync(join(ROOT, 'templates')).filter((f) => f.endsWith('.json')).sort();
  for (const file of READMES) {
    const { templates: heading, kinds } = README_SECTIONS[/** @type {'README.md' | 'README.ko.md'} */ (file)];
    const md = read(file);
    assert.deepEqual(tableIds(md, heading).map((id) => `${id}.json`).sort(), files, `${file}: templates table`);
    for (const f of files) {
      const bp = /** @type {{ name: string, kind: 'execution' | 'planning' }} */ (readJson(`templates/${f}`));
      const id = f.replace(/\.json$/, '');
      const row = new RegExp(`^\\| \`${id}\` \\| \`/${bp.name}\` \\| ${kinds[bp.kind]} \\|`, 'm');
      assert.match(md, row, `${file}: the ${id} row must show /${bp.name} and its kind`);
    }
  }
});

test('both READMEs describe planning harnesses and linked pairs as available', () => {
  for (const file of READMES) {
    const md = read(file);
    for (const text of ['/blog-plan', '/blog', 'handoff.md', '.work/plan/', 'domain-planning', '/domain-plan']) {
      assert.ok(md.includes(text), `${file} must mention ${text}`);
    }
  }
  // Nothing of phase 3 is "planned" any more.
  const plannedEn = read('README.md').split('\n').filter((l) => /planned|not yet/i.test(l));
  for (const line of plannedEn) assert.doesNotMatch(line, /planning|design/i, `README.md: ${line}`);
  const plannedKo = read('README.ko.md').split('\n').filter((l) => /예정|아직 지원/.test(l));
  for (const line of plannedKo) assert.doesNotMatch(line, /기획|설계/, `README.ko.md: ${line}`);
});

test('README.md and README.ko.md stay structurally parallel', () => {
  // Why: the Korean README is a rendering of the English one, not a separate document. Equal counts catch a section,
  // a table row or a bullet that was added to one file only.
  const en = readmeStructure(read('README.md'));
  const ko = readmeStructure(read('README.ko.md'));
  assert.deepEqual(
    { headings: ko.headings, fences: ko.fences.length, tableRows: ko.tableRows, bullets: ko.bullets, numbered: ko.numbered },
    { headings: en.headings, fences: en.fences.length, tableRows: en.tableRows, bullets: en.bullets, numbered: en.numbered },
  );
  // The first block shows the request that starts /harness-kit:new; it must stay exactly these trigger phrases.
  // No "team" in them (user decision, 2026-12-12): the READMEs call the result a harness, not a team; the new skill
  // still triggers on the team phrases too.
  assert.equal(en.fences[0], 'set up a harness\n# or\nbuild me a harness');
  assert.equal(ko.fences[0], '하네스 만들어줘\n# or\n하네스 구성해줘');
  const newDescription = String(parseFrontmatter(read('skills/new/SKILL.md')).data.description);
  const checkDescription = String(parseFrontmatter(read(CHECK_SKILL)).data.description);
  for (const phrase of ['set up a harness', 'build me a harness', '하네스 만들어줘', '하네스 구성해줘']) {
    assert.ok(newDescription.includes(phrase), `the new skill must trigger on the README phrase: ${phrase}`);
  }
  // The check example in each README must be a phrase the check skill triggers on.
  assert.ok(en.fences.includes('/harness-kit:check\n# or\ncheck my harness'), 'README.md: /harness-kit:check example');
  assert.ok(ko.fences.includes('/harness-kit:check\n# or\n하네스 점검해줘'), 'README.ko.md: /harness-kit:check example');
  for (const phrase of ['check my harness', '하네스 점검해줘']) assert.ok(checkDescription.includes(phrase), phrase);
});

test('both READMEs describe the phase-2 features as available, not planned', () => {
  for (const file of READMES) {
    const md = read(file);
    for (const text of ['/harness-kit:check', '/change-review', 'hooks/harness-kit/', 'agents/<name>-<role>.md']) {
      assert.ok(md.includes(text), `${file} must mention ${text}`);
    }
  }
  // Nothing of phase 2 is "planned" any more.
  const plannedEn = read('README.md').split('\n').filter((l) => /planned|not yet/i.test(l));
  for (const line of plannedEn) assert.doesNotMatch(line, /analysis|recipe|template|conventions|check/i, `README.md: ${line}`);
  const plannedKo = read('README.ko.md').split('\n').filter((l) => /예정|아직 지원/.test(l));
  for (const line of plannedKo) assert.doesNotMatch(line, /분석|레시피|템플릿|컨벤션|점검/, `README.ko.md: ${line}`);
});

test('the plugin icon is a square PNG of 512 to 2048 px under 2 MB where the validator looks for it', () => {
  // Why: the plugin directory takes its listing icon from .claude-plugin/icon.png, and only the first time the plugin
  // is saved or submitted, so a file the directory refuses would leave the listing without an icon (follow-up 4).
  const bytes = readFileSync(join(ROOT, '.claude-plugin/icon.png'));
  assert.ok(bytes.length < 2 * 1024 * 1024, `icon.png is ${bytes.length} bytes`);
  // The PNG signature, then the IHDR chunk: width and height are big-endian 32-bit numbers at bytes 16 and 20.
  assert.deepEqual([...bytes.subarray(0, 8)], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 'icon.png is not a PNG');
  assert.equal(bytes.subarray(12, 16).toString('latin1'), 'IHDR');
  const width = bytes.readUInt32BE(16);
  const height = bytes.readUInt32BE(20);
  assert.equal(width, height, 'icon.png must be square');
  assert.ok(width >= 512 && width <= 2048, `icon.png is ${width} px wide`);
  // The validator finds the file by its path, so plugin.json names no icon of its own.
  assert.equal('icon' in readJson('.claude-plugin/plugin.json'), false);
});

test('the names and versions in plugin.json and marketplace.json match', () => {
  const plugin = readJson('.claude-plugin/plugin.json');
  const market = readJson('.claude-plugin/marketplace.json');
  const pkg = readJson('package.json');
  assert.equal(plugin.name, 'harness-kit');
  assert.equal(market.name, 'harness-kit');
  assert.ok(Array.isArray(market.plugins) && market.plugins.length === 1);
  const entry = /** @type {Record<string, unknown>} */ (market.plugins[0]);
  assert.equal(entry.name, plugin.name);
  // The version lives in plugin.json only: the docs say not to set it in both places (plugin.json wins on a conflict).
  assert.equal('version' in entry, false);
  assert.equal(entry.source, './');
  // kit.mjs reads its version from plugin.json for the install records, so package.json must not drift from it.
  assert.equal(plugin.version, pkg.version);
  const owner = { name: 'dxxpsr', url: 'https://github.com/dxxpsr' };
  assert.deepEqual(plugin.author, owner);
  assert.deepEqual(market.owner, owner);
  assert.equal(plugin.homepage, 'https://github.com/dxxpsr/harness-kit');
  assert.equal(plugin.repository, 'https://github.com/dxxpsr/harness-kit');
  // MIT, chosen by the user on 2026-12-11; the LICENSE file and the manifests must agree.
  assert.equal(plugin.license, 'MIT');
  assert.equal(pkg.license, 'MIT');
  assert.ok(read('LICENSE').startsWith('MIT License\n'), 'LICENSE must be the MIT license text');
  // The READMEs install from the published repository, not from a local path. Only the short form is shown: when
  // SSH fails, Claude Code retries the clone over HTTPS by itself (checked on Claude Code 2.1.345).
  for (const readme of ['README.md', 'README.ko.md']) {
    assert.ok(read(readme).includes('/plugin marketplace add dxxpsr/harness-kit\n/plugin install harness-kit@harness-kit\n'), `${readme} must install from GitHub`);
  }
});

test('the docs set no limit on the role count, the hook count or design questions', () => {
  // Why: the user decided a team may have as many roles and hooks as the work needs, and design questions have no count or round limit.
  const limits = /BP_ROLES_(MANY|TOO_MANY)|BP_HOOKS_TOO_MANY|3-5 (roles|role agents|steps)|roles \(3-5\)|at most 3 (multiple-choice )?questions|3 design questions|3-hook|more than 3 hooks|at most 3 per harness/i;
  const files = ['skills/new/SKILL.md', EDIT_SKILL, CHECK_SKILL, ...ALL_REFERENCE_DOCS.map((name) => `references/${name}.md`), ANALYST_AGENT, 'README.md'];
  for (const file of files) {
    assert.doesNotMatch(read(file), limits, file);
  }
  assert.doesNotMatch(read('README.ko.md'), /3~5개|3개까지/, 'README.ko.md');
});

test('plugin docs are English (Korean only in the skill trigger phrases)', () => {
  // Skill bodies may quote the Korean form of an output sentence next to the English one (checked against the catalog
  // in its own test); nothing else in them is Korean.
  for (const file of SKILLS) {
    assert.equal(HANGUL.test(withoutKoreanQuotes(parseFrontmatter(read(file)).body)), false, `${file}: body contains Korean text`);
  }
  for (const name of ALL_REFERENCE_DOCS) {
    assert.equal(HANGUL.test(read(`references/${name}.md`)), false, `references/${name}.md contains Korean text`);
  }
  // The language switch names the Korean README in Korean (user decision, 2026-12-11); the rest is English.
  const README_LANGUAGE_LINK = '**English** | [한국어](README.ko.md)';
  assert.ok(read('README.md').includes(README_LANGUAGE_LINK), 'README.md must keep the language switch');
  assert.equal(HANGUL.test(read('README.md').replace(README_LANGUAGE_LINK, '')), false, 'README.md contains Korean text');
  for (const file of readdirSync(join(ROOT, 'templates'))) {
    assert.equal(HANGUL.test(read(`templates/${file}`)), false, `templates/${file} contains Korean text`);
  }
});

test('Korean text is only in README.ko.md, locales/ko.json, the skill descriptions, the README language switch and the tests', () => {
  // Why: the repository is English. Korean output comes from one catalog (locales/ko.json), so code, recipes,
  // references, templates and generated-file text never carry Korean of their own. The skill descriptions hold the
  // Korean trigger phrases, the skill bodies copies of catalog sentences they react to, and the tests check the Korean
  // files (and hold the Hangul pattern).
  const SKIP = new Set(['.git', 'node_modules']);
  const ALLOWED = new Set(['README.ko.md', 'locales/ko.json']);
  /** @type {string[]} */
  const offenders = [];
  /** @param {string} rel */
  const walk = (rel) => {
    for (const e of readdirSync(join(ROOT, rel), { withFileTypes: true })) {
      const child = rel === '' ? e.name : `${rel}/${e.name}`;
      if (e.isDirectory()) {
        // The root .claude/ folder is local Claude Code config for working on this repo (gitignored), not the plugin.
        if (!SKIP.has(e.name) && child !== '.claude') walk(child);
        continue;
      }
      if (ALLOWED.has(child) || child.startsWith('tests/')) continue;
      // An image is not text: its bytes read as UTF-8 can form Hangul by chance (the plugin icon does).
      if (child.endsWith('.png')) continue;
      const text = read(child);
      if (/^skills\/[^/]+\/SKILL\.md$/.test(child)) {
        // Only the description may hold Korean (its trigger phrases): not the body, not any other frontmatter field.
        const { data, body } = parseFrontmatter(text);
        const others = Object.entries(data).filter(([key]) => key !== 'description');
        // In the body, only the Korean half of a quoted output sentence, which the quote-pair test checks against the
        // catalogs (so it is a copy of locales/ko.json text, never Korean of its own).
        if (HANGUL.test(withoutKoreanQuotes(body)) || others.some(([, value]) => HANGUL.test(JSON.stringify(value)))) offenders.push(child);
        continue;
      }
      // README.md: only the language switch to the Korean README is Korean.
      const checked = child === 'README.md' ? text.replace('**English** | [한국어](README.ko.md)', '') : text;
      if (HANGUL.test(checked)) offenders.push(child);
    }
  };
  walk('');
  assert.deepEqual(offenders, []);
  // The Korean catalog itself is Korean (an English copy there would make --lang ko print English).
  assert.ok(HANGUL.test(read('locales/ko.json')));
});

// --- Final-review regressions ---

test('Korean harness texts take the method terms from the catalog the Korean preview uses', () => {
  // Why: a template translated by Claude once said 인수 조건 where the Korean preview said 수용 기준 (follow-up 3).
  // The docs stay English, so writing-skills.md points to the catalog lines that hold the words instead of listing them.
  const md = read('references/writing-skills.md');
  const pattern = String.raw`"(stage\.[a-z]+|preview\.workflow\.freeze|preview\.method\.(approval|fixRounds))"`;
  assert.ok(md.includes('**Korean terms.**'), 'writing-skills.md must have the Korean terms rule');
  assert.ok(md.includes(`\`${pattern}\``) && md.includes('`${CLAUDE_PLUGIN_ROOT}/locales/ko.json`'), md);
  // The pattern finds exactly the lines that hold the terms.
  const re = new RegExp(pattern);
  const keys = read('locales/ko.json').split('\n').filter((line) => re.test(line)).map((line) => line.trim().split('"')[1]);
  assert.deepEqual(keys, [
    'preview.workflow.freeze', 'preview.method.approval', 'preview.method.fixRounds',
    'stage.research', 'stage.spec', 'stage.contract', 'stage.tests', 'stage.build', 'stage.verify', 'stage.options', 'stage.review', 'stage.record',
  ]);
  // The catalog itself says 수용 for acceptance, never 인수.
  assert.ok(KO['preview.method.approval'].includes('수용 기준'));
  assert.equal(KO['stage.tests'], '수용 테스트');
  assert.doesNotMatch(Object.values(KO).join('\n'), /인수 (조건|기준|테스트)/);
  // The template step that translates points to the rule.
  assert.ok(read('references/templates.md').includes('"Korean terms" in `writing-skills.md`'));
});

test('M7: writing-skills.md forbids dynamic-context commands and names the error code', () => {
  const md = read('references/writing-skills.md');
  assert.ok(md.includes('BP_DYNAMIC_COMMAND'));
  assert.ok(read('references/blueprint-schema.md').includes('BP_DYNAMIC_COMMAND'));
});

test('M10: the usage example turns hooks off in settings.local.json and says it disables protection too', () => {
  const md = read('references/usage-guide.md');
  const example = md.slice(md.indexOf('## Example'), md.indexOf('## Facts to draw on'));
  assert.ok(example.includes('"disableAllHooks": true to .claude/settings.local.json'), example);
  assert.doesNotMatch(example, /disableAllHooks": true to \.claude\/settings\.json/);
  assert.match(example, /including the \.env check/);
});

test('I4/I5: the reference docs describe the exception and name rules the code enforces', () => {
  const schema = read('references/blueprint-schema.md');
  for (const text of ['.example', '.sample', '.template', '.dist', 'BP_ENV_EXCEPTIONS_TOO_MANY', 'BP_FLOW_STEP_INVALID', 'NAME_COLLISION', 'commands.project']) {
    assert.ok(schema.includes(text), `blueprint-schema.md must mention ${text}`);
  }
  assert.ok(read('references/hook-selection.md').includes('BP_ENV_EXCEPTION_INVALID'));
  assert.ok(parseFrontmatter(read('skills/new/SKILL.md')).body.includes('commands.personal'));
});

test('M16: no committed file contains a local home directory path', () => {
  // Why: a path such as /home/<user>/ leaks the OS user name once the repository is public.
  const HOME_PATH = /(?:\/home\/|\/Users\/|[A-Za-z]:\\Users\\)(?!me\/|<)[A-Za-z0-9._-]+/;
  const SKIP = new Set(['.git', 'node_modules']);
  /** @type {string[]} */
  const offenders = [];
  /** @param {string} rel */
  const walk = (rel) => {
    for (const e of readdirSync(join(ROOT, rel), { withFileTypes: true })) {
      const child = rel === '' ? e.name : `${rel}/${e.name}`;
      if (e.isDirectory()) { if (!SKIP.has(e.name)) walk(child); continue; }
      if (!/\.(?:md|mjs|json|txt)$/.test(e.name) && e.name !== '.gitignore') continue;
      const m = HOME_PATH.exec(read(child));
      if (m) offenders.push(`${child}: ${m[0]}`);
    }
  };
  walk('');
  assert.deepEqual(offenders, []);
});
