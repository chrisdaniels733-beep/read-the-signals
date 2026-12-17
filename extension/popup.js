// Read the Signals — popup. One toggle, stored locally. No network calls.
(function () {
  'use strict';
  const box = document.getElementById('enabled');
  if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local) {
    chrome.storage.local.get({ rtsEnabled: true }, v => { box.checked = !!v.rtsEnabled; });
    box.addEventListener('change', () => {
      chrome.storage.local.set({ rtsEnabled: box.checked });
    });
  }
})();
