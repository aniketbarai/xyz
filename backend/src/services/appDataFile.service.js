import {
  DRIVE_API_BASE,
  DRIVE_UPLOAD_BASE,
  APP_DATA_FOLDER,
} from '../config/google.js';
import { httpClient } from './http.client.js';
import { AppError, classifyGoogleApiError } from '../utils/errors.js';
import { randomToken } from '../utils/crypto.js';

const DEFAULT_FILE_FIELDS =
  'files(id,name,mimeType,size,createdTime,modifiedTime,headRevisionId,version,appProperties)';
const METADATA_FIELDS = 'id,name,mimeType,createdTime,modifiedTime,headRevisionId,version,appProperties';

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

function responseEtag(response) {
  if (!response?.headers?.get) return null;
  return response.headers.get('etag') || response.headers.get('ETag') || null;
}

/** Lists one page of App Data Folder files. */
export async function listAppDataFilesPage(accessToken, extraParams = {}) {
  const params = new URLSearchParams({
    spaces: APP_DATA_FOLDER,
    fields: DEFAULT_FILE_FIELDS,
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
  return {
    files: Array.isArray(body.files) ? body.files : [],
    nextPageToken: typeof body.nextPageToken === 'string' ? body.nextPageToken : null,
  };
}

/** Lists every file in the App Data Folder, following pagination. */
export async function listAllAppDataFiles(accessToken, extraParams = {}) {
  const { pageSize, ...rest } = extraParams;
  const files = [];
  let pageToken;
  do {
    const page = await listAppDataFilesPage(accessToken, {
      ...rest,
      pageSize: pageSize || '1000',
      fields: 'nextPageToken,files(id,name,mimeType,size,createdTime,modifiedTime,headRevisionId,version,appProperties)',
      ...(pageToken ? { pageToken } : {}),
    });
    files.push(...page.files);
    pageToken = page.nextPageToken;
  } while (pageToken);
  return files;
}

/**
 * Lists one page of files in the authenticated user's App Data Folder only.
 * Never touches any other Drive space — `spaces=appDataFolder` is mandatory.
 */
export async function listAppDataFiles(accessToken, extraParams = {}) {
  const { files } = await listAppDataFilesPage(accessToken, extraParams);
  return files;
}

export const getStorageFiles = listAppDataFiles;

/** Finds files with the exact name, oldest first for deterministic selection. */
export async function findAppDataFiles(accessToken, fileName) {
  // The Drive API query language requires single quotes to be escaped.
  const safeName = String(fileName).replaceAll('\\', '\\\\').replaceAll("'", "\\'");
  return listAppDataFiles(accessToken, {
    q: `name = '${safeName}' and trashed = false`,
    orderBy: 'createdTime',
  });
}

/** Fetches metadata (not content) and captures Google's ETag when present. */
export async function getAppDataFileMetadata(accessToken, fileId, fields = METADATA_FIELDS) {
  let response;
  try {
    response = await httpClient.request(
      `${DRIVE_API_BASE}/files/${encodeURIComponent(fileId)}?fields=${encodeURIComponent(fields)}`,
      { headers: { Authorization: `Bearer ${accessToken}` } },
    );
  } catch {
    throw new AppError(502, 'DRIVE_UNREACHABLE', 'Could not reach Google Drive. Check your network.');
  }
  await assertGoogleOk(response);
  const metadata = await response.json();
  return { metadata, etag: responseEtag(response) };
}

/** Downloads and parses a JSON file from the App Data Folder. */
export async function downloadFileJson(accessToken, fileId, label = 'File') {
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
      'STORED_FILE_UNREADABLE',
      `${label} could not be read. It may be corrupted.`,
    );
  }
}

/** Creates a JSON file in the App Data Folder via a single multipart upload. */
export async function createJsonFile(accessToken, { name, data, appProperties = {} }) {
  const boundary = `mycloud-${randomToken(12)}`;
  const metadata = {
    name,
    mimeType: 'application/json',
    parents: [APP_DATA_FOLDER],
    appProperties,
  };

  const body =
    `--${boundary}\r\n` +
    `Content-Type: application/json; charset=UTF-8\r\n\r\n` +
    `${JSON.stringify(metadata)}\r\n` +
    `--${boundary}\r\n` +
    `Content-Type: application/json; charset=UTF-8\r\n\r\n` +
    `${JSON.stringify(data, null, 2)}\r\n` +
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
  return response.json();
}

/**
 * Permanently deletes a file from the App Data Folder.
 * Only ever called with a file ID the backend resolved from the authenticated
 * user's own App Data Folder — never with a client-supplied ID.
 */
export async function deleteAppDataFile(accessToken, fileId) {
  let response;
  try {
    response = await httpClient.request(
      `${DRIVE_API_BASE}/files/${encodeURIComponent(fileId)}`,
      {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${accessToken}` },
      },
    );
  } catch {
    throw new AppError(502, 'DRIVE_UNREACHABLE', 'Could not reach Google Drive. Check your network.');
  }
  await assertGoogleOk(response);
  return { deleted: true, fileId };
}

/**
 * Replaces a file's JSON content. When an ETag is supplied, the update is
 * conditional: Google returns 412 if the file changed since it was read.
 */
export async function updateJsonFile(accessToken, fileId, data, { ifMatch } = {}) {
  const headers = {
    Authorization: `Bearer ${accessToken}`,
    'Content-Type': 'application/json; charset=UTF-8',
  };
  if (ifMatch) headers['If-Match'] = ifMatch;

  let response;
  try {
    response = await httpClient.request(
      `${DRIVE_UPLOAD_BASE}/files/${encodeURIComponent(fileId)}?uploadType=media`,
      {
        method: 'PATCH',
        headers,
        body: JSON.stringify(data, null, 2),
      },
    );
  } catch {
    throw new AppError(502, 'DRIVE_UNREACHABLE', 'Could not reach Google Drive. Check your network.');
  }
  await assertGoogleOk(response);
  return response.json();
}
