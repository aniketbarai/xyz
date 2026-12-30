/**
 * Thin API client for the MyCloud backend.
 * The browser only ever talks to /api on the same origin (the Vite dev server
 * proxies /api to Express in development). Cookies carry the session; the
 * double-submit CSRF token is read from the mycloud_csrf cookie on POST.
 */

export class ApiError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

function readCookie(name) {
  const match = document.cookie
    .split(';')
    .map((part) => part.trim())
    .find((part) => part.startsWith(`${name}=`));
  return match ? decodeURIComponent(match.slice(name.length + 1)) : '';
}

export async function api(path, { method = 'GET', body } = {}) {
  const headers = {};
  const init = {
    method,
    credentials: 'include',
    headers,
  };

  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
    init.body = JSON.stringify(body);
  }
  if (method !== 'GET' && method !== 'HEAD') {
    const csrf = readCookie('mycloud_csrf');
    if (csrf) headers['X-CSRF-Token'] = csrf;
  }

  let response;
  try {
    response = await fetch(path, init);
  } catch {
    throw new ApiError(0, 'NETWORK_ERROR', 'Could not reach the server. Check your connection and try again.');
  }

  let payload = null;
  try {
    payload = await response.json();
  } catch {
    // Non-JSON response (e.g., a redirect page) — handled by status below.
  }

  if (!response.ok) {
    const error = payload?.error || {};
    throw new ApiError(
      response.status,
      error.code || 'UNKNOWN_ERROR',
      error.message || 'Something went wrong. Please try again.',
    );
  }
  return payload;
}

export const AUTH_ERROR_MESSAGES = {
  auth_not_configured:
    'MyCloud is not configured yet. The site owner needs to set the Google OAuth credentials — see the README for setup steps.',
  access_denied: 'You cancelled Google sign-in. No data was shared with MyCloud.',
  invalid_state: 'The sign-in request expired or could not be verified. Please try again.',
  missing_code: 'Google did not return an authorization code. Please try again.',
  token_exchange_failed: 'Google could not complete the sign-in. Please try again in a moment.',
  identity_verification_failed: 'We could not verify your Google identity. Please try again.',
  drive_access_failed: 'Signed in, but your App Data Folder could not be reached. Please try again.',
  server_error: 'Something went wrong while signing in. Please try again.',
  disconnected: 'Your Google account was disconnected from MyCloud.',
};

export function friendlyAuthError(code) {
  return AUTH_ERROR_MESSAGES[code] || AUTH_ERROR_MESSAGES.server_error;
}
