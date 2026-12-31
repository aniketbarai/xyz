import { randomUUID } from 'node:crypto';
import {
  STUDIO_PROFILE_FILE_NAME,
  CLIENTS_FILE_NAME,
  LEADS_FILE_NAME,
  SETTINGS_FILE_NAME,
  CRM_FILE_NAMES,
  CRM_APP_PROPERTY_KEY,
} from '../config/google.js';
import {
  findAppDataFiles,
  getAppDataFileMetadata,
  downloadFileJson,
  createJsonFile,
  updateJsonFile,
  deleteAppDataFile,
  listAllAppDataFiles,
} from './appDataFile.service.js';
import {
  readCollection,
  mutateCollection,
  isPlainObject,
} from './collectionStore.service.js';
import { withAppDataAccountLock } from './appDataLock.service.js';
import { AppError } from '../utils/errors.js';

/**
 * Wedding Studio CRM storage service.
 *
 * Google Drive (the authenticated user's hidden App Data Folder) is the ONLY
 * persistent storage. Every method derives ownership from the verified
 * session — the frontend never supplies a user ID, account ID, or Drive file
 * ID that influences where data is read from or written to.
 *
 * File layout inside the App Data Folder:
 *   studio-profile.json  — the studio owner's profile (created on first login)
 *   clients.json         — JSON array of client records
 *   leads.json           — JSON array of lead records
 *   settings.json        — CRM settings object
 */

export const CRM_APP = 'wedding-studio-crm';
export const CRM_SCHEMA_VERSION = 1;

export const LEAD_STATUSES = [
  'New',
  'Contacted',
  'Follow-up',
  'Quotation Sent',
  'Converted',
  'Lost',
];

// ---------------------------------------------------------------------------
// Low-level file operations (the reusable storage primitives)
// ---------------------------------------------------------------------------

/**
 * Reads a named file from the App Data Folder.
 * Returns null when the file does not exist. When duplicates exist the
 * oldest file wins and the count is reported — never deleted automatically.
 */
export async function getFile(accessToken, fileName) {
  const files = await findAppDataFiles(accessToken, fileName);
  if (!files.length) return null;
  const file = files[0];
  const [{ etag }, data] = await Promise.all([
    getAppDataFileMetadata(accessToken, file.id),
    downloadFileJson(accessToken, file.id, `Your ${fileName} file`),
  ]);
  return {
    fileId: file.id,
    name: file.name,
    data,
    etag,
    duplicates: files.length - 1,
    createdTime: file.createdTime || null,
    modifiedTime: file.modifiedTime || null,
    headRevisionId: file.headRevisionId || null,
    appProperties: file.appProperties || {},
  };
}

/** Creates a JSON file in the App Data Folder. */
export async function createFile(accessToken, fileName, data, { appProperties = {} } = {}) {
  return createJsonFile(accessToken, { name: fileName, data, appProperties });
}

/**
 * Replaces a file's JSON content. Pass `ifMatch` (an ETag captured at read
 * time) for a conditional write — Google answers 412 when the file changed.
 */
export async function updateFile(accessToken, fileId, data, { ifMatch } = {}) {
  return updateJsonFile(accessToken, fileId, data, { ifMatch });
}

/** Permanently deletes a file the backend resolved from the App Data Folder. */
export async function deleteFile(accessToken, fileId) {
  return deleteAppDataFile(accessToken, fileId);
}

// ---------------------------------------------------------------------------
// First-login initialization
// ---------------------------------------------------------------------------

function buildStudioProfile(user, existing = {}) {
  const now = new Date().toISOString();
  return {
    app: CRM_APP,
    version: CRM_SCHEMA_VERSION,
    ...existing,
    googleSub: user.sub,
    email: user.email || existing.email || '',
    name: existing.name ?? user.name ?? '',
    givenName: existing.givenName ?? user.givenName ?? '',
    familyName: existing.familyName ?? user.familyName ?? '',
    picture: existing.picture ?? user.picture ?? '',
    createdAt: existing.createdAt || now,
    updatedAt: now,
  };
}

function buildSettings(user, existing = {}) {
  const now = new Date().toISOString();
  return {
    app: CRM_APP,
    version: CRM_SCHEMA_VERSION,
    googleSub: user.sub,
    createdAt: existing.createdAt || now,
    updatedAt: now,
    ...existing,
    googleSub: user.sub,
    updatedAt: now,
  };
}

const CRM_APP_PROPERTIES = (user) => ({
  mycloudApp: 'mycloud',
  [CRM_APP_PROPERTY_KEY]: user.sub,
});

/**
 * Ensures the four CRM files exist in the App Data Folder, creating any that
 * are missing. Existing files are NEVER overwritten — this is what makes
 * repeat logins safe. Runs under the per-account lock so concurrent logins
 * cannot create duplicates.
 */
export async function ensureCrmFiles(accessToken, user) {
  return withAppDataAccountLock(user.sub, async () => {
    const created = [];
    const existing = [];

    const ensure = async (fileName, build) => {
      const files = await findAppDataFiles(accessToken, fileName);
      if (files.length) {
        existing.push(fileName);
        return;
      }
      await createJsonFile(accessToken, {
        name: fileName,
        data: build(),
        appProperties: CRM_APP_PROPERTIES(user),
      });
      created.push(fileName);
    };

    await ensure(STUDIO_PROFILE_FILE_NAME, () => buildStudioProfile(user));
    await ensure(CLIENTS_FILE_NAME, () => []);
    await ensure(LEADS_FILE_NAME, () => []);
    await ensure(SETTINGS_FILE_NAME, () => buildSettings(user));

    return { created, existing };
  });
}

// ---------------------------------------------------------------------------
// Storage status + verification (Google Drive Settings page)
// ---------------------------------------------------------------------------

function fileSize(value) {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
}

/**
 * GET /api/storage/status — a truthful snapshot of the CRM storage state:
 * connection, App Data Folder access, per-file presence, and the time of the
 * last successful storage write (the newest modifiedTime across CRM files).
 */
export async function getStorageStatus(accessToken, user) {
  return withAppDataAccountLock(user.sub, async () => {
    const allFiles = await listAllAppDataFiles(accessToken);
    const byName = new Map();
    for (const file of allFiles) {
      if (!byName.has(file.name)) byName.set(file.name, []);
      byName.get(file.name).push(file);
    }

    const crmFiles = CRM_FILE_NAMES.map((name) => {
      const matches = byName.get(name) || [];
      const primary = matches[0] || null;
      return {
        name,
        exists: Boolean(primary),
        fileId: primary?.id || null,
        size: fileSize(primary?.size),
        createdTime: primary?.createdTime || null,
        modifiedTime: primary?.modifiedTime || null,
        duplicates: Math.max(0, matches.length - 1),
      };
    });

    const modifiedTimes = crmFiles
      .map((file) => file.modifiedTime)
      .filter(Boolean)
      .sort();
    const lastSuccessfulOperationAt = modifiedTimes.length
      ? modifiedTimes[modifiedTimes.length - 1]
      : null;

    return {
      connection: 'connected',
      storageType: 'Google Drive App Data Folder',
      googleAccountEmail: user.email || '',
      appDataFolderAccess: true,
      crmFiles,
      crmFileCount: crmFiles.filter((file) => file.exists).length,
      totalFiles: allFiles.length,
      lastSuccessfulOperationAt,
      lastError: null,
    };
  });
}

/**
 * POST /api/storage/verify — actually checks Google Drive access: lists the
 * App Data Folder, then downloads and parses every CRM file, confirming each
 * one is readable JSON owned by this Google account. Reports per-file
 * results; never fabricates a success.
 */
export async function verifyStorage(accessToken, user) {
  return withAppDataAccountLock(user.sub, async () => {
    const checkedAt = new Date().toISOString();
    const files = [];

    for (const name of CRM_FILE_NAMES) {
      const entry = { name, exists: false, verified: false, error: null };
      try {
        const found = await getFile(accessToken, name);
        if (!found) {
          entry.error = {
            code: 'CRM_FILE_MISSING',
            message: `${name} does not exist yet. It will be created automatically.`,
          };
        } else {
          entry.exists = true;
          entry.fileId = found.fileId;
          entry.size = fileSize(found.data ? Buffer.byteLength(JSON.stringify(found.data)) : 0);
          entry.modifiedTime = found.modifiedTime;
          entry.duplicates = found.duplicates;

          const ownerSub = found.appProperties?.[CRM_APP_PROPERTY_KEY];
          if (ownerSub && ownerSub !== user.sub) {
            entry.error = {
              code: 'CRM_FILE_ACCOUNT_MISMATCH',
              message: `${name} belongs to a different Google account.`,
            };
          } else if (isPlainObject(found.data) && found.data.googleSub && found.data.googleSub !== user.sub) {
            entry.error = {
              code: 'CRM_FILE_ACCOUNT_MISMATCH',
              message: `${name} belongs to a different Google account.`,
            };
          } else if (
            (name === CLIENTS_FILE_NAME || name === LEADS_FILE_NAME) &&
            !Array.isArray(found.data) &&
            !(isPlainObject(found.data) && Array.isArray(found.data[name === CLIENTS_FILE_NAME ? 'clients' : 'leads']))
          ) {
            entry.error = {
              code: 'CRM_FILE_UNREADABLE',
              message: `${name} does not contain a valid JSON array.`,
            };
          } else {
            entry.verified = true;
          }
        }
      } catch (error) {
        entry.error = {
          code: error.code || 'CRM_FILE_UNREADABLE',
          message: error.message || `${name} could not be verified.`,
        };
      }
      files.push(entry);
    }

    const allVerified = files.every((file) => file.verified);
    const allPresent = files.every((file) => file.exists);

    return {
      checkedAt,
      connection: 'connected',
      appDataFolderAccess: true,
      files,
      verified: allVerified,
      status: allVerified ? 'verified' : allPresent ? 'degraded' : 'incomplete',
      lastError: files.find((file) => file.error)?.error || null,
    };
  });
}

// ---------------------------------------------------------------------------
// Shared validation helpers
// ---------------------------------------------------------------------------

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const MOBILE_PATTERN = /^[+()\-\s\d]{7,25}$/;
const ID_PATTERN = /^[A-Za-z0-9_-]{8,80}$/;
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

function stringField(input, field, { required = false, max = 200, partial = false } = {}) {
  const value = input[field];
  if (value === undefined || value === null) {
    if (partial) return undefined;
    if (required) {
      throw new AppError(400, 'CRM_VALIDATION', `Field "${field}" is required.`);
    }
    return undefined;
  }
  if (typeof value !== 'string') {
    throw new AppError(400, 'CRM_VALIDATION', `Field "${field}" must be a string.`);
  }
  const trimmed = value.trim();
  if (required && !partial && !trimmed) {
    throw new AppError(400, 'CRM_VALIDATION', `Field "${field}" is required.`);
  }
  if (trimmed.length > max) {
    throw new AppError(
      400,
      'CRM_VALIDATION',
      `Field "${field}" must be at most ${max} characters.`,
    );
  }
  return trimmed;
}

function emailField(input, { partial = false } = {}) {
  const email = stringField(input, 'email', { required: false, max: 254, partial });
  if (email === undefined) return undefined;
  if (!email) return '';
  if (!EMAIL_PATTERN.test(email)) {
    throw new AppError(400, 'CRM_VALIDATION', 'Email address is invalid.');
  }
  return email.toLowerCase();
}

function mobileField(input, { partial = false } = {}) {
  const mobile = stringField(input, 'mobile', { required: true, max: 25, partial });
  if (mobile === undefined) return undefined;
  const digits = mobile.replace(/\D/g, '');
  if (!MOBILE_PATTERN.test(mobile) || digits.length < 7 || digits.length > 15) {
    throw new AppError(400, 'CRM_VALIDATION', 'Mobile number is invalid.');
  }
  return mobile;
}

function dateField(input, field, { partial = false } = {}) {
  const value = stringField(input, field, { required: false, max: 10, partial });
  if (value === undefined) return undefined;
  if (!value) return '';
  const parsed = new Date(`${value}T00:00:00Z`);
  if (!DATE_PATTERN.test(value) || Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value) {
    throw new AppError(400, 'CRM_VALIDATION', `Field "${field}" must be a valid date (YYYY-MM-DD).`);
  }
  return value;
}

function assertObjectInput(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new AppError(400, 'CRM_VALIDATION', 'Data must be an object.');
  }
}

function assertValidStoredItem(item, index, { idField, requiredFields, errorPrefix, label }) {
  const valid =
    isPlainObject(item) &&
    typeof item[idField] === 'string' &&
    ID_PATTERN.test(item[idField]) &&
    requiredFields.every((field) => typeof item[field] === 'string') &&
    typeof item.createdAt === 'string' &&
    !Number.isNaN(new Date(item.createdAt).getTime());
  if (!valid) {
    throw new AppError(
      502,
      `${errorPrefix}_UNREADABLE`,
      `Stored ${label} #${index + 1} is invalid. No data was overwritten.`,
    );
  }
  return item;
}

/**
 * Builds a deserialize function for a plain-array collection file. Accepts
 * both a bare JSON array (the canonical format) and an envelope object with
 * the collection key, so older or hand-edited files still load.
 */
function collectionDeserializer({ collectionKey, errorPrefix, label, validateItem }) {
  return (data, user) => {
    if (data === null || data === undefined) return [];
    if (isPlainObject(data) && data.googleSub && user?.sub && data.googleSub !== user.sub) {
      throw new AppError(
        409,
        `${errorPrefix}_ACCOUNT_MISMATCH`,
        `The ${label} file belongs to a different Google account.`,
      );
    }
    const items = Array.isArray(data) ? data : data?.[collectionKey];
    if (!Array.isArray(items)) {
      throw new AppError(
        502,
        `${errorPrefix}_UNREADABLE`,
        `Your ${label} file could not be read or is corrupted.`,
      );
    }
    return items.map((item, index) => validateItem(item, index));
  };
}

function assertValidId(id, errorPrefix) {
  if (!ID_PATTERN.test(id || '')) {
    throw new AppError(400, `${errorPrefix}_ID_INVALID`, 'ID is invalid.');
  }
}

// ---------------------------------------------------------------------------
// Clients
// ---------------------------------------------------------------------------

const CLIENT_LIMITS = {
  fullName: 120,
  weddingVenue: 160,
  city: 120,
  notes: 2000,
};

export function sanitizeClientInput(input, { partial = false } = {}) {
  assertObjectInput(input);
  const output = {};

  const fullName = stringField(input, 'fullName', {
    required: true,
    max: CLIENT_LIMITS.fullName,
    partial,
  });
  if (fullName !== undefined) output.fullName = fullName;

  const email = emailField(input, { partial });
  if (email !== undefined) output.email = email;

  const mobile = mobileField(input, { partial });
  if (mobile !== undefined) output.mobile = mobile;

  const weddingDate = dateField(input, 'weddingDate', { partial });
  if (weddingDate !== undefined) output.weddingDate = weddingDate;

  const weddingVenue = stringField(input, 'weddingVenue', {
    max: CLIENT_LIMITS.weddingVenue,
    partial: true,
  });
  if (weddingVenue !== undefined) output.weddingVenue = weddingVenue;

  const city = stringField(input, 'city', { max: CLIENT_LIMITS.city, partial: true });
  if (city !== undefined) output.city = city;

  const notes = stringField(input, 'notes', { max: CLIENT_LIMITS.notes, partial: true });
  if (notes !== undefined) output.notes = notes;

  if (partial && Object.keys(output).length === 0) {
    throw new AppError(400, 'CRM_VALIDATION', 'Provide at least one field to update.');
  }
  return output;
}

const clientStoreOptions = {
  fileName: CLIENTS_FILE_NAME,
  label: 'clients',
  errorPrefix: 'CLIENTS',
  appPropertyKey: CRM_APP_PROPERTY_KEY,
  serialize: (items) => items,
  deserialize: collectionDeserializer({
    collectionKey: 'clients',
    errorPrefix: 'CLIENTS',
    label: 'clients',
    validateItem: (item, index) =>
      assertValidStoredItem(item, index, {
        idField: 'id',
        requiredFields: ['fullName', 'mobile'],
        errorPrefix: 'CLIENTS',
        label: 'client',
      }),
  }),
};

function sortByCreatedDesc(items) {
  return [...items].sort(
    (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
  );
}

/** GET /api/clients — every client, newest first. */
export async function getClients(accessToken, user) {
  const snapshot = await readCollection(accessToken, user, clientStoreOptions);
  return {
    duplicates: snapshot.duplicates,
    file: snapshot.fileId
      ? { id: snapshot.fileId, name: CLIENTS_FILE_NAME }
      : { id: null, name: CLIENTS_FILE_NAME },
    created: snapshot.created,
    updated: snapshot.updated,
    clients: sortByCreatedDesc(snapshot.items),
  };
}

/** POST /api/clients — creates a client with a server-generated UUID. */
export async function saveClient(accessToken, user, input) {
  const fields = sanitizeClientInput(input);
  return mutateCollection(accessToken, user, clientStoreOptions, (items) => {
    const now = new Date().toISOString();
    const id = randomUUID();
    // Duplicate prevention: never write two records with the same ID.
    if (items.some((item) => item.id === id)) {
      throw new AppError(409, 'CLIENTS_DUPLICATE', 'A client with this ID already exists.');
    }
    const client = {
      id,
      fullName: fields.fullName,
      email: fields.email || '',
      mobile: fields.mobile,
      weddingDate: fields.weddingDate || '',
      weddingVenue: fields.weddingVenue || '',
      city: fields.city || '',
      notes: fields.notes || '',
      createdAt: now,
      updatedAt: now,
    };
    return { items: [...items, client], result: { client } };
  });
}

/** PUT /api/clients/:id — partial update; id and createdAt are immutable. */
export async function updateClient(accessToken, user, clientId, input) {
  assertValidId(clientId, 'CLIENTS');
  const fields = sanitizeClientInput(input, { partial: true });
  return mutateCollection(accessToken, user, clientStoreOptions, (items) => {
    const index = items.findIndex((item) => item.id === clientId);
    if (index === -1) {
      throw new AppError(404, 'CLIENT_NOT_FOUND', 'Client not found.');
    }
    const existing = items[index];
    const updated = {
      ...existing,
      ...fields,
      id: existing.id,
      createdAt: existing.createdAt,
      updatedAt: new Date().toISOString(),
    };
    const next = items.map((item, itemIndex) => (itemIndex === index ? updated : item));
    return { items: next, result: { client: updated } };
  });
}

/** DELETE /api/clients/:id */
export async function deleteClient(accessToken, user, clientId) {
  assertValidId(clientId, 'CLIENTS');
  return mutateCollection(accessToken, user, clientStoreOptions, (items) => {
    if (!items.some((item) => item.id === clientId)) {
      throw new AppError(404, 'CLIENT_NOT_FOUND', 'Client not found.');
    }
    return {
      items: items.filter((item) => item.id !== clientId),
      result: { deletedId: clientId },
    };
  });
}

// ---------------------------------------------------------------------------
// Leads
// ---------------------------------------------------------------------------

const LEAD_LIMITS = {
  customerName: 120,
  eventType: 120,
  eventLocation: 200,
  estimatedBudget: 50,
  leadSource: 120,
  notes: 2000,
};

export function sanitizeLeadInput(input, { partial = false } = {}) {
  assertObjectInput(input);
  const output = {};

  const customerName = stringField(input, 'customerName', {
    required: true,
    max: LEAD_LIMITS.customerName,
    partial,
  });
  if (customerName !== undefined) output.customerName = customerName;

  const mobile = mobileField(input, { partial });
  if (mobile !== undefined) output.mobile = mobile;

  const email = emailField(input, { partial });
  if (email !== undefined) output.email = email;

  const weddingDate = dateField(input, 'weddingDate', { partial });
  if (weddingDate !== undefined) output.weddingDate = weddingDate;

  const eventType = stringField(input, 'eventType', { max: LEAD_LIMITS.eventType, partial: true });
  if (eventType !== undefined) output.eventType = eventType;

  const eventLocation = stringField(input, 'eventLocation', {
    max: LEAD_LIMITS.eventLocation,
    partial: true,
  });
  if (eventLocation !== undefined) output.eventLocation = eventLocation;

  // Budget is free-form text ("₹50,000", "50000", "1-2 lakh") — accept a
  // number too and normalize it to a string for storage.
  let estimatedBudget = input.estimatedBudget;
  if (estimatedBudget !== undefined && estimatedBudget !== null) {
    if (typeof estimatedBudget === 'number') {
      estimatedBudget = String(estimatedBudget);
    }
    if (typeof estimatedBudget !== 'string') {
      throw new AppError(400, 'CRM_VALIDATION', 'Field "estimatedBudget" must be a string.');
    }
    estimatedBudget = estimatedBudget.trim();
    if (estimatedBudget.length > LEAD_LIMITS.estimatedBudget) {
      throw new AppError(
        400,
        'CRM_VALIDATION',
        `Field "estimatedBudget" must be at most ${LEAD_LIMITS.estimatedBudget} characters.`,
      );
    }
    output.estimatedBudget = estimatedBudget;
  } else if (partial) {
    // leave unset
  } else {
    output.estimatedBudget = '';
  }

  const leadSource = stringField(input, 'leadSource', { max: LEAD_LIMITS.leadSource, partial: true });
  if (leadSource !== undefined) output.leadSource = leadSource;

  const leadStatus = stringField(input, 'leadStatus', { max: 32, partial: true });
  if (leadStatus !== undefined) {
    if (!leadStatus) {
      output.leadStatus = 'New';
    } else if (!LEAD_STATUSES.includes(leadStatus)) {
      throw new AppError(
        400,
        'CRM_VALIDATION',
        `Lead status must be one of: ${LEAD_STATUSES.join(', ')}.`,
      );
    } else {
      output.leadStatus = leadStatus;
    }
  }

  const notes = stringField(input, 'notes', { max: LEAD_LIMITS.notes, partial: true });
  if (notes !== undefined) output.notes = notes;

  if (partial && Object.keys(output).length === 0) {
    throw new AppError(400, 'CRM_VALIDATION', 'Provide at least one field to update.');
  }
  return output;
}

const leadStoreOptions = {
  fileName: LEADS_FILE_NAME,
  label: 'leads',
  errorPrefix: 'LEADS',
  appPropertyKey: CRM_APP_PROPERTY_KEY,
  serialize: (items) => items,
  deserialize: collectionDeserializer({
    collectionKey: 'leads',
    errorPrefix: 'LEADS',
    label: 'leads',
    validateItem: (item, index) =>
      assertValidStoredItem(item, index, {
        idField: 'id',
        requiredFields: ['customerName', 'mobile'],
        errorPrefix: 'LEADS',
        label: 'lead',
      }),
  }),
};

/** GET /api/leads — every lead, newest first. */
export async function getLeads(accessToken, user) {
  const snapshot = await readCollection(accessToken, user, leadStoreOptions);
  return {
    duplicates: snapshot.duplicates,
    file: snapshot.fileId
      ? { id: snapshot.fileId, name: LEADS_FILE_NAME }
      : { id: null, name: LEADS_FILE_NAME },
    created: snapshot.created,
    updated: snapshot.updated,
    leads: sortByCreatedDesc(snapshot.items),
  };
}

/** POST /api/leads — creates a lead with a server-generated UUID. */
export async function saveLead(accessToken, user, input) {
  const fields = sanitizeLeadInput(input);
  return mutateCollection(accessToken, user, leadStoreOptions, (items) => {
    const now = new Date().toISOString();
    const id = randomUUID();
    if (items.some((item) => item.id === id)) {
      throw new AppError(409, 'LEADS_DUPLICATE', 'A lead with this ID already exists.');
    }
    const lead = {
      id,
      customerName: fields.customerName,
      mobile: fields.mobile,
      email: fields.email || '',
      weddingDate: fields.weddingDate || '',
      eventType: fields.eventType || '',
      eventLocation: fields.eventLocation || '',
      estimatedBudget: fields.estimatedBudget || '',
      leadSource: fields.leadSource || '',
      leadStatus: fields.leadStatus || 'New',
      notes: fields.notes || '',
      createdAt: now,
      updatedAt: now,
    };
    return { items: [...items, lead], result: { lead } };
  });
}

/** PUT /api/leads/:id — partial update; id and createdAt are immutable. */
export async function updateLead(accessToken, user, leadId, input) {
  assertValidId(leadId, 'LEADS');
  const fields = sanitizeLeadInput(input, { partial: true });
  return mutateCollection(accessToken, user, leadStoreOptions, (items) => {
    const index = items.findIndex((item) => item.id === leadId);
    if (index === -1) {
      throw new AppError(404, 'LEAD_NOT_FOUND', 'Lead not found.');
    }
    const existing = items[index];
    const updated = {
      ...existing,
      ...fields,
      id: existing.id,
      createdAt: existing.createdAt,
      updatedAt: new Date().toISOString(),
    };
    const next = items.map((item, itemIndex) => (itemIndex === index ? updated : item));
    return { items: next, result: { lead: updated } };
  });
}

/** DELETE /api/leads/:id */
export async function deleteLead(accessToken, user, leadId) {
  assertValidId(leadId, 'LEADS');
  return mutateCollection(accessToken, user, leadStoreOptions, (items) => {
    if (!items.some((item) => item.id === leadId)) {
      throw new AppError(404, 'LEAD_NOT_FOUND', 'Lead not found.');
    }
    return {
      items: items.filter((item) => item.id !== leadId),
      result: { deletedId: leadId },
    };
  });
}
