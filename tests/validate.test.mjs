// @ts-check
// Validator tests: format (error for owned files / warning for others'), policy (owned files only), and project-state checks.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateFiles, validateProject } from '../scripts/lib/validate.mjs';
import { renderHarness, renderSettingsAdditions } from '../scripts/lib/render.mjs';
import { loadRecipes } from '../scripts/lib/recipes.mjs';
import { buildHarnessRecord, buildProjectRecord, harnessRecordPath } from '../scripts/lib/records.mjs';
import { PATHS } from '../scripts/lib/constants.mjs';
import { makeTempProject, removeTempProject } from './helpers.mjs';

const recipes = loadRecipes(fileURLToPath(new URL('../recipes', import.meta.url)));
const bp = JSON.parse(readFileSync(fileURLToPath(new URL('./fixtures/feature.blueprint.json', import.meta.url)), 'utf8'));
const rendered = renderHarness(bp, recipes);
const okCtx = { skillNames: new Set(['feature', 'feature-planner-playbook', 'feature-implementer-playbook', 'feature-tester-playbook', 'feature-reviewer-playbook']), fileExists: () => true };
/** @param {string} p @param {string} content @param {boolean} [owned] */
const agent = (p, content, owned = true) => ({ path: `.claude/agents/${p}.md`, content, owned });
/**
 * The fixture's implementer and tester carry Bash on purpose (they build and run tests), so a healthy install always reports
 * exactly these two warnings and nothing else.
 * @type {import('../scripts/lib/types.mjs').Issue[]}
 */
const BASH_WARNINGS = ['implementer', 'tester'].map((id) => ({
  level: 'warning', code: 'AGENT_TOOL_BASH', path: `.claude/agents/feature-${id}.md`,
  message: 'tools includes Bash, so shell commands can be run. Review it in the preview.',
}));
/** @param {import('../scripts/lib/types.mjs').Issue[]} issues */
const codes = (issues) => issues.map((i) => i.code).sort();

test('rendered output has no errors', () => {
  assert.deepEqual(validateFiles(rendered.map((f) => ({ ...f, owned: true })), okCtx).filter((i) => i.level === 'error'), []);
});

test('format problems in others\' files are warnings and policy rules do not apply', () => {
  const issues = validateFiles([{ path: '.claude/agents/My Agent.md', content: '---\nname: My Agent\npermissionMode: bypassPermissions\n---\nx', owned: false }], okCtx);
  assert.deepEqual(issues.map((i) => [i.level, i.code]), [['warning', 'AGENT_DESCRIPTION_MISSING']]);
});

test('policy violations in owned files are errors', () => {
  const content = [
    '---', 'name: bad', 'description: d', 'permissionMode: acceptEdits', 'skills:', '  - ghost', 'hooks:',
    '  NotAnEvent:', '    - hooks:', '        - type: command', '          command: echo',
    '  PreToolUse:', '    - hooks:', '        - type: http', '          url: http://x', '---', 'x',
  ].join('\n');
  const issues = validateFiles([agent('bad', content)], okCtx);
  for (const code of ['AGENT_FORBIDDEN_KEY', 'AGENT_SKILL_MISSING', 'HOOK_UNKNOWN_EVENT', 'HOOK_BAD_TYPE']) {
    assert.ok(issues.some((i) => i.code === code && i.level === 'error'), code);
  }
  assert.ok(issues.every((i) => typeof i.path === 'string'));
});

test('name mismatch and format errors', () => {
  const issues = validateFiles([agent('a-b', '---\nname: Other Name\ndescription: d\n---\nx')], okCtx);
  assert.deepEqual(codes(issues), ['AGENT_NAME_INVALID', 'AGENT_NAME_MISMATCH']);
});

test('an owned file without frontmatter is a FM_MISSING error, another\'s file is a warning', () => {
  assert.deepEqual(validateFiles([agent('x', 'plain')], okCtx).map((i) => [i.level, i.code]), [['error', 'FM_MISSING']]);
  assert.deepEqual(validateFiles([agent('x', 'plain', false)], okCtx).map((i) => [i.level, i.code]), [['warning', 'FM_MISSING']]);
});

test('FM_PARSE carries the line number', () => {
  const issues = validateFiles([agent('x', '---\nname: [unclosed\n---\nx', false)], okCtx);
  assert.equal(issues.length, 1);
  assert.equal(issues[0].code, 'FM_PARSE');
  assert.equal(issues[0].level, 'warning');
  assert.match(issues[0].message, /\d/);
});

test('skill: name mismatch, missing description, length warnings', () => {
  const skill = (/** @type {string} */ c, owned = true) => ({ path: '.claude/skills/foo/SKILL.md', content: c, owned });
  assert.deepEqual(codes(validateFiles([skill('---\nname: bar\ndescription: d\n---\nx')], okCtx)), ['SKILL_NAME_MISMATCH']);
  assert.deepEqual(validateFiles([skill('---\nname: foo\n---\nx', false)], okCtx).map((i) => [i.level, i.code]), [['warning', 'SKILL_DESCRIPTION_MISSING']]);
  const long = `---\nname: foo\ndescription: ${'x'.repeat(1600)}\n---\n${'line\n'.repeat(600)}`;
  assert.deepEqual(codes(validateFiles([skill(long)], okCtx)), ['SKILL_BODY_TOO_LONG', 'SKILL_DESCRIPTION_TOO_LONG']);
});

test('tool warnings: Bash and unknown tools only for owned files', () => {
  const c = '---\nname: x\ndescription: d\ntools: Read, Bash, Foo, mcp__srv__t\n---\nb';
  assert.deepEqual(codes(validateFiles([agent('x', c)], okCtx)), ['AGENT_TOOL_BASH', 'AGENT_TOOL_UNKNOWN']);
  assert.deepEqual(validateFiles([agent('x', c, false)], okCtx), []);
});

test('hook script path: checked in both command and args, a variable without braces is an error', () => {
  const c = [
    '---', 'name: x', 'description: d', 'hooks:', '  PreToolUse:', '    - hooks:', '        - type: command', '          command: node',
    '          args:', '            - $CLAUDE_PROJECT_DIR/.claude/hooks/harness-kit/a.mjs', '---', 'b',
  ].join('\n');
  const issues = validateFiles([agent('x', c)], { skillNames: new Set(), fileExists: () => false });
  assert.deepEqual(codes(issues), ['HOOK_SCRIPT_MISSING', 'HOOK_UNBRACED_VAR']);
  const braced = c.replace('$CLAUDE_PROJECT_DIR', '${CLAUDE_PROJECT_DIR}');
  assert.deepEqual(codes(validateFiles([agent('x', braced)], { skillNames: new Set(), fileExists: () => false })), ['HOOK_SCRIPT_MISSING']);
  assert.deepEqual(validateFiles([agent('x', braced)], okCtx), []);
});

/** Writes the rendered output + records + settings directly into a temporary project. */
function installed() {
  const additions = renderSettingsAdditions(bp, recipes);
  const hr = buildHarnessRecord(bp, rendered, { now: '2026-12-09T00:00:00Z', kitVersion: '0.1.0' });
  const pr = buildProjectRecord(null, rendered, additions, { kitVersion: '0.1.0' });
  /** @type {Record<string, string>} */
  const files = Object.fromEntries(rendered.map((f) => [f.path, f.content]));
  files[harnessRecordPath(bp.name)] = JSON.stringify(hr);
  files[PATHS.projectRecord] = JSON.stringify(pr);
  const hooks = Object.fromEntries(additions.hooks.map((h) => [h.event, [h.group]]));
  files[PATHS.settings] = JSON.stringify({ permissions: { deny: additions.denyRules }, hooks });
  return makeTempProject(files);
}

test('validateProject: a healthy installed state has no issues', () => {
  const dir = installed();
  try { assert.deepEqual(validateProject(dir), BASH_WARNINGS); } finally { removeTempProject(dir); }
});

test('validateProject: deleting a file gives FILE_MISSING, editing it gives a FILE_MODIFIED warning', () => {
  const dir = installed();
  try {
    rmSync(join(dir, '.claude/agents/feature-implementer.md'));
    const missing = validateProject(dir);
    assert.ok(missing.some((i) => i.code === 'FILE_MISSING' && i.level === 'error' && i.path === '.claude/agents/feature-implementer.md'));
    assert.ok(missing.some((i) => i.code === 'HARNESS_FLOW_AGENT_MISSING'));
    writeFileSync(join(dir, '.claude/agents/feature-implementer.md'), rendered.find((f) => f.path.endsWith('feature-implementer.md'))?.content + '\nextra note', 'utf8');
    const modified = validateProject(dir);
    assert.deepEqual(modified.map((i) => [i.level, i.code]), [['warning', 'FILE_MODIFIED'], ['warning', 'AGENT_TOOL_BASH'], ['warning', 'AGENT_TOOL_BASH']]);
    rmSync(join(dir, '.claude/skills/feature-reviewer-playbook'), { recursive: true });
    const pb = validateProject(dir).map((i) => i.code);
    assert.ok(pb.includes('HARNESS_PLAYBOOK_MISSING') && pb.includes('AGENT_SKILL_MISSING'));
  } finally { removeTempProject(dir); }
});

test('validateProject: an owned file converted to CRLF is not FILE_MODIFIED', () => {
  const dir = installed();
  try {
    const f = rendered.find((x) => x.path.endsWith('feature-implementer.md'));
    writeFileSync(join(dir, '.claude/agents/feature-implementer.md'), (f?.content ?? '').replace(/\n/g, '\r\n'), 'utf8');
    assert.deepEqual(validateProject(dir), BASH_WARNINGS);
  } finally { removeTempProject(dir); }
});

test('validateProject: broken record/settings, missing env rules, broken hook', () => {
  const dir = installed();
  try {
    writeFileSync(join(dir, PATHS.kit, 'broken.json'), '{', 'utf8');
    writeFileSync(join(dir, PATHS.settings), '{oops', 'utf8');
    assert.deepEqual(codes(validateProject(dir)), ['AGENT_TOOL_BASH', 'AGENT_TOOL_BASH', 'RECORD_PARSE', 'SETTINGS_PARSE']);
    writeFileSync(join(dir, PATHS.settings), JSON.stringify({
      hooks: { Bogus: [{ hooks: [{ type: 'command', command: 'node', args: ['$CLAUDE_PROJECT_DIR/.claude/hooks/harness-kit/none.mjs'] }] }], Stop: [{ hooks: [{ type: 'command', command: 'echo hi' }] }] },
    }), 'utf8');
    const c = codes(validateProject(dir));
    assert.deepEqual(c, ['AGENT_TOOL_BASH', 'AGENT_TOOL_BASH', 'ENV_RULES_MISSING', 'HOOK_SCRIPT_MISSING', 'HOOK_UNBRACED_VAR', 'HOOK_UNKNOWN_EVENT', 'RECORD_PARSE']);
  } finally { removeTempProject(dir); }
});

test('validateProject: another\'s agent gets warnings only, no errors', () => {
  const dir = installed();
  try {
    writeFileSync(join(dir, '.claude/agents/mine.md'), '---\nname: Mine\npermissionMode: x\n---\nb', 'utf8');
    const issues = validateProject(dir);
    assert.deepEqual(issues.map((i) => [i.level, i.code]), [['warning', 'AGENT_TOOL_BASH'], ['warning', 'AGENT_TOOL_BASH'], ['warning', 'AGENT_DESCRIPTION_MISSING']]);
  } finally { removeTempProject(dir); }
});

// ---- Fix round 1: malformed hook shapes ----
/** @param {string} hooksYaml */
const withHooks = (hooksYaml) => `---\nname: x\ndescription: d\nhooks:${hooksYaml}\n---\nb`;

test('hook structure: a handler placed directly in the group gives structure, event, and type errors', () => {
  const c = withHooks('\n  Bogus:\n    - type: http\n      url: http://x');
  assert.deepEqual(codes(validateFiles([agent('x', c)], okCtx)), ['HOOK_BAD_STRUCTURE', 'HOOK_BAD_TYPE', 'HOOK_UNKNOWN_EVENT']);
});

test('hook structure: hooks as a string or list gives HOOK_BAD_STRUCTURE', () => {
  assert.deepEqual(codes(validateFiles([agent('x', withHooks(' foo'))], okCtx)), ['HOOK_BAD_STRUCTURE']);
  assert.deepEqual(codes(validateFiles([agent('x', withHooks('\n  - a\n  - b'))], okCtx)), ['HOOK_BAD_STRUCTURE']);
});

test('hook structure: an event value that is not a group list still has its event name checked', () => {
  assert.deepEqual(codes(validateFiles([agent('x', withHooks('\n  Nope: str'))], okCtx)), ['HOOK_BAD_STRUCTURE', 'HOOK_UNKNOWN_EVENT']);
});

test('hook structure: an empty group has no handler and is allowed', () => {
  const c = withHooks('\n  PreToolUse:\n    - hooks: []');
  assert.deepEqual(validateFiles([agent('x', c)], okCtx), []);
});

test('hook structure: a malformed hook in another\'s agent gives no issue', () => {
  assert.deepEqual(validateFiles([agent('x', withHooks('\n  Bogus:\n    - type: http\n      url: u'), false)], okCtx), []);
  assert.deepEqual(validateFiles([agent('x', withHooks(' foo'), false)], okCtx), []);
});

test('validateProject: catches a kit-owned flat handler in settings.json and leaves user hooks alone', () => {
  const dir = installed();
  try {
    const flat = { type: 'command', command: 'node', args: ['${CLAUDE_PROJECT_DIR}/.claude/hooks/harness-kit/env-guard.mjs'] };
    writeFileSync(join(dir, PATHS.settings), JSON.stringify({
      permissions: { deny: renderSettingsAdditions(bp, recipes).denyRules },
      hooks: { Bogus: [flat], Stop: [{ type: 'http', url: 'u' }], Other: 'str' },
    }), 'utf8');
    assert.deepEqual(codes(validateProject(dir)), ['AGENT_TOOL_BASH', 'AGENT_TOOL_BASH', 'HOOK_BAD_STRUCTURE', 'HOOK_UNKNOWN_EVENT']);
  } finally { removeTempProject(dir); }
});
