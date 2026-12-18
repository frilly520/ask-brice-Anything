// Removed Dec 18, 2026: "Brice Makes It Talk" video feature was taken out.
// Stub kept because the deploy pipeline cannot delete files; returns 410.
export default function handler(req, res) {
  return res.status(410).json({ error: { message: "This feature was removed." } });
}
