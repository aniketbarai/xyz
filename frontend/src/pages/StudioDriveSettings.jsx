import { useCallback, useEffect, useState } from 'react';
import { HardDrive, CheckCircle2, AlertCircle, RefreshCw, ShieldCheck, Unplug, Database } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import StudioLayout from '../components/StudioLayout.jsx';
import ConfirmModal from '../components/ConfirmModal.jsx';
import { useAuth } from '../context/AuthContext.jsx';
import { api } from '../lib/api.js';

function size(bytes) {
  if (typeof bytes !== 'number' || !Number.isFinite(bytes)) return 'Unavailable';
  if (bytes === 0) return '0 B';
  const unit = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), 4);
  return `${(bytes / 1024 ** unit).toLocaleString(undefined, { maximumFractionDigits: unit ? 1 : 0 })} ${['B', 'KB', 'MB', 'GB', 'TB'][unit]}`;
}

export default function StudioDriveSettings() {
  const { user, disconnect } = useAuth();
  const navigate = useNavigate();
  const [status, setStatus] = useState(null);
  const [quota, setQuota] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [verification, setVerification] = useState(null);
  const [verifying, setVerifying] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [disconnecting, setDisconnecting] = useState(false);
  const [disconnectError, setDisconnectError] = useState('');

  const load = useCallback(async () => {
    setLoading(true); setError('');
    const [storageResult, quotaResult] = await Promise.allSettled([
      api('/api/storage/status'), api('/api/backup/storage'),
    ]);
    if (storageResult.status === 'fulfilled') setStatus(storageResult.value);
    else { setStatus(null); setError(storageResult.reason.message); }
    if (quotaResult.status === 'fulfilled') setQuota(quotaResult.value);
    else setQuota(null);
    setLoading(false);
  }, []);
  useEffect(() => { load(); }, [load]);

  const verify = async () => {
    setVerifying(true); setError(''); setVerification(null);
    try {
      const result = await api('/api/storage/verify', { method: 'POST' });
      setVerification(result);
      await load();
    } catch (e) { setError(e.message); }
    finally { setVerifying(false); }
  };
  const remove = async () => {
    setDisconnecting(true); setDisconnectError('');
    try { await disconnect(); navigate('/login?disconnected=1'); }
    catch (e) { setDisconnectError(e.message); }
    finally { setDisconnecting(false); }
  };

  const account = quota?.account;
  const appData = quota?.appData;
  const hasPercent = typeof account?.usagePercent === 'number' && Number.isFinite(account.usagePercent);
  const connected = status?.connection === 'connected' && status?.appDataFolderAccess;

  return <StudioLayout title="Your Data" subtitle="A simple view of the data stored in your Google Drive.">
    <div className="max-w-3xl space-y-5">
      <section className="rounded-xl border border-[#e8e2d7] bg-white p-6 shadow-sm sm:p-8" aria-label="Storage usage">
        <div className="flex items-start justify-between gap-4">
          <div className="flex items-center gap-3"><span className="rounded-xl bg-[#f5f1e9] p-3 text-[#8a621e]"><HardDrive size={21}/></span><div><h2 className="font-semibold">Storage overview</h2><p className="mt-1 text-xs text-stone-500">{user?.email || 'Your connected account'}</p></div></div>
          <span className={`rounded-full px-3 py-1 text-xs font-medium ${connected ? 'bg-[#f5f1e9] text-[#72521d]' : 'bg-stone-100 text-stone-600'}`}>{loading ? 'Checking…' : connected ? 'Connected' : 'Unavailable'}</span>
        </div>
        <div className="mt-8 grid gap-5 sm:grid-cols-2">
          <div><p className="text-xs text-stone-500">Your CRM data</p><p className="mt-1 text-3xl font-semibold tracking-tight">{loading ? '—' : size(appData?.totalBytes)}</p><p className="mt-2 text-xs text-stone-500">App Data Folder · {status ? `${status.crmFileCount} of 4 CRM files` : 'File count unavailable'}</p></div>
          <div><p className="text-xs text-stone-500">Google account storage</p><p className="mt-1 text-xl font-semibold">{account?.usageBytes != null ? size(account.usageBytes) : 'Unavailable'}{account?.limitBytes != null && account.limitBytes > 0 ? <span className="text-sm font-normal text-stone-500"> of {size(account.limitBytes)}</span> : null}</p><p className="mt-2 text-xs text-stone-500">{account?.unlimited ? 'No storage limit reported' : 'Your whole Google account, not just CRM data'}</p></div>
        </div>
        <div className="mt-7"><div className="mb-2 flex justify-between text-xs text-stone-500"><span>Google account storage used</span><span>{hasPercent ? `${Math.round(account.usagePercent)}%` : 'Quota unavailable'}</span></div><div role="progressbar" aria-label="Google account storage used" aria-valuemin={0} aria-valuemax={100} aria-valuenow={hasPercent ? Math.round(account.usagePercent) : undefined} aria-valuetext={hasPercent ? `${Math.round(account.usagePercent)} percent used` : 'Quota unavailable'} className="h-2.5 overflow-hidden rounded-full bg-[#eee9df]"><div className="h-full rounded-full bg-[#b99252] transition-[width]" style={{ width: hasPercent ? `${account.usagePercent}%` : '0%' }}/></div><p className="mt-2 text-xs text-stone-400">{hasPercent ? 'The bar shows total Google account usage. Your CRM files are included in it.' : 'Google may not share account quota with App Data Folder permissions. CRM usage above is measured separately.'}</p></div>
      </section>

      <section className="rounded-xl border border-[#e8e2d7] bg-white p-6 shadow-sm sm:p-8">
        <div className="flex flex-wrap items-center justify-between gap-4"><div><h2 className="font-semibold">Your files</h2><p className="mt-1 text-sm text-stone-500">Private to this Google account.</p></div><button onClick={verify} disabled={verifying || loading} className="inline-flex items-center gap-2 rounded-lg bg-[#b99252] px-4 py-2.5 text-sm font-semibold text-[#171614] hover:bg-[#d1ab70] disabled:opacity-50"><RefreshCw size={16}/>{verifying ? 'Checking…' : 'Check storage'}</button></div>
        {error && <p role="alert" className="mt-4 rounded-lg bg-red-50 p-3 text-sm text-red-700">{error} <button onClick={load} className="underline">Retry</button></p>}
        {verification && <div role="status" className={`mt-4 flex items-start gap-2 rounded-lg p-3 text-sm ${verification.verified ? 'bg-emerald-50 text-emerald-800' : 'bg-amber-50 text-amber-800'}`}>{verification.verified ? <CheckCircle2 size={17} className="shrink-0"/> : <AlertCircle size={17} className="shrink-0"/>}{verification.verified ? 'All four files are accessible in your Google Drive.' : 'Some files need attention. Check the file list below.'}</div>}
        <ul className="mt-5 divide-y divide-[#f1ede6] border-y border-[#f1ede6]">{(verification?.files || status?.crmFiles || []).map(file => <li key={file.name} className="flex items-center gap-3 py-3 text-sm"><Database size={15} className="text-[#9a7234]"/><span className="flex-1">{file.name}</span><span className={file.error ? 'text-amber-700' : file.exists ? 'text-emerald-700' : 'text-stone-500'}>{file.error ? 'Needs attention' : file.exists ? 'Ready' : 'Missing'}</span></li>)}{loading && <li className="py-3 text-sm text-stone-500">Loading files…</li>}</ul>
        {verification?.files?.some(file => file.error) && <p className="mt-3 text-xs text-amber-700">{verification.files.find(file => file.error).error.message}</p>}
        <p className="mt-4 text-xs text-stone-500">Last storage activity: {status?.lastSuccessfulOperationAt ? new Date(status.lastSuccessfulOperationAt).toLocaleString() : 'Not available'}</p>
      </section>

      <section className="rounded-xl border border-[#e8e2d7] bg-white p-6 shadow-sm sm:p-8"><div className="flex items-start gap-3"><ShieldCheck size={20} className="shrink-0 text-[#9a7234]"/><div><h2 className="font-semibold">Your data stays yours</h2><p className="mt-1 text-sm leading-6 text-stone-500">Disconnecting signs you out and revokes access. Your Google Drive files are not deleted.</p></div></div><button onClick={() => setConfirm(true)} className="mt-5 inline-flex items-center gap-2 rounded-lg border border-red-200 px-4 py-2.5 text-sm font-medium text-red-700 hover:bg-red-50"><Unplug size={16}/> Disconnect Google account</button></section>
    </div>
    <ConfirmModal open={confirm} title="Disconnect Google account?" description="This revokes access and signs you out. Your Drive files remain in your account." confirmLabel="Disconnect" danger busy={disconnecting} error={disconnectError} onCancel={() => setConfirm(false)} onConfirm={remove}/>
  </StudioLayout>;
}
