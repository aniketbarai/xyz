import { randomUUID } from 'node:crypto';
import {
  RECORDS_FILE_NAME,
  RECORDS_APP_PROPERTY_KEY,
} from '../config/google.js';
import {
  findAppDataFiles,
  getAppDataFileMetadata,
  downloadFileJson,
  createJsonFile,
  updateJsonFile,
} from './appDataFile.service.js';
import { AppError } from '../utils/errors.js';

// Serializes read-modify-write cycles per Google account inside this process.
// Cross-instance concurrency is additionally constrained by Drive ETags (If-Match)
// on updates. A multi-instance deployment cannot create a durable distributed
// lock without introducing a database, which this app intentionally avoids.
const accountLocks = new Map();

function withAccountLock(googleSub, operation) {
  const key = String(googleSub || 'anonymous');
  const previous = accountLocks.get(key) || Promise.resolve();
  let release;
  const current = new Promise((resolve) => {
    release = resolve;
  });
  accountLocks.set(
    key,
    previous.then(() => current),
  );

  return previous
    .then(operation)
    .finally(() => {
      release();
      if (accountLocks.get(key) === current) accountLocks.delete(key);
    });
}

const RECORD_LIMITS = {
  fullName: 120,
  email: 254,
  mobile: 25,
  company: 120,
  notes: 2000,
};

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const MOBILE_PATTERN = /^[+()\-\s\d]{7,25}$/;
const ID_PATTERN = /^[A-Za-z0-9_-]{8,80}$/;

function requiredString(input, field, limits, { partial = false } = {}) {
  const value = input[field];
  if (value === undefined || value === null) {
    if (partial) return undefined;
    throw new AppError(400, 'RECORD_VALIDATION', `Field "${field}" is required.`);
  }
  if (typeof value !== 'string') {
    throw new AppError(400, 'RECORD_VALIDATION', `Field "${field}" must be a string.`);
  }
  const trimmed = value.trim();
  if (!partial && !trimmed) {
    throw new AppError(400, 'RECORD_VALIDATION', `Field "${field}" is required.`);
  }
  if (trimmed.length > limits) {
    throw new AppError(400, 'RECORD_VALIDATION', `Field "${field}" must be at most ${limits} characters.`);
  }
  return trimmed;
}

function validateEmail(email) {
  if (!EMAIL_PATTERN.test(email)) {
    throw new AppError(400, 'RECORD_VALIDATION', 'Email address is invalid.');
  }
  return email.toLowerCase();
}

function validateMobile(mobile) {
  const digits = mobile.replace(/\D/g, '');
  if (!MOBILE_PATTERN.test(mobile) || digits.length < 7 || digits.length > 15) {
    throw new AppError(400, 'RECORD_VALIDATION', 'Mobile number is invalid.');
  }
  return mobile;
}

export function sanitizeRecordInput(input, { partial = false } = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new AppError(400, 'RECORD_VALIDATION', 'Record data must be an object.');
  }

  const fullName = requiredString(input, 'fullName', RECORD_LIMITS.fullName, { partial });
  const emailInput = requiredString(input, 'email', RECORD_LIMITS.email, { partial });
  const mobileInput = requiredString(input, 'mobile', RECORD_LIMITS.mobile, { partial });
  const company = requiredString(input, 'company', RECORD_LIMITS.company, { partial: true });
  const notes = requiredString(input, 'notes', RECORD_LIMITS.notes, { partial: true });

  const output = {};
  if (fullName !== undefined) output.fullName = fullName;
  if (emailInput !== undefined) {
    output.email = validateEmail(emailInput);
  }
  if (mobileInput !== undefined) {
    output.mobile = validateMobile(mobileInput);
  }
  if (company !== undefined) output.company = company;
  if (notes !== undefined) output.notes = notes;

  if (partial && Object.keys(output).length === 0) {
    throw new AppError(400, 'RECORD_VALIDATION', 'Provide at least one field to update.');
  }
  return output;
}

function isPlainObject(value) {
  return value && typeof value === 'object' && !Array.isArray(value);
}

function assertValidStoredRecord(record, index) {
  if (
    !isPlainObject(record) ||
    typeof record.id !== 'string' ||
    !ID_PATTERN.test(record.id) ||
    typeof record.fullName !== 'string' ||
    typeof record.email !== 'string' ||
    typeof record.mobile !== 'string' ||
    typeof record.createdAt !== 'string' ||
    Number.isNaN(new Date(record.createdAt).getTime())
  ) {
    throw new AppError(
      502,
      'RECORDS_UNREADABLE',
      `Stored record #${index + 1} is invalid. No data was overwritten.`,
    );
  }
  return record;
}

function parseStoredRecords(data, googleSub) {
  if (data === null || data === undefined) return [];

  if (isPlainObject(data) && data.googleSub && googleSub && data.googleSub !== googleSub) {
    throw new AppError(
      409,
      'RECORDS_ACCOUNT_MISMATCH',
      'The stored records file belongs to a different Google account.',
    );
  }

  const records = Array.isArray(data) ? data : data.records;
  if (!Array.isArray(records)) {
    throw new AppError(
      502,
      'RECORDS_UNREADABLE',
      'Your records file could not be read or is corrupted.',
    );
  }
  return records.map(assertValidStoredRecord);
}

function buildStoredRecords(user, records, existing = {}) {
  const now = new Date().toISOString();
  return {
    app: 'mycloud',
    version: 1,
    googleSub: user.sub,
    records,
    createdAt: existing.createdAt || now,
    updatedAt: now,
  };
}

async function readRecordsFromDrive(accessToken, googleSub) {
  const files = await findAppDataFiles(accessToken, RECORDS_FILE_NAME);
  if (!files.length) {
    return {
      records: [],
      fileId: null,
      duplicates: 0,
      created: null,
      updated: null,
      etag: null,
      headRevisionId: null,
      raw: null,
    };
  }

  const file = files[0];
  const [{ etag }, data] = await Promise.all([
    getAppDataFileMetadata(accessToken, file.id),
    downloadFileJson(accessToken, file.id, 'Your records file'),
  ]);

  return {
    records: parseStoredRecords(data, googleSub),
    fileId: file.id,
    duplicates: files.length - 1,
    created: data?.createdAt || file.createdTime || null,
    updated: data?.updatedAt || file.modifiedTime || null,
    etag,
    headRevisionId: file.headRevisionId || null,
    raw: data,
  };
}

async function persistRecordsToDrive({ accessToken, user, records, snapshot }) {
  const payload = buildStoredRecords(user, records, snapshot?.raw || {});

  if (!snapshot?.fileId) {
    const created = await createJsonFile(accessToken, {
      name: RECORDS_FILE_NAME,
      data: payload,
      appProperties: {
        mycloudApp: 'mycloud',
        [RECORDS_APP_PROPERTY_KEY]: user.sub,
      },
    });
    return { ...snapshot, fileId: created.id, created: payload.createdAt, updated: payload.updatedAt };
  }

  // If Google supplied an ETag, make the update conditional. A changed file
  // yields 409 from classifyGoogleApiError instead of silently overwriting.
  await updateJsonFile(accessToken, snapshot.fileId, payload, { ifMatch: snapshot.etag || undefined });
  return { ...snapshot, updated: payload.updatedAt };
}

function publicSnapshot(snapshot) {
  return {
    duplicates: snapshot.duplicates,
    file: snapshot.fileId
      ? { id: snapshot.fileId, name: RECORDS_FILE_NAME }
      : { id: null, name: RECORDS_FILE_NAME },
    created: snapshot.created || null,
    updated: snapshot.updated || null,
  };
}

export async function getRecords(accessToken, user) {
  return withAccountLock(user.sub, async () => {
    const snapshot = await readRecordsFromDrive(accessToken, user.sub);
    const sorted = [...snapshot.records].sort((a, b) => {
      const left = new Date(b.createdAt).getTime();
      const right = new Date(a.createdAt).getTime();
      return (Number.isNaN(left) ? 0 : left) - (Number.isNaN(right) ? 0 : right);
    });
    return { ...publicSnapshot(snapshot), records: sorted };
  });
}

export async function createRecord(accessToken, user, input) {
  const fields = sanitizeRecordInput(input);
  return withAccountLock(user.sub, async () => {
    const snapshot = await readRecordsFromDrive(accessToken, user.sub);
    const now = new Date().toISOString();
    const record = {
      id: randomUUID(),
      ...fields,
      company: fields.company || '',
      notes: fields.notes || '',
      createdAt: now,
      updatedAt: now,
    };
    const saved = await persistRecordsToDrive({
      accessToken,
      user,
      records: [...snapshot.records, record],
      snapshot,
    });
    return { ...publicSnapshot(saved), record };
  });
}

export async function updateRecord(accessToken, user, recordId, input) {
  if (!ID_PATTERN.test(recordId || '')) {
    throw new AppError(400, 'RECORD_ID_INVALID', 'Record ID is invalid.');
  }
  const fields = sanitizeRecordInput(input, { partial: true });

  return withAccountLock(user.sub, async () => {
    const snapshot = await readRecordsFromDrive(accessToken, user.sub);
    if (!snapshot.fileId) {
      throw new AppError(404, 'RECORD_NOT_FOUND', 'Record not found.');
    }

    const index = snapshot.records.findIndex((record) => record.id === recordId);
    if (index === -1) {
      throw new AppError(404, 'RECORD_NOT_FOUND', 'Record not found.');
    }

    const existing = snapshot.records[index];
    const updated = {
      ...existing,
      ...fields,
      company: fields.company ?? existing.company ?? '',
      notes: fields.notes ?? existing.notes ?? '',
      id: existing.id,
      createdAt: existing.createdAt,
      updatedAt: new Date().toISOString(),
    };

    const records = snapshot.records.map((record, recordIndex) =>
      recordIndex === index ? updated : record,
    );
    const saved = await persistRecordsToDrive({ accessToken, user, records, snapshot });
    return { ...publicSnapshot(saved), record: updated };
  });
}

export async function deleteRecord(accessToken, user, recordId) {
  if (!ID_PATTERN.test(recordId || '')) {
    throw new AppError(400, 'RECORD_ID_INVALID', 'Record ID is invalid.');
  }

  return withAccountLock(user.sub, async () => {
    const snapshot = await readRecordsFromDrive(accessToken, user.sub);
    if (!snapshot.fileId) {
      throw new AppError(404, 'RECORD_NOT_FOUND', 'Record not found.');
    }

    const index = snapshot.records.findIndex((record) => record.id === recordId);
    if (index === -1) {
      throw new AppError(404, 'RECORD_NOT_FOUND', 'Record not found.');
    }

    const records = snapshot.records.filter((record) => record.id !== recordId);
    const saved = await persistRecordsToDrive({ accessToken, user, records, snapshot });
    return { ...publicSnapshot(saved), deletedId: recordId };
  });
}
