// =====================================================
// ASK BRICE - BRICE MAKES IT TALK: VIDEO STATUS
// GET /api/video-status?check=1
//   Lightweight backend check. Returns { live: true } when
//   the Gradio /gradio_api/info endpoint answers, or
//   { live: false, reason } when it does not. A 403 means
//   the tunnel is up but blocking this (datacenter) route.
// GET /api/video-status?session_hash=...&event_id=...
//   Short poll of the Gradio queue SSE stream
//   ({backend}/gradio_api/queue/data?session_hash=...)
//   for up to ~9s, returning the latest job state:
//   { status: "queued"|"processing"|"complete"|"error",
//     videoPath, videoUrl, eventId, message }
//   The browser polls this every 10s until the render
//   finishes (5-30+ min) - never one long request.
//   videoPath is the Gradio file path; the browser fetches
//   it through /api/video-file, never directly.
// =====================================================

async function fetchWithTimeout(url, options, ms) {
  const c = new AbortController();
  const t = setTimeout(() => c.abort(), ms || 9000);
  try { return await fetch(url, { ...options, signal: c.signal }); }
  finally { clearTimeout(t); }
}

async function getBackendUrl() {
  if (process.env.VIDEO_BACKEND_URL) return process.env.VIDEO_BACKEND_URL.replace(/\/$/, "");
  try {
    const r = await fetchWithTimeout("https://ask-brice-anything.vercel.app/video-url.json", { cache: "no-store" }, 8000);
    if (r.ok) {
      const cfg = await r.json();
      if (cfg && cfg.url) return String(cfg.url).replace(/\/$/, "");
    }
  } catch (e) { /* fall through */ }
  return null;
}

function filePathOf(out) {
  if (!out) return null;
  if (typeof out === "string") return out;
  if (out.path) return out.path;
  if (out.url && out.url.indexOf("file=") >= 0) return decodeURIComponent(out.url.split("file=")[1]);
  return null;
}

export default async function handler(req, res) {
  if (req.method !== "GET") {
    return res.status(405).json({ error: { message: "Method not allowed" } });
  }
  const backend = await getBackendUrl();
  if (!backend) {
    return res.status(200).json({ live: false, status: "down", reason: "no-url", message: "Video backend is down right now - tell Lux \"relaunch\" and try again after." });
  }
  const check = req.query && (req.query.check === "1" || req.query.check === "true");
  if (check) {
    try {
      const r = await fetchWithTimeout(backend + "/gradio_api/info", {}, 9000);
      if (r.ok) return res.status(200).json({ live: true, status: "live", backend });
      if (r.status === 403) {
        return res.status(200).json({ live: false, status: "blocked", reason: "blocked", backendStatus: 403, message: "The video backend is blocking this connection right now. Tell Lux \"relaunch\" or open the video tool directly." });
      }
      return res.status(200).json({ live: false, status: "down", reason: "http-" + r.status, backendStatus: r.status, message: "Video backend is down right now - tell Lux \"relaunch\" and try again after." });
    } catch (e) {
      return res.status(200).json({ live: false, status: "down", reason: "unreachable", message: "Video backend is down right now - tell Lux \"relaunch\" and try again after." });
    }
  }
  const sessionHash = String((req.query && req.query.session_hash) || "");
  const eventId = String((req.query && req.query.event_id) || "");
  if (!sessionHash) {
    return res.status(400).json({ error: { message: "session_hash is required." } });
  }
  let latest = { status: "queued" };
  try {
    const r = await fetchWithTimeout(backend + "/gradio_api/queue/data?session_hash=" + encodeURIComponent(sessionHash), { headers: { Accept: "text/event-stream" } }, 9500);
    if (!r.ok) {
      return res.status(200).json({ live: false, status: r.status === 403 ? "blocked" : "down", reason: "http-" + r.status, backendStatus: r.status, message: "Video backend is unreachable right now - tell Lux \"relaunch\"." });
    }
    const text = await r.text();
    const lines = text.split("\n");
    for (const line of lines) {
      if (!line.startsWith("data:")) continue;
      let ev;
      try { ev = JSON.parse(line.slice(5).trim()); } catch (e) { continue; }
      if (!ev || typeof ev !== "object") continue;
      if (ev.msg === "process_starts" || ev.msg === "process_generating") {
        latest = { status: "processing", eventId: ev.event_id || eventId };
      } else if (ev.msg === "process_completed") {
        const out = ev.output && Array.isArray(ev.output.data) ? ev.output.data[0] : null;
        const p = filePathOf(out);
        latest = { status: "complete", eventId: ev.event_id || eventId, videoPath: p, videoUrl: p ? ("/gradio_api/file=" + p) : null, success: ev.success !== false };
      } else if (ev.msg === "error" || ev.success === false) {
        latest = { status: "error", eventId: ev.event_id || eventId, message: String((ev.output && ev.output.error) || ev.error || "The video job failed on the backend.") };
      } else if (ev.msg === "estimation") {
        latest = { status: latest.status === "processing" ? "processing" : "queued", eventId: ev.event_id || eventId, queuePosition: ev.rank, eta: ev.queue_eta };
      }
    }
  } catch (e) {
    latest = { status: latest.status || "queued", eventId };
  }
  return res.status(200).json({ live: true, ...latest });
}
