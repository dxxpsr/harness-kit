// @ts-check
// A dependency-free reader/writer for a YAML-subset frontmatter.
//
// Design intent:
// - Writing (serializeFrontmatter) is used for files the renderer generates, so it only ever produces forms the parser can read back.
// - Reading (parseFrontmatter) is used to validate files the user wrote by hand, so
//   unsupported syntax is reported immediately as a FrontmatterError with a line number instead of being guessed at.
//   (Passing validation on a misread value is far more dangerous than raising an error.)

/**
 * Error thrown on unsupported syntax or broken frontmatter.
 * `line` is a 1-based line number within the whole file (the first `---` line is line 1).
 */
export class FrontmatterError extends Error {
  /**
   * @param {string} message Error description in English (the line-number prefix is added automatically)
   * @param {number} line Line number where the error occurred
   */
  constructor(message, line) {
    super(`Line ${line}: ${message}`);
    this.name = 'FrontmatterError';
    this.line = line;
  }
}

/**
 * @typedef {{ no: number, indent: number, text: string, raw: string }} Line
 *   no: line number in the file, indent: number of leading spaces, text: content without indentation (right-trimmed), raw: original with only the CR removed
 */

const PLAIN_KEY_LINE = /^([A-Za-z0-9_][A-Za-z0-9_.\-/ ]*?)\s*:(?:\s+(.*))?$/;
const QUOTED_KEY_LINE = /^("(?:[^"\\]|\\.)*")\s*:(?:\s+(.*))?$/;

// ---------------------------------------------------------------------------
// Reading
// ---------------------------------------------------------------------------

/**
 * Reads a document with frontmatter and splits it into data and body.
 * The single blank line before the body is the separator serializeFrontmatter inserts, so it is removed (to keep round trips identical).
 * @param {string} text
 * @returns {{ hasFrontmatter: boolean, data: Record<string, unknown>, body: string }}
 */
export function parseFrontmatter(text) {
  if (typeof text !== 'string') {
    throw new TypeError('parseFrontmatter requires a string argument.');
  }
  const source = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text; // strip the BOM
  const rows = source.split('\n');
  if (rows[0].trimEnd() !== '---') {
    return { hasFrontmatter: false, data: {}, body: text };
  }

  let closeIndex = -1;
  for (let i = 1; i < rows.length; i += 1) {
    if (rows[i].trimEnd() === '---') {
      closeIndex = i;
      break;
    }
  }
  if (closeIndex === -1) {
    throw new FrontmatterError('The closing `---` line of the frontmatter is missing.', 1);
  }

  /** @type {Line[]} */
  const lines = [];
  for (let i = 1; i < closeIndex; i += 1) {
    const raw = rows[i].replace(/\r$/, '');
    const text = raw.trimStart();
    lines.push({ no: i + 1, indent: raw.length - text.length, text: text.trimEnd(), raw });
  }

  let body = rows.slice(closeIndex + 1).join('\n');
  if (body.startsWith('\r\n')) body = body.slice(2);
  else if (body.startsWith('\n')) body = body.slice(1);

  return { hasFrontmatter: true, data: parseLines(lines), body };
}

/**
 * Interprets the whole line list as a top-level map.
 * @param {Line[]} lines
 * @returns {Record<string, unknown>}
 */
function parseLines(lines) {
  let pos = 0;

  /** Skips blank and comment lines and returns the next meaningful line (without consuming it). */
  function peek() {
    while (pos < lines.length) {
      const line = lines[pos];
      if (line.text === '' || line.text.startsWith('#')) {
        pos += 1;
        continue;
      }
      // Tab indentation is forbidden in YAML and its width is ambiguous, so reject it instead of guessing.
      if (/^ *\t/.test(line.raw)) {
        throw new FrontmatterError('Tabs cannot be used for indentation. Use spaces.', line.no);
      }
      return line;
    }
    return null;
  }

  /** @param {Line} line */
  function isSeqItem(line) {
    return line.text === '-' || line.text.startsWith('- ');
  }

  /**
   * Splits a `key: value` line. Returns null if it does not match.
   * @param {string} content
   * @param {number} no
   * @returns {{ key: string, rest: string } | null}
   */
  function splitKeyLine(content, no) {
    let key;
    let rest;
    const quoted = QUOTED_KEY_LINE.exec(content);
    if (quoted) {
      try {
        key = JSON.parse(quoted[1]);
      } catch {
        throw new FrontmatterError('The escape sequence in the quoted key is invalid.', no);
      }
      rest = quoted[2];
    } else {
      const plain = PLAIN_KEY_LINE.exec(content);
      if (!plain) return null;
      key = plain[1];
      rest = plain[2];
    }
    rest = (rest ?? '').trim();
    if (rest.startsWith('#')) rest = ''; // `key: # comment` is treated as having no value
    return { key, rest };
  }

  /** @param {number} indent */
  function parseBlock(indent) {
    const line = peek();
    if (line && isSeqItem(line)) return parseSeq(indent);
    return parseMap(indent);
  }

  /** @param {number} indent */
  function parseMap(indent) {
    /** @type {Record<string, unknown>} */
    const result = {};
    for (;;) {
      const line = peek();
      if (!line || line.indent < indent) break;
      if (line.indent > indent) {
        throw new FrontmatterError('The indentation is invalid.', line.no);
      }
      if (isSeqItem(line)) {
        throw new FrontmatterError('A `-` item appeared inside a map without a key.', line.no);
      }
      const kv = splitKeyLine(line.text, line.no);
      if (!kv) {
        throw new FrontmatterError('This is not in `key: value` form, or it uses unsupported syntax.', line.no);
      }
      if (kv.key === '__proto__' || Object.prototype.hasOwnProperty.call(result, kv.key)) {
        throw new FrontmatterError(`The key "${kv.key}" is duplicated or not allowed.`, line.no);
      }

      if (kv.rest === '') {
        pos += 1;
        const next = peek();
        if (next && next.indent > indent) {
          result[kv.key] = parseBlock(next.indent);
        } else if (next && next.indent === indent && isSeqItem(next)) {
          // A `- item` at the same indentation right below `tools:` is also common in YAML, so allow it.
          result[kv.key] = parseSeq(indent);
        } else {
          result[kv.key] = null;
        }
        continue;
      }

      const literal = /^\|(-?)\s*(?:#.*)?$/.exec(kv.rest);
      if (literal) {
        result[kv.key] = readLiteralBlock(line, literal[1] === '-');
        continue;
      }
      pos += 1;
      result[kv.key] = parseScalar(kv.rest, line.no);
    }
    return result;
  }

  /** @param {number} indent */
  function parseSeq(indent) {
    /** @type {unknown[]} */
    const items = [];
    for (;;) {
      const line = peek();
      if (!line || line.indent < indent) break;
      if (line.indent > indent) {
        throw new FrontmatterError('The indentation is invalid.', line.no);
      }
      if (!isSeqItem(line)) break; // next key at the same indentation -> end of the sequence

      const rest = line.text.slice(1).trimStart();
      const offset = line.text.length - rest.length;
      if (rest === '' || rest.startsWith('#')) {
        pos += 1;
        const next = peek();
        items.push(next && next.indent > indent ? parseBlock(next.indent) : null);
      } else if (rest === '-' || rest.startsWith('- ')) {
        throw new FrontmatterError('A sequence inside a sequence is not supported.', line.no);
      } else if (splitKeyLine(rest, line.no)) {
        // `- name: x` form: replace the current line with one holding only the item content and keep reading it as a map.
        const childIndent = line.indent + offset;
        lines[pos] = { ...line, indent: childIndent, text: rest };
        items.push(parseMap(childIndent));
      } else {
        pos += 1;
        items.push(parseScalar(rest, line.no));
      }
    }
    return items;
  }

  /**
   * Reads a `|` (keep trailing newline) or `|-` (strip) literal block.
   * @param {Line} keyLine
   * @param {boolean} strip whether this is `|-`
   * @returns {string}
   */
  function readLiteralBlock(keyLine, strip) {
    pos += 1;
    /** @type {string[]} */
    const collected = [];
    while (pos < lines.length) {
      const raw = lines[pos].raw;
      const isBlank = raw.trim() === '';
      const indent = raw.length - raw.trimStart().length;
      if (!isBlank && indent <= keyLine.indent) break;
      collected.push(raw);
      pos += 1;
    }
    while (collected.length > 0 && collected[collected.length - 1].trim() === '') {
      collected.pop();
    }
    if (collected.length === 0) return '';

    const first = collected.find((r) => r.trim() !== '') ?? '';
    const blockIndent = first.length - first.trimStart().length;
    const content = collected.map((r) => {
      if (r.trim() === '') return '';
      if (r.length - r.trimStart().length < blockIndent) {
        throw new FrontmatterError('The indentation of the literal block is inconsistent.', keyLine.no);
      }
      return r.slice(blockIndent);
    });
    return content.join('\n') + (strip ? '' : '\n');
  }

  const first = peek();
  if (!first) return {};
  if (first.indent !== 0) {
    throw new FrontmatterError('Top-level keys must start without indentation.', first.no);
  }
  if (isSeqItem(first)) {
    throw new FrontmatterError('The top level of the frontmatter must be a `key: value` map.', first.no);
  }
  const data = parseMap(0);
  const extra = peek();
  if (extra) {
    throw new FrontmatterError('This line cannot be interpreted.', extra.no);
  }
  return data;
}

/**
 * Interprets a single-line value (quoted string, inline list, or plain scalar).
 * @param {string} s Value string with no surrounding whitespace
 * @param {number} no Line number for error reporting
 * @returns {unknown}
 */
function parseScalar(s, no) {
  const head = s[0];
  if (head === '"') {
    const m = /^"((?:[^"\\]|\\.)*)"\s*(?:#.*)?$/.exec(s);
    if (!m) throw new FrontmatterError('The double-quoted string is not closed properly.', no);
    try {
      return JSON.parse(`"${m[1]}"`);
    } catch {
      throw new FrontmatterError('The escape sequence in the double-quoted string is invalid.', no);
    }
  }
  if (head === "'") {
    const m = /^'((?:[^']|'')*)'\s*(?:#.*)?$/.exec(s);
    if (!m) throw new FrontmatterError('The single-quoted string is not closed properly.', no);
    return m[1].replace(/''/g, "'");
  }
  if (head === '[') {
    // Strip a trailing comment (whitespace before `#`) first so a `]` inside the comment does not leak into the list.
    const m = /^\[(.*)\]$/.exec(s.replace(/\s+#.*$/, '').trimEnd());
    if (!m) throw new FrontmatterError('The inline list is not closed with `]`.', no);
    // Nested brackets, braces, and `#` would require guessing the intent, so reject them anywhere in an item.
    if (/[[\]{}#]/.test(m[1])) {
      throw new FrontmatterError('The characters `[ ] { } #` cannot be used in an inline list.', no);
    }
    if (m[1].trim() === '') return [];
    return m[1].split(',').map((item) => {
      const t = item.trim();
      if (t === '' || /^["'[\]{}&*!|>%@`]/.test(t) || t.includes(': ')) {
        throw new FrontmatterError('Only plain scalars can be used in an inline list.', no);
      }
      return convertPlain(t);
    });
  }
  if (head !== undefined && '&*!>|%@`{'.includes(head)) {
    throw new FrontmatterError(`Unsupported syntax (anchors, aliases, tags, folded blocks, flow maps, etc.): ${head}`, no);
  }
  const plain = s.replace(/\s+#.*$/, '');
  if (plain.includes(': ') || plain.endsWith(':')) {
    // YAML does not allow `: ` inside a plain value. Rather than guess the intent, tell the user to use quotes.
    throw new FrontmatterError('The plain value contains `: `. Wrap the value in quotes.', no);
  }
  return convertPlain(plain);
}

/**
 * Converts a plain scalar to true/false/null/integer/float and leaves everything else as a string.
 * @param {string} t
 * @returns {string | number | boolean | null}
 */
function convertPlain(t) {
  if (t === 'true') return true;
  if (t === 'false') return false;
  if (t === 'null') return null;
  if (/^-?\d+$/.test(t)) {
    const n = Number(t);
    // Values beyond the safe-integer range stay strings to avoid losing precision.
    return Number.isSafeInteger(n) ? n : t;
  }
  if (/^-?\d+\.\d+$/.test(t)) return Number(t);
  return t;
}

// ---------------------------------------------------------------------------
// Writing
// ---------------------------------------------------------------------------

const PLAIN_STRING = /^[A-Za-z0-9 ,._/()*-]+$/;
const PLAIN_KEY = /^[A-Za-z0-9_][A-Za-z0-9_.-]*$/;
const RESERVED_WORDS = new Set(['true', 'false', 'null', '~', 'yes', 'no', 'on', 'off', 'y', 'n']);

/**
 * Decides whether a string is safe to write as a plain scalar.
 * If not, it is double-quoted with JSON.stringify so any YAML parser reads back the same value.
 * @param {string} s
 * @returns {boolean}
 */
function canWritePlain(s) {
  if (!PLAIN_STRING.test(s)) return false;
  if (s !== s.trim()) return false; // leading/trailing whitespace would be lost in a plain scalar
  if (s.startsWith('*') || s.startsWith('-')) return false; // would be confused with an alias / sequence marker
  if (RESERVED_WORDS.has(s.toLowerCase())) return false;
  if (/^[-+]?(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?$/.test(s) || /^0[xob]/i.test(s)) return false; // looks like a number
  return true;
}

/**
 * @param {unknown} v string, number, boolean, or null
 * @returns {string}
 */
function formatScalar(v) {
  if (v === null) return 'null';
  if (typeof v === 'boolean') return String(v);
  if (typeof v === 'number') {
    if (!Number.isFinite(v)) throw new TypeError('Non-finite numbers cannot be written to frontmatter.');
    // Exponent notation (1e+21), values outside the safe-integer range, and -0 do not read back as the same number.
    // Rejecting at write time is safer than silently changing the value.
    if (Object.is(v, -0) || convertPlain(String(v)) !== v) {
      throw new TypeError(`A number that changes on a round trip cannot be written to frontmatter: ${String(v)}`);
    }
    return String(v);
  }
  if (typeof v === 'string') return canWritePlain(v) ? v : JSON.stringify(v);
  throw new TypeError(`This value type cannot be written to frontmatter: ${typeof v}`);
}

/** @param {string} key */
function formatKey(key) {
  return PLAIN_KEY.test(key) ? key : JSON.stringify(key);
}

/**
 * @param {unknown} v
 * @returns {v is Record<string, unknown>}
 */
function isPlainObject(v) {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/**
 * Builds a YAML line list from a map. `firstPrefix` is used to put a sequence item's `- ` marker on the first line only.
 * @param {Record<string, unknown>} obj
 * @param {number} indent
 * @param {string} firstPrefix
 * @returns {string[]}
 */
function mapLines(obj, indent, firstPrefix = '') {
  const entries = Object.entries(obj).filter(([, v]) => v !== undefined);
  if (entries.length === 0) {
    // An empty map is indistinguishable from null when read back, so do not write it; tell the caller instead.
    throw new TypeError('An empty object cannot be written to frontmatter. Omit the value.');
  }
  /** @type {string[]} */
  const out = [];
  entries.forEach(([key, value], idx) => {
    // The first key follows the `- ` marker; the remaining keys are indented to the marker's width.
    const pad = idx === 0 && firstPrefix ? ' '.repeat(indent - firstPrefix.length) + firstPrefix : ' '.repeat(indent);
    const head = `${pad}${formatKey(key)}:`;
    if (Array.isArray(value)) {
      if (value.length === 0) out.push(`${head} []`);
      else {
        out.push(head);
        out.push(...seqLines(value, indent + 2));
      }
    } else if (isPlainObject(value)) {
      out.push(head);
      out.push(...mapLines(value, indent + 2));
    } else {
      out.push(`${head} ${formatScalar(value)}`);
    }
  });
  return out;
}

/**
 * @param {unknown[]} arr
 * @param {number} indent
 * @returns {string[]}
 */
function seqLines(arr, indent) {
  /** @type {string[]} */
  const out = [];
  for (const item of arr) {
    if (Array.isArray(item)) {
      throw new TypeError('A sequence inside a sequence cannot be written to frontmatter.');
    }
    if (isPlainObject(item)) {
      // Align map keys after the `- ` (indent + 2); only the first two columns of the first line are replaced by the `- ` marker.
      out.push(...mapLines(item, indent + 2, '- '));
    } else {
      out.push(`${' '.repeat(indent)}- ${formatScalar(item)}`);
    }
  }
  return out;
}

/**
 * Builds a document of the form `---\n{yaml}---\n\n{body}` from data and a body.
 * If there is a body, its end is normalized to a single newline so the file always ends with exactly one.
 * @param {Record<string, unknown>} data
 * @param {string} body
 * @returns {string}
 */
export function serializeFrontmatter(data, body) {
  if (!isPlainObject(data)) {
    throw new TypeError('The data argument of serializeFrontmatter must be an object.');
  }
  const hasEntries = Object.values(data).some((v) => v !== undefined);
  const yaml = hasEntries ? mapLines(data, 0).join('\n') + '\n' : '';
  const trimmedBody = String(body ?? '').replace(/\n+$/, '');
  if (trimmedBody === '') return `---\n${yaml}---\n`;
  return `---\n${yaml}---\n\n${trimmedBody}\n`;
}
