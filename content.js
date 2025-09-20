// AI Text Detection Content Script
class AITextDetector {
  constructor() {
    this.isEnabled = true;
    this.sensitivity = 'medium';
    this.processedNodes = new Set();
    this.tooltip = null;
    this.init();
  }

  async init() {
    // Get settings from storage
    const settings = await chrome.storage.sync.get(['enabled', 'sensitivity']);
    this.isEnabled = settings.enabled !== false;
    this.sensitivity = settings.sensitivity || 'medium';

    if (this.isEnabled) {
      this.startDetection();
    }

    // Listen for settings changes
    chrome.storage.onChanged.addListener((changes) => {
      if (changes.enabled) {
        this.isEnabled = changes.enabled.newValue;
        this.toggleDetection();
      }
      if (changes.sensitivity) {
        this.sensitivity = changes.sensitivity.newValue;
        this.reprocessPage();
      }
    });
  }

  startDetection() {
    // Process existing content
    this.processTextNodes(document.body);
    
    // Set up observer for dynamic content
    this.observer = new MutationObserver((mutations) => {
      mutations.forEach((mutation) => {
        mutation.addedNodes.forEach((node) => {
          if (node.nodeType === Node.ELEMENT_NODE) {
            this.processTextNodes(node);
          }
        });
      });
    });

    this.observer.observe(document.body, {
      childList: true,
      subtree: true
    });

    document.body.classList.remove('ai-detection-disabled');
  }

  stopDetection() {
    if (this.observer) {
      this.observer.disconnect();
    }
    
    // Remove all highlights
    document.querySelectorAll('.ai-text-highlight').forEach(el => {
      el.classList.remove('ai-text-highlight');
      el.removeEventListener('mouseenter', this.showTooltip);
      el.removeEventListener('mouseleave', this.hideTooltip);
    });

    document.body.classList.add('ai-detection-disabled');
  }

  toggleDetection() {
    if (this.isEnabled) {
      this.startDetection();
    } else {
      this.stopDetection();
    }
  }

  reprocessPage() {
    this.processedNodes.clear();
    document.querySelectorAll('.ai-text-highlight').forEach(el => {
      el.classList.remove('ai-text-highlight');
    });
    this.processTextNodes(document.body);
  }

  processTextNodes(element) {
    const walker = document.createTreeWalker(
      element,
      NodeFilter.SHOW_TEXT,
      {
        acceptNode: (node) => {
          // Skip script, style, and other non-content elements
          const parent = node.parentElement;
          if (!parent) return NodeFilter.FILTER_REJECT;
          
          const tagName = parent.tagName.toLowerCase();
          if (['script', 'style', 'meta', 'link', 'head'].includes(tagName)) {
            return NodeFilter.FILTER_REJECT;
          }

          // Skip if already processed
          if (this.processedNodes.has(node)) {
            return NodeFilter.FILTER_REJECT;
          }

          // Only process substantial text (more than 50 characters)
          const text = node.textContent.trim();
          if (text.length < 50) {
            return NodeFilter.FILTER_REJECT;
          }

          return NodeFilter.FILTER_ACCEPT;
        }
      }
    );

    const textNodes = [];
    let node;
    while (node = walker.nextNode()) {
      textNodes.push(node);
    }

    // Process nodes in batches to avoid overwhelming the API
    this.processBatch(textNodes);
  }

  async processBatch(textNodes) {
    // Group nearby text nodes into paragraphs to reduce API calls
    const paragraphs = this.groupTextNodes(textNodes);
    
    // Process paragraphs with delays to avoid overwhelming the API
    for (let i = 0; i < paragraphs.length; i++) {
      await this.analyzeParagraph(paragraphs[i]);
      
      // Delay between API calls to be respectful
      if (i < paragraphs.length - 1) {
        await new Promise(resolve => setTimeout(resolve, 500));
      }
    }
  }

  groupTextNodes(textNodes) {
    const paragraphs = [];
    let currentParagraph = [];
    let currentLength = 0;
    
    for (const node of textNodes) {
      const text = node.textContent.trim();
      
      // Skip if too short
      if (text.length < 50) {
        this.processedNodes.add(node);
        continue;
      }
      
      // Start new paragraph if current one is too long or we have enough content
      if (currentLength > 1000 || (currentParagraph.length > 0 && currentLength > 300)) {
        if (currentParagraph.length > 0) {
          paragraphs.push(currentParagraph);
        }
        currentParagraph = [];
        currentLength = 0;
      }
      
      currentParagraph.push({
        node: node,
        text: text,
        element: node.parentElement
      });
      currentLength += text.length;
    }
    
    // Add final paragraph
    if (currentParagraph.length > 0) {
      paragraphs.push(currentParagraph);
    }
    
    return paragraphs;
  }

  async analyzeParagraph(nodeGroup) {
    // Mark all nodes as processed
    nodeGroup.forEach(({ node }) => this.processedNodes.add(node));
    
    // Combine text from the group
    const combinedText = nodeGroup.map(({ text }) => text).join('\n\n');
    
    if (combinedText.length < 100) return;

    try {
      const result = await chrome.runtime.sendMessage({
        action: 'detectAI',
        text: combinedText,
        sensitivity: this.sensitivity
      });

      if (result && result.isAI && result.confidence > this.getConfidenceThreshold()) {
        // Highlight all elements in the group
        nodeGroup.forEach(({ element }) => {
          this.highlightText(element, result.confidence);
        });
      }
    } catch (error) {
      console.debug('AI detection error:', error);
    }
  }

  getConfidenceThreshold() {
    const thresholds = {
      'low': 0.3,
      'medium': 0.6,
      'high': 0.8
    };
    return thresholds[this.sensitivity] || 0.6;
  }

  highlightText(element, confidence) {
    if (!element || element.classList.contains('ai-text-highlight')) return;

    // Add highlighting to the element
    element.classList.add('ai-text-highlight');
    element.setAttribute('data-ai-confidence', Math.round(confidence * 100));
    
    // Add hover events for tooltip
    element.addEventListener('mouseenter', (e) => this.showTooltip(e, confidence));
    element.addEventListener('mouseleave', () => this.hideTooltip());
  }

  showTooltip(event, confidence) {
    this.hideTooltip(); // Remove any existing tooltip
    
    this.tooltip = document.createElement('div');
    this.tooltip.className = 'ai-text-tooltip';
    this.tooltip.textContent = `AI Detected (${Math.round(confidence * 100)}% confidence)`;
    
    document.body.appendChild(this.tooltip);
    
    const rect = event.target.getBoundingClientRect();
    this.tooltip.style.left = rect.left + 'px';
    this.tooltip.style.top = (rect.top - 30) + 'px';
    
    // Show tooltip with animation
    setTimeout(() => {
      if (this.tooltip) {
        this.tooltip.classList.add('show');
      }
    }, 10);
  }

  hideTooltip() {
    if (this.tooltip) {
      this.tooltip.remove();
      this.tooltip = null;
    }
  }
}

// Initialize the detector when the page loads
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', () => {
    new AITextDetector();
  });
} else {
  new AITextDetector();
}