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

const REFERENCE_DOCS = ['role-design', 'blueprint-schema', 'writing-agents', 'writing-skills', 'hook-selection', 'usage-guide'];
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
  // Each phase-1 reference doc must actually be wired into the procedure, not just exist on disk.
  for (const name of REFERENCE_DOCS) assert.ok(referenced.has(name), `SKILL.md does not refer to references/${name}.md`);
  for (const name of referenced) {
    assert.ok(existsSync(join(ROOT, 'references', `${name}.md`)), `references/${name}.md is referenced but missing`);
  }
});

test('SKILL.md drives kit.mjs through the plugin root with an explicit project and approval code', () => {
  const { body } = parseFrontmatter(read('skills/new/SKILL.md'));
  assert.ok(body.includes('node "${CLAUDE_PLUGIN_ROOT}/scripts/kit.mjs"'), 'kit.mjs must be invoked via ${CLAUDE_PLUGIN_ROOT}');
  for (const command of ['status', 'plan', 'apply']) {
    assert.match(body, new RegExp(`kit\\.mjs" ${command} [^\\n]*--project "`), `the ${command} command must pass --project`);
  }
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
  ];
  for (const { text, source } of contracts) {
    assert.ok(body.includes(text), `SKILL.md must mention: ${text}`);
    assert.ok(read(source).includes(text), `${source} no longer emits: ${text}`);
  }
});

test('hook-selection.md documents every available recipe', () => {
  const md = read('references/hook-selection.md');
  assert.ok(recipes.size > 0);
  for (const id of recipes.keys()) assert.ok(md.includes(`\`${id}\``), `hook-selection.md does not mention the recipe ${id}`);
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
  for (const file of ['skills/new/SKILL.md', 'references/role-design.md', 'references/blueprint-schema.md', 'references/hook-selection.md', 'README.md']) {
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
