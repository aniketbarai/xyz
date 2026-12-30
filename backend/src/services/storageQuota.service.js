import {
  DRIVE_API_BASE,
  CRM_BACKUP_FILE_NAME,
} from '../config/google.js';
import { httpClient } from './http.client.js';
import { AppError, classifyGoogleApiError } from '../utils/errors.js';
import { listAllAppDataFiles } from './appDataFile.service.js';

/**
 * Storage-quota inspection for the Google Drive Storage page.
 *
 * Two different measurements, kept strictly separate:
 *
 *  - Account storage: GET /drive/v3/about (fields=user,storageQuota) — the
 *    caller's whole Google account quota. Google returns quota numbers as
 *    int64 strings; we convert to Number (safe up to 2^53 ≈ 9 PB).
 *    Accounts with "unlimited" storage omit `limit` entirely — in that case
 *    percentages are never computed or displayed.
 *
 *  - CRM App Data usage: files.list over spaces=appDataFolder (paginated) —
 *    the exact byte size of the files MyCloud stores for this user. These
 *    sizes are actual measurements, not a share of the account quota.
 *
 * Partial failure is intentional: if the About call is refused (e.g. missing
 * quota permission) or the App Data listing fails, the other section still
 * resolves and the failed section carries a structured error. Only HTTP 401
 * bubbles up so the frontend can trigger re-authentication.
 */

function parseBytes(value) {
  if (value === null || value === undefined) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
}

async function fetchAbout(accessToken) {
  const params = new URLSearchParams({ fields: 'user,storageQuota' });
  let response;
  try {
    response = await httpClient.request(`${DRIVE_API_BASE}/about?${params}`, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
  } catch {
    throw new AppError(502, 'DRIVE_UNREACHABLE', 'Could not reach Google Drive. Check your network.');
  }

  if (!response.ok) {
    if (response.status === 401) {
      throw classifyGoogleApiError(401, await readBodySafely(response));
    }
    if (response.status === 403) {
      // About requires quota permission that the appdata scope may not carry.
      // Report it plainly instead of claiming the whole grant is broken.
      return { __forbidden: true };
    }
    throw classifyGoogleApiError(response.status, await readBodySafely(response));
  }
  return response.json();
}

async function readBodySafely(response) {
  try {
    return await response.json();
  } catch {
    return {};
  }
}

/** Account-wide quota. Never fabricated: missing numbers stay null. */
export async function getAccountStorage(accessToken) {
  let body;
  try {
    body = await fetchAbout(accessToken);
  } catch (error) {
    if (error.status === 401) throw error;
    return {
      error: {
        code: error.code || 'ABOUT_UNAVAILABLE',
        message: error.message || 'Account storage quota is unavailable right now.',
      },
    };
  }

  if (body?.__forbidden) {
    return {
      error: {
        code: 'ABOUT_FORBIDDEN',
        message:
          'Google would not share your account storage quota with the permissions MyCloud has. Your files and backups are unaffected.',
      },
    };
  }

  const quota = body?.storageQuota && typeof body.storageQuota === 'object' ? body.storageQuota : {};
  const emailAddress = typeof body?.user?.emailAddress === 'string' ? body.user.emailAddress : '';

  const limit = parseBytes(quota.limit);
  const usage = parseBytes(quota.usage);
  const usageInDrive = parseBytes(quota.usageInDrive);
  const usageInDriveTrash = parseBytes(quota.usageInDriveTrash);

  // Unlimited (or otherwise limit-less) accounts omit `limit`. A quota limit
  // of 0 would make the percentage meaningless, so it is treated the same.
  const unlimited = limit === null && usage !== null;
  const remainingBytes = limit !== null && usage !== null ? Math.max(0, limit - usage) : null;
  const usagePercent =
    limit !== null && limit > 0 && usage !== null
      ? Math.min(100, Math.max(0, (usage / limit) * 100))
      : null;

  return {
    emailAddress,
    limitBytes: limit,
    usageBytes: usage,
    usageInDriveBytes: usageInDrive,
    usageInDriveTrashBytes: usageInDriveTrash,
    remainingBytes,
    usagePercent,
    unlimited,
  };
}

/** Exact byte sum of the authenticated user's App Data Folder (paginated). */
export async function getAppDataStorage(accessToken) {
  try {
    const files = await listAllAppDataFiles(accessToken);
    let totalBytes = 0;
    let backupBytes = 0;
    for (const file of files) {
      const size = parseBytes(file.size) ?? 0;
      totalBytes += size;
      if (file.name === CRM_BACKUP_FILE_NAME) backupBytes += size;
    }
    return { totalFiles: files.length, totalBytes, backupBytes };
  } catch (error) {
    if (error.status === 401) throw error;
    return {
      error: {
        code: error.code || 'APPDATA_UNAVAILABLE',
        message: error.message || 'App Data Folder storage is unavailable right now.',
      },
    };
  }
}

/** Combined storage overview for the storage page. */
export async function getDriveStorageOverview(accessToken) {
  const [account, appData] = await Promise.all([
    getAccountStorage(accessToken),
    getAppDataStorage(accessToken),
  ]);
  return {
    fetchedAt: new Date().toISOString(),
    account,
    appData,
  };
}
