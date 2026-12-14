# Hosting Macha AI Chat

## Vercel

Set the project root to this folder (`chat-website`) and deploy it. Vercel
detects `api/chat.js` and provides the same-origin `/api/chat` route expected
by the website. `MACHA_API_URL` is optional; it defaults to the supplied Macha
tunnel base URL.

## Run locally

With Node.js 20 or newer, run `node server.mjs` from this folder and open
`http://127.0.0.1:8765/`. The local server serves the website and forwards chat
requests to the tunnel.

## Static-only hosting

GitHub Pages and other static-only hosts cannot execute either API handler.
The website can be published there, but chatting requires a Node host or a
same-origin reverse proxy for `/api/chat`.
