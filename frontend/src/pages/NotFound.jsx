import { Link } from 'react-router-dom';
import Logo from '../components/Logo.jsx';

export default function NotFound() {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-canvas px-6 text-center">
      <Logo size={40} />
      <h1 className="mt-6 text-2xl font-semibold tracking-tight text-ink">Page not found</h1>
      <p className="mt-2 text-sm text-ink-soft">The page you are looking for doesn’t exist.</p>
      <Link
        to="/"
        className="mt-6 rounded-lg bg-ink px-4 py-2.5 text-sm font-medium text-white transition hover:bg-black"
      >
        Back to MyCloud
      </Link>
    </div>
  );
}
