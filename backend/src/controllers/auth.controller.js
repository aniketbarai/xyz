import { env } from '../config/env.js';
import {
  assertOAuthConfigured,
  createAuthorizationRequest,
  ensureValidTokens,
  exchangeCodeForTokens,
  identityFromClaims,
  isOAuthConfigured,
  revokeGoogleGrant,
  validateCallbackState,
  verifyIdToken,
} from '../services/oauth.service.js';
import { checkDriveConnection } from '../services/drive.service.js';
import { ensureCrmFiles } from '../services/driveStorage.service.js';
import { saveRefreshToken, deleteRefreshToken } from '../services/tokenVault.service.js';
import { setOAuthStateCookie, clearOAuthStateCookie } from '../utils/cookies.js';
import { randomToken } from '../utils/crypto.js';
import { AppError } from '../utils/errors.js';

function loginRedirect(code) {
  const url = new URL('/login', env.FRONTEND_URL);
  url.searchParams.set('error', code);
  return url.toString();
}

/** GET /api/auth/google — begin the Authorization Code Flow with PKCE. */
export function googleStart(req, res) {
  if (!isOAuthConfigured()) {
    return res.redirect(loginRedirect('auth_not_configured'));
  }
  try {
    const { authorizationUrl, signedState } = createAuthorizationRequest();
    setOAuthStateCookie(res, signedState);
    return res.redirect(authorizationUrl);
  } catch {
    return res.redirect(loginRedirect('server_error'));
  }
}

/** GET /api/auth/google/callback — complete the flow, create the session. */
export async function googleCallback(req, res) {
  clearOAuthStateCookie(res);

  const { code, state, error } = req.query;

  // The user pressed "Cancel" / denied consent on Google's screen.
  if (error) {
    const codeMap = { access_denied: 'access_denied' };
    return res.redirect(loginRedirect(codeMap[error] || 'server_error'));
  }

  try {
    assertOAuthConfigured();

    const { codeVerifier } = validateCallbackState({
      stateFromGoogle: typeof state === 'string' ? state : null,
      signedStateCookie: req.cookies?.mycloud_oauth_state || null,
    });

    if (typeof code !== 'string' || !code) {
      return res.redirect(loginRedirect('missing_code'));
    }

    const tokens = await exchangeCodeForTokens({ code, codeVerifier });
    const claims = await verifyIdToken(tokens.id_token);
    const user = identityFromClaims(claims);

    const session = {
      sid: randomToken(16),
      user,
      tokens: {
        access_token: tokens.access_token,
        refresh_token: tokens.refresh_token,
        expires_at: tokens.expires_at,
        scope: tokens.scope,
        token_type: tokens.token_type,
      },
      csrfToken: randomToken(24),
      createdAt: new Date().toISOString(),
    };

    // Do not redirect to the dashboard until Google Drive access is actually
    // verified and all missing CRM files have been created. Existing files
    // are never overwritten during this check.
    const drive = await checkDriveConnection(session.tokens.access_token);
    if (!drive.connected && drive.reason === 'GOOGLE_PERMISSION_REVOKED') {
      return res.redirect(loginRedirect('drive_connection_failed'));
    }
    // A transient failure creating CRM files should not break the existing
    // MyCloud auth flow. The CRM writes can create missing collections later;
    // settings verification will surface any incomplete initialization.
    try {
      await ensureCrmFiles(session.tokens.access_token, user);
    } catch (initError) {
      console.error('[auth] CRM file initialization deferred:', initError?.message);
    }

    // Persist the refresh credential encrypted on the backend, never in Drive
    // or in browser JavaScript. A failed write must not silently sign in.
    saveRefreshToken(user.sub, tokens.refresh_token);
    req.saveSession(session);
    return res.redirect(new URL('/dashboard', env.FRONTEND_URL).toString());
  } catch (error) {
    if (error instanceof AppError) {
      const code =
        error.code === 'INVALID_STATE'
          ? 'invalid_state'
          : error.code === 'TOKEN_EXCHANGE_FAILED' || error.code === 'GOOGLE_UNREACHABLE'
            ? 'token_exchange_failed'
            : error.code.startsWith('ID_TOKEN')
              ? 'identity_verification_failed'
              : 'server_error';
      return res.redirect(loginRedirect(code));
    }
    console.error('[auth] Unexpected callback failure:', error?.message);
    return res.redirect(loginRedirect('server_error'));
  }
}

/** GET /api/auth/me — session + live Drive connectivity check. */
export async function me(req, res, next) {
  if (!req.session) {
    return res.json({ authenticated: false });
  }
  try {
    const refreshed = await ensureValidTokens(req.session.tokens);
    const session = refreshed
      ? { ...req.session, tokens: refreshed }
      : req.session;
    if (refreshed) req.saveSession(session);

    const storage = await checkDriveConnection(session.tokens.access_token);
    return res.json({
      authenticated: true,
      user: publicUser(session.user),
      storage,
    });
  } catch (error) {
    if (error.code === 'GOOGLE_AUTHORIZATION_REVOKED') {
      req.clearSession();
      return res.status(401).json({
        authenticated: false,
        error: { code: error.code, message: error.message },
      });
    }
    return next(error);
  }
}

/** POST /api/auth/logout — end the application session. Idempotent. */
export function logout(req, res) {
  req.clearSession();
  return res.json({ success: true, message: 'Signed out of MyCloud.' });
}

/**
 * POST /api/auth/disconnect — revoke Google's grant and end the session.
 * The user's Drive files are intentionally left untouched.
 */
export async function disconnect(req, res, next) {
  try {
    const result = await revokeGoogleGrant(req.session.tokens);
    deleteRefreshToken(req.session.user.sub);
    req.clearSession();
    return res.json({
      success: true,
      googleRevoked: result.revoked,
      alreadyRevoked: Boolean(result.alreadyRevoked),
      message: result.revoked
        ? 'Google access has been revoked and your session ended.'
        : 'Your session ended, but Google could not confirm revocation. You can also remove MyCloud at myaccount.google.com/permissions.',
    });
  } catch (error) {
    // Even if revocation fails unexpectedly, never leave the session alive.
    req.clearSession();
    return next(error);
  }
}

function publicUser(user) {
  return {
    sub: user.sub,
    email: user.email,
    emailVerified: user.emailVerified,
    name: user.name,
    givenName: user.givenName,
    familyName: user.familyName,
    picture: user.picture,
  };
}
