import {
  PROFILE_FILE_NAME,
  PROFILE_APP_PROPERTY_KEY,
} from '../config/google.js';
import {
  listAppDataFiles,
  getStorageFiles,
  findAppDataFiles,
  downloadFileJson,
  createJsonFile,
  updateJsonFile,
} from './appDataFile.service.js';
import { AppError } from '../utils/errors.js';

export { listAppDataFiles, getStorageFiles };

/** Finds profile.json files in the App Data Folder, oldest first for determinism. */
async function findProfileFiles(accessToken) {
  return findAppDataFiles(accessToken, PROFILE_FILE_NAME);
}

function buildProfile(user, existing = {}) {
  const now = new Date().toISOString();
  const merged = {
    app: 'mycloud',
    version: 1,
    notes: '',
    ...existing,
    // Identity-critical fields always come from the verified session, not the file.
    googleSub: user.sub,
    email: user.email || existing.email || '',
    createdAt: existing.createdAt || now,
    updatedAt: now,
  };
  // Display fields: session values are authoritative, existing values fill gaps.
  merged.name = existing.name ?? user.name ?? '';
  merged.givenName = existing.givenName ?? user.givenName ?? '';
  merged.familyName = existing.familyName ?? user.familyName ?? '';
  merged.picture = existing.picture ?? user.picture ?? '';
  return merged;
}

/**
 * Reads profile.json from the App Data Folder.
 * Throws AppError(404, DRIVE_FILE_NOT_FOUND) when it does not exist.
 */
export async function getUserProfile(accessToken, googleSub) {
  const files = await findProfileFiles(accessToken);
  if (!files.length) {
    throw new AppError(
      404,
      'DRIVE_FILE_NOT_FOUND',
      'No MyCloud profile exists in your Google Drive App Data Folder yet.',
    );
  }
  // Deterministic: oldest file wins. Duplicates are reported, never deleted.
  const profileFile = files[0];
  const data = await downloadFileJson(accessToken, profileFile.id, 'Your stored profile');

  if (data && typeof data === 'object' && data.googleSub && googleSub && data.googleSub !== googleSub) {
    throw new AppError(
      409,
      'PROFILE_ACCOUNT_MISMATCH',
      'The stored profile belongs to a different Google account.',
    );
  }
  return {
    fileId: profileFile.id,
    duplicates: files.length - 1,
    profile: data && typeof data === 'object' ? data : {},
  };
}

/** Creates profile.json via a multipart upload in a single request. */
export async function createUserProfile(accessToken, user, extra = {}) {
  const profile = buildProfile(user, extra);
  const created = await createJsonFile(accessToken, {
    name: PROFILE_FILE_NAME,
    data: profile,
    appProperties: {
      mycloudApp: 'mycloud',
      [PROFILE_APP_PROPERTY_KEY]: user.sub,
    },
  });
  return { fileId: created.id, duplicates: 0, profile };
}

const UPDATABLE_FIELDS = ['name', 'givenName', 'familyName', 'picture', 'notes'];
const FIELD_LIMITS = { name: 120, givenName: 80, familyName: 80, picture: 512, notes: 2000 };

export function sanitizeProfileUpdates(input) {
  const updates = {};
  if (!input || typeof input !== 'object') return updates;
  for (const field of UPDATABLE_FIELDS) {
    const value = input[field];
    if (value === undefined || value === null) continue;
    if (typeof value !== 'string') {
      throw new AppError(400, 'PROFILE_VALIDATION', `Field "${field}" must be a string.`);
    }
    const trimmed = value.trim();
    if (trimmed.length > FIELD_LIMITS[field]) {
      throw new AppError(
        400,
        'PROFILE_VALIDATION',
        `Field "${field}" must be at most ${FIELD_LIMITS[field]} characters.`,
      );
    }
    if (field === 'picture' && trimmed && !/^https:\/\//i.test(trimmed)) {
      throw new AppError(400, 'PROFILE_VALIDATION', 'Picture must be an https URL.');
    }
    updates[field] = trimmed;
  }
  return updates;
}

/**
 * Merges allowed updates into the stored profile and persists it.
 * Creates profile.json first when it does not exist.
 */
export async function updateUserProfile(accessToken, user, input) {
  const updates = sanitizeProfileUpdates(input);

  let existing;
  try {
    existing = await getUserProfile(accessToken, user.sub);
  } catch (error) {
    if (error.code === 'DRIVE_FILE_NOT_FOUND') {
      return createUserProfile(accessToken, user, updates);
    }
    throw error;
  }

  const merged = buildProfile(user, { ...existing.profile, ...updates });
  await updateJsonFile(accessToken, existing.fileId, merged);

  return { fileId: existing.fileId, duplicates: existing.duplicates, profile: merged };
}

/** Implements the spec: read profile.json, or create it when missing. */
export async function getOrCreateUserProfile(accessToken, user) {
  try {
    return { ...(await getUserProfile(accessToken, user.sub)), created: false };
  } catch (error) {
    if (error.code === 'DRIVE_FILE_NOT_FOUND') {
      return { ...(await createUserProfile(accessToken, user)), created: true };
    }
    throw error;
  }
}

/** Lightweight connectivity check used by /api/auth/me — lists at most one file. */
export async function checkDriveConnection(accessToken) {
  try {
    await listAppDataFiles(accessToken, { pageSize: '1', fields: 'files(id)' });
    return { connected: true };
  } catch (error) {
    return { connected: false, reason: error.code || 'GOOGLE_API_ERROR' };
  }
}

