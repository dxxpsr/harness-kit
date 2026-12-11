// @ts-check
// Change summary tests: each line kind of the `[Changes · <name>]` block of an edit preview, its order, and
// `(no changes)`. describeChanges compares the recorded blueprint with the new one and never changes either.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { describeChanges } from '../scripts/lib/changes.mjs';
import { loadRecipes } from '../scripts/lib/recipes.mjs';
import { loadBlogPair, loadConventionsBlueprint, loadFeatureBlueprint, loadPlanningBlueprint, withRole, withoutRole } from './helpers.mjs';

/** @typedef {import('../scripts/lib/types.mjs').Blueprint} Blueprint */

const recipes = loadRecipes(fileURLToPath(new URL('../recipes', import.meta.url)));

/**
 * A copy of the blueprint changed by `change`.
 * @param {Blueprint} bp
 * @param {(copy: Blueprint) => void} change
 * @returns {Blueprint}
 */
function changed(bp, change) {
  const copy = structuredClone(bp);
  change(copy);
  return copy;
}

test('the same blueprint has no changes; fields the renderer does not use are not compared', () => {
  const bp = loadFeatureBlueprint();
  assert.deepEqual(describeChanges(bp, loadFeatureBlueprint(), recipes), ['(no changes)']);
  const other = changed(bp, (c) => {
    c.goal.summary = 'Another summary';
    c.language = 'ko';
    c.projectBaseline = { envProtection: false, envExceptions: [] };
  });
  assert.deepEqual(describeChanges(bp, other, recipes), ['(no changes)']);
});

test('roles: an added role with its agent and responsibility, a removed role, and the changed fields in a fixed order', () => {
  const bp = loadFeatureBlueprint();
  assert.deepEqual(describeChanges(bp, withRole(bp, 'documenter'), recipes), [
    '+ role documenter (feature-documenter · Writing the documentation (documenter.md))',
    '~ workflow: planner → implementer → tester → reviewer ⇒ planner → implementer → tester → documenter → reviewer',
  ]);
  assert.deepEqual(describeChanges(bp, withoutRole(bp, 'tester'), recipes), [
    '- role tester',
    '~ workflow: planner → implementer → tester → reviewer ⇒ planner → implementer → reviewer',
  ]);
  const every = changed(bp, (c) => {
    const r = c.roles[0];
    r.playbook.body += 'More.\n';
    r.body += 'More.\n';
    r.tools = [...r.tools, 'Bash'];
    r.responsibility = 'Planning';
    r.description = 'Plans.';
    r.title = 'Lead planner';
  });
  assert.deepEqual(describeChanges(bp, every, recipes), ['~ role planner: title, description, responsibility, tools, body, playbook']);
  assert.deepEqual(describeChanges(bp, changed(bp, (c) => { c.roles[1].playbook.description = 'x'; }), recipes), ['~ role implementer: playbook']);
});

test('workflow: the order of roles, or the step whose input or output changed when the order stays', () => {
  const bp = loadFeatureBlueprint();
  const swapped = changed(bp, (c) => {
    c.flow[2].role = 'reviewer';
    c.flow[3].role = 'tester';
  });
  assert.deepEqual(describeChanges(bp, swapped, recipes), ['~ workflow: planner → implementer → tester → reviewer ⇒ planner → implementer → reviewer → tester']);
  const renamed = changed(bp, (c) => {
    c.flow[0].output = 'spec.md';
    c.flow[1].input = 'spec.md';
    c.flow[2].input = 'spec.md and changes.md';
  });
  assert.deepEqual(describeChanges(bp, renamed, recipes), [
    '~ workflow step 1 (planner): output',
    '~ workflow step 2 (implementer): input',
    '~ workflow step 3 (tester): input',
  ]);
  assert.deepEqual(describeChanges(bp, changed(bp, (c) => { c.flow[3].input = 'x'; c.flow[3].output = 'y.md'; }), recipes), ['~ workflow step 4 (reviewer): input, output']);
});

test('hooks are matched by recipe and scope: added, removed, and changed parameters', () => {
  const bp = loadFeatureBlueprint();
  const next = changed(bp, (c) => {
    c.hooks[0].params = { checklist: ['Every changed file reviewed'] };
    c.hooks.push({ recipe: 'bash-confirm', scope: 'role:implementer', params: {} });
  });
  assert.deepEqual(describeChanges(bp, next, recipes), [
    '~ hook Output check on reviewer scope: parameters',
    '+ hook Dangerous command check on implementer scope',
  ]);
  // The same recipe on another scope is another hook.
  const moved = changed(bp, (c) => { c.hooks[0].scope = 'entry'; });
  assert.deepEqual(describeChanges(bp, moved, recipes), ['- hook Output check on reviewer scope', '+ hook Output check on entry skill scope']);
  // Removed hooks come first, in their previous order.
  const removed = changed(next, (c) => { c.hooks = []; });
  assert.deepEqual(describeChanges(next, removed, recipes), ['- hook Output check on reviewer scope', '- hook Dangerous command check on implementer scope']);
});

test('two hooks of one recipe and scope: the unchanged one is paired first, so only the other is reported', () => {
  const bp = changed(loadFeatureBlueprint(), (c) => {
    c.hooks.push({ recipe: 'output-check', scope: 'role:reviewer', params: { checklist: ['Second list'] } });
  });
  const withoutFirst = changed(bp, (c) => { c.hooks.shift(); });
  assert.deepEqual(describeChanges(bp, withoutFirst, recipes), ['- hook Output check on reviewer scope']);
  const secondChanged = changed(bp, (c) => { c.hooks[1].params = { checklist: ['Changed'] }; });
  assert.deepEqual(describeChanges(bp, secondChanged, recipes), ['~ hook Output check on reviewer scope: parameters']);
  // A recipe the recipes do not know shows its id.
  assert.deepEqual(describeChanges(loadFeatureBlueprint(), bp, new Map()), ['+ hook output-check on reviewer scope']);
});

test('order only: roles or hooks in another order get a role order or hook order line instead of (no changes)', () => {
  const bp = changed(loadFeatureBlueprint(), (c) => {
    c.hooks.push({ recipe: 'bash-confirm', scope: 'role:implementer', params: {} });
  });
  const rolesSwapped = changed(bp, (c) => { c.roles = [c.roles[1], c.roles[0], ...c.roles.slice(2)]; });
  assert.deepEqual(describeChanges(bp, rolesSwapped, recipes), ['~ role order: planner, implementer, tester, reviewer ⇒ implementer, planner, tester, reviewer']);
  const hooksSwapped = changed(bp, (c) => { c.hooks.reverse(); });
  assert.deepEqual(describeChanges(bp, hooksSwapped, recipes), ['~ hook order']);
  // A role added at the end or removed keeps the order of the others: no order line.
  assert.ok(!describeChanges(bp, withRole(bp, 'documenter'), recipes).some((l) => l.startsWith('~ role order')));
  assert.ok(!describeChanges(bp, withoutRole(bp, 'planner'), recipes).some((l) => l.startsWith('~ role order')));
  // Added and reordered: the order line shows every id before and after, after the role lines.
  const both = changed(withRole(bp, 'documenter'), (c) => { c.roles.reverse(); });
  assert.deepEqual(describeChanges(bp, both, recipes).slice(0, 2), [
    '+ role documenter (feature-documenter · Writing the documentation (documenter.md))',
    '~ role order: planner, implementer, tester, reviewer ⇒ documenter, reviewer, tester, implementer, planner',
  ]);
  // A changed hook moved in front of an unchanged one: its parameters line, then the order line.
  const movedChanged = changed(bp, (c) => {
    c.hooks.reverse();
    c.hooks[1].params = { checklist: ['Only this'] };
  });
  assert.deepEqual(describeChanges(bp, movedChanged, recipes), ['~ hook Output check on reviewer scope: parameters', '~ hook order']);
});

test('interview: the number of questions before and after, also when only a question changed', () => {
  const bp = loadPlanningBlueprint();
  const more = changed(bp, (c) => { c.interview = [...(c.interview ?? []), 'Who reviews it?']; });
  assert.deepEqual(describeChanges(bp, more, recipes), ['~ interview: 4 questions ⇒ 5']);
  const reworded = changed(bp, (c) => { (c.interview ?? [])[0] = 'Who is the reader?'; });
  assert.deepEqual(describeChanges(bp, reworded, recipes), ['~ interview: 4 questions ⇒ 4']);
});

test('code conventions: the rule counts, with the analysis date of the new conventions', () => {
  const conv = loadConventionsBlueprint();
  const plain = changed(conv, (c) => { delete c.conventions; });
  assert.deepEqual(describeChanges(plain, conv, recipes), ['~ code conventions: 0 rules ⇒ 4 (analyzed 2026-12-09)']);
  assert.deepEqual(describeChanges(conv, plain, recipes), ['~ code conventions: 4 rules ⇒ 0']);
  // null counts as absent, like in the blueprint.
  assert.deepEqual(describeChanges(plain, changed(plain, (c) => { c.conventions = null; }), recipes), ['(no changes)']);
  const fresh = changed(conv, (c) => {
    const conventions = /** @type {import('../scripts/lib/types.mjs').Conventions} */ (c.conventions);
    conventions.analyzedAt = '2026-12-10';
    conventions.sections[0].rules.pop();
  });
  assert.deepEqual(describeChanges(conv, fresh, recipes), ['~ code conventions: 4 rules ⇒ 3 (analyzed 2026-12-10)']);
  // A change to which roles load the skill is a conventions change too.
  const roles = changed(conv, (c) => { if (c.conventions) c.conventions.roles = ['implementer']; });
  assert.deepEqual(describeChanges(conv, roles, recipes), ['~ code conventions: 4 rules ⇒ 4 (analyzed 2026-12-09)']);
});

test('links in the words of the links block; none when absent, null or empty', () => {
  const [planning, execution] = loadBlogPair();
  const unlinked = changed(execution, (c) => { delete c.links; });
  assert.deepEqual(describeChanges(unlinked, execution, recipes), ['~ links: none ⇒ builds from /blog-plan']);
  assert.deepEqual(describeChanges(execution, changed(execution, (c) => { c.links = null; }), recipes), ['~ links: builds from /blog-plan ⇒ none']);
  const more = changed(planning, (c) => { c.links = { feeds: ['blog', 'newsletter'] }; });
  assert.deepEqual(describeChanges(planning, more, recipes), ['~ links: feeds /blog ⇒ feeds /blog, /newsletter']);
  assert.deepEqual(describeChanges(unlinked, changed(unlinked, (c) => { c.links = null; }), recipes), ['(no changes)']);
});

test('entry: the changed fields among description, body and argument hint', () => {
  const bp = loadFeatureBlueprint();
  const all = changed(bp, (c) => {
    c.entry.argumentHint = '[request]';
    c.entry.body += 'More.\n';
    c.entry.description = 'Starts it.';
  });
  assert.deepEqual(describeChanges(bp, all, recipes), ['~ entry: description, body, argument hint']);
  assert.deepEqual(describeChanges(bp, changed(bp, (c) => { delete c.entry.argumentHint; }), recipes), ['~ entry: argument hint']);
});

test('output folder and kind', () => {
  const bp = loadFeatureBlueprint();
  assert.deepEqual(describeChanges(bp, changed(bp, (c) => { c.workDir = 'work/features'; }), recipes), ['~ output folder: .work/sdd ⇒ work/features']);
  // The rounds and the test-first commands are said with their values.
  assert.deepEqual(describeChanges(bp, changed(bp, (c) => { c.fixRounds = 3; c.tdd = { testCommand: 'npm test', verifyCommands: ['npm run lint'] }; }), recipes), [
    '~ fix rounds: 2 ⇒ 3', '~ test-first commands: none ⇒ npm test · npm run lint',
  ]);
  // A role's model and area, and a step's stage, are fields like the others.
  assert.deepEqual(describeChanges(bp, changed(bp, (c) => { c.roles[1].model = 'sonnet'; c.roles[1].area = 'web'; }), recipes), ['~ role implementer: model, area']);
  assert.deepEqual(describeChanges(bp, changed(bp, (c) => { c.flow[2].stage = 'verify'; c.flow[3].stage = 'build'; }), recipes), [
    '~ workflow step 3 (tester): stage', '~ workflow step 4 (reviewer): stage',
  ]);
  const planning = loadPlanningBlueprint();
  const asExecution = changed(planning, (c) => {
    c.kind = 'execution';
    c.workDir = '.work/plan';
    delete c.outputsDir;
    delete c.interview;
  });
  assert.deepEqual(describeChanges(planning, asExecution, recipes), ['~ kind: planning ⇒ execution', '~ interview: 4 questions ⇒ 0']);
});

test('several changes come in a fixed order, and neither blueprint is changed', () => {
  const [, execution] = loadBlogPair();
  const before = structuredClone(execution);
  const next = changed(withRole(execution, 'social'), (c) => {
    c.roles[0].body += 'More.\n';
    c.hooks.splice(1, 1);
    c.hooks.push({ recipe: 'protect-paths', scope: 'entry', params: { paths: ['posts/published'] } });
    c.conventions = {
      analyzedAt: '2026-12-10', commit: null, roles: ['editor'],
      sections: [{ title: 'Style', rules: [{ text: 'Headings use sentence case.', evidence: ['posts/a.md'], confidence: 'high' }] }],
    };
    c.links = null;
    c.entry.description = 'Writes a post.';
    c.workDir = 'work/posts';
  });
  const after = structuredClone(next);
  assert.deepEqual(describeChanges(execution, next, recipes), [
    '~ role writer: body',
    '+ role social (blog-social · Writing the documentation (social.md))',
    '~ workflow: writer → editor → writer ⇒ writer → editor → social → writer',
    '- hook Output check on editor scope',
    '+ hook Protected paths on entry skill scope',
    '~ code conventions: 0 rules ⇒ 1 (analyzed 2026-12-10)',
    '~ links: builds from /blog-plan ⇒ none',
    '~ entry: description',
    '~ output folder: .work/sdd ⇒ work/posts',
  ]);
  assert.deepEqual([execution, next], [before, after]);
});
