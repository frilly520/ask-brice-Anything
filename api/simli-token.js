// =====================================================
// ASK BRICE - SIMLI SESSION TOKEN ENDPOINT
// Creates a Simli session token for real-time lip-synced
// avatar video in Live Talk. The Simli API key stays on
// the server (or arrives per-request from the user's own
// settings field) and never ships in the page source.
// Mirrors the key handling of api/live-token.js.
// =====================================================

import { guard } from "./_guard.js";

const DEFAULT_FACE_ID = "14c60d62-6ebf-424d-b626-1f4f91c33b04"; // Simli's default Trinity-2 face

export default async function handler(req, res) {
  if (req.method !== "POST") {
    return res.status(405).json({ error: { message: "Method not allowed" } });
  }

  if (!guard(req, res, { route: "simli-token", limit: 12, windowMs: 60000 })) return;

  try {
    const { apiKey: userKey, faceId } = req.body || {};

    const keys = [];
    if (userKey) keys.push(userKey);
    if (process.env.SIMLI_API_KEY && process.env.SIMLI_API_KEY !== userKey) {
      keys.push(process.env.SIMLI_API_KEY);
    }
    if (!keys.length) {
      return res.status(401).json({
        error: { message: "Missing Simli API key. Add your free Simli key in the Live Talk panel, or set SIMLI_API_KEY on the server." }
      });
    }

    const face = typeof faceId === "string" && faceId.trim() ? faceId.trim() : DEFAULT_FACE_ID;

    let lastStatus = 502;
    let lastMessage = "Could not create a Simli session.";

    for (const apiKey of keys) {
      const upstream = new AbortController();
      const timer = setTimeout(() => upstream.abort(), 15000);
      try {
        const resp = await fetch("https://api.simli.ai/compose/token", {
          method: "POST",
          signal: upstream.signal,
          headers: {
            "Content-Type": "application/json",
            "x-simli-api-key": apiKey
          },
          body: JSON.stringify({
            faceId: face,
            handleSilence: true,
            maxSessionLength: 600,
            maxIdleTime: 180
          })
        });

        const data = await resp.json().catch(() => null);
        if (!resp.ok || !data || !data.session_token) {
          lastStatus = resp.ok ? 502 : resp.status;
          lastMessage =
            (data && (data.detail || data.message || (data.error && data.error.message))) ||
            `Simli token request failed (${resp.status})`;
          continue;
        }

        return res.status(200).json({ session_token: data.session_token, faceId: face });
      } catch (err) {
        lastStatus = 502;
        lastMessage = err && err.name === "AbortError" ? "Simli request timed out." : (err.message || lastMessage);
      } finally {
        clearTimeout(timer);
      }
    }

    return res.status(lastStatus).json({ error: { message: String(lastMessage) } });
  } catch (err) {
    return res.status(500).json({ error: { message: err.message || "Simli token failed." } });
  }
}
