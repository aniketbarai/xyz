import { useEffect, useState } from 'react';
import { Navigate, useSearchParams, Link } from 'react-router-dom';
import Logo from '../components/Logo.jsx';
import GoogleIcon from '../components/GoogleIcon.jsx';
import Spinner from '../components/Spinner.jsx';
import { useAuth } from '../context/AuthContext.jsx';
import { friendlyAuthError } from '../lib/api.js';

function CheckIcon({ className = 'h-4 w-4' }) {
  return (
    <svg viewBox="0 0 20 20" fill="currentColor" className={className} aria-hidden="true">
      <path
        fillRule="evenodd"
        d="M16.704 5.29a1 1 0 0 1 .006 1.414l-7.5 7.56a1 1 0 0 1-1.42.006L3.29 9.77a1 1 0 1 1 1.42-1.408l3.8 3.83 6.788-6.84a1 1 0 0 1 1.406-.062Z"
        clipRule="evenodd"
      />
    </svg>
  );
}

/** Static, pure-CSS preview of the dashboard — shown beside the sign-in panel. */
function PreviewPanel() {
  return (
    <div className="relative hidden w-[46%] flex-col justify-between overflow-hidden border-l border-line bg-[#f4f4f3] p-10 lg:flex">
      <div className="flex items-center gap-2 text-xs font-medium uppercase tracking-[0.18em] text-neutral-500">
        <span className="inline-block h-1.5 w-1.5 rounded-full bg-emerald-500" />
        Live preview
      </div>

      <div className="rounded-2xl border border-line bg-white p-6 shadow-[0_24px_60px_-30px_rgba(0,0,0,0.35)]">
        <div className="flex items-center gap-4 border-b border-line pb-5">
          <div className="flex h-14 w-14 items-center justify-center rounded-full bg-neutral-900 text-lg font-semibold text-white">
            A
          </div>
          <div className="min-w-0">
            <div className="h-3.5 w-36 rounded bg-neutral-900/90" />
            <div className="mt-2 h-2.5 w-44 rounded bg-neutral-300" />
          </div>
        </div>
        <div className="space-y-3.5 pt-5 text-xs text-neutral-500">
          {[
            ['Authentication', 'Connected'],
            ['Storage', 'Google Drive'],
            ['Scope', 'App Data Folder only'],
          ].map(([label, value]) => (
            <div key={label} className="flex items-center justify-between gap-6">
              <span>{label}</span>
              <span className="inline-flex items-center gap-1.5 font-medium text-neutral-800">
                <span className="inline-block h-1.5 w-1.5 rounded-full bg-emerald-500" />
                {value}
              </span>
            </div>
          ))}
        </div>
      </div>

      <figure>
        <blockquote className="text-[15px] leading-7 text-neutral-700">
          “MyCloud never sees your files. Everything lives in a private folder that only
          MyCloud can access inside your own Google Drive.”
        </blockquote>
        <figcaption className="mt-3 text-xs font-medium uppercase tracking-[0.14em] text-neutral-400">
          App Data Folder · OAuth 2.0 · PKCE
        </figcaption>
      </figure>
    </div>
  );
}

export default function Login() {
  const { status, sessionError } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const [busy, setBusy] = useState(false);
  const [fatal, setFatal] = useState(null);
  // Capture the OAuth outcome once, then clean the URL so refreshes stay tidy.
  const [oauthError] = useState(() => searchParams.get('error'));
  const [disconnected] = useState(() => searchParams.get('disconnected') === '1');

  const banner = oauthError
    ? friendlyAuthError(oauthError)
    : disconnected
      ? friendlyAuthError('disconnected')
      : sessionError;

  useEffect(() => {
    if (searchParams.get('error') || searchParams.get('disconnected')) {
      const next = new URLSearchParams(searchParams);
      next.delete('error');
      next.delete('disconnected');
      setSearchParams(next, { replace: true });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (status === 'authenticated') {
    return <Navigate to="/dashboard" replace />;
  }

  const startSignIn = async () => {
    setFatal(null);
    setBusy(true);
    try {
      // Confirm the backend is reachable before handing the browser to Google.
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 4000);
      const health = await fetch('/api/health', {
        credentials: 'include',
        signal: controller.signal,
      }).then((res) => res.json());
      clearTimeout(timeout);

      if (!health?.ok) throw new Error('backend-unavailable');
      if (!health?.configured) {
        setBusy(false);
        setFatal(friendlyAuthError('auth_not_configured'));
        return;
      }
      window.location.assign('/api/auth/google');
    } catch {
      setBusy(false);
      setFatal(
        'The MyCloud server is unreachable. Start the backend (npm run dev) and try again.',
      );
    }
  };

  return (
    <div className="flex min-h-screen flex-col bg-surface lg:flex-row">
      {/* Left panel — brand + sign-in */}
      <div className="flex flex-1 flex-col px-6 sm:px-10 lg:px-16">
        <header className="flex items-center justify-between py-6">
          <Link to="/" className="flex items-center gap-2.5" aria-label="MyCloud home">
            <Logo size={30} />
            <span className="text-[17px] font-semibold tracking-tight text-ink">MyCloud</span>
          </Link>
          <a
            href="https://support.google.com/accounts/troubleshooter/6357590"
            target="_blank"
            rel="noreferrer"
            className="text-xs font-medium text-ink-soft underline-offset-4 transition hover:text-ink hover:underline"
          >
            Need help?
          </a>
        </header>

        <main className="flex flex-1 items-center py-10">
          <div className="w-full max-w-md">
            <h1 className="text-4xl font-semibold leading-[1.12] tracking-tight text-ink sm:text-5xl">
              Your data.
              <br />
              Your Google&nbsp;Drive.
            </h1>
            <p className="mt-5 text-lg leading-7 text-ink-soft">
              A personal storage space powered by your Google account.
            </p>

            {banner && (
              <div
                role="alert"
                className="mt-6 flex items-start gap-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm leading-6 text-amber-900"
              >
                <svg viewBox="0 0 20 20" fill="currentColor" className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true">
                  <path
                    fillRule="evenodd"
                    d="M8.257 3.099c.765-1.36 2.722-1.36 3.486 0l6.58 11.704c.75 1.334-.213 2.985-1.742 2.985H3.42c-1.53 0-2.493-1.65-1.743-2.985l6.58-11.704ZM11 13a1 1 0 1 1-2 0 1 1 0 0 1 2 0Zm-1-8a1 1 0 0 0-.993.883L9 6v4a1 1 0 1 0 2 0V6a1 1 0 0 0-1-1Z"
                    clipRule="evenodd"
                  />
                </svg>
                <span>{banner}</span>
              </div>
            )}

            {fatal && (
              <div
                role="alert"
                className="mt-6 flex items-start gap-3 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm leading-6 text-red-800"
              >
                <span>{fatal}</span>
              </div>
            )}

            <button
              type="button"
              onClick={startSignIn}
              disabled={busy || status === 'loading'}
              className="mt-8 inline-flex h-13 w-full items-center justify-center gap-3 rounded-xl border border-line-strong bg-white px-5 py-4 text-[15px] font-medium text-ink shadow-[0_1px_2px_rgba(16,24,40,0.06),0_1px_3px_rgba(16,24,40,0.1)] transition hover:border-neutral-400 hover:bg-neutral-50 focus-visible:outline-2 disabled:cursor-not-allowed disabled:opacity-70 sm:w-auto sm:min-w-[320px]"
              aria-live="polite"
            >
              {busy ? (
                <>
                  <Spinner className="h-5 w-5 text-ink" label="Redirecting to Google" />
                  Redirecting to Google…
                </>
              ) : (
                <>
                  <GoogleIcon className="h-5 w-5" />
                  Continue with Google
                </>
              )}
            </button>

            <ul className="mt-8 space-y-2.5 text-sm text-ink-soft">
              {[
                'Only your private App Data Folder is used',
                'No passwords are ever stored or seen',
                'Disconnect anytime — your Drive files stay yours',
              ].map((item) => (
                <li key={item} className="flex items-center gap-2.5">
                  <span className="flex h-5 w-5 items-center justify-center rounded-full bg-emerald-100 text-emerald-700">
                    <CheckIcon className="h-3.5 w-3.5" />
                  </span>
                  {item}
                </li>
              ))}
            </ul>
          </div>
        </main>

        <footer className="flex flex-col gap-2 border-t border-line py-5 text-xs text-neutral-500 sm:flex-row sm:items-center sm:justify-between">
          <span>© {new Date().getFullYear()} MyCloud</span>
          <span className="max-w-xs leading-5">
            MyCloud requests only the <code className="text-neutral-700">drive.appdata</code> scope.
          </span>
        </footer>
      </div>

      <PreviewPanel />
    </div>
  );
}
