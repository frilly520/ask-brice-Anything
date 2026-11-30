// =====================================================
// ASK BRICE - BRICE MAKES IT TALK: VIDEO STATUS
// GET /api/video-status?check=1
//   Lightweight backend check. Returns { live: true } when
//   the Gradio /gradio_api/info endpoint answers, or
//   { live: false, reason } when it does not. A 403 means
//   the tunnel is up but blocking this (datacenter) route.
//   When live, it also lists the backend's callable
//   endpoints (api_name, fn_index, and each input's label,
//   component, default value, choices and range) from
//   /gradio_api/info, so the Photo-to-Video function and
//   the exact parameter order the submit proxy must use
//   can be checked against the tool. (Verified 2026-11-30:
//   Photo to Video takes 9 inputs - photo, prompt, speech,
//   voice, negative prompt, seed, width, height, frames -
//   NOT the 7-parameter order first assumed.)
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
//   The SSE stream is read INCREMENTALLY (reader + decoder)
//   so events are kept as they arrive: awaiting the whole
//   response body would discard them when the short poll
//   times out, and completion would never be reported.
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

function applyQueueEvent(ev, eventId, latest) {
  if (!ev || typeof ev !== "object") return latest;
  if (ev.msg === "process_starts" || ev.msg === "process_generating") {
    return { status: "processing", eventId: ev.event_id || eventId, finished: false };
  }
  if (ev.msg === "process_completed") {
    const out = ev.output && Array.isArray(ev.output.data) ? ev.output.data[0] : null;
    const p = filePathOf(out);
    return { status: "complete", eventId: ev.event_id || eventId, videoPath: p, videoUrl: p ? ("/gradio_api/file=" + p) : null, success: ev.success !== false, finished: true };
  }
  if (ev.msg === "error" || ev.success === false) {
    return { status: "error", eventId: ev.event_id || eventId, message: String((ev.output && ev.output.error) || ev.error || "The video job failed on the backend."), finished: true };
  }
  if (ev.msg === "estimation") {
    return { status: latest.status === "processing" ? "processing" : "queued", eventId: ev.event_id || eventId, queuePosition: ev.rank, eta: ev.queue_eta, finished: false };
  }
  return latest;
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
      if (r.ok) {
        let endpoints = [];
        try {
          const info = await r.json();
          const eps = info && info.named_endpoints ? Object.values(info.named_endpoints) : [];
          endpoints = eps.map((e) => ({
            api_name: String((e && e.api_name) || ""),
            name: String((e && e.name) || ""),
            fn_index: typeof e.fn_index === "number" ? e.fn_index : null,
            inputs: Array.isArray(e.parameters) ? e.parameters.map((p) => ({
              label: String((p && p.label) || ""),
              component: String((p && p.component) || ""),
              value: (p && typeof p.value !== "undefined") ? p.value : null,
              choices: (p && Array.isArray(p.choices)) ? p.choices : null,
              minimum: (p && typeof p.minimum !== "undefined") ? p.minimum : null,
              maximum: (p && typeof p.maximum !== "undefined") ? p.maximum : null
            })) : []
          }));
        } catch (e) { /* keep endpoints empty */ }
        return res.status(200).json({ live: true, status: "live", backend, endpoints });
      }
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
  let latest = { status: "queued", finished: false };
  try {
    const r = await fetchWithTimeout(backend + "/gradio_api/queue/data?session_hash=" + encodeURIComponent(sessionHash), { headers: { Accept: "text/event-stream" } }, 9500);
    if (!r.ok) {
      return res.status(200).json({ live: false, status: r.status === 403 ? "blocked" : "down", reason: "http-" + r.status, backendStatus: r.status, message: "Video backend is unreachable right now - tell Lux \"relaunch\"." });
    }
    if (!r.body || typeof r.body.getReader !== "function") {
      const text = await r.text();
      for (const line of text.split("\n")) {
        if (!line.startsWith("data:")) continue;
        try { latest = applyQueueEvent(JSON.parse(line.slice(5).trim()), eventId, latest); } catch (e) { /* ignore */ }
        if (latest.finished) break;
      }
    } else {
      const reader = r.body.getReader();
      const decoder = new TextDecoder();
      let buf = "";
      const deadline = Date.now() + 9000;
      try {
        while (!latest.finished && Date.now() < deadline) {
          let chunk;
          try { chunk = await reader.read(); } catch (e) { break; }
          if (chunk.done) break;
          buf += decoder.decode(chunk.value, { stream: true });
          let nl;
          while ((nl = buf.indexOf("\n")) >= 0) {
            const line = buf.slice(0, nl).trim();
            buf = buf.slice(nl + 1);
            if (!line.startsWith("data:")) continue;
            try { latest = applyQueueEvent(JSON.parse(line.slice(5).trim()), eventId, latest); } catch (e) { /* ignore */ }
            if (latest.finished) break;
          }
        }
      } finally {
        try { await reader.cancel(); } catch (e) { /* ignore */ }
      }
    }
  } catch (e) {
    // A read timeout just means "still waiting" - the job
    // keeps running on the backend; the browser polls again.
    latest = { status: latest.status || "queued", eventId, finished: false };
  }
  const out = { live: true, status: latest.status, eventId: latest.eventId || eventId };
  if (latest.videoPath) out.videoPath = latest.videoPath;
  if (latest.videoUrl) out.videoUrl = latest.videoUrl;
  if (typeof latest.success !== "undefined") out.success = latest.success;
  if (latest.message) out.message = latest.message;
  if (typeof latest.queuePosition !== "undefined") out.queuePosition = latest.queuePosition;
  if (typeof latest.eta !== "undefined") out.eta = latest.eta;
  return res.status(200).json(out);
}
