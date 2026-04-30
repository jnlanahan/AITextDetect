// AI Text Detective — content script
//
// Strategy:
//   * Do NOT auto-scan every page on load. Auto-scanning was the original
//     design and it ran the user's API budget into the ground. Instead, the
//     user clicks "Scan this page" in the popup, which messages this script.
//   * Find the page's main paragraph-like blocks (p, li, blockquote, article
//     paragraphs) and analyze each one independently so highlights line up
//     with real prose, not with whatever parent happens to wrap a stray
//     text node.
//   * Highlight via inset box-shadow + subtle background tint. Avoids the
//     padding/margin layout shifts the original CSS caused.

(function () {
  if (window.__aiTextDetective) return;
  window.__aiTextDetective = true;

  const MIN_TEXT_LENGTH = 80;
  const MAX_BLOCKS_PER_SCAN = 25;
  const REQUEST_DELAY_MS = 1100;

  const PARAGRAPH_SELECTOR = [
    'p', 'li', 'blockquote', 'article p', 'article li',
    'main p', 'main li', 'div[role="article"] p'
  ].join(',');

  const SKIP_ANCESTOR_SELECTOR = [
    'nav', 'header', 'footer', 'aside', 'form',
    '[role="navigation"]', '[role="banner"]', '[role="contentinfo"]',
    'code', 'pre', '.ai-text-detective-highlight'
  ].join(',');

  const state = {
    scanning: false,
    sensitivity: 'medium',
    activeTooltip: null,
    listenersByElement: new WeakMap()
  };

  chrome.storage.sync.get(['sensitivity']).then((settings) => {
    state.sensitivity = settings.sensitivity || 'medium';
  }).catch(() => {});

  chrome.storage.onChanged.addListener((changes) => {
    if (changes.sensitivity) {
      state.sensitivity = changes.sensitivity.newValue || 'medium';
    }
  });

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message?.action === 'scanPage') {
      scanPage(message.sensitivity || state.sensitivity)
        .then((summary) => sendResponse({ ok: true, ...summary }))
        .catch((err) => sendResponse({ ok: false, error: err.message }));
      return true;
    }
    if (message?.action === 'clearHighlights') {
      clearHighlights();
      sendResponse({ ok: true });
      return false;
    }
  });

  function findCandidateBlocks() {
    const candidates = Array.from(document.querySelectorAll(PARAGRAPH_SELECTOR));
    const seen = new Set();
    const blocks = [];

    for (const el of candidates) {
      if (blocks.length >= MAX_BLOCKS_PER_SCAN) break;
      if (seen.has(el)) continue;
      if (el.closest(SKIP_ANCESTOR_SELECTOR)) continue;
      if (el.classList.contains('ai-text-detective-highlight')) continue;

      const text = (el.innerText || el.textContent || '').trim();
      if (text.length < MIN_TEXT_LENGTH) continue;

      // De-duplicate when an ancestor already covers the same text.
      let isNested = false;
      for (const existing of blocks) {
        if (existing.contains(el) || el.contains(existing)) {
          isNested = true;
          break;
        }
      }
      if (isNested) continue;

      seen.add(el);
      blocks.push(el);
    }
    return blocks;
  }

  async function scanPage(sensitivity) {
    if (state.scanning) {
      return { analyzed: 0, flagged: 0, skipped: 'already scanning' };
    }
    state.scanning = true;
    notifyPopup({ kind: 'scanStarted' });

    let analyzed = 0;
    let flagged = 0;
    let lastError = null;

    try {
      const blocks = findCandidateBlocks();
      notifyPopup({ kind: 'scanProgress', total: blocks.length, analyzed: 0, flagged: 0 });

      for (const block of blocks) {
        const text = (block.innerText || block.textContent || '').trim();
        if (text.length < MIN_TEXT_LENGTH) continue;

        try {
          const result = await chrome.runtime.sendMessage({
            action: 'detectAI',
            text,
            sensitivity
          });

          if (!result) continue;
          if (result.error) {
            lastError = result.error;
            continue;
          }

          analyzed += 1;
          if (result.isAI && result.confidence >= confidenceThreshold(sensitivity)) {
            applyHighlight(block, result.confidence, result.reasoning);
            flagged += 1;
          }
        } catch (err) {
          lastError = err.message;
        }

        notifyPopup({ kind: 'scanProgress', total: blocks.length, analyzed, flagged });
        await sleep(REQUEST_DELAY_MS);
      }
    } finally {
      state.scanning = false;
      notifyPopup({ kind: 'scanFinished', analyzed, flagged, error: lastError });
    }

    return { analyzed, flagged, error: lastError };
  }

  function confidenceThreshold(sensitivity) {
    if (sensitivity === 'low') return 0.75;
    if (sensitivity === 'high') return 0.45;
    return 0.6;
  }

  function applyHighlight(element, confidence, reasoning) {
    if (!element || element.classList.contains('ai-text-detective-highlight')) return;

    element.classList.add('ai-text-detective-highlight');
    const pct = Math.round(confidence * 100);
    element.setAttribute('data-ai-confidence', String(pct));
    if (reasoning) element.setAttribute('data-ai-reasoning', reasoning);

    // Color shifts from yellow (low) through orange to red (very high).
    const [r, g, b] = confidenceColor(pct);
    element.style.setProperty('--ai-rgb', `${r}, ${g}, ${b}`);

    const onEnter = (e) => showTooltip(e.currentTarget, confidence, reasoning);
    const onLeave = () => hideTooltip();
    element.addEventListener('mouseenter', onEnter);
    element.addEventListener('mouseleave', onLeave);
    state.listenersByElement.set(element, { onEnter, onLeave });
  }

  function confidenceColor(pct) {
    if (pct < 60) return [255, 196, 0];
    if (pct < 80) return [255, 145, 0];
    return [220, 38, 38];
  }

  function clearHighlights() {
    hideTooltip();
    const els = document.querySelectorAll('.ai-text-detective-highlight');
    els.forEach((el) => {
      const handlers = state.listenersByElement.get(el);
      if (handlers) {
        el.removeEventListener('mouseenter', handlers.onEnter);
        el.removeEventListener('mouseleave', handlers.onLeave);
        state.listenersByElement.delete(el);
      }
      el.classList.remove('ai-text-detective-highlight');
      el.removeAttribute('data-ai-confidence');
      el.removeAttribute('data-ai-reasoning');
      el.style.removeProperty('--ai-rgb');
    });
  }

  function showTooltip(target, confidence, reasoning) {
    hideTooltip();
    const tooltip = document.createElement('div');
    tooltip.className = 'ai-text-detective-tooltip';

    const header = document.createElement('div');
    header.className = 'ai-text-detective-tooltip__header';
    header.textContent = `AI likelihood: ${Math.round(confidence * 100)}%`;

    const body = document.createElement('div');
    body.className = 'ai-text-detective-tooltip__body';
    body.textContent = reasoning || 'AI-style patterns were detected in this passage.';

    tooltip.appendChild(header);
    tooltip.appendChild(body);
    document.body.appendChild(tooltip);

    const rect = target.getBoundingClientRect();
    const margin = 8;
    let top = rect.top + window.scrollY - tooltip.offsetHeight - margin;
    if (top < window.scrollY) top = rect.bottom + window.scrollY + margin;

    let left = rect.left + window.scrollX;
    const maxLeft = window.scrollX + window.innerWidth - tooltip.offsetWidth - margin;
    if (left > maxLeft) left = maxLeft;
    if (left < window.scrollX + margin) left = window.scrollX + margin;

    tooltip.style.top = `${top}px`;
    tooltip.style.left = `${left}px`;
    requestAnimationFrame(() => tooltip.classList.add('is-visible'));

    state.activeTooltip = tooltip;
  }

  function hideTooltip() {
    if (state.activeTooltip) {
      state.activeTooltip.remove();
      state.activeTooltip = null;
    }
  }

  function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  function notifyPopup(payload) {
    chrome.runtime.sendMessage({ action: 'scanStatus', ...payload }).catch(() => {});
  }
})();
