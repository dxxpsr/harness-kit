// @ts-check
// Shared test helpers: create and delete temporary project folders, load stand-in command recipes, and write stand-in
// formatter and linter programs for the hook script tests.
// Why: each test must run independently on the real file system so tests do not interfere with each other.
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, chmodSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadRecipes } from '../scripts/lib/recipes.mjs';

/** @typedef {import('../scripts/lib/types.mjs').Recipe} Recipe */
/** @typedef {import('../scripts/lib/types.mjs').Tooling} Tooling */

/**
 * Every temporary folder the helpers created in this test process and that is not removed yet.
 * Why: some tests never reach removeTempProject (a test that fails first, or one that keeps its folder to the end), and
 * their folders piled up in the system temp folder, about 180 per `npm test` (26,000 by 2026-12-12). Whatever is left
 * when the process exits is removed then; `node --test` runs each test file in its own process.
 * @type {Set<string>}
 */
const tempDirsLeft = new Set();
let exitCleanupRegistered = false;

/**
 * Creates an empty temporary folder whose name starts with `prefix`, and returns its absolute path. It is removed when
 * the test process exits at the latest; removeTempProject removes it earlier.
 * @param {string} [prefix]
 * @returns {string}
 */
export function makeTempDir(prefix = 'harness-kit-') {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirsLeft.add(dir);
  if (!exitCleanupRegistered) {
    exitCleanupRegistered = true;
    // An 'exit' listener runs synchronously, so only synchronous removal works here. A run killed by a signal skips it.
    process.on('exit', () => {
      for (const left of tempDirsLeft) {
        try {
          rmSync(left, { recursive: true, force: true });
        } catch {
          // Best effort: a folder that cannot be removed must not turn a passing run into a failure.
        }
      }
    });
  }
  return dir;
}

/**
 * Creates files in a temporary folder and returns its absolute path.
 * @param {Record<string, string>} files relative path -> file content
 * @returns {string} Absolute path of the temporary folder
 */
export function makeTempProject(files) {
  const dir = makeTempDir('harness-kit-');
  for (const [rel, content] of Object.entries(files)) {
    const target = join(dir, rel);
    // Create the parent folder first so nested paths (e.g. .claude/agents/a.md) work too.
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, content, 'utf8');
  }
  return dir;
}

/**
 * Deletes the whole temporary folder. No error if it is already gone.
 * @param {string} dir
 * @returns {void}
 */
export function removeTempProject(dir) {
  rmSync(dir, { recursive: true, force: true });
  tempDirsLeft.delete(dir);
}

/**
 * Reads a file inside the temporary folder as a UTF-8 string.
 * @param {string} dir
 * @param {string} rel
 * @returns {string}
 */
export function readText(dir, rel) {
  return readFileSync(join(dir, rel), 'utf8');
}

/**
 * Reads `fixtures/feature-conventions.blueprint.json` (the feature fixture plus conventions) fresh each time, so tests
 * do not share objects.
 * @returns {import('../scripts/lib/types.mjs').Blueprint}
 */
export function loadConventionsBlueprint() {
  return JSON.parse(readFileSync(fileURLToPath(new URL('./fixtures/feature-conventions.blueprint.json', import.meta.url)), 'utf8'));
}

/**
 * Reads `fixtures/blog-plan.blueprint.json` (a planning blueprint: interview, outputsDir, handoff as the last step, no
 * links) fresh each time, so tests do not share objects.
 * @returns {import('../scripts/lib/types.mjs').Blueprint}
 */
export function loadPlanningBlueprint() {
  return JSON.parse(readFileSync(fileURLToPath(new URL('./fixtures/blog-plan.blueprint.json', import.meta.url)), 'utf8'));
}

/**
 * A linked pair, fresh each call: `[planning, execution]`. The planning blueprint is `fixtures/blog-plan.blueprint.json`
 * plus `links: { feeds: ["blog"] }` (the standalone fixture stays unlinked, so it still plans alone); the execution
 * blueprint is `fixtures/blog.blueprint.json` (`links: { planFrom: "blog-plan" }`).
 * @returns {[import('../scripts/lib/types.mjs').Blueprint, import('../scripts/lib/types.mjs').Blueprint]}
 */
export function loadBlogPair() {
  const planning = loadPlanningBlueprint();
  planning.links = { feeds: ['blog'] };
  const execution = JSON.parse(readFileSync(fileURLToPath(new URL('./fixtures/blog.blueprint.json', import.meta.url)), 'utf8'));
  return [planning, execution];
}

/**
 * The project files the conventions fixture cites as evidence. A temporary project made from them plans cleanly;
 * without one of them the evidence of a rule is missing.
 * @type {Record<string, string>}
 */
export const CONVENTIONS_PROJECT_FILES = {
  'src/server.js': "import { listUsers } from './users.js';\n\nexport const routes = { 'GET /users': listUsers };\n",
  'src/users.js': "import { ok } from './lib/http.js';\n\nexport function listUsers() {\n  return ok([]);\n}\n",
  'src/lib/http.js': 'export const ok = (body) => ({ status: 200, body });\n',
  'tests/users.test.js': "import { test } from 'node:test';\n\ntest('lists users', () => {});\n",
};

/**
 * Tooling with nothing detected. Tests spread it and fill in the lists they need.
 * @type {Tooling}
 */
export const NO_TOOLING = { languages: [], packageManager: null, lockfiles: [], formatters: [], linters: [], migrationDirs: [] };

/**
 * A fake command recipe whose single parameter must be one of `choices` and a detected tool of the given kind.
 * @param {string} id
 * @param {string} param
 * @param {string[]} choices
 * @param {'formatters' | 'linters'} detected
 * @returns {Record<string, unknown>}
 */
const fakeCommandRecipe = (id, param, choices, detected) => ({
  id,
  title: `Fake ${param}`,
  summary: `Runs the project's ${param} on written files (test stand-in).`,
  event: 'PostToolUse',
  matcher: 'Write|Edit',
  type: 'command',
  scopes: ['role', 'entry'],
  runtime: 'node',
  script: 'script.mjs',
  argFlags: { [param]: `--${param}` },
  params: { [param]: { type: 'string[]', required: true, maxItems: 1, choices, detected } },
});

/**
 * The real recipes plus two fake command recipes: `fake-format` (param `formatter`, detected formatters) and `fake-lint`
 * (param `linter`, detected linters).
 * Why: the harness hook recipes arrive in a later task, so the shared-script machinery is tested with stand-ins built the
 * same way. The temporary recipes folder is removed right after loading (each script source is kept in memory).
 * @returns {Map<string, Recipe>}
 */
export function loadRecipesWithFakes() {
  const real = loadRecipes(fileURLToPath(new URL('../recipes', import.meta.url)));
  const dir = makeTempProject({
    'fake-format/recipe.json': JSON.stringify(fakeCommandRecipe('fake-format', 'formatter', ['prettier', 'biome', 'black'], 'formatters')),
    'fake-format/script.mjs': '// Fake format hook script (test stand-in).\nprocess.exit(0);\n',
    'fake-lint/recipe.json': JSON.stringify(fakeCommandRecipe('fake-lint', 'linter', ['eslint', 'biome', 'ruff'], 'linters')),
    'fake-lint/script.mjs': '// Fake lint hook script (test stand-in).\nprocess.exit(0);\n',
  });
  try {
    return new Map([...real, ...loadRecipes(dir)]);
  } finally {
    removeTempProject(dir);
  }
}

/**
 * Writes an executable stand-in for a formatter or linter program at `file` (absolute). Every run appends one JSON line
 * `{ tool, args, cwd }` to `logFile`. The file it works on is its last argument. As a formatter it rewrites that file to
 * `formatted by <tool>\n`, or exits 2 with an error on stderr when the file contains FORMAT_CRASH. As a linter
 * (`lint: true`) it exits 1 with a one-line report on stdout when the file contains LINT_ERROR, and 2 with an error on
 * stderr when it contains LINT_CRASH; otherwise it exits 0 with no output.
 * Why: the hook scripts must be tested against real child processes, but the real tools are not installed everywhere.
 * @param {string} file
 * @param {string} tool Name written to the log
 * @param {string} logFile Absolute path of the log
 * @param {{ lint?: boolean }} [options]
 * @returns {void}
 */
export function writeFakeTool(file, tool, logFile, { lint = false } = {}) {
  const source = `#!/usr/bin/env node
const fs = require('fs');
const args = process.argv.slice(2);
fs.appendFileSync(${JSON.stringify(logFile)}, JSON.stringify({ tool: ${JSON.stringify(tool)}, args, cwd: process.cwd() }) + '\\n');
const target = args[args.length - 1];
const text = fs.readFileSync(target, 'utf8');
if (${lint}) {
  if (text.includes('LINT_ERROR')) { process.stdout.write(target + ':1:1: error fake-rule LINT_ERROR found\\n'); process.exit(1); }
  if (text.includes('LINT_CRASH')) { process.stderr.write('fake config error\\n'); process.exit(2); }
} else {
  if (text.includes('FORMAT_CRASH')) { process.stderr.write('fake syntax error\\n'); process.exit(2); }
  fs.writeFileSync(target, 'formatted by ${tool}\\n');
}
`;
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, source, 'utf8');
  chmodSync(file, 0o755);
}

/**
 * Creates a temporary folder whose only entry is a `node` link to the running Node binary, for a PATH that finds Node
 * and nothing else. Why: the stand-ins start with `#!/usr/bin/env node`, and the machine's real PATH may hold real
 * formatters (for example `gofmt` next to `node` in /usr/bin) that would hide a "missing program" case.
 * Remove it with removeTempProject.
 * @returns {string}
 */
export function makeNodeOnlyPathDir() {
  const dir = makeTempDir('harness-kit-node-');
  symlinkSync(process.execPath, join(dir, 'node'));
  return dir;
}

/**
 * Reads the stand-in log written by writeFakeTool: one entry per run, or [] when nothing ran.
 * @param {string} logFile
 * @returns {Array<{ tool: string, args: string[], cwd: string }>}
 */
export function readFakeToolLog(logFile) {
  let text;
  try {
    text = readFileSync(logFile, 'utf8');
  } catch {
    return [];
  }
  return text.split('\n').filter((line) => line !== '').map((line) => JSON.parse(line));
}

/**
 * Reads `fixtures/feature.blueprint.json` (an execution blueprint with four roles, one output-check hook and the .env
 * protection) fresh each time, so tests do not share objects.
 * @returns {import('../scripts/lib/types.mjs').Blueprint}
 */
export function loadFeatureBlueprint() {
  return JSON.parse(readFileSync(fileURLToPath(new URL('./fixtures/feature.blueprint.json', import.meta.url)), 'utf8'));
}

/**
 * A copy of the blueprint with one more role: a build step right before the verification step (its agent writes
 * `<id>.md` from the output before it), the later steps renumbered. Why a helper: adding a role is the most common edit,
 * and every edit test needs a valid one.
 * @param {import('../scripts/lib/types.mjs').Blueprint} bp an execution blueprint
 * @param {string} id
 * @returns {import('../scripts/lib/types.mjs').Blueprint}
 */
export function withRole(bp, id) {
  const copy = structuredClone(bp);
  copy.roles.push({
    id, title: 'Documenter',
    description: `Writes the user documentation for the change. Use it as the ${id} step after the review.`,
    responsibility: `Writing the documentation (${id}.md)`,
    tools: ['Read', 'Write'],
    body: `# ${id}\n\nRead the earlier outputs and write the user documentation.\n`,
    playbook: { description: `Procedure for the ${id} step. Follow it when writing the documentation.`, body: `# ${id} procedure\n\n1. Write ${id}.md.\n` },
  });
  const at = copy.flow.findIndex((f) => f.stage === 'verify');
  const before = copy.flow[at - 1];
  copy.flow.splice(at, 0, { step: at + 1, role: id, stage: 'build', input: before.output, output: `${id}.md` });
  copy.flow = copy.flow.map((f, i) => ({ ...f, step: i + 1 }));
  return copy;
}

/**
 * A copy of the blueprint without one role: its flow step (the steps renumbered), its hooks and its conventions link
 * are removed too, so the copy still validates.
 * @param {import('../scripts/lib/types.mjs').Blueprint} bp
 * @param {string} id
 * @returns {import('../scripts/lib/types.mjs').Blueprint}
 */
export function withoutRole(bp, id) {
  const copy = structuredClone(bp);
  copy.roles = copy.roles.filter((r) => r.id !== id);
  copy.flow = copy.flow.filter((f) => f.role !== id).map((f, i) => ({ ...f, step: i + 1 }));
  copy.hooks = copy.hooks.filter((h) => h.scope !== `role:${id}`);
  if (copy.conventions) copy.conventions.roles = copy.conventions.roles.filter((r) => r !== id);
  return copy;
}
