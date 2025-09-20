// Secure backend proxy for AI text detection
// the newest OpenAI model is "gpt-5" which was released August 7, 2025. do not change this unless explicitly requested by the user
const express = require('express');
const cors = require('cors');
const OpenAI = require('openai');

const app = express();
const port = 3000;

// Security: Generate random secret for extension authentication
const crypto = require('crypto');
const EXTENSION_SECRET = process.env.EXTENSION_SECRET || 
  crypto.randomBytes(16).toString('base64url');

// Check for API key on startup
if (!process.env.OPENAI_API_KEY) {
  console.error('FATAL: OPENAI_API_KEY environment variable is required');
  process.exit(1);
}

// Initialize OpenAI with API key from environment
const openai = new OpenAI({
  apiKey: process.env.OPENAI_API_KEY
});

// Middleware - CORS restricted to browser extensions only
app.use(cors({
  origin: (origin, callback) => {
    // Allow browser extensions and no origin (for same-origin requests)
    if (!origin || origin.startsWith('chrome-extension://') || origin.startsWith('moz-extension://')) {
      callback(null, true);
    } else {
      callback(new Error('Not allowed by CORS'));
    }
  },
  credentials: false,
  allowedHeaders: ['Content-Type', 'X-Extension-Auth']
}));
app.use(express.json({ limit: '2mb' }));

// Authentication middleware
function authenticateExtension(req, res, next) {
  const authHeader = req.headers['x-extension-auth'];
  if (authHeader !== EXTENSION_SECRET) {
    return res.status(401).json({ error: 'Unauthorized' });
  }
  next();
}

// Rate limiting and caching
const cache = new Map();
const userRequests = new Map();

// Rate limiting: max 10 requests per minute per user
const RATE_LIMIT = 10;
const RATE_WINDOW = 60000; // 1 minute

function checkRateLimit(userKey) {
  const now = Date.now();
  const userHistory = userRequests.get(userKey) || [];
  
  // Remove old requests outside the window
  const validRequests = userHistory.filter(time => now - time < RATE_WINDOW);
  
  if (validRequests.length >= RATE_LIMIT) {
    return false;
  }
  
  validRequests.push(now);
  userRequests.set(userKey, validRequests);
  return true;
}

function generateCacheKey(text, sensitivity) {
  const textHash = Buffer.from(text.substring(0, 500)).toString('base64');
  return `${textHash}_${sensitivity}`;
}

async function detectAIText(text, sensitivity = 'medium') {
  // Validate and clean input
  if (!text || typeof text !== 'string' || text.length < 50) {
    return { isAI: false, confidence: 0, error: 'Text too short for analysis' };
  }

  // Truncate very long text to avoid API limits
  const maxLength = 2000;
  const analysisText = text.length > maxLength ? text.substring(0, maxLength) + '...' : text;

  const sensitivityInstructions = {
    'low': 'Be very conservative - only flag text that is extremely obviously AI-generated with clear robotic patterns.',
    'medium': 'Use balanced judgment - flag text that shows moderate signs of AI generation patterns.',
    'high': 'Be more sensitive - flag text that shows reasonable signs of potential AI generation.'
  };

  const prompt = `Analyze this text to determine if it was likely written by AI:

"${analysisText}"

${sensitivityInstructions[sensitivity] || sensitivityInstructions.medium}

Look for AI patterns like:
- Overly formal or robotic tone
- Repetitive sentence structures  
- Generic templated phrasing
- Lack of personal voice
- Perfect grammar without natural flow
- Buzzword-heavy content

Respond with JSON only in this format:
{
  "is_ai": boolean,
  "confidence": number_between_0_and_1,
  "reasoning": "brief_explanation"
}`;

  try {
    const response = await openai.chat.completions.create({
      model: process.env.OPENAI_MODEL || 'gpt-4o-mini',
      messages: [
        {
          role: 'system',
          content: 'You are an expert at detecting AI-generated text. Analyze the given text and respond with JSON only.'
        },
        {
          role: 'user',
          content: prompt
        }
      ],
      response_format: { type: 'json_object' },
      max_tokens: 150
    });

    let result;
    try {
      result = JSON.parse(response.choices[0].message.content);
    } catch (parseError) {
      console.warn('Failed to parse OpenAI response as JSON:', parseError);
      return { 
        isAI: false, 
        confidence: 0, 
        reasoning: 'Unable to parse AI response' 
      };
    }
    
    return {
      isAI: result.is_ai || false,
      confidence: Math.max(0, Math.min(1, result.confidence || 0)),
      reasoning: result.reasoning || ''
    };
  } catch (error) {
    console.error('OpenAI API error:', error);
    return { 
      isAI: false, 
      confidence: 0, 
      error: 'Analysis temporarily unavailable' 
    };
  }
}

// Main detection endpoint
app.post('/api/detect-ai', authenticateExtension, async (req, res) => {
  try {
    const { text, sensitivity = 'medium' } = req.body;
    const userKey = req.ip; // Simple user identification

    // Rate limiting
    if (!checkRateLimit(userKey)) {
      return res.status(429).json({
        error: 'Rate limit exceeded. Please wait before making more requests.'
      });
    }

    // Validate input
    if (!text || typeof text !== 'string') {
      return res.status(400).json({
        error: 'Text is required'
      });
    }

    if (text.length < 50) {
      return res.json({
        isAI: false,
        confidence: 0,
        reasoning: 'Text too short for reliable analysis'
      });
    }

    // Check cache
    const cacheKey = generateCacheKey(text, sensitivity);
    if (cache.has(cacheKey)) {
      return res.json(cache.get(cacheKey));
    }

    // Perform AI detection
    const result = await detectAIText(text, sensitivity);

    // Cache successful results for 1 hour
    if (!result.error) {
      cache.set(cacheKey, result);
      setTimeout(() => cache.delete(cacheKey), 3600000);
    }

    res.json(result);

  } catch (error) {
    console.error('Detection error:', error);
    res.status(500).json({
      error: 'Internal server error'
    });
  }
});

// Health check endpoint
app.get('/api/health', (req, res) => {
  res.json({ 
    status: 'healthy',
    version: '1.0.0',
    timestamp: new Date().toISOString()
  });
});


// Start server
app.listen(port, '127.0.0.1', () => {
  console.log(`AI Detection API server running at http://127.0.0.1:${port}`);
  console.log('Endpoints:');
  console.log(`  POST /api/detect-ai - AI text detection`);
  console.log(`  GET  /api/health - Health check`);
  console.log('');
  if (!process.env.EXTENSION_SECRET) {
    console.log('='.repeat(60));
    console.log('DEVELOPMENT MODE - Extension Secret:');
    console.log(EXTENSION_SECRET);
    console.log('Copy this to your extension popup settings.');
    console.log('For production, set EXTENSION_SECRET environment variable.');
    console.log('='.repeat(60));
  }
});