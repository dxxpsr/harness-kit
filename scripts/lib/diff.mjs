// @ts-check
// Line diff for the edit preview: what an override changes in a file the user edited by hand, shown as hunks of
// removed (`- `), added (`+ `) and unchanged (`  `) lines.
// Why a module of its own and no package: harness-kit uses Node built-ins only, and the inputs are agent and skill files,
// small enough for a plain longest-common-subsequence table.
import { normalizeEol } from './fsutil.mjs';

/**
 * One line of a diff. `oldNo` is its line number in the old text (unchanged and removed lines), `newNo` its line number
 * in the new text (unchanged and added lines); both count from 1.
 * @typedef {{ op: ' ' | '-' | '+', line: string, oldNo?: number, newNo?: number }} DiffLine
 */

// Above this many table cells the middle of the two texts is shown as removed and then added instead of matched line by
// line. Why: the table takes 4 bytes per cell, and a pathological input (thousands of differing lines on both sides) must
// not exhaust the memory of the user's machine. The result is still a complete, correct diff, only not the smallest.
const MAX_TABLE_CELLS = 4_000_000;

/**
 * The lines of a text. Line endings are normalized to LF first (like hashContent, so a CRLF file is not shown as
 * changed everywhere), and a final line ending does not start another, empty line: `a\nb\n` and `a\nb` are both the
 * lines `a`, `b`. The empty text has no lines.
 * @param {string} text
 * @returns {string[]}
 */
function linesOf(text) {
  if (text === '') return [];
  const lines = normalizeEol(text).split('\n');
  if (lines[lines.length - 1] === '') lines.pop();
  return lines;
}

/**
 * The line diff of two texts, built from a longest common subsequence of their lines: every line of both texts appears
 * once, in order. Within a changed stretch the removed lines come before the added ones. A difference only in line
 * endings, or only in the final line ending, is not a changed line (see linesOf).
 * @param {string} oldText
 * @param {string} newText
 * @returns {DiffLine[]}
 */
export function lineDiff(oldText, newText) {
  const a = linesOf(oldText);
  const b = linesOf(newText);

  // The common head and tail are matched directly, so the table only covers the changed middle (most edits are small).
  let head = 0;
  while (head < a.length && head < b.length && a[head] === b[head]) head += 1;
  let endA = a.length;
  let endB = b.length;
  while (endA > head && endB > head && a[endA - 1] === b[endB - 1]) {
    endA -= 1;
    endB -= 1;
  }
  const n = endA - head;
  const m = endB - head;

  /** @type {DiffLine[]} */
  const out = [];
  /** @param {number} i index in a @param {number} j index in b */
  const same = (i, j) => { out.push({ op: ' ', line: a[i], oldNo: i + 1, newNo: j + 1 }); };
  /** @param {number} i */
  const removed = (i) => { out.push({ op: '-', line: a[i], oldNo: i + 1 }); };
  /** @param {number} j */
  const added = (j) => { out.push({ op: '+', line: b[j], newNo: j + 1 }); };

  for (let k = 0; k < head; k += 1) same(k, k);

  if ((n + 1) * (m + 1) > MAX_TABLE_CELLS) {
    for (let i = head; i < endA; i += 1) removed(i);
    for (let j = head; j < endB; j += 1) added(j);
  } else {
    // lcs[i * width + j]: length of the longest common subsequence of a[head + i ..] and b[head + j ..] (middle only).
    const width = m + 1;
    const lcs = new Uint32Array((n + 1) * width);
    for (let i = n - 1; i >= 0; i -= 1) {
      for (let j = m - 1; j >= 0; j -= 1) {
        lcs[i * width + j] = a[head + i] === b[head + j]
          ? lcs[(i + 1) * width + j + 1] + 1
          : Math.max(lcs[(i + 1) * width + j], lcs[i * width + j + 1]);
      }
    }
    let i = 0;
    let j = 0;
    while (i < n || j < m) {
      if (i < n && j < m && a[head + i] === b[head + j]) {
        same(head + i, head + j);
        i += 1;
        j += 1;
      } else if (j >= m || (i < n && lcs[(i + 1) * width + j] >= lcs[i * width + j + 1])) {
        // On a tie the removal goes first, so a replaced line reads as "- old" then "+ new".
        removed(head + i);
        i += 1;
      } else {
        added(head + j);
        j += 1;
      }
    }
  }

  for (let k = 0; k < a.length - endA; k += 1) same(endA + k, endB + k);
  return out;
}

/**
 * The hunks of a diff as text lines: each hunk starts with `@@ line <n>`, followed by its lines as `- <line>`,
 * `+ <line>` or `  <line>` (unchanged). A hunk holds a run of changed lines with up to `context` unchanged lines before
 * and after it; hunks whose lines touch or overlap are merged. `<n>` is the line number in the old text (the current
 * file) where the hunk starts; a hunk that starts with an added line names the old line it is inserted before (one past
 * the last line when it is added at the end). Nothing is ever shortened: every changed line is listed.
 * Returns no lines when nothing changed.
 * @param {DiffLine[]} diff
 * @param {number} [context] unchanged lines shown around each change (default 1; a negative or non-integer value counts as 1)
 * @returns {string[]}
 */
export function formatHunks(diff, context = 1) {
  const around = Number.isInteger(context) && context >= 0 ? context : 1;

  // The old line number at each position of the diff: an added line sits before the next old line.
  /** @type {number[]} */
  const oldAt = [];
  let nextOld = 1;
  for (const d of diff) {
    if (d.oldNo !== undefined) {
      oldAt.push(d.oldNo);
      nextOld = d.oldNo + 1;
    } else {
      oldAt.push(nextOld);
    }
  }

  /** @type {Array<[number, number]>} first and last diff position of each hunk */
  const ranges = [];
  diff.forEach((d, k) => {
    if (d.op === ' ') return;
    const from = Math.max(0, k - around);
    const to = Math.min(diff.length - 1, k + around);
    const last = ranges[ranges.length - 1];
    if (last !== undefined && from <= last[1] + 1) last[1] = Math.max(last[1], to);
    else ranges.push([from, to]);
  });

  /** @type {string[]} */
  const out = [];
  for (const [from, to] of ranges) {
    out.push(`@@ line ${oldAt[from]}`);
    for (let k = from; k <= to; k += 1) out.push(`${diff[k].op} ${diff[k].line}`);
  }
  return out;
}
