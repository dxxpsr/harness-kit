// @ts-check
// Shared test helpers: create and delete temporary project folders.
// Why: each test must run independently on the real file system so tests do not interfere with each other.
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';

/**
 * Creates files in a temporary folder and returns its absolute path.
 * @param {Record<string, string>} files relative path -> file content
 * @returns {string} Absolute path of the temporary folder
 */
export function makeTempProject(files) {
  const dir = mkdtempSync(join(tmpdir(), 'harness-kit-'));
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
