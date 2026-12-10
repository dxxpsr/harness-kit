// @ts-check
// Protection plans (computeProtectionPlan, `plan --protection`): the project's .env protection changed layer by layer
// (full, deny-only, off) and its exceptions changed, through plan, preview, approval and apply with backups; recorded
// entries that are no longer in settings.json as written (PROTECTION_ENTRY_NOT_FOUND); the env-guard script written,
// deleted or kept; and later installs and edits that follow the user's choice instead of the blueprint.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { computePlan } from '../scripts/lib/plan.mjs';
import { computeProtectionPlan, exceptionsOfRules, recordedProtection } from '../scripts/lib/protection.mjs';
import { applyPlan } from '../scripts/lib/apply.mjs';
import { formatPreview } from '../scripts/lib/preview.mjs';
import { validateProject } from '../scripts/lib/validate.mjs';
import { buildHookGroup, loadRecipes } from '../scripts/lib/recipes.mjs';
import { hashContent } from '../scripts/lib/fsutil.mjs';
import { loadFeatureBlueprint, loadPlanningBlueprint, makeTempProject, readText, removeTempProject, withRole } from './helpers.mjs';

/** @typedef {import('../scripts/lib/types.mjs').Blueprint} Blueprint */
/** @typedef {import('../scripts/lib/types.mjs').PlanResult} PlanResult */
/** @typedef {import('../scripts/lib/types.mjs').ProtectionLevel} ProtectionLevel */

const recipes = loadRecipes(fileURLToPath(new URL('../recipes', import.meta.url)));
const envGuard = /** @type {import('../scripts/lib/types.mjs').Recipe} */ (recipes.get('env-guard'));
const home = makeTempProject({});
const INSTALLED_AT = '2026-12-09T00:00:00Z';
const CHANGED_AT = '2026-12-10T08:30:05Z';
const STAMP_DIR = '.claude/harness-kit/backups/20261210-083005';
const SETTINGS = '.claude/settings.json';
const PROJECT_RECORD = '.claude/harness-kit/_project.json';
const ENV_GUARD = '.claude/hooks/harness-kit/env-guard.mjs';
const BASE_RULES = ['Read(**/.env)', 'Read(**/.env.*)', 'Read(**/.envrc)'];
const GUARD_COMMAND = 'node ${CLAUDE_PROJECT_DIR}/.claude/hooks/harness-kit/env-guard.mjs';

/** The env-guard hook entry an install builds for these exceptions. @param {string[]} allow */
const guardEntry = (allow) => ({ event: 'PreToolUse', group: buildHookGroup(envGuard, { allow }) });
const NONE = { denyRules: [], hooks: [] };

/**
 * A temporary project with the blueprint installed (and the given files written first).
 * @param {Blueprint} bp
 * @param {Record<string, string>} [files]
 * @returns {string}
 */
function installed(bp, files = {}) {
  const dir = makeTempProject(files);
  const plan = computePlan(dir, bp, { recipes, homeDir: home, now: INSTALLED_AT, kitVersion: '0.1.0' });
  assert.equal(plan.ok, true, JSON.stringify(plan.issues));
  assert.equal(applyPlan(dir, plan).ok, true);
  return dir;
}

/**
 * @param {string} dir
 * @param {ProtectionLevel} level
 * @param {string[]} [exceptions]
 * @returns {PlanResult}
 */
const protect = (dir, level, exceptions) => computeProtectionPlan(dir, { level, ...(exceptions ? { exceptions } : {}) }, { recipes, kitVersion: '0.1.0' });

/** Applies a plan the way the CLI does, and checks it worked. @param {string} dir @param {PlanResult} plan */
function applied(dir, plan) {
  assert.equal(plan.ok, true, JSON.stringify(plan.issues));
  const result = applyPlan(dir, plan, { now: CHANGED_AT });
  assert.equal(result.ok, true, JSON.stringify(result.issues));
  return result;
}

/** @param {string} dir @returns {Record<string, any>} */
const settingsOf = (dir) => JSON.parse(readText(dir, SETTINGS));
/** @param {string} dir @returns {import('../scripts/lib/types.mjs').ProjectRecord} */
const projectRecordOf = (dir) => JSON.parse(readText(dir, PROJECT_RECORD));
/** @param {PlanResult} plan @returns {Array<[string, string]>} */
const statuses = (plan) => plan.entries.map((e) => [e.path, e.status]);
/** @param {string} dir @returns {string[]} the codes of the errors validate reports */
const validateErrors = (dir) => validateProject(dir).filter((i) => i.level === 'error').map((i) => `${i.code} ${i.path}`);
/** @param {PlanResult} plan @returns {string[]} */
const codes = (plan) => plan.issues.map((i) => i.code);

// --- Reading the recorded protection ---

test('exceptionsOfRules reads the exception names back from the rules envExceptionRule builds, skipping anything else', () => {
  assert.deepEqual(exceptionsOfRules([...BASE_RULES, 'Read(!**/.env.example)', 'Read(!**/.env.local)', 'Read(./x)', 'Read(!**/.env.sample)']), ['.env.example', '.env.sample']);
});

test('recordedProtection: no record or not enabled is off; the hook makes it full, its absence deny-only', () => {
  assert.deepEqual(recordedProtection(null), { level: 'off', denyRules: [], hook: false, exceptions: [] });
  const ep = { enabled: true, denyRules: [...BASE_RULES, 'Read(!**/.env.example)'], hookEvent: /** @type {'PreToolUse'} */ ('PreToolUse') };
  const record = { schemaVersion: /** @type {1} */ (1), kitVersion: '0.1.0', envProtection: ep, files: [] };
  assert.equal(recordedProtection(record).level, 'full');
  assert.deepEqual(recordedProtection(record).exceptions, ['.env.example']);
  assert.equal(recordedProtection({ ...record, envProtection: { ...ep, hookEvent: null } }).level, 'deny-only');
  assert.equal(recordedProtection({ ...record, envProtection: { ...ep, enabled: false } }).level, 'off');
});

// --- Changing the level ---

test('full ⇒ deny-only ⇒ full: only the Bash check and its script go and come back, with backups; settings.json round-trips', () => {
  const dir = installed(loadFeatureBlueprint());
  try {
    const settingsFull = readText(dir, SETTINGS);
    const scriptFull = readText(dir, ENV_GUARD);

    const toDenyOnly = protect(dir, 'deny-only');
    assert.equal(toDenyOnly.ok, true, JSON.stringify(toDenyOnly.issues));
    assert.deepEqual(toDenyOnly.protection, { current: 'full', target: 'deny-only', currentExceptions: ['.env.example'], targetExceptions: ['.env.example'] });
    assert.deepEqual(statuses(toDenyOnly), [[ENV_GUARD, 'delete'], [PROJECT_RECORD, 'update']]);
    assert.equal(toDenyOnly.entries[0].diskSha256, hashContent(scriptFull));
    assert.deepEqual(toDenyOnly.settings?.removed, { denyRules: [], hooks: [guardEntry(['.env.example'])] });
    assert.deepEqual(toDenyOnly.settings?.added, NONE);
    assert.deepEqual(toDenyOnly.issues, []);
    assert.equal(toDenyOnly.edit, true);
    assert.equal(formatPreview([], toDenyOnly, recipes), [
      'Protection plan  (full ⇒ deny-only)',
      ' deny-only: deny rules keep Claude from reading .env files; no Bash check',
      ' Exceptions: .env.example',
      ' Later harness installs and edits keep this level; they add no protection of their own.',
      '',
      '[Settings · .claude/settings.json]',
      `- hooks.PreToolUse (Bash): ${GUARD_COMMAND} --allow .env.example`,
      '',
      '[Files]',
      ` [delete] ${ENV_GUARD}`,
      '   The protection no longer has the Bash check, so its script moves to the backup.',
      ` [update] ${PROJECT_RECORD}`,
      ' [changed] .claude/settings.json',
      '',
      'Backup: every replaced or deleted file is copied to .claude/harness-kit/backups/<apply time>/ first.',
      '',
      `Approval code: ${toDenyOnly.digest}`,
    ].join('\n'));

    const result = applied(dir, toDenyOnly);
    assert.deepEqual(result.deleted, [ENV_GUARD]);
    assert.equal(result.backupDir, STAMP_DIR);
    assert.deepEqual(settingsOf(dir), { permissions: { deny: [...BASE_RULES, 'Read(!**/.env.example)'] } });
    assert.equal(existsSync(join(dir, ENV_GUARD)), false);
    assert.equal(readText(dir, `${STAMP_DIR}/hooks/harness-kit/env-guard.mjs`), scriptFull);
    assert.equal(readText(dir, `${STAMP_DIR}/settings.json`), settingsFull);
    assert.deepEqual(JSON.parse(readText(dir, `${STAMP_DIR}/backup.json`)).deleted, [ENV_GUARD]);
    const record = projectRecordOf(dir);
    assert.deepEqual(record.envProtection, { enabled: true, denyRules: [...BASE_RULES, 'Read(!**/.env.example)'], hookEvent: null, choice: 'deny-only' });
    assert.equal(record.files.some((f) => f.path === ENV_GUARD), false);
    assert.deepEqual(validateErrors(dir), []);

    // The same level again changes nothing on disk.
    const again = protect(dir, 'deny-only');
    assert.deepEqual([statuses(again), again.settings], [[[PROJECT_RECORD, 'same']], null]);
    assert.ok(formatPreview([], again, recipes).includes('[Settings · .claude/settings.json]\n(no changes)\n'));

    const toFull = protect(dir, 'full');
    assert.deepEqual(toFull.protection, { current: 'deny-only', target: 'full', currentExceptions: ['.env.example'], targetExceptions: ['.env.example'] });
    assert.deepEqual(statuses(toFull), [[ENV_GUARD, 'new'], [PROJECT_RECORD, 'update']]);
    assert.deepEqual(toFull.settings?.added, { denyRules: [], hooks: [guardEntry(['.env.example'])] });
    assert.deepEqual(toFull.settings?.removed, NONE);
    const preview = formatPreview([], toFull, recipes);
    // `full` is kept like any level the user sets, so its preview says so too.
    assert.ok(preview.startsWith('Protection plan  (deny-only ⇒ full)\n full: deny rules keep Claude from reading .env files, and the Bash check asks before a Bash command that mentions one\n Exceptions: .env.example\n Later harness installs and edits keep this level; they add no protection of their own.\n\n'), preview);
    assert.ok(preview.includes(`\n+ hooks.PreToolUse (Bash): ${GUARD_COMMAND} --allow .env.example\n`), preview);
    // Only the existing settings.json is replaced (a new script is not), so the backup line stays.
    assert.ok(preview.includes('\nBackup: every replaced'), preview);
    // A second apply in the same second gets its own backup folder.
    assert.equal(applied(dir, toFull).backupDir, `${STAMP_DIR}-2`);
    assert.equal(readText(dir, SETTINGS), settingsFull);
    assert.equal(readText(dir, ENV_GUARD), scriptFull);
    const back = projectRecordOf(dir);
    assert.deepEqual(back.envProtection, { enabled: true, denyRules: [...BASE_RULES, 'Read(!**/.env.example)'], hookEvent: 'PreToolUse', choice: 'full' });
    assert.deepEqual(back.files.find((f) => f.path === ENV_GUARD), { path: ENV_GUARD, kind: 'hook-script', sha256: hashContent(scriptFull) });
    assert.deepEqual(validateErrors(dir), []);
  } finally {
    removeTempProject(dir);
  }
});

test('off and back: every recorded entry goes, the user\'s own settings stay; back on, the default or the given exceptions', () => {
  const userHook = { matcher: 'Edit', hooks: [{ type: 'command', command: 'echo edited' }] };
  const own = { model: 'x', permissions: { allow: ['Bash(npm test)'] }, hooks: { Stop: [userHook] } };
  const dir = installed(loadFeatureBlueprint(), { [SETTINGS]: `${JSON.stringify(own, null, 2)}\n` });
  try {
    const off = protect(dir, 'off');
    assert.deepEqual(off.protection, { current: 'full', target: 'off', currentExceptions: ['.env.example'], targetExceptions: [] });
    assert.deepEqual(statuses(off), [[ENV_GUARD, 'delete'], [PROJECT_RECORD, 'update']]);
    assert.deepEqual(off.settings?.removed, { denyRules: [...BASE_RULES, 'Read(!**/.env.example)'], hooks: [guardEntry(['.env.example'])] });
    const preview = formatPreview([], off, recipes);
    for (const line of [
      'Protection plan  (full ⇒ off)', ' off: no .env protection; Claude can read .env files', ' Exceptions: .env.example ⇒ none',
      '- permissions.deny: "Read(**/.env)"', '- permissions.deny: "Read(!**/.env.example)"', `- hooks.PreToolUse (Bash): ${GUARD_COMMAND} --allow .env.example`,
    ]) assert.ok(preview.split('\n').includes(line), line);
    applied(dir, off);
    assert.equal(readText(dir, SETTINGS), `${JSON.stringify(own, null, 2)}\n`);
    assert.deepEqual(projectRecordOf(dir).envProtection, { enabled: false, denyRules: [], hookEvent: null, choice: 'off' });
    assert.equal(existsSync(join(dir, ENV_GUARD)), false);
    assert.deepEqual(validateProject(dir).filter((i) => i.code === 'ENV_RULES_MISSING' || i.level === 'error'), []);

    // From off nothing is recorded, so without --env-exception turning it on starts from the default .env.example.
    assert.deepEqual(protect(dir, 'full').protection?.targetExceptions, ['.env.example']);
    assert.deepEqual(protect(dir, 'full').settings?.added.hooks, [guardEntry(['.env.example'])]);
    assert.deepEqual(protect(dir, 'deny-only').protection?.targetExceptions, ['.env.example']);
    const on = protect(dir, 'full', ['.env.example']);
    assert.deepEqual(on.protection, { current: 'off', target: 'full', currentExceptions: [], targetExceptions: ['.env.example'] });
    assert.deepEqual(statuses(on), [[ENV_GUARD, 'new'], [PROJECT_RECORD, 'update']]);
    applied(dir, on);
    assert.deepEqual(settingsOf(dir), {
      model: 'x',
      permissions: { allow: ['Bash(npm test)'], deny: [...BASE_RULES, 'Read(!**/.env.example)'] },
      hooks: { Stop: [userHook], PreToolUse: [guardEntry(['.env.example']).group] },
    });
    assert.equal(projectRecordOf(dir).envProtection.choice, 'full');
    assert.deepEqual(validateErrors(dir), []);
  } finally {
    removeTempProject(dir);
  }
});

test('a project without any record: full installs exactly what an install would; off only records the choice', () => {
  const dir = makeTempProject({});
  const reference = installed(loadFeatureBlueprint());
  try {
    const off = protect(dir, 'off');
    assert.deepEqual([statuses(off), off.settings, off.protection?.current], [[[PROJECT_RECORD, 'new']], null, 'off']);
    const full = protect(dir, 'full', ['.env.example']);
    assert.deepEqual(statuses(full), [[ENV_GUARD, 'new'], [PROJECT_RECORD, 'new']]);
    assert.equal(full.settings?.before, null);
    // A new settings.json replaces nothing, so no backup line.
    assert.equal(formatPreview([], full, recipes).includes('Backup:'), false);
    const result = applied(dir, full);
    assert.equal(result.backupDir, null);
    assert.equal(readText(dir, SETTINGS), readText(reference, SETTINGS));
    assert.equal(readText(dir, ENV_GUARD), readText(reference, ENV_GUARD));
    assert.deepEqual(projectRecordOf(dir).envProtection, { ...projectRecordOf(reference).envProtection, choice: 'full' });
  } finally {
    removeTempProject(dir);
    removeTempProject(reference);
  }
});

// --- Exceptions ---

test('changed exceptions replace the old exception rules and the hook; without --env-exception the current ones are kept', () => {
  const dir = installed(loadFeatureBlueprint());
  try {
    const plan = protect(dir, 'full', ['.env.sample', '.env.template', '.env.sample']);
    assert.deepEqual(plan.protection?.targetExceptions, ['.env.sample', '.env.template'], 'a repeated name counts once');
    assert.deepEqual(plan.settings?.removed, { denyRules: ['Read(!**/.env.example)'], hooks: [guardEntry(['.env.example'])] });
    assert.deepEqual(plan.settings?.added, { denyRules: ['Read(!**/.env.sample)', 'Read(!**/.env.template)'], hooks: [guardEntry(['.env.sample', '.env.template'])] });
    assert.deepEqual(statuses(plan), [[ENV_GUARD, 'same'], [PROJECT_RECORD, 'update']]);
    const preview = formatPreview([], plan, recipes);
    assert.ok(preview.includes('\n Exceptions: .env.example ⇒ .env.sample, .env.template\n'), preview);
    assert.ok(preview.includes([
      '[Settings · .claude/settings.json]',
      '- permissions.deny: "Read(!**/.env.example)"',
      `- hooks.PreToolUse (Bash): ${GUARD_COMMAND} --allow .env.example`,
      '+ permissions.deny: "Read(!**/.env.sample)"',
      '+ permissions.deny: "Read(!**/.env.template)"',
      `+ hooks.PreToolUse (Bash): ${GUARD_COMMAND} --allow .env.sample --allow .env.template`,
    ].join('\n')), preview);
    applied(dir, plan);
    assert.deepEqual(settingsOf(dir), {
      permissions: { deny: [...BASE_RULES, 'Read(!**/.env.sample)', 'Read(!**/.env.template)'] },
      hooks: { PreToolUse: [guardEntry(['.env.sample', '.env.template']).group] },
    });
    assert.deepEqual(projectRecordOf(dir).envProtection.denyRules, [...BASE_RULES, 'Read(!**/.env.sample)', 'Read(!**/.env.template)']);
    assert.deepEqual(validateErrors(dir), []);

    // The next change keeps them, and a deny-only protection takes exceptions too (no hook to build).
    const denyOnly = protect(dir, 'deny-only');
    assert.deepEqual(denyOnly.protection?.targetExceptions, ['.env.sample', '.env.template']);
    assert.deepEqual(denyOnly.settings?.removed, { denyRules: [], hooks: [guardEntry(['.env.sample', '.env.template'])] });
    const none = protect(dir, 'deny-only', []);
    assert.deepEqual(none.settings?.removed.denyRules, ['Read(!**/.env.sample)', 'Read(!**/.env.template)']);
  } finally {
    removeTempProject(dir);
  }
});

test('exceptions follow the blueprint rule: BP_ENV_EXCEPTION_INVALID and BP_ENV_EXCEPTIONS_TOO_MANY at --env-exception stop the plan', () => {
  const dir = installed(loadFeatureBlueprint());
  try {
    for (const level of /** @type {ProtectionLevel[]} */ (['full', 'deny-only'])) {
      const bad = protect(dir, level, ['.env.example', '.env.local']);
      assert.equal(bad.digest, '');
      assert.deepEqual(bad.issues.map((i) => [i.level, i.code, i.path]), [['error', 'BP_ENV_EXCEPTION_INVALID', '--env-exception']]);
      assert.match(bad.issues[0].message, /^The env exception "\.env\.local" cannot be used\./);
    }
    const many = protect(dir, 'full', Array.from({ length: 11 }, (_, i) => `.env.n${i}.example`));
    assert.deepEqual(many.issues.map((i) => [i.code, i.path]), [['BP_ENV_EXCEPTIONS_TOO_MANY', '--env-exception']]);
  } finally {
    removeTempProject(dir);
  }
});

// --- Entries that are not as harness-kit wrote them ---

test('a hook entry the user changed gives PROTECTION_ENTRY_NOT_FOUND and stays, and so does the script it still runs', () => {
  const dir = installed(loadFeatureBlueprint());
  try {
    const settings = settingsOf(dir);
    settings.hooks.PreToolUse[0].hooks[0].timeout = 30;
    const changed = `${JSON.stringify(settings, null, 2)}\n`;
    writeFileSync(join(dir, SETTINGS), changed);

    const plan = protect(dir, 'deny-only');
    assert.equal(plan.ok, true);
    assert.equal(plan.settings, null);
    assert.deepEqual(statuses(plan), [[PROJECT_RECORD, 'update']]);
    assert.deepEqual(plan.issues.map((i) => [i.level, i.code, i.path]), [
      ['warning', 'PROTECTION_ENTRY_NOT_FOUND', SETTINGS],
      ['warning', 'HOOK_SCRIPT_KEPT', ENV_GUARD],
    ]);
    assert.equal(plan.issues[0].message, 'harness-kit added the Bash check (the env-guard hook in hooks.PreToolUse (Bash)), but .claude/settings.json no longer holds it as written, so it was left alone. If you changed it by hand, your version stays; remove it yourself if you no longer want it.');
    assert.match(plan.issues[1].message, /^A hook in \.claude\/settings\.json still runs \.claude\/hooks\/harness-kit\/env-guard\.mjs/);
    const preview = formatPreview([], plan, recipes);
    assert.ok(preview.includes('[Settings · .claude/settings.json]\n(no changes)\n'), preview);
    assert.ok(preview.includes('[warning] PROTECTION_ENTRY_NOT_FOUND (.claude/settings.json): harness-kit added the Bash check'), preview);

    applied(dir, plan);
    assert.equal(readText(dir, SETTINGS), changed);
    assert.equal(existsSync(join(dir, ENV_GUARD)), true);
    const record = projectRecordOf(dir);
    assert.deepEqual([record.envProtection.hookEvent, record.envProtection.choice], [null, 'deny-only']);
    assert.ok(record.files.some((f) => f.path === ENV_GUARD), 'the kept script stays recorded');
    assert.deepEqual(validateErrors(dir), []);
  } finally {
    removeTempProject(dir);
  }
});

test('a deny rule removed by hand gives PROTECTION_ENTRY_NOT_FOUND when turning off; the others go', () => {
  const dir = installed(loadFeatureBlueprint());
  try {
    const settings = settingsOf(dir);
    settings.permissions.deny = settings.permissions.deny.filter((/** @type {string} */ r) => r !== 'Read(**/.envrc)');
    writeFileSync(join(dir, SETTINGS), JSON.stringify(settings, null, 2));
    const plan = protect(dir, 'off');
    assert.deepEqual(plan.issues.map((i) => [i.code, i.message]), [[
      'PROTECTION_ENTRY_NOT_FOUND',
      'harness-kit added the deny rule "Read(**/.envrc)", but permissions.deny of .claude/settings.json no longer holds it as written, so it was left alone. If you changed it by hand, your version stays; remove it yourself if you no longer want it.',
    ]]);
    assert.deepEqual(plan.settings?.removed.denyRules, ['Read(**/.env)', 'Read(**/.env.*)', 'Read(!**/.env.example)']);
    applied(dir, plan);
    assert.equal(readText(dir, SETTINGS), '{}');
    // Going back to full adds every wanted rule, the one removed by hand too.
    assert.deepEqual(protect(dir, 'full', ['.env.example']).settings?.added.denyRules, [...BASE_RULES, 'Read(!**/.env.example)']);
  } finally {
    removeTempProject(dir);
  }
});

test('the env-guard script the user edited is never deleted (HOOK_SCRIPT_KEPT) nor overwritten (BASELINE_MODIFIED_SKIPPED)', () => {
  const dir = installed(loadFeatureBlueprint());
  try {
    writeFileSync(join(dir, ENV_GUARD), `${readText(dir, ENV_GUARD)}// my change\n`);
    const denyOnly = protect(dir, 'deny-only');
    assert.deepEqual(statuses(denyOnly), [[PROJECT_RECORD, 'update']]);
    assert.deepEqual(denyOnly.issues.map((i) => [i.code, i.path]), [['HOOK_SCRIPT_KEPT', ENV_GUARD]]);
    assert.match(denyOnly.issues[0].message, /is not what harness-kit installed \(it was changed by hand\), so it was kept/);
    applied(dir, denyOnly);
    assert.equal(existsSync(join(dir, ENV_GUARD)), true);

    const full = protect(dir, 'full');
    assert.deepEqual(statuses(full), [[ENV_GUARD, 'skip'], [PROJECT_RECORD, 'update']]);
    assert.deepEqual(full.issues.map((i) => [i.code, i.path]), [['BASELINE_MODIFIED_SKIPPED', ENV_GUARD]]);
    applied(dir, full);
    assert.ok(readText(dir, ENV_GUARD).endsWith('// my change\n'));
  } finally {
    removeTempProject(dir);
  }
});

test('an older env-guard script harness-kit wrote is replaced when the Bash check comes back (update, with its disk hash)', () => {
  const dir = installed(loadFeatureBlueprint());
  try {
    applied(dir, protect(dir, 'deny-only'));
    // Simulate the script of an older kit: recorded with its hash, but no longer the recipe's source.
    const old = '// env-guard of an older harness-kit\n';
    const record = projectRecordOf(dir);
    record.files.push({ path: ENV_GUARD, kind: 'hook-script', sha256: hashContent(old) });
    writeFileSync(join(dir, PROJECT_RECORD), `${JSON.stringify(record, null, 2)}\n`);
    writeFileSync(join(dir, ENV_GUARD), old);
    const plan = protect(dir, 'full');
    assert.deepEqual(statuses(plan), [[ENV_GUARD, 'update'], [PROJECT_RECORD, 'update']]);
    assert.equal(plan.entries[0].diskSha256, hashContent(old));
    applied(dir, plan);
    assert.equal(readText(dir, ENV_GUARD), envGuard.scriptSource);
  } finally {
    removeTempProject(dir);
  }
});

test('lossy settings are refused (SETTINGS_PARSE with what to change by hand) and nothing is written', () => {
  const dir = installed(loadFeatureBlueprint());
  try {
    const lossy = readText(dir, SETTINGS).replace('{\n', '{\n  "cleanupPeriodDays": 30.0,\n');
    writeFileSync(join(dir, SETTINGS), lossy);
    const plan = protect(dir, 'deny-only');
    assert.equal(plan.ok, false);
    assert.equal(plan.settings, null);
    assert.deepEqual(plan.issues.map((i) => [i.level, i.code]), [['error', 'SETTINGS_PARSE']]);
    assert.deepEqual(statuses(plan), [[PROJECT_RECORD, 'update']]);
    const error = plan.issues[0];
    assert.match(String(error?.message), /cannot rewrite it without changing some of its values, so it was left untouched\. .*Change \.claude\/settings\.json by hand instead, then run again\. Remove: \{"hooks":\{"PreToolUse":\[/);
    assert.ok(formatPreview([], plan, recipes).includes('[Settings · .claude/settings.json]\n(cannot be changed: see SETTINGS_PARSE below)\n'));
    const result = applyPlan(dir, plan, { now: CHANGED_AT });
    assert.equal(result.ok, false);
    assert.equal(readText(dir, SETTINGS), lossy);
    assert.equal(existsSync(join(dir, '.claude/harness-kit/backups')), false);
  } finally {
    removeTempProject(dir);
  }
});

test('an unreadable project record stops the plan; a broken harness record is only a warning', () => {
  const dir = installed(loadFeatureBlueprint());
  try {
    writeFileSync(join(dir, '.claude/harness-kit/feature.json'), '{');
    const warned = protect(dir, 'deny-only');
    assert.equal(warned.ok, true);
    assert.deepEqual(warned.issues.map((i) => [i.level, i.code]), [['warning', 'RECORD_PARSE']]);
    writeFileSync(join(dir, PROJECT_RECORD), '{');
    const blocked = protect(dir, 'deny-only');
    assert.equal(blocked.digest, '');
    assert.deepEqual(blocked.issues.map((i) => [i.level, i.code, i.path]), [
      ['error', 'RECORD_PARSE', PROJECT_RECORD], ['warning', 'RECORD_PARSE', '.claude/harness-kit/feature.json'],
    ]);
  } finally {
    removeTempProject(dir);
  }
});

test('the approval code follows the disk: a script that changes after the plan gives another code', () => {
  const dir = installed(loadFeatureBlueprint());
  try {
    const before = protect(dir, 'deny-only').digest;
    assert.equal(protect(dir, 'deny-only').digest, before);
    assert.notEqual(protect(dir, 'off').digest, before);
    writeFileSync(join(dir, ENV_GUARD), '// changed\n');
    assert.notEqual(protect(dir, 'deny-only').digest, before);
  } finally {
    removeTempProject(dir);
  }
});

// --- Later installs and edits follow the choice ---

test('after deny-only, a later install adds no hook and no script, and its preview says the protection is kept as set', () => {
  const dir = installed(loadFeatureBlueprint());
  try {
    applied(dir, protect(dir, 'deny-only'));
    const settingsBefore = readText(dir, SETTINGS);
    const install = computePlan(dir, loadPlanningBlueprint(), { recipes, homeDir: home, now: CHANGED_AT, kitVersion: '0.1.0' });
    assert.equal(install.ok, true, JSON.stringify(install.issues));
    assert.equal(install.protectionChoice, 'deny-only');
    assert.equal(install.settings, null);
    assert.equal(install.entries.some((e) => e.path === ENV_GUARD), false);
    const preview = formatPreview(loadPlanningBlueprint(), install, recipes);
    assert.ok(preview.split('\n')[0].endsWith('· project protection kept as you set it (deny-only))'), preview);
    assert.ok(preview.includes('[Project protection (shared) · installed once, kept when harnesses are removed]\n kept as you set it (deny-only); this plan does not change it\n'), preview);
    assert.equal(applyPlan(dir, install).ok, true);
    assert.equal(readText(dir, SETTINGS), settingsBefore);
    assert.equal(existsSync(join(dir, ENV_GUARD)), false);
    const record = projectRecordOf(dir);
    assert.deepEqual(record.envProtection, { enabled: true, denyRules: [...BASE_RULES, 'Read(!**/.env.example)'], hookEvent: null, choice: 'deny-only' });

    // An edit of an installed harness follows it too.
    const edit = computePlan(dir, withRole(loadFeatureBlueprint(), 'docs'), { recipes, homeDir: home, now: CHANGED_AT, kitVersion: '0.1.0', edit: true });
    assert.equal(edit.ok, true, JSON.stringify(edit.issues));
    assert.deepEqual([edit.protectionChoice, edit.settings, edit.entries.some((e) => e.path === ENV_GUARD)], ['deny-only', null, false]);
    assert.ok(formatPreview(withRole(loadFeatureBlueprint(), 'docs'), edit, recipes).includes('\n kept as you set it (deny-only); this plan does not change it\n'));
  } finally {
    removeTempProject(dir);
  }
});

test('after the user sets the protection (off, then full), later installs and edits leave it as set', () => {
  const dir = installed(loadFeatureBlueprint());
  try {
    applied(dir, protect(dir, 'off'));
    const install = computePlan(dir, loadPlanningBlueprint(), { recipes, homeDir: home, now: CHANGED_AT, kitVersion: '0.1.0' });
    assert.deepEqual([install.ok, install.protectionChoice, install.settings], [true, 'off', null]);
    assert.equal(install.entries.some((e) => e.path === ENV_GUARD), false);
    assert.ok(formatPreview(loadPlanningBlueprint(), install, recipes).includes('\n kept as you set it (off); this plan does not change it\n'));
    assert.equal(applyPlan(dir, install).ok, true);
    assert.equal(readText(dir, SETTINGS), '{}\n');
    assert.deepEqual(projectRecordOf(dir).envProtection, { enabled: false, denyRules: [], hookEvent: null, choice: 'off' });

    // After the user set full, a later edit whose blueprint asks for other exceptions still leaves the protection
    // exactly as the user set it: no second env-guard hook, no new deny rule.
    applied(dir, protect(dir, 'full', ['.env.example']));
    const settingsBefore = readText(dir, SETTINGS);
    const edited = loadPlanningBlueprint();
    edited.entry.description += ' Also for newsletters.';
    edited.projectBaseline.envExceptions = ['.env.sample'];
    const again = computePlan(dir, edited, { recipes, homeDir: home, now: CHANGED_AT, kitVersion: '0.1.0', edit: true });
    assert.equal(again.ok, true, JSON.stringify(again.issues));
    assert.deepEqual([again.protectionChoice, again.settings], ['full', null]);
    assert.equal(again.entries.some((e) => e.path === ENV_GUARD), false);
    assert.ok(formatPreview(edited, again, recipes).includes('\n kept as you set it (full); this plan does not change it\n'));
    assert.equal(applyPlan(dir, again, { now: CHANGED_AT }).ok, true);
    assert.equal(readText(dir, SETTINGS), settingsBefore);
  } finally {
    removeTempProject(dir);
  }
});
