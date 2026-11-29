export default async function handler(req, res) {
  if (req.method !== "POST") {
    return res.status(405).json({
      error: {
        message: "Method not allowed"
      }
    });
  }

  try {
    const { messages, model = "gemini-3.8-flash", systemInstruction, customApiKey } = req.body;
    const targetModel = (!model || model === "gemini-2.5-flash" || model === "gpt-4o") ? "gemini-3.8-flash" : model;
    const apiKey = customApiKey || process.env.GEMINI_API_KEY;

    if (!apiKey) {
      return res.status(401).json({
        error: {
          message: "Missing Gemini API Key. Please provide your API key in settings or AI Studio Secrets."
        }
      });
    }

    const contents = messages.map(msg => ({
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

    // Try the requested model first, then fall back. Every attempt has a
    // hard timeout: a hanging upstream must never hang the client (mobile
    // Safari kills a stalled fetch and the app shows 'Load failed').
    const modelsToTry = [targetModel, "gemini-3.5-flash-lite", "gemini-2.5-flash"]
      .filter((m, i, arr) => arr.indexOf(m) === i);
    let lastError = null;
    let lastStatus = 502;
    let primaryError = null;
    let primaryStatus = 502;

    for (let attempt = 0; attempt < modelsToTry.length; attempt++) {
      const modelName = modelsToTry[attempt];
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), attempt === 0 ? 15000 : 12000);
      try {
        const response = await fetch(
          `https://generativelanguage.googleapis.com/v1beta/models/${modelName}:generateContent?key=${apiKey}`,
          {
            method: "POST",
            headers: {
              "Content-Type": "application/json"
            },
            body: JSON.stringify(payload),
            signal: controller.signal
          }
        );
        const data = await response.json();
        if (!response.ok) {
          lastStatus = response.status;
          lastError = data.error?.message || "Gemini API error";
          if (attempt === 0) { primaryStatus = lastStatus; primaryError = lastError; }
          continue;
        }
        const replyText = data.candidates?.[0]?.content?.parts?.[0]?.text || "Brice remained silent.";
        return res.status(200).json({
          choices: {
            message: {
              content: replyText
            }
          }
        });
      } catch (fetchErr) {
        lastStatus = 504;
        lastError = fetchErr.name === "AbortError"
          ? "Gemini took too long to answer. Try again."
          : (fetchErr.message || "Could not reach Gemini.");
        if (attempt === 0) { primaryStatus = lastStatus; primaryError = lastError; }
      } finally {
        clearTimeout(timer);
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
