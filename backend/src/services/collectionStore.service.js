import {
  findAppDataFiles,
  getAppDataFileMetadata,
  downloadFileJson,
  createJsonFile,
  updateJsonFile,
} from './appDataFile.service.js';
import { withAppDataAccountLock } from './appDataLock.service.js';
import { AppError } from '../utils/errors.js';

/**
 * Generic, safe read-modify-write store for a JSON collection file living in
 * the authenticated user's Google Drive App Data Folder.
 *
 * Safety guarantees:
 *  - Every mutation runs under the per-account lock (appDataLock.service.js),
 *    so concurrent requests for the same Google account are serialized.
 *  - Writes are conditional on the ETag captured at read time (If-Match).
 *    If another process changed the file in between, Google answers 412 and
 *    the mutation is retried once against a fresh read instead of silently
 *    overwriting the other writer's data.
 *  - Duplicate file names are resolved deterministically (oldest wins) and
 *    reported; duplicates are never deleted automatically.
 *  - A file whose content or appProperties claim a different Google account
 *    is rejected rather than trusted.
 *
 * The store is format-agnostic: `deserialize` turns raw file JSON into an
 * items array, `serialize` turns items back into file JSON. Clients and leads
 * use plain JSON arrays; the legacy records file keeps its envelope format.
 */

function isPlainObject(value) {
  return value && typeof value === 'object' && !Array.isArray(value);
}

function emptySnapshot() {
  return {
    items: [],
    fileId: null,
    duplicates: 0,
    created: null,
    updated: null,
    etag: null,
    headRevisionId: null,
    raw: null,
  };
}

/**
 * Reads a collection file. Returns an empty snapshot (never throws for a
 * missing file) when the file does not exist yet.
 *
 * options:
 *  - fileName:        Drive file name, e.g. 'clients.json'
 *  - label:           human label for error messages
 *  - errorPrefix:     prefix for error codes, e.g. 'CLIENTS'
 *  - appPropertyKey:  appProperties key carrying the owning Google sub
 *  - deserialize:     (data, user) => items[] — throws on invalid content
 */
export async function readCollection(accessToken, user, options) {
  const { fileName, label, errorPrefix, appPropertyKey, deserialize } = options;
  const files = await findAppDataFiles(accessToken, fileName);
  if (!files.length) return emptySnapshot();

  const file = files[0];

  // Defense-in-depth: the file lives in this account's App Data Folder, but
  // if its ownership marker names a different account, refuse to trust it.
  const ownerSub = appPropertyKey ? file.appProperties?.[appPropertyKey] : null;
  if (ownerSub && user?.sub && ownerSub !== user.sub) {
    throw new AppError(
      409,
      `${errorPrefix}_ACCOUNT_MISMATCH`,
      `The ${label} file belongs to a different Google account.`,
    );
  }

  const [{ etag }, data] = await Promise.all([
    getAppDataFileMetadata(accessToken, file.id),
    downloadFileJson(accessToken, file.id, `Your ${label} file`),
  ]);

  const items = deserialize(data, user);

  return {
    items,
    fileId: file.id,
    duplicates: files.length - 1,
    created: data?.createdAt || file.createdTime || null,
    updated: data?.updatedAt || file.modifiedTime || null,
    etag,
    headRevisionId: file.headRevisionId || null,
    raw: data,
  };
}

async function persistCollection(accessToken, user, options, items, snapshot) {
  const { fileName, appPropertyKey, serialize } = options;
  const payload = serialize(items, snapshot);

  if (!snapshot.fileId) {
    const created = await createJsonFile(accessToken, {
      name: fileName,
      data: payload,
      appProperties: {
        mycloudApp: 'mycloud',
        ...(appPropertyKey ? { [appPropertyKey]: user.sub } : {}),
      },
    });
    return {
      ...snapshot,
      fileId: created.id,
      created: payload.createdAt || snapshot.created,
      updated: payload.updatedAt || snapshot.updated,
    };
  }

  // Never perform an unprotected read-modify-write. If Drive did not supply
  // an ETag, refuse the write instead of silently clobbering another writer.
  if (!snapshot.etag) {
    throw new AppError(409, 'RECORDS_CONFLICT', 'Google Drive did not provide a revision token. Refresh and try again.');
  }
  // Conditional update: Google answers 412 when the file changed since read.
  await updateJsonFile(accessToken, snapshot.fileId, payload, {
    ifMatch: snapshot.etag,
  });
  return { ...snapshot, updated: payload.updatedAt || snapshot.updated };
}

export function publicCollectionSnapshot(snapshot, fileName) {
  return {
    duplicates: snapshot.duplicates,
    file: snapshot.fileId
      ? { id: snapshot.fileId, name: fileName }
      : { id: null, name: fileName },
    created: snapshot.created || null,
    updated: snapshot.updated || null,
  };
}

/**
 * Runs `mutator(items)` against the current collection and persists the
 * result. The mutator returns `{ items, result }` or throws an AppError
 * (e.g. NOT_FOUND) to abort without writing. On a write conflict the whole
 * cycle is retried once against a fresh read.
 *
 * options: everything readCollection takes, plus
 *  - serialize: (items, snapshot) => file JSON
 */
export async function mutateCollection(accessToken, user, options, mutator) {
  return withAppDataAccountLock(user.sub, async () => {
    let lastConflict = null;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const snapshot = await readCollection(accessToken, user, options);
      const { items, result } = await mutator(snapshot.items);
      try {
        const saved = await persistCollection(accessToken, user, options, items, snapshot);
        return { ...publicCollectionSnapshot(saved, options.fileName), ...result };
      } catch (error) {
        if (error.code === 'RECORDS_CONFLICT') {
          lastConflict = error;
          continue; // Re-read and retry once instead of overwriting.
        }
        throw error;
      }
    }
    throw lastConflict;
  });
}

/** Lockless read for aggregation paths (e.g. backups) that already hold context. */
export async function readCollectionLockless(accessToken, user, options) {
  const snapshot = await readCollection(accessToken, user, options);
  return { ...publicCollectionSnapshot(snapshot, options.fileName), items: snapshot.items };
}

export { isPlainObject };
