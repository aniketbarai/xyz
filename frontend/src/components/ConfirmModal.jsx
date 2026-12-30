import { useEffect } from 'react';
import Spinner from './Spinner.jsx';

/** Minimal, accessible confirmation dialog used for destructive actions. */
export default function ConfirmModal({
  open,
  title,
  description,
  confirmLabel = 'Confirm',
  cancelLabel = 'Cancel',
  danger = false,
  busy = false,
  error = null,
  onConfirm,
  onCancel,
}) {
  useEffect(() => {
    if (!open) return undefined;
    const onKey = (event) => {
      if (event.key === 'Escape' && !busy) onCancel();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, busy, onCancel]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center sm:items-center"
      role="dialog"
      aria-modal="true"
      aria-labelledby="confirm-modal-title"
    >
      <div
        className="absolute inset-0 bg-black/40"
        onClick={() => !busy && onCancel()}
        aria-hidden="true"
      />
      <div className="relative m-0 w-full rounded-t-2xl border border-line bg-white p-6 shadow-2xl sm:m-4 sm:max-w-md sm:rounded-2xl">
        <h2 id="confirm-modal-title" className="text-lg font-semibold tracking-tight text-ink">
          {title}
        </h2>
        <div className="mt-2 text-sm leading-6 text-ink-soft">{description}</div>

        {error && (
          <p
            role="alert"
            className="mt-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700"
          >
            {error}
          </p>
        )}

        <div className="mt-6 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <button
            type="button"
            onClick={onCancel}
            disabled={busy}
            className="rounded-lg border border-line-strong bg-white px-4 py-2.5 text-sm font-medium text-ink transition hover:bg-neutral-50 disabled:opacity-60"
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            onClick={onConfirm}
            disabled={busy}
            className={`inline-flex items-center justify-center gap-2 rounded-lg px-4 py-2.5 text-sm font-medium text-white transition disabled:opacity-70 ${
              danger ? 'bg-red-600 hover:bg-red-700' : 'bg-ink hover:bg-black'
            }`}
          >
            {busy && <Spinner className="h-4 w-4" label="Working" />}
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
