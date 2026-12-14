const DEFAULT_API_URL = "https://halved-haziness-aloof.ngrok-free.dev";

module.exports = async function handler(request, response) {
  response.setHeader("Cache-Control", "no-store");
  response.setHeader("X-Content-Type-Options", "nosniff");
  if (request.method !== "GET") {
    response.setHeader("Allow", "GET");
    response.status(405).json({ error: "Method not allowed." });
    return;
  }

  const apiBase = process.env.MACHA_API_URL || DEFAULT_API_URL;
  let apiUrl;
  try {
    apiUrl = new URL(apiBase);
  } catch {
    response.status(500).json({ online: false, error: "MACHA_API_URL is invalid." });
    return;
  }
  if (apiUrl.protocol !== "http:" && apiUrl.protocol !== "https:") {
    response.status(500).json({ online: false, error: "MACHA_API_URL must use HTTP or HTTPS." });
    return;
  }

  try {
    const upstream = await fetch(apiUrl, {
      headers: { "ngrok-skip-browser-warning": "1" },
      signal: AbortSignal.timeout(8000),
    });
    if (upstream.status === 404 || upstream.status >= 502) {
      response.status(503).json({
        online: false,
        error: "Macha AI is offline or unreachable.",
        endpoint: apiUrl.origin,
      });
      return;
    }
    response.status(200).json({ online: true, endpoint: apiUrl.origin });
  } catch {
    response.status(503).json({
      online: false,
      error: "Macha AI is offline or unreachable.",
      endpoint: apiUrl.origin,
    });
  }
};
