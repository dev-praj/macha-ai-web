const DEFAULT_API_URL = "https://halved-haziness-aloof.ngrok-free.dev";
const MAX_PROMPT_CHARS = 24000;
const MAX_NEW_TOKENS = 1024;

function sendJson(response, status, value) {
  response.setHeader("Cache-Control", "no-store");
  response.status(status).json(value);
}

module.exports = async function handler(request, response) {
  response.setHeader("X-Content-Type-Options", "nosniff");
  if (request.method !== "POST") {
    response.setHeader("Allow", "POST");
    sendJson(response, 405, { error: "Method not allowed." });
    return;
  };

  const body = request.body;
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    sendJson(response, 400, { error: "Request body must be a JSON object." });
    return;
  }

  const message = typeof body.message === "string" ? body.message.trim() : "";
  if (!message) {
    sendJson(response, 400, { error: "Enter a message before sending." });
    return;
  }
  if (message.length > MAX_PROMPT_CHARS) {
    sendJson(response, 413, { error: "The conversation is too long. Start a new chat or shorten the message." });
    return;
  }

  const requestedTokens = Number(body.max_new_tokens);
  const maxNewTokens = Number.isInteger(requestedTokens)
    ? Math.max(1, Math.min(requestedTokens, MAX_NEW_TOKENS))
    : 300;
  const apiBase = process.env.MACHA_API_URL || DEFAULT_API_URL;
  let apiUrl;
  try {
    apiUrl = new URL("/chat", apiBase);
  } catch {
    sendJson(response, 500, { error: "MACHA_API_URL must be a valid HTTP or HTTPS URL." });
    return;
  }
  if (apiUrl.protocol !== "http:" && apiUrl.protocol !== "https:") {
    sendJson(response, 500, { error: "MACHA_API_URL must use HTTP or HTTPS." });
    return;
  }

  let upstream;
  try {
    upstream = await fetch(apiUrl, {
      method: "POST",
      headers: {
        Accept: "application/json",
        "Content-Type": "application/json",
        "ngrok-skip-browser-warning": "1",
      },
      body: JSON.stringify({ message, max_new_tokens: maxNewTokens }),
      signal: AbortSignal.timeout(180000),
    });
  } catch (error) {
    console.error("Could not reach the Macha AI tunnel:", error.message);
    sendJson(response, 502, {
      error: "Could not reach the Macha AI tunnel. Check that the tunnel and model server are running.",
    });
    return;
  }

  let result;
  try {
    const raw = await upstream.text();
    result = JSON.parse(raw);
  } catch (error) {
    console.error("Macha AI returned invalid JSON:", error.message);
    sendJson(response, 502, { error: "Macha AI returned an invalid response." });
    return;
  }
  if (!upstream.ok) {
    const detail = typeof result?.detail === "string"
      ? result.detail
      : typeof result?.error === "string" ? result.error : `HTTP ${upstream.status}`;
    sendJson(response, 502, { error: `Macha API error: ${detail}` });
    return;
  }
  if (typeof result?.reply !== "string" || !result.reply.trim()) {
    sendJson(response, 502, { error: "The Macha API response did not contain a reply." });
    return;
  }
  sendJson(response, 200, { reply: result.reply });
}
