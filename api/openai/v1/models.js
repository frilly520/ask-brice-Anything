// OpenAI-compatible model list for Home Assistant.
// HA's compatible-conversation integrations probe GET /v1/models
// when you add the provider, and populate the model picker from it.
export default async function handler(req, res) {
  const secret = process.env.HA_BRIDGE_SECRET;
  if (secret) {
    const auth = req.headers.authorization || "";
    if (auth !== `Bearer ${secret}`) {
      return res.status(401).json({ error: { message: "Invalid bridge key" } });
    }
  }
  if (req.method !== "GET") {
    return res.status(405).json({ error: { message: "Method not allowed" } });
  }
  return res.status(200).json({
    object: "list",
    data: [
      {
        id: "ask-brice",
        object: "model",
        created: 0,
        owned_by: "ask-brice-anything",
      },
    ],
  });
}
