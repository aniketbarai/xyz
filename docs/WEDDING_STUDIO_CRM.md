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

Use Node 20–22. Run `cp .env.example .env`, set `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `SESSION_SECRET` (long random secret), and optionally `TOKEN_STORE_DIR` to a private absolute directory outside Git (e.g. `/tmp/wedding-crm-token-vault` for development). If using the optional vault, create it with `mkdir -m 700 /tmp/wedding-crm-token-vault`. Run `npm install` then `npm run dev`; open `http://localhost:5173`. Vite proxies `/api` to Express on port 5000.

## Production deployment

Prefer a single HTTPS origin: build via `npm --prefix frontend run build` and run `NODE_ENV=production npm --prefix backend start`, with Express serving `frontend/dist`. With separate hosting, reverse-proxy same-origin `/api` to Express, set `FRONTEND_URL` to the frontend HTTPS origin and `GOOGLE_REDIRECT_URI` to the public HTTPS callback. Set a strong, **stable** `SESSION_SECRET` (required in production) and the Google OAuth credentials. Keep secrets out of Git.

### Render free (no persistent disk)

On the Render Web Service, leave `TOKEN_STORE_DIR` **unset** (remove it if previously set). Keep the existing build command `NPM_CONFIG_PRODUCTION=false npm run install:all && npm run build` and start command `NODE_ENV=production npm start`. Set `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REDIRECT_URI` (exact Render HTTPS callback registered with Google Cloud), `FRONTEND_URL` (your actual frontend origin), and a long, stable `SESSION_SECRET` under **Environment**. Redeploy and check `/api/health`. Without Google credentials, the site can serve but sign-in cannot work.

**Security trade-off:** The backend manages OAuth; refresh tokens are stored only inside a seven-day AES-256-GCM encrypted, Secure, HttpOnly, SameSite=Lax session cookie (never in JavaScript, localStorage, Drive, or an ephemeral server file). The browser holds this encrypted cookie; the backend decrypts it using `SESSION_SECRET`. This is **not** persistent server-side token-file storage. Without the cookie, the user signs in again; rotating or losing `SESSION_SECRET` invalidates every session. Logout clears the browser cookie and revokes its session ID in process memory, but a previously stolen cookie can become valid again after an instance restart until it expires. Disconnect additionally revokes the Google grant. Treat cookie theft and key exposure seriously; use HTTPS, secure secret management, and preferably a persistent vault/denylist for stronger revocation guarantees. CRM business records still persist only in each user's Google Drive App Data Folder.

### Optional persistent credential vault

If you choose a paid Render plan or another host with a persistent volume, attach a disk mounted at `/var/data` and set `TOKEN_STORE_DIR=/var/data/token-vault`. The app creates this subdirectory with mode 0700 and writes AES-256-GCM encrypted refresh-token files atomically with mode 0600. Never set `TOKEN_STORE_DIR` to `/tmp` or the ephemeral checkout in production. Keep `SESSION_SECRET` stable and back up the encrypted vault and secret through separate restricted channels; losing either requires reauthorization. Multi-instance deployments must share the vault and secret. The in-memory account lock coordinates one process only; Drive ETag checks protect updates across processes. A vault is an optional credential backup, **not** a business-record database.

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
