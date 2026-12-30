import { ensureValidTokens } from '../services/oauth.service.js';
import { AppError } from '../utils/errors.js';

/**
 * Validates the application session and keeps Google access tokens fresh.
 * If Google has revoked the refresh token, the session is cleared and the
 * client receives a specific code so the UI can prompt for a new sign-in.
 */
export async function requireAuth(req, res, next) {
  if (!req.session) {
    return next(
      new AppError(
        401,
        'SESSION_EXPIRED',
        'Your session has expired. Please sign in with Google again.',
      ),
    );
  }

  try {
    const updatedTokens = await ensureValidTokens(req.session.tokens);
    if (updatedTokens) {
      req.saveSession({ ...req.session, tokens: updatedTokens });
    }
    return next();
  } catch (error) {
    if (error.code === 'GOOGLE_AUTHORIZATION_REVOKED') {
      req.clearSession();
      return next(error);
    }
    // Transient refresh failure: keep the session but report a clear error.
    return next(error);
  }
}
