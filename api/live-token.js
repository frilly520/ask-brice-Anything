// =====================================================
// ASK BRICE - GEMINI LIVE EPHEMERAL TOKEN ENDPOINT
// Mints a short-lived, single-use token for a Gemini Live
// voice session so the real GEMINI_API_KEY never reaches
// the browser. Mirrors the style of api/chat.js.
// =====================================================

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

  try {
    const { voiceName, customApiKey } = req.body || {};
    const apiKey = customApiKey || process.env.GEMINI_API_KEY;

    if (!apiKey) {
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

    // Per official Gemini API docs (Ephemeral tokens):
    // POST /v1beta/auth_tokens with the API key in the
    // x-goog-api-key header. The response `name` field is
    // the token itself. Session constraints (model, audio
    // modality, voice) are locked into the token here;
    // system_instruction cannot be locked server-side, so
    // the client sends it in its Live setup message.
    // Bound the upstream wait so a stalled Google endpoint
    // returns a clean error instead of hanging the request.
    const upstream = new AbortController();
    const upstreamTimer = setTimeout(() => upstream.abort(), 15000);

    const response = await fetch(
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
          newSessionExpireTime,
          liveConnectConstraints: {
            model: `models/${LIVE_MODEL}`,
            config: {
              sessionResumption: {},
              responseModalities: ["AUDIO"],
              speechConfig: {
                voiceConfig: {
                  prebuiltVoiceConfig: { voiceName: voice }
                }
              }
            }
          }
        })
      }
    );

    clearTimeout(upstreamTimer);
    const data = await response.json();

    if (!response.ok || !data.name) {
      return res.status(response.ok ? 502 : response.status).json({
        error: {
          message: data.error?.message || "Could not create a Live session token."
        }
      });
    }

    // Return ONLY the token - never the API key.
    return res.status(200).json({
      token: data.name,
      model: LIVE_MODEL,
      expiresAt: expireTime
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
