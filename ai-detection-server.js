// AI Text Detective — backend proxy
// Secures the OpenAI API key on the server and gives the browser extension
// a single authenticated endpoint to call.

require('dotenv').config();

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const express = require('express');
const cors = require('cors');
const OpenAI = require('openai');

const PORT = parseInt(process.env.PORT, 10) || 3000;
const HOST = '127.0.0.1';
const SECRET_FILE = path.join(__dirname, '.extension-secret');

if (!process.env.OPENAI_API_KEY) {
  console.error('FATAL: OPENAI_API_KEY environment variable is required.');
  console.error('Copy .env.example to .env and fill in your OpenAI key, then restart.');
  process.exit(1);
}

// Persist the auto-generated secret across restarts so the user does not have
// to re-paste a new one every time they relaunch the server.
function loadOrCreateSecret() {
  if (process.env.EXTENSION_SECRET) return process.env.EXTENSION_SECRET;
  try {
    if (fs.existsSync(SECRET_FILE)) {
      const saved = fs.readFileSync(SECRET_FILE, 'utf8').trim();
      if (saved) return saved;
    }
  } catch (err) {
    console.warn('Could not read saved secret, generating a new one:', err.message);
  }
  const fresh = crypto.randomBytes(24).toString('base64url');
  try {
    fs.writeFileSync(SECRET_FILE, fresh, { mode: 0o600 });
  } catch (err) {
    console.warn('Could not persist secret to disk:', err.message);
  }
  return fresh;
}

const EXTENSION_SECRET = loadOrCreateSecret();
const OPENAI_MODEL = process.env.OPENAI_MODEL || 'gpt-4o-mini';

const openai = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });

const app = express();

app.use(cors({
  origin: (origin, callback) => {
    if (!origin || origin.startsWith('chrome-extension://') || origin.startsWith('moz-extension://')) {
      return callback(null, true);
    }
    callback(new Error('Origin not allowed'));
  },
  credentials: false,
  allowedHeaders: ['Content-Type', 'X-Extension-Auth'],
  methods: ['GET', 'POST', 'OPTIONS']
}));
app.use(express.json({ limit: '256kb' }));

function authenticateExtension(req, res, next) {
  const auth = req.headers['x-extension-auth'];
  if (!auth || auth !== EXTENSION_SECRET) {
    return res.status(401).json({ error: 'Unauthorized — wrong or missing extension secret.' });
  }
  next();
}

const cache = new Map();
const CACHE_TTL_MS = 60 * 60 * 1000;
const CACHE_MAX_ENTRIES = 500;

function cacheGet(key) {
  const entry = cache.get(key);
  if (!entry) return null;
  if (Date.now() > entry.expires) {
    cache.delete(key);
    return null;
  }
  return entry.value;
}

function cacheSet(key, value) {
  if (cache.size >= CACHE_MAX_ENTRIES) {
    const firstKey = cache.keys().next().value;
    if (firstKey !== undefined) cache.delete(firstKey);
  }
  cache.set(key, { value, expires: Date.now() + CACHE_TTL_MS });
}

const RATE_LIMIT = parseInt(process.env.RATE_LIMIT, 10) || 60;
const RATE_WINDOW_MS = 60 * 1000;
const requestLog = new Map();

function checkRateLimit(key) {
  const now = Date.now();
  const history = (requestLog.get(key) || []).filter(t => now - t < RATE_WINDOW_MS);
  if (history.length >= RATE_LIMIT) return false;
  history.push(now);
  requestLog.set(key, history);
  return true;
}

function cacheKeyFor(text, sensitivity) {
  return crypto.createHash('sha256')
    .update(`${sensitivity}|${text}`)
    .digest('hex');
}

const SENSITIVITY_GUIDANCE = {
  low: 'Only flag text that is clearly and obviously AI-generated with strong robotic patterns.',
  medium: 'Use balanced judgment — flag text that shows moderate signs of AI generation.',
  high: 'Be sensitive — flag text that shows reasonable signs of potential AI generation.'
};

async function detectAIText(text, sensitivity) {
  const guidance = SENSITIVITY_GUIDANCE[sensitivity] || SENSITIVITY_GUIDANCE.medium;
  const trimmed = text.length > 2000 ? text.slice(0, 2000) : text;

  const userPrompt = `Analyze the following text and decide whether it was likely written by an AI/LLM rather than a human.

TEXT:
"""
${trimmed}
"""

Sensitivity guidance: ${guidance}

Consider signals such as:
- Overly formal or sterile tone
- Repetitive sentence rhythms
- Generic, templated phrasing or buzzwords
- Lack of a personal voice or specific lived detail
- Suspiciously perfect grammar with mechanical flow

Respond with JSON only, exactly in this shape:
{"is_ai": boolean, "confidence": number from 0 to 1, "reasoning": "one short sentence"}`;

  const response = await openai.chat.completions.create({
    model: OPENAI_MODEL,
    messages: [
      { role: 'system', content: 'You are an expert at detecting AI-generated text. Respond ONLY with valid JSON.' },
      { role: 'user', content: userPrompt }
    ],
    response_format: { type: 'json_object' },
    max_tokens: 200,
    temperature: 0.2
  });

  const raw = response.choices?.[0]?.message?.content || '{}';
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (err) {
    return { isAI: false, confidence: 0, reasoning: 'Model returned unparseable JSON.' };
  }

  const confidence = Math.max(0, Math.min(1, Number(parsed.confidence) || 0));
  return {
    isAI: Boolean(parsed.is_ai),
    confidence,
    reasoning: typeof parsed.reasoning === 'string' ? parsed.reasoning : '',
    model: OPENAI_MODEL
  };
}

app.get('/api/health', (_req, res) => {
  res.json({
    status: 'ok',
    model: OPENAI_MODEL,
    timestamp: new Date().toISOString()
  });
});

// Authenticated ping the extension can use to verify the secret is correct
// before it ever sends real text.
app.get('/api/auth-check', authenticateExtension, (_req, res) => {
  res.json({ status: 'authenticated', model: OPENAI_MODEL });
});

app.post('/api/detect-ai', authenticateExtension, async (req, res) => {
  try {
    const { text, sensitivity } = req.body || {};
    const sens = ['low', 'medium', 'high'].includes(sensitivity) ? sensitivity : 'medium';

    if (typeof text !== 'string') {
      return res.status(400).json({ error: 'Body must include `text` (string).' });
    }

    if (!checkRateLimit(req.ip)) {
      return res.status(429).json({ error: 'Rate limit exceeded. Wait a minute and retry.' });
    }

    if (text.trim().length < 50) {
      return res.json({ isAI: false, confidence: 0, reasoning: 'Text too short for reliable analysis.' });
    }

    const key = cacheKeyFor(text, sens);
    const cached = cacheGet(key);
    if (cached) return res.json({ ...cached, cached: true });

    const result = await detectAIText(text, sens);
    cacheSet(key, result);
    res.json(result);
  } catch (err) {
    console.error('detect-ai error:', err.message);
    if (err.status === 401 || err.code === 'invalid_api_key') {
      return res.status(502).json({ error: 'OpenAI rejected the API key. Check OPENAI_API_KEY in .env.' });
    }
    if (err.status === 429) {
      return res.status(502).json({ error: 'OpenAI rate limit hit. Try again shortly.' });
    }
    res.status(500).json({ error: 'Detection failed. See server logs.' });
  }
});

// CORS / origin errors should come back as JSON, not HTML.
// eslint-disable-next-line no-unused-vars
app.use((err, _req, res, _next) => {
  console.error('Unhandled error:', err.message);
  res.status(500).json({ error: err.message || 'Internal server error' });
});

if (require.main === module) {
  app.listen(PORT, HOST, () => {
    const banner = '='.repeat(64);
    console.log(banner);
    console.log(`AI Text Detective backend listening on http://${HOST}:${PORT}`);
    console.log(`Model: ${OPENAI_MODEL}`);
    console.log('');
    console.log('Extension secret (paste this into the extension popup):');
    console.log(`  ${EXTENSION_SECRET}`);
    if (!process.env.EXTENSION_SECRET) {
      console.log('(Persisted to .extension-secret — set EXTENSION_SECRET in .env to override.)');
    }
    console.log(banner);
  });
}

module.exports = { app, detectAIText, EXTENSION_SECRET };
