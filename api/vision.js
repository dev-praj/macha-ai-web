const DEFAULT_API_URL = "https://halved-haziness-aloof.ngrok-free.dev";

module.exports = async function handler(request, response) {
  response.setHeader("X-Content-Type-Options", "nosniff");
  response.setHeader("Cache-Control", "no-store");
  if (request.method !== "POST") {
    response.setHeader("Allow", "POST");
    response.status(405).json({ error: "Method not allowed." });
    return;
  }
  const body = request.body;
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    response.status(400).json({ error: "Request body must be a JSON object." });
    return;
  }
  if (typeof body.image_base64 !== "string" && typeof body.image_url !== "string") {
    response.status(400).json({ error: "Attach an image or provide an image URL." });
    return;
  }
  const apiUrl = new URL("/vision", process.env.MACHA_API_URL || DEFAULT_API_URL);
  try {
    const upstream = await fetch(apiUrl, {
      method: "POST",
      headers: {
        Accept: "application/json",
        "Content-Type": "application/json",
        "ngrok-skip-browser-warning": "1",
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(180000),
    });
    const result = await upstream.json();
    if (!upstream.ok) {
      const detail = Array.isArray(result?.detail) ? result.detail[0]?.msg : result?.detail || result?.error;
      response.status(upstream.status === 503 ? 503 : 502).json({ error: detail || `HTTP ${upstream.status}` });
      return;
    }
    response.status(200).json(result);
  } catch (error) {
    console.error("Could not reach Macha Vision:", error.message);
    response.status(502).json({ error: "Could not reach Macha Vision." });
  }
};
