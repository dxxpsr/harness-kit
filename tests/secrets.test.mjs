// @ts-check
// Secret path tests: every pattern from the plan is caught (case-insensitively, at any depth), and ordinary source files
// with similar names are not. The scan candidate list and conventions evidence both rely on this one function.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isSecretPath } from '../scripts/lib/secrets.mjs';

test('env family, key files, credential files and anything under secrets/ are secret', () => {
  const secret = [
    // env family
    '.env', '.env.local', '.env.production', '.env.example', '.envrc', 'apps/web/.env', 'apps/web/.env.test',
    // keys and certificates
    'server.pem', 'certs/server.key', 'store.p12', 'store.pfx', 'release.jks', 'android/app/upload.keystore',
    'id_rsa', 'id_rsa.pub', '.ssh/id_dsa', 'id_ecdsa', 'keys/id_ed25519', 'id_ed25519_work',
    // tool credentials
    '.npmrc', 'packages/a/.npmrc', '.pypirc', '.netrc', '.git-credentials', 'infra/prod.tfvars',
    'credentials.json', 'config/credentials-prod.json', 'service-account.json', 'gcp/service-account-ci.json',
    // a secrets folder at any depth, including the folder itself
    'secrets/token.txt', 'config/secrets/db.yml', 'secrets/', 'a/secrets/b/c.md',
  ];
  for (const p of secret) assert.equal(isSecretPath(p), true, p);
});

test('names are compared case-insensitively', () => {
  for (const p of ['.ENV', '.Env.Local', '.ENVRC', 'Server.PEM', 'tls.KEY', 'ID_RSA', '.NPMRC', 'Credentials.JSON',
    'Service-Account-x.Json', 'prod.TFVARS', 'Secrets/token.txt', 'SECRETS/a.md']) {
    assert.equal(isSecretPath(p), true, p);
  }
});

test('a folder named like a secret file hides everything below it', () => {
  // Why: `.env/` is a common virtualenv name and `.env.d/` holds env fragments, so neither may be read through.
  for (const p of ['.env/lib/site.py', '.env.d/base.conf', 'certs/old.pem/readme.txt']) assert.equal(isSecretPath(p), true, p);
});

test('ordinary files with similar names are not secret', () => {
  const plain = [
    'src/index.ts', 'README.md', '.environment.md', 'env.ts', 'src/env/config.ts', 'environment.ts', '.envoy.yaml',
    'keyboard.ts', 'src/keys.ts', 'monkey.js', 'secrets.md', 'src/secrets.ts', 'docs/secrets-handling.md', 'secretsauce/a.js',
    'credentials.ts', 'credentials.yaml', 'service-account.md', 'my-credentials.json', 'tfvars.md', 'package.json',
    'npmrc.md', 'pem.ts', 'docs/ssh-keys.md',
  ];
  for (const p of plain) assert.equal(isSecretPath(p), false, p);
});

test('backslashes count as separators and odd input gives false', () => {
  assert.equal(isSecretPath('secrets\\token.txt'), true);
  assert.equal(isSecretPath('apps\\web\\.env'), true);
  assert.equal(isSecretPath(''), false);
  assert.equal(isSecretPath('/'), false);
  assert.equal(isSecretPath(/** @type {any} */ (null)), false);
  assert.equal(isSecretPath(/** @type {any} */ (42)), false);
});
