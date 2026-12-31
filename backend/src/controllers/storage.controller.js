import {
  getOrCreateUserProfile,
  getStorageFiles,
  updateUserProfile,
} from '../services/drive.service.js';
import {
  getStorageStatus,
  verifyStorage,
} from '../services/driveStorage.service.js';

function sessionIdentity(req) {
  return req.session.user;
}

/** GET /api/storage/profile — read profile.json, creating it on first use. */
export async function getProfile(req, res, next) {
  try {
    const { access_token } = req.session.tokens;
    const result = await getOrCreateUserProfile(access_token, sessionIdentity(req));
    return res.json({
      profile: result.profile,
      file: { id: result.fileId, name: 'profile.json' },
      created: result.created,
      ...(result.duplicates ? { duplicates: result.duplicates } : {}),
    });
  } catch (error) {
    return next(error);
  }
}

/** POST /api/storage/profile — merge allowed fields and persist. */
export async function postProfile(req, res, next) {
  try {
    const { access_token } = req.session.tokens;
    const result = await updateUserProfile(
      access_token,
      sessionIdentity(req),
      req.body,
    );
    return res.json({
      profile: result.profile,
      file: { id: result.fileId, name: 'profile.json' },
      ...(result.duplicates ? { duplicates: result.duplicates } : {}),
    });
  } catch (error) {
    return next(error);
  }
}

/** GET /api/storage/files — list the user's App Data Folder (verification aid). */
export async function getFiles(req, res, next) {
  try {
    const { access_token } = req.session.tokens;
    const files = await getStorageFiles(access_token);
    return res.json({ files });
  } catch (error) {
    return next(error);
  }
}

/**
 * GET /api/storage/status — truthful CRM storage snapshot for the settings
 * page. Never reports success unless Drive actually answered.
 */
export async function getStorageStatusHandler(req, res, next) {
  try {
    const result = await getStorageStatus(req.session.tokens.access_token, sessionIdentity(req));
    return res.json(result);
  } catch (error) {
    return next(error);
  }
}

/**
 * POST /api/storage/verify — actively checks Google Drive access by listing
 * the App Data Folder and downloading + parsing every CRM file.
 */
export async function verifyStorageHandler(req, res, next) {
  try {
    const result = await verifyStorage(req.session.tokens.access_token, sessionIdentity(req));
    return res.json(result);
  } catch (error) {
    return next(error);
  }
}
