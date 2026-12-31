import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { env } from '../config/env.js';
import { encryptSession, decryptSession } from '../utils/crypto.js';

/**
 * Encrypted server-side refresh-token backup. This is credential storage, NOT
 * business data: CRM records only live in Google Drive. Filenames are SHA-256
 * digests of Google subject IDs; no PII or plaintext tokens appear on disk.
 * Files are written atomically with 0600 permissions in a 0700 directory.
 * The file content uses the existing AES-256-GCM session encryption key.
 */
function fileFor(sub) {
  if (!env.TOKEN_STORE_DIR) return null;
  const name = crypto.createHash('sha256').update(sub).digest('hex') + '.enc';
  return path.join(env.TOKEN_STORE_DIR, name);
}

function ensureDirectory() {
  if (!env.TOKEN_STORE_DIR) return;
  fs.mkdirSync(env.TOKEN_STORE_DIR, { recursive: true, mode: 0o700 });
  const stat = fs.lstatSync(env.TOKEN_STORE_DIR);
  if (!stat.isDirectory() || stat.isSymbolicLink() || (stat.mode & 0o077)) {
    throw new Error('TOKEN_STORE_DIR must be a private directory (chmod 700).');
  }
}

export function saveRefreshToken(sub, refreshToken) {
  if (!env.TOKEN_STORE_DIR || !refreshToken) return;
  ensureDirectory();
  const target = fileFor(sub);
  const temporary = `${target}.${crypto.randomBytes(8).toString('hex')}.tmp`;
  try {
    fs.writeFileSync(temporary, encryptSession({ sub, refreshToken }), { mode: 0o600, flag: 'wx' });
    fs.renameSync(temporary, target);
  } finally {
    try { fs.unlinkSync(temporary); } catch { /* already renamed */ }
  }
}

export function readRefreshToken(sub) {
  const target = fileFor(sub);
  if (!target) return null;
  try {
    const stat = fs.lstatSync(target);
    if (!stat.isFile() || stat.isSymbolicLink() || (stat.mode & 0o077)) return null;
    const data = decryptSession(fs.readFileSync(target, 'utf8'));
    return data?.sub === sub && typeof data.refreshToken === 'string' ? data.refreshToken : null;
  } catch { return null; }
}

export function deleteRefreshToken(sub) {
  const target = fileFor(sub);
  if (target) try { fs.unlinkSync(target); } catch (error) { if (error.code !== 'ENOENT') throw error; }
}
