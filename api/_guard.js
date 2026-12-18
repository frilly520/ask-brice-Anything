// Shared abuse guard for Ask Brice API endpoints.
// Personal-use design (Dec 18, 2026): no login required — Brice uses the
// app signed-out — so instead: same-origin check (browser sends Origin on
// POST fetch; cross-site callers and bare scripts get refused), per-IP
// rate limit (in-memory, resets per serverless instance — imperfect but
// free), and payload caps enforced by each endpoint.

const buckets = new Map(); // ip+route -> [timestamps]

export function guard(req, res, { route, limit, windowMs }) {
  const host = req.headers.host || "";
  const origin = req.headers.origin || "";
  const referer = req.headers.referer || "";
  let sameOrigin = false;
  for (const candidate of [origin, referer]) {
    if (!candidate) continue;
    try {
      if (new URL(candidate).host === host) sameOrigin = true;
    } catch { /* malformed header: not same-origin */ }
  }
  // Local dev convenience.
  if (/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host)) sameOrigin = true;
  if (!sameOrigin) {
    res.status(403).json({ error: { message: "Forbidden: same-origin requests only." } });
    return false;
  }

  const ip = (req.headers["x-forwarded-for"] || "").split(",")[0].trim()
    || req.socket?.remoteAddress || "unknown";
  const key = route + ":" + ip;
  const now = Date.now();
  const hits = (buckets.get(key) || []).filter((t) => now - t < windowMs);
  if (hits.length >= limit) {
    res.setHeader("Retry-After", String(Math.ceil(windowMs / 1000)));
    res.status(429).json({ error: { message: "Slow down — too many requests. Try again in a minute." } });
    return false;
  }
  hits.push(now);
  buckets.set(key, hits);
  if (buckets.size > 5000) buckets.clear(); // crude memory bound
  return true;
}
