import { useCallback, useEffect, useState } from 'react';
import ConfirmModal from './ConfirmModal.jsx';
import Spinner from './Spinner.jsx';
import { useAuth } from '../context/AuthContext.jsx';
import { api, ApiError } from '../lib/api.js';

const EMPTY_FORM = {
  fullName: '',
  email: '',
  mobile: '',
  company: '',
  notes: '',
};

const LIMITS = {
  fullName: 120,
  email: 254,
  mobile: 25,
  company: 120,
  notes: 2000,
};

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const MOBILE_PATTERN = /^[+()\-\s\d]{7,25}$/;

function formatDate(iso) {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat('en', {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(date);
}

function trimForm(form) {
  return Object.fromEntries(
    Object.entries(form).map(([key, value]) => [key, value.trim()]),
  );
}

export function validateRecord(form) {
  const value = trimForm(form);
  const errors = {};

  if (!value.fullName) errors.fullName = 'Full name is required.';
  else if (value.fullName.length > LIMITS.fullName) errors.fullName = 'Full name is too long.';

  if (!value.email) errors.email = 'Email address is required.';
  else if (value.email.length > LIMITS.email || !EMAIL_PATTERN.test(value.email)) {
    errors.email = 'Enter a valid email address.';
  }

  const digits = value.mobile.replace(/\D/g, '');
  if (!value.mobile) errors.mobile = 'Mobile number is required.';
  else if (!MOBILE_PATTERN.test(value.mobile) || digits.length < 7 || digits.length > 15) {
    errors.mobile = 'Enter a valid mobile number.';
  }

  if (value.company.length > LIMITS.company) errors.company = 'Company name is too long.';
  if (value.notes.length > LIMITS.notes) errors.notes = 'Message must be 2,000 characters or less.';

  return { value, errors };
}

function FieldError({ id, message }) {
  if (!message) return null;
  return (
    <p id={id} className="mt-1.5 text-xs font-medium text-red-600">
      {message}
    </p>
  );
}

function RecordCard({ record, onEdit, onDelete, deleting }) {
  return (
    <article className="rounded-xl border border-line bg-canvas p-4 transition hover:border-line-strong hover:bg-white sm:p-5">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0 flex-1">
          <h3 className="truncate text-base font-semibold tracking-tight text-ink">
            {record.fullName}
          </h3>
          <dl className="mt-3 grid grid-cols-1 gap-3 text-sm sm:grid-cols-2">
            <div className="min-w-0">
              <dt className="text-[10px] font-semibold uppercase tracking-[0.14em] text-neutral-400">
                Email
              </dt>
              <dd className="mt-0.5 truncate text-ink-soft" title={record.email}>
                <a className="hover:text-ink hover:underline" href={`mailto:${record.email}`}>
                  {record.email}
                </a>
              </dd>
            </div>
            <div>
              <dt className="text-[10px] font-semibold uppercase tracking-[0.14em] text-neutral-400">
                Mobile
              </dt>
              <dd className="mt-0.5 text-ink-soft">
                <a className="hover:text-ink hover:underline" href={`tel:${record.mobile}`}>
                  {record.mobile}
                </a>
              </dd>
            </div>
            <div>
              <dt className="text-[10px] font-semibold uppercase tracking-[0.14em] text-neutral-400">
                Company
              </dt>
              <dd className="mt-0.5 truncate text-ink-soft" title={record.company || undefined}>
                {record.company || '—'}
              </dd>
            </div>
            <div>
              <dt className="text-[10px] font-semibold uppercase tracking-[0.14em] text-neutral-400">
                Created date
              </dt>
              <dd className="mt-0.5 text-ink-soft">{formatDate(record.createdAt)}</dd>
            </div>
          </dl>
          {record.notes && (
            <p className="mt-3 border-t border-line pt-3 text-sm leading-6 text-ink-soft">
              {record.notes}
            </p>
          )}
        </div>

        <div className="flex shrink-0 gap-2">
          <button
            type="button"
            onClick={() => onEdit(record)}
            disabled={deleting}
            className="rounded-lg border border-line-strong bg-white px-3 py-2 text-xs font-semibold text-ink transition hover:bg-neutral-50 disabled:opacity-50"
          >
            Edit
          </button>
          <button
            type="button"
            onClick={() => onDelete(record)}
            disabled={deleting}
            className="rounded-lg border border-red-200 bg-white px-3 py-2 text-xs font-semibold text-red-700 transition hover:border-red-300 hover:bg-red-50 disabled:opacity-50"
          >
            Delete
          </button>
        </div>
      </div>
    </article>
  );
}

export default function RecordsPanel({ onToast }) {
  const { refresh } = useAuth();
  const [records, setRecords] = useState([]);
  const [status, setStatus] = useState('loading');
  const [error, setError] = useState(null);
  const [formOpen, setFormOpen] = useState(false);
  const [editingId, setEditingId] = useState(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [fieldErrors, setFieldErrors] = useState({});
  const [saving, setSaving] = useState(false);
  const [recordPendingDelete, setRecordPendingDelete] = useState(null);
  const [deletingId, setDeletingId] = useState(null);
  const [deleteError, setDeleteError] = useState(null);

  const loadRecords = useCallback(async () => {
    setStatus((current) => (current === 'ready' ? 'ready' : 'loading'));
    setError(null);
    try {
      const data = await api('/api/records');
      setRecords(Array.isArray(data?.records) ? data.records : []);
      setStatus('ready');
      return true;
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        await refresh();
        return false;
      }
      setStatus('error');
      setError(err.message || 'Could not load records from Google Drive.');
      return false;
    }
  }, [refresh]);

  useEffect(() => {
    loadRecords();
  }, [loadRecords]);

  const resetForm = useCallback(() => {
    setForm(EMPTY_FORM);
    setFieldErrors({});
    setEditingId(null);
  }, []);

  const closeForm = () => {
    if (saving) return;
    setFormOpen(false);
    resetForm();
  };

  const openCreateForm = () => {
    resetForm();
    setFormOpen(true);
  };

  const openEditForm = (record) => {
    setEditingId(record.id);
    setForm({
      fullName: record.fullName || '',
      email: record.email || '',
      mobile: record.mobile || '',
      company: record.company || '',
      notes: record.notes || '',
    });
    setFieldErrors({});
    setFormOpen(true);
  };

  const updateField = (field, value) => {
    setForm((current) => ({ ...current, [field]: value }));
    if (fieldErrors[field]) {
      setFieldErrors((current) => {
        const next = { ...current };
        delete next[field];
        return next;
      });
    }
  };

  const handleSubmit = async (event) => {
    event.preventDefault();
    if (saving) return;

    const { value, errors } = validateRecord(form);
    if (Object.keys(errors).length) {
      setFieldErrors(errors);
      return;
    }

    setSaving(true);
    setFieldErrors({});
    try {
      if (editingId) {
        await api(`/api/records/${encodeURIComponent(editingId)}`, {
          method: 'PUT',
          body: value,
        });
        onToast?.('Record updated successfully.');
      } else {
        await api('/api/records', {
          method: 'POST',
          body: value,
        });
        onToast?.('Record saved successfully.');
      }
      setFormOpen(false);
      resetForm();
      await loadRecords();
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        await refresh();
        return;
      }
      if (err instanceof ApiError && err.status === 409) {
        onToast?.('Someone or another tab updated this file first. Refresh and try again.', 'error');
        await loadRecords();
        return;
      }
      if (err instanceof ApiError && err.code === 'RECORD_VALIDATION') {
        setFieldErrors({ form: err.message });
      } else {
        onToast?.(err.message || 'Record could not be saved. Please try again.', 'error');
      }
    } finally {
      setSaving(false);
    }
  };

  const confirmDelete = async () => {
    if (!recordPendingDelete || deletingId) return;
    const record = recordPendingDelete;
    setDeletingId(record.id);
    setDeleteError(null);
    try {
      await api(`/api/records/${encodeURIComponent(record.id)}`, { method: 'DELETE' });
      onToast?.('Record deleted successfully.');
      setRecordPendingDelete(null);
      await loadRecords();
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        await refresh();
        return;
      }
      setDeleteError(err.message || 'Record could not be deleted. Please try again.');
    } finally {
      setDeletingId(null);
    }
  };

  const isBusy = status === 'loading';

  return (
    <section
      aria-labelledby="records-title"
      className="mt-6 rounded-2xl border border-line bg-white p-6 shadow-[0_1px_2px_rgba(16,24,40,0.05)]"
    >
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="flex items-center gap-3">
            <h2 id="records-title" className="text-base font-semibold tracking-tight text-ink">
              My Saved Records
            </h2>
            {status === 'ready' && (
              <span className="inline-flex min-w-6 items-center justify-center rounded-full border border-line bg-canvas px-2 py-0.5 text-[11px] font-semibold text-ink-soft">
                {records.length}
              </span>
            )}
          </div>
          <p className="mt-1 text-xs leading-5 text-ink-soft">
            Records are stored privately in your Google Drive App Data Folder.
          </p>
        </div>
        <button
          type="button"
          onClick={openCreateForm}
          disabled={saving}
          className="inline-flex items-center justify-center gap-2 rounded-lg bg-ink px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-black focus-visible:outline-2 disabled:opacity-60"
        >
          <svg viewBox="0 0 20 20" fill="none" className="h-4 w-4" aria-hidden="true">
            <path d="M10 4.5v11M4.5 10h11" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
          </svg>
          Add New Record
        </button>
      </div>

      {formOpen && (
        <form
          onSubmit={handleSubmit}
          className="mt-5 rounded-2xl border border-line bg-canvas p-5"
          noValidate
        >
          <div className="flex items-center justify-between gap-4 border-b border-line pb-4">
            <h3 className="text-sm font-semibold text-ink">
              {editingId ? 'Edit Record' : 'Add New Record'}
            </h3>
            <span className="text-[10px] font-semibold uppercase tracking-[0.16em] text-neutral-400">
              records.json
            </span>
          </div>

          {fieldErrors.form && (
            <p role="alert" className="mt-4 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
              {fieldErrors.form}
            </p>
          )}

          <div className="mt-5 grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="fullName" className="text-xs font-semibold text-ink">
                Full Name <span className="text-red-600">*</span>
              </label>
              <input
                id="fullName"
                type="text"
                autoComplete="name"
                value={form.fullName}
                maxLength={LIMITS.fullName}
                onChange={(event) => updateField('fullName', event.target.value)}
                aria-invalid={Boolean(fieldErrors.fullName)}
                aria-describedby={fieldErrors.fullName ? 'fullName-error' : undefined}
                className="mt-1.5 w-full rounded-lg border border-line bg-white px-3 py-2.5 text-sm text-ink focus:border-neutral-400 focus:outline-none"
              />
              <FieldError id="fullName-error" message={fieldErrors.fullName} />
            </div>

            <div>
              <label htmlFor="email" className="text-xs font-semibold text-ink">
                Email Address <span className="text-red-600">*</span>
              </label>
              <input
                id="email"
                type="email"
                autoComplete="email"
                value={form.email}
                maxLength={LIMITS.email}
                onChange={(event) => updateField('email', event.target.value)}
                aria-invalid={Boolean(fieldErrors.email)}
                aria-describedby={fieldErrors.email ? 'email-error' : undefined}
                className="mt-1.5 w-full rounded-lg border border-line bg-white px-3 py-2.5 text-sm text-ink focus:border-neutral-400 focus:outline-none"
              />
              <FieldError id="email-error" message={fieldErrors.email} />
            </div>

            <div>
              <label htmlFor="mobile" className="text-xs font-semibold text-ink">
                Mobile Number <span className="text-red-600">*</span>
              </label>
              <input
                id="mobile"
                type="tel"
                autoComplete="tel"
                inputMode="tel"
                value={form.mobile}
                maxLength={LIMITS.mobile}
                onChange={(event) => updateField('mobile', event.target.value)}
                aria-invalid={Boolean(fieldErrors.mobile)}
                aria-describedby={fieldErrors.mobile ? 'mobile-error' : undefined}
                className="mt-1.5 w-full rounded-lg border border-line bg-white px-3 py-2.5 text-sm text-ink focus:border-neutral-400 focus:outline-none"
              />
              <FieldError id="mobile-error" message={fieldErrors.mobile} />
            </div>

            <div>
              <label htmlFor="company" className="text-xs font-semibold text-ink">
                Company Name
              </label>
              <input
                id="company"
                type="text"
                autoComplete="organization"
                value={form.company}
                maxLength={LIMITS.company}
                onChange={(event) => updateField('company', event.target.value)}
                aria-invalid={Boolean(fieldErrors.company)}
                aria-describedby={fieldErrors.company ? 'company-error' : undefined}
                className="mt-1.5 w-full rounded-lg border border-line bg-white px-3 py-2.5 text-sm text-ink focus:border-neutral-400 focus:outline-none"
              />
              <FieldError id="company-error" message={fieldErrors.company} />
            </div>

            <div className="sm:col-span-2">
              <label htmlFor="notes" className="text-xs font-semibold text-ink">
                Message / Notes
              </label>
              <textarea
                id="notes"
                rows={3}
                value={form.notes}
                maxLength={LIMITS.notes}
                onChange={(event) => updateField('notes', event.target.value)}
                aria-invalid={Boolean(fieldErrors.notes)}
                aria-describedby={fieldErrors.notes ? 'notes-error' : undefined}
                className="mt-1.5 w-full resize-y rounded-lg border border-line bg-white px-3 py-2.5 text-sm leading-6 text-ink focus:border-neutral-400 focus:outline-none"
              />
              <div className="mt-1 flex items-start justify-between gap-4">
                <FieldError id="notes-error" message={fieldErrors.notes} />
                <span className="ml-auto text-[10px] tabular-nums text-neutral-400">
                  {form.notes.length} / {LIMITS.notes}
                </span>
              </div>
            </div>
          </div>

          <div className="mt-5 flex flex-col-reverse gap-2 border-t border-line pt-4 sm:flex-row sm:justify-end">
            <button
              type="button"
              onClick={closeForm}
              disabled={saving}
              className="rounded-lg border border-line-strong bg-white px-4 py-2.5 text-sm font-medium text-ink transition hover:bg-neutral-50 disabled:opacity-60"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center justify-center gap-2 rounded-lg bg-ink px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-black disabled:cursor-not-allowed disabled:opacity-70"
            >
              {saving && <Spinner className="h-4 w-4" label="Saving record" />}
              {saving ? 'Saving…' : editingId ? 'Save Changes' : 'Save Record'}
            </button>
          </div>
        </form>
      )}

      <div className="mt-5">
        {isBusy && (
          <div className="space-y-3" aria-busy="true" aria-label="Loading saved records">
            {[0, 1].map((item) => (
              <div key={item} className="h-28 animate-pulse rounded-xl border border-line bg-canvas" />
            ))}
          </div>
        )}

        {status === 'error' && (
          <div role="alert" className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm leading-6 text-red-800">
            <p>{error}</p>
            <button
              type="button"
              onClick={loadRecords}
              className="mt-2 font-semibold underline underline-offset-2 hover:text-red-900"
            >
              Try again
            </button>
          </div>
        )}

        {status === 'ready' && records.length === 0 && !formOpen && (
          <div className="rounded-2xl border border-dashed border-line-strong bg-canvas px-6 py-10 text-center">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-white text-ink-soft shadow-sm">
              <svg viewBox="0 0 24 24" fill="none" className="h-6 w-6" aria-hidden="true">
                <path d="M6 3.5h9l3 3V20a1.5 1.5 0 0 1-1.5 1.5h-10A1.5 1.5 0 0 1 5 20V5A1.5 1.5 0 0 1 6.5 3.5Z" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" />
                <path d="M9 9h6M9 13h6M9 17h4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
              </svg>
            </div>
            <h3 className="mt-4 text-sm font-semibold text-ink">No records yet</h3>
            <p className="mx-auto mt-1 max-w-sm text-xs leading-5 text-ink-soft">
              Add your first record. It will be written to records.json in your Google Drive App Data Folder.
            </p>
            <button
              type="button"
              onClick={openCreateForm}
              className="mt-5 rounded-lg border border-line-strong bg-white px-4 py-2 text-xs font-semibold text-ink transition hover:bg-neutral-50"
            >
              Add New Record
            </button>
          </div>
        )}

        {status === 'ready' && records.length > 0 && (
          <div className="space-y-3">
            {records.map((record) => (
              <RecordCard
                key={record.id}
                record={record}
                onEdit={openEditForm}
                onDelete={(selected) => {
                  setDeleteError(null);
                  setRecordPendingDelete(selected);
                }}
                deleting={deletingId === record.id}
              />
            ))}
          </div>
        )}
      </div>

      <ConfirmModal
        open={Boolean(recordPendingDelete)}
        title="Delete this record?"
        description={
          recordPendingDelete ? (
            <span>
              This will permanently remove <strong>{recordPendingDelete.fullName}</strong> from
              records.json in your Google Drive App Data Folder.
            </span>
          ) : null
        }
        confirmLabel="Delete record"
        cancelLabel="Keep record"
        danger
        busy={Boolean(deletingId)}
        error={deleteError}
        onConfirm={confirmDelete}
        onCancel={() => {
          if (!deletingId) setRecordPendingDelete(null);
        }}
      />
    </section>
  );
}
