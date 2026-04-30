# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

AI Text Detective is a browser extension that detects and highlights AI-generated text on web pages. It is a **user-triggered** scanner — the user clicks "Scan this page" in the popup; nothing happens automatically.

It consists of:
- A Chrome/Edge browser extension (Manifest V3) with a content script that scans paragraph-like blocks on demand
- A Node.js backend proxy server (`ai-detection-server.js`) that securely interfaces with OpenAI's API
- A development server (`server.js`) for browsing extension files locally
- An automated test suite (`test/server.test.js`) covering the backend end-to-end with a stubbed OpenAI client

## Commands

### Backend Server
```bash
# Start (reads OPENAI_API_KEY from .env)
npm start

# Or set env vars inline
OPENAI_API_KEY=sk-... node ai-detection-server.js
```

The server prints the extension secret on startup and persists it to `.extension-secret` so it stays stable across restarts. To override, set `EXTENSION_SECRET` in `.env`.

### Tests
```bash
npm test     # runs test/server.test.js with a stubbed OpenAI client
```

### Extension Installation
1. Start the backend server.
2. Copy the extension secret printed in the console.
3. Open `chrome://extensions/` (or `edge://extensions/`).
4. Enable Developer Mode.
5. Click "Load unpacked" and select this project directory.
6. Open the extension popup, paste the secret into the "Backend secret" field, and click "Save".
7. Click "Test connection" to verify everything is wired up.
8. Open `test-page.html` (or any web page) and click "Scan this page".

## Architecture

### Backend (`ai-detection-server.js`)
- Express server on `http://127.0.0.1:3000` (configurable via `PORT`).
- CORS restricted to `chrome-extension://` and `moz-extension://` origins.
- Authenticates via `X-Extension-Auth` header; secret is auto-generated and persisted to `.extension-secret` (gitignored) unless `EXTENSION_SECRET` is set.
- Rate-limits to 60 requests/minute per IP (configurable via `RATE_LIMIT`).
- LRU-style cache (max 500 entries, 1 hour TTL) keyed by SHA-256 hash of `sensitivity|text`.
- Endpoints:
  - `GET /api/health` (no auth) — health probe
  - `GET /api/auth-check` (auth) — secret-validation ping the popup uses
  - `POST /api/detect-ai` (auth) — main detection endpoint

### Extension
- `manifest.json` — Manifest V3 with `host_permissions: ["http://127.0.0.1:*/*", "http://localhost:*/*"]` so any port works.
- `content.js` — registered for `<all_urls>` but does nothing until it receives a `scanPage` message. Walks paragraph-like elements (`p`, `li`, `blockquote`, etc.), skips nav/header/footer/code, dedupes nested matches, and analyzes each block independently. Highlights via inset box-shadow + tinted background (no layout shift).
- `background.js` — service worker; registers `chrome.runtime.onMessage` at top level (MV3 requirement). Forwards detection requests to the backend, surfaces errors as readable strings, and provides a `testConnection` action.
- `popup.html` / `popup.js` — controls for sensitivity, scan, clear, secret save, and test-connection. Subscribes to `scanStatus` messages from the content script for live progress.
- `styles.css` — non-disruptive highlight styles (inset shadow + background tint) and tooltip.

### Detection Pipeline
1. User clicks "Scan this page" in the popup.
2. Popup sends `scanPage` to the active tab's content script via `chrome.tabs.sendMessage`.
3. Content script collects candidate paragraph elements and, for each, calls `chrome.runtime.sendMessage({ action: 'detectAI', text, sensitivity })`.
4. Background service worker checks its in-memory cache, then POSTs to `/api/detect-ai` with the saved secret in `X-Extension-Auth`.
5. Backend checks its own cache, calls OpenAI if needed, returns `{ isAI, confidence, reasoning, model }`.
6. Content script highlights blocks where `confidence >= threshold(sensitivity)` and shows reasoning on hover.

### Sensitivity thresholds
- `low` → flag only at confidence >= 0.75
- `medium` → >= 0.6 (default)
- `high` → >= 0.45

## Environment Variables

Required:
- `OPENAI_API_KEY` — your OpenAI API key

Optional:
- `EXTENSION_SECRET` — fixed secret to override the auto-generated one
- `OPENAI_MODEL` — model name (default `gpt-4o-mini`)
- `PORT` — server port (default `3000`)
- `RATE_LIMIT` — requests per minute per IP (default `60`)

## Key Technical Details

- Minimum text length analyzed: 50 chars (backend) / 80 chars (content script per block).
- Maximum analyzed text per request: 2000 chars (truncated server-side).
- Maximum blocks scanned per page: 25 (content.js `MAX_BLOCKS_PER_SCAN`).
- Per-request delay during a scan: 1100 ms (well under the 60/min backend limit).
- Caches: backend 1 hour SHA-256 keyed; background 30 min SHA-256 keyed.
- The auto-generated secret lives in `.extension-secret` (mode `0600`, gitignored).
