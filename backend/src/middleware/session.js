import {
  CSRF_COOKIE,
  SESSION_COOKIE,
  clearSessionCookies,
  setSessionCookies,
} from '../utils/cookies.js';
import { decryptSession, encryptSession } from '../utils/crypto.js';

// In-memory revocation list for logged-out / disconnected session IDs.
// It avoids accepting an old copied cookie until it naturally expires, without
// introducing any external database.
const revokedSessionIds = new Set();

export function isSessionRevoked(sid) {
  return Boolean(sid && revokedSessionIds.has(sid));
}

export function sessionMiddleware(req, res, next) {
  const cookies = req.cookies || {};
  let session = null;

  const token = cookies[SESSION_COOKIE];
  if (token && !cookies[CSRF_COOKIE]) {
    // Both cookies are issued together; a missing CSRF cookie means tampering.
    clearSessionCookies(res);
  } else if (token) {
    const decrypted = decryptSession(token);
    if (
      decrypted &&
      decrypted.sid &&
      decrypted.user &&
      decrypted.tokens &&
      !isSessionRevoked(decrypted.sid)
    ) {
      session = decrypted;
    } else {
      clearSessionCookies(res);
    }
  }

  req.session = session;
  req.csrfToken = session?.csrfToken || null;

  // Persist the (possibly refreshed) encrypted session into HTTP-only cookies.
  req.saveSession = (updatedSession) => {
    req.session = updatedSession;
    req.csrfToken = updatedSession?.csrfToken || null;
    setSessionCookies(res, {
      encrypted: encryptSession(updatedSession),
      csrfToken: updatedSession.csrfToken,
    });
  };

  req.clearSession = () => {
    if (req.session?.sid) revokedSessionIds.add(req.session.sid);
    req.session = null;
    req.csrfToken = null;
    clearSessionCookies(res);
  };

  next();
}
