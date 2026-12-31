import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';

// --- Environment must be set before importing application modules ----------
process.env.NODE_ENV = 'development';
process.env.PORT = '0';
process.env.GOOGLE_CLIENT_ID = 'test-client-id.apps.googleusercontent.com';
process.env.GOOGLE_CLIENT_SECRET = 'test-client-secret';
process.env.GOOGLE_REDIRECT_URI = 'http://localhost:5000/api/auth/google/callback';
process.env.FRONTEND_URL = 'http://localhost:5173';
process.env.SESSION_SECRET = 'integration-test-session-secret-0123456789abcdef';

const { httpClient } = await import('../src/services/http.client.js');

// --- Test IdP material: a throwaway RSA keypair standing in for Google -----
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

// --- Mock Drive state (stands in for the user's App Data Folder) -----------
let storedProfile = null;
let storedRecords = null;
let recordsEtag = 1;
// CRM files (studio-profile.json, clients.json, leads.json, settings.json).
// Keyed by file name so the mock can stand in for a real App Data Folder.
const storedCrmFiles = new Map();

const IDENTITY = {
  sub: 'google-sub-123',
  email: 'ada@example.com',
  email_verified: true,
  name: 'Ada Lovelace',
  given_name: 'Ada',
  family_name: 'Lovelace',
  picture: 'https://lh3.googleusercontent.com/a/ada',
};

const calls = [];

const mockRequest = async (url, options = {}) => {
  const method = (options.method || 'GET').toUpperCase();
  calls.push(`${method} ${url}`);

  // OAuth token endpoint
  if (url === 'https://oauth2.googleapis.com/token' && method === 'POST') {
    const params = new URLSearchParams(options.body);
    if (params.get('grant_type') === 'authorization_code') {
      return fakeResponse(200, {
        access_token: 'test-access-token',
        refresh_token: 'test-refresh-token',
        expires_in: 3600,
        scope: 'openid email profile https://www.googleapis.com/auth/drive.appdata',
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
      if (params.get('refresh_token') === 'test-refresh-token') {
        return fakeResponse(200, {
          access_token: 'test-access-token-refreshed',
          expires_in: 3600,
          scope: 'openid email profile https://www.googleapis.com/auth/drive.appdata',
        });
      }
      return fakeResponse(400, { error: 'invalid_grant' });
    }
  }

  // Google JWKS
  if (url === 'https://www.googleapis.com/oauth2/v3/certs') {
    return fakeResponse(200, { keys: [publicJwk] });
  }

  // Token revocation
  if (url === 'https://oauth2.googleapis.com/revoke' && method === 'POST') {
    return fakeResponse(200, {});
  }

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

  // Drive: list files in appDataFolder
  if (url.startsWith('https://www.googleapis.com/drive/v3/files?') && method === 'GET' && !url.includes('alt=media')) {
    const parsed = new URL(url);
    const query = parsed.searchParams.get('q') || '';
    const wantsProfile = !query || query.includes("'profile.json'");
    const wantsRecords = !query || query.includes("'records.json'");
    const files = [];
    if (storedProfile && wantsProfile) {
      files.push(fileMetadata('profile.json', storedProfile, 'drive-file-1'));
    }
    if (storedRecords && wantsRecords) {
      files.push(fileMetadata('records.json', storedRecords, 'records-file-1'));
    }
    for (const [name, entry] of storedCrmFiles) {
      if (!query || query.includes(`'${name}'`)) {
        files.push(fileMetadata(name, entry.data, entry.id));
      }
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
      ETag: '"profile-etag-1"',
    });
  }
  // CRM file metadata (etag per file so conditional writes can be checked).
  const crmMeta = [...storedCrmFiles.entries()].find(([, entry]) =>
    url.includes(`/drive/v3/files/${entry.id}?`),
  );
  if (crmMeta && !url.includes('alt=media') && method === 'GET') {
    const [name, entry] = crmMeta;
    return fakeResponse(200, fileMetadata(name, entry.data, entry.id), {
      ETag: `"${entry.id}-etag-${entry.etag}"`,
    });
  }

  // Drive: download media
  if (url.includes('/drive/v3/files/drive-file-1') && url.includes('alt=media') && method === 'GET') {
    return fakeResponse(200, storedProfile);
  }
  if (url.includes('/drive/v3/files/records-file-1') && url.includes('alt=media') && method === 'GET') {
    return fakeResponse(200, storedRecords);
  }
  const crmDownload = [...storedCrmFiles.entries()].find(([, entry]) =>
    url.includes(`/drive/v3/files/${entry.id}`),
  );
  if (crmDownload && url.includes('alt=media') && method === 'GET') {
    return fakeResponse(200, crmDownload[1].data);
  }

  // Drive: create via multipart upload — persist exactly what was uploaded.
  if (url.startsWith('https://www.googleapis.com/upload/drive/v3/files?') && method === 'POST') {
    const raw = String(options.body);
    const boundary = options.headers['Content-Type'].split('boundary=')[1];
    const parts = raw.split(`--${boundary}`).filter((part) => part.includes('\r\n\r\n'));
    const metadata = JSON.parse(parts[0].split('\r\n\r\n')[1].trim());
    const content = JSON.parse(parts[1].split('\r\n\r\n')[1].trim());
    if (metadata?.name === 'records.json') {
      storedRecords = content;
      recordsEtag = 1;
      return fakeResponse(200, { id: 'records-file-1', name: 'records.json' });
    }
    if (metadata?.name === 'profile.json') {
      storedProfile = content;
      return fakeResponse(200, { id: 'drive-file-1', name: 'profile.json' });
    }
    const id = `crm-file-${metadata.name}`;
    storedCrmFiles.set(metadata.name, { data: content, id, etag: 1 });
    return fakeResponse(200, { id, name: metadata.name });
  }

  const crmUpdate = [...storedCrmFiles.entries()].find(([, entry]) =>
    url.includes(`/upload/drive/v3/files/${entry.id}`),
  );
  if (crmUpdate && method === 'PATCH') {
    const [name, entry] = crmUpdate;
    const expected = `"${entry.id}-etag-${entry.etag}"`;
    if (options.headers?.['If-Match'] && options.headers['If-Match'] !== expected) {
      return fakeResponse(412, { error: { errors: [{ reason: 'conditionNotMet' }] } });
    }
    entry.data = JSON.parse(options.body);
    entry.etag += 1;
    storedCrmFiles.set(name, entry);
    return fakeResponse(200, { id: entry.id, name });
  }

  // Drive: update media content
  if (url.includes('/upload/drive/v3/files/drive-file-1') && method === 'PATCH') {
    const body = JSON.parse(options.body);
    if (options.headers?.['If-Match'] && options.headers['If-Match'] !== '"profile-etag-1"') {
      return fakeResponse(412, { error: { errors: [{ reason: 'conditionNotMet' }] } });
    }
    storedProfile = { ...storedProfile, ...body, updatedAt: new Date().toISOString() };
    return fakeResponse(200, { id: 'drive-file-1', name: 'profile.json' });
  }
  if (url.includes('/upload/drive/v3/files/records-file-1') && method === 'PATCH') {
    const expectedEtag = `"records-etag-${recordsEtag}"`;
    if (options.headers?.['If-Match'] && options.headers['If-Match'] !== expectedEtag) {
      return fakeResponse(412, { error: { errors: [{ reason: 'conditionNotMet' }] } });
    }
    storedRecords = JSON.parse(options.body);
    recordsEtag += 1;
    return fakeResponse(200, { id: 'records-file-1', name: 'records.json' });
  }

  throw new Error(`Unexpected outbound request in test mock: ${method} ${url}`);
};

let supertest;
let app;
let realRequest;

before(async () => {
  realRequest = httpClient.request;
  httpClient.request = mockRequest;
  ({ default: supertest } = await import('supertest'));
  const mod = await import('../src/app.js');
  app = mod.createApp();
});

after(() => {
  httpClient.request = realRequest;
});

test('health probe works without authentication', async () => {
  const res = await supertest(app).get('/api/health');
  assert.equal(res.status, 200);
  assert.equal(res.body.ok, true);
  assert.equal(res.body.configured, true);
});

test('/api/auth/me is unauthenticated without a session', async () => {
  const res = await supertest(app).get('/api/auth/me');
  assert.equal(res.status, 200);
  assert.deepEqual(res.body, { authenticated: false });
});

test('Google start redirects to Google with PKCE + state', async () => {
  const res = await supertest(app).get('/api/auth/google');
  assert.equal(res.status, 302);
  const location = new URL(res.headers.location);
  assert.equal(location.origin + location.pathname, 'https://accounts.google.com/o/oauth2/v2/auth');
  assert.equal(location.searchParams.get('client_id'), process.env.GOOGLE_CLIENT_ID);
  assert.equal(location.searchParams.get('code_challenge_method'), 'S256');
  assert.equal(location.searchParams.get('response_type'), 'code');
  assert.match(location.searchParams.get('scope'), /drive\.appdata/);
  assert.match(location.searchParams.get('scope'), /openid/);
  assert.equal(res.headers['set-cookie'].some((c) => c.startsWith('mycloud_oauth_state=')), true);
});

/** Runs the full simulated OAuth dance and returns session cookies. */
async function signIn() {
  const start = await supertest(app).get('/api/auth/google');
  const state = new URL(start.headers.location).searchParams.get('state');
  const stateCookie = (start.headers['set-cookie'] || [])
    .map((c) => c.split(';')[0])
    .find((c) => c.startsWith('mycloud_oauth_state='));

  const callback = await supertest(app)
    .get(`/api/auth/google/callback?code=fake-auth-code&state=${state}`)
    .set('Cookie', stateCookie);

  assert.equal(callback.status, 302, 'callback redirects');
  assert.equal(new URL(callback.headers.location).pathname, '/dashboard');

  const jar = (callback.headers['set-cookie'] || []).map((c) => c.split(';')[0]);
  const session = jar.find((c) => c.startsWith('mycloud_session='));
  const csrf = jar.find((c) => c.startsWith('mycloud_csrf='));
  assert.ok(session, 'session cookie set');
  assert.ok(csrf, 'csrf cookie set');
  return { cookie: [session, csrf].join('; '), csrfToken: csrf.split('=')[1] };
}

test('full OAuth callback issues a session and /me verifies it', async () => {
  const { cookie } = await signIn();

  const meRes = await supertest(app).get('/api/auth/me').set('Cookie', cookie);
  assert.equal(meRes.status, 200);
  assert.equal(meRes.body.authenticated, true);
  assert.equal(meRes.body.user.email, IDENTITY.email);
  assert.equal(meRes.body.user.givenName, 'Ada');
  assert.equal(meRes.body.storage.connected, true);
});

test('OAuth callback rejects a forged state', async () => {
  const res = await supertest(app).get(
    '/api/auth/google/callback?code=fake&state=attacker-state',
  );
  assert.equal(res.status, 302);
  assert.match(res.headers.location, /error=invalid_state/);
});

test('OAuth callback maps access_denied to a friendly error redirect', async () => {
  const res = await supertest(app).get('/api/auth/google/callback?error=access_denied');
  assert.equal(res.status, 302);
  assert.match(res.headers.location, /error=access_denied/);
});

test('storage profile is created on first use, then read back', async () => {
  storedProfile = null; // simulate a brand-new app data folder
  const { cookie } = await signIn();

  const first = await supertest(app).get('/api/storage/profile').set('Cookie', cookie);
  assert.equal(first.status, 200);
  assert.equal(first.body.created, true);
  assert.equal(first.body.profile.googleSub, IDENTITY.sub);
  assert.equal(first.body.profile.email, IDENTITY.email);

  const second = await supertest(app).get('/api/storage/profile').set('Cookie', cookie);
  assert.equal(second.status, 200);
  assert.equal(second.body.created, false);
});

test('profile update merges notes and persists', async () => {
  storedProfile = null;
  const { cookie, csrfToken } = await signIn();

  const res = await supertest(app)
    .post('/api/storage/profile')
    .set('Cookie', cookie)
    .set('X-CSRF-Token', decodeURIComponent(csrfToken))
    .send({ notes: 'hello from mycloud' });

  assert.equal(res.status, 200);
  assert.equal(res.body.profile.notes, 'hello from mycloud');
  assert.equal(res.body.profile.googleSub, IDENTITY.sub);

  const readBack = await supertest(app).get('/api/storage/profile').set('Cookie', cookie);
  assert.equal(readBack.body.profile.notes, 'hello from mycloud');
});

test('profile update rejects invalid payloads', async () => {
  const { cookie, csrfToken } = await signIn();
  const res = await supertest(app)
    .post('/api/storage/profile')
    .set('Cookie', cookie)
    .set('X-CSRF-Token', decodeURIComponent(csrfToken))
    .send({ notes: 42 });
  assert.equal(res.status, 400);
  assert.equal(res.body.error.code, 'PROFILE_VALIDATION');
});

test('records CRUD flow persists in records.json', async () => {
  storedRecords = null;
  const { cookie, csrfToken } = await signIn();

  const empty = await supertest(app).get('/api/records').set('Cookie', cookie);
  assert.equal(empty.status, 200);
  assert.deepEqual(empty.body.records, []);

  const invalid = await supertest(app)
    .post('/api/records')
    .set('Cookie', cookie)
    .set('X-CSRF-Token', decodeURIComponent(csrfToken))
    .send({ fullName: 'Ada Lovelace', email: 'not-an-email', mobile: '9876543210' });
  assert.equal(invalid.status, 400);
  assert.equal(invalid.body.error.code, 'RECORD_VALIDATION');

  const created = await supertest(app)
    .post('/api/records')
    .set('Cookie', cookie)
    .set('X-CSRF-Token', decodeURIComponent(csrfToken))
    .send({
      fullName: 'Ada Lovelace',
      email: 'Ada@Example.com',
      mobile: '+91 9876543210',
      company: 'PrimeCodeStudio',
      notes: 'Testing Google Drive storage',
    });
  assert.equal(created.status, 201);
  assert.equal(created.body.record.email, 'ada@example.com');
  assert.ok(created.body.record.id);
  assert.ok(created.body.record.createdAt);

  const listed = await supertest(app).get('/api/records').set('Cookie', cookie);
  assert.equal(listed.status, 200);
  assert.equal(listed.body.records.length, 1);
  assert.equal(listed.body.records[0].company, 'PrimeCodeStudio');

  const updated = await supertest(app)
    .put(`/api/records/${created.body.record.id}`)
    .set('Cookie', cookie)
    .set('X-CSRF-Token', decodeURIComponent(csrfToken))
    .send({ notes: 'Updated from the test suite', company: 'Updated Co' });
  assert.equal(updated.status, 200);
  assert.equal(updated.body.record.notes, 'Updated from the test suite');
  assert.equal(updated.body.record.createdAt, created.body.record.createdAt);

  const removed = await supertest(app)
    .delete(`/api/records/${created.body.record.id}`)
    .set('Cookie', cookie)
    .set('X-CSRF-Token', decodeURIComponent(csrfToken));
  assert.equal(removed.status, 200);

  const afterDelete = await supertest(app).get('/api/records').set('Cookie', cookie);
  assert.equal(afterDelete.body.records.length, 0);
});

test('records routes require authentication', async () => {
  const res = await supertest(app).get('/api/records');
  assert.equal(res.status, 401);
  assert.equal(res.body.error.code, 'SESSION_EXPIRED');
});

test('record mutations reject missing CSRF tokens', async () => {
  storedRecords = null;
  const { cookie } = await signIn();
  const res = await supertest(app)
    .post('/api/records')
    .set('Cookie', cookie)
    .send({ fullName: 'Ada', email: 'ada@example.com', mobile: '9876543210' });
  assert.equal(res.status, 403);
  assert.equal(res.body.error.code, 'CSRF_INVALID');
});

test('record updates return 404 for unknown IDs', async () => {
  storedRecords = null;
  const { cookie, csrfToken } = await signIn();
  const res = await supertest(app)
    .put('/api/records/deadbeef-dead-beef-dead-beefdeadbeef')
    .set('Cookie', cookie)
    .set('X-CSRF-Token', decodeURIComponent(csrfToken))
    .send({ notes: 'nope' });
  assert.equal(res.status, 404);
  assert.equal(res.body.error.code, 'RECORD_NOT_FOUND');
});

test('state-changing routes without a CSRF token are rejected', async () => {
  const { cookie } = await signIn();
  const res = await supertest(app)
    .post('/api/storage/profile')
    .set('Cookie', cookie)
    .send({ notes: 'no token' });
  assert.equal(res.status, 403);
  assert.equal(res.body.error.code, 'CSRF_INVALID');
});

test('storage routes require authentication', async () => {
  const res = await supertest(app).get('/api/storage/profile');
  assert.equal(res.status, 401);
  assert.equal(res.body.error.code, 'SESSION_EXPIRED');
});

test('logout clears the session and blocks reuse of the cookie', async () => {
  const { cookie, csrfToken } = await signIn();

  const out = await supertest(app)
    .post('/api/auth/logout')
    .set('Cookie', cookie)
    .set('X-CSRF-Token', decodeURIComponent(csrfToken));
  assert.equal(out.status, 200);

  const meRes = await supertest(app).get('/api/auth/me').set('Cookie', cookie);
  assert.equal(meRes.body.authenticated, false);
});

test('disconnect revokes the grant and ends the session', async () => {
  const { cookie, csrfToken } = await signIn();

  const res = await supertest(app)
    .post('/api/auth/disconnect')
    .set('Cookie', cookie)
    .set('X-CSRF-Token', decodeURIComponent(csrfToken));
  assert.equal(res.status, 200);
  assert.equal(res.body.googleRevoked, true);

  const meRes = await supertest(app).get('/api/auth/me').set('Cookie', cookie);
  assert.equal(meRes.body.authenticated, false);
});

test('no outbound call ever used a full-drive scope', async () => {
  // The app must never request or use anything beyond drive.appdata.
  const all = calls.join('\n');
  assert.ok(!/auth\/drive(?!\.appdata)/.test(all), 'no full Drive scope requested');
});

test('CRM files initialize once and preserve client/lead records across sign-ins', async () => {
  storedCrmFiles.clear();
  const { cookie, csrfToken } = await signIn();
  for (const name of ['studio-profile.json', 'clients.json', 'leads.json', 'settings.json']) {
    assert.ok(storedCrmFiles.has(name), `${name} initialized`);
  }
  const csrf = decodeURIComponent(csrfToken);
  const c = await supertest(app).post('/api/clients').set('Cookie', cookie)
    .set('X-CSRF-Token', csrf).send({ fullName: 'Priya Shah', mobile: '+91 9876543210', weddingDate: '2027-02-15', city: 'Mumbai' });
  assert.equal(c.status, 201, JSON.stringify(c.body));
  assert.equal(c.body.client.fullName, 'Priya Shah');
  assert.ok(c.body.client.createdAt);
  const l = await supertest(app).post('/api/leads').set('Cookie', cookie)
    .set('X-CSRF-Token', csrf).send({ customerName: 'Riya Kapoor', mobile: '9876543210', leadStatus: 'New' });
  assert.equal(l.status, 201, JSON.stringify(l.body));
  const signInAgain = await signIn();
  const clients = await supertest(app).get('/api/clients').set('Cookie', signInAgain.cookie);
  assert.equal(clients.body.clients.length, 1);
  assert.equal(clients.body.clients[0].id, c.body.client.id);
  const leads = await supertest(app).get('/api/leads').set('Cookie', signInAgain.cookie);
  assert.equal(leads.body.leads.length, 1);
  const updated = await supertest(app).put(`/api/clients/${c.body.client.id}`)
    .set('Cookie', signInAgain.cookie).set('X-CSRF-Token', decodeURIComponent(signInAgain.csrfToken))
    .send({ weddingVenue: 'The Taj Mahal Palace' });
  assert.equal(updated.status, 200, JSON.stringify(updated.body));
  assert.equal(updated.body.client.weddingVenue, 'The Taj Mahal Palace');
  assert.equal(updated.body.client.createdAt, c.body.client.createdAt);
  const deleted = await supertest(app).delete(`/api/leads/${l.body.lead.id}`)
    .set('Cookie', signInAgain.cookie).set('X-CSRF-Token', decodeURIComponent(signInAgain.csrfToken));
  assert.equal(deleted.status, 200);
  const emptyLeads = await supertest(app).get('/api/leads').set('Cookie', signInAgain.cookie);
  assert.equal(emptyLeads.body.leads.length, 0);
  const status = await supertest(app).get('/api/storage/status').set('Cookie', signInAgain.cookie);
  assert.equal(status.status, 200, JSON.stringify(status.body));
  assert.equal(status.body.crmFileCount, 4);
  const verify = await supertest(app).post('/api/storage/verify').set('Cookie', signInAgain.cookie)
    .set('X-CSRF-Token', decodeURIComponent(signInAgain.csrfToken));
  assert.equal(verify.status, 200, JSON.stringify(verify.body));
  assert.equal(verify.body.verified, true, JSON.stringify(verify.body));
});

test('CRM routes require authentication and mutations require CSRF', async () => {
  assert.equal((await supertest(app).get('/api/clients')).status, 401);
  assert.equal((await supertest(app).get('/api/leads')).status, 401);
  assert.equal((await supertest(app).get('/api/storage/status')).status, 401);
  const { cookie, csrfToken } = await signIn();
  assert.equal((await supertest(app).post('/api/clients').set('Cookie', cookie).send({ fullName: 'A', mobile: '1234567' })).status, 403);
  assert.equal((await supertest(app).post('/api/storage/verify').set('Cookie', cookie)).status, 403);
  const invalid = await supertest(app).post('/api/leads').set('Cookie', cookie)
    .set('X-CSRF-Token', decodeURIComponent(csrfToken)).send({ customerName: 'A', mobile: '1234567', leadStatus: 'Invalid' });
  assert.equal(invalid.status, 400);
});
