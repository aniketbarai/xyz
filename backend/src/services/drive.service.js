import {
  DRIVE_API_BASE,
  DRIVE_UPLOAD_BASE,
  APP_DATA_FOLDER,
  PROFILE_FILE_NAME,
  PROFILE_APP_PROPERTY_KEY,
} from '../config/google.js';
import { httpClient } from './http.client.js';
import { AppError, classifyGoogleApiError } from '../utils/errors.js';
import { randomToken } from '../utils/crypto.js';

const PROFILE_FIELDS = 'files(id,name,mimeType,size,createdTime,modifiedTime,appProperties)';

async function parseJsonSafe(response) {
  try {
    return await response.json();
  } catch {
    return {};
  }
}

async function assertGoogleOk(response) {
  if (response.ok) return;
  const body = await parseJsonSafe(response);
  throw classifyGoogleApiError(response.status, body);
}

/**
 * Lists files in the authenticated user's App Data Folder only.
 * Never touches any other Drive space — `spaces=appDataFolder` is mandatory.
 */
export async function listAppDataFiles(accessToken, extraParams = {}) {
  const params = new URLSearchParams({
    spaces: APP_DATA_FOLDER,
    fields: PROFILE_FIELDS,
    pageSize: '100',
    ...extraParams,
  });

  let response;
  try {
    response = await httpClient.request(`${DRIVE_API_BASE}/files?${params}`, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
  } catch {
    throw new AppError(502, 'DRIVE_UNREACHABLE', 'Could not reach Google Drive. Check your network.');
  }
  await assertGoogleOk(response);

  const body = await response.json();
  return Array.isArray(body.files) ? body.files : [];
}

export const getStorageFiles = listAppDataFiles;

/** Finds profile.json files in the App Data Folder, oldest first for determinism. */
async function findProfileFiles(accessToken) {
  const q = `name = '${PROFILE_FILE_NAME}' and trashed = false`;
  const files = await listAppDataFiles(accessToken, {
    q,
    orderBy: 'createdTime',
  });
  return files;
}

async function downloadFileJson(accessToken, fileId) {
  let response;
  try {
    response = await httpClient.request(
      `${DRIVE_API_BASE}/files/${encodeURIComponent(fileId)}?alt=media`,
      { headers: { Authorization: `Bearer ${accessToken}` } },
    );
  } catch {
    throw new AppError(502, 'DRIVE_UNREACHABLE', 'Could not reach Google Drive. Check your network.');
  }
  await assertGoogleOk(response);
  try {
    return await response.json();
  } catch {
    throw new AppError(
      502,
      'PROFILE_UNREADABLE',
      'Your stored profile could not be read. It may be corrupted.',
    );
  }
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
  const data = await downloadFileJson(accessToken, profileFile.id);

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
  const boundary = `mycloud-${randomToken(12)}`;

  const metadata = {
    name: PROFILE_FILE_NAME,
    mimeType: 'application/json',
    parents: [APP_DATA_FOLDER],
    appProperties: {
      mycloudApp: 'mycloud',
      [PROFILE_APP_PROPERTY_KEY]: user.sub,
    },
  };

  const body =
    `--${boundary}\r\n` +
    `Content-Type: application/json; charset=UTF-8\r\n\r\n` +
    `${JSON.stringify(metadata)}\r\n` +
    `--${boundary}\r\n` +
    `Content-Type: application/json; charset=UTF-8\r\n\r\n` +
    `${JSON.stringify(profile, null, 2)}\r\n` +
    `--${boundary}--`;

  let response;
  try {
    response = await httpClient.request(
      `${DRIVE_UPLOAD_BASE}/files?uploadType=multipart&fields=id,name`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': `multipart/related; boundary=${boundary}`,
        },
        body,
      },
    );
  } catch {
    throw new AppError(502, 'DRIVE_UNREACHABLE', 'Could not reach Google Drive. Check your network.');
  }
  await assertGoogleOk(response);
  const created = await response.json();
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

  let response;
  try {
    response = await httpClient.request(
      `${DRIVE_UPLOAD_BASE}/files/${encodeURIComponent(existing.fileId)}?uploadType=media`,
      {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json; charset=UTF-8',
        },
        body: JSON.stringify(merged, null, 2),
      },
    );
  } catch {
    throw new AppError(502, 'DRIVE_UNREACHABLE', 'Could not reach Google Drive. Check your network.');
  }
  await assertGoogleOk(response);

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
