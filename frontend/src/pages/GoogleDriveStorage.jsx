import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import Logo from '../components/Logo.jsx';
import Spinner from '../components/Spinner.jsx';
import ConfirmModal from '../components/ConfirmModal.jsx';
import { useAuth } from '../context/AuthContext.jsx';
import { api, ApiError } from '../lib/api.js';

function formatDate(iso) {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat('en', {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(date);
}

function formatBytes(bytes) {
  if (bytes === null || bytes === undefined) return '—';
  const value = Number(bytes);
  if (!Number.isFinite(value)) return '—';
  if (value === 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  const exponent = Math.min(Math.floor(Math.log(value) / Math.log(1024)), units.length - 1);
  const scaled = value / 1024 ** exponent;
  return `${scaled >= 100 ? Math.round(scaled) : scaled.toFixed(1)} ${units[exponent]}`;
}

function shortFileId(id) {
  if (!id) return '—';
  return id.length > 18 ? `${id.slice(0, 8)}…${id.slice(-6)}` : id;
}

const BACKUP_STATUS_META = {
  verified: { label: 'Verified', classes: 'border-emerald-200 bg-emerald-50 text-emerald-800' },
  pending: { label: 'Pending', classes: 'border-amber-200 bg-amber-50 text-amber-800' },
  failed: { label: 'Failed', classes: 'border-red-200 bg-red-50 text-red-700' },
  not_configured: { label: 'Not configured', classes: 'border-neutral-200 bg-neutral-50 text-neutral-600' },
};

const VERIFICATION_META = {
  verified: { label: 'Verified', classes: 'border-emerald-200 bg-emerald-50 text-emerald-800' },
  pending: { label: 'Pending', classes: 'border-amber-200 bg-amber-50 text-amber-800' },
  failed: { label: 'Failed', classes: 'border-red-200 bg-red-50 text-red-700' },
  not_applicable: { label: 'Not applicable', classes: 'border-neutral-200 bg-neutral-50 text-neutral-500' },
};

function Badge({ meta }) {
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-semibold ${meta.classes}`}
    >
      {meta.label}
    </span>
  );
}

function toneClasses(percent) {
  if (percent === null || percent === undefined) {
    return { bar: 'bg-neutral-300', text: 'text-ink-soft' };
  }
  if (percent >= 90) return { bar: 'bg-red-500', text: 'text-red-600' };
  if (percent >= 75) return { bar: 'bg-amber-500', text: 'text-amber-700' };
  return { bar: 'bg-emerald-500', text: 'text-emerald-700' };
}

/** Quota bar for Card 1. Never shows a fabricated percentage. */
function AccountUsageBar({ percent, unlimited }) {
  const tone = toneClasses(percent);
  const value = unlimited ? 100 : percent;
  return (
    <div
      role="progressbar"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={value === null || value === undefined ? 0 : Math.round(value)}
      aria-label="Google account storage used"
      className="h-2.5 w-full overflow-hidden rounded-full bg-neutral-100"
    >
      <div
        className={`h-full rounded-full transition-[width] duration-700 ease-out ${tone.bar}`}
        style={{ width: `${value === null || value === undefined ? 0 : value}%` }}
      />
    </div>
  );
}

/** Segmented meter for Card 2 — exact bytes, never a quota share. */
function AppDataMeter({ totalBytes, backupBytes }) {
  const total = Math.max(0, Number(totalBytes) || 0);
  const backup = Math.min(total, Math.max(0, Number(backupBytes) || 0));
  const backupPct = total > 0 ? (backup / total) * 100 : 0;
  return (
    <div
      role="img"
      aria-label={`CRM backup uses ${formatBytes(backup)} of ${formatBytes(total)} in the App Data Folder`}
      className="flex h-2.5 w-full overflow-hidden rounded-full bg-neutral-100"
    >
      <div
        className="h-full bg-neutral-900 transition-[width] duration-700 ease-out"
        style={{ width: `${backupPct}%` }}
      />
      <div className="h-full flex-1 bg-neutral-300" />
    </div>
  );
}

function MeterRow({ label, value, title }) {
  return (
    <div className="min-w-0">
      <dt className="text-[10px] font-semibold uppercase tracking-[0.14em] text-neutral-400">
        {label}
      </dt>
      <dd className="mt-0.5 truncate text-sm font-medium text-ink" title={title || undefined}>
        {value}
      </dd>
    </div>
  );
}

function RefreshGlyph({ className = 'h-3.5 w-3.5' }) {
  return (
    <svg viewBox="0 0 20 20" fill="none" className={className} aria-hidden="true">
      <path
        d="M16.5 10a6.5 6.5 0 1 1-1.9-4.6M16.5 3.5v4h-4"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function FolderGlyph({ className = 'h-5 w-5' }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
      <path
        d="M4 7.5A2.5 2.5 0 0 1 6.5 5h3L12 7.5h5.5A2.5 2.5 0 0 1 20 10v6.5a2.5 2.5 0 0 1-2.5 2.5h-11A2.5 2.5 0 0 1 4 16.5v-9Z"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function Pill({ children }) {
  return (
    <span className="inline-flex items-center rounded-full border border-line bg-canvas px-2 py-0.5 text-[9px] font-semibold uppercase tracking-[0.16em] text-ink-soft">
      {children}
    </span>
  );
}

function DriveMark({ className = 'h-5 w-5' }) {
  // Minimal one-color "drive tray" glyph for the storage module.
  return (
    <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
      <path
        d="M10.3 4.3h3.4l6.4 11.1-1.7 3H5.6l-1.7-3 6.4-11.1Z"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinejoin="round"
      />
      <path d="M12 9.8 8.9 15.4h6.2L12 9.8Z" fill="currentColor" opacity="0.18" />
    </svg>
  );
}

export default function GoogleDriveStorage() {
  const { user, logout, disconnect, refresh } = useAuth();
  const navigate = useNavigate();

  const [statusState, setStatusState] = useState({ phase: 'loading', data: null, error: null });
  const [storageState, setStorageState] = useState({ phase: 'loading', data: null, error: null });
  const [filesState, setFilesState] = useState({ phase: 'idle', data: null, error: null });
  const [filesOpen, setFilesOpen] = useState(false);
  const [busyAction, setBusyAction] = useState(null); // 'check' | 'backup' | null
  const [toast, setToast] = useState(null);
  const [disconnectOpen, setDisconnectOpen] = useState(false);
  const [disconnectBusy, setDisconnectBusy] = useState(false);
  const [disconnectError, setDisconnectError] = useState(null);
  const toastTimer = useRef(null);

  const showToast = useCallback((message, tone = 'success') => {
    window.clearTimeout(toastTimer.current);
    setToast({ message, tone });
    toastTimer.current = window.setTimeout(() => setToast(null), 4500);
  }, []);

  const handleAuthError = useCallback(
    async (error) => {
      if (error instanceof ApiError && error.status === 401) {
        await refresh();
        return true;
      }
      return false;
    },
    [refresh],
  );

  const loadStatus = useCallback(async () => {
    try {
      const data = await api('/api/backup/status');
      setStatusState({ phase: 'ready', data, error: null });
      return data;
    } catch (error) {
      if (await handleAuthError(error)) return null;
      setStatusState({
        phase: 'error',
        data: null,
        error: error.message || 'Could not load Google Drive storage status.',
      });
      return null;
    }
  }, [handleAuthError]);

  const loadStorage = useCallback(async () => {
    setStorageState((current) => ({
      phase: current.phase === 'ready' ? 'ready' : 'loading',
      data: current.data,
      error: null,
    }));
    try {
      const data = await api('/api/backup/storage');
      setStorageState({ phase: 'ready', data, error: null });
      return data;
    } catch (error) {
      if (await handleAuthError(error)) return null;
      setStorageState({
        phase: 'error',
        data: null,
        error: error.message || 'Could not load storage information from Google Drive.',
      });
      return null;
    }
  }, [handleAuthError]);

  const loadFiles = useCallback(async () => {
    setFilesState((current) => ({
      phase: current.phase === 'ready' ? 'ready' : 'loading',
      data: current.data,
      error: null,
    }));
    try {
      const data = await api('/api/backup/files');
      setFilesState({ phase: 'ready', data, error: null });
      return data;
    } catch (error) {
      if (await handleAuthError(error)) return null;
      setFilesState({
        phase: 'error',
        data: null,
        error: error.message || 'Could not load your stored files from Google Drive.',
      });
      return null;
    }
  }, [handleAuthError]);

  useEffect(() => {
    loadStatus();
    loadStorage();
    return () => window.clearTimeout(toastTimer.current);
  }, [loadStatus, loadStorage]);

  const refreshAll = useCallback(async () => {
    const [status] = await Promise.all([loadStatus(), loadStorage()]);
    if (filesOpen) await loadFiles();
    return status;
  }, [loadStatus, loadStorage, loadFiles, filesOpen]);

  const refreshStorage = async () => {
    if (busyAction) return;
    setBusyAction('storage');
    try {
      await refreshAll();
    } finally {
      setBusyAction(null);
    }
  };

  const runAction = async (action) => {
    if (busyAction) return;
    setBusyAction(action);
    try {
      if (action === 'check') {
        const result = await api('/api/backup/check', { method: 'POST' });
        showToast(
          result?.backupStatus === 'verified'
            ? 'Drive storage checked — backup verified.'
            : 'Drive storage checked — see status below.',
          result?.backupStatus === 'failed' ? 'error' : 'success',
        );
      } else {
        const result = await api('/api/backup/now', { method: 'POST' });
        showToast(
          result?.backupVerification?.verified
            ? 'Backup uploaded and verified in your Google Drive App Data Folder.'
            : 'Backup finished.',
          'success',
        );
      }
    } catch (error) {
      if (await handleAuthError(error)) return;
      if (error instanceof ApiError && error.code === 'DRIVE_SCOPE_MISSING') {
        showToast('Google Drive permission is missing. Reauthorize Google to restore it.', 'error');
      } else {
        showToast(error.message || 'The operation failed. Please try again.', 'error');
      }
    } finally {
      setBusyAction(null);
    }
    await refreshAll();
  };

  const toggleFiles = async () => {
    const next = !filesOpen;
    setFilesOpen(next);
    if (next && filesState.phase === 'idle') await loadFiles();
  };

  const handleReconnect = () => {
    // Restarting the OAuth flow re-requests every scope, including drive.appdata.
    window.location.assign('/api/auth/google');
  };

  const handleLogout = async () => {
    await logout();
    navigate('/login', { replace: true });
  };

  const confirmDisconnect = async () => {
    setDisconnectBusy(true);
    setDisconnectError(null);
    try {
      await disconnect();
      navigate('/login?disconnected=1', { replace: true });
    } catch (error) {
      setDisconnectError(error.message || 'Disconnect failed. Please try again.');
      setDisconnectBusy(false);
    }
  };

  const status = statusState.data;
  const scopeMissing = status && status.scopeGranted === false;
  const isConnected = status?.connection === 'connected';
  const connectionMeta = scopeMissing
    ? { label: 'Error — permission missing', dot: 'bg-red-500' }
    : status?.connection === 'error'
      ? { label: 'Error', dot: 'bg-red-500' }
      : isConnected
        ? { label: 'Connected', dot: 'bg-emerald-500' }
        : { label: 'Disconnected', dot: 'bg-amber-500' };
  const backupStatusMeta = BACKUP_STATUS_META[status?.backupStatus] || BACKUP_STATUS_META.not_configured;
  const files = filesState.data?.files || [];
  const accountSection = storageState.data?.account || null;
  const appDataSection = storageState.data?.appData || null;
  const accountError = accountSection?.error || null;
  const appDataError = appDataSection?.error || null;
  const fetchedAt = storageState.data?.fetchedAt || null;

  return (
    <div className="min-h-screen bg-canvas">
      {/* Top bar */}
      <header className="sticky top-0 z-10 border-b border-line bg-white/90 backdrop-blur">
        <div className="mx-auto flex h-14 max-w-4xl items-center justify-between px-4 sm:px-6">
          <Link to="/dashboard" className="flex items-center gap-2 transition hover:opacity-80">
            <Logo size={24} />
            <span className="text-sm font-semibold tracking-tight text-ink">MyCloud</span>
          </Link>
          <div className="flex items-center gap-2">
            <Link
              to="/dashboard"
              className="rounded-lg border border-line bg-white px-3 py-1.5 text-xs font-medium text-ink transition hover:border-line-strong hover:bg-neutral-50"
            >
              Dashboard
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

      <main className="mx-auto max-w-4xl px-4 pb-24 pt-8 sm:px-6 sm:pt-12">
        {/* Page heading */}
        <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <div className="flex items-center gap-3">
              <span className="flex h-11 w-11 items-center justify-center rounded-xl border border-line bg-white shadow-[0_1px_2px_rgba(16,24,40,0.05)]">
                <DriveMark className="h-6 w-6" />
              </span>
              <div>
                <h1 className="text-2xl font-semibold tracking-tight text-ink sm:text-3xl">
                  Google Drive Storage
                </h1>
                <p className="mt-0.5 text-sm text-ink-soft">
                  Backup, verification and storage for your CRM data.
                </p>
              </div>
            </div>
          </div>
        </div>

        {/* Error banner when scope is missing */}
        {scopeMissing && (
          <div
            role="alert"
            className="mt-6 flex flex-col gap-3 rounded-2xl border border-red-200 bg-red-50 p-5 sm:flex-row sm:items-center sm:justify-between"
          >
            <div>
              <p className="text-sm font-semibold text-red-800">
                Google Drive permission is missing
              </p>
              <p className="mt-1 text-xs leading-5 text-red-700">
                {status?.lastError?.message ||
                  'MyCloud does not have permission to reach your Google Drive App Data Folder.'}{' '}
                Reauthorizing Google restores access without losing your files.
              </p>
            </div>
            <button
              type="button"
              onClick={handleReconnect}
              className="inline-flex shrink-0 items-center justify-center gap-2 rounded-lg bg-red-600 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-red-700"
            >
              Reauthorize Google
            </button>
          </div>
        )}

        {/* Loading skeleton */}
        {statusState.phase === 'loading' && (
          <div className="mt-6 rounded-2xl border border-line bg-white p-6 shadow-[0_1px_2px_rgba(16,24,40,0.05)]" aria-busy="true" aria-label="Loading Google Drive storage status">
            <div className="h-4 w-48 animate-pulse rounded bg-neutral-200" />
            <div className="mt-3 h-3 w-72 animate-pulse rounded bg-neutral-100" />
            <div className="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-4">
              {[0, 1, 2, 3].map((i) => (
                <div key={i} className="h-20 animate-pulse rounded-xl bg-neutral-100" />
              ))}
            </div>
          </div>
        )}

        {/* Page-level error */}
        {statusState.phase === 'error' && (
          <div className="mt-6 rounded-2xl border border-red-200 bg-white p-6 shadow-[0_1px_2px_rgba(16,24,40,0.05)]" role="alert">
            <h2 className="text-base font-semibold text-red-800">Couldn’t reach Google Drive</h2>
            <p className="mt-1 text-sm leading-6 text-red-700">{statusState.error}</p>
            <div className="mt-4 flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={loadStatus}
                className="rounded-lg bg-ink px-4 py-2 text-sm font-semibold text-white transition hover:bg-black"
              >
                Retry
              </button>
              <button
                type="button"
                onClick={handleReconnect}
                className="rounded-lg border border-line-strong bg-white px-4 py-2 text-sm font-medium text-ink transition hover:bg-neutral-50"
              >
                Reconnect Google Account
              </button>
            </div>
          </div>
        )}

        {statusState.phase === 'ready' && status && (
          <>
            {/* Connection card */}
            <section
              aria-label="Connection status"
              className="mt-6 rounded-2xl border border-line bg-white p-6 shadow-[0_1px_2px_rgba(16,24,40,0.05)]"
            >
              <div className="flex flex-col gap-5 sm:flex-row sm:items-center sm:justify-between">
                <div className="flex items-center gap-4">
                  <span className="flex h-12 w-12 items-center justify-center rounded-full border border-line bg-canvas text-lg font-semibold text-ink">
                    {(user?.name || user?.email || 'G').charAt(0).toUpperCase()}
                  </span>
                  <div className="min-w-0">
                    <p className="truncate text-base font-semibold text-ink">
                      {status.googleAccountEmail || user?.email}
                    </p>
                    <p className="mt-0.5 text-xs text-ink-soft">
                      Storage type · {status.storageType || 'Google Drive App Data Folder'}
                    </p>
                  </div>
                </div>
                <span className="inline-flex items-center gap-2 rounded-full border border-line bg-canvas px-3 py-1.5 text-xs font-semibold text-ink">
                  <span className={`h-2 w-2 rounded-full ${connectionMeta.dot}`} aria-hidden="true" />
                  {connectionMeta.label}
                </span>
              </div>

              <dl className="mt-6 divide-y divide-line border-t border-line text-sm">
                <div className="flex items-center justify-between gap-4 py-3">
                  <dt className="text-ink-soft">Backup status</dt>
                  <dd><Badge meta={backupStatusMeta} /></dd>
                </div>
                <div className="flex items-center justify-between gap-4 py-3">
                  <dt className="text-ink-soft">Last successful backup</dt>
                  <dd className="text-right font-medium text-ink">{formatDate(status.lastBackupAt)}</dd>
                </div>
                <div className="flex items-center justify-between gap-4 py-3">
                  <dt className="text-ink-soft">Last verification</dt>
                  <dd className="text-right font-medium text-ink">{formatDate(status.lastVerifiedAt)}</dd>
                </div>
                <div className="flex items-center justify-between gap-4 py-3">
                  <dt className="text-ink-soft">Drive scope</dt>
                  <dd className="text-right font-medium text-ink">
                    App Data Folder only{status.scopeGranted === false ? ' · not granted' : ''}
                  </dd>
                </div>
              </dl>

              {status.lastError && (
                <p role="alert" className="mt-4 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs leading-5 text-red-700">
                  {status.lastError.message}
                </p>
              )}
            </section>

            {/* Storage meters — account-wide quota (left) vs CRM App Data (right) */}
            <section aria-labelledby="storage-meters" className="mt-5">
              <div className="flex items-center justify-between gap-3 px-0.5">
                <h2
                  id="storage-meters"
                  className="text-[11px] font-semibold uppercase tracking-[0.16em] text-neutral-400"
                >
                  Storage overview
                </h2>
                <button
                  type="button"
                  onClick={refreshStorage}
                  disabled={Boolean(busyAction)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-white px-2.5 py-1.5 text-[11px] font-semibold text-ink transition hover:border-line-strong hover:bg-neutral-50 disabled:opacity-60"
                >
                  {busyAction === 'storage' ? (
                    <Spinner className="h-3.5 w-3.5 text-ink" label="Refreshing" />
                  ) : (
                    <RefreshGlyph />
                  )}
                  Refresh Storage
                </button>
              </div>

              <div className="mt-2 grid grid-cols-1 gap-4 lg:grid-cols-2">
                {/* CARD 1 — Google Account Storage */}
                <section
                  aria-labelledby="account-storage-title"
                  className="flex h-full flex-col rounded-2xl border border-line bg-white p-6 shadow-[0_1px_2px_rgba(16,24,40,0.05)]"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-center gap-2.5">
                      <DriveMark className="h-5 w-5 shrink-0 text-ink" />
                      <div>
                        <h3 id="account-storage-title" className="text-sm font-semibold tracking-tight text-ink">
                          Google Account Storage
                        </h3>
                        <p className="mt-0.5 max-w-55 text-[11px] leading-4 text-ink-soft">
                          Your whole Google account — Drive, Gmail, Photos.
                        </p>
                      </div>
                    </div>
                    <Pill>Account-wide</Pill>
                  </div>

                  {storageState.phase === 'loading' && !accountSection && (
                    <div className="mt-6 flex-1 space-y-3" aria-busy="true" aria-label="Loading account storage">
                      <div className="h-8 w-40 animate-pulse rounded-lg bg-neutral-100" />
                      <div className="h-2.5 w-full animate-pulse rounded-full bg-neutral-100" />
                      <div className="h-3 w-52 animate-pulse rounded bg-neutral-100" />
                    </div>
                  )}

                  {storageState.phase === 'error' && (
                    <div className="mt-6 flex-1" role="alert">
                      <p className="text-sm font-semibold text-red-800">Storage unavailable</p>
                      <p className="mt-1 text-xs leading-5 text-red-700">{storageState.error}</p>
                      <button
                        type="button"
                        onClick={refreshStorage}
                        className="mt-3 inline-flex items-center gap-1.5 rounded-lg border border-line-strong bg-white px-3 py-2 text-xs font-semibold text-ink transition hover:bg-neutral-50"
                      >
                        <RefreshGlyph /> Retry
                      </button>
                    </div>
                  )}

                  {accountSection && accountError && (
                    <div className="mt-6 flex-1" role="alert">
                      <p className="text-sm font-semibold text-red-800">Quota could not be read</p>
                      <p className="mt-1 text-xs leading-5 text-red-700">{accountError.message}</p>
                      <p className="mt-2 text-[11px] leading-4 text-ink-soft">
                        Your files and backups are unaffected — only the quota meter is unavailable.
                      </p>
                    </div>
                  )}

                  {accountSection && !accountError && (() => {
                    const quotaKnown =
                      accountSection.usageBytes !== null &&
                      accountSection.limitBytes !== null &&
                      accountSection.limitBytes > 0;
                    const usageKnown = accountSection.usageBytes !== null;
                    const unlimited = Boolean(accountSection.unlimited);
                    const usagePercent = quotaKnown ? accountSection.usagePercent : null;
                    const tone = toneClasses(usagePercent);
                    const email = accountSection.emailAddress || user?.email || '';
                    const percentLabel = !usageKnown
                      ? '—'
                      : unlimited
                        ? '∞'
                        : usagePercent !== null
                          ? `${usagePercent < 10 ? usagePercent.toFixed(1) : Math.round(usagePercent)}%`
                          : '—';
                    const sizeTitle = !usageKnown
                      ? 'Quota unavailable'
                      : unlimited
                        ? `${formatBytes(accountSection.usageBytes)} used of unlimited storage`
                        : `${formatBytes(accountSection.usageBytes)} of ${formatBytes(accountSection.limitBytes)}`;
                    return (
                      <div className="mt-5 flex-1">
                        <p className="truncate text-[11px] font-medium text-ink-soft" title={email}>
                          {email}
                        </p>
                        <div className="mt-2 flex items-end justify-between gap-4">
                          <div className="min-w-0">
                            <p className="text-3xl font-semibold tracking-tight text-ink">
                              {usageKnown ? formatBytes(accountSection.usageBytes) : '—'}
                            </p>
                            <p className="mt-1 text-[11px] text-ink-soft">{sizeTitle}</p>
                          </div>
                          <div className="shrink-0 text-right">
                            <p className={`text-2xl font-semibold tracking-tight ${tone.text}`}>
                              {percentLabel}
                            </p>
                            <p className="mt-1 text-[9px] font-semibold uppercase tracking-[0.16em] text-neutral-400">
                              {unlimited ? 'Unlimited' : 'Of quota'}
                            </p>
                          </div>
                        </div>

                        <div className="mt-4">
                          <AccountUsageBar percent={usagePercent} unlimited={unlimited} />
                          <div className="mt-2 flex items-center justify-between text-[10px] font-medium text-neutral-400">
                            <span>0%</span>
                            <span>75%</span>
                            <span>90%</span>
                            <span>100%</span>
                          </div>
                        </div>

                        <dl className="mt-5 grid grid-cols-2 gap-3 border-t border-line pt-4">
                          <MeterRow label="Used" value={usageKnown ? formatBytes(accountSection.usageBytes) : '—'} />
                          <MeterRow
                            label="Total quota"
                            value={
                              unlimited
                                ? 'Unlimited'
                                : accountSection.limitBytes !== null
                                  ? formatBytes(accountSection.limitBytes)
                                  : 'Quota unavailable'
                            }
                          />
                          <MeterRow
                            label="Remaining"
                            value={
                              unlimited
                                ? 'Unlimited'
                                : accountSection.remainingBytes !== null
                                  ? formatBytes(accountSection.remainingBytes)
                                  : '—'
                            }
                          />
                          <MeterRow
                            label="In Google Drive"
                            value={
                              accountSection.usageInDriveBytes !== null
                                ? formatBytes(accountSection.usageInDriveBytes)
                                : '—'
                            }
                          />
                          <MeterRow
                            label="In trash"
                            value={
                              accountSection.usageInDriveTrashBytes !== null
                                ? formatBytes(accountSection.usageInDriveTrashBytes)
                                : '—'
                            }
                          />
                          <MeterRow
                            label="Fetched"
                            value={
                              fetchedAt
                                ? new Intl.DateTimeFormat('en', { timeStyle: 'short' }).format(new Date(fetchedAt))
                                : '—'
                            }
                          />
                        </dl>
                      </div>
                    );
                  })()}
                </section>

                {/* CARD 2 — Wedding CRM App Data */}
                <section
                  aria-labelledby="appdata-storage-title"
                  className="flex h-full flex-col rounded-2xl border border-line bg-white p-6 shadow-[0_1px_2px_rgba(16,24,40,0.05)]"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-center gap-2.5">
                      <FolderGlyph className="h-5 w-5 shrink-0 text-ink" />
                      <div>
                        <h3 id="appdata-storage-title" className="text-sm font-semibold tracking-tight text-ink">
                          Wedding CRM App Data
                        </h3>
                        <p className="mt-0.5 max-w-55 text-[11px] leading-4 text-ink-soft">
                          Only the files MyCloud stores for you, nothing else.
                        </p>
                      </div>
                    </div>
                    <Pill>MyCloud only</Pill>
                  </div>

                  {storageState.phase === 'loading' && !appDataSection && (
                    <div className="mt-6 flex-1 space-y-3" aria-busy="true" aria-label="Loading CRM storage">
                      <div className="h-8 w-40 animate-pulse rounded-lg bg-neutral-100" />
                      <div className="h-2.5 w-full animate-pulse rounded-full bg-neutral-100" />
                      <div className="h-3 w-52 animate-pulse rounded bg-neutral-100" />
                    </div>
                  )}

                  {storageState.phase === 'error' && (
                    <div className="mt-6 flex-1" role="alert">
                      <p className="text-sm font-semibold text-red-800">Storage unavailable</p>
                      <p className="mt-1 text-xs leading-5 text-red-700">{storageState.error}</p>
                    </div>
                  )}

                  {appDataSection && appDataError && (
                    <div className="mt-6 flex-1" role="alert">
                      <p className="text-sm font-semibold text-red-800">App data size could not be read</p>
                      <p className="mt-1 text-xs leading-5 text-red-700">{appDataError.message}</p>
                      <p className="mt-2 text-[11px] leading-4 text-ink-soft">
                        Check the Drive scope under “Reconnect Google Account” above.
                      </p>
                    </div>
                  )}

                  {appDataSection && !appDataError && (() => {
                    const totalBytes = Number(appDataSection.totalBytes) || 0;
                    const backupBytes = Number(appDataSection.backupBytes) || 0;
                    const otherBytes = Math.max(0, totalBytes - backupBytes);
                    const backupPct = totalBytes > 0 ? (backupBytes / totalBytes) * 100 : 0;
                    const empty = appDataSection.totalFiles === 0;
                    return (
                      <div className="mt-5 flex-1">
                        <div className="flex items-end justify-between gap-4">
                          <div className="min-w-0">
                            <p className="text-3xl font-semibold tracking-tight text-ink">
                              {formatBytes(totalBytes)}
                            </p>
                            <p className="mt-1 text-[11px] text-ink-soft">
                              Total CRM backup storage
                            </p>
                          </div>
                          <div className="shrink-0 text-right">
                            <p className="text-2xl font-semibold tracking-tight text-ink">
                              {appDataSection.totalFiles}
                            </p>
                            <p className="mt-1 text-[9px] font-semibold uppercase tracking-[0.16em] text-neutral-400">
                              Stored files
                            </p>
                          </div>
                        </div>

                        <div className="mt-4">
                          <AppDataMeter totalBytes={totalBytes} backupBytes={backupBytes} />
                          <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-[10px] font-medium text-ink-soft">
                            <span className="inline-flex items-center gap-1.5">
                              <span className="h-2 w-2 rounded-sm bg-neutral-900" aria-hidden="true" />
                              crm-backup.json · {formatBytes(backupBytes)}
                            </span>
                            <span className="inline-flex items-center gap-1.5">
                              <span className="h-2 w-2 rounded-sm bg-neutral-300" aria-hidden="true" />
                              Other MyCloud files · {formatBytes(otherBytes)}
                            </span>
                          </div>
                          {empty && (
                            <p className="mt-2 text-[11px] leading-4 text-ink-soft">
                              Nothing stored yet — use Backup Now below to create your first backup.
                            </p>
                          )}
                        </div>

                        <dl className="mt-5 grid grid-cols-2 gap-3 border-t border-line pt-4">
                          <MeterRow label="Backup size" value={formatBytes(backupBytes)} />
                          <MeterRow label="Other CRM files" value={formatBytes(otherBytes)} />
                          <MeterRow
                            label="Backup share of CRM data"
                            value={totalBytes > 0 ? `${backupPct < 10 ? backupPct.toFixed(1) : Math.round(backupPct)}%` : '—'}
                          />
                          <MeterRow
                            label="Last successful backup"
                            value={status?.lastBackupAt ? formatDate(status.lastBackupAt) : 'Never'}
                            title={status?.lastBackupAt || undefined}
                          />
                        </dl>
                        <p className="mt-3 text-[10px] leading-4 text-neutral-400">
                          Exact measurements from your App Data Folder — deliberately not shown as a
                          share of your account quota.
                        </p>
                      </div>
                    );
                  })()}
                </section>
              </div>
            </section>

            {/* Actions */}
            <section
              aria-label="Actions"
              className="mt-4 rounded-2xl border border-line bg-white p-6 shadow-[0_1px_2px_rgba(16,24,40,0.05)]"
            >
              <h2 className="text-base font-semibold tracking-tight text-ink">Actions</h2>
              <p className="mt-1 text-xs leading-5 text-ink-soft">
                Backups include your stored profile and CRM records. Each backup is hashed with
                SHA-256 and re-downloaded for verification before it is reported as successful.
              </p>
              <div className="mt-4 flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => runAction('backup')}
                  disabled={Boolean(busyAction) || scopeMissing}
                  className="inline-flex items-center justify-center gap-2 rounded-lg bg-ink px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-black disabled:opacity-60"
                >
                  {busyAction === 'backup' && <Spinner className="h-4 w-4" label="Backing up" />}
                  {busyAction === 'backup' ? 'Backing up…' : 'Backup Now'}
                </button>
                <button
                  type="button"
                  onClick={() => runAction('check')}
                  disabled={Boolean(busyAction) || scopeMissing}
                  className="inline-flex items-center justify-center gap-2 rounded-lg border border-line-strong bg-white px-4 py-2.5 text-sm font-medium text-ink transition hover:bg-neutral-50 disabled:opacity-60"
                >
                  {busyAction === 'check' && <Spinner className="h-4 w-4 text-ink" label="Checking" />}
                  {busyAction === 'check' ? 'Checking…' : 'Check Drive Storage'}
                </button>
                <button
                  type="button"
                  onClick={toggleFiles}
                  className="inline-flex items-center justify-center gap-2 rounded-lg border border-line-strong bg-white px-4 py-2.5 text-sm font-medium text-ink transition hover:bg-neutral-50"
                  aria-expanded={filesOpen}
                >
                  {filesOpen ? 'Hide Stored Files' : 'View Stored Files'}
                  <svg
                    viewBox="0 0 20 20"
                    fill="none"
                    className={`h-4 w-4 transition-transform ${filesOpen ? 'rotate-180' : ''}`}
                    aria-hidden="true"
                  >
                    <path d="M6 8l4 4 4-4" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                </button>
                {!isConnected || scopeMissing ? (
                  <button
                    type="button"
                    onClick={handleReconnect}
                    className="inline-flex items-center justify-center gap-2 rounded-lg border border-line bg-white px-4 py-2.5 text-sm font-semibold text-ink transition hover:border-line-strong hover:bg-neutral-50"
                  >
                    Reconnect Google Account
                  </button>
                ) : null}
                <button
                  type="button"
                  onClick={() => {
                    setDisconnectError(null);
                    setDisconnectOpen(true);
                  }}
                  className="inline-flex items-center justify-center gap-2 rounded-lg border border-red-200 bg-white px-4 py-2.5 text-sm font-medium text-red-700 transition hover:border-red-300 hover:bg-red-50"
                >
                  Disconnect Google Drive
                </button>
              </div>
            </section>

            {/* Stored files table */}
            {filesOpen && (
              <section
                aria-label="Stored files"
                className="mt-4 rounded-2xl border border-line bg-white shadow-[0_1px_2px_rgba(16,24,40,0.05)]"
              >
                <div className="flex items-center justify-between gap-4 border-b border-line p-5">
                  <div>
                    <h2 className="text-base font-semibold tracking-tight text-ink">Stored Files</h2>
                    <p className="mt-0.5 text-xs text-ink-soft">
                      Everything in your App Data Folder. Visible only to you and MyCloud.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={loadFiles}
                    className="rounded-lg border border-line bg-white px-3 py-1.5 text-xs font-medium text-ink transition hover:border-line-strong hover:bg-neutral-50"
                  >
                    Refresh
                  </button>
                </div>

                {filesState.phase === 'loading' && (
                  <div className="p-6" aria-busy="true" aria-label="Loading stored files">
                    {[0, 1, 2].map((i) => (
                      <div key={i} className="mb-3 h-9 w-full animate-pulse rounded-lg bg-neutral-100" />
                    ))}
                  </div>
                )}

                {filesState.phase === 'error' && (
                  <div className="p-6" role="alert">
                    <p className="text-sm text-red-700">{filesState.error}</p>
                    <button
                      type="button"
                      onClick={loadFiles}
                      className="mt-3 rounded-lg border border-line-strong bg-white px-3 py-2 text-xs font-semibold text-ink transition hover:bg-neutral-50"
                    >
                      Retry
                    </button>
                  </div>
                )}

                {filesState.phase === 'ready' && files.length === 0 && (
                  <div className="p-10 text-center">
                    <DriveMark className="mx-auto h-8 w-8" />
                    <h3 className="mt-3 text-sm font-semibold text-ink">Your App Data Folder is empty</h3>
                    <p className="mx-auto mt-1 max-w-sm text-xs leading-5 text-ink-soft">
                      No files have been stored yet. Back up now to create your first
                      <code className="mx-1 rounded bg-neutral-100 px-1 py-0.5 text-[11px]">crm-backup.json</code>
                      in Google Drive.
                    </p>
                    <button
                      type="button"
                      onClick={() => runAction('backup')}
                      disabled={Boolean(busyAction) || scopeMissing}
                      className="mt-4 inline-flex items-center gap-2 rounded-lg bg-ink px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-black disabled:opacity-60"
                    >
                      {busyAction === 'backup' && <Spinner className="h-4 w-4" label="Backing up" />}
                      Backup Now
                    </button>
                  </div>
                )}

                {filesState.phase === 'ready' && files.length > 0 && (
                  <div className="overflow-x-auto">
                    <table className="min-w-full divide-y divide-line text-left text-xs">
                      <thead className="bg-canvas">
                        <tr>
                          {['File name', 'File ID', 'MIME type', 'Size', 'Created', 'Last modified', 'Verification'].map((heading) => (
                            <th
                              key={heading}
                              scope="col"
                              className="whitespace-nowrap px-4 py-3 text-[10px] font-semibold uppercase tracking-[0.14em] text-neutral-400"
                            >
                              {heading}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-line">
                        {files.map((file) => (
                          <tr key={file.fileId} className="align-top transition hover:bg-canvas">
                            <td className="max-w-44 truncate px-4 py-3 font-medium text-ink" title={file.fileName}>
                              {file.fileName}
                            </td>
                            <td className="px-4 py-3 font-mono text-[11px] text-ink-soft" title={file.fileId}>
                              {shortFileId(file.fileId)}
                            </td>
                            <td className="px-4 py-3 text-ink-soft">{file.mimeType || '—'}</td>
                            <td className="px-4 py-3 text-ink-soft">{formatBytes(file.size)}</td>
                            <td className="whitespace-nowrap px-4 py-3 text-ink-soft">{formatDate(file.createdTime)}</td>
                            <td className="whitespace-nowrap px-4 py-3 text-ink-soft">{formatDate(file.modifiedTime)}</td>
                            <td className="px-4 py-3">
                              <Badge meta={VERIFICATION_META[file.verificationStatus] || VERIFICATION_META.not_applicable} />
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>
            )}
          </>
        )}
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
        title="Disconnect Google Drive?"
        description={
          <>
            MyCloud will revoke its access to your Google account and end this session.
            Your Google Drive files — including
            <code className="mx-1 rounded bg-neutral-100 px-1 py-0.5 text-[11px]">crm-backup.json</code>
            — will <strong>not</strong> be deleted. You can reconnect anytime by signing in again.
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
