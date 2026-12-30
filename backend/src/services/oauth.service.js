import crypto from 'node:crypto';
import { env } from '../config/env.js';
import {
  GOOGLE_AUTH_URL,
  GOOGLE_CERTS_URL,
  GOOGLE_REVOKE_URL,
  GOOGLE_TOKEN_URL,
  OAUTH_SCOPES,
} from '../config/google.js';
import { httpClient } from './http.client.js';
import { AppError } from '../utils/errors.js';
import { randomToken, sha256Base64Url, signState, verifyState } from '../utils/crypto.js';

const STATE_TTL_MS = 10 * 60 * 1000;
export const OAUTH_CSRF_COOKIE = 'mycloud_oauth_state';

export function hasDriveAppDataScope(scope) {
  const scopes = typeof scope === 'string' ? scope.split(/\s+/).filter(Boolean) : [];
  return scopes.includes('https://www.googleapis.com/auth/drive.appdata');
}

export function isOAuthConfigured() {
  return Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET && !env.usingEphemeralSessionSecret);
}

export function assertOAuthConfigured() {
  // Google credentials are mandatory; the session secret may be ephemeral in dev.
  const missing = [];
  if (!env.GOOGLE_CLIENT_ID) missing.push('GOOGLE_CLIENT_ID');
  if (!env.GOOGLE_CLIENT_SECRET) missing.push('GOOGLE_CLIENT_SECRET');
  if (missing.length) {
    throw new AppError(
      503,
      'AUTH_NOT_CONFIGURED',
      `MyCloud is missing configuration: ${missing.join(', ')}.`,
    );
  }
}

/**
 * Starts the Authorization Code Flow with PKCE.
 * Returns the Google authorization URL and the signed state payload that must be
 * stored in an HTTP-only cookie for the callback to validate.
 */
export function createAuthorizationRequest() {
  const stateNonce = randomToken(24);
  const codeVerifier = randomToken(48);
  const codeChallenge = sha256Base64Url(codeVerifier);
  const now = Date.now();

  const statePayload = {
    n: stateNonce,
    v: codeVerifier,
    iat: now,
  };

  const params = new URLSearchParams({
    client_id: env.GOOGLE_CLIENT_ID,
    redirect_uri: env.GOOGLE_REDIRECT_URI,
    response_type: 'code',
    scope: OAUTH_SCOPES.join(' '),
    access_type: 'offline',
    prompt: 'consent',
    include_granted_scopes: 'true',
    state: stateNonce,
    code_challenge: codeChallenge,
    code_challenge_method: 'S256',
  });

  return {
    authorizationUrl: `${GOOGLE_AUTH_URL}?${params.toString()}`,
    signedState: signState(statePayload),
  };
}

/**
 * Validates the callback state against the signed cookie and returns the PKCE
 * verifier. Throws AppError(400, INVALID_STATE) on any mismatch.
 */
export function validateCallbackState({ stateFromGoogle, signedStateCookie }) {
  if (!stateFromGoogle || !signedStateCookie) {
    throw new AppError(400, 'INVALID_STATE', 'Missing OAuth state. Please sign in again.');
  }
  const payload = verifyState(signedStateCookie);
  if (!payload || typeof payload.n !== 'string' || typeof payload.v !== 'string') {
    throw new AppError(400, 'INVALID_STATE', 'The OAuth state could not be verified.');
  }
  if (payload.n !== stateFromGoogle) {
    throw new AppError(400, 'INVALID_STATE', 'The OAuth state does not match this browser.');
  }
  if (typeof payload.iat !== 'number' || Date.now() - payload.iat > STATE_TTL_MS) {
    throw new AppError(400, 'INVALID_STATE', 'The sign-in request expired. Please try again.');
  }
  return { codeVerifier: payload.v };
}

async function readGoogleErrorBody(response) {
  try {
    return await response.json();
  } catch {
    return {};
  }
}

/** Exchanges the authorization code for tokens. Never logs the token response. */
export async function exchangeCodeForTokens({ code, codeVerifier }) {
  let response;
  try {
    response = await httpClient.request(GOOGLE_TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        code,
        client_id: env.GOOGLE_CLIENT_ID,
        client_secret: env.GOOGLE_CLIENT_SECRET,
        redirect_uri: env.GOOGLE_REDIRECT_URI,
        grant_type: 'authorization_code',
        code_verifier: codeVerifier,
      }).toString(),
    });
  } catch {
    throw new AppError(
      502,
      'GOOGLE_UNREACHABLE',
      'Could not reach Google to complete sign-in. Check your network and try again.',
    );
  }

  const body = await readGoogleErrorBody(response);
  if (!response.ok) {
    throw new AppError(
      502,
      'TOKEN_EXCHANGE_FAILED',
      'Google rejected the sign-in request. Please try again.',
    );
  }
  if (!body.access_token) {
    throw new AppError(
      502,
      'TOKEN_EXCHANGE_FAILED',
      'Google did not return an access token. Please try again.',
    );
  }

  return normalizeTokenResponse(body, /* keep existing refresh token */ null);
}

function normalizeTokenResponse(body, existingRefreshToken) {
  const expiresInSec = Number(body.expires_in) || 3600;
  return {
    access_token: body.access_token,
    refresh_token: body.refresh_token || existingRefreshToken || null,
    expires_at: Date.now() + expiresInSec * 1000,
    // Never assume scopes Google did not report. An unknown scope is treated
    // as "not granted" so the Drive surface can prompt for reauthorization.
    scope: typeof body.scope === 'string' ? body.scope : '',
    token_type: body.token_type || 'Bearer',
    id_token: body.id_token || null,
  };
}

const EXPIRY_SKEW_MS = 60 * 1000;

export function accessTokenNeedsRefresh(tokens) {
  return !tokens?.expires_at || Date.now() >= tokens.expires_at - EXPIRY_SKEW_MS;
}

/**
 * Returns updated tokens when a refresh occurred, otherwise null.
 * Throws GOOGLE_AUTHORIZATION_REVOKED when Google says the grant is dead.
 */
export async function ensureValidTokens(tokens) {
  if (!tokens) {
    throw new AppError(401, 'SESSION_EXPIRED', 'Your session is missing credentials.');
  }
  if (!accessTokenNeedsRefresh(tokens)) return null;

  if (!tokens.refresh_token) {
    throw new AppError(
      401,
      'GOOGLE_AUTHORIZATION_REVOKED',
      'Google did not provide offline access. Disconnect and sign in again.',
    );
  }

  let response;
  try {
    response = await httpClient.request(GOOGLE_TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: env.GOOGLE_CLIENT_ID,
        client_secret: env.GOOGLE_CLIENT_SECRET,
        refresh_token: tokens.refresh_token,
        grant_type: 'refresh_token',
      }).toString(),
    });
  } catch {
    throw new AppError(
      502,
      'GOOGLE_UNREACHABLE',
      'Could not reach Google to refresh your session. Please try again.',
    );
  }

  const body = await readGoogleErrorBody(response);
  if (!response.ok) {
    const googleError = typeof body?.error === 'string' ? body.error : '';
    if (googleError === 'invalid_grant') {
      throw new AppError(
        401,
        'GOOGLE_AUTHORIZATION_REVOKED',
        'Google access was revoked. Please sign in again.',
      );
    }
    throw new AppError(
      502,
      'GOOGLE_REFRESH_FAILED',
      'Could not refresh your Google session. Please try again.',
    );
  }

  const refreshed = normalizeTokenResponse(body, tokens.refresh_token);
  // id_token from a refresh response is optional; keep identity from session instead.
  return refreshed;
}

// ---------------------------------------------------------------------------
// ID token verification (RS256 against Google's JWKS, with in-memory caching)
// ---------------------------------------------------------------------------

let jwksCache = { keys: [], fetchedAt: 0 };
const JWKS_TTL_MS = 60 * 60 * 1000;

async function getGoogleCerts() {
  if (jwksCache.keys.length && Date.now() - jwksCache.fetchedAt < JWKS_TTL_MS) {
    return jwksCache.keys;
  }
  const response = await httpClient.request(GOOGLE_CERTS_URL);
  if (!response.ok) {
    throw new AppError(502, 'GOOGLE_CERTS_UNAVAILABLE', 'Could not fetch Google signing keys.');
  }
  const body = await response.json();
  const keys = Array.isArray(body?.keys) ? body.keys : [];
  jwksCache = { keys, fetchedAt: Date.now() };
  return keys;
}

function base64UrlDecodeToJson(segment) {
  return JSON.parse(Buffer.from(segment, 'base64url').toString('utf8'));
}

/**
 * Verifies a Google-issued ID token and returns its claims.
 * Throws AppError on any verification failure.
 */
export async function verifyIdToken(idToken) {
  if (!idToken || typeof idToken !== 'string') {
    throw new AppError(
      401,
      'ID_TOKEN_MISSING',
      'Google did not return an identity token. Please try again.',
    );
  }

  const parts = idToken.split('.');
  if (parts.length !== 3) {
    throw new AppError(401, 'ID_TOKEN_INVALID', 'Google returned a malformed identity token.');
  }
  const [encodedHeader, encodedPayload, encodedSignature] = parts;

  let header;
  let claims;
  try {
    header = base64UrlDecodeToJson(encodedHeader);
    claims = base64UrlDecodeToJson(encodedPayload);
  } catch {
    throw new AppError(401, 'ID_TOKEN_INVALID', 'Google returned an unreadable identity token.');
  }

  if (header.alg !== 'RS256' || !header.kid) {
    throw new AppError(401, 'ID_TOKEN_INVALID', 'Unexpected identity token algorithm.');
  }

  const certs = await getGoogleCerts();
  const jwk = certs.find((key) => key.kid === header.kid);
  if (!jwk) {
    // Keys may have rotated; refresh once and retry.
    jwksCache = { keys: [], fetchedAt: 0 };
    const refreshedCerts = await getGoogleCerts();
    const retryKey = refreshedCerts.find((key) => key.kid === header.kid);
    if (!retryKey) {
      throw new AppError(401, 'ID_TOKEN_INVALID', 'Unknown Google signing key.');
    }
    return verifyWithKey(retryKey, encodedHeader, encodedPayload, encodedSignature, claims);
  }
  return verifyWithKey(jwk, encodedHeader, encodedPayload, encodedSignature, claims);
}

function verifyWithKey(jwk, encodedHeader, encodedPayload, encodedSignature, claims) {
  const publicKey = crypto.createPublicKey({ key: jwk, format: 'jwk' });
  const signedContent = Buffer.from(`${encodedHeader}.${encodedPayload}`);
  const signature = Buffer.from(encodedSignature, 'base64url');
  const valid = crypto.verify('RSA-SHA256', signedContent, publicKey, signature);
  if (!valid) {
    throw new AppError(401, 'ID_TOKEN_INVALID', 'Identity token signature did not verify.');
  }

  const issuerOk = claims.iss === 'accounts.google.com' || claims.iss === 'https://accounts.google.com';
  if (!issuerOk) {
    throw new AppError(401, 'ID_TOKEN_INVALID', 'Identity token issuer is not Google.');
  }
  if (claims.aud !== env.GOOGLE_CLIENT_ID) {
    throw new AppError(401, 'ID_TOKEN_INVALID', 'Identity token was issued for a different app.');
  }
  if (typeof claims.exp !== 'number' || claims.exp * 1000 <= Date.now()) {
    throw new AppError(401, 'ID_TOKEN_EXPIRED', 'Identity token has expired.');
  }
  if (!claims.sub) {
    throw new AppError(401, 'ID_TOKEN_INVALID', 'Identity token is missing the account subject.');
  }
  return claims;
}

export function identityFromClaims(claims) {
  return {
    sub: claims.sub,
    email: claims.email || '',
    emailVerified: claims.email_verified === true || claims.email_verified === 'true',
    name: claims.name || claims.email || 'Google user',
    givenName: claims.given_name || claims.name?.split(' ')?.[0] || 'there',
    familyName: claims.family_name || '',
    picture: claims.picture || '',
  };
}

/**
 * Revokes the user's Google grant. Prefers the refresh token (the long-lived
 * grant) and falls back to the access token. Treats "already revoked" as success.
 */
export async function revokeGoogleGrant(tokens) {
  const candidates = [tokens?.refresh_token, tokens?.access_token].filter(Boolean);
  if (!candidates.length) return { revoked: false, reason: 'no_token' };

  for (const token of candidates) {
    try {
      const response = await httpClient.request(GOOGLE_REVOKE_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ token }).toString(),
      });
      if (response.ok) return { revoked: true };
      const body = await readGoogleErrorBody(response);
      const googleError = typeof body?.error === 'string' ? body.error : '';
      // invalid_token means the grant is already gone — that is the desired state.
      if (response.status === 400 && googleError === 'invalid_token') {
        return { revoked: true, alreadyRevoked: true };
      }
    } catch {
      // Network failure — report as not confirmed rather than pretending.
      return { revoked: false, reason: 'network_error' };
    }
  }
  return { revoked: false, reason: 'rejected' };
}
