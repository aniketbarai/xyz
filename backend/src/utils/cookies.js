import { env } from '../config/env.js';

export const SESSION_COOKIE = 'mycloud_session';
export const CSRF_COOKIE = 'mycloud_csrf';
export const OAUTH_STATE_COOKIE = 'mycloud_oauth_state';

const SESSION_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000; // 7 days
const OAUTH_STATE_MAX_AGE_MS = 10 * 60 * 1000; // 10 minutes

function baseCookieOptions(maxAge) {
  return {
    httpOnly: true,
    secure: env.isProduction,
    sameSite: 'lax',
    path: '/',
    maxAge,
  };
}

export function setSessionCookies(res, session) {
  res.cookie(SESSION_COOKIE, session.encrypted, baseCookieOptions(SESSION_MAX_AGE_MS));
  // Double-submit CSRF token readable by our own JS; it is also bound to the
  // encrypted session so a forged cookie alone cannot pass validation.
  res.cookie(
    CSRF_COOKIE,
    session.csrfToken,
    { ...baseCookieOptions(SESSION_MAX_AGE_MS), httpOnly: false },
  );
}

export function clearSessionCookies(res) {
  const clearOptions = { ...baseCookieOptions(0), maxAge: undefined, expires: new Date(0) };
  res.cookie(SESSION_COOKIE, '', clearOptions);
  res.cookie(CSRF_COOKIE, '', { ...clearOptions, httpOnly: false });
}

export function setOAuthStateCookie(res, signedState) {
  res.cookie(OAUTH_STATE_COOKIE, signedState, baseCookieOptions(OAUTH_STATE_MAX_AGE_MS));
}

export function clearOAuthStateCookie(res) {
  res.cookie(OAUTH_STATE_COOKIE, '', {
    ...baseCookieOptions(0),
    maxAge: undefined,
    expires: new Date(0),
  });
}
