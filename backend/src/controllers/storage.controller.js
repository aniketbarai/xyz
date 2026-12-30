import {
  getOrCreateUserProfile,
  getStorageFiles,
  updateUserProfile,
} from '../services/drive.service.js';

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
