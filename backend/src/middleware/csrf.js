import { AppError } from '../utils/errors.js';
import { safeEqual } from '../utils/crypto.js';

/**
 * Enforces a session-bound double-submit CSRF token on all state-changing API
 * requests. The token is validated against the encrypted HTTP-only session, so
 * an attacker cannot forge it from a cross-site request.
 */
export function csrfProtection(req, res, next) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();

  // No session means nothing to forge — let idempotent handlers (logout) proceed.
  if (!req.session) return next();

  const headerToken = req.get('x-csrf-token');
  const sessionToken = req.session?.csrfToken;
  if (!sessionToken || !safeEqual(headerToken || '', sessionToken)) {
    return next(
      new AppError(
        403,
        'CSRF_INVALID',
        'Your security token is missing or expired. Please refresh the page and try again.',
      ),
    );
  }
  return next();
}
