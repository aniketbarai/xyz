import { createApp } from './app.js';
import { env } from './config/env.js';
import { isOAuthConfigured } from './services/oauth.service.js';

const app = createApp();

const server = app.listen(env.PORT, '0.0.0.0', () => {
  console.log(`MyCloud backend listening on http://0.0.0.0:${env.PORT} (${env.NODE_ENV})`);
  if (!isOAuthConfigured()) {
    console.warn(
      '[mycloud] Google OAuth is not configured yet. Set GOOGLE_CLIENT_ID, ' +
        'GOOGLE_CLIENT_SECRET and SESSION_SECRET in .env — sign-in is disabled until then.',
    );
  }
});

function shutdown(signal) {
  console.log(`Received ${signal}, shutting down gracefully…`);
  server.close(() => process.exit(0));
  // Force-exit if connections linger.
  setTimeout(() => process.exit(1), 10_000).unref();
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
