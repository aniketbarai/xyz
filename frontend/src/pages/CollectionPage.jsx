import { useEffect, useMemo, useState } from 'react';
import { Plus, Search, Pencil, Trash2, X, Users, ContactRound, RefreshCw } from 'lucide-react';
import { api } from '../lib/api.js';
import StudioLayout from '../components/StudioLayout.jsx';
import ConfirmModal from '../components/ConfirmModal.jsx';

const statuses = ['New', 'Contacted', 'Follow-up', 'Quotation Sent', 'Converted', 'Lost'];
const fields = {
  clients: [
    ['fullName', 'Full Name', 'text', true], ['email', 'Email', 'email'], ['mobile', 'Mobile Number', 'tel', true],
    ['weddingDate', 'Wedding Date', 'date'], ['weddingVenue', 'Wedding Venue'], ['city', 'City'], ['notes', 'Requirements / Notes', 'textarea'],
  ],
  leads: [
    ['customerName', 'Customer Name', 'text', true], ['mobile', 'Mobile Number', 'tel', true], ['email', 'Email', 'email'],
    ['weddingDate', 'Wedding Date', 'date'], ['eventType', 'Event Type'], ['eventLocation', 'Event Location'],
    ['estimatedBudget', 'Estimated Budget'], ['leadSource', 'Lead Source'], ['leadStatus', 'Lead Status', 'select'], ['notes', 'Notes', 'textarea'],
  ],
};
const initial = (type) => Object.fromEntries(fields[type].map(([key]) => [key, key === 'leadStatus' ? 'New' : '']));
const date = (value) => value ? new Date(value).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' }) : '—';
const badge = (status) => ({ New: 'bg-blue-50 text-blue-700', Contacted: 'bg-violet-50 text-violet-700', 'Follow-up': 'bg-amber-50 text-amber-700', 'Quotation Sent': 'bg-indigo-50 text-indigo-700', Converted: 'bg-emerald-50 text-emerald-700', Lost: 'bg-[#f5f1e9] text-stone-600' }[status] || 'bg-[#f5f1e9]');

export default function CollectionPage({ type }) {
  const isLead = type === 'leads';
  const title = isLead ? 'Leads' : 'Clients';
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState('All statuses');
  const [editing, setEditing] = useState(null);
  const [form, setForm] = useState(initial(type));
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState('');
  const [deleting, setDeleting] = useState(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteError, setDeleteError] = useState('');

  const load = async () => { setLoading(true); setError(''); try { const data = await api(`/api/${type}`); setItems(data[type] || []); } catch (e) { setError(e.message); } finally { setLoading(false); } };
  useEffect(() => { load(); }, [type]);
  const openNew = () => { setForm(initial(type)); setFormError(''); setEditing('new'); };
  const openEdit = (item) => { setForm({ ...initial(type), ...item }); setFormError(''); setEditing(item.id); };
  const visible = useMemo(() => items.filter((item) => {
    const text = [item.fullName, item.customerName, item.email, item.mobile, item.city, item.eventType, item.eventLocation, item.weddingVenue, item.leadSource].filter(Boolean).join(' ').toLowerCase();
    return text.includes(search.trim().toLowerCase()) && (!isLead || filter === 'All statuses' || item.leadStatus === filter);
  }), [items, search, filter, isLead]);
  const save = async (event) => { event.preventDefault(); setSaving(true); setFormError(''); try {
    const payload = Object.fromEntries(fields[type].map(([key]) => [key, form[key] ?? '']));
    await api(editing === 'new' ? `/api/${type}` : `/api/${type}/${encodeURIComponent(editing)}`, { method: editing === 'new' ? 'POST' : 'PUT', body: payload });
    setEditing(null); await load();
  } catch (e) { setFormError(e.message); } finally { setSaving(false); } };
  const remove = async () => { setDeleteBusy(true); setDeleteError(''); try { await api(`/api/${type}/${encodeURIComponent(deleting.id)}`, { method: 'DELETE' }); setDeleting(null); await load(); } catch (e) { setDeleteError(e.message); } finally { setDeleteBusy(false); } };
  return <StudioLayout title={title} subtitle={isLead ? 'Keep every enquiry moving forward.' : 'Every relationship, all in one place.'} action={<button onClick={openNew} className="inline-flex items-center gap-2 rounded-lg bg-stone-900 px-4 py-2.5 text-sm font-medium text-white hover:bg-[#32291c]"><Plus size={17} /> Add {isLead ? 'lead' : 'client'}</button>}>
    <div className="rounded-xl border border-[#e8e2d7] bg-white shadow-sm">
      <div className="flex flex-wrap items-center gap-3 border-b border-[#f1ede6] p-4"><label className="flex min-w-[220px] flex-1 items-center gap-2 rounded-lg border border-[#e8e2d7] px-3 py-2 text-stone-400"><Search size={17}/><input aria-label={`Search ${type}`} value={search} onChange={e => setSearch(e.target.value)} placeholder={`Search ${type}...`} className="w-full bg-transparent text-sm text-stone-900 outline-none"/></label>
        {isLead && <select aria-label="Filter by status" value={filter} onChange={e => setFilter(e.target.value)} className="rounded-lg border border-[#e8e2d7] bg-white px-3 py-2 text-sm text-stone-700"><option>All statuses</option>{statuses.map(s => <option key={s}>{s}</option>)}</select>}
        <span className="text-xs text-stone-400">{visible.length} {visible.length === 1 ? type.slice(0,-1) : type}</span>
        <button onClick={load} title="Refresh from Google Drive" aria-label="Refresh" className="rounded-lg p-2 text-stone-500 hover:bg-[#f5f1e9]"><RefreshCw size={17}/></button>
      </div>
      {error && <div role="alert" className="m-4 rounded-lg bg-red-50 p-3 text-sm text-red-700">{error} <button onClick={load} className="ml-2 underline">Retry</button></div>}
      {loading ? <div className="p-16 text-center text-sm text-stone-500">Loading {type} from Google Drive…</div> : visible.length === 0 ? <div className="flex flex-col items-center px-6 py-20 text-center text-stone-500">{isLead ? <ContactRound size={28}/> : <Users size={28}/>}<h2 className="mt-4 font-medium text-stone-900">{items.length ? 'No matching records' : `No ${type} yet`}</h2><p className="mt-1 text-sm">{items.length ? 'Try a different search or filter.' : `Add your first ${type.slice(0,-1)} to get started.`}</p>{!items.length && <button onClick={openNew} className="mt-5 rounded-lg border border-[#e8e2d7] px-4 py-2 text-sm text-stone-900 hover:bg-stone-50">Add {isLead ? 'lead' : 'client'}</button>}</div> : <div className="overflow-x-auto"><table className="w-full text-left text-sm"><thead className="bg-stone-50 text-[11px] font-semibold uppercase tracking-wider text-stone-500"><tr><th className="px-5 py-3">Name</th><th className="px-5 py-3">Contact</th><th className="px-5 py-3">{isLead ? 'Event' : 'Wedding'}</th><th className="px-5 py-3">{isLead ? 'Status' : 'Created'}</th><th className="px-5 py-3 text-right">Actions</th></tr></thead><tbody className="divide-y divide-stone-100">{visible.map(item => <tr key={item.id} className="hover:bg-stone-50"><td className="px-5 py-4 font-medium">{isLead ? item.customerName : item.fullName}<div className="mt-1 text-xs font-normal text-stone-500">{isLead ? item.leadSource || '—' : item.city || '—'}</div></td><td className="px-5 py-4"><span>{item.mobile}</span><div className="mt-1 text-xs text-stone-500">{item.email || '—'}</div></td><td className="px-5 py-4 text-stone-600">{isLead ? item.eventType || '—' : item.weddingVenue || '—'}<div className="mt-1 text-xs text-stone-400">{date(item.weddingDate)}</div></td><td className="px-5 py-4">{isLead ? <span className={`rounded-full px-2.5 py-1 text-xs font-medium ${badge(item.leadStatus)}`}>{item.leadStatus}</span> : <span className="text-stone-500">{date(item.createdAt)}</span>}</td><td className="whitespace-nowrap px-5 py-4 text-right"><button title="Edit" aria-label={`Edit ${isLead ? item.customerName : item.fullName}`} onClick={() => openEdit(item)} className="rounded p-2 text-stone-500 hover:bg-[#f5f1e9]"><Pencil size={16}/></button><button title="Delete" aria-label={`Delete ${isLead ? item.customerName : item.fullName}`} onClick={() => { setDeleting(item); setDeleteError(''); }} className="rounded p-2 text-stone-500 hover:bg-red-50 hover:text-red-600"><Trash2 size={16}/></button></td></tr>)}</tbody></table></div>}
    </div>
    {editing && <div role="dialog" aria-modal="true" aria-labelledby="edit-title" className="fixed inset-0 z-40 flex items-end justify-center sm:items-center"><div className="absolute inset-0 bg-black/40" onClick={() => !saving && setEditing(null)} /><div className="relative max-h-[95vh] w-full overflow-y-auto rounded-t-2xl bg-white p-6 shadow-2xl sm:max-w-xl sm:rounded-2xl sm:p-8"><div className="mb-6 flex items-center justify-between"><h2 id="edit-title" className="text-xl font-semibold">{editing === 'new' ? 'Add' : 'Edit'} {isLead ? 'lead' : 'client'}</h2><button aria-label="Close" onClick={() => setEditing(null)} className="rounded p-2 hover:bg-[#f5f1e9]"><X size={20}/></button></div><form onSubmit={save}><div className="grid gap-4 sm:grid-cols-2">{fields[type].map(([key, label, inputType, required]) => <label key={key} className={`block text-sm font-medium text-stone-700 ${inputType === 'textarea' ? 'sm:col-span-2' : ''}`}>{label}{required && <span className="text-red-500"> *</span>}{inputType === 'textarea' ? <textarea rows={3} maxLength={2000} value={form[key] ?? ''} onChange={e => setForm({ ...form, [key]: e.target.value })} className="mt-1.5 w-full rounded-lg border border-[#e8e2d7] px-3 py-2 outline-none focus:border-stone-500"/> : inputType === 'select' ? <select value={form[key] || 'New'} onChange={e => setForm({ ...form, [key]: e.target.value })} className="mt-1.5 w-full rounded-lg border border-[#e8e2d7] bg-white px-3 py-2.5 outline-none focus:border-stone-500">{statuses.map(s => <option key={s}>{s}</option>)}</select> : <input type={inputType || 'text'} required={Boolean(required)} maxLength={key === 'mobile' ? 25 : 200} value={form[key] ?? ''} onChange={e => setForm({ ...form, [key]: e.target.value })} className="mt-1.5 w-full rounded-lg border border-[#e8e2d7] px-3 py-2 outline-none focus:border-stone-500"/>}</label>)}</div>{formError && <p role="alert" className="mt-4 rounded-lg bg-red-50 p-3 text-sm text-red-700">{formError}</p>}<div className="mt-7 flex justify-end gap-3"><button type="button" onClick={() => setEditing(null)} className="rounded-lg border border-[#e8e2d7] px-4 py-2 text-sm">Cancel</button><button disabled={saving} type="submit" className="rounded-lg bg-stone-900 px-4 py-2 text-sm font-medium text-white disabled:opacity-50">{saving ? 'Saving to Drive…' : editing === 'new' ? 'Add record' : 'Save changes'}</button></div></form></div></div>}
    <ConfirmModal open={Boolean(deleting)} title={`Delete ${isLead ? 'lead' : 'client'}?`} description={`Delete ${deleting?.customerName || deleting?.fullName || 'this record'} from your Google Drive? This cannot be undone.`} confirmLabel="Delete" danger busy={deleteBusy} error={deleteError} onCancel={() => setDeleting(null)} onConfirm={remove}/>
  </StudioLayout>;
}
