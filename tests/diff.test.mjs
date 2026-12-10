// @ts-check
// Line diff tests: the lines and line numbers of lineDiff, and the hunks formatHunks prints for the edit preview
// (`@@ line <n>`, then `- ` / `+ ` / `  ` lines, never shortened).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { formatHunks, lineDiff } from '../scripts/lib/diff.mjs';

/** @param {number} n @param {(i: number) => string} [line] @returns {string} n lines (1-based numbers in the text) */
const linesText = (n, line = (i) => `line ${i}`) => Array.from({ length: n }, (_, i) => `${line(i + 1)}\n`).join('');

test('an inserted line: its new number, the unchanged lines around it with both numbers', () => {
  const diff = lineDiff('a\nb\n', 'a\nx\nb\n');
  assert.deepEqual(diff, [
    { op: ' ', line: 'a', oldNo: 1, newNo: 1 },
    { op: '+', line: 'x', newNo: 2 },
    { op: ' ', line: 'b', oldNo: 2, newNo: 3 },
  ]);
  assert.deepEqual(formatHunks(diff), ['@@ line 1', '  a', '+ x', '  b']);
});

test('a deleted line: its old number, shown between its unchanged neighbours', () => {
  const diff = lineDiff('a\nb\nc\n', 'a\nc\n');
  assert.deepEqual(diff, [
    { op: ' ', line: 'a', oldNo: 1, newNo: 1 },
    { op: '-', line: 'b', oldNo: 2 },
    { op: ' ', line: 'c', oldNo: 3, newNo: 2 },
  ]);
  assert.deepEqual(formatHunks(diff), ['@@ line 1', '  a', '- b', '  c']);
});

test('changed lines read as the removed lines, then the added ones', () => {
  const diff = lineDiff('a\nb\nc\nd\n', 'a\nX\nY\nd\n');
  assert.deepEqual(diff.map((d) => `${d.op}${d.line}`), [' a', '-b', '-c', '+X', '+Y', ' d']);
  assert.deepEqual(formatHunks(diff), ['@@ line 1', '  a', '- b', '- c', '+ X', '+ Y', '  d']);
});

test('the diff is minimal: only lines outside a longest common subsequence are changed', () => {
  const diff = lineDiff('a\nb\nc\nd\ne\n', 'b\nc\nX\nd\ne\na\n');
  assert.deepEqual(diff.map((d) => `${d.op}${d.line}`), ['-a', ' b', ' c', '+X', ' d', ' e', '+a']);
});

test('empty files: nothing against nothing has no hunk; everything added or removed starts at line 1', () => {
  assert.deepEqual(lineDiff('', ''), []);
  assert.deepEqual(formatHunks(lineDiff('', '')), []);
  assert.deepEqual(lineDiff('', 'a\nb\n'), [{ op: '+', line: 'a', newNo: 1 }, { op: '+', line: 'b', newNo: 2 }]);
  assert.deepEqual(formatHunks(lineDiff('', 'a\nb\n')), ['@@ line 1', '+ a', '+ b']);
  assert.deepEqual(formatHunks(lineDiff('a\n', '')), ['@@ line 1', '- a']);
  // A file holding one empty line is one (empty) line, not nothing.
  assert.deepEqual(formatHunks(lineDiff('', '\n')), ['@@ line 1', '+ ']);
});

test('a final line ending does not make an extra line, and line endings are not changes', () => {
  assert.deepEqual(lineDiff('a\nb', 'a\nb\n').map((d) => d.op), [' ', ' ']);
  assert.deepEqual(formatHunks(lineDiff('a\nb', 'a\nb\n')), []);
  assert.deepEqual(formatHunks(lineDiff('a\r\nb\r\n', 'a\nb\n')), []);
  assert.deepEqual(formatHunks(lineDiff('a\r\nb\r\n', 'a\nB\n')), ['@@ line 1', '  a', '- b', '+ B']);
  // Empty lines inside the text are lines like any other.
  assert.deepEqual(lineDiff('a\n\nb\n', 'a\nb\n').map((d) => `${d.op}${d.line}`), [' a', '-', ' b']);
});

test('separate changes are separate hunks with their own line numbers; changes whose lines touch share one hunk', () => {
  const old = linesText(10);
  const far = old.replace('line 2\n', 'two\n').replace('line 8\n', 'eight\n');
  assert.deepEqual(formatHunks(lineDiff(old, far)), [
    '@@ line 1', '  line 1', '- line 2', '+ two', '  line 3',
    '@@ line 7', '  line 7', '- line 8', '+ eight', '  line 9',
  ]);
  // Lines 2 and 5 changed: the hunks would end at line 3 and start at line 4, so they are one.
  const near = old.replace('line 2\n', 'two\n').replace('line 5\n', 'five\n');
  assert.deepEqual(formatHunks(lineDiff(old, near)), [
    '@@ line 1', '  line 1', '- line 2', '+ two', '  line 3', '  line 4', '- line 5', '+ five', '  line 6',
  ]);
});

test('the context size: none, more, and an invalid value counts as 1', () => {
  const diff = lineDiff('a\nb\n', 'a\nb\nc\n');
  // An added last line is inserted before the line one past the end.
  assert.deepEqual(formatHunks(diff, 0), ['@@ line 3', '+ c']);
  assert.deepEqual(formatHunks(diff), ['@@ line 2', '  b', '+ c']);
  assert.deepEqual(formatHunks(diff, 5), ['@@ line 1', '  a', '  b', '+ c']);
  assert.deepEqual(formatHunks(diff, -1), formatHunks(diff, 1));
  assert.deepEqual(formatHunks(diff, 0.5), formatHunks(diff, 1));
  // An insertion in the middle without context names the old line it goes before.
  assert.deepEqual(formatHunks(lineDiff('a\nb\n', 'a\nx\nb\n'), 0), ['@@ line 2', '+ x']);
});

test('nothing is ever shortened: every changed line of a large change is listed', () => {
  const old = linesText(300);
  const next = linesText(300, (i) => (i > 50 && i <= 250 ? `changed ${i}` : `line ${i}`));
  const hunks = formatHunks(lineDiff(old, next));
  assert.equal(hunks.filter((l) => l.startsWith('- ')).length, 200);
  assert.equal(hunks.filter((l) => l.startsWith('+ ')).length, 200);
  assert.equal(hunks[0], '@@ line 50');
  assert.ok(hunks.includes('+ changed 250') && hunks.includes('- line 51'));
});

test('a very large middle falls back to all removed then all added, still listing every line', () => {
  // 2100 differing lines on both sides would need a table of over 4 million cells.
  const old = linesText(2100, (i) => `old ${i}`);
  const next = linesText(2100, (i) => `new ${i}`);
  const diff = lineDiff(`head\n${old}tail\n`, `head\n${next}tail\n`);
  assert.equal(diff.length, 2 + 2100 * 2);
  assert.deepEqual(diff[0], { op: ' ', line: 'head', oldNo: 1, newNo: 1 });
  assert.deepEqual(diff[1], { op: '-', line: 'old 1', oldNo: 2 });
  assert.deepEqual(diff[2101], { op: '+', line: 'new 1', newNo: 2 });
  assert.deepEqual(diff[diff.length - 1], { op: ' ', line: 'tail', oldNo: 2102, newNo: 2102 });
});
