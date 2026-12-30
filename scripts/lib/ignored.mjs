// @ts-check
// The files git ignores in a project, as candidates for `.worktreeinclude`: a new git worktree holds only committed files,
// so what the project needs beside them (local settings, env files, certificates) must be copied. Names only: no file is
// opened. Which of them a worktree needs is decided by Claude and the user, because it differs from project to project.
import { execFileSync } from 'node:child_process';
import { isSecretPath } from './secrets.mjs';

const GIT_TIMEOUT_MS = 10000;
const IGNORED_MAX = 100;

// Folders a worktree makes again by itself (dependencies, build output, caches, test output) or must not get (the
// harness files, the task notes and the other worktrees).
const REMADE_FOLDERS = new Set([
  'node_modules', '.git', '.work', '.claude', 'dist', 'build', 'out', 'target', 'coverage', 'vendor',
  '.venv', 'venv', '__pycache__', '.pytest_cache', '.mypy_cache', '.ruff_cache', '.tox', '.gradle', '.terraform',
  '.next', '.nuxt', '.svelte-kit', '.expo', '.turbo', '.cache', '.parcel-cache', '.vite', '.pnpm-store',
  '.idea', '.vscode', '.playwright-mcp', 'playwright-report', 'test-results', 'logs', 'tmp',
]);
const REMADE_FILE = /(?:\.tsbuildinfo|\.log|\.pyc|\.pid|\.sw[op])$|^(?:\.DS_Store|Thumbs\.db|\.eslintcache|next-env\.d\.ts|expo-env\.d\.ts)$/;

/**
 * The ignored files and folders of a project that a new worktree may need, secret-looking names first (they are the
 * usual ones), at most 100. A folder ends with `/`: git lists a folder that is ignored as a whole without its contents.
 * Empty outside a git repository or when git fails.
 * @param {string} projectDir
 * @returns {string[]} project-relative paths
 */
export function listIgnoredFiles(projectDir) {
  let out;
  try {
    out = execFileSync('git', ['ls-files', '--others', '--ignored', '--exclude-standard', '--directory', '-z'], {
      cwd: projectDir, timeout: GIT_TIMEOUT_MS, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 64 * 1024 * 1024,
    });
  } catch {
    return [];
  }
  // An untracked folder that holds only ignored files is listed beside them; the entries inside say more.
  const all = out.split('\0').filter(Boolean).sort();
  const kept = all.filter((rel, i) => {
    if (rel.endsWith('/') && all[i + 1]?.startsWith(rel)) return false;
    const parts = rel.split('/').filter(Boolean);
    return parts.length > 0 && !parts.some((p) => REMADE_FOLDERS.has(p)) && !REMADE_FILE.test(parts[parts.length - 1]);
  });
  const rank = (/** @type {string} */ rel) => (isSecretPath(rel) ? 0 : 1);
  return kept.sort((a, b) => rank(a) - rank(b) || (a < b ? -1 : a > b ? 1 : 0)).slice(0, IGNORED_MAX);
}
