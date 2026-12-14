import { createServer } from "node:http";
import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_API_URL = "https://halved-haziness-aloof.ngrok-free.dev";
const API_BASE_URL = process.env.MACHA_API_URL || DEFAULT_API_URL;
const API_CHAT_URL = new URL("/chat", API_BASE_URL);
const MAX_BODY_BYTES = 12 * 1024 * 1024;
const MAX_PROMPT_CHARS = 24_000;
const MAX_NEW_TOKENS = 1024;
const PORT = Number(process.env.PORT || 8765);

if (!["http:", "https:"].includes(API_CHAT_URL.protocol)) {
  throw new Error("MACHA_API_URL must use HTTP or HTTPS.");
}
if (!Number.isInteger(PORT) || PORT < 1 || PORT > 65535) {
  throw new Error("PORT must be a valid TCP port.");
}

const mimeTypes = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".png": "image/png",
  ".svg": "image/svg+xml",
};

function sendJson(response, status, value) {
  response.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
  });
  response.end(JSON.stringify(value));
}

async function readJson(request) {
  const chunks = [];
  let bytes = 0;
  for await (const chunk of request) {
    bytes += chunk.length;
    if (bytes > MAX_BODY_BYTES) {
      const error = new Error("Request body is too large.");
      error.statusCode = 413;
      throw error;
    }
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    const error = new Error("Request body must be valid JSON.");
    error.statusCode = 400;
    throw error;
  }
}

async function handleChat(request, response) {
  let body;
  try {
    body = await readJson(request);
  } catch (error) {
    sendJson(response, error.statusCode || 400, { error: error.message });
    return;
  }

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

  let upstream;
  try {
    upstream = await fetch(API_CHAT_URL, {
      method: "POST",
      headers: {
        Accept: "application/json",
        "Content-Type": "application/json",
        "ngrok-skip-browser-warning": "1",
      },
      body: JSON.stringify({ message, max_new_tokens: maxNewTokens }),
      signal: AbortSignal.timeout(180_000),
    });
  } catch (error) {
    console.error("Could not reach the Macha AI tunnel:", error.message);
    sendJson(response, 502, {
      error: "Could not reach the Macha AI tunnel. Check that the tunnel and model server are running.",
    });
    return;
  }

  let raw;
  try {
    raw = await upstream.text();
  } catch (error) {
    console.error("Could not read the Macha AI response:", error.message);
    sendJson(response, 502, { error: "The connection to Macha AI ended before a response arrived." });
    return;
  }
  let result;
  try {
    result = JSON.parse(raw);
  } catch {
    if (/ERR_NGROK_|ngrok/i.test(raw) && /offline|not found/i.test(raw)) {
      sendJson(response, 503, {
        error: "Macha AI is offline. Start the Macha model server and its ngrok tunnel, then try again.",
      });
      return;
    }
    sendJson(response, 502, {
      error: "The Macha API returned a non-JSON response. Check the tunnel URL and API server.",
    });
    return;
  }
  if (!result || typeof result !== "object" || Array.isArray(result)) {
    sendJson(response, 502, { error: "The Macha API returned an invalid response." });
    return;
  }
  if (!upstream.ok) {
    const detail = typeof result.detail === "string"
      ? result.detail
      : typeof result.error === "string" ? result.error : `HTTP ${upstream.status}`;
    sendJson(response, 502, { error: `Macha API error: ${detail}` });
    return;
  }
  if (typeof result.reply !== "string" || !result.reply.trim()) {
    sendJson(response, 502, { error: "The Macha API response did not contain a reply." });
    return;
  }
  sendJson(response, 200, { reply: result.reply });
}

async function handleUpstreamJson(request, response, endpoint, validate) {
  if (request.method !== "POST") {
    response.writeHead(405, { Allow: "POST" }).end("Method not allowed");
    return;
  }
  let body;
  try {
    body = await readJson(request);
  } catch (error) {
    sendJson(response, error.statusCode || 400, { error: error.message });
    return;
  }
  const validationError = validate(body);
  if (validationError) {
    sendJson(response, 400, { error: validationError });
    return;
  }

  let upstream;
  try {
    upstream = await fetch(new URL(endpoint, API_BASE_URL), {
      method: "POST",
      headers: {
        Accept: "application/json",
        "Content-Type": "application/json",
        "ngrok-skip-browser-warning": "1",
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(180_000),
    });
  } catch (error) {
    console.error(`Could not reach ${endpoint}:`, error.message);
    sendJson(response, 502, { error: "Could not reach Macha AI. Check that the model server and tunnel are running." });
    return;
  }

  const raw = await upstream.text();
  let result;
  try {
    result = JSON.parse(raw);
  } catch {
    sendJson(response, 502, { error: "Macha AI returned a non-JSON response." });
    return;
  }
  if (!upstream.ok) {
    const detail = typeof result.detail === "string"
      ? result.detail
      : typeof result.detail?.[0]?.msg === "string" ? result.detail[0].msg
      : typeof result.error === "string" ? result.error : `HTTP ${upstream.status}`;
    sendJson(response, upstream.status === 503 ? 503 : 502, { error: detail });
    return;
  }
  sendJson(response, 200, result);
}

async function handleHealth(request, response) {
  if (request.method !== "GET") {
    response.writeHead(405, { Allow: "GET" }).end("Method not allowed");
    return;
  }

  let upstream;
  try {
    upstream = await fetch(API_CHAT_URL, {
      method: "GET",
      headers: { "ngrok-skip-browser-warning": "1" },
      signal: AbortSignal.timeout(8_000),
    });
  } catch {
    sendJson(response, 503, {
      online: false,
      error: "Macha AI is offline or unreachable.",
      endpoint: API_CHAT_URL.origin,
    });
    return;
  }

  if (upstream.status === 404 || upstream.status >= 502) {
    sendJson(response, 503, {
      online: false,
      error: "Macha AI is offline or unreachable.",
      endpoint: API_CHAT_URL.origin,
    });
    return;
  }

  sendJson(response, 200, { online: true, endpoint: API_CHAT_URL.origin });
}

async function serveStatic(request, response, pathname) {
  let decodedPath;
  try {
    decodedPath = decodeURIComponent(pathname);
  } catch {
    response.writeHead(400).end("Bad request");
    return;
  }

  const relativePath = decodedPath === "/" ? "index.html" : decodedPath.replace(/^[/\\]+/, "");
  const filePath = path.resolve(ROOT, relativePath);
  if (filePath !== ROOT && !filePath.startsWith(`${ROOT}${path.sep}`)) {
    response.writeHead(403).end("Forbidden");
    return;
  }

  try {
    const fileInfo = await stat(filePath);
    if (!fileInfo.isFile()) {
      response.writeHead(404).end("Not found");
      return;
    }
    const content = await readFile(filePath);
    response.writeHead(200, {
      "Content-Type": mimeTypes[path.extname(filePath).toLowerCase()] || "application/octet-stream",
      "Content-Length": content.length,
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "strict-origin-when-cross-origin",
    });
    response.end(request.method === "HEAD" ? undefined : content);
  } catch (error) {
    if (error.code === "ENOENT" || error.code === "ENOTDIR") {
      response.writeHead(404).end("Not found");
      return;
    }
    console.error("Could not serve a website file:", error.message);
    response.writeHead(500).end("Could not read the requested file.");
  }
}

const server = createServer((request, response) => {
  let pathname;
  try {
    pathname = new URL(request.url, "http://127.0.0.1").pathname;
  } catch {
    response.writeHead(400).end("Bad request");
    return;
  }

  if (pathname === "/api/chat") {
    if (request.method !== "POST") {
      response.writeHead(405, { Allow: "POST" }).end("Method not allowed");
      return;
    }
    void handleChat(request, response);
    return;
  }

  if (pathname === "/api/health") {
    void handleHealth(request, response);
    return;
  }

  if (pathname === "/api/vision") {
    void handleUpstreamJson(request, response, "/vision", (body) => {
      if (!body || typeof body !== "object") return "Request body must be a JSON object.";
      if (typeof body.image_base64 !== "string" && typeof body.image_url !== "string") {
        return "Attach an image or provide an image URL.";
      }
      return "";
    });
    return;
  }

  if (pathname === "/api/generate-image") {
    void handleUpstreamJson(request, response, "/generate-image", (body) => {
      if (!body || typeof body !== "object") return "Request body must be a JSON object.";
      if (typeof body.prompt !== "string" || !body.prompt.trim()) return "Enter an image prompt.";
      return "";
    });
    return;
  }

  if (request.method !== "GET" && request.method !== "HEAD") {
    response.writeHead(405, { Allow: "GET, HEAD" }).end("Method not allowed");
    return;
  }
  void serveStatic(request, response, pathname);
});

server.listen(PORT, "127.0.0.1", () => {
  console.log(`Macha AI website running at http://127.0.0.1:${PORT}`);
  console.log(`Chat API forwarded to ${API_CHAT_URL.origin}/chat`);
});
