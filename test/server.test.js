// Automated test for the AI Text Detective backend.
//
// Strategy: stand the Express app up in-process and hit it with the built-in
// node:http module. OpenAI is stubbed via a Proxy so no real API calls fire.
//
// Run with:  node test/server.test.js

const assert = require('node:assert/strict');
const http = require('node:http');
const path = require('node:path');
const fs = require('node:fs');

// --- 1. Environment setup ---------------------------------------------------
process.env.OPENAI_API_KEY = 'test-key';
process.env.EXTENSION_SECRET = 'unit-test-secret';
process.env.OPENAI_MODEL = 'test-model';

// --- 2. Stub the openai module before requiring the server ------------------
const openaiPath = require.resolve('openai');
const stubResponses = [];

function queueOpenAIResponse(payload) {
  stubResponses.push(payload);
}

class FakeOpenAI {
  constructor() {
    this.chat = {
      completions: {
        create: async () => {
          if (stubResponses.length === 0) {
            throw new Error('No stub queued for OpenAI call');
          }
          const next = stubResponses.shift();
          if (next instanceof Error) throw next;
          return {
            choices: [
              {
                message: {
                  content: typeof next === 'string' ? next : JSON.stringify(next)
                }
              }
            ]
          };
        }
      }
    };
  }
}

require.cache[openaiPath] = {
  id: openaiPath,
  filename: openaiPath,
  loaded: true,
  exports: FakeOpenAI
};

// --- 3. Boot the server -----------------------------------------------------
const { app, EXTENSION_SECRET } = require('../ai-detection-server.js');

let server;
let port;

function startServer() {
  return new Promise((resolve) => {
    server = app.listen(0, '127.0.0.1', () => {
      port = server.address().port;
      resolve();
    });
  });
}

function stopServer() {
  return new Promise((resolve) => server.close(resolve));
}

function request(method, urlPath, { headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const data = body !== undefined ? JSON.stringify(body) : undefined;
    const opts = {
      method,
      hostname: '127.0.0.1',
      port,
      path: urlPath,
      headers: {
        'Content-Type': 'application/json',
        ...headers,
        ...(data ? { 'Content-Length': Buffer.byteLength(data) } : {})
      }
    };
    const req = http.request(opts, (res) => {
      let chunks = '';
      res.on('data', (c) => { chunks += c.toString('utf8'); });
      res.on('end', () => {
        let parsed = null;
        try { parsed = JSON.parse(chunks); } catch (_) { parsed = chunks; }
        resolve({ status: res.statusCode, body: parsed });
      });
    });
    req.on('error', reject);
    if (data) req.write(data);
    req.end();
  });
}

// --- 4. Tests ---------------------------------------------------------------
const tests = [];
function test(name, fn) { tests.push({ name, fn }); }

test('uses EXTENSION_SECRET from env when provided', () => {
  assert.equal(EXTENSION_SECRET, 'unit-test-secret');
});

test('GET /api/health returns ok without auth', async () => {
  const res = await request('GET', '/api/health');
  assert.equal(res.status, 200);
  assert.equal(res.body.status, 'ok');
  assert.equal(res.body.model, 'test-model');
});

test('GET /api/auth-check rejects missing secret', async () => {
  const res = await request('GET', '/api/auth-check');
  assert.equal(res.status, 401);
  assert.match(res.body.error, /Unauthorized/);
});

test('GET /api/auth-check rejects wrong secret', async () => {
  const res = await request('GET', '/api/auth-check', {
    headers: { 'X-Extension-Auth': 'wrong' }
  });
  assert.equal(res.status, 401);
});

test('GET /api/auth-check accepts correct secret', async () => {
  const res = await request('GET', '/api/auth-check', {
    headers: { 'X-Extension-Auth': EXTENSION_SECRET }
  });
  assert.equal(res.status, 200);
  assert.equal(res.body.status, 'authenticated');
});

test('POST /api/detect-ai requires auth', async () => {
  const res = await request('POST', '/api/detect-ai', {
    body: { text: 'x'.repeat(100) }
  });
  assert.equal(res.status, 401);
});

test('POST /api/detect-ai validates body', async () => {
  const res = await request('POST', '/api/detect-ai', {
    headers: { 'X-Extension-Auth': EXTENSION_SECRET },
    body: { sensitivity: 'medium' }
  });
  assert.equal(res.status, 400);
  assert.match(res.body.error, /text/i);
});

test('POST /api/detect-ai returns short-circuit for tiny text', async () => {
  const res = await request('POST', '/api/detect-ai', {
    headers: { 'X-Extension-Auth': EXTENSION_SECRET },
    body: { text: 'too short' }
  });
  assert.equal(res.status, 200);
  assert.equal(res.body.isAI, false);
  assert.match(res.body.reasoning, /too short/i);
});

test('POST /api/detect-ai returns AI verdict from model', async () => {
  queueOpenAIResponse({ is_ai: true, confidence: 0.91, reasoning: 'mechanical phrasing' });
  const res = await request('POST', '/api/detect-ai', {
    headers: { 'X-Extension-Auth': EXTENSION_SECRET },
    body: {
      text: 'In today\'s rapidly evolving digital landscape, leveraging synergies is essential. ' +
            'Furthermore, by harnessing innovative cutting-edge solutions we can unlock unprecedented value.',
      sensitivity: 'medium'
    }
  });
  assert.equal(res.status, 200);
  assert.equal(res.body.isAI, true);
  assert.ok(res.body.confidence > 0.9);
  assert.equal(res.body.reasoning, 'mechanical phrasing');
});

test('POST /api/detect-ai caches identical requests', async () => {
  // First call queues one stub. Second call should NOT consume a stub.
  queueOpenAIResponse({ is_ai: false, confidence: 0.2, reasoning: 'sounds personal' });
  const text = 'My grandmother used to bake these terrible little cookies that smelled like burnt butter ' +
               'and we all pretended to love them. I still kind of miss them, honestly. Weird memory to keep.';
  const first = await request('POST', '/api/detect-ai', {
    headers: { 'X-Extension-Auth': EXTENSION_SECRET },
    body: { text, sensitivity: 'medium' }
  });
  const second = await request('POST', '/api/detect-ai', {
    headers: { 'X-Extension-Auth': EXTENSION_SECRET },
    body: { text, sensitivity: 'medium' }
  });
  assert.equal(first.status, 200);
  assert.equal(second.status, 200);
  assert.equal(second.body.cached, true, 'second call should be served from cache');
  assert.equal(stubResponses.length, 0, 'cache should have prevented a second OpenAI call');
});

test('POST /api/detect-ai surfaces OpenAI error as 5xx', async () => {
  const err = new Error('boom');
  err.status = 401;
  err.code = 'invalid_api_key';
  queueOpenAIResponse(err);
  const res = await request('POST', '/api/detect-ai', {
    headers: { 'X-Extension-Auth': EXTENSION_SECRET },
    body: {
      text: 'A fresh long passage of text that has not been seen before by the cache and is unique enough.'.repeat(2),
      sensitivity: 'medium'
    }
  });
  assert.equal(res.status, 502);
  assert.match(res.body.error, /OpenAI/);
});

// --- 5. Runner --------------------------------------------------------------
(async () => {
  await startServer();
  let failed = 0;
  for (const t of tests) {
    try {
      await t.fn();
      process.stdout.write(`  ok  ${t.name}\n`);
    } catch (err) {
      failed += 1;
      process.stdout.write(`  FAIL ${t.name}\n         ${err.message}\n`);
    }
  }
  await stopServer();
  if (failed > 0) {
    console.error(`\n${failed} test(s) failed.`);
    process.exit(1);
  } else {
    console.log(`\n${tests.length} tests passed.`);
    process.exit(0);
  }
})();
