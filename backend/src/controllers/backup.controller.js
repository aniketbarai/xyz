import {
  getStorageStatus,
  checkDriveStorage,
  getStoredFiles,
  backupNow,
  driveScopeMissingStatus,
} from '../services/backup.service.js';
import { getDriveStorageOverview } from '../services/storageQuota.service.js';
import { hasDriveAppDataScope } from '../services/oauth.service.js';
import { AppError } from '../utils/errors.js';

function identity(req) {
  return req.session.user;
}

function driveScopeGranted(req) {
  return hasDriveAppDataScope(req.session?.tokens?.scope);
}

function assertDriveScope(req) {
  if (!driveScopeGranted(req)) {
    throw new AppError(
      403,
      'DRIVE_SCOPE_MISSING',
      'Google Drive App Data Folder permission is missing. Reconnect your Google account to restore it.',
    );
  }
}

/**
 * GET /api/backup/status — storage + backup status for the Google Drive
 * Storage page. Never fails the page: configuration or scope problems are
 * reported as a structured error state instead.
 */
export async function getStatus(req, res, next) {
  try {
    if (!driveScopeGranted(req)) {
      return res.json(driveScopeMissingStatus(identity(req)));
    }
    const status = await getStorageStatus(req.session.tokens.access_token, identity(req));
    return res.json(status);
  } catch (error) {
    return next(error);
  }
}

/**
 * POST /api/backup/check — files.list against spaces=appDataFolder, plus a
 * full verification pass over the existing CRM backup (if any). Persists the
 * verification result so the page can show a trustworthy last-verified time.
 */
export async function checkStorage(req, res, next) {
  try {
    assertDriveScope(req);
    const result = await checkDriveStorage(req.session.tokens.access_token, identity(req));
    return res.json(result);
  } catch (error) {
    return next(error);
  }
}

/**
 * GET /api/backup/storage — account-wide quota (about?fields=user,storageQuota)
 * and the authenticated user's exact App Data Folder size (paginated files
 * list). Sections resolve independently; a refused About call degrades that
 * card only. HTTP 401 always bubbles up for frontend re-auth.
 */
export async function getStorage(req, res, next) {
  try {
    const result = await getDriveStorageOverview(req.session.tokens.access_token);
    return res.json(result);
  } catch (error) {
    return next(error);
  }
}

/** GET /api/backup/files — metadata for every file in the App Data Folder. */
export async function listFiles(req, res, next) {
  try {
    assertDriveScope(req);
    const result = await getStoredFiles(req.session.tokens.access_token, identity(req));
    return res.json(result);
  } catch (error) {
    return next(error);
  }
}

/**
 * POST /api/backup/now — collect the authenticated user's CRM data, upload it
 * to the App Data Folder (updating the existing backup file when present),
 * then download it back and verify integrity before reporting success.
 */
export async function backup(req, res, next) {
  try {
    assertDriveScope(req);
    const result = await backupNow(req.session.tokens.access_token, identity(req));
    return res.json(result);
  } catch (error) {
    return next(error);
  }
}
