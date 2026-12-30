export class AppError extends Error {
  constructor(status, code, message) {
    super(message);
    this.name = 'AppError';
    this.status = status;
    this.code = code;
  }
}

/** Maps Google API error payloads to safe, user-facing messages. */
export function classifyGoogleApiError(status, body = {}) {
  const reason = body?.error?.errors?.[0]?.reason || body?.error?.status || '';
  const message = typeof body?.error?.message === 'string' ? body.error.message : '';

  if (status === 401) {
    return new AppError(
      401,
      'GOOGLE_TOKEN_INVALID',
      'Your Google authorization is no longer valid. Please sign in again.',
    );
  }
  if (status === 403) {
    if (reason === 'insufficientPermissions' || /appdata|scope|permission/i.test(message)) {
      return new AppError(
        403,
        'GOOGLE_PERMISSION_REVOKED',
        'MyCloud no longer has permission for your Google Drive App Data Folder. Disconnect and sign in again to restore access.',
      );
    }
    if (reason === 'rateLimitExceeded' || reason === 'userRateLimitExceeded') {
      return new AppError(
        429,
        'GOOGLE_RATE_LIMIT',
        'Google is rate limiting requests right now. Please try again shortly.',
      );
    }
    return new AppError(
      403,
      'GOOGLE_ACCESS_DENIED',
      'Google denied access to your App Data Folder. Check your account permissions and try again.',
    );
  }
  if (status === 404) {
    return new AppError(
      404,
      'DRIVE_FILE_NOT_FOUND',
      'The requested storage file was not found in your Google Drive App Data Folder.',
    );
  }
  if (status === 409 || status === 412) {
    return new AppError(
      409,
      'RECORDS_CONFLICT',
      'Your Google Drive file changed while this request was in progress. Please refresh and try again.',
    );
  }
  if (status === 429 || status >= 500) {
    return new AppError(
      502,
      'GOOGLE_UNAVAILABLE',
      'Google Drive is temporarily unavailable. Please try again shortly.',
    );
  }
  return new AppError(
    502,
    'GOOGLE_API_ERROR',
    'Google Drive returned an unexpected error. Please try again.',
  );
}
