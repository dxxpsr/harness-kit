// @ts-check
// Documentation contract tests: the plugin's skill, reference docs and manifests must agree with the code.
// Why: these markdown files are the instructions Claude follows to build every harness. A broken example blueprint,
// a dangling reference path or mismatched manifests would silently degrade every generated harness.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { parseFrontmatter } from '../scripts/lib/frontmatter.mjs';
import { validateBlueprint } from '../scripts/lib/blueprint.mjs';
import { loadRecipes } from '../scripts/lib/recipes.mjs';
import { computePlan } from '../scripts/lib/plan.mjs';
import { SKILL_DESCRIPTION_MAX, SKILL_BODY_WARN_LINES } from '../scripts/lib/constants.mjs';
import { makeTempProject, removeTempProject } from './helpers.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const recipes = loadRecipes(join(ROOT, 'recipes'));

/** @param {string} rel @returns {string} */
const read = (rel) => readFileSync(join(ROOT, rel), 'utf8');
/** @param {string} rel @returns {Record<string, unknown>} */
const readJson = (rel) => JSON.parse(read(rel));

const REFERENCE_DOCS = [
  'role-design', 'blueprint-schema', 'writing-agents', 'writing-skills', 'hook-selection', 'usage-guide', 'codebase-analysis', 'templates',
];
const ANALYST_AGENT = 'agents/codebase-analyst.md';
// Hangul syllables and jamo. Docs are English; Korean is allowed only for trigger phrases in the skill description.
const HANGUL = /[ᄀ-ᇿ㄰-㆏가-힯]/;

/** Extracts the single ```json block of blueprint-schema.md. @returns {unknown} */
function exampleBlueprint() {
  const md = read('references/blueprint-schema.md');
  const blocks = md.match(/```json\n/g) ?? [];
  assert.equal(blocks.length, 1, 'blueprint-schema.md must contain exactly one ```json block');
  const m = md.match(/```json\n([\s\S]*?)\n```/);
  assert.ok(m, 'the ```json block must be closed');
  return JSON.parse(m[1]);
}

test('the example blueprint in blueprint-schema.md has no errors', () => {
  const issues = validateBlueprint(exampleBlueprint(), { recipes });
  assert.deepEqual(issues.filter((i) => i.level === 'error'), []);
  // An example Claude copies from should not teach anything the validator warns about either.
  assert.deepEqual(issues.filter((i) => i.level === 'warning'), []);
});

test('the example blueprint plans cleanly in an empty project (installable as written)', () => {
  const dir = makeTempProject({});
  const home = makeTempProject({});
  try {
    const plan = computePlan(dir, exampleBlueprint(), { recipes, homeDir: home, now: '2026-12-09T00:00:00Z', kitVersion: '0.1.0' });
    // The only issues are the expected Bash notices: the implementer and the tester need Bash to build and run tests.
    assert.deepEqual(
      plan.issues.map((i) => `${i.level} ${i.code} ${i.path}`).sort(),
      ['implementer', 'tester'].map((id) => `warning AGENT_TOOL_BASH .claude/agents/feature-${id}.md`),
    );
    assert.equal(plan.ok, true);
    assert.ok(plan.entries.every((e) => e.status === 'new'));
  } finally {
    removeTempProject(dir);
    removeTempProject(home);
  }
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
  for (const phrase of ['build me an agent team', 'set up a harness team', '하네스 만들어줘', '하네스 팀 구성해줘', '에이전트 팀 구성해줘']) {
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
  assert.ok(read('README.md').includes('Node.js 18.3 or later'));
});

test('the CLI messages SKILL.md tells Claude to react to are the ones the code actually emits', () => {
  const { body } = parseFrontmatter(read('skills/new/SKILL.md'));
  // Why: the skill branches on these exact strings (rewrite a broken draft; relay by-hand settings entries).
  // If the code's wording changes, the skill would silently take the wrong branch.
  const contracts = [
    { text: 'Blueprint file is not valid JSON', source: 'scripts/kit.mjs' },
    { text: 'Add these entries by hand instead', source: 'scripts/lib/settings.mjs' },
    { text: 'APPROVAL_MISMATCH', source: 'scripts/kit.mjs' },
    { text: 'Everything was rolled back.', source: 'scripts/kit.mjs' },
    { text: 'Nothing was written.', source: 'scripts/kit.mjs' },
    { text: 'WARNING: Rollback incomplete.', source: 'scripts/kit.mjs' },
    { text: 'APPLY_WRITE_FAILED', source: 'scripts/lib/apply.mjs' },
    { text: 'APPLY_DRAFT_KEPT', source: 'scripts/lib/apply.mjs' },
    { text: 'NAME_COLLISION', source: 'scripts/lib/plan.mjs' },
    { text: 'byte-order mark', source: 'scripts/lib/plan.mjs' },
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
  // `conventions` is supported now; only `links` and `sharedSkills` remain unsupported.
  const schema = read('references/blueprint-schema.md');
  assert.doesNotMatch(schema, /`conventions`[^\n]*NOT_SUPPORTED_YET/);
  assert.match(schema, /`links`, `sharedSkills`[^\n]*NOT_SUPPORTED_YET/);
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
  assert.equal(HANGUL.test(body), false, 'check SKILL.md body contains Korean text');
});

test('the check skill runs only the read-only validate command and changes no files', () => {
  const { body } = parseFrontmatter(read(CHECK_SKILL));
  assert.ok(body.includes(CHECK_COMMAND), 'the validate command must be given exactly');
  // Every kit.mjs invocation in the body is that one form, so no other command (apply, plan, ...) can be run.
  const invocations = [...body.matchAll(/kit\.mjs"[^\n`]*/g)].map((m) => m[0]);
  assert.ok(invocations.length > 0);
  for (const call of invocations) assert.equal(call, 'kit.mjs" validate --project "<project-root>" --json');
  assert.ok(body.includes('Never run `apply`'), 'the skill must forbid apply');
  assert.ok(body.includes('Do not create, edit or delete any file'), 'the skill must forbid changing files');
  assert.ok(body.includes('Do not read `.env`-family files'), 'the skill must forbid reading .env files');
  assert.ok(body.includes('/harness-kit:new'), 'the skill must point to rebuilding under a new name');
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

test('both READMEs list every hook recipe in a table, and no other id', () => {
  // Why: the READMEs tell users which automatic rules a harness can have. A recipe added or removed in recipes/ must
  // show up in both languages, and the README must not promise a hook that does not exist.
  const folders = readdirSync(join(ROOT, 'recipes'), { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name).sort();
  for (const file of READMES) {
    const ids = [...read(file).matchAll(/^\| `([a-z0-9-]+)` \|/gm)].map((m) => m[1]);
    assert.deepEqual([...ids].sort(), folders, `${file}: recipe table`);
  }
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
  assert.equal(en.fences[0], 'set up a harness team\n# or\nset up an agent team');
  assert.equal(ko.fences[0], '하네스 팀 구성해줘\n# or\n에이전트 팀 구성해줘');
  const newDescription = String(parseFrontmatter(read('skills/new/SKILL.md')).data.description);
  const checkDescription = String(parseFrontmatter(read(CHECK_SKILL)).data.description);
  for (const phrase of ['set up a harness team', 'set up an agent team', '하네스 팀 구성해줘', '에이전트 팀 구성해줘']) {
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
    for (const text of ['/harness-kit:check', '/change-review', 'codebase-analyst', '`scan`', '<name>-conventions', 'agents/', 'templates/', '.claude/hooks/harness-kit/']) {
      assert.ok(md.includes(text), `${file} must mention ${text}`);
    }
  }
  // Only design/planning harnesses and editing an installed harness are still planned.
  const plannedEn = read('README.md').split('\n').filter((l) => /planned|not yet/i.test(l));
  for (const line of plannedEn) assert.doesNotMatch(line, /analysis|recipe|template|conventions|check/i, `README.md: ${line}`);
  const plannedKo = read('README.ko.md').split('\n').filter((l) => /예정|아직 지원/.test(l));
  for (const line of plannedKo) assert.doesNotMatch(line, /분석|레시피|템플릿|컨벤션|점검/, `README.ko.md: ${line}`);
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
  assert.equal(entry.version, plugin.version);
  assert.equal(entry.source, './');
  // kit.mjs reads its version from plugin.json for the install records, so package.json must not drift from it.
  assert.equal(plugin.version, pkg.version);
  assert.deepEqual(plugin.author, { name: 'harness-kit contributors' });
  assert.deepEqual(market.owner, { name: 'harness-kit contributors' });
  // The license is decided by the user in phase 5; shipping a guessed one would be wrong.
  assert.equal('license' in plugin, false);
});

test('the docs set no limit on the role count, the hook count or design questions', () => {
  // Why: the user decided a team may have as many roles and hooks as the work needs, and design questions have no count or round limit.
  const limits = /BP_ROLES_(MANY|TOO_MANY)|BP_HOOKS_TOO_MANY|3-5 (roles|role agents|steps)|roles \(3-5\)|at most 3 (multiple-choice )?questions|3 design questions|3-hook|more than 3 hooks|at most 3 per harness/i;
  const files = ['skills/new/SKILL.md', ...REFERENCE_DOCS.map((name) => `references/${name}.md`), ANALYST_AGENT, 'README.md'];
  for (const file of files) {
    assert.doesNotMatch(read(file), limits, file);
  }
  assert.doesNotMatch(read('README.ko.md'), /3~5개|3개까지/, 'README.ko.md');
});

test('plugin docs are English (Korean only in the skill trigger phrases)', () => {
  const { body } = parseFrontmatter(read('skills/new/SKILL.md'));
  assert.equal(HANGUL.test(body), false, 'SKILL.md body contains Korean text');
  for (const name of REFERENCE_DOCS) {
    assert.equal(HANGUL.test(read(`references/${name}.md`)), false, `references/${name}.md contains Korean text`);
  }
  assert.equal(HANGUL.test(read('README.md')), false, 'README.md contains Korean text');
  for (const file of readdirSync(join(ROOT, 'templates'))) {
    assert.equal(HANGUL.test(read(`templates/${file}`)), false, `templates/${file} contains Korean text`);
  }
});

// --- Final-review regressions ---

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
