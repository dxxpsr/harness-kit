#!/usr/bin/env node
// Spec-driven helper of a harness-kit execution harness. harness-kit installs this file unchanged next to the harness's
// method skill (`.claude/skills/<name>-sdd/sdd.mjs`); the leader and the agents run it from the project root.
// Node.js 18.3 or later, built-in modules only, so it works in any project without an install.
//
//   node sdd.mjs freeze <file.sha> <file>...    record sha256 hashes of files (sha256sum format)
//   node sdd.mjs check <file.sha>               report frozen files that changed or are missing (exit 1)
//   node sdd.mjs coverage <spec.md> <task>      acceptance criteria <-> acceptance tests (exit 1 on a problem)
//   node sdd.mjs run -- <command> [args...]     run a test command, one run at a time in this project (a lock)
//   node sdd.mjs verify "<command>"...          run verification commands under the same lock, then a summary
//   node sdd.mjs docs [--work <dir>] <file>...  check that docs hold no process details (exit 1 on a finding); in a file
//                                               git tracks, only the lines added since the last commit
//   node sdd.mjs clean --task <task> [--work <dir>] [<file>...]
//                                               check that the code and tests the task changed hold no process details
//                                               (exit 1 on a finding); without files, every code file git sees changed
//
// Exit codes: 0 fine, 1 a problem was found (or a command failed), 2 wrong usage or unreadable input, 3 the test lock
// could not be taken in time.
import { createHash } from 'node:crypto';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, extname, join, relative, resolve, sep } from 'node:path';

const USAGE = [
  'Usage:',
  '  node sdd.mjs freeze <file.sha> <file>...',
  '  node sdd.mjs check <file.sha>',
  '  node sdd.mjs coverage <spec.md> <task>',
  '  node sdd.mjs run -- <command> [args...]',
  '  node sdd.mjs verify "<command>" ["<command>"...]',
  '  node sdd.mjs docs [--work <dir>] <file>...',
  '  node sdd.mjs clean --task <task> [--work <dir>] [<file>...]',
].join('\n');

/**
 * Prints a message to stderr and exits with the code.
 * @param {number} code
 * @param {string} message
 * @returns {never}
 */
function fail(code, message) {
  process.stderr.write(`${message}\n`);
  process.exit(code);
}

/**
 * The project root: the git top level when there is one, else the current folder.
 * @returns {string}
 */
function projectRoot() {
  try {
    return execFileSync('git', ['rev-parse', '--show-toplevel'], { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim() || process.cwd();
  } catch {
    return process.cwd();
  }
}

/**
 * Path as shown in messages: relative to the current folder, with forward slashes.
 * @param {string} p
 * @returns {string}
 */
const shown = (p) => relative(process.cwd(), p).split(sep).join('/') || '.';

// ---------------------------------------------------------------------------------------------------------------------
// freeze / check

/**
 * @param {string} file
 * @returns {string} sha256 hex of the file's bytes
 */
const hashFile = (file) => createHash('sha256').update(readFileSync(file)).digest('hex');

/**
 * Writes `<hash>  <path>` for each file, the format `sha256sum -c` also reads.
 * @param {string[]} args
 */
function freeze(args) {
  const [out, ...files] = args;
  if (!out || files.length === 0) fail(2, `freeze needs the .sha file to write and at least one file.\n${USAGE}`);
  const lines = [];
  for (const f of files) {
    if (!existsSync(f) || !statSync(f).isFile()) fail(2, `Cannot freeze ${f}: no such file.`);
    lines.push(`${hashFile(f)}  ${f.split(sep).join('/')}`);
  }
  mkdirSync(dirname(resolve(out)), { recursive: true });
  writeFileSync(out, `${lines.join('\n')}\n`);
  process.stdout.write(`Froze ${files.length} file${files.length === 1 ? '' : 's'} in ${out}:\n${files.map((f) => `  ${f}`).join('\n')}\n`);
}

/**
 * Compares the files listed in a .sha file with their recorded hashes.
 * @param {string[]} args
 */
function check(args) {
  const [shaFile] = args;
  if (!shaFile) fail(2, `check needs the .sha file.\n${USAGE}`);
  if (!existsSync(shaFile)) fail(2, `Cannot read ${shaFile}: no such file.`);
  const entries = readFileSync(shaFile, 'utf8').split(/\r?\n/).filter((l) => l.trim() !== '').map((l) => {
    const m = /^([0-9a-f]{64}) [ *](.+)$/.exec(l);
    if (!m) fail(2, `${shaFile} has a line that is not '<sha256>  <path>': ${l}`);
    return { hash: m[1], path: m[2] };
  });
  const problems = [];
  for (const e of entries) {
    if (!existsSync(e.path)) problems.push(`missing: ${e.path}`);
    else if (hashFile(e.path) !== e.hash) problems.push(`changed: ${e.path}`);
  }
  if (problems.length > 0) {
    process.stdout.write(`Frozen files changed (${problems.length} of ${entries.length}), from ${shaFile}:\n${problems.map((p) => `  ${p}`).join('\n')}\n`);
    process.exit(1);
  }
  process.stdout.write(`All ${entries.length} frozen file${entries.length === 1 ? '' : 's'} of ${shaFile} are unchanged.\n`);
}

// ---------------------------------------------------------------------------------------------------------------------
// coverage

// Source files that can hold tests. Others (images, lockfiles, docs) are never read.
const CODE_EXTENSIONS = new Set([
  '.js', '.mjs', '.cjs', '.jsx', '.ts', '.mts', '.cts', '.tsx', '.vue', '.svelte', '.py', '.go', '.rb', '.java', '.kt',
  '.kts', '.scala', '.rs', '.cs', '.php', '.swift', '.dart', '.ex', '.exs', '.clj', '.lua', '.sh',
]);
// Folders never searched for tests: dependencies, builds, caches, and the harness folders.
const SKIP_DIRS = new Set([
  'node_modules', '.git', '.work', '.claude', 'dist', 'build', 'out', 'coverage', '.next', '.nuxt', '.expo', '.turbo',
  '.cache', 'vendor', 'target', '.venv', 'venv', '__pycache__', '.tox', '.gradle', '.idea', '.vscode',
]);
const MAX_FILE_BYTES = 1024 * 1024;
// Skipped or focused tests in the common frameworks (JavaScript, Python, Go, Ruby, Java).
const SKIPPED = /\b(?:it|test|describe|context|suite)\.(?:skip|only|todo)\s*\(|\bx(?:it|test|describe|context)\s*\(|\bf(?:it|describe)\s*\(|@pytest\.mark\.(?:skip|skipif|xfail)\b|@unittest\.skip|\bpytest\.skip\s*\(|\bt\.Skip(?:Now|f)?\s*\(|@Disabled\b|\bpending\b\s*\(/;

/**
 * The project's files that may hold tests: git's tracked and untracked (not ignored) files, or a walk of the folder when
 * git is not available.
 * @param {string} root
 * @returns {string[]} absolute paths
 */
function candidateFiles(root) {
  /** @type {string[]} */
  let rel = [];
  try {
    const out = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', '-z'], { cwd: root, stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 256 * 1024 * 1024 });
    rel = out.toString().split('\0').filter(Boolean);
  } catch {
    /** @param {string} dir @param {string} prefix */
    const walk = (dir, prefix) => {
      for (const name of readdirSync(dir)) {
        const abs = join(dir, name);
        let st;
        try { st = statSync(abs); } catch { continue; }
        if (st.isDirectory()) { if (!SKIP_DIRS.has(name)) walk(abs, `${prefix}${name}/`); } else rel.push(`${prefix}${name}`);
      }
    };
    walk(root, '');
  }
  return rel
    .filter((r) => !r.split('/').some((part) => SKIP_DIRS.has(part)) && CODE_EXTENSIONS.has(extname(r).toLowerCase()))
    .map((r) => join(root, r));
}

/**
 * The newest version of a spec file: `<name>.md`, `<name>_v2.md`, ... in the same folder.
 * @param {string} specPath
 * @returns {string}
 */
function newestSpec(specPath) {
  const dir = dirname(specPath);
  const stem = basename(specPath, '.md').replace(/_v\d+$/, '');
  if (!existsSync(dir)) fail(2, `Cannot read the spec: the folder ${dir} does not exist.`);
  const versions = readdirSync(dir)
    .map((name) => ({ name, m: new RegExp(`^${stem.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?:_v(\\d+))?\\.md$`).exec(name) }))
    .filter((x) => x.m !== null)
    .sort((a, b) => Number(a.m?.[1] ?? 1) - Number(b.m?.[1] ?? 1));
  if (versions.length === 0) fail(2, `Cannot read the spec: ${specPath} does not exist.`);
  return join(dir, versions[versions.length - 1].name);
}

/**
 * Reads the acceptance criteria table of a spec: `| AC-n | area | criterion | verification |`.
 * @param {string} file
 * @returns {{ automatic: Map<string, string>, manual: Map<string, string>, deleted: Set<string>, unknown: string[] }}
 */
function readCriteria(file) {
  const automatic = new Map();
  const manual = new Map();
  const deleted = new Set();
  const unknown = [];
  for (const line of readFileSync(file, 'utf8').split(/\r?\n/)) {
    const row = /^\|\s*(AC-\d+)\s*\|(.*)\|\s*$/.exec(line);
    if (!row) continue;
    const id = row[1];
    const cells = row[2].split('|').map((c) => c.trim());
    const area = cells[0] ?? '';
    const criterion = cells[1] ?? '';
    const verification = (cells[cells.length - 1] ?? '').toLowerCase();
    if (criterion.toLowerCase().startsWith('(deleted)')) deleted.add(id);
    else if (verification.startsWith('auto:')) automatic.set(id, area);
    else if (verification.startsWith('review:') || verification.startsWith('user:')) manual.set(id, area);
    else unknown.push(id);
  }
  return { automatic, manual, deleted, unknown };
}

/**
 * Checks that every automatic criterion has an acceptance test tagged with the task, and nothing else.
 * @param {string[]} args
 */
function coverage(args) {
  const [specArg, task] = args;
  if (!specArg || !task) fail(2, `coverage needs the spec file and the task name.\n${USAGE}`);
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(task)) fail(2, `The task name '${task}' must be lowercase letters, digits and hyphens.`);
  const spec = newestSpec(resolve(specArg));
  const { automatic, manual, deleted, unknown } = readCriteria(spec);
  if (automatic.size + manual.size + deleted.size + unknown.length === 0) {
    fail(2, `No acceptance criteria table found in ${shown(spec)}. Expected rows such as: | AC-1 | <area> | <criterion> | auto: <kind> |`);
  }
  const tag = `[${task}]`;
  /** @type {Map<string, string[]>} criterion -> files */
  const covered = new Map();
  const problems = unknown.map((id) => `${id}: the verification cell must start with auto:, review: or user:`);
  let tagged = 0;
  for (const file of candidateFiles(projectRoot())) {
    let text;
    try {
      if (statSync(file).size > MAX_FILE_BYTES) continue;
      text = readFileSync(file, 'utf8');
    } catch { continue; }
    if (!text.includes(tag)) continue;
    tagged += 1;
    const rel = shown(file);
    if (SKIPPED.test(text)) problems.push(`skipped or focused test in ${rel}: remove .skip, .only, x/f prefixes or skip marks`);
    for (const m of text.matchAll(/\bAC-(\d+)\b/g)) {
      const id = `AC-${m[1]}`;
      const list = covered.get(id) ?? [];
      if (!list.includes(rel)) list.push(rel);
      covered.set(id, list);
    }
  }
  const byNumber = (/** @type {string} */ a, /** @type {string} */ b) => Number(a.slice(3)) - Number(b.slice(3));
  for (const id of [...automatic.keys()].sort(byNumber)) {
    if (!covered.has(id)) problems.push(`no test: ${id} (${automatic.get(id) || 'no area'}) has no acceptance test tagged ${tag}`);
  }
  for (const id of [...covered.keys()].sort(byNumber)) {
    if (automatic.has(id) || manual.has(id)) continue;
    const why = deleted.has(id) ? 'deleted in the spec' : 'not in the spec';
    problems.push(`unknown criterion: ${id} is ${why}, but ${covered.get(id)?.join(', ')} names it`);
  }
  process.stdout.write(`Task: ${task}   Spec: ${shown(spec)}   Files tagged ${tag}: ${tagged}\n`);
  process.stdout.write(`Automatic criteria with a test: ${[...automatic.keys()].filter((id) => covered.has(id)).length} of ${automatic.size}\n`);
  for (const id of [...automatic.keys()].sort(byNumber)) {
    if (covered.has(id)) process.stdout.write(`  ok  ${id} <- ${covered.get(id)?.join(', ')}\n`);
  }
  if (manual.size > 0) {
    process.stdout.write(`Checked by review or by the user (not by tests): ${[...manual.keys()].sort(byNumber).join(', ')}\n`);
  }
  if (problems.length > 0) {
    process.stdout.write(`\n${problems.length} problem${problems.length === 1 ? '' : 's'}:\n${problems.map((p) => `  x  ${p}`).join('\n')}\n`);
    process.exit(1);
  }
  process.stdout.write('\nCoverage check passed.\n');
}

// ---------------------------------------------------------------------------------------------------------------------
// run / verify (the test lock)

const LOCK_WAIT_SECONDS = Number(process.env.SDD_LOCK_WAIT_SECONDS ?? 1800);
const LOCK_POLL_MS = 2000;

/**
 * Waits without busy-looping (the script is synchronous on purpose: one run at a time).
 * @param {number} ms
 */
const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

/**
 * @param {number} pid
 * @returns {boolean}
 */
function isAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return /** @type {NodeJS.ErrnoException} */ (e).code === 'EPERM';
  }
}

/**
 * Takes the project's test lock (a folder, created atomically), waiting while another live run holds it. A lock whose
 * process is gone is taken over. The lock is released when this process exits.
 * @returns {void}
 */
function takeLock() {
  const lockDir = join(projectRoot(), '.work', '.locks', 'tests');
  const owner = join(lockDir, 'owner.json');
  mkdirSync(dirname(lockDir), { recursive: true });
  const deadline = Date.now() + LOCK_WAIT_SECONDS * 1000;
  let told = false;
  for (;;) {
    try {
      mkdirSync(lockDir);
      writeFileSync(owner, JSON.stringify({ pid: process.pid, startedAt: new Date().toISOString() }));
      process.on('exit', () => { try { rmSync(lockDir, { recursive: true, force: true }); } catch { /* already gone */ } });
      return;
    } catch (e) {
      if (/** @type {NodeJS.ErrnoException} */ (e).code !== 'EEXIST') throw e;
    }
    /** @type {{ pid?: number, startedAt?: string }} */
    let holder = {};
    try { holder = JSON.parse(readFileSync(owner, 'utf8')); } catch { /* being written, or left half-written */ }
    if (typeof holder.pid === 'number' && !isAlive(holder.pid)) {
      rmSync(lockDir, { recursive: true, force: true });
      continue;
    }
    if (Date.now() >= deadline) {
      fail(3, `Another test run still holds the lock after ${Math.round(LOCK_WAIT_SECONDS / 60)} minutes (pid ${holder.pid ?? 'unknown'}, since ${holder.startedAt ?? 'unknown'}). Check whether that run is stuck; do not remove ${shown(lockDir)} while it is running.`);
    }
    if (!told) {
      process.stdout.write(`Another test run holds the lock (pid ${holder.pid ?? 'unknown'}); waiting up to ${Math.round(LOCK_WAIT_SECONDS / 60)} minutes...\n`);
      told = true;
    }
    sleep(LOCK_POLL_MS);
  }
}

/**
 * Refuses watch mode, which never ends and would hold the lock.
 * @param {string[]} words
 */
function refuseWatch(words) {
  if (words.some((w) => /^--watch/.test(w))) fail(2, 'Watch mode never ends and would hold the test lock. Run the tests once instead.');
}

/**
 * Runs one command without a shell (a shell only on Windows, where npm and friends are .cmd launchers).
 * @param {string[]} words the command and its arguments
 * @returns {number} the exit code (1 when the command could not start or was killed)
 */
function runCommand(words) {
  const result = spawnSync(words[0], words.slice(1), { stdio: 'inherit', shell: process.platform === 'win32' });
  if (result.error) {
    process.stderr.write(`Could not run ${words[0]}: ${result.error.message}\n`);
    return 1;
  }
  return typeof result.status === 'number' ? result.status : 1;
}

/**
 * @param {string[]} args
 */
function run(args) {
  const words = args[0] === '--' ? args.slice(1) : args;
  if (words.length === 0) fail(2, `run needs a command.\n${USAGE}`);
  refuseWatch(words);
  takeLock();
  process.exitCode = runCommand(words);
}

/**
 * @param {string[]} args each argument is one whole command, such as "npm run lint"
 */
function verify(args) {
  const commands = args.map((a) => a.trim().split(/\s+/).filter(Boolean)).filter((w) => w.length > 0);
  if (commands.length === 0) fail(2, `verify needs at least one command.\n${USAGE}`);
  commands.forEach(refuseWatch);
  takeLock();
  const results = commands.map((words) => {
    process.stdout.write(`\n== ${words.join(' ')}\n`);
    return { command: words.join(' '), code: runCommand(words) };
  });
  process.stdout.write(`\nVerification summary:\n${results.map((r) => `  ${r.code === 0 ? 'pass' : `FAIL (exit ${r.code})`}  ${r.command}`).join('\n')}\n`);
  process.exitCode = results.every((r) => r.code === 0) ? 0 : 1;
}

// ---------------------------------------------------------------------------------------------------------------------
// docs (result docs)

// Process details that never belong in a result doc: result docs are committed for every teammate, while the task folders
// stay on one machine. Each entry: what was found, why it does not belong, and the pattern. Dates and wording are left
// to the writing rules: a date can be product data, and quotes or history have no fixed form.
const PROCESS_DETAILS = [
  { what: 'a .work/ path', why: 'the process notes are not committed, so a teammate cannot open it', re: /(?:^|[^A-Za-z0-9_.-])\.work\//g },
  { what: 'an acceptance criterion number', why: 'AC numbers belong to one task; state the rule itself', re: /\bAC-\d+\b/g },
  { what: 'a versioned file', why: '_v2 files are revisions inside a task folder', re: /\b[\w-]+_v\d+\.md\b/g },
  { what: 'a step file', why: 'NN_<role>_<name>.md files are process notes', re: /\b\d{2}_[a-z0-9-]+_[a-z0-9-]+\.md\b/g },
  { what: 'the task input file', why: 'it holds the request and the answers of one task', re: /\b00_input(?:\.md)?\b/g },
  { what: 'a plan handoff', why: 'the handoff is a planning note; describe what was built instead', re: /\bhandoff\.md\b/g },
  { what: 'a freeze file', why: 'freezes are a step of the process', re: /\bfreeze_[\w-]*\.sha\b/g },
];

/**
 * The lines of a doc to check, with their line numbers. A file git tracks (a README, an earlier result doc) is checked
 * only on the lines added since the last commit, so text that was there before the task never fails the check; a new
 * file, or any file outside git, is checked whole.
 * @param {string} file
 * @returns {{ lines: Array<{ n: number, text: string }>, onlyAdded: boolean }}
 */
function linesToCheck(file) {
  const all = () => readFileSync(file, 'utf8').split(/\r?\n/).map((text, i) => ({ n: i + 1, text }));
  let diff;
  try {
    execFileSync('git', ['ls-files', '--error-unmatch', '--', file], { stdio: ['ignore', 'ignore', 'ignore'] });
    diff = execFileSync('git', ['diff', '-U0', '--no-color', 'HEAD', '--', file], { stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 64 * 1024 * 1024 }).toString();
  } catch {
    return { lines: all(), onlyAdded: false };
  }
  /** @type {Array<{ n: number, text: string }>} */
  const lines = [];
  let next = 0;
  for (const line of diff.split('\n')) {
    const hunk = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line);
    if (hunk) { next = Number(hunk[1]); continue; }
    if (line.startsWith('+') && !line.startsWith('+++')) { lines.push({ n: next, text: line.slice(1) }); next += 1; }
  }
  return { lines, onlyAdded: true };
}

/**
 * Reads `--work <dir>` and `--task <task>` and the file arguments of the docs and clean commands.
 * @param {string[]} args
 * @param {string} command
 * @returns {{ files: string[], workDir: string | null, task: string | null }}
 */
function checkArgs(args, command) {
  /** @type {string[]} */
  const files = [];
  /** @type {Record<string, string | null>} */
  const opts = { '--work': null, '--task': null };
  for (let i = 0; i < args.length; i += 1) {
    if (args[i] in opts) {
      const value = args[i + 1] ?? null;
      if (value === null || value === '') fail(2, `${command}: ${args[i]} needs a value.\n${USAGE}`);
      opts[args[i]] = value;
      i += 1;
    } else files.push(args[i]);
  }
  return { files, workDir: opts['--work'], task: opts['--task'] };
}

/**
 * The process-detail checks, with the task folders' path when it lies outside .work/ (a custom workDir).
 * @param {string | null} workDir
 */
function processChecks(workDir) {
  const checks = [...PROCESS_DETAILS];
  // A work folder outside .work/ (a custom workDir) is matched as given, without a trailing slash.
  const work = workDir?.replace(/\/+$/, '').split(sep).join('/');
  if (work && work !== '.work' && !work.startsWith('.work/')) {
    const escaped = work.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    checks.push({ what: 'a task folder path', why: 'the process notes stay in the task folders', re: new RegExp(`(?:^|[^A-Za-z0-9_.-])${escaped}(?:/|\\b)`, 'g') });
  }
  return checks;
}

/**
 * Runs the checks over files and returns the findings and how many files were checked only on their added lines.
 * @param {string[]} files
 * @param {ReturnType<typeof processChecks>} checks
 * @param {(file: string, text: string) => typeof checks} [checksFor] narrows the checks for one file
 */
function findProcessDetails(files, checks, checksFor) {
  const findings = [];
  let added = 0;
  for (const file of files) {
    if (!existsSync(file) || !statSync(file).isFile()) fail(2, `Cannot read ${file}: no such file.`);
    const own = checksFor ? checksFor(file, readFileSync(file, 'utf8')) : checks;
    const { lines, onlyAdded } = linesToCheck(file);
    if (onlyAdded) added += 1;
    for (const { n, text } of lines) {
      for (const c of own) {
        for (const m of text.matchAll(c.re)) {
          findings.push(`${file.split(sep).join('/')}:${n}  ${c.what} (${m[0].trim()}): ${c.why}`);
        }
      }
    }
  }
  return { findings, added };
}

/**
 * Checks docs for process details and lists each finding with its file and line.
 * @param {string[]} args `[--work <dir>] <file>...`
 */
function docs(args) {
  const { files, workDir } = checkArgs(args, 'docs');
  if (files.length === 0) fail(2, `docs needs at least one doc.\n${USAGE}`);
  const { findings, added } = findProcessDetails(files, processChecks(workDir));
  const scope = added > 0 ? ` (${added} tracked by git: only the lines added since the last commit)` : '';
  if (findings.length > 0) {
    process.stdout.write(`Docs hold process details (${findings.length}). Rewrite each as what the work produced:\n${findings.map((f) => `  x  ${f}`).join('\n')}\n`);
    process.exit(1);
  }
  process.stdout.write(`${files.length} doc${files.length === 1 ? '' : 's'} checked${scope}: no process details found.\n`);
}

/**
 * The code files git sees changed since the last commit: tracked files with changes and untracked files that are not
 * ignored, outside the harness folders. Null when git cannot tell (no repository, or no commit yet).
 * @returns {string[] | null} paths relative to the current folder
 */
function changedCodeFiles() {
  try {
    const root = projectRoot();
    const run = (/** @type {string[]} */ a) => execFileSync('git', a, { cwd: root, stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 64 * 1024 * 1024 }).toString().split('\0').filter(Boolean);
    const rel = [...new Set([...run(['diff', '--name-only', '-z', 'HEAD']), ...run(['ls-files', '--others', '--exclude-standard', '-z'])])];
    return rel
      .filter((r) => !r.split('/').some((part) => SKIP_DIRS.has(part)) && CODE_EXTENSIONS.has(extname(r).toLowerCase()))
      .map((r) => join(root, r))
      .filter((f) => existsSync(f))
      .map((f) => relative(process.cwd(), f));
  } catch {
    return null;
  }
}

/**
 * The task names whose tag marks an acceptance test file: the task given and every task folder in the work folder.
 * Why every folder: a task that changes an earlier feature also edits that feature's acceptance tests, whose titles keep
 * the earlier task's `AC-<n>` numbers.
 * @param {string} task
 * @param {string | null} workDir
 * @returns {string[]}
 */
function knownTasks(task, workDir) {
  const names = new Set([task]);
  const dir = workDir ?? '.work/sdd';
  try {
    for (const name of readdirSync(dir)) {
      if (/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name) && statSync(join(dir, name)).isDirectory()) names.add(name);
    }
  } catch { /* no work folder yet: only the task given */ }
  return [...names];
}

/**
 * Checks that the code and tests a task changed hold no process details. `AC-<n>` is allowed only in an acceptance test
 * file, one tagged with a task (`[<task>]`, this task or one with a folder in the work folder): the acceptance tests
 * name their criteria by design, so the coverage check can find them.
 * @param {string[]} args `--task <task> [--work <dir>] [<file>...]`
 */
function clean(args) {
  const { files: given, workDir, task } = checkArgs(args, 'clean');
  if (!task) fail(2, `clean needs --task <task>, so the acceptance tests of the task may keep their AC numbers.\n${USAGE}`);
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(task)) fail(2, `The task name '${task}' must be lowercase letters, digits and hyphens.`);
  let files = given;
  if (files.length === 0) {
    const changed = changedCodeFiles();
    // Without git there is nothing to compare with; say so instead of failing, so a project without git can still finish.
    if (changed === null) {
      process.stdout.write('No git repository or no commit yet: no changed files to compare, so nothing was checked. Name the files to check them.\n');
      return;
    }
    files = changed;
  }
  const checks = processChecks(workDir);
  const tags = knownTasks(task, workDir).map((name) => `[${name}]`);
  const { findings, added } = findProcessDetails(files, checks,
    (_file, text) => (tags.some((tag) => text.includes(tag)) ? checks.filter((c) => c.what !== 'an acceptance criterion number') : checks));
  const scope = added > 0 ? ` (${added} tracked by git: only the lines added since the last commit)` : '';
  if (findings.length > 0) {
    process.stdout.write(`Code and tests hold process details (${findings.length}). A comment says why in terms of the product, never the task:\n${findings.map((f) => `  x  ${f}`).join('\n')}\n`);
    process.exit(1);
  }
  process.stdout.write(`${files.length} code file${files.length === 1 ? '' : 's'} checked${scope}: no process details found.\n`);
}

// ---------------------------------------------------------------------------------------------------------------------

const [command, ...rest] = process.argv.slice(2);
/** @type {Record<string, (args: string[]) => void>} */
const COMMANDS = { freeze, check, coverage, run, verify, docs, clean };
const handler = command === undefined ? undefined : COMMANDS[command];
if (handler === undefined) fail(2, USAGE);
handler(rest);
