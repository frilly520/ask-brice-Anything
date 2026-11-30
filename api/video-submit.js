// =====================================================
// ASK BRICE - BRICE MAKES IT TALK: VIDEO SUBMIT
// POST /api/video-submit
// Body (JSON): { photoDataUrl, photoName, prompt, frames,
//   seed, negativePrompt, speechText, voice, width, height }
// The browser cannot reliably reach the free Colab tunnel
// directly (Cloudflare 403 from datacenter IPs, CORS), so
// this Vercel function does the Gradio calls server-side:
//   1. read the backend URL from the deployed video-url.json
//   2. POST the photo to {backend}/gradio_api/upload
//   3. discover the Photo-to-Video endpoint from
//      {backend}/gradio_api/info (falls back to fn_index 0)
//   4. POST {backend}/gradio_api/queue/join
// The job is long (5-30+ min). This function only queues it
// and returns { sessionHash, eventId }; the browser polls
// /api/video-status. No submission is faked: any failure
// from the backend is returned as an error.
//
// Gradio API shape - VERIFIED LIVE 2026-11-30 from the
// tunnel's own /gradio_api/info (via Vercel; this browser's
// datacenter IP is blocked by Cloudflare on / and
// /gradio_api/info). The Photo to Video function takes
// NINE inputs, in this exact order:
//   1. photo file ("Upload your photo")
//   2. prompt ("Describe what happens in the video")
//   3. speech text ("What should be said (optional - leave
//      blank for silent video)")
//   4. voice (Dropdown, Bark presets)
//   5. negative prompt
//   6. seed ("Seed (0 = random each run)")
//   7. width (Number)
//   8. height (Number)
//   9. frames ("Frames (81 frames = about 5 seconds at
//      16 fps)")
// An earlier 7-parameter order (photo, prompt, frames,
// seed, negative, speech, voice) put the wrong values in
// the wrong slots and left width/height/frames missing -
// jobs queued but never ran. Width/height default to
// 512x512 (square, matching the app's logo photo).
// The info endpoint in this Gradio version carries no
// api_name, name or fn_index on its endpoints, so the
// Photo endpoint is found by its "Upload your photo"
// input label and its fn_index is its position in the
// endpoint list (Photo to Video first, Sing second).
// Upload reply (verified live 2026-11-30): this tunnel's
// /gradio_api/upload returns an array of plain path
// strings, e.g. ["/tmp/gradio/<hash>/brain-logo.png"].
// Parsing is shape-tolerant for other Gradio versions too
// (file objects, { files: [...] }, single object/string).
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
  } catch (e) { /* fall through to the error below */ }
  return null;
}

function readJsonBody(req) {
  if (req.body && typeof req.body === "object") return req.body;
  try { return JSON.parse(typeof req.body === "string" ? req.body : "{}"); }
  catch (e) { return {}; }
}

export default async function handler(req, res) {
  if (req.method !== "POST") {
    return res.status(405).json({ error: { message: "Method not allowed" } });
  }
  try {
    const body = readJsonBody(req);
    const prompt = String(body.prompt || "").trim();
    const photoDataUrl = String(body.photoDataUrl || "");
    if (!photoDataUrl.startsWith("data:image/")) {
      return res.status(400).json({ error: { message: "A photo image is required." } });
    }
    if (!prompt) {
      return res.status(400).json({ error: { message: "A prompt is required." } });
    }
    const frames = Math.max(1, Math.min(161, parseInt(body.frames, 10) || 81));
    const seed = parseInt(body.seed, 10);
    const negativePrompt = String(body.negativePrompt || "");
    const speechText = String(body.speechText || "");
    const voice = String(body.voice || "v2/en_speaker_9");
    const width = Math.max(64, Math.min(2048, parseInt(body.width, 10) || 512));
    const height = Math.max(64, Math.min(2048, parseInt(body.height, 10) || 512));
    const photoName = String(body.photoName || "photo.jpg").replace(/[^A-Za-z0-9._-]/g, "_");

    const backend = await getBackendUrl();
    if (!backend) {
      return res.status(502).json({ error: { message: "Video backend is down right now - tell Lux \"relaunch\" and try again after. No job was submitted." }, down: true });
    }

    // 1. Upload the photo to Gradio.
    const match = photoDataUrl.match(/^data:([^;]+);base64,(.+)$/);
    if (!match) return res.status(400).json({ error: { message: "Photo could not be read." } });
    const bytes = Buffer.from(match[2], "base64");
    const form = new FormData();
    form.append("files", new Blob([bytes], { type: match[1] }), photoName);
    let up;
    try {
      up = await fetchWithTimeout(backend + "/gradio_api/upload", { method: "POST", body: form }, 30000);
    } catch (e) {
      return res.status(502).json({ error: { message: "Video backend is unreachable right now - tell Lux \"relaunch\" and try again after. No job was submitted." }, down: true, detail: String(e && e.message || e) });
    }
    const upText = await up.text();
    if (!up.ok) {
      return res.status(502).json({ error: { message: "Video backend refused the photo upload (HTTP " + up.status + "). The backend may be down or blocking this connection - tell Lux \"relaunch\". No job was submitted." }, down: up.status === 403, backendStatus: up.status, detail: upText.slice(0, 300) });
    }
    let uploaded = null;
    try { uploaded = JSON.parse(upText); } catch (e) { uploaded = null; }
    let fileEntry = null;
    if (Array.isArray(uploaded)) fileEntry = uploaded[0] || null;
    else if (uploaded && Array.isArray(uploaded.files)) fileEntry = uploaded.files[0] || null;
    else if (uploaded && typeof uploaded === "object" && uploaded.path) fileEntry = uploaded;
    else if (typeof uploaded === "string" && uploaded) fileEntry = uploaded;
    if (typeof fileEntry === "string") fileEntry = { path: fileEntry };
    if (!fileEntry || !fileEntry.path) {
      return res.status(502).json({ error: { message: "Video backend upload gave an unexpected reply (" + upText.slice(0, 200) + "). No job was submitted." }, detail: upText.slice(0, 300) });
    }
    const fileData = { path: fileEntry.path, meta: { _type: "gradio.FileData" } };
    if (fileEntry.url) fileData.url = fileEntry.url;
    if (fileEntry.orig_name) fileData.orig_name = fileEntry.orig_name;

    // 2. Discover the Photo-to-Video endpoint (fn_index)
    // from /gradio_api/info. This Gradio version's info
    // carries no api_name/name/fn_index, so find the
    // endpoint whose inputs include "Upload your photo"
    // and use its position in the endpoint list.
    let fnIndex = 0;
    let endpointName = "photo-to-video";
    try {
      const infoRes = await fetchWithTimeout(backend + "/gradio_api/info", {}, 9000);
      if (infoRes.ok) {
        const info = await infoRes.json();
        const eps = info && info.named_endpoints ? Object.values(info.named_endpoints) : [];
        let pickIdx = eps.findIndex((e) => Array.isArray(e.parameters) && e.parameters.some((p) => /upload your photo/i.test(String((p && p.label) || ""))));
        if (pickIdx < 0 && eps.length) pickIdx = 0;
        if (pickIdx >= 0) fnIndex = pickIdx;
      }
    } catch (e) { /* keep fn_index 0 */ }

    // 3. Queue the generate call, in the verified order:
    // photo, prompt, speech, voice, negative prompt, seed,
    // width, height, frames.
    const sessionHash = Math.random().toString(36).slice(2) + Date.now().toString(36);
    const data = [fileData, prompt, speechText, voice, negativePrompt, Number.isFinite(seed) ? seed : 42, width, height, frames];
    let join;
    try {
      join = await fetchWithTimeout(backend + "/gradio_api/queue/join", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ data, event_data: null, fn_index: fnIndex, session_hash: sessionHash })
      }, 30000);
    } catch (e) {
      return res.status(502).json({ error: { message: "Video backend is unreachable right now - tell Lux \"relaunch\" and try again after. No job was submitted." }, down: true, detail: String(e && e.message || e) });
    }
    const joinText = await join.text();
    if (!join.ok) {
      return res.status(502).json({ error: { message: "Video backend refused the job (HTTP " + join.status + "). Tell Lux \"relaunch\" and try again. No job was submitted." }, down: join.status === 403, backendStatus: join.status, detail: joinText.slice(0, 300) });
    }
    let joinJson = {};
    try { joinJson = JSON.parse(joinText); } catch (e) { /* ignore */ }
    return res.status(200).json({
      ok: true,
      sessionHash,
      eventId: joinJson.event_id || null,
      fnIndex,
      endpoint: endpointName,
      backend
    });
  } catch (e) {
    return res.status(500).json({ error: { message: "Video submit failed: " + String(e && e.message || e) } });
  }
}
