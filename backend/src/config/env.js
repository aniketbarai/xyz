import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const backendRoot = path.resolve(__dirname, '..', '..');
const repoRoot = path.resolve(backendRoot, '..');

// backend/.env takes precedence; root .env fills in anything remaining.
dotenv.config({ path: path.join(backendRoot, '.env') });
dotenv.config({ path: path.join(repoRoot, '.env') });

const NODE_ENV = process.env.NODE_ENV || 'development';
// A persistent token vault is optional. On diskless hosts, refresh tokens
// remain only inside the existing AES-256-GCM encrypted HttpOnly session cookie.
// Production still requires a stable SESSION_SECRET to decrypt that cookie
// across redeploys; no plaintext credential is written to the host filesystem.

// A session secret is required. In development we generate an ephemeral one so the
// UI can boot before configuration; in production missing configuration fails fast.
function resolveSessionSecret() {
  const configured = process.env.SESSION_SECRET?.trim() || '';
  if (configured) return configured;
  if (NODE_ENV === 'production') {
    throw new Error('SESSION_SECRET must be set in production.');
  }
  return crypto.randomBytes(48).toString('base64url');
}

export const env = {
  NODE_ENV,
  isProduction: NODE_ENV === 'production',
  PORT: Number(process.env.PORT) || 5000,
  GOOGLE_CLIENT_ID: process.env.GOOGLE_CLIENT_ID?.trim() || '',
  GOOGLE_CLIENT_SECRET: process.env.GOOGLE_CLIENT_SECRET?.trim() || '',
  GOOGLE_REDIRECT_URI:
    process.env.GOOGLE_REDIRECT_URI?.trim() ||
    'http://localhost:5000/api/auth/google/callback',
  FRONTEND_URL: process.env.FRONTEND_URL?.trim() || 'http://localhost:5173',
  SESSION_SECRET: resolveSessionSecret(),
  TOKEN_STORE_DIR: process.env.TOKEN_STORE_DIR?.trim() || '',
  usingEphemeralSessionSecret: !process.env.SESSION_SECRET?.trim(),
};

export const REQUIRED_CONFIG_VARS = [
  'GOOGLE_CLIENT_ID',
  'GOOGLE_CLIENT_SECRET',
  'SESSION_SECRET',
];

/** Returns names of missing credentials. Never returns secret values. */
export function getMissingConfig() {
  const missing = [];
  if (!env.GOOGLE_CLIENT_ID) missing.push('GOOGLE_CLIENT_ID');
  if (!env.GOOGLE_CLIENT_SECRET) missing.push('GOOGLE_CLIENT_SECRET');
  if (env.usingEphemeralSessionSecret) missing.push('SESSION_SECRET');
  return missing;
}
