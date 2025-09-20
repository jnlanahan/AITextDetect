// Background Service Worker for AI Text Detection
// Uses secure backend proxy to avoid exposing API keys in browser

class AIDetectionService {
  constructor() {
    this.backendUrl = 'http://127.0.0.1:3000/api';
    this.cache = new Map();
    this.init();
  }

  async init() {
    // Listen for messages from content scripts
    chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
      if (request.action === 'detectAI') {
        this.handleAIDetection(request.text, request.sensitivity)
          .then(sendResponse)
          .catch(error => {
            console.error('AI detection error:', error);
            sendResponse({ error: error.message });
          });
        return true; // Will respond asynchronously
      }
    });
  }

  async getExtensionSecret() {
    try {
      const result = await chrome.storage.sync.get(['backendSecret']);
      return result.backendSecret;
    } catch (error) {
      console.error('Failed to get backend secret:', error);
      return null;
    }
  }

  async handleAIDetection(text, sensitivity = 'medium') {
    // Check cache first
    const cacheKey = this.generateCacheKey(text, sensitivity);
    if (this.cache.has(cacheKey)) {
      return this.cache.get(cacheKey);
    }

    try {
      const result = await this.detectAIText(text, sensitivity);
      
      // Cache successful results for 30 minutes
      if (!result.error) {
        this.cache.set(cacheKey, result);
        setTimeout(() => this.cache.delete(cacheKey), 1800000);
      }
      
      return result;
    } catch (error) {
      console.error('AI detection failed:', error);
      return { isAI: false, confidence: 0, error: error.message };
    }
  }

  async detectAIText(text, sensitivity) {
    // Validate text length
    if (!text || text.length < 50) {
      return { isAI: false, confidence: 0, reasoning: 'Text too short for analysis' };
    }

    // Get the secret from storage
    const secret = await this.getExtensionSecret();
    if (!secret) {
      return { isAI: false, confidence: 0, error: 'Backend secret not configured. Please set it in the extension popup.' };
    }

    const response = await fetch(`${this.backendUrl}/detect-ai`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Extension-Auth': secret
      },
      body: JSON.stringify({
        text: text,
        sensitivity: sensitivity
      })
    });

    if (!response.ok) {
      if (response.status === 429) {
        throw new Error('Rate limit exceeded. Please wait before making more requests.');
      }
      throw new Error(`Backend request failed: ${response.status}`);
    }

    const result = await response.json();
    return result;
  }

  generateCacheKey(text, sensitivity) {
    // Include sensitivity in cache key to handle sensitivity changes
    let hash = 0;
    const input = text.substring(0, 500) + sensitivity;
    for (let i = 0; i < input.length; i++) {
      const char = input.charCodeAt(i);
      hash = ((hash << 5) - hash) + char;
      hash = hash & hash; // Convert to 32bit integer
    }
    return hash.toString();
  }
}

// Initialize the service
new AIDetectionService();