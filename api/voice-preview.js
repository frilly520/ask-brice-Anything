// =====================================================
// ASK BRICE - VOICE PREVIEW ENDPOINT
// Renders a short sample line with a Gemini TTS voice so
// the Live Talk panel can preview a voice before a call.
// Returns base64 PCM (24 kHz, 16-bit mono) for the client
// to wrap in a WAV and play. Mirrors the key handling of
// api/live-token.js: the user's own key first, then the
// server GEMINI_API_KEY.
// =====================================================

import { guard } from "./_guard.js";

const TTS_MODEL = "gemini-2.5-flash-preview-tts";
const SAMPLE_TEXT = "Hey, I'm Brice. Ask me anything — I'll figure that shit out.";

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
    return res.status(405).json({ error: { message: "Method not allowed" } });
  }

  if (!guard(req, res, { route: "voice-preview", limit: 20, windowMs: 60000 })) return;

  try {
    const { voiceName, customApiKey } = req.body || {};

    const keys = [];
    if (customApiKey) keys.push(customApiKey);
    if (process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY !== customApiKey) {
      keys.push(process.env.GEMINI_API_KEY);
    }
    if (!keys.length) {
      return res.status(401).json({
        error: { message: "Missing Gemini API Key. Please provide your API key in settings or AI Studio Secrets." }
      });
    }

    const voice = ALLOWED_VOICES.includes(voiceName) ? voiceName : DEFAULT_VOICE;

    let lastStatus = 502;
    let lastMessage = "Could not generate a voice preview.";

    for (const apiKey of keys) {
      const upstream = new AbortController();
      const timer = setTimeout(() => upstream.abort(), 20000);
      try {
        const resp = await fetch(
          `https://generativelanguage.googleapis.com/v1beta/models/${TTS_MODEL}:generateContent`,
          {
            method: "POST",
            signal: upstream.signal,
            headers: {
              "Content-Type": "application/json",
              "x-goog-api-key": apiKey
            },
            body: JSON.stringify({
              contents: [{ parts: [{ text: SAMPLE_TEXT }] }],
              generationConfig: {
                responseModalities: ["AUDIO"],
                speechConfig: {
                  voiceConfig: { prebuiltVoiceConfig: { voiceName: voice } }
                }
              }
            })
          }
        );

        const data = await resp.json().catch(() => null);
        if (!resp.ok) {
          lastStatus = resp.status;
          lastMessage =
            (data && data.error && data.error.message) || `TTS request failed (${resp.status})`;
          continue;
        }

        const parts =
          (data && data.candidates && data.candidates[0] &&
           data.candidates[0].content && data.candidates[0].content.parts) || [];
        const audioPart = parts.find((p) => p.inlineData && p.inlineData.data);
        if (!audioPart) {
          lastStatus = 502;
          lastMessage = "TTS returned no audio.";
          continue;
        }

        return res.status(200).json({
          audio: audioPart.inlineData.data,
          sampleRate: 24000,
          voice
        });
      } catch (err) {
        lastStatus = 502;
        lastMessage = err && err.name === "AbortError" ? "TTS request timed out." : (err.message || lastMessage);
      } finally {
        clearTimeout(timer);
      }
    }

    return res.status(lastStatus).json({ error: { message: lastMessage } });
  } catch (err) {
    return res.status(500).json({ error: { message: err.message || "Voice preview failed." } });
  }
}
