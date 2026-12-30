// Small in-memory fixed-window rate limiter. Per-process; resets on deploy.
// Protects the auth endpoints from brute force without external dependencies.
// Each limiter instance owns its buckets — a global map would make unrelated
// limiters (auth vs backup) spend each other's allowance for the same IP.

export function rateLimit({ windowMs = 5 * 60 * 1000, max = 60 } = {}) {
  const buckets = new Map();
  return (req, res, next) => {
    const key = req.ip || req.socket?.remoteAddress || 'unknown';
    const now = Date.now();
    let bucket = buckets.get(key);
    if (!bucket || now - bucket.start > windowMs) {
      bucket = { start: now, count: 0 };
      buckets.set(key, bucket);
    }
    bucket.count += 1;
    if (bucket.count > max) {
      return res.status(429).json({
        error: {
          code: 'RATE_LIMITED',
          message: 'Too many requests. Please wait a few minutes and try again.',
        },
      });
    }
    return next();
  };
}
