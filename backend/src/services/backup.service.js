import { randomUUID } from 'node:crypto';
import {
  CRM_BACKUP_FILE_NAME,
  BACKUP_STATUS_FILE_NAME,
  RECORDS_FILE_NAME,
  PROFILE_FILE_NAME,
} from '../config/google.js';
import {
  listAllAppDataFiles,
  findAppDataFiles,
  getAppDataFileMetadata,
  downloadFileJson,
  createJsonFile,
  updateJsonFile,
} from './appDataFile.service.js';
import { getUserProfile } from './drive.service.js';
import { getRecordsLockless } from './records.service.js';
import { withAppDataAccountLock } from './appDataLock.service.js';
import { AppError } from '../utils/errors.js';
import { sha256Hex } from '../utils/stableJson.js';

export const BACKUP_SCHEMA_VERSION = 1;
const STATUS_SCHEMA_VERSION = 1;
const STORAGE_TYPE = 'Google Drive App Data Folder';

function isPlainObject(value) {
  return value && typeof value === 'object' && !Array.isArray(value);
}

function pickOldest(files) {
  return [...files].sort(
    (left, right) => new Date(left.createdTime || 0).getTime() - new Date(right.createdTime || 0).getTime(),
  );
}

function namedFiles(files, name) {
  return pickOldest(files.filter((file) => file.name === name));
}

function fileSize(value) {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
}

function errorPayload(error, fallbackCode = 'BACKUP_UNKNOWN', fallbackMessage = 'Backup could not be completed.') {
  return {
    code: error?.code || fallbackCode,
    message: error?.message || fallbackMessage,
  };
}

export function driveScopeMissingStatus(user) {
  return {
    connection: 'error',
    storageType: STORAGE_TYPE,
    googleAccountEmail: user?.email || '',
    scopeGranted: false,
    totalFiles: null,
    lastBackupAt: null,
    lastVerifiedAt: null,
    backupStatus: 'failed',
    lastError: {
      code: 'DRIVE_SCOPE_MISSING',
      message: 'Google Drive App Data Folder permission is missing. Reconnect your Google account to restore it.',
    },
    files: {
      profile: PROFILE_FILE_NAME,
      records: RECORDS_FILE_NAME,
      backup: CRM_BACKUP_FILE_NAME,
      status: BACKUP_STATUS_FILE_NAME,
    },
  };
}

async function readBackupStatusFile(accessToken, googleSub, allFiles) {
  const statusFiles = namedFiles(allFiles, BACKUP_STATUS_FILE_NAME);
  const file = statusFiles[0] || null;
  if (!file) return { raw: null, file: null, duplicates: 0, error: null };

  try {
    const raw = await downloadFileJson(accessToken, file.id, 'Your backup status file');
    if (!isPlainObject(raw)) {
      throw new AppError(502, 'BACKUP_STATUS_UNREADABLE', 'Your backup status file could not be read.');
    }
    if (raw.googleSub && raw.googleSub !== googleSub) {
      throw new AppError(409, 'BACKUP_ACCOUNT_MISMATCH', 'The backup status file belongs to a different Google account.');
    }
    return { raw, file, duplicates: statusFiles.length - 1, error: null };
  } catch (error) {
    // Status reporting must degrade gracefully — never fail the whole page.
    return {
      raw: null,
      file,
      duplicates: statusFiles.length - 1,
      error: errorPayload(error, 'BACKUP_STATUS_UNREADABLE', 'Your backup status file could not be read.'),
    };
  }
}

function validateBackupPayload(data, googleSub) {
  const fail = (code, message) => ({
    verified: false,
    status: 'failed',
    sha256: null,
    error: { code, message },
  });

  if (!isPlainObject(data)) {
    return fail('INVALID_BACKUP_JSON', 'The backup file does not contain a valid JSON object.');
  }
  if (data.type !== 'mycloud-crm-backup' || data.app !== 'mycloud') {
    return fail('INVALID_BACKUP_SCHEMA', 'The backup file has an unrecognized application schema.');
  }
  if (data.schemaVersion !== BACKUP_SCHEMA_VERSION) {
    return fail('BACKUP_SCHEMA_UNSUPPORTED', 'The backup file schema version is not supported.');
  }
  if (!data.googleSub || data.googleSub !== googleSub) {
    return fail('BACKUP_ACCOUNT_MISMATCH', 'The backup belongs to a different Google account.');
  }
  if (!isPlainObject(data.data)) {
    return fail('INVALID_BACKUP_SCHEMA', 'The backup file is missing its CRM data payload.');
  }
  if (!isPlainObject(data.integrity) || typeof data.integrity.contentSha256 !== 'string') {
    return fail('INVALID_BACKUP_SCHEMA', 'The backup file is missing integrity metadata.');
  }
  if (!/^[a-f0-9]{64}$/i.test(data.integrity.contentSha256)) {
    return fail('INVALID_BACKUP_SCHEMA', 'The backup file integrity hash is malformed.');
  }

  const { integrity, ...core } = data;
  const actual = sha256Hex(core);
  if (actual !== integrity.contentSha256) {
    return fail('BACKUP_HASH_MISMATCH', 'The downloaded backup hash does not match the uploaded backup.');
  }

  return {
    verified: true,
    status: 'verified',
    sha256: actual,
    error: null,
  };
}

async function persistBackupStatusUnlocked(accessToken, user, payload) {
  const files = await findAppDataFiles(accessToken, BACKUP_STATUS_FILE_NAME);
  const existing = files[0] || null;
  const now = new Date().toISOString();

  const status = {
    app: 'mycloud',
    type: 'mycloud-backup-status',
    schemaVersion: STATUS_SCHEMA_VERSION,
    googleSub: user.sub,
    status: payload.status,
    backupFileName: CRM_BACKUP_FILE_NAME,
    backupSchemaVersion: BACKUP_SCHEMA_VERSION,
    lastBackupAt: payload.lastBackupAt || existing?.modifiedTime || now,
    lastBackupModifiedTime: payload.lastBackupModifiedTime || existing?.modifiedTime || null,
    lastVerifiedAt: payload.lastVerifiedAt || null,
    backupSha256: payload.backupSha256 || null,
    lastError: payload.lastError || null,
    createdAt: existing?.createdTime || now,
    updatedAt: now,
  };

  const appProperties = { mycloudApp: 'mycloud', mycloudGoogleSub: user.sub };

  if (!existing) {
    const created = await createJsonFile(accessToken, {
      name: BACKUP_STATUS_FILE_NAME,
      data: status,
      appProperties,
    });
    return { fileId: created.id, status };
  }

  const { etag } = await getAppDataFileMetadata(accessToken, existing.id);
  await updateJsonFile(accessToken, existing.id, status, { ifMatch: etag || undefined });
  return { fileId: existing.id, status };
}

async function tryPersistBackupStatus(accessToken, user, payload) {
  try {
    const saved = await persistBackupStatusUnlocked(accessToken, user, payload);
    return { persisted: true, saved };
  } catch (error) {
    return { persisted: false, error: errorPayload(error, 'BACKUP_STATUS_UPDATE_FAILED') };
  }
}

async function inspectBackupFile(accessToken, user, allFiles = null) {
  const files = allFiles || (await listAllAppDataFiles(accessToken));
  const backupFiles = namedFiles(files, CRM_BACKUP_FILE_NAME);
  const file = backupFiles[0] || null;
  if (!file) {
    return {
      exists: false,
      file: null,
      duplicates: 0,
      verified: false,
      status: 'not_configured',
      sha256: null,
      error: null,
      data: null,
      etag: null,
    };
  }

  const [{ etag }, dataResult] = await Promise.all([
    getAppDataFileMetadata(accessToken, file.id),
    downloadFileJson(accessToken, file.id, 'Your CRM backup').catch((error) => ({ __error: error })),
  ]);

  if (dataResult?.__error) {
    const error = dataResult.__error;
    if (error.code && !['STORED_FILE_UNREADABLE', 'INVALID_BACKUP_JSON'].includes(error.code)) {
      throw error;
    }
    return {
      exists: true,
      file,
      duplicates: backupFiles.length - 1,
      verified: false,
      status: 'failed',
      sha256: null,
      error: {
        code: 'INVALID_BACKUP_JSON',
        message: 'The CRM backup file could not be parsed as JSON. It may be corrupted — back up again to replace it.',
      },
      data: null,
      etag,
    };
  }

  const validation = validateBackupPayload(dataResult, user.sub);
  return {
    exists: true,
    file,
    duplicates: backupFiles.length - 1,
    ...validation,
    data: dataResult,
    etag,
  };
}

function storageMeta(files) {
  return {
    storageType: STORAGE_TYPE,
    totalFiles: files.length,
    fileGroups: {
      profile: files.filter((file) => file.name === PROFILE_FILE_NAME).length,
      records: files.filter((file) => file.name === RECORDS_FILE_NAME).length,
      backups: files.filter((file) => file.name === CRM_BACKUP_FILE_NAME).length,
      status: files.filter((file) => file.name === BACKUP_STATUS_FILE_NAME).length,
    },
  };
}

function statusResponse({ files, googleAccountEmail, statusSnapshot, verification, scopeGranted = true }) {
  const statusRaw = statusSnapshot?.raw;
  const backupFile = namedFiles(files, CRM_BACKUP_FILE_NAME)[0] || null;
  const statusMatchesBackup =
    statusRaw?.lastBackupModifiedTime &&
    backupFile?.modifiedTime &&
    statusRaw.lastBackupModifiedTime === backupFile.modifiedTime;

  let backupStatus;
  if (statusSnapshot?.error) {
    backupStatus = 'failed';
  } else if (statusMatchesBackup && ['verified', 'failed'].includes(statusRaw?.status)) {
    backupStatus = statusRaw.status;
  } else if (backupFile) {
    backupStatus = 'pending';
  } else {
    backupStatus = 'not_configured';
  }

  const lastBackupAt =
    (statusMatchesBackup ? statusRaw?.lastBackupAt : null) ||
    backupFile?.modifiedTime ||
    statusRaw?.lastBackupAt ||
    null;

  const lastVerifiedAt = statusMatchesBackup ? statusRaw?.lastVerifiedAt || null : null;

  return {
    connection: 'connected',
    storageType: STORAGE_TYPE,
    googleAccountEmail,
    scopeGranted,
    ...storageMeta(files),
    backupFileBytes: fileSize(backupFile?.size),
    lastBackupAt,
    lastVerifiedAt,
    backupStatus,
    lastError: statusSnapshot?.error || (backupStatus === 'failed' ? statusRaw?.lastError || null : null),
    duplicates: {
      backup: Math.max(0, namedFiles(files, CRM_BACKUP_FILE_NAME).length - 1),
      status: Math.max(0, namedFiles(files, BACKUP_STATUS_FILE_NAME).length - 1),
    },
  };
}

export async function getStorageStatus(accessToken, user) {
  return withAppDataAccountLock(user.sub, async () => {
    const files = await listAllAppDataFiles(accessToken);
    const statusSnapshot = await readBackupStatusFile(accessToken, user.sub, files);
    return statusResponse({ files, googleAccountEmail: user.email, statusSnapshot });
  });
}

export async function checkDriveStorage(accessToken, user) {
  return withAppDataAccountLock(user.sub, async () => {
    const files = await listAllAppDataFiles(accessToken);
    const verification = await inspectBackupFile(accessToken, user, files);
    const now = new Date().toISOString();
    let verificationPersisted = true;
    let persistenceError = null;

    if (verification.exists) {
      const persistResult = await tryPersistBackupStatus(accessToken, user, {
        status: verification.status,
        lastBackupAt: verification.data?.backupTimestamp || verification.file?.modifiedTime || now,
        lastBackupModifiedTime: verification.file?.modifiedTime || null,
        lastVerifiedAt: now,
        backupSha256: verification.sha256 || verification.data?.integrity?.contentSha256 || null,
        lastError: verification.error,
      });
      verificationPersisted = persistResult.persisted;
      persistenceError = persistResult.error || null;
    }

    const updatedFiles = await listAllAppDataFiles(accessToken);
    const statusSnapshot = await readBackupStatusFile(accessToken, user.sub, updatedFiles);
    const response = statusResponse({
      files: updatedFiles,
      googleAccountEmail: user.email,
      statusSnapshot,
    });

    return {
      ...response,
      backupStatus: verification.exists ? verification.status : 'not_configured',
      lastVerifiedAt: verification.exists ? now : null,
      lastError: verification.error || statusSnapshot?.error || null,
      backupSha256: verification.sha256 || null,
      backupVerification: {
        verified: verification.verified,
        status: verification.status,
        error: verification.error,
        sha256: verification.sha256 || null,
        persisted: verificationPersisted,
        persistenceError,
        duplicateFiles: verification.duplicates,
      },
    };
  });
}

function formatDriveFile(file, { selectedBackupId, verificationStatus }) {
  let status = 'not_applicable';
  if (file.name === CRM_BACKUP_FILE_NAME) {
    status = file.id === selectedBackupId ? verificationStatus : 'pending';
  }
  return {
    fileName: file.name || '',
    fileId: file.id || '',
    mimeType: file.mimeType || '',
    size: fileSize(file.size),
    createdTime: file.createdTime || null,
    modifiedTime: file.modifiedTime || null,
    verificationStatus: status,
  };
}

export async function getStoredFiles(accessToken, user) {
  return withAppDataAccountLock(user.sub, async () => {
    const files = await listAllAppDataFiles(accessToken);
    const verification = await inspectBackupFile(accessToken, user, files);
    const sorted = [...files].sort(
      (left, right) => new Date(right.modifiedTime || right.createdTime || 0).getTime() - new Date(left.modifiedTime || left.createdTime || 0).getTime(),
    );

    return {
      ...storageMeta(files),
      googleAccountEmail: user.email,
      backupStatus: verification.status,
      files: sorted.map((file) =>
        formatDriveFile(file, {
          selectedBackupId: verification.file?.id || null,
          verificationStatus: verification.status,
        }),
      ),
    };
  });
}

async function collectCrmDataUnlocked(accessToken, user) {
  let profile = null;
  try {
    const result = await getUserProfile(accessToken, user.sub);
    profile = result.profile;
  } catch (error) {
    if (error.code !== 'DRIVE_FILE_NOT_FOUND') throw error;
  }

  const recordsSnapshot = await getRecordsLockless(accessToken, user);
  return {
    profile,
    records: recordsSnapshot.records,
    sources: {
      profileFile: PROFILE_FILE_NAME,
      recordsFile: RECORDS_FILE_NAME,
    },
  };
}

function buildBackup(user, crmData) {
  const now = new Date().toISOString();
  const backupCore = {
    app: 'mycloud',
    type: 'mycloud-crm-backup',
    schemaVersion: BACKUP_SCHEMA_VERSION,
    backupId: randomUUID(),
    googleSub: user.sub,
    user: {
      sub: user.sub,
      email: user.email || '',
      name: user.name || '',
    },
    backupTimestamp: now,
    createdAt: now,
    updatedAt: now,
    source: {
      application: 'MyCloud',
      description: 'CRM data stored in the authenticated user’s Google Drive App Data Folder',
      modules: crmData.sources,
      unavailableModules: ['customers', 'weddingBookings', 'enquiries', 'tasks', 'appointments'],
    },
    data: {
      profile: crmData.profile,
      records: crmData.records,
    },
    counts: {
      profile: crmData.profile ? 1 : 0,
      records: crmData.records.length,
    },
  };

  const contentSha256 = sha256Hex(backupCore);
  return {
    ...backupCore,
    integrity: {
      algorithm: 'sha256',
      canonicalization: 'stable-json-v1',
      contentSha256,
    },
  };
}

export async function backupNow(accessToken, user) {
  return withAppDataAccountLock(user.sub, async () => {
    const crmData = await collectCrmDataUnlocked(accessToken, user);
    const backup = buildBackup(user, crmData);

    const backupFiles = await findAppDataFiles(accessToken, CRM_BACKUP_FILE_NAME);
    const existing = backupFiles[0] || null;

    if (existing) {
      const { etag } = await getAppDataFileMetadata(accessToken, existing.id);
      await updateJsonFile(accessToken, existing.id, backup, { ifMatch: etag || undefined });
    } else {
      await createJsonFile(accessToken, {
        name: CRM_BACKUP_FILE_NAME,
        data: backup,
        appProperties: { mycloudApp: 'mycloud', mycloudGoogleSub: user.sub },
      });
    }

    const files = await listAllAppDataFiles(accessToken);
    const verification = await inspectBackupFile(accessToken, user, files);
    const now = new Date().toISOString();
    const backupTimestamp = backup.backupTimestamp;
    const persistResult = await tryPersistBackupStatus(accessToken, user, {
      status: verification.status,
      lastBackupAt: backupTimestamp,
      lastBackupModifiedTime: verification.file?.modifiedTime || null,
      lastVerifiedAt: now,
      backupSha256: verification.sha256 || null,
      lastError: verification.error,
    });

    if (!verification.verified) {
      throw new AppError(
        409,
        verification.error?.code || 'BACKUP_VERIFICATION_FAILED',
        verification.error?.message || 'Backup verification failed after upload.',
      );
    }

    const updatedFiles = await listAllAppDataFiles(accessToken);
    const statusSnapshot = await readBackupStatusFile(accessToken, user.sub, updatedFiles);
    const response = statusResponse({ files: updatedFiles, googleAccountEmail: user.email, statusSnapshot });

    return {
      ...response,
      backupStatus: 'verified',
      lastBackupAt: backupTimestamp,
      lastVerifiedAt: now,
      lastError: null,
      backup: {
        fileName: CRM_BACKUP_FILE_NAME,
        backupId: backup.backupId,
        schemaVersion: BACKUP_SCHEMA_VERSION,
        sha256: verification.sha256,
        created: !existing,
        updated: Boolean(existing),
        duplicateFiles: backupFiles.length - 1,
        counts: backup.counts,
        persistedStatus: persistResult.persisted,
        statusPersistenceError: persistResult.error || null,
      },
      backupVerification: {
        verified: true,
        status: 'verified',
        sha256: verification.sha256,
        persisted: persistResult.persisted,
        persistenceError: persistResult.error || null,
      },
    };
  });
}
