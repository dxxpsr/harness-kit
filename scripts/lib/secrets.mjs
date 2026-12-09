// @ts-check
// Secret path patterns: which project files must never be read or offered for reading.
// Why a separate module: the scan candidate list and the conventions evidence check must agree on exactly the same set, so a
// file that is kept out of analysis can never come back as evidence. It is a pure function on the path: no file is opened.

// File names that are secret as a whole (compared lowercase).
const SECRET_NAMES = new Set(['.env', '.envrc', '.npmrc', '.pypirc', '.netrc', '.git-credentials']);

// Name prefixes: env variants (`.env.local`) and SSH private keys (`id_rsa`, `id_ed25519_work`; `.pub` is caught too,
// which costs nothing and keeps the rule simple).
const SECRET_NAME_PREFIXES = ['.env.', 'id_rsa', 'id_dsa', 'id_ecdsa', 'id_ed25519'];

// Extensions of key stores, certificates and Terraform variable files (which usually hold credentials).
const SECRET_EXTENSIONS = ['.pem', '.key', '.p12', '.pfx', '.jks', '.keystore', '.tfvars'];

// JSON files named like cloud credentials (`credentials.json`, `service-account-prod.json`).
const SECRET_JSON_PREFIXES = ['credentials', 'service-account'];

// A folder with this name holds secrets by convention, so everything below it is secret whatever the file is called.
const SECRET_FOLDER = 'secrets';

/**
 * Whether one path segment is named like a secret file. `segment` must already be lowercase.
 * @param {string} segment
 * @returns {boolean}
 */
function isSecretName(segment) {
  if (SECRET_NAMES.has(segment)) return true;
  if (SECRET_NAME_PREFIXES.some((p) => segment.startsWith(p))) return true;
  if (SECRET_EXTENSIONS.some((ext) => segment.endsWith(ext))) return true;
  return segment.endsWith('.json') && SECRET_JSON_PREFIXES.some((p) => segment.startsWith(p));
}

/**
 * Whether a project-relative POSIX path is a secret file (or a secret folder, when it ends with `/`).
 * Names are compared case-insensitively (`.ENV`, `Server.PEM`), because case-insensitive file systems open them all the same.
 * Every segment is checked, not just the last: a folder named like a secret file (`.env/` used as a virtualenv, `.env.d/`)
 * holds the same kind of content, and a walk that prunes such a folder never lists what is inside it.
 * Backslashes count as separators too, so a Windows-style path cannot slip a `secrets\` folder past the check.
 * A non-string or empty value is not a path and gives false.
 * @param {string} relPosixPath e.g. `apps/web/.env.local`, `secrets/token.txt`, `config/secrets/`
 * @returns {boolean}
 */
export function isSecretPath(relPosixPath) {
  if (typeof relPosixPath !== 'string' || relPosixPath === '') return false;
  const lower = relPosixPath.toLowerCase();
  const segments = lower.split(/[\\/]/).filter((s) => s !== '');
  if (segments.length === 0) return false;
  if (segments.some(isSecretName)) return true;
  // Folders are every segment but the last, plus the last one when the path ends with a separator (`secrets/`).
  const folders = /[\\/]$/.test(lower) ? segments : segments.slice(0, -1);
  return folders.includes(SECRET_FOLDER);
}
