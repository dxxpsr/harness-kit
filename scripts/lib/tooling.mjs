// @ts-check
// Tooling detection: the languages, package manager, formatters, linters and migration folders of a project.
// Why: hook recipes (auto-format, lint-feedback) may only run a tool the project really uses, and the analysis step needs
// the same facts, so both `status` and `scan` report this one object.
// Safety: only fixed names at the project root are checked, and only package.json and pyproject.toml are opened. Env and key
// files are never opened. A malformed or unreadable file gives empty results instead of an error.
import path from 'node:path';
import { defaultIo, readTextOrNull } from './fsutil.mjs';

/** @typedef {import('./types.mjs').Io} Io */
/** @typedef {import('./types.mjs').Tooling} Tooling */

// Lockfiles and the package manager each one belongs to. The order matters: when a project has several lockfiles
// (a JavaScript front end next to a Python back end, or a stray one), the first match names the package manager, so the
// answer is always the same for the same files.
/** @type {ReadonlyArray<{ file: string, manager: string }>} */
const LOCKFILE_MANAGERS = [
  { file: 'package-lock.json', manager: 'npm' },
  { file: 'npm-shrinkwrap.json', manager: 'npm' },
  { file: 'yarn.lock', manager: 'yarn' },
  { file: 'pnpm-lock.yaml', manager: 'pnpm' },
  { file: 'bun.lockb', manager: 'bun' },
  { file: 'bun.lock', manager: 'bun' },
  { file: 'poetry.lock', manager: 'poetry' },
  { file: 'uv.lock', manager: 'uv' },
  { file: 'Pipfile.lock', manager: 'pipenv' },
  { file: 'Cargo.lock', manager: 'cargo' },
  { file: 'go.sum', manager: 'go' },
  { file: 'Gemfile.lock', manager: 'bundler' },
  { file: 'composer.lock', manager: 'composer' },
];

// Lockfile names. `scan` leaves them out of the candidate list at any depth: they are generated and say nothing about style.
export const LOCKFILES = LOCKFILE_MANAGERS.map((l) => l.file);

// A language is reported when any of its manifest or config files exists at the root. A TypeScript project also has a
// package.json, so it reports both `javascript` and `typescript`.
/** @type {ReadonlyArray<{ language: string, files: string[] }>} */
const LANGUAGE_FILES = [
  { language: 'javascript', files: ['package.json'] },
  { language: 'typescript', files: ['tsconfig.json'] },
  { language: 'python', files: ['pyproject.toml', 'setup.py', 'setup.cfg', 'requirements.txt', 'Pipfile'] },
  { language: 'go', files: ['go.mod'] },
  { language: 'rust', files: ['Cargo.toml'] },
  { language: 'ruby', files: ['Gemfile'] },
  { language: 'php', files: ['composer.json'] },
  { language: 'java', files: ['pom.xml', 'build.gradle', 'build.gradle.kts'] },
];

// Folders that hold database migrations. Edits there are risky, so `protect-paths` is suggested for them.
const MIGRATION_DIRS = ['migrations', 'db/migrate', 'prisma/migrations', 'alembic/versions', 'supabase/migrations', 'src/migrations'];

// package.json fields whose package names count as "the project uses this tool". peerDependencies are left out on purpose:
// a plugin package lists the tool there without running it on its own code.
const DEPENDENCY_FIELDS = ['dependencies', 'devDependencies'];

/** @param {unknown} v @returns {v is Record<string, unknown>} */
const isObject = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);

/**
 * Whether `rel` under projectDir exists as the given kind. Missing or unreadable counts as absent.
 * @param {string} projectDir
 * @param {string} rel
 * @param {'file' | 'dir'} kind
 * @param {Io} io
 * @returns {boolean}
 */
function existsAs(projectDir, rel, kind, io) {
  try {
    const st = io.statSync(path.join(projectDir, rel));
    return kind === 'file' ? st.isFile() : st.isDirectory();
  } catch {
    return false;
  }
}

/**
 * Entry names at the project root, sorted. An unreadable root gives an empty list.
 * @param {string} projectDir
 * @param {Io} io
 * @returns {string[]}
 */
function listRootNames(projectDir, io) {
  try {
    return io.readdirSync(projectDir).map(String).sort();
  } catch {
    return [];
  }
}

/**
 * The top-level field names and the dependency names of package.json.
 * A missing, unreadable or malformed package.json gives empty sets, so detection falls back to config files only.
 * @param {string} projectDir
 * @param {Io} io
 * @returns {{ fields: Set<string>, dependencies: Set<string> }}
 */
function readPackageFacts(projectDir, io) {
  /** @type {{ fields: Set<string>, dependencies: Set<string> }} */
  const facts = { fields: new Set(), dependencies: new Set() };
  const text = readTextOrNull(path.join(projectDir, 'package.json'), io);
  if (typeof text !== 'string') return facts;
  /** @type {unknown} */
  let pkg;
  try {
    pkg = JSON.parse(text);
  } catch {
    return facts;
  }
  if (!isObject(pkg)) return facts;
  for (const key of Object.keys(pkg)) facts.fields.add(key);
  for (const field of DEPENDENCY_FIELDS) {
    const deps = pkg[field];
    if (isObject(deps)) for (const name of Object.keys(deps)) facts.dependencies.add(name);
  }
  return facts;
}

/**
 * Whether a TOML text has a table header for `table` or one of its sub-tables (`[tool.ruff]`, `[tool.ruff.lint]`).
 * Why a line match instead of a TOML parser: no packages are allowed, and a header line is all detection needs. A
 * commented-out header (`# [tool.black]`) does not start with `[`, and `[tool.ruffle]` is not `[tool.ruff`.
 * @param {string} text
 * @param {string} table dotted name, e.g. `tool.ruff`
 * @returns {boolean}
 */
function hasTomlTable(text, table) {
  const name = table.replace(/\./g, '\\.');
  return new RegExp(`^[ \\t]*\\[[ \\t]*${name}[ \\t]*[\\].]`, 'm').test(text);
}

/**
 * Detects the project's tooling from fixed names at the project root. Every list is sorted, so the result is stable.
 * Never throws: unreadable folders and malformed files give empty lists or null.
 * @param {string} projectDir
 * @param {Io} [io]
 * @returns {Tooling}
 */
export function detectTooling(projectDir, io = defaultIo) {
  const rootNames = listRootNames(projectDir, io);
  const hasFile = (/** @type {string} */ name) => existsAs(projectDir, name, 'file', io);
  // Prefix rules (`.prettierrc*`, `eslint.config.*`) need the folder listing; the stat keeps a folder of that name out.
  const hasFileStartingWith = (/** @type {string} */ prefix) => rootNames.some((n) => n.startsWith(prefix) && hasFile(n));

  const pkg = readPackageFacts(projectDir, io);
  const pyprojectText = hasFile('pyproject.toml') ? readTextOrNull(path.join(projectDir, 'pyproject.toml'), io) : null;
  const pyproject = typeof pyprojectText === 'string' ? pyprojectText : '';

  /** @type {Set<string>} */
  const formatters = new Set();
  /** @type {Set<string>} */
  const linters = new Set();

  if (hasFileStartingWith('.prettierrc') || hasFileStartingWith('prettier.config.')
    || pkg.fields.has('prettier') || pkg.dependencies.has('prettier')) {
    formatters.add('prettier');
  }
  // Biome and Ruff are both a formatter and a linter, so one signal adds them to both lists.
  if (hasFile('biome.json') || hasFile('biome.jsonc') || pkg.dependencies.has('@biomejs/biome')) {
    formatters.add('biome');
    linters.add('biome');
  }
  if (hasTomlTable(pyproject, 'tool.black')) formatters.add('black');
  if (hasFile('ruff.toml') || hasFile('.ruff.toml') || hasTomlTable(pyproject, 'tool.ruff')) {
    formatters.add('ruff');
    linters.add('ruff');
  }
  // Go and Rust ship their formatter with the toolchain, so the manifest alone is enough.
  if (hasFile('go.mod')) formatters.add('gofmt');
  if (hasFile('Cargo.toml')) formatters.add('rustfmt');
  if (hasFileStartingWith('eslint.config.') || hasFileStartingWith('.eslintrc')
    || pkg.fields.has('eslintConfig') || pkg.dependencies.has('eslint')) {
    linters.add('eslint');
  }

  const lockfiles = LOCKFILES.filter(hasFile);
  const manager = LOCKFILE_MANAGERS.find((l) => lockfiles.includes(l.file));

  return {
    languages: LANGUAGE_FILES.filter((l) => l.files.some(hasFile)).map((l) => l.language).sort(),
    packageManager: manager ? manager.manager : null,
    lockfiles: [...lockfiles].sort(),
    formatters: [...formatters].sort(),
    linters: [...linters].sort(),
    migrationDirs: MIGRATION_DIRS.filter((d) => existsAs(projectDir, d, 'dir', io)).sort(),
  };
}
