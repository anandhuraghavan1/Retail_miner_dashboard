// Small fixed-window rate limiter. In-memory, so on Vercel it limits per warm instance:
// a best-effort guard against brute force, not a global quota.
export function rateLimit({ windowMs = 60_000, max = 60, keyPrefix = "rl" } = {}) {
  const hits = new Map();
  return (req, res, next) => {
    const now = Date.now();
    const key = `${keyPrefix}:${req.ip}`;
    let entry = hits.get(key);
    if (!entry || now > entry.resetAt) {
      entry = { count: 0, resetAt: now + windowMs };
      hits.set(key, entry);
    }
    entry.count += 1;
    if (hits.size > 10_000) {
      for (const [k, v] of hits) if (now > v.resetAt) hits.delete(k);
    }
    if (entry.count > max) {
      res.setHeader("Retry-After", Math.ceil((entry.resetAt - now) / 1000));
      return res.status(429).json({ error: "Too many requests. Please try again shortly." });
    }
    next();
  };
}
