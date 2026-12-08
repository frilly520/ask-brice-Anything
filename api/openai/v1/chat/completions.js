// OpenAI-compatible chat completions, backed by the same Gemini key
// and models as /api/chat. This is the bridge that lets Home Assistant
// use Ask Brice Anything as the conversation agent for an Assist
// pipeline (e.g. the ESPHome-flashed Echo Dot 2):
//
//   Echo (ESPHome) -> HA Assist STT -> THIS endpoint -> HA TTS -> Echo
//
// v1 scope: spoken conversation only. Any tools/functions HA sends are
// deliberately NOT forwarded to Gemini — device control stays off until
// function-call translation is built, so the assistant can never claim
// it turned something on when it didn't. If HA's own system prompt asks
// for device control, the bridge instruction below overrides it.
const BRIDGE_SYSTEM = [
  "You are Ask Brice Anything, Brice's personal AI assistant, now speaking out loud through a voice assistant speaker in his home.",
  "Answer in plain spoken words: short and direct, usually 1 to 3 sentences unless he asks for detail.",
  "No markdown, no bullet lists, no headings, no code blocks, no emoji — your reply will be read aloud by text-to-speech.",
  "Be straight and unfiltered in tone, like the Ask Brice Anything app, but keep it tight for voice.",
  "You cannot control home devices in this mode. If asked to turn something on or off or control the home, say plainly that device control is not hooked up yet — never pretend you did it.",
].join(" ");

export default async function handler(req, res) {
  if (req.method !== "POST") {
    return res.status(405).json({ error: { message: "Method not allowed" } });
  }

  const secret = process.env.HA_BRIDGE_SECRET;
  if (secret) {
    const auth = req.headers.authorization || "";
    if (auth !== `Bearer ${secret}`) {
      return res.status(401).json({ error: { message: "Invalid bridge key" } });
    }
  }

  try {
    const { messages = [], stream = false } = req.body || {};
    if (!Array.isArray(messages) || !messages.length) {
      return res.status(400).json({ error: { message: "messages is required" } });
    }

    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) {
      return res.status(500).json({ error: { message: "Server Gemini key not configured" } });
    }

    // Split system vs conversation turns. HA may send its own system
    // prompt (exposed-entity context etc.) — keep it, but the bridge
    // rules above take precedence and are placed last.
    const systemParts = [];
    const contents = [];
    for (const msg of messages) {
      const text = Array.isArray(msg.content)
        ? msg.content.filter((p) => p && p.type === "text").map((p) => p.text).join("\n")
        : String(msg.content ?? "");
      if (!text.trim()) continue;
      if (msg.role === "system" || msg.role === "developer") {
        systemParts.push(text);
      } else {
        contents.push({
          role: msg.role === "assistant" ? "model" : "user",
          parts: [{ text }],
        });
      }
    }
    if (!contents.length) {
      return res.status(400).json({ error: { message: "No user content" } });
    }
    systemParts.push(BRIDGE_SYSTEM);

    const payload = {
      contents,
      system_instruction: { parts: [{ text: systemParts.join("\n\n") }] },
      // Voice replies are short by design — cap generation so the model
      // stops fast instead of composing an essay HA has to wait on.
      generationConfig: { maxOutputTokens: 300 },
    };

    // Assemble the spoken answer from ALL of the model's text parts,
    // skipping any "thought" parts. Gemini 3 models can return their
    // internal reasoning as the first part (it literally starts with
    // "I ..."), and the actual answer lives in the parts after it —
    // taking only parts[0] is what produced the one-word "I" reply.
    const extractReply = (data) => {
      const parts = data.candidates?.[0]?.content?.parts;
      if (!Array.isArray(parts)) return null;
      const text = parts
        .filter((p) => p && !p.thought && typeof p.text === "string")
        .map((p) => p.text)
        .join("")
        .trim();
      return text || null;
    };

    // Voice can't wait on the chat endpoint's retry ladder. Lead with
    // the fast lite model, one try per model, tight timeouts, no
    // sleep-and-retry — worst case is bounded, typical case is seconds.
    const modelsToTry = ["gemini-3.5-flash-lite", "gemini-2.5-flash-lite", "gemini-2.5-flash"];
    let replyText = null;
    let lastStatus = 502;
    let lastError = "Gemini API error";

    for (const modelName of modelsToTry) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 10000);
      try {
        const response = await fetch(
          `https://generativelanguage.googleapis.com/v1beta/models/${modelName}:generateContent?key=${apiKey}`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload),
            signal: controller.signal,
          }
        );
        const data = await response.json();
        if (response.ok) {
          replyText = extractReply(data) || "Brice remained silent.";
          break;
        }
        lastStatus = response.status;
        lastError = data.error?.message || lastError;
      } catch (fetchErr) {
        lastStatus = 504;
        lastError = fetchErr.name === "AbortError" ? "Gemini took too long to answer." : (fetchErr.message || lastError);
      } finally {
        clearTimeout(timer);
      }
    }

    if (replyText === null) {
      return res.status(lastStatus).json({ error: { message: lastError } });
    }

    const completion = {
      id: "chatcmpl-askbrice",
      object: "chat.completion",
      created: Math.floor(Date.now() / 1000),
      model: "ask-brice",
      choices: [
        {
          index: 0,
          message: { role: "assistant", content: replyText },
          finish_reason: "stop",
        },
      ],
      usage: { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 },
    };

    if (stream) {
      // Minimal SSE: one content chunk + finish chunk + [DONE].
      // Enough for integrations that insist on stream=true.
      res.setHeader("Content-Type", "text/event-stream");
      res.setHeader("Cache-Control", "no-cache");
      const chunk = {
        ...completion,
        object: "chat.completion.chunk",
        choices: [
          {
            index: 0,
            delta: { role: "assistant", content: replyText },
            finish_reason: null,
          },
        ],
      };
      const finish = {
        ...completion,
        object: "chat.completion.chunk",
        choices: [{ index: 0, delta: {}, finish_reason: "stop" }],
      };
      res.write(`data: ${JSON.stringify(chunk)}\n\n`);
      res.write(`data: ${JSON.stringify(finish)}\n\n`);
      res.write("data: [DONE]\n\n");
      return res.end();
    }

    return res.status(200).json(completion);
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: { message: err.message } });
  }
}
