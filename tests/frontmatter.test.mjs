// @ts-check
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseFrontmatter, serializeFrontmatter, FrontmatterError } from '../scripts/lib/frontmatter.mjs';
import { makeTempProject, removeTempProject, readText } from './helpers.mjs';

test('nested hooks structure is identical after writing and reading back', () => {
  const data = { name: 'feature-reviewer', description: 'Review: "facts" check #1 café 日本語 🚀\nsecond line',
    tools: 'Read, Edit', skills: ['feature-reviewer-playbook'],
    hooks: { Stop: [{ hooks: [{ type: 'prompt', prompt: 'Check: $ARGUMENTS' }] }] } };
  const text = serializeFrontmatter(data, 'body\n');
  assert.deepEqual(parseFrontmatter(text), { hasFrontmatter: true, data, body: 'body\n' });
});
test('reads the official example format (plain comma list, literal block, CRLF)', () => {
  const r = parseFrontmatter('---\r\nname: a\r\ntools: Read, Grep\r\ndescription: |\r\n  first line\r\n  second line\r\n---\r\nbody');
  assert.equal(r.data.tools, 'Read, Grep');
  assert.equal(r.data.description, 'first line\nsecond line\n');
});
test('hasFrontmatter is false when there is no frontmatter', () => {
  assert.deepEqual(parseFrontmatter('just a body'), { hasFrontmatter: false, data: {}, body: 'just a body' });
});
test('unsupported syntax such as anchors raises FrontmatterError with a line number', () => {
  assert.throws(() => parseFrontmatter('---\na: &x 1\n---\n'), (e) => e instanceof FrontmatterError && e.line === 2);
});
test('boolean values are written as plain scalars', () => {
  assert.match(serializeFrontmatter({ 'user-invocable': false }, ''), /^user-invocable: false$/m);
});
test('reads inline lists, quoted scalars, numbers, null, and comments', () => {
  const r = parseFrontmatter([
    '---', '# comment', 'list: [a, b, c]', "single: 'it''s'", 'double: "a\\nb"',
    'n: 3', 'f: 1.5', 'z: null', 'ok: true', 'tools:', '  - Read', '  - name: x', '    v: 1', '---', ''].join('\n'));
  assert.deepEqual(r.data, { list: ['a', 'b', 'c'], single: "it's", double: 'a\nb',
    n: 3, f: 1.5, z: null, ok: true, tools: ['Read', { name: 'x', v: 1 }] });
});
test('a |- literal block does not keep the trailing newline', () => {
  const r = parseFrontmatter('---\nd: |-\n  a\n  b\nnext: 1\n---\n');
  assert.deepEqual(r.data, { d: 'a\nb', next: 1 });
});
test('folded blocks (>) and tags are rejected with a line number', () => {
  assert.throws(() => parseFrontmatter('---\nname: a\nd: >\n  x\n---\n'), (e) => e instanceof FrontmatterError && e.line === 3);
  assert.throws(() => parseFrontmatter('---\nd: !!str 1\n---\n'), (e) => e instanceof FrontmatterError && e.line === 2);
});
test('a missing closing --- raises FrontmatterError', () => {
  assert.throws(() => parseFrontmatter('---\nname: a\n'), (e) => e instanceof FrontmatterError);
});
test('strings that look like numbers or reserved words are quoted and still read back as strings', () => {
  const data = { a: '123', b: 'true', c: 'null', d: '', e: 'x: y' };
  const text = serializeFrontmatter(data, '');
  assert.deepEqual(parseFrontmatter(text).data, data);
  assert.match(text, /^a: "123"$/m);
});
test('creates and reads a file with the temp project helper', () => {
  const dir = makeTempProject({ '.claude/agents/a.md': serializeFrontmatter({ name: 'a' }, 'body\n') });
  try {
    assert.equal(parseFrontmatter(readText(dir, '.claude/agents/a.md')).data.name, 'a');
  } finally {
    removeTempProject(dir);
  }
});
test('a comment after an inline list or nested brackets are not misread and raise FrontmatterError', () => {
  assert.deepEqual(parseFrontmatter('---\na: [x, y] # see [z]\n---\n').data, { a: ['x', 'y'] });
  for (const bad of ['a: [x, y]z, w]', 'a: [x, [y]]', 'a: [x, y#z]', 'a: [x, {y}]']) {
    assert.throws(() => parseFrontmatter(`---\n${bad}\n---\n`), (e) => e instanceof FrontmatterError && e.line === 2, bad);
  }
});
test('numbers that would not round-trip are rejected at write time, and safe numbers round-trip unchanged', () => {
  for (const bad of [1e21, 2 ** 60, -0, NaN, Infinity]) {
    assert.throws(() => serializeFrontmatter({ n: bad }, ''), TypeError, String(bad));
  }
  const data = { a: 0, b: -5, c: 1.5, d: Number.MAX_SAFE_INTEGER };
  assert.deepEqual(parseFrontmatter(serializeFrontmatter(data, '')).data, data);
});
