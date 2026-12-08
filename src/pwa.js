// Installable-app plumbing: the manifest and the service worker in index.html
// make Dirt Village a real app the player can install and run in its own
// window, offline. This module owns the install prompt and answers the one
// question the interface asks: can the player install right now?

const listeners = new Set();
let deferredPrompt = null;

function emit() {
  for (const listener of listeners) listener(!!deferredPrompt);
}

/// Registers the offline shell if the browser allows it. Failures are not
/// fatal — the game runs the same online — so they only warn.
export function registerServiceWorker() {
  if (!('serviceWorker' in navigator)) return;
  navigator.serviceWorker.register('./sw.js').catch((error) => {
    console.warn('[pwa] service worker unavailable:', error.message);
  });
}

/// Subscribe to "install became (un)available", for showing the install
/// button. Returns an unsubscribe function.
export function onInstallAvailable(callback) {
  listeners.add(callback);
  return () => listeners.delete(callback);
}

/// Shows the browser's install prompt. Resolves 'accepted', 'dismissed', or
/// 'unavailable' when the browser has no prompt to show.
export async function installApp() {
  if (!deferredPrompt) return 'unavailable';
  deferredPrompt.prompt();
  const choice = await deferredPrompt.userChoice;
  if (choice.outcome === 'accepted') {
    deferredPrompt = null;
    emit();
  }
  return choice.outcome;
}

window.addEventListener('beforeinstallprompt', (event) => {
  // The default mini-infobar would fight the install button; the game has its
  // own, styled to match.
  event.preventDefault();
  deferredPrompt = event;
  emit();
});

window.addEventListener('appinstalled', () => {
  deferredPrompt = null;
  emit();
});