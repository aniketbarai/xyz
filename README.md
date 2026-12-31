# MyCloud

**Your data. Your Google Drive.**

MyCloud is a personal storage space powered by your Google account. Sign in with Google and the app gets access — scoped to the privacy-first **App Data Folder** — to read and write a single `profile.json` file that lives inside *your own* Google Drive. There is no external database: Google Drive's `appDataFolder` **is** the storage layer.

- No MongoDB. No Firebase. No Supabase. No third-party database.
- The only Drive scope requested is `https://www.googleapis.com/auth/drive.appdata` — never full Drive access.
- Secrets and tokens never touch the frontend. The browser holds only HTTP-only, SameSite cookies.

---

## Architecture

```
┌──────────────┐     1. Click "Continue with Google"     ┌──────────────────┐
│   Browser    │ ───────────────────────────────────────▶ │  Express API     │
│  (React SPA) │                                          │  /api/auth/google│
└──────────────┘                                          └────────┬─────────┘
       ▲                                                        │ 2. 302 → Google
       │ 6. 302 → /dashboard (HTTP-only session cookie)         ▼
       │                                              ┌──────────────────┐
       │                                              │ accounts.google… │
       │                                              │ consent screen   │
       │                                              └────────┬─────────┘
       │                                                       │ 3. auth code
       │                                              ┌────────▼─────────┐
       └──────────────────────────────────────────────│  /api/auth/      │
              5. verify id_token (JWKS)               │  google/callback │
                 exchange code + PKCE verifier        └────────┬─────────┘
                                                              │ 4. store encrypted
                                                              ▼ session cookie
┌──────────────┐      GET/POST /api/storage/*         ┌──────────────────┐
│   Browser    │ ───────────────────────────────────▶ │  Express API     │
│  (dashboard) │  Bearer-less (cookie auth + CSRF)    │  Drive appData   │
└──────────────┘ ◀─────────────────────────────────── └────────┬─────────┘
                    JSON (profile.json payload)             │
                                                      ┌─────▼────────────┐
                                                      │ Google Drive API │
                                                      │ appDataFolder    │
                                                      └──────────────────┘
```

**Token lifecycle.** Google access tokens expire in ~1 hour. The session cookie holds the refresh token *encrypted* (AES-256-GCM). Every authenticated API call transparently refreshes an expired access token via `oauth2.googleapis.com/token` (`grant_type=refresh_token`). If Google reports `invalid_grant` (revoked access), the session is cleared and the client is told to sign in again.

---

## Tech stack

| Layer     | Technology                                             |
| --------- | ------------------------------------------------------ |
| Frontend  | React 19, Vite 7, JavaScript, Tailwind CSS 4           |
| Backend   | Node.js 20+, Express 4, helmet, cors, cookie-parser    |
| Auth      | Google OAuth 2.0 Authorization Code Flow + PKCE        |
| Storage   | Google Drive API v3 — `appDataFolder` scope only       |
| Session   | Encrypted, HTTP-only, SameSite=Lax cookie, 7-day TTL   |
| Database  | **None.** All state lives in the user's Drive App Data |

---

## Project structure

```
├── .env.example               # Copy to .env and fill in your credentials
├── package.json               # Root scripts (install:all, dev, test)
├── backend/
│   ├── package.json
│   ├── src/
│   │   ├── server.js          # Entry point: listen, graceful shutdown
│   │   ├── app.js             # Express app: security headers, CORS, routes
│   │   ├── config/
│   │   │   ├── env.js         # Env loading & validation (never logs secrets)
│   │   │   └── google.js      # Google endpoints & scope constants
│   │   ├── controllers/       # Thin HTTP layer
│   │   │   ├── auth.controller.js
│   │   │   ├── storage.controller.js
│   │   │   ├── records.controller.js
│   │   │   └── backup.controller.js
│   │   ├── services/          # Business logic (mockable, unit-tested)
│   │   │   ├── http.client.js # Single outbound fetch entry point
│   │   │   ├── oauth.service.js   # PKCE, token exchange/refresh, JWKS, revoke
│   │   │   ├── drive.service.js   # appDataFolder profile.json operations
│   │   │   ├── records.service.js # records.json CRUD + ETag concurrency
│   │   │   ├── appDataFile.service.js  # Shared App Data Folder IO (list/get/create/update)
│   │   │   ├── appDataLock.service.js  # Per-account serialization for folder writes
│   │   │   ├── backup.service.js  # Google Drive Storage page: status, verify, backup
│   │   │   └── storageQuota.service.js   # about?fields=user,storageQuota + App Data byte totals
│   │   ├── middleware/
│   │   │   ├── session.js     # Decrypt cookie-bound session
│   │   │   ├── requireAuth.js # Session validation + token refresh
│   │   │   ├── csrf.js        # Double-submit CSRF enforcement
│   │   │   └── rateLimit.js   # In-memory limiter for auth/backup endpoints
│   │   ├── routes/            # /api/auth, /api/storage, /api/records, /api/backup
│   │   └── utils/             # crypto (AES-256-GCM), cookies, stable JSON + SHA-256, error mapping
│   └── tests/                 # node:test — crypto unit tests + full mocked flow
└── frontend/
    ├── vite.config.js         # Dev server + /api proxy → backend
    └── src/
        ├── context/AuthContext.jsx
        ├── lib/api.js         # fetch wrapper with CSRF header injection
        ├── components/        # Logo, GoogleIcon, Spinner, ConfirmModal, RecordsPanel
        └── pages/             # Login, Dashboard, GoogleDriveStorage, NotFound
```

---

## Prerequisites

- **Node.js 20+** (tested on Node 22) and npm 10+.
- A **Google Cloud project** (free) — see below.

---

## Google Cloud Console configuration (required)

You need exactly **four things** from Google: a **Client ID**, a **Client Secret**, an **enabled Drive API**, and an OAuth consent screen that lists your account as a test user (while the app is unverified).

### 1. Create or select a project

1. Go to <https://console.cloud.google.com/projectcreate>.
2. Create a project named e.g. `mycloud-dev` (or select an existing one).

### 2. Enable the Google Drive API

1. Open **APIs & Services → Library**: <https://console.cloud.google.com/apis/library>
2. Search for **“Google Drive API”** → click it → **Enable**.
   (Google Identity / token & userinfo endpoints need no extra enabling.)

### 3. Configure the OAuth consent screen

1. Open **APIs & Services → OAuth consent screen**: <https://console.cloud.google.com/apis/credentials/consent>
2. **User type:** choose **External** (unless every user is inside your Google Workspace organization, then choose **Internal** and skip test users).
3. Fill in:
   - App name: `MyCloud`
   - User support email: your email
   - Developer contact information: your email
4. **Scopes** → *Add or remove scopes* → add:
   - `openid`
   - `.../auth/userinfo.email`
   - `.../auth/userinfo.profile`
   - `https://www.googleapis.com/auth/drive.appdata` ← **required**; search for “drive.appdata” or “See, edit, create and delete its own configuration data (Google Drive: drive.appdata)”.
5. **Test users** (External + Testing status): add the Google account(s) that will sign in. While the app is unverified, only test users can authorize it.
6. Save.

> **Testing vs Production:** in *Testing* mode, Google refresh tokens expire after **7 days** and only test users can sign in. For a public launch you must submit the app for **verification** (sensitive scope `drive.appdata` requires it) and publish it to *Production*. For local development, Testing mode is fine.

### 4. Create the OAuth 2.0 Client ID

1. Open **APIs & Services → Credentials**: <https://console.cloud.google.com/apis/credentials>
2. **Create Credentials → OAuth client ID**.
3. Application type: **Web application**.
4. Name: `MyCloud Web Client`.
5. **Authorized JavaScript origins** (optional, server-side flow doesn't need them, but harmless):
   ```
   http://localhost:5173
   ```
6. **Authorized redirect URIs** — this must match `GOOGLE_REDIRECT_URI` **exactly**:
   ```
   http://localhost:5000/api/auth/google/callback
   ```
7. Click **Create** and copy the **Client ID** and **Client Secret**.

### 5. Fill in `.env`

```bash
cp .env.example .env
```

```dotenv
GOOGLE_CLIENT_ID=123456789012-abcdefgh.apps.googleusercontent.com
GOOGLE_CLIENT_SECRET=GOCSPX-xxxxxxxxxxxxxxxxxxx
GOOGLE_REDIRECT_URI=http://localhost:5000/api/auth/google/callback
FRONTEND_URL=http://localhost:5173
SESSION_SECRET=<generate one — see below>
NODE_ENV=development
```

Generate a strong `SESSION_SECRET`:

```bash
node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"
```

> `.env` is git-ignored. Never commit it. The backend fails fast in production if `SESSION_SECRET` is missing, and Google sign-in is disabled (with a clear message) until the Google credentials are set.

---

## Install & run

```bash
# 1. Install root, backend and frontend dependencies
npm run install:all

# 2. Start both servers (API on :5000, web on :5173, /api proxied)
npm run dev
```

Open <http://localhost:5173> and click **Continue with Google**.

Other commands:

```bash
npm test              # Backend test suite (token crypto + full mocked OAuth/Drive flow)
npm run build         # Build the frontend to frontend/dist
npm start             # NODE_ENV=production: backend serves frontend/dist (single-origin)
```

### Production deployment

Set `NODE_ENV=production`, configure the production `GOOGLE_REDIRECT_URI` (e.g. `https://app.example.com/api/auth/google/callback`) **both** in `.env` and as an Authorized Redirect URI in Google Cloud Console, set `FRONTEND_URL` accordingly, and ensure the site is served over **HTTPS** (cookies are `Secure` in production). The Express server will serve `frontend/dist` with SPA fallback when it exists — one deployable unit, no separate web server required (any reverse proxy such as nginx also works in front of it).

Use Node.js **20 or 22** (see `.nvmrc` / root `package.json` `engines`) and make sure build-time dependencies are installed. On hosts that set `NODE_ENV=production` during builds, the root `install:all` script already passes `--include=dev`; if you invoke the commands yourself, use:

```bash
NPM_CONFIG_PRODUCTION=false npm run install:all
npm run build
NODE_ENV=production npm start
```

A typical Render Web Service configuration is:

- Build command: `NPM_CONFIG_PRODUCTION=false npm run install:all && npm run build`
- Start command: `NODE_ENV=production npm start`
- Health check path: `/api/health`
- Environment variable `NODE_VERSION=22` (recommended; Node 26 is not a supported target for this app)
- **Required after the Wedding Studio CRM update:** attach a persistent disk mounted at `/var/data`, set `TOKEN_STORE_DIR=/var/data/token-vault`, and keep `SESSION_SECRET` stable. Without `TOKEN_STORE_DIR` the production server intentionally refuses to start. See [Render deployment steps](docs/WEDDING_STUDIO_CRM.md#render-deployment-startup-error-token_store_dir).

---

## How authentication works

1. `GET /api/auth/google` generates a random **state** (CSRF) and a **PKCE** `code_verifier`/`code_challenge` pair, signs them with `SESSION_SECRET` (HMAC-SHA256), stores the signed payload in an HTTP-only `mycloud_oauth_state` cookie (10-minute TTL), and redirects to Google's consent page with `access_type=offline&prompt=consent` (guarantees a refresh token) and the `drive.appdata` scope.
2. Google redirects back to `/api/auth/google/callback?code=…&state=…`. The backend **verifies the state** against the signed cookie (and rejects on mismatch/expiry/replay), then **exchanges the code** for tokens server-to-server with the PKCE verifier and the client secret. The secret never leaves the server.
3. The returned **`id_token` is verified**: RS256 signature against Google's JWKS (`/.well-known` certs, cached 1 h), plus `iss`, `aud` (must equal `GOOGLE_CLIENT_ID`), and `exp` checks.
4. A session object `{ sid, user, tokens, csrfToken, createdAt }` is **AES-256-GCM encrypted** into the `mycloud_session` HTTP-only cookie (SameSite=Lax, Secure in production, 7-day TTL). A separate `mycloud_csrf` cookie carries the double-submit CSRF token required on every POST.
5. Redirect to `/dashboard`.
6. All `/api/storage/*` routes pass through `requireAuth`: session decrypted & validated, access token refreshed when within 60 s of expiry, and — on `invalid_grant` — the session is destroyed with a specific `GOOGLE_AUTHORIZATION_REVOKED` code so the UI can say “please sign in again”.
7. **Logout** clears cookies and revokes the session id (in-memory denylist) — idempotent. **Disconnect** additionally calls Google's `/revoke` endpoint (preferring the refresh token), then clears everything. Your Drive files are **not** deleted.

## How storage works (`profile.json`)

- On first dashboard load, `GET /api/storage/profile` lists files named `profile.json` inside `spaces=appDataFolder` (the *only* Drive space the token can see). If none exists, it **creates one** with your verified identity (`sub`, `email`, name, picture) plus `createdAt`/`updatedAt`, via a single multipart upload.
- If one exists, it's returned. If several exist (e.g., created concurrently), the **oldest** is used deterministically — duplicates are reported to the UI, **never silently deleted**.
- Created files are tagged with `appProperties.mycloudGoogleSub` = your Google `sub`, permanently associating the file with your account.
- `POST /api/storage/profile` merges a strict allow-list (`name`, `givenName`, `familyName`, `picture`, `notes`) with length/format validation and persists via a media-upload `PATCH`. Identity fields (`googleSub`, `email`) always come from the session, never the file.
- A unique `googleSub` is stored in every profile; a mismatch is treated as an error, never as the other user's data. Since `appDataFolder` is per-account by Google's design, cross-account access is impossible without the correct account's consent.

## How records storage works (`records.json`)

- The dashboard includes a **My Saved Records** testing module backed by `GET/POST/PUT/DELETE /api/records`.
- Records are stored in `records.json` in the authenticated user's Drive **App Data Folder**—the same hidden Drive area used for `profile.json`. No application database is involved.
- On first **Save Record**, the backend creates `records.json` with:

  ```json
  {
    "app": "mycloud",
    "version": 1,
    "googleSub": "<Google account subject>",
    "records": [],
    "createdAt": "<ISO timestamp>",
    "updatedAt": "<ISO timestamp>"
  }
  ```

- Later saves read the current file, append the new record, and update the existing Drive file. No duplicate `records.json` files are created.
- Every record gets a server-generated `id` and ISO timestamps; IDs are never derived from frontend-supplied file IDs. The frontend cannot request another user's Drive file because the backend only resolves `records.json` inside `spaces=appDataFolder` for the session's access token.
- Writes are serialized per account inside the Node process and use Google Drive **ETag `If-Match` checks** when Google provides an ETag. If the file changed concurrently, the server returns `409`/`RECORDS_CONFLICT` instead of silently overwriting another update.
- Required fields: `fullName`, `email`, `mobile`. Optional fields: `company`, `notes`. All are length-limited; email and mobile formats are validated on both client and server.

## How Google Drive storage & backup works

The **Google Drive Storage** page at `/settings/google-drive` manages everything in your Drive App Data Folder. It reuses the same OAuth session, CSRF protection and refresh-token machinery as the rest of the app — nothing is reimplemented.

### What the backup contains

MyCloud currently persists exactly two kinds of CRM data, both in your App Data Folder, and **both are included**:

| Source file | Content in backup |
| --- | --- |
| `profile.json` | Your stored profile (name, email, notes, identity fields) |
| `records.json` | Every record in **My Saved Records** |

The brief also lists customers, wedding bookings, enquiries, tasks and appointments — this application does not yet have those entities, so the backup records them under `source.unavailableModules` rather than fabricating empty or fake data. When those modules are added, their collections become additional entries in the same backup envelope.

### The backup file

`crm-backup.json` is written to your App Data Folder with a multipart upload (first backup) or an in-place `files.update` with Google's ETag as `If-Match` (re-backups — no duplicate files are ever created). Shape:

```json
{
  "app": "mycloud",
  "type": "mycloud-crm-backup",
  "schemaVersion": 1,
  "backupId": "<uuid>",
  "googleSub": "<your Google account subject>",
  "user": { "sub": "…", "email": "…", "name": "…" },
  "backupTimestamp": "<ISO 8601>",
  "source": {
    "application": "MyCloud",
    "modules": { "profileFile": "profile.json", "recordsFile": "records.json" },
    "unavailableModules": ["customers", "weddingBookings", "enquiries", "tasks", "appointments"]
  },
  "data": { "profile": { "…": "…" }, "records": [ ] },
  "counts": { "profile": 1, "records": 3 },
  "integrity": { "algorithm": "sha256", "canonicalization": "stable-json-v1", "contentSha256": "…" }
}
```

`integrity.contentSha256` is the SHA-256 of the canonical JSON of everything except the `integrity` block itself.

### Verification protocol (when is "Verified" shown?)

`Backup Now` and `Check Drive Storage` both run the same verification before reporting success:

1. Upload (or locate) `crm-backup.json`.
2. Re-list the App Data Folder and fetch file **metadata**.
3. **Download** the file with `files.get?alt=media`.
4. Parse it — an unparseable file means `INVALID_BACKUP_JSON`.
5. Check `schemaVersion`, the application marker, and that `googleSub` matches **your** account.
6. Recompute the **SHA-256** of the downloaded JSON and compare it to `integrity.contentSha256`.
7. Only if every step passes is the backup reported as **Verified**; otherwise the UI shows the failure, and the stored backup status becomes `failed`.

Verification results are persisted in a small `backup-status.json` in your App Data Folder (`status`, `lastBackupAt`, `lastBackupModifiedTime`, `lastVerifiedAt`, `backupSha256`, `lastError`). The status page compares the recorded `lastBackupModifiedTime` against the backup file's current `modifiedTime`; if Drive shows a newer mtime, the previous "Verified" is **not** reused — the status drops to `Pending` until the next verification.

### Page features

- Connection status: **Connected / Disconnected / Error**, with the signed-in Google account email, storage type (`Google Drive App Data Folder`), Drive scope and total stored files.
- `Backup Now`, `Check Drive Storage`, `View Stored Files` (table: name, file ID, MIME type, size, created/modified dates, per-file verification status), `Reconnect Google Account` (when needed) and `Disconnect Google Drive` (revokes your Google grant and ends the session; your Drive files are kept).
- Toast notifications, confirmation dialogs for destructive actions, loading, empty and error states — all built on the existing design system.

### Reauthorization when the Drive scope is missing

The OAuth flow already requests `access_type=offline&prompt=consent&include_granted_scopes=true`. If your session's granted scopes do not include `drive.appdata` (for example, consent was withheld earlier):

- `GET /api/backup/status` returns `200` with `connection: "error"`, `scopeGranted: false` and `lastError.code = DRIVE_SCOPE_MISSING` so the page renders the “Reauthorize Google” banner;
- the mutating endpoints return `403 DRIVE_SCOPE_MISSING` and perform **no** Drive calls;
- clicking **Reauthorize Google** (or **Reconnect Google Account**) restarts the same OAuth flow, which re-requests every scope — including `drive.appdata`.

Refresh-token exchanges never assume scopes Google did not report: the scope is taken from Google’s token response verbatim.

### Storage meters — account quota vs CRM App Data

The page shows **two different measurements on purpose**. Mixing them produces nonsense, so the UI keeps them in separate cards.

**Card 1 — Google Account Storage** (via `GET /drive/v3/about?fields=user,storageQuota`):

- Displays account-wide `used = storageQuota.usage`, `total = storageQuota.limit`, `remaining = limit − usage`, and `usagePercent = usage / limit × 100`.
- All quota numbers arrive as int64 strings and are converted to bytes (numbers, safe up to 2^53 ≈ 9 PB).
- Accounts with **unlimited storage omit `limit`**; in that case the percentage is never computed or shown ("Unlimited" is displayed instead). A zero or missing limit is handled the same way.
- Also shows `usageInDrive` and `usageInDriveTrash` for context.
- The bar is green below 75%, amber from 75%, red from 90%, and animates smoothly.

**Card 2 — Wedding CRM App Data** (via `files.list` with `spaces=appDataFolder`, `pageSize=1000`, fully paginated):

- Sums the **actual sizes** of every file in your App Data Folder: `totalBytes`, file count, and the combined size of `crm-backup.json` (`backupBytes`) vs other MyCloud files.
- Shown as a segmented meter of exact bytes — deliberately **not** as a percentage of account quota.
- Also shows the time of the last successful backup (from `backup-status.json`).
- Empty folders, zero-byte files and read failures are handled explicitly.

Backend behaviour of `GET /api/backup/storage`:

- Uses only the caller’s access token (refreshed by `requireAuth`); never shared credentials; no token reaches the frontend.
- Account and App Data sections are resolved independently — if Google refuses the quota call (e.g. `403` on `about`), only that card degrades and returns `{ error: { code: 'ABOUT_FORBIDDEN', … } }`; your files and backups are unaffected. A files-list failure degrades only the App Data card.
- A real HTTP 401 bubbles up so the frontend signs you out / re-authenticates as usual.
- The page refetches on load, on **Refresh Storage**, and automatically after **Backup Now** / **Check Drive Storage** (same refresh cycle), and after reconnecting Google Drive (full OAuth re-entry refetches on arrival).

---

### Multi-user guarantees

- Every Drive call uses the **caller’s own access token**; files are resolved only inside `spaces=appDataFolder` of that account.
- Backup files embed `googleSub`; a foreign value fails verification (`BACKUP_ACCOUNT_MISMATCH`).
- There is no path that accepts a Drive file ID or Google user ID from the frontend.
- `disconnect` revokes the grant at Google (`POST /api/auth/disconnect`), destroys the session and denies the session id. Files are never deleted and never readable by another account.

---

## API reference

| Method | Path                      | Auth        | Description                                   |
| ------ | ------------------------- | ----------- | --------------------------------------------- |
| GET    | `/api/health`             | public      | Liveness + whether OAuth is configured        |
| GET    | `/api/auth/google`        | public      | 302 → Google consent (state + PKCE)           |
| GET    | `/api/auth/google/callback` | public    | OAuth redirect target; sets session cookies   |
| GET    | `/api/auth/me`            | cookie      | `{ authenticated, user, storage: { connected } }`; refreshes expired tokens |
| POST   | `/api/auth/logout`        | cookie+CSRF | End session (idempotent)                      |
| POST   | `/api/auth/disconnect`    | cookie+CSRF | Revoke Google grant + end session             |
| GET    | `/api/storage/profile`    | required    | Read `profile.json`; creates it on first use  |
| POST   | `/api/storage/profile`    | required    | Merge & persist profile fields                |
| GET    | `/api/storage/files`      | required    | List files in your App Data Folder            |
| GET    | `/api/records`            | required    | List records from `records.json`              |
| POST   | `/api/records`            | required    | Create a record; returns `201` on Drive save  |
| PUT    | `/api/records/:id`        | required    | Update a record by server ID                  |
| DELETE | `/api/records/:id`        | required    | Delete a record by server ID                  |
| GET    | `/api/backup/status`      | required    | Storage + backup status for `/settings/google-drive` |
| POST   | `/api/backup/check`       | required    | Re-list the App Data Folder and re-verify `crm-backup.json` |
| GET    | `/api/backup/files`       | required    | Metadata table of App Data Folder files        |
| GET    | `/api/backup/storage`     | required    | Account quota (about) + exact App Data byte totals |
| POST   | `/api/backup/now`         | required    | Collect CRM data → upload `crm-backup.json` → download & SHA-256 verify |

Record mutations require an `X-CSRF-Token` header, like all other state-changing routes. Errors return `{ "error": { "code", "message" } }` and never leak tokens or internals.

---

## Manual end-to-end test with two Google accounts

1. Sign in with **Account A**; click **Continue with Google**.
2. In **My Saved Records**, click **Add New Record** and create 2–3 records.
3. Refresh the page; all records must still be listed (they come from Account A’s `records.json`).
4. Edit one record; confirm the update appears and `updatedAt` changes.
5. Delete one record; confirm it disappears.
6. Click **Logout**.
7. Sign in with **Account B**; its **My Saved Records** list must be empty (or contain only Account B’s records).
8. Create records in **Account B**; sign out and sign back in as **Account A**; Account A’s records must still be intact.
9. To prove the files are per-account, inspect the App Data Folder via the Google Drive API with `spaces=appDataFolder`; each account sees only its own `profile.json` and `records.json`.
10. In **Google Drive Storage** (`/settings/google-drive`), click **Backup Now**. It must end as **Verified** — the file `crm-backup.json` appears in **View Stored Files** with a `Verified` badge.
11. Click **Backup Now** again; the file count must stay the same (the existing backup is updated in place, not duplicated).
12. Open **View Stored Files**; every file must show real sizes, dates and IDs — nothing hardcoded.
13. Logout, sign in with **Account B**, open **Google Drive Storage**: it must show an empty folder / `Not configured`. Account B must never see Account A’s `crm-backup.json`.
14. In Google Cloud Console, add a third (throwaway) OAuth client or temporarily remove the `drive.appdata` scope grant via [myaccount.google.com/permissions](https://myaccount.google.com/permissions) for Account A; reload the page — it must show the **Reauthorize Google** banner, and **Backup Now** must be blocked until you reauthorize.
15. Check the **Google Account Storage** card: used/total/remaining and percentage must match [drive.google.com → Storage](https://drive.google.com) for that account.
16. Check the **Wedding CRM App Data** card: `Total CRM backup storage` must equal the sum of the sizes in **View Stored Files**; `Stored files` must match its row count; `Last successful backup` must match the backup status.
17. Click **Refresh Storage** — both cards must refetch, and the percentage must move if you upload or delete Drive files elsewhere and refresh again.

## Error handling

| Situation                              | Behavior                                             |
| -------------------------------------- | ---------------------------------------------------- |
| User denies consent                    | Redirect to `/login?error=access_denied` (friendly)  |
| OAuth callback state mismatch/expiry   | `/login?error=invalid_state`                         |
| Token exchange rejected by Google      | `/login?error=token_exchange_failed`                 |
| id_token fails JWKS/claims checks      | `/login?error=identity_verification_failed`          |
| Session cookie missing/tampered/expired| Cleared; API returns `401 SESSION_EXPIRED`           |
| Refresh token revoked (`invalid_grant`)| Session destroyed; `401 GOOGLE_AUTHORIZATION_REVOKED` |
| Drive API 403 appdata permission       | Specific message to disconnect & re-authorize         |
| Drive unreachable / Google 5xx / quota | `502 GOOGLE_UNAVAILABLE`-style message, retry hint   |
| `profile.json` missing                | Auto-created on first use                            |
| `profile.json` corrupted              | `502 PROFILE_UNREADABLE` with a clear message        |
| CSRF token mismatch                    | `403 CSRF_INVALID`                                   |
| 6th+ auth request in 5 min            | `429 RATE_LIMITED`                                   |
| Missing `drive.appdata` in token       | Status page shows `DRIVE_SCOPE_MISSING` + Reauthorize button; mutations return `403 DRIVE_SCOPE_MISSING` |
| Backup upload OK but verify fails      | `409` with `INVALID_BACKUP_JSON` / `BACKUP_HASH_MISMATCH` / `BACKUP_ACCOUNT_MISMATCH`; status persisted as `failed`; **never** reported as success |
| Backup file edited out-of-band         | SHA-256 mismatch on next `Check Drive Storage` → `failed` |
| Drive unreachable / Google 5xx / quota | `502 DRIVE_UNREACHABLE` / `GOOGLE_UNAVAILABLE` with a retry hint |
| Drive API not enabled in the project   | `403 GOOGLE_ACCESS_DENIED` with an actionable message |
| App Data Folder empty                  | `backupStatus: not_configured`, empty-state UI with **Backup Now** CTA |
| `about` quota refused (`403`)           | Storage page keeps working; only Card 1 shows “Quota could not be read” with a retry |
| Unlimited storage account               | Card 1 shows bytes used with “Unlimited” instead of a percentage |
| Files-list failure during storage read  | Only Card 2 degrades; Card 1 still renders |

Friendly messages are mapped in `frontend/src/lib/api.js` (`friendlyAuthError`) and on the login page.

---

## Security notes

- **No secrets in the frontend.** `GOOGLE_CLIENT_SECRET` and tokens exist only in the backend process environment.
- **Cookie flags:** `HttpOnly` (session + OAuth state), `Secure` (production), `SameSite=Lax`, `Path=/`, capped at 7 days / 10 minutes.
- **CSRF:** state-changing routes require an `X-CSRF-Token` header matching the session-bound double-submit value (compared with `timingSafeEqual`).
- **Open-redirect safety:** post-OAuth redirects only target the configured `FRONTEND_URL`.
- **Session denylist:** logged-out session IDs are rejected until natural expiry (no external store needed).
- **Headers:** helmet CSP (self-only scripts, Google avatar hosts whitelisted), `nosniff`, frame denial, referrer policy.
- **Least privilege:** only `drive.appdata` + identity scopes; nothing else is requested or requested “just in case”.
- **No token logging.** Errors log codes/messages, never credentials.
- Dependencies are pinned via lockfiles; `npm audit` reports for the tree are clean of known issues at write time (verify on update).

---

## Troubleshooting

| Symptom | Fix |
| --- | --- |
| `redirect_uri_mismatch` on the consent page | The URI in Google Cloud Console → Credentials must match `GOOGLE_REDIRECT_URI` **exactly** (scheme, host, port, path). |
| `access_blocked: This app isn't verified` | You must either add every signing-in account as a **Test user** on the OAuth consent screen, or complete Google verification. For local dev, Testing + test users. |
| `Error 401: invalid_client` | Client ID/Secret wrong, or copied with trailing whitespace — re-copy into `.env`. |
| Sign-in works but profile never appears | Ensure the **Drive API is enabled** and the `drive.appdata` scope is on the consent screen; if you changed scopes, **disconnect** (or use Google “Remove access”) and sign in again to re-consent. |
| “Your Google authorization is no longer valid” after a week | Testing-mode refresh tokens expire in 7 days — sign in again (or publish the app to Production). |
| 403 on storage endpoints | You revoked `drive.appdata` at myaccount.google.com/permissions — sign in again to re-grant. |
| Cookies not set behind a proxy | Set `NODE_ENV=production` (cookies become `Secure`) **and serve HTTPS**; don't terminate TLS at a proxy that strips `X-Forwarded-Proto` without setting `trust proxy` (already enabled in production). |

---

## What “disconnect” does — precisely

1. Requires an authenticated session + valid CSRF token.
2. Calls Google's revocation endpoint with the refresh token (falls back to access token; treats `invalid_token` as already-revoked success).
3. Clears the encrypted session and CSRF cookies; the session id is denied.
4. **Does not delete** your Drive files. To remove them: visit Google Drive (App Data files are hidden from the normal UI — use [Google’s Drive API explorer](https://developers.google.com/drive/api/v3/reference/files/list) with `spaces=appDataFolder`, or revoke + let MyCloud recreate) or just delete `profile.json` via any Drive API client.
5. Redirects to the login page with a confirmation.

---

## Credentials checklist for the app owner

To take MyCloud from “runs locally, shows a friendly ‘not configured’ screen” to fully working, you must provide:

1. **`GOOGLE_CLIENT_ID`** — Google Cloud Console → APIs & Services → Credentials → your OAuth 2.0 Web client.
2. **`GOOGLE_CLIENT_SECRET`** — shown alongside the client (or downloadable as JSON).
3. **`SESSION_SECRET`** — any high-entropy random string (command in the `.env` section above).
4. **Drive API enabled** and the **`drive.appdata` scope** on the consent screen; your Google account added as a **test user** (until the app is verified/published).
5. **Authorized redirect URI** `http://localhost:5000/api/auth/google/callback` (dev) or your production callback URL, registered on the same OAuth client.

Nothing else is required. No database to provision, no API keys beyond Google's, no storage accounts.

## Wedding Studio CRM MVP

The Wedding Studio CRM frontend adds Login, Dashboard, Clients, Leads, and Google Drive Settings. All CRM business records are saved exclusively in the authenticated Google account's hidden App Data Folder. For the project structure, Google Cloud setup, local/production deployment, encrypted credential vault, CRM API reference, and two-account testing instructions, see **[Wedding Studio CRM documentation](docs/WEDDING_STUDIO_CRM.md)**.
