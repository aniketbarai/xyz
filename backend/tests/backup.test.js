import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';

process.env.NODE_ENV = 'development';
process.env.PORT = '0';
process.env.GOOGLE_CLIENT_ID = 'test-client-id.apps.googleusercontent.com';
process.env.GOOGLE_CLIENT_SECRET = 'test-client-secret';
process.env.GOOGLE_REDIRECT_URI = 'http://localhost:5000/api/auth/google/callback';
process.env.FRONTEND_URL = 'http://localhost:5173';
process.env.SESSION_SECRET = 'integration-test-session-secret-0123456789abcdef';

const { httpClient } = await import('../src/services/http.client.js');

const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const publicJwk = publicKey.export({ format: 'jwk' });
publicJwk.kid = 'test-key-1';
publicJwk.alg = 'RS256';
publicJwk.use = 'sig';

function base64url(input) {
  return Buffer.from(input).toString('base64url');
}

function signIdToken(claims) {
  const header = base64url(JSON.stringify({ alg: 'RS256', kid: 'test-key-1', typ: 'JWT' }));
  const payload = base64url(JSON.stringify(claims));
  const signature = crypto
    .sign('RSA-SHA256', Buffer.from(`${header}.${payload}`), privateKey)
    .toString('base64url');
  return `${header}.${payload}.${signature}`;
}

function fakeResponse(status, body, headers = {}) {
  const normalizedHeaders = Object.fromEntries(
    Object.entries(headers).map(([key, value]) => [key.toLowerCase(), value]),
  );
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
    text: async () => JSON.stringify(body),
    headers: {
      get(name) {
        return normalizedHeaders[String(name).toLowerCase()] ?? null;
      },
    },
  };
}

function brokenJsonResponse(status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => {
      throw new SyntaxError('Unexpected token');
    },
    text: async () => '{not json',
    headers: { get: () => null },
  };
}

// --- Mock Drive state --------------------------------------------------------
let storedProfile = null;
let storedRecords = null;
let storedBackup = null;
let storedStatus = null;
let profileEtag = 1;
let recordsEtag = 1;
let backupEtag = 1;
let statusEtag = 1;
let tokenScope = 'openid email profile https://www.googleapis.com/auth/drive.appdata';
let corruptBackupDownload = false;
let aboutQuota = {
  limit: '40000000000',
  usage: '16000000000',
  usageInDrive: '15000000000',
  usageInDriveTrash: '1000000000',
};
let aboutForbidden = false;
let listFails = false;

const FULL_SCOPE = 'openid email profile https://www.googleapis.com/auth/drive.appdata';

const DEFAULT_QUOTA = {
  limit: '40000000000',
  usage: '16000000000',
  usageInDrive: '15000000000',
  usageInDriveTrash: '1000000000',
};

function resetDriveState() {
  storedProfile = null;
  storedRecords = null;
  storedBackup = null;
  storedStatus = null;
  profileEtag = 1;
  recordsEtag = 1;
  backupEtag = 1;
  statusEtag = 1;
  tokenScope = FULL_SCOPE;
  corruptBackupDownload = false;
  aboutQuota = { ...DEFAULT_QUOTA };
  aboutForbidden = false;
  listFails = false;
}

const IDENTITY = {
  sub: 'google-sub-123',
  email: 'ada@example.com',
  email_verified: true,
  name: 'Ada Lovelace',
  given_name: 'Ada',
  family_name: 'Lovelace',
  picture: 'https://lh3.googleusercontent.com/a/ada',
};

const fileMetadata = (name, data, id) => ({
  id,
  name,
  mimeType: 'application/json',
  size: String(Buffer.byteLength(JSON.stringify(data))),
  createdTime: data.createdAt,
  modifiedTime: data.updatedAt,
  headRevisionId: `revision-${id}`,
  version: '1',
  appProperties: { mycloudApp: 'mycloud', mycloudGoogleSub: IDENTITY.sub },
});

const mockRequest = async (url, options = {}) => {
  const method = (options.method || 'GET').toUpperCase();

  if (url === 'https://oauth2.googleapis.com/token' && method === 'POST') {
    const params = new URLSearchParams(options.body);
    if (params.get('grant_type') === 'authorization_code') {
      return fakeResponse(200, {
        access_token: 'test-access-token',
        refresh_token: 'test-refresh-token',
        expires_in: 3600,
        scope: tokenScope,
        token_type: 'Bearer',
        id_token: signIdToken({
          iss: 'https://accounts.google.com',
          aud: process.env.GOOGLE_CLIENT_ID,
          sub: IDENTITY.sub,
          email: IDENTITY.email,
          email_verified: true,
          name: IDENTITY.name,
          given_name: IDENTITY.given_name,
          family_name: IDENTITY.family_name,
          picture: IDENTITY.picture,
          iat: Math.floor(Date.now() / 1000),
          exp: Math.floor(Date.now() / 1000) + 3600,
        }),
      });
    }
    if (params.get('grant_type') === 'refresh_token') {
      return fakeResponse(200, {
        access_token: 'test-access-token-refreshed',
        expires_in: 3600,
        scope: tokenScope,
      });
    }
  }

  if (url === 'https://www.googleapis.com/oauth2/v3/certs') {
    return fakeResponse(200, { keys: [publicJwk] });
  }

  if (url === 'https://oauth2.googleapis.com/revoke' && method === 'POST') {
    return fakeResponse(200, {});
  }

  // Drive: account-wide quota (about)
  if (url.startsWith('https://www.googleapis.com/drive/v3/about?') && method === 'GET') {
    if (aboutForbidden) {
      return fakeResponse(403, {
        error: {
          errors: [{ reason: 'insufficientPermissions' }],
          message: 'Insufficient Permission',
        },
      });
    }
    return fakeResponse(200, {
      user: { emailAddress: IDENTITY.email, kind: 'drive#about' },
      storageQuota: aboutQuota,
    });
  }

  // Drive: list files in appDataFolder
  if (
    url.startsWith('https://www.googleapis.com/drive/v3/files?') &&
    method === 'GET' &&
    !url.includes('alt=media')
  ) {
    if (listFails) {
      return fakeResponse(500, {
        error: { errors: [{ reason: 'backendError' }], message: 'Backend Error' },
      });
    }
    const parsed = new URL(url);
    const query = parsed.searchParams.get('q') || '';
    const wants = (name) => !query || query.includes(`'${name}'`);
    const files = [];
    if (storedProfile && wants('profile.json')) {
      files.push(fileMetadata('profile.json', storedProfile, 'drive-file-1'));
    }
    if (storedRecords && wants('records.json')) {
      files.push(fileMetadata('records.json', storedRecords, 'records-file-1'));
    }
    if (storedBackup && wants('crm-backup.json')) {
      files.push(fileMetadata('crm-backup.json', storedBackup, 'backup-file-1'));
    }
    if (storedStatus && wants('backup-status.json')) {
      files.push(fileMetadata('backup-status.json', storedStatus, 'status-file-1'));
    }
    return fakeResponse(200, { files });
  }

  // Drive: file metadata
  if (url.includes('/drive/v3/files/records-file-1?') && !url.includes('alt=media') && method === 'GET') {
    return fakeResponse(200, fileMetadata('records.json', storedRecords, 'records-file-1'), {
      ETag: `"records-etag-${recordsEtag}"`,
    });
  }
  if (url.includes('/drive/v3/files/drive-file-1?') && !url.includes('alt=media') && method === 'GET') {
    return fakeResponse(200, fileMetadata('profile.json', storedProfile, 'drive-file-1'), {
      ETag: `"profile-etag-${profileEtag}"`,
    });
  }
  if (url.includes('/drive/v3/files/backup-file-1?') && !url.includes('alt=media') && method === 'GET') {
    if (!storedBackup) return fakeResponse(404, { error: { errors: [{ reason: 'notFound' }] } });
    return fakeResponse(200, fileMetadata('crm-backup.json', storedBackup, 'backup-file-1'), {
      ETag: `"backup-etag-${backupEtag}"`,
    });
  }
  if (url.includes('/drive/v3/files/status-file-1?') && !url.includes('alt=media') && method === 'GET') {
    if (!storedStatus) return fakeResponse(404, { error: { errors: [{ reason: 'notFound' }] } });
    return fakeResponse(200, fileMetadata('backup-status.json', storedStatus, 'status-file-1'), {
      ETag: `"status-etag-${statusEtag}"`,
    });
  }

  // Drive: download media
  if (url.includes('/drive/v3/files/drive-file-1') && url.includes('alt=media') && method === 'GET') {
    return fakeResponse(200, storedProfile);
  }
  if (url.includes('/drive/v3/files/records-file-1') && url.includes('alt=media') && method === 'GET') {
    return fakeResponse(200, storedRecords);
  }
  if (url.includes('/drive/v3/files/backup-file-1') && url.includes('alt=media') && method === 'GET') {
    if (corruptBackupDownload) return brokenJsonResponse(200);
    return fakeResponse(200, storedBackup);
  }
  if (url.includes('/drive/v3/files/status-file-1') && url.includes('alt=media') && method === 'GET') {
    return fakeResponse(200, storedStatus);
  }

  // Drive: create via multipart upload
  if (url.startsWith('https://www.googleapis.com/upload/drive/v3/files?') && method === 'POST') {
    const blocks = [...String(options.body).matchAll(/\r\n\r\n(\{[\s\S]*?\})\r\n--/g)].map((m) =>
      JSON.parse(m[1]),
    );
    const metadata = blocks[0];
    const content = blocks[1];
    switch (metadata?.name) {
      case 'records.json':
        storedRecords = content;
        recordsEtag = 1;
        return fakeResponse(200, { id: 'records-file-1', name: 'records.json' });
      case 'profile.json':
        storedProfile = content;
        profileEtag = 1;
        return fakeResponse(200, { id: 'drive-file-1', name: 'profile.json' });
      case 'crm-backup.json':
        storedBackup = content;
        backupEtag = 1;
        return fakeResponse(200, { id: 'backup-file-1', name: 'crm-backup.json' });
      case 'backup-status.json':
        storedStatus = content;
        statusEtag = 1;
        return fakeResponse(200, { id: 'status-file-1', name: 'backup-status.json' });
      default:
        throw new Error(`Unexpected create in mock: ${metadata?.name}`);
    }
  }

  // Drive: update media content
  if (url.includes('/upload/drive/v3/files/drive-file-1') && method === 'PATCH') {
    if (options.headers?.['If-Match'] && options.headers['If-Match'] !== `"profile-etag-${profileEtag}"`) {
      return fakeResponse(412, { error: { errors: [{ reason: 'conditionNotMet' }] } });
    }
    storedProfile = JSON.parse(options.body);
    profileEtag += 1;
    return fakeResponse(200, { id: 'drive-file-1', name: 'profile.json' });
  }
  if (url.includes('/upload/drive/v3/files/records-file-1') && method === 'PATCH') {
    if (options.headers?.['If-Match'] && options.headers['If-Match'] !== `"records-etag-${recordsEtag}"`) {
      return fakeResponse(412, { error: { errors: [{ reason: 'conditionNotMet' }] } });
    }
    storedRecords = JSON.parse(options.body);
    recordsEtag += 1;
    return fakeResponse(200, { id: 'records-file-1', name: 'records.json' });
  }
  if (url.includes('/upload/drive/v3/files/backup-file-1') && method === 'PATCH') {
    if (options.headers?.['If-Match'] && options.headers['If-Match'] !== `"backup-etag-${backupEtag}"`) {
      return fakeResponse(412, { error: { errors: [{ reason: 'conditionNotMet' }] } });
    }
    storedBackup = JSON.parse(options.body);
    backupEtag += 1;
    return fakeResponse(200, { id: 'backup-file-1', name: 'crm-backup.json' });
  }
  if (url.includes('/upload/drive/v3/files/status-file-1') && method === 'PATCH') {
    if (options.headers?.['If-Match'] && options.headers['If-Match'] !== `"status-etag-${statusEtag}"`) {
      return fakeResponse(412, { error: { errors: [{ reason: 'conditionNotMet' }] } });
    }
    storedStatus = JSON.parse(options.body);
    statusEtag += 1;
    return fakeResponse(200, { id: 'status-file-1', name: 'backup-status.json' });
  }

  throw new Error(`Unexpected outbound request in test mock: ${method} ${url}`);
};

let supertest;
let app;
let realRequest;

before(async () => {
  resetDriveState();
  realRequest = httpClient.request;
  httpClient.request = mockRequest;
  ({ default: supertest } = await import('supertest'));
  const mod = await import('../src/app.js');
  app = mod.createApp();
});

after(() => {
  httpClient.request = realRequest;
});

async function signIn() {
  const start = await supertest(app).get('/api/auth/google');
  const state = new URL(start.headers.location).searchParams.get('state');
  const stateCookie = (start.headers['set-cookie'] || [])
    .map((c) => c.split(';')[0])
    .find((c) => c.startsWith('mycloud_oauth_state='));

  const callback = await supertest(app)
    .get(`/api/auth/google/callback?code=fake-auth-code&state=${state}`)
    .set('Cookie', stateCookie);

  const jar = (callback.headers['set-cookie'] || []).map((c) => c.split(';')[0]);
  const session = jar.find((c) => c.startsWith('mycloud_session='));
  const csrf = jar.find((c) => c.startsWith('mycloud_csrf='));
  return { cookie: [session, csrf].join('; '), csrfToken: csrf.split('=')[1] };
}

function csrfHeader(csrfToken) {
  return decodeURIComponent(csrfToken);
}

test('backup routes require authentication', async () => {
  const res = await supertest(app).get('/api/backup/status');
  assert.equal(res.status, 401);
  assert.equal(res.body.error.code, 'SESSION_EXPIRED');
});

test('status reports not_configured for an empty App Data Folder', async () => {
  resetDriveState();
  const { cookie } = await signIn();

  const res = await supertest(app).get('/api/backup/status').set('Cookie', cookie);
  assert.equal(res.status, 200);
  assert.equal(res.body.connection, 'connected');
  assert.equal(res.body.storageType, 'Google Drive App Data Folder');
  assert.equal(res.body.googleAccountEmail, IDENTITY.email);
  assert.equal(res.body.scopeGranted, true);
  assert.equal(res.body.totalFiles, 0);
  assert.equal(res.body.backupStatus, 'not_configured');
  assert.equal(res.body.lastBackupAt, null);
  assert.equal(res.body.lastVerifiedAt, null);
});

test('backup now creates a verified backup with profile and records only', async () => {
  resetDriveState();
  const { cookie, csrfToken } = await signIn();

  // Seed CRM data via the public API so the backup aggregates it.
  await supertest(app).get('/api/storage/profile').set('Cookie', cookie);
  const created = await supertest(app)
    .post('/api/records')
    .set('Cookie', cookie)
    .set('X-CSRF-Token', csrfHeader(csrfToken))
    .send({
      fullName: 'Ada Lovelace',
      email: 'ada@example.com',
      mobile: '9876543210',
      company: 'PrimeCodeStudio',
      notes: 'backup test',
    });
  assert.equal(created.status, 201);

  const res = await supertest(app)
    .post('/api/backup/now')
    .set('Cookie', cookie)
    .set('X-CSRF-Token', csrfHeader(csrfToken));

  assert.equal(res.status, 200);
  assert.equal(res.body.backupStatus, 'verified');
  assert.equal(res.body.backup.schemaVersion, 1);
  assert.equal(res.body.backup.created, true);
  assert.equal(res.body.backup.updated, false);
  assert.match(res.body.backup.sha256, /^[a-f0-9]{64}$/);
  assert.equal(res.body.backup.counts.records, 1);
  assert.equal(res.body.backup.counts.profile, 1);
  assert.equal(res.body.backupVerification.verified, true);
  assert.ok(res.body.lastBackupAt);
  assert.ok(res.body.lastVerifiedAt);

  // The uploaded backup must reference this Google account, not another.
  assert.equal(storedBackup.googleSub, IDENTITY.sub);
  assert.equal(storedBackup.data.records.length, 1);
  assert.equal(storedBackup.data.profile.googleSub, IDENTITY.sub);
  assert.match(storedBackup.integrity.contentSha256, /^[a-f0-9]{64}$/);
});

test('backup now updates the existing file instead of duplicating it', async () => {
  resetDriveState();
  const { cookie, csrfToken } = await signIn();

  const first = await supertest(app)
    .post('/api/backup/now')
    .set('Cookie', cookie)
    .set('X-CSRF-Token', csrfHeader(csrfToken));
  assert.equal(first.status, 200);
  assert.equal(first.body.backup.created, true);

  const second = await supertest(app)
    .post('/api/backup/now')
    .set('Cookie', cookie)
    .set('X-CSRF-Token', csrfHeader(csrfToken));
  assert.equal(second.status, 200);
  assert.equal(second.body.backup.created, false);
  assert.equal(second.body.backup.updated, true);

  const files = await supertest(app).get('/api/backup/files').set('Cookie', cookie);
  assert.equal(files.status, 200);
  const backups = files.body.files.filter((file) => file.fileName === 'crm-backup.json');
  assert.equal(backups.length, 1, 'exactly one backup file exists');
  assert.equal(backups[0].verificationStatus, 'verified');
});

test('stored files table shows real metadata and verification status', async () => {
  resetDriveState();
  const { cookie, csrfToken } = await signIn();

  await supertest(app).get('/api/storage/profile').set('Cookie', cookie);
  await supertest(app)
    .post('/api/backup/now')
    .set('Cookie', cookie)
    .set('X-CSRF-Token', csrfHeader(csrfToken));

  const res = await supertest(app).get('/api/backup/files').set('Cookie', cookie);
  assert.equal(res.status, 200);
  assert.equal(res.body.storageType, 'Google Drive App Data Folder');
  assert.ok(res.body.totalFiles >= 3); // profile.json, crm-backup.json, backup-status.json

  const byName = Object.fromEntries(res.body.files.map((file) => [file.fileName, file]));
  assert.equal(byName['crm-backup.json'].verificationStatus, 'verified');
  assert.equal(byName['crm-backup.json'].mimeType, 'application/json');
  assert.equal(byName['crm-backup.json'].fileId, 'backup-file-1');
  assert.equal(byName['profile.json'].verificationStatus, 'not_applicable');
  assert.equal(byName['backup-status.json'].verificationStatus, 'not_applicable');
  assert.ok(byName['crm-backup.json'].size > 0);
});

test('check drive storage re-verifies an existing backup', async () => {
  resetDriveState();
  const { cookie, csrfToken } = await signIn();

  await supertest(app)
    .post('/api/backup/now')
    .set('Cookie', cookie)
    .set('X-CSRF-Token', csrfHeader(csrfToken));

  const res = await supertest(app)
    .post('/api/backup/check')
    .set('Cookie', cookie)
    .set('X-CSRF-Token', csrfHeader(csrfToken));

  assert.equal(res.status, 200);
  assert.equal(res.body.backupStatus, 'verified');
  assert.equal(res.body.backupVerification.verified, true);
  assert.match(res.body.backupVerification.sha256, /^[a-f0-9]{64}$/);
  assert.ok(res.body.lastVerifiedAt);

  // The next status read must also report Verified — it is persisted, not recomputed per view.
  const status = await supertest(app).get('/api/backup/status').set('Cookie', cookie);
  assert.equal(status.status, 200);
  assert.equal(status.body.backupStatus, 'verified');
  assert.ok(status.body.lastVerifiedAt);
  assert.equal(status.body.lastError, null);
});

test('a tampered backup fails verification with a hash mismatch', async () => {
  resetDriveState();
  const { cookie, csrfToken } = await signIn();

  // Seed CRM data so the backup has real content to tamper with.
  await supertest(app).get('/api/storage/profile').set('Cookie', cookie);
  await supertest(app)
    .post('/api/records')
    .set('Cookie', cookie)
    .set('X-CSRF-Token', csrfHeader(csrfToken))
    .send({
      fullName: 'Ada Lovelace',
      email: 'ada@example.com',
      mobile: '9876543210',
      notes: 'tamper target',
    });

  await supertest(app)
    .post('/api/backup/now')
    .set('Cookie', cookie)
    .set('X-CSRF-Token', csrfHeader(csrfToken));

  // Attacker/bug edits the backup without updating its integrity hash.
  assert.equal(storedBackup.data.records.length, 1);
  storedBackup = {
    ...storedBackup,
    data: { ...storedBackup.data, records: [] },
  };

  const res = await supertest(app)
    .post('/api/backup/check')
    .set('Cookie', cookie)
    .set('X-CSRF-Token', csrfHeader(csrfToken));
  assert.equal(res.status, 200);
  assert.equal(res.body.backupStatus, 'failed');
  assert.equal(res.body.backupVerification.verified, false);
  assert.equal(res.body.backupVerification.error.code, 'BACKUP_HASH_MISMATCH');
  assert.equal(res.body.lastError.message.includes('hash'), true);
});

test('backup now never reports success when the uploaded file cannot be verified', async () => {
  resetDriveState();
  const { cookie, csrfToken } = await signIn();

  corruptBackupDownload = true; // upload "succeeds" but the file is unreadable
  const res = await supertest(app)
    .post('/api/backup/now')
    .set('Cookie', cookie)
    .set('X-CSRF-Token', csrfHeader(csrfToken));

  assert.equal(res.status, 409);
  assert.equal(res.body.error.code, 'INVALID_BACKUP_JSON');

  // A failed backup must persist "failed" so the UI cannot show a stale success.
  const status = await supertest(app).get('/api/backup/status').set('Cookie', cookie);
  assert.equal(status.body.backupStatus, 'failed');
});

test('missing drive.appdata scope triggers the reauthorization flow, not fake data', async () => {
  resetDriveState();
  tokenScope = 'openid email profile'; // user withheld consent for the Drive scope
  const { cookie, csrfToken } = await signIn();

  const status = await supertest(app).get('/api/backup/status').set('Cookie', cookie);
  assert.equal(status.status, 200);
  assert.equal(status.body.connection, 'error');
  assert.equal(status.body.scopeGranted, false);
  assert.equal(status.body.lastError.code, 'DRIVE_SCOPE_MISSING');
  assert.equal(status.body.totalFiles, null);

  const res = await supertest(app)
    .post('/api/backup/now')
    .set('Cookie', cookie)
    .set('X-CSRF-Token', csrfHeader(csrfToken));
  assert.equal(res.status, 403);
  assert.equal(res.body.error.code, 'DRIVE_SCOPE_MISSING');

  const files = await supertest(app).get('/api/backup/files').set('Cookie', cookie);
  assert.equal(files.status, 403);
  assert.equal(files.body.error.code, 'DRIVE_SCOPE_MISSING');

  tokenScope = FULL_SCOPE;
});

test('backup mutations require a CSRF token', async () => {
  resetDriveState();
  const { cookie } = await signIn();
  const res = await supertest(app).post('/api/backup/now').set('Cookie', cookie).send({});
  assert.equal(res.status, 403);
  assert.equal(res.body.error.code, 'CSRF_INVALID');
});

test('a backup from another Google account cannot be verified for this user', async () => {
  resetDriveState();
  const { cookie, csrfToken } = await signIn();

  // Ownership mismatch: simulate a file claiming to belong to someone else.
  const foreign = {
    app: 'mycloud',
    type: 'mycloud-crm-backup',
    schemaVersion: 1,
    backupId: 'foreign-id',
    googleSub: 'someone-else-sub',
    user: { sub: 'someone-else-sub', email: 'mallory@example.com', name: 'Mallory' },
    backupTimestamp: new Date().toISOString(),
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    source: { application: 'MyCloud', description: 'x', modules: {}, unavailableModules: [] },
    data: { profile: null, records: [] },
    counts: { profile: 0, records: 0 },
    integrity: { algorithm: 'sha256', canonicalization: 'stable-json-v1', contentSha256: 'a'.repeat(64) },
  };
  storedBackup = foreign;

  const res = await supertest(app)
    .post('/api/backup/check')
    .set('Cookie', cookie)
    .set('X-CSRF-Token', csrfHeader(csrfToken));
  assert.equal(res.status, 200);
  assert.equal(res.body.backupStatus, 'failed');
  assert.equal(res.body.backupVerification.error.code, 'BACKUP_ACCOUNT_MISMATCH');
});

test('storage overview requires authentication', async () => {
  const res = await supertest(app).get('/api/backup/storage');
  assert.equal(res.status, 401);
  assert.equal(res.body.error.code, 'SESSION_EXPIRED');
});

test('storage overview computes account quota and exact app data size', async () => {
  resetDriveState();
  const { cookie, csrfToken } = await signIn();

  // Seed CRM data: profile + one record + a verified backup.
  await supertest(app).get('/api/storage/profile').set('Cookie', cookie);
  await supertest(app)
    .post('/api/records')
    .set('Cookie', cookie)
    .set('X-CSRF-Token', csrfHeader(csrfToken))
    .send({
      fullName: 'Ada Lovelace',
      email: 'ada@example.com',
      mobile: '9876543210',
      notes: 'storage test',
    });
  await supertest(app)
    .post('/api/backup/now')
    .set('Cookie', cookie)
    .set('X-CSRF-Token', csrfHeader(csrfToken));

  const res = await supertest(app).get('/api/backup/storage').set('Cookie', cookie);
  assert.equal(res.status, 200);

  const { account, appData, fetchedAt } = res.body;
  assert.ok(fetchedAt);
  assert.equal(account.emailAddress, IDENTITY.email);
  assert.equal(account.limitBytes, 40000000000);
  assert.equal(account.usageBytes, 16000000000);
  assert.equal(account.usageInDriveBytes, 15000000000);
  assert.equal(account.usageInDriveTrashBytes, 1000000000);
  assert.equal(account.remainingBytes, 24000000000);
  assert.equal(account.usagePercent, 40);
  assert.equal(account.unlimited, false);

  // App Data Folder must carry exactly what exists, and nothing else.
  assert.equal(appData.totalFiles, 4); // profile.json, records.json, crm-backup.json, backup-status.json
  const expectedBackup = Buffer.byteLength(JSON.stringify(storedBackup));
  assert.equal(appData.backupBytes, expectedBackup);
  assert.ok(appData.totalBytes >= appData.backupBytes);
  assert.ok(appData.totalBytes > 0);
});

test('unlimited storage omits the percentage instead of inventing one', async () => {
  resetDriveState();
  aboutQuota = {
    usage: '123456789',
    usageInDrive: '100000000',
    usageInDriveTrash: '23456789',
    // no `limit` — unlimited accounts omit it
  };
  const { cookie } = await signIn();

  const res = await supertest(app).get('/api/backup/storage').set('Cookie', cookie);
  assert.equal(res.status, 200);
  assert.equal(res.body.account.limitBytes, null);
  assert.equal(res.body.account.usageBytes, 123456789);
  assert.equal(res.body.account.remainingBytes, null);
  assert.equal(res.body.account.usagePercent, null);
  assert.equal(res.body.account.unlimited, true);
});

test('zero usage renders as zero percent, not NaN or Infinity', async () => {
  resetDriveState();
  aboutQuota = { limit: '40000000000', usage: '0', usageInDrive: '0', usageInDriveTrash: '0' };
  const { cookie } = await signIn();

  const res = await supertest(app).get('/api/backup/storage').set('Cookie', cookie);
  assert.equal(res.status, 200);
  assert.equal(res.body.account.usagePercent, 0);
  assert.equal(res.body.account.remainingBytes, 40000000000);
});

test('a refused quota call degrades only the account card', async () => {
  resetDriveState();
  aboutForbidden = true;
  const { cookie, csrfToken } = await signIn();

  await supertest(app).get('/api/storage/profile').set('Cookie', cookie);
  await supertest(app)
    .post('/api/backup/now')
    .set('Cookie', cookie)
    .set('X-CSRF-Token', csrfHeader(csrfToken));

  const res = await supertest(app).get('/api/backup/storage').set('Cookie', cookie);
  assert.equal(res.status, 200);
  assert.equal(res.body.account.error.code, 'ABOUT_FORBIDDEN');
  assert.ok(res.body.account.error.message.length > 0);
  // The CRM App Data card must still work off the files list.
  assert.equal(res.body.appData.totalFiles, 3); // profile.json, crm-backup.json, backup-status.json
  assert.ok(res.body.appData.totalBytes > 0);
});

test('a files-list failure degrades only the App Data card', async () => {
  resetDriveState();
  listFails = true;
  const { cookie } = await signIn();

  const res = await supertest(app).get('/api/backup/storage').set('Cookie', cookie);
  assert.equal(res.status, 200);
  assert.equal(res.body.account.usagePercent, 40);
  assert.equal(res.body.appData.error.code, 'GOOGLE_UNAVAILABLE');
});
