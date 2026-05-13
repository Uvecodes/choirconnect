'use strict';

(function () {
  const DISMISSED_KEY  = 'cc_pwa_dismissed_until';
  const DISMISS_DAYS   = 14;

  function isDismissed() {
    const until = localStorage.getItem(DISMISSED_KEY);
    return until && Date.now() < parseInt(until, 10);
  }

  function setDismissed() {
    localStorage.setItem(DISMISSED_KEY, Date.now() + DISMISS_DAYS * 864e5);
  }

  // ── Register service worker ─────────────────────────────────────────────────
  if ('serviceWorker' in navigator) {
    // Resolve sw.js URL relative to the manifest link (always points at root)
    const manifestLink = document.querySelector('link[rel="manifest"]');
    const swUrl = manifestLink
      ? manifestLink.href.replace(/manifest\.json$/, 'sw.js')
      : '/sw.js';
    const scopeUrl = manifestLink
      ? manifestLink.href.replace(/manifest\.json$/, '')
      : '/';

    navigator.serviceWorker.register(swUrl, { scope: scopeUrl }).catch(err => {
      console.warn('[PWA] Service worker registration failed:', err);
    });
  }

  // ── Already installed or dismissed → stop ──────────────────────────────────
  const isStandalone = window.matchMedia('(display-mode: standalone)').matches
                    || window.navigator.standalone === true;
  if (isStandalone || isDismissed()) return;

  // ── Platform detection ─────────────────────────────────────────────────────
  const ua    = navigator.userAgent.toLowerCase();
  const isIOS = /iphone|ipad|ipod/.test(ua) && !window.MSStream;

  let deferredPrompt = null;

  // ── Banner HTML ─────────────────────────────────────────────────────────────
  function buildBanner(ios) {
    const div = document.createElement('div');
    div.id = 'pwa-banner';
    div.setAttribute('role', 'dialog');
    div.setAttribute('aria-label', 'Install ChoirConnect');

    if (ios) {
      div.innerHTML = `
        <div class="pwa-banner__icon" aria-hidden="true">♫</div>
        <div class="pwa-banner__text">
          <strong>Install ChoirConnect</strong>
          <span>Tap <svg class="pwa-ios-share" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2"><path d="M4 12v8a2 2 0 002 2h12a2 2 0 002-2v-8M16 6l-4-4-4 4M12 2v13"/></svg> then <em>Add to Home Screen</em></span>
        </div>
        <button class="pwa-banner__dismiss" aria-label="Dismiss install prompt">&times;</button>`;
    } else {
      div.innerHTML = `
        <div class="pwa-banner__icon" aria-hidden="true">♫</div>
        <div class="pwa-banner__text">
          <strong>Install ChoirConnect</strong>
          <span>Access scripts offline, faster &amp; app-like</span>
        </div>
        <div class="pwa-banner__actions">
          <button class="pwa-banner__install btn-pwa-install">Install</button>
          <button class="pwa-banner__dismiss" aria-label="Dismiss install prompt">&times;</button>
        </div>`;
    }
    return div;
  }

  function showBanner(ios) {
    if (document.getElementById('pwa-banner')) return;
    const banner = buildBanner(ios);
    document.body.appendChild(banner);

    requestAnimationFrame(() => {
      requestAnimationFrame(() => banner.classList.add('pwa-banner--visible'));
    });

    function hideBanner() {
      banner.classList.remove('pwa-banner--visible');
      setTimeout(() => banner.remove(), 350);
    }

    banner.querySelector('.pwa-banner__dismiss').addEventListener('click', () => {
      setDismissed();
      hideBanner();
    });

    if (!ios) {
      banner.querySelector('.pwa-banner__install').addEventListener('click', async () => {
        if (!deferredPrompt) return;
        deferredPrompt.prompt();
        const { outcome } = await deferredPrompt.userChoice;
        deferredPrompt = null;
        if (outcome === 'accepted') setDismissed();
        hideBanner();
      });
    }
  }

  // ── Android / Desktop: wait for browser install event ─────────────────────
  if (!isIOS) {
    window.addEventListener('beforeinstallprompt', e => {
      e.preventDefault();
      deferredPrompt = e;
      setTimeout(() => showBanner(false), 4000);
    });

    window.addEventListener('appinstalled', () => {
      setDismissed();
      document.getElementById('pwa-banner')?.remove();
      deferredPrompt = null;
    });
  }

  // ── iOS: show manual instructions after a short delay ─────────────────────
  if (isIOS) {
    setTimeout(() => showBanner(true), 4000);
  }
})();
