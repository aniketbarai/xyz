import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import Logo from '../components/Logo.jsx';
import Spinner from '../components/Spinner.jsx';
import ConfirmModal from '../components/ConfirmModal.jsx';
import RecordsPanel from '../components/RecordsPanel.jsx';
import { useAuth } from '../context/AuthContext.jsx';
import { api, ApiError } from '../lib/api.js';

const NOTES_LIMIT = 2000;

function formatDate(iso) {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat('en', {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(date);
}

function StatusDot({ ok }) {
  return (
    <span
      className={`inline-block h-2 w-2 rounded-full ${ok ? 'bg-emerald-500' : 'bg-amber-500'}`}
      aria-hidden="true"
    />
  );
}

function Avatar({ user, size = 72 }) {
  const [broken, setBroken] = useState(false);
  const initials = (user?.name || user?.email || 'G')
    .split(' ')
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase())
    .join('');

  if (user?.picture && !broken) {
    return (
      <img
        src={user.picture}
        alt={`${user.name || 'Google account'} avatar`}
        width={size}
        height={size}
        referrerPolicy="no-referrer"
        onError={() => setBroken(true)}
        className="rounded-full border border-line object-cover"
        style={{ width: size, height: size }}
      />
    );
  }
  return (
    <div
      className="flex items-center justify-center rounded-full bg-neutral-900 font-semibold text-white"
      style={{ width: size, height: size, fontSize: size / 2.6 }}
      aria-hidden="true"
    >
      {initials || 'G'}
    </div>
  );
}

export default function Dashboard() {
  const { user, storage, logout, disconnect, refresh } = useAuth();
  const navigate = useNavigate();

  const [profileState, setProfileState] = useState({ status: 'loading', data: null, error: null });
  const [notes, setNotes] = useState('');
  const [savedNotes, setSavedNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const [toast, setToast] = useState(null);
  const [disconnectOpen, setDisconnectOpen] = useState(false);
  const [disconnectBusy, setDisconnectBusy] = useState(false);
  const [disconnectError, setDisconnectError] = useState(null);
  const toastTimer = useRef(null);

  const showToast = useCallback((message, tone = 'success') => {
    window.clearTimeout(toastTimer.current);
    setToast({ message, tone });
    toastTimer.current = window.setTimeout(() => setToast(null), 4000);
  }, []);

  const loadProfile = useCallback(async () => {
    setProfileState((prev) => ({ ...prev, status: 'loading', error: null }));
    try {
      const data = await api('/api/storage/profile');
      setProfileState({ status: 'ready', data, error: null });
      const nextNotes = data?.profile?.notes || '';
      setNotes(nextNotes);
      setSavedNotes(nextNotes);
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) {
        await refresh();
        return; // Protected route will redirect to /login.
      }
      setProfileState({
        status: 'error',
        data: null,
        error: error.message || 'Could not load your stored profile.',
      });
    }
  }, [refresh]);

  useEffect(() => {
    loadProfile();
    return () => window.clearTimeout(toastTimer.current);
  }, [loadProfile]);

  const notesDirty = notes !== savedNotes;

  const saveNotes = async () => {
    if (!notesDirty || saving) return;
    setSaving(true);
    try {
      const data = await api('/api/storage/profile', { method: 'POST', body: { notes } });
      const stored = data?.profile?.notes ?? notes;
      setNotes(stored);
      setSavedNotes(stored);
      showToast('Saved to your Google Drive App Data Folder.');
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) {
        await refresh();
        return;
      }
      showToast(error.message || 'Could not save. Please try again.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleLogout = async () => {
    await logout();
    navigate('/login', { replace: true });
  };

  const confirmDisconnect = async () => {
    setDisconnectBusy(true);
    setDisconnectError(null);
    try {
      const result = await disconnect();
      if (result?.googleRevoked === false) {
        navigate(`/login?disconnected=1`, { replace: true });
        return;
      }
      navigate('/login?disconnected=1', { replace: true });
    } catch (error) {
      // Session may already be cleared server-side; re-check auth state.
      setDisconnectError(error.message || 'Disconnect failed. Please try again.');
      await refresh();
      setDisconnectBusy(false);
    }
  };

  const storageConnected = storage?.connected !== false;
  const profile = profileState.data?.profile;

  return (
    <div className="min-h-screen bg-canvas">
      {/* Top bar */}
      <header className="sticky top-0 z-10 border-b border-line bg-white/90 backdrop-blur">
        <div className="mx-auto flex h-14 max-w-3xl items-center justify-between px-4 sm:px-6">
          <div className="flex items-center gap-2">
            <Logo size={24} />
            <span className="text-sm font-semibold tracking-tight text-ink">MyCloud</span>
          </div>
          <div className="flex items-center gap-2">
            <Link
              to="/settings/google-drive"
              className="rounded-lg border border-line bg-white px-3 py-1.5 text-xs font-medium text-ink transition hover:border-line-strong hover:bg-neutral-50"
            >
              Google Drive Storage
            </Link>
            <button
              type="button"
              onClick={handleLogout}
              className="rounded-lg border border-line bg-white px-3 py-1.5 text-xs font-medium text-ink transition hover:border-line-strong hover:bg-neutral-50"
            >
              Sign out
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-3xl px-4 pb-24 pt-10 sm:px-6 sm:pt-14">
        <h1 className="text-3xl font-semibold tracking-tight text-ink sm:text-4xl">
          Welcome, {user?.givenName || user?.name?.split(' ')[0] || 'there'}!
        </h1>
        <p className="mt-2 text-base text-ink-soft">
          Your Google account is successfully connected.
        </p>

        {/* Identity card */}
        <section
          aria-label="Google account"
          className="mt-8 rounded-2xl border border-line bg-white p-6 shadow-[0_1px_2px_rgba(16,24,40,0.05)]"
        >
          <div className="flex flex-col gap-6 sm:flex-row sm:items-center">
            <Avatar user={user} size={76} />
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
                <h2 className="text-lg font-semibold tracking-tight text-ink">{user?.name}</h2>
                {user?.emailVerified && (
                  <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[11px] font-medium text-emerald-800">
                    <svg viewBox="0 0 12 12" fill="none" className="h-3 w-3" aria-hidden="true">
                      <path
                        d="M10 3L4.5 8.5 2 6"
                        stroke="currentColor"
                        strokeWidth="1.6"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                    </svg>
                    Verified
                  </span>
                )}
              </div>
              <p className="mt-1 truncate text-sm text-ink-soft">{user?.email}</p>
            </div>
          </div>

          <dl className="mt-6 divide-y divide-line border-t border-line text-sm">
            <div className="flex items-center justify-between gap-4 py-3">
              <dt className="text-ink-soft">Authentication status</dt>
              <dd className="inline-flex items-center gap-2 font-medium text-ink">
                <StatusDot ok /> Connected
              </dd>
            </div>
            <div className="flex items-center justify-between gap-4 py-3">
              <dt className="text-ink-soft">Storage status</dt>
              <dd className="inline-flex items-center gap-2 font-medium text-ink">
                <StatusDot ok={storageConnected} />
                {storageConnected ? 'Google Drive connected' : 'Drive unavailable'}
                <Link
                  to="/settings/google-drive"
                  className="ml-1 text-xs font-semibold text-ink underline underline-offset-2 hover:text-black"
                >
                  Manage
                </Link>
                {!storageConnected && (
                  <button
                    type="button"
                    onClick={refresh}
                    className="ml-1 text-xs font-semibold text-ink underline underline-offset-2 hover:text-black"
                  >
                    Retry
                  </button>
                )}
              </dd>
            </div>
            <div className="flex items-center justify-between gap-4 py-3">
              <dt className="text-ink-soft">Drive scope</dt>
              <dd className="font-medium text-ink">App Data Folder only</dd>
            </div>
          </dl>
        </section>

        <RecordsPanel onToast={showToast} />

        {/* Stored profile + notes */}
        <section
          aria-label="Your stored profile"
          className="mt-6 rounded-2xl border border-line bg-white p-6 shadow-[0_1px_2px_rgba(16,24,40,0.05)]"
        >
          <div className="flex items-center justify-between gap-4">
            <h2 className="text-base font-semibold tracking-tight text-ink">profile.json</h2>
            <span className="text-[11px] font-medium uppercase tracking-[0.14em] text-neutral-400">
              App Data Folder
            </span>
          </div>

          {profileState.status === 'loading' && (
            <div className="mt-5 space-y-3" aria-busy="true" aria-label="Loading stored profile">
              <div className="h-3 w-2/3 animate-pulse rounded bg-neutral-200" />
              <div className="h-3 w-1/2 animate-pulse rounded bg-neutral-200" />
              <div className="h-20 w-full animate-pulse rounded bg-neutral-100" />
            </div>
          )}

          {profileState.status === 'error' && (
            <div className="mt-5 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm leading-6 text-red-800">
              <p>{profileState.error}</p>
              <button
                type="button"
                onClick={loadProfile}
                className="mt-2 font-semibold underline underline-offset-2 hover:text-red-900"
              >
                Try again
              </button>
            </div>
          )}

          {profileState.status === 'ready' && (
            <>
              <dl className="mt-5 grid grid-cols-1 gap-y-2 border-b border-line pb-5 text-xs text-ink-soft sm:grid-cols-2 sm:gap-x-6">
                <div className="flex justify-between gap-4 sm:justify-start">
                  <dt>Created</dt>
                  <dd className="text-neutral-800">{formatDate(profile?.createdAt)}</dd>
                </div>
                <div className="flex justify-between gap-4 sm:justify-start">
                  <dt>Last updated</dt>
                  <dd className="text-neutral-800">{formatDate(profile?.updatedAt)}</dd>
                </div>
              </dl>

              {profileState.data?.created && (
                <p className="mt-4 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-900">
                  Your profile file was created in your App Data Folder.
                </p>
              )}
              {profileState.data?.duplicates > 0 && (
                <p className="mt-4 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs leading-5 text-amber-900">
                  Multiple copies of profile.json were found. MyCloud uses the oldest one;
                  no files were deleted.
                </p>
              )}

              <label htmlFor="notes" className="mt-5 block text-xs font-medium uppercase tracking-[0.12em] text-neutral-500">
                Private notes
              </label>
              <textarea
                id="notes"
                value={notes}
                onChange={(event) => setNotes(event.target.value.slice(0, NOTES_LIMIT))}
                rows={3}
                placeholder="Stored only in your Google Drive App Data Folder…"
                className="mt-2 w-full resize-y rounded-xl border border-line bg-canvas px-4 py-3 text-sm leading-6 text-ink placeholder:text-neutral-400 focus:border-neutral-400 focus:bg-white focus:outline-none"
              />
              <div className="mt-2 flex items-center justify-between">
                <span className="text-[11px] tabular-nums text-neutral-400">
                  {notes.length} / {NOTES_LIMIT}
                </span>
                <button
                  type="button"
                  onClick={saveNotes}
                  disabled={!notesDirty || saving}
                  className="inline-flex items-center gap-2 rounded-lg bg-ink px-4 py-2 text-xs font-semibold text-white transition hover:bg-black disabled:opacity-40"
                >
                  {saving && <Spinner className="h-3.5 w-3.5" label="Saving" />}
                  {saving ? 'Saving…' : 'Save to Drive'}
                </button>
              </div>
            </>
          )}
        </section>

        {/* Session controls */}
        <section
          aria-label="Session and access"
          className="mt-6 rounded-2xl border border-line bg-white p-6 shadow-[0_1px_2px_rgba(16,24,40,0.05)]"
        >
          <h2 className="text-base font-semibold tracking-tight text-ink">Session & access</h2>
          <div className="mt-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <p className="text-sm font-medium text-ink">Log out of MyCloud</p>
              <p className="mt-0.5 text-xs text-ink-soft">Ends this session and clears cookies.</p>
            </div>
            <button
              type="button"
              onClick={handleLogout}
              className="rounded-lg border border-line-strong bg-white px-4 py-2 text-sm font-medium text-ink transition hover:bg-neutral-50"
            >
              Logout
            </button>
          </div>
          <div className="mt-4 flex flex-col gap-3 border-t border-line pt-4 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <p className="text-sm font-medium text-red-700">Disconnect Google Account</p>
              <p className="mt-0.5 text-xs text-ink-soft">
                Revokes MyCloud’s access. Your Drive files are kept.
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                setDisconnectError(null);
                setDisconnectOpen(true);
              }}
              className="rounded-lg border border-red-200 bg-white px-4 py-2 text-sm font-medium text-red-700 transition hover:border-red-300 hover:bg-red-50"
            >
              Disconnect Google Account
            </button>
          </div>
        </section>
      </main>

      {/* Toast */}
      {toast && (
        <div
          role="status"
          className={`fixed bottom-6 left-1/2 z-40 -translate-x-1/2 whitespace-nowrap rounded-full px-4 py-2 text-xs font-medium text-white shadow-lg ${
            toast.tone === 'error' ? 'bg-red-600' : 'bg-neutral-900'
          }`}
        >
          {toast.message}
        </div>
      )}

      <ConfirmModal
        open={disconnectOpen}
        title="Disconnect Google Account?"
        description={
          <>
            MyCloud will revoke its access to your Google account and end this session.
            Your Google Drive files — including{' '}
            <code className="rounded bg-neutral-100 px-1 py-0.5 text-[11px]">profile.json</code> —
            will <strong>not</strong> be deleted. You can reconnect anytime by signing in again.
          </>
        }
        confirmLabel="Disconnect"
        cancelLabel="Keep connected"
        danger
        busy={disconnectBusy}
        error={disconnectError}
        onConfirm={confirmDisconnect}
        onCancel={() => setDisconnectOpen(false)}
      />
    </div>
  );
}
