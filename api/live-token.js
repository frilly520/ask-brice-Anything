// =====================================================
// ASK BRICE - GEMINI LIVE EPHEMERAL TOKEN ENDPOINT
// Mints a short-lived, single-use token for a Gemini Live
// voice session so the real GEMINI_API_KEY never reaches
// the browser. Mirrors the style of api/chat.js.
// =====================================================

import { guard } from "./_guard.js";

const LIVE_MODEL = "gemini-3.8-live";

// All 30 Gemini Live prebuilt voices offered in the Live
// Talk panel. Anything outside this allowlist falls back
// to the default.
const ALLOWED_VOICES = [
  "Zephyr", "Puck", "Charon", "Kore", "Fenrir",
  "Leda", "Orus", "Aoede", "Callirrhoe", "Autonoe",
  "Enceladus", "Iapetus", "Umbriel", "Algieba", "Despina",
  "Erinome", "Algenib", "Rasalgethi", "Laomedeia", "Achernar", "Alnilam",
  "Schedar", "Gacrux", "Pulcherrima", "Achird", "Zubenelgenubi",
  "Vindemiatrix", "Sadachbia", "Sadaltager", "Sulafat"
];
const DEFAULT_VOICE = "Charon";

export default async function handler(req, res) {
  if (req.method !== "POST") {
    return res.status(405).json({
      error: {
        message: "Method not allowed"
      }
    });
  }

  if (!guard(req, res, { route: "live-token", limit: 12, windowMs: 60000 })) return;

  try {
    const { voiceName, customApiKey } = req.body || {};

    // Key order mirrors api/chat.js: the user's own key from
    // Settings first, then the server key from Vercel secrets.
    // If one key is rejected as invalid, the other still gets
    // its chance - a stale saved key must never take Live down.
    const keys = [];
    if (customApiKey) keys.push(customApiKey);
    if (process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY !== customApiKey) {
      keys.push(process.env.GEMINI_API_KEY);
    }

    if (!keys.length) {
      return res.status(401).json({
        error: {
          message: "Missing Gemini API Key. Please provide your API key in settings or AI Studio Secrets."
        }
      });
    }

    const voice = ALLOWED_VOICES.includes(voiceName) ? voiceName : DEFAULT_VOICE;

    const now = Date.now();
    const expireTime = new Date(now + 30 * 60 * 1000).toISOString(); // token usable for 30 min
    const newSessionExpireTime = new Date(now + 60 * 1000).toISOString(); // session must start within 1 min

    // Token creation per the current Gemini API: POST
    // /v1beta/auth_tokens with the API key in the x-goog-api-key
    // header; the response `name` field is the token itself.
    // NOTE: the token is minted WITHOUT liveConnectConstraints.
    // That field is no longer part of the AuthToken resource -
    // sending it makes Google reject the whole request with
    // 'Unknown name "liveConnectConstraints" at auth_token'.
    // An unconstrained token leaves the session config open, so
    // the client locks model, voice and modalities itself in
    // its Live setup message (see live.js).
    // Bound the upstream wait so a stalled Google endpoint
    // returns a clean error instead of hanging the request.
    const looksLikeBadKey = (status, message) =>
      (status === 400 || status === 401 || status === 403) &&
      /api key|API_KEY|permission|invalid/i.test(message || "");

    let lastStatus = 502;
    let lastMessage = "Could not create a Live session token.";

    for (const apiKey of keys) {
      const upstream = new AbortController();
      const upstreamTimer = setTimeout(() => upstream.abort(), 15000);
      let response, data;
      try {
        response = await fetch(
          "https://generativelanguage.googleapis.com/v1beta/auth_tokens",
          {
            method: "POST",
            signal: upstream.signal,
            headers: {
              "Content-Type": "application/json",
              "x-goog-api-key": apiKey
            },
            body: JSON.stringify({
              uses: 1,
              expireTime,
              newSessionExpireTime
            })
          }
        );
        data = await response.json();
      } finally {
        clearTimeout(upstreamTimer);
      }

      if (response.ok && data.name) {
        // Return ONLY the token - never the API key.
        return res.status(200).json({
          token: data.name,
          model: LIVE_MODEL,
          voice,
          expiresAt: expireTime
        });
      }

      lastStatus = response.ok ? 502 : response.status;
      lastMessage = data.error?.message || lastMessage;
      // Bad key and another key is waiting -> try the next one.
      if (!looksLikeBadKey(response.status, data.error?.message)) break;
    }

    return res.status(lastStatus).json({
      error: { message: lastMessage }
    });

  } catch (err) {
    console.error(err);
    return res.status(500).json({
      error: {
        message: err.name === "AbortError"
          ? "Gemini took too long to respond. Try again in a moment."
          : err.message
      }
    });
  }
}
