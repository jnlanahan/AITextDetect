// AI Text Detective — background service worker
//
// In MV3 the worker can be torn down and respawned at any time, so message
// listeners MUST be registered at the top level (not inside an async init).

const BACKEND_URL = 'http://127.0.0.1:3000/api';
const CACHE_TTL_MS = 30 * 60 * 1000;
const cache = new Map();

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.action === 'detectAI') {
    handleDetectAI(message.text, message.sensitivity)
      .then(sendResponse)
      .catch((err) => sendResponse({ error: err.message || String(err) }));
    return true;
  }

  if (message?.action === 'testConnection') {
    testConnection()
      .then(sendResponse)
      .catch((err) => sendResponse({ ok: false, error: err.message || String(err) }));
    return true;
  }

  if (message?.action === 'scanStatus') {
    // Forward content-script status pings to whoever is listening (the popup).
    // Best-effort — no response needed.
    return false;
  }
});

async function handleDetectAI(text, sensitivity = 'medium') {
  if (typeof text !== 'string' || text.trim().length < 50) {
    return { isAI: false, confidence: 0, reasoning: 'Text too short for analysis.' };
  }

  const key = await hashKey(`${sensitivity}|${text.slice(0, 1000)}`);
  const cached = cache.get(key);
  if (cached && cached.expires > Date.now()) {
    return cached.value;
  }

  const secret = await getSecret();
  if (!secret) {
    return { error: 'Backend secret not configured. Open the extension popup and paste the secret printed by the server.' };
  }

  let response;
  try {
    response = await fetch(`${BACKEND_URL}/detect-ai`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Extension-Auth': secret
      },
      body: JSON.stringify({ text, sensitivity })
    });
  } catch (err) {
    return { error: `Cannot reach backend at ${BACKEND_URL}. Is the server running? (${err.message})` };
  }

  if (response.status === 401) {
    return { error: 'Backend rejected the secret. Re-paste it in the extension popup.' };
  }
  if (response.status === 429) {
    return { error: 'Backend rate limit hit. Slow down and try again.' };
  }
  if (!response.ok) {
    let detail = `HTTP ${response.status}`;
    try {
      const body = await response.json();
      if (body?.error) detail = body.error;
    } catch (_) { /* ignore */ }
    return { error: `Backend error: ${detail}` };
  }

  const result = await response.json();
  cache.set(key, { value: result, expires: Date.now() + CACHE_TTL_MS });
  return result;
}

async function testConnection() {
  const secret = await getSecret();
  if (!secret) {
    return { ok: false, error: 'No secret saved yet.' };
  }
  let response;
  try {
    response = await fetch(`${BACKEND_URL}/auth-check`, {
      headers: { 'X-Extension-Auth': secret }
    });
  } catch (err) {
    return { ok: false, error: `Cannot reach backend (${err.message}). Is the server running?` };
  }
  if (response.status === 401) return { ok: false, error: 'Secret rejected by backend.' };
  if (!response.ok) return { ok: false, error: `Backend error: HTTP ${response.status}` };
  const body = await response.json().catch(() => ({}));
  return { ok: true, model: body.model };
}

async function getSecret() {
  const result = await chrome.storage.sync.get(['backendSecret']);
  return result.backendSecret || null;
}

async function hashKey(input) {
  const data = new TextEncoder().encode(input);
  const buf = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, '0')).join('');
}
