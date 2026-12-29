// @ts-check
// The lessons step (0.4.0): after its report, the leader of an execution harness may propose lines for the project's
// instruction file. These tests hold the generated text to the rules that keep the step rare and the user in charge.
// Why: the instruction file is read in every conversation, so a step that adds to it after each task, or without the
// user's choice, would make it worse with every run.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { renderFolderSection, renderProcedureSection } from '../scripts/lib/orchestrator.mjs';

/** @typedef {import('../scripts/lib/types.mjs').Blueprint} Blueprint */

const dir = fileURLToPath(new URL('../templates/', import.meta.url));
/** @type {Blueprint[]} */
const templates = readdirSync(dir).filter((n) => n.endsWith('.json')).map((n) => JSON.parse(readFileSync(dir + n, 'utf8')));
/** @param {string | string[]} s @returns {string} */
const text = (s) => (Array.isArray(s) ? s.join('\n') : s);

test('every execution template ends with the lessons step, after the report; a planning one has none', () => {
  assert.deepEqual(new Set(templates.map((bp) => bp.kind)), new Set(['execution', 'planning']));
  for (const bp of templates) {
    const procedure = text(renderProcedureSection(bp));
    const headings = procedure.split('\n').filter((l) => l.startsWith('### '));
    if (bp.kind === 'planning') {
      assert.doesNotMatch(procedure + text(renderFolderSection(bp)), /LESSON|Lessons/, bp.name);
      continue;
    }
    assert.deepEqual(headings.slice(-2), ['### Report (you)', '### Lessons (you)'], bp.name);
    // The note the leader writes and the search that finds it later must agree, in the folder the harness uses.
    assert.ok(text(renderFolderSection(bp)).includes('`- LESSON noted: <the rule in one line> | <what happened>`'), bp.name);
    assert.ok(procedure.includes(`grep -h "^- LESSON" ${bp.workDir}/*/00_input.md`), bp.name);
  }
});

test('the lessons step asks first, writes only what was chosen and never repeats a declined lesson', () => {
  for (const bp of templates.filter((t) => t.kind === 'execution')) {
    const procedure = text(renderProcedureSection(bp));
    const step = procedure.slice(procedure.indexOf('### Lessons (you)'));
    for (const phrase of [
      'it stays noted and waits for the second time', 'end here without mentioning this step', 'Without an answer', 'change nothing', 'only the lines the user chose',
      'LESSON declined', "never the user's own `~/.claude/CLAUDE.md`", 'never a `CLAUDE.md` or `CLAUDE.local.md` where an `AGENTS.md` is read',
    ]) assert.ok(step.includes(phrase), `${bp.name}: ${phrase}`);
  }
});
