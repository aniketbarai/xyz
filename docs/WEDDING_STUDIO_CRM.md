# Wedding Studio CRM — MVP

## Project structure

- `frontend/src/pages/StudioLogin.jsx`, `StudioDashboard.jsx`, `CollectionPage.jsx`, `StudioDriveSettings.jsx`: login, dashboard, clients/leads CRUD and Your Data storage view.
- `frontend/src/components/StudioLayout.jsx`: responsive sidebar.
- `backend/src/controllers/{auth,clients,leads,storage}.controller.js`: HTTP handlers.
- `backend/src/services/driveStorage.service.js`: CRM file initialization, verification and CRUD on the existing Drive API primitives.
- `backend/src/services/collectionStore.service.js`: shared per-account lock, ETag conditional writes, conflict retry and duplicate reporting; legacy records use this too.
- `backend/src/services/tokenVault.service.js`: encrypted server-side refresh-token backup (credentials only, never business records).
- `backend/tests/api.test.js`: OAuth and Drive integration tests with a mocked Google API. Live account testing is manual (below).

## Google Cloud configuration

1. Create a Google Cloud project and enable **Google Drive API**.
2. Configure OAuth consent screen (External or Internal); add your test Google accounts as test users while in Testing, then publish and complete verification if required for production.
3. Create an OAuth 2.0 **Web application** client. Add `http://localhost:5000/api/auth/google/callback` as an authorized redirect URI. In production use the exact HTTPS backend callback URL.
4. Put the client ID and secret in backend `.env`, never in a `VITE_` variable. Scope: `https://www.googleapis.com/auth/drive.appdata` plus `openid email profile`. No full Drive scope is requested.

## Local setup

Use Node 20–22. Run `cp .env.example .env`, set `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `SESSION_SECRET` (long random secret), and `TOKEN_STORE_DIR` to a private absolute directory outside Git (e.g. `/tmp/wedding-crm-token-vault` for development). Create with `mkdir -m 700 /tmp/wedding-crm-token-vault`. Run `npm install` then `npm run dev`; open `http://localhost:5173`. Vite proxies `/api` to Express on port 5000.

## Production deployment

Prefer a single HTTPS origin: build via `npm --prefix frontend run build` and run `NODE_ENV=production npm --prefix backend start`, with Express serving `frontend/dist`. With separate hosting, reverse-proxy same-origin `/api` to Express, set `FRONTEND_URL` to the frontend HTTPS origin and `GOOGLE_REDIRECT_URI` to the public HTTPS callback. Set `SESSION_SECRET` persistently; configure required `TOKEN_STORE_DIR` on an **encrypted persistent mounted volume**, never an ephemeral deployment filesystem. The directory must be mode 0700 and owned by the app; encrypted files are atomically written mode 0600. Do not use serverless hosting without a durable private volume. Multi-instance deployments must mount the same vault/secret; the in-process per-account lock coordinates only one process and ETags protect Drive updates across processes.

### Render deployment: startup error `TOKEN_STORE_DIR`

If the build succeeds but startup crashes with `TOKEN_STORE_DIR must point to a persistent private volume in production`, the service is missing its **required credential disk configuration**. This is not a build error. In the Render dashboard for the **backend Web Service**:

1. Attach a **persistent disk** under **Disks**, with mount path `/var/data` (choose enough capacity for small encrypted credential files; Render disks may require a paid instance). Do not mount it inside the Git checkout. If your plan does not support persistent disks, move the backend to a host with a persistent private volume; do not point the vault at `/tmp` or the ephemeral build directory.
2. Under **Environment**, add `TOKEN_STORE_DIR=/var/data/token-vault` (a subdirectory of the mounted disk). The app creates this directory with mode 0700 on first successful Google sign-in and writes encrypted files with mode 0600. Ensure the service user can write to the mount. Also set a long, stable `SESSION_SECRET` and the Google OAuth variables listed above; `GOOGLE_REDIRECT_URI` must match the exact public callback registered in Google Cloud.
3. Save and redeploy. Check `/api/health`, then sign in with a test Google account and verify the Your Data page. Restore an existing encrypted vault + its matching `SESSION_SECRET` before redeploying if users previously authenticated on another instance.

**Important:** Setting only `TOKEN_STORE_DIR` without attaching a persistent disk can make startup succeed but **does not** provide durable credential storage. The backend cannot identify Render's disk type just from a path. Never solve this by removing the production check or placing refresh tokens in Git, localStorage, or Google Drive.

**Credential backup/recovery:** Back up the encrypted vault and `SESSION_SECRET` through separate restricted channels; regularly test restoration. Losing either requires reauthorization. Compromise of both requires revoking Google grants. Rotate keys only with a migration plan. Logout ends the session but preserves the encrypted credential for later sign-in; Disconnect revokes the grant and deletes it. Business records are *never* stored in the vault: Google Drive is the sole persistent business record store.

## Drive data layout

Every Google account has its own hidden `appDataFolder`: `studio-profile.json`, `clients.json` (array), `leads.json` (array), `settings.json`. First sign-in creates only missing files; later sign-ins never overwrite them. IDs and timestamps are server generated. Clients: `fullName`, `email`, `mobile`, `weddingDate`, `weddingVenue`, `city`, `notes`. Leads: `customerName`, `mobile`, `email`, `weddingDate`, `eventType`, `eventLocation`, `estimatedBudget`, `leadSource`, `leadStatus`, `notes`. Statuses: New, Contacted, Follow-up, Quotation Sent, Converted, Lost. Dates: `YYYY-MM-DD`. Existing MyCloud profile/records/backup endpoints remain operational.

## API

All endpoints return JSON except OAuth redirects. Sessions use an encrypted, HttpOnly, SameSite=Lax cookie (Secure in production). For POST/PUT/DELETE send `X-CSRF-Token` from the `mycloud_csrf` cookie; the frontend client does this automatically. Errors: `{ "error": { "code": "...", "message": "..." } }`.

| Method | Route | Response / action |
|---|---|---|
| GET | `/api/auth/google` | Start OAuth Authorization Code + PKCE |
| GET | `/api/auth/google/callback` | Validate state, exchange code, initialize missing files, redirect |
| GET | `/api/auth/me` | Identity and live Drive connection |
| POST | `/api/auth/logout` | End session |
| POST | `/api/auth/disconnect` | Revoke grant and end session |
| GET | `/api/clients` | `{ clients: [...] }` newest first |
| POST | `/api/clients` | Create, `{ client }`, 201 |
| PUT | `/api/clients/:id` | Partial update, `{ client }` |
| DELETE | `/api/clients/:id` | `{ success: true, deletedId }` |
| GET | `/api/leads` | `{ leads: [...] }` newest first |
| POST | `/api/leads` | Create, `{ lead }`, 201 |
| PUT | `/api/leads/:id` | Partial update, `{ lead }` |
| DELETE | `/api/leads/:id` | `{ success: true, deletedId }` |
| GET | `/api/storage/status` | Live App Data Folder listing, CRM file count and last modification |
| POST | `/api/storage/verify` | Download/parse all CRM files; per-file results |

No client-supplied account ID or Drive file ID determines storage ownership. Errors 401/403/404/409/429/502 surface to the UI.

## Testing

Run `npm --prefix backend test` and `npm --prefix frontend run build`. Automated tests mock the Google OAuth and Drive API (they do **not** test a live Google account). To test actual Google Drive integration, configure two consenting accounts and:

1. Log in as Account A, click Your Data → Check storage; all four files must pass.
2. Add three clients and two leads. Refresh; confirm counts and records persist.
3. Edit a client and delete a lead. Refresh; confirm updates.
4. Log out; sign in as Account B. Confirm no A records appear. Add different B records.
5. Log out, return to A, confirm its records are unchanged, and verify storage again.

Do not claim a live Google integration test passed until this manual procedure is completed with real credentials and consent.
