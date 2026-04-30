// AI Text Detective — popup script
const els = {
  sensitivity: document.getElementById('sensitivity'),
  secret: document.getElementById('secret'),
  saveSecretBtn: document.getElementById('saveSecretBtn'),
  testBtn: document.getElementById('testBtn'),
  scanBtn: document.getElementById('scanBtn'),
  clearBtn: document.getElementById('clearBtn'),
  scanStatus: document.getElementById('scanStatus'),
  secretStatus: document.getElementById('secretStatus')
};

document.addEventListener('DOMContentLoaded', init);

async function init() {
  const settings = await chrome.storage.sync.get(['sensitivity', 'backendSecret']);
  els.sensitivity.value = settings.sensitivity || 'medium';
  renderSecretStatus(settings.backendSecret);

  els.sensitivity.addEventListener('change', async () => {
    await chrome.storage.sync.set({ sensitivity: els.sensitivity.value });
  });

  els.saveSecretBtn.addEventListener('click', saveSecret);
  els.testBtn.addEventListener('click', testConnection);
  els.scanBtn.addEventListener('click', scanActiveTab);
  els.clearBtn.addEventListener('click', clearActiveTab);

  // Listen for status updates the content script forwards via the background.
  chrome.runtime.onMessage.addListener((message) => {
    if (message?.action !== 'scanStatus') return;
    if (message.kind === 'scanStarted') {
      setStatus('Scanning page...', 'warn');
    } else if (message.kind === 'scanProgress') {
      setStatus(`Analyzed ${message.analyzed}/${message.total} blocks (${message.flagged} flagged)`, 'warn');
    } else if (message.kind === 'scanFinished') {
      const tone = message.error ? 'bad' : 'good';
      const msg = message.error
        ? `Done with errors: ${message.error}`
        : `Done. Analyzed ${message.analyzed} block(s), flagged ${message.flagged}.`;
      setStatus(msg, tone);
    }
  });
}

function renderSecretStatus(secret) {
  if (secret && typeof secret === 'string' && secret.length > 0) {
    const tail = secret.slice(-4);
    els.secretStatus.textContent = `Secret saved (ends in ...${tail}).`;
    els.secretStatus.className = 'secret-status set';
  } else {
    els.secretStatus.textContent = 'No secret saved.';
    els.secretStatus.className = 'secret-status unset';
  }
}

async function saveSecret() {
  const secret = els.secret.value.trim();
  if (!secret) {
    setStatus('Enter the secret printed by the backend server.', 'bad');
    return;
  }
  await chrome.storage.sync.set({ backendSecret: secret });
  els.secret.value = '';
  renderSecretStatus(secret);
  setStatus('Secret saved.', 'good');
}

async function testConnection() {
  setStatus('Testing connection...', 'warn');
  const response = await chrome.runtime.sendMessage({ action: 'testConnection' });
  if (response?.ok) {
    setStatus(`Backend reachable (model: ${response.model || 'unknown'}).`, 'good');
  } else {
    setStatus(response?.error || 'Connection failed.', 'bad');
  }
}

async function scanActiveTab() {
  const tab = await getActiveTab();
  if (!tab) {
    setStatus('No active tab.', 'bad');
    return;
  }
  if (!isScannableUrl(tab.url)) {
    setStatus('Cannot scan this page (chrome:// and similar internal pages are blocked).', 'bad');
    return;
  }

  setStatus('Starting scan...', 'warn');
  try {
    const response = await chrome.tabs.sendMessage(tab.id, {
      action: 'scanPage',
      sensitivity: els.sensitivity.value
    });
    if (!response) {
      setStatus('No response from page. Reload the tab and try again.', 'bad');
      return;
    }
    if (!response.ok) {
      setStatus(response.error || 'Scan failed.', 'bad');
    }
    // The "scanFinished" message will set the final status on its own.
  } catch (err) {
    setStatus(`Could not start scan: ${err.message}`, 'bad');
  }
}

async function clearActiveTab() {
  const tab = await getActiveTab();
  if (!tab || !isScannableUrl(tab.url)) return;
  try {
    await chrome.tabs.sendMessage(tab.id, { action: 'clearHighlights' });
    setStatus('Highlights cleared.', 'good');
  } catch (_) {
    // Ignore — content script may not be loaded.
    setStatus('No highlights to clear.', 'warn');
  }
}

function isScannableUrl(url) {
  if (!url) return false;
  return /^https?:|^file:/.test(url);
}

async function getActiveTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab;
}

function setStatus(text, tone) {
  els.scanStatus.textContent = text;
  els.scanStatus.className = `status${tone ? ' ' + tone : ''}`;
}
