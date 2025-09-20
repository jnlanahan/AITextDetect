// Popup script for AI Text Detective extension
class ExtensionPopup {
  constructor() {
    this.enableToggle = document.getElementById('enableToggle');
    this.sensitivitySelect = document.getElementById('sensitivitySelect');
    this.status = document.getElementById('status');
    this.secretInput = document.getElementById('secretInput');
    this.saveSecretBtn = document.getElementById('saveSecret');
    this.init();
  }

  async init() {
    // Load current settings
    await this.loadSettings();
    
    // Set up event listeners
    this.enableToggle.addEventListener('click', () => this.toggleDetection());
    this.sensitivitySelect.addEventListener('change', () => this.updateSensitivity());
    this.saveSecretBtn.addEventListener('click', () => this.saveSecret());
    
    // Update status
    this.updateStatus();
  }

  async loadSettings() {
    try {
      const settings = await chrome.storage.sync.get(['enabled', 'sensitivity', 'backendSecret']);
      
      const isEnabled = settings.enabled !== false; // Default to true
      const sensitivity = settings.sensitivity || 'medium';
      const secret = settings.backendSecret || '';
      
      // Update UI
      this.enableToggle.classList.toggle('active', isEnabled);
      this.sensitivitySelect.value = sensitivity;
      this.secretInput.value = secret ? '••••••••••••' : '';
      
    } catch (error) {
      console.error('Error loading settings:', error);
    }
  }

  async saveSecret() {
    try {
      const secret = this.secretInput.value.trim();
      if (!secret || secret === '••••••••••••') {
        alert('Please enter a valid secret');
        return;
      }
      
      await chrome.storage.sync.set({ backendSecret: secret });
      this.secretInput.value = '••••••••••••';
      alert('Secret saved successfully!');
      
    } catch (error) {
      console.error('Error saving secret:', error);
      alert('Failed to save secret');
    }
  }

  async toggleDetection() {
    try {
      const isCurrentlyEnabled = this.enableToggle.classList.contains('active');
      const newState = !isCurrentlyEnabled;
      
      // Update UI immediately
      this.enableToggle.classList.toggle('active', newState);
      
      // Save to storage
      await chrome.storage.sync.set({ enabled: newState });
      
      // Update status
      this.updateStatus();
      
      // Send message to content script in active tab
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (tab) {
        chrome.tabs.sendMessage(tab.id, {
          action: 'toggleDetection',
          enabled: newState
        }).catch(() => {
          // Content script might not be loaded yet, that's okay
        });
      }
      
    } catch (error) {
      console.error('Error toggling detection:', error);
    }
  }

  async updateSensitivity() {
    try {
      const sensitivity = this.sensitivitySelect.value;
      
      // Save to storage
      await chrome.storage.sync.set({ sensitivity });
      
      // Send message to content script in active tab
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (tab) {
        chrome.tabs.sendMessage(tab.id, {
          action: 'updateSensitivity',
          sensitivity
        }).catch(() => {
          // Content script might not be loaded yet, that's okay
        });
      }
      
    } catch (error) {
      console.error('Error updating sensitivity:', error);
    }
  }

  updateStatus() {
    const isEnabled = this.enableToggle.classList.contains('active');
    
    if (isEnabled) {
      this.status.textContent = 'AI detection is active';
      this.status.className = 'status enabled';
    } else {
      this.status.textContent = 'AI detection is disabled';
      this.status.className = 'status disabled';
    }
  }
}

// Initialize popup when DOM is loaded
document.addEventListener('DOMContentLoaded', () => {
  new ExtensionPopup();
});