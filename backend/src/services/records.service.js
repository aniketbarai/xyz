import { randomUUID } from 'node:crypto';
import {
  RECORDS_FILE_NAME,
  RECORDS_APP_PROPERTY_KEY,
} from '../config/google.js';
import {
  readCollection,
  mutateCollection,
  readCollectionLockless,
  isPlainObject,
} from './collectionStore.service.js';
import { withAppDataAccountLock } from './appDataLock.service.js';
import { AppError } from '../utils/errors.js';

// Legacy generic records (records.json). Shares the same safe
// read-modify-write engine as the Wedding Studio CRM collections
// (clients.json / leads.json) via collectionStore.service.js.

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

function recordsStoreOptions(user) {
  return {
    fileName: RECORDS_FILE_NAME,
    label: 'records',
    errorPrefix: 'RECORDS',
    appPropertyKey: RECORDS_APP_PROPERTY_KEY,
    serialize: (items, snapshot) => buildStoredRecords(user, items, snapshot?.raw || {}),
    deserialize: (data) => parseStoredRecords(data, user.sub),
  };
}

function sortByCreatedDesc(records) {
  return [...records].sort(
    (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
  );
}

export async function getRecordsLockless(accessToken, user) {
  const snapshot = await readCollectionLockless(accessToken, user, recordsStoreOptions(user));
  return { ...snapshot, records: sortByCreatedDesc(snapshot.items) };
}

export async function getRecords(accessToken, user) {
  return withAppDataAccountLock(user.sub, async () => {
    const snapshot = await readCollection(accessToken, user, recordsStoreOptions(user));
    return {
      duplicates: snapshot.duplicates,
      file: snapshot.fileId
        ? { id: snapshot.fileId, name: RECORDS_FILE_NAME }
        : { id: null, name: RECORDS_FILE_NAME },
      created: snapshot.created,
      updated: snapshot.updated,
      records: sortByCreatedDesc(snapshot.items),
    };
  });
}

export async function createRecord(accessToken, user, input) {
  const fields = sanitizeRecordInput(input);
  return mutateCollection(accessToken, user, recordsStoreOptions(user), (items) => {
    const now = new Date().toISOString();
    const record = {
      id: randomUUID(),
      ...fields,
      company: fields.company || '',
      notes: fields.notes || '',
      createdAt: now,
      updatedAt: now,
    };
    return { items: [...items, record], result: { record } };
  });
}

export async function updateRecord(accessToken, user, recordId, input) {
  if (!ID_PATTERN.test(recordId || '')) {
    throw new AppError(400, 'RECORD_ID_INVALID', 'Record ID is invalid.');
  }
  const fields = sanitizeRecordInput(input, { partial: true });

  return mutateCollection(accessToken, user, recordsStoreOptions(user), (items) => {
    const index = items.findIndex((record) => record.id === recordId);
    if (index === -1) {
      throw new AppError(404, 'RECORD_NOT_FOUND', 'Record not found.');
    }

    const existing = items[index];
    const updated = {
      ...existing,
      ...fields,
      company: fields.company ?? existing.company ?? '',
      notes: fields.notes ?? existing.notes ?? '',
      id: existing.id,
      createdAt: existing.createdAt,
      updatedAt: new Date().toISOString(),
    };

    const records = items.map((record, recordIndex) =>
      recordIndex === index ? updated : record,
    );
    return { items: records, result: { record: updated } };
  });
}

export async function deleteRecord(accessToken, user, recordId) {
  if (!ID_PATTERN.test(recordId || '')) {
    throw new AppError(400, 'RECORD_ID_INVALID', 'Record ID is invalid.');
  }

  return mutateCollection(accessToken, user, recordsStoreOptions(user), (items) => {
    if (!items.some((record) => record.id === recordId)) {
      throw new AppError(404, 'RECORD_NOT_FOUND', 'Record not found.');
    }
    return {
      items: items.filter((record) => record.id !== recordId),
      result: { deletedId: recordId },
    };
  });
}
