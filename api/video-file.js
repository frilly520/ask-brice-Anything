// =====================================================
// ASK BRICE - BRICE MAKES IT TALK: VIDEO FILE
// GET /api/video-file?path=<gradio file path>
//   Streams a finished video back from the Gradio backend
//   ({backend}/gradio_api/file=<path>) so the browser never
//   has to call the tunnel directly (Cloudflare 403 / CORS).
//   Also used as the download link. The path must be a
//   Gradio output file path (e.g. /tmp/gradio/.../video.mp4);
//   absolute URLs and ".." are rejected.
// =====================================================

async function getBackendUrl() {
  if (process.env.VIDEO_BACKEND_URL) return process.env.VIDEO_BACKEND_URL.replace(/\/$/, "");
  try {
    const r = await fetch("https://ask-brice-anything.vercel.app/video-url.json", { cache: "no-store" });
    if (r.ok) {
      const cfg = await r.json();
      if (cfg && cfg.url) return String(cfg.url).replace(/\/$/, "");
    }
  } catch (e) { /* fall through */ }
  return null;
}

export default async function handler(req, res) {
  if (req.method !== "GET") {
    return res.status(405).json({ error: { message: "Method not allowed" } });
  }
  const rawPath = String((req.query && req.query.path) || "");
  const rawUrl = String((req.query && req.query.url) || "");
  let path = rawPath;
  if (!path && rawUrl.indexOf("file=") >= 0) {
    try { path = decodeURIComponent(rawUrl.split("file=")[1]); } catch (e) { path = ""; }
  }
  if (!path || path.indexOf("..") >= 0 || path.indexOf("://") >= 0 || !path.startsWith("/")) {
    return res.status(400).json({ error: { message: "A valid video file path is required." } });
  }
  const backend = await getBackendUrl();
  if (!backend) {
    return res.status(502).json({ error: { message: "Video backend is down right now - tell Lux \"relaunch\"." } });
  }
  try {
    const r = await fetch(backend + "/gradio_api/file=" + path);
    if (!r.ok) {
      return res.status(502).json({ error: { message: "Video file could not be fetched from the backend (HTTP " + r.status + ")." }, backendStatus: r.status });
    }
    const buf = Buffer.from(await r.arrayBuffer());
    const name = path.split("/").pop() || "brice-makes-it-talk.mp4";
    res.setHeader("Content-Type", r.headers.get("content-type") || "video/mp4");
    res.setHeader("Content-Length", String(buf.length));
    res.setHeader("Content-Disposition", 'attachment; filename="' + name.replace(/"/g, "") + '"');
    res.setHeader("Cache-Control", "private, max-age=3600");
    return res.status(200).send(buf);
  } catch (e) {
    return res.status(502).json({ error: { message: "Video backend is unreachable right now - tell Lux \"relaunch\"." } });
  }
}
