import { guard } from "./_guard.js";

export default async function handler(req, res) {
  if (req.method !== "POST") {
    return res.status(405).json({
      error: {
        message: "Method not allowed"
      }
    });
  }

  if (!guard(req, res, { route: "chat", limit: 40, windowMs: 60000 })) return;

  try {
    const { messages, model = "gemini-3.5-flash-lite", systemInstruction, customApiKey, stream } = req.body || {};
    if (!Array.isArray(messages) || !messages.length || messages.length > 60) {
      return res.status(400).json({ error: { message: "messages must be a non-empty array (max 60)." } });
    }
    const totalChars = messages.reduce((n, m) => n + JSON.stringify(m.content || "").length, 0);
    if (totalChars > 400000) {
      return res.status(413).json({ error: { message: "Conversation too large. Start a new chat." } });
    }
    if (systemInstruction && String(systemInstruction).length > 30000) {
      return res.status(413).json({ error: { message: "System instruction too large." } });
    }
    const ALLOWED_MODELS = ["gemini-3.5-flash-lite", "gemini-3.8-flash", "gemini-2.5-flash-lite"];
    const targetModel = ALLOWED_MODELS.includes(model) ? model : "gemini-3.5-flash-lite";

    // Key order: the user's own key from Settings first (their choice),
    // then the server key from Vercel secrets. If one key is rejected as
    // invalid, the other still gets its chance - a stale saved key must
    // never take the whole chat down.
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

    const contents = messages.slice(-24).map(msg => ({
      role: msg.role === "assistant" ? "model" : "user",
      parts: Array.isArray(msg.content)
        ? msg.content.map(part => {
            if (part.type === "text") {
              return { text: part.text };
            }
            if (part.type === "image_url") {
              return {
                inline_data: {
                  mime_type: "image/jpeg",
                  data: part.image_url.url.includes(",")
                    ? part.image_url.url.split(",")[1]
                    : part.image_url.url
                }
              };
            }
            return { text: "" };
          })
        : [{ text: msg.content }]
    }));

    const payload = { contents };
    if (systemInstruction) {
      payload.system_instruction = {
        parts: [{ text: systemInstruction }]
      };
    }

    const modelsToTry = [targetModel, "gemini-3.5-flash-lite"]
      .filter((m, i, arr) => arr.indexOf(m) === i);

    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const looksLikeBadKey = (status, message) =>
      (status === 400 || status === 401 || status === 403) &&
      /api key|API_KEY|permission|invalid/i.test(message || "");

    let primaryError = null;
    let primaryStatus = 502;
    let lastError = null;
    let lastStatus = 502;
    let keyIndex = 0;
    let firstAttempt = true;

    for (const modelName of modelsToTry) {
      // Up to 2 tries per model: a transient high-demand error (429/503)
      // gets one retry after a short pause; a bad key swaps to the next
      // key and retries; a timeout moves straight to the next model.
      for (let tryNum = 0; tryNum < 4; tryNum++) {
        const apiKey = keys[Math.min(keyIndex, keys.length - 1)];
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 25000);
        try {
          const response = await fetch(
            `https://generativelanguage.googleapis.com/v1beta/models/${modelName}:${stream ? "streamGenerateContent?alt=sse" : "generateContent"}`,
            {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                "x-goog-api-key": apiKey
              },
              body: JSON.stringify(payload),
              signal: controller.signal
            }
          );
          if (response.ok && stream && response.body) {
            // Pipe Gemini SSE through as simple {"text": chunk} events.
            res.writeHead(200, {
              "Content-Type": "text/event-stream",
              "Cache-Control": "no-cache, no-transform",
              "Connection": "keep-alive",
              "X-Accel-Buffering": "no"
            });
            const reader = response.body.getReader();
            const decoder = new TextDecoder();
            let buf = "";
            const emit = (line) => {
              if (!line.startsWith("data:")) return;
              const raw = line.slice(5).trim();
              if (!raw || raw === "[DONE]") return;
              try {
                const chunk = JSON.parse(raw);
                const text = (chunk.candidates?.[0]?.content?.parts || [])
                  .map((part) => part.text || "").join("");
                if (text) res.write(`data: ${JSON.stringify({ text })}\n\n`);
              } catch { /* partial JSON handled by line buffering */ }
            };
            for (;;) {
              const { done, value } = await reader.read();
              if (done) break;
              buf += decoder.decode(value, { stream: true });
              let nl;
              while ((nl = buf.indexOf("\n")) >= 0) {
                emit(buf.slice(0, nl).trim());
                buf = buf.slice(nl + 1);
              }
            }
            if (buf.trim()) emit(buf.trim());
            res.write("data: [DONE]\n\n");
            return res.end();
          }

          const data = await response.json();

          if (response.ok) {
            const replyText = data.candidates?.[0]?.content?.parts?.[0]?.text || "Brice remained silent.";
            return res.status(200).json({
              choices: {
                message: {
                  content: replyText
                }
              }
            });
          }

          lastStatus = response.status;
          lastError = data.error?.message || "Gemini API error";
          if (firstAttempt) { primaryStatus = lastStatus; primaryError = lastError; }

          if (looksLikeBadKey(response.status, lastError) && keyIndex < keys.length - 1) {
            keyIndex++;
            continue; // retry same model with the other key
          }
          if (response.status === 429 || response.status === 503) {
            // High-demand/quota is per key+model: rotate to the other key
            // (saved Settings key <-> server key) instead of hammering the
            // same one, then back off and retry. A stale saved key getting
            // 503s must never block the working server key.
            if (keyIndex < keys.length - 1) keyIndex++;
            if (tryNum < 3) { await sleep(1200 * (tryNum + 1)); continue; }
          }
          break; // move to next model
        } catch (fetchErr) {
          lastStatus = 504;
          lastError = fetchErr.name === "AbortError"
            ? "Gemini took too long to answer. Try again."
            : (fetchErr.message || "Could not reach Gemini.");
          if (firstAttempt) { primaryStatus = lastStatus; primaryError = lastError; }
          break; // timeouts/network errors move to the next model
        } finally {
          clearTimeout(timer);
          firstAttempt = false;
        }
      }
    }

    // Report the primary model's failure, not a fallback's - it is the
    // one that describes what is actually wrong.
    return res.status(primaryError ? primaryStatus : lastStatus).json({
      error: {
        message: primaryError || lastError || "Gemini API error"
      }
    });

  } catch (err) {
    console.error(err);
    return res.status(500).json({
      error: {
        message: err.message
      }
    });
  }
}
