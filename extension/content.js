// Isolated-world script: one controller per top-level document, including when
// the worker reinjects it into a tab that was already open on enable/reload.
(() => {
  if (globalThis.unrotOverlay) return;
  globalThis.unrotOverlay = true;

  const theme = matchMedia('(prefers-color-scheme: dark)');
  let overlay, frame, previousFocus, stopped = false;
  const inertElements = new Map();

  function updateTheme() {
    if (!overlay) return;
    overlay.style.setProperty('background-color', theme.matches ? '#000' : '#fff', 'important');
    // The embedded page inherits a color scheme; set it from the device rather
    // than allowing the underlying site's own theme to override it.
    overlay.style.setProperty('color-scheme', theme.matches ? 'dark' : 'light', 'important');
  }

  function mount() {
    if (!overlay || !document.documentElement) return;
    if (!overlay.isConnected) {
      document.documentElement.append(overlay);
      // The top layer also covers pages with transformed roots/high z-indices.
      overlay.showPopover();
      frame.focus();
    }
    for (const element of document.documentElement.children) {
      if (element === overlay || inertElements.has(element)) continue;
      inertElements.set(element, element.inert);
      element.inert = true;
    }
  }
  const observer = new MutationObserver(mount);

  function remove() {
    observer.disconnect();
    const restoreFocus = overlay && (document.activeElement === overlay || document.activeElement === frame);
    overlay?.remove();
    overlay = frame = null;
    for (const [element, inert] of inertElements) element.inert = inert;
    inertElements.clear();
    if (restoreFocus && previousFocus?.isConnected) previousFocus.focus({ preventScroll: true });
    previousFocus = null;
  }

  function apply(state) {
    if (stopped || !state?.ok) return;
    // Ignore a response for a document/SPA URL that has since changed.
    if (state.url !== location.href) return;
    if (!state.blocked) { remove(); return; }
    const src = chrome.runtime.getURL(`blocked.html#${location.href}`);
    if (overlay) {
      if (frame.src !== src) frame.src = src;
      return;
    }
    previousFocus = document.activeElement;
    overlay = document.createElement('div');
    overlay.id = 'unrot-overlay';
    overlay.setAttribute('popover', 'manual');
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-label', 'Unrot focus boundary');
    overlay.setAttribute('aria-modal', 'true');
    // Important inline declarations isolate the host from the page's CSS.
    const styles = {
      all: 'initial', position: 'fixed', top: '0px', right: '0px', bottom: '0px', left: '0px',
      'z-index': '2147483647', display: 'block', margin: '0px', padding: '5px', border: '0px',
      width: '100%', height: '100%', 'max-width': 'none', 'max-height': 'none',
      'box-sizing': 'border-box', overflow: 'hidden', opacity: '1', visibility: 'visible',
      'pointer-events': 'auto', transform: 'none', filter: 'none', isolation: 'isolate',
    };
    for (const [name, value] of Object.entries(styles)) overlay.style.setProperty(name, value, 'important');
    const shadow = overlay.attachShadow({ mode: 'open' });
    frame = document.createElement('iframe');
    Object.assign(frame.style, { display: 'block', width: '100%', height: '100%', border: '0', margin: '0', padding: '0' });
    frame.title = 'Unrot · Back to what matters';
    frame.referrerPolicy = 'no-referrer';
    frame.src = src;
    shadow.append(frame);
    updateTheme();
    observer.observe(document, { childList: true, subtree: true });
    mount();
  }

  function alive() {
    if (chrome.runtime?.id) return true;
    stopped = true;
    remove();
    clearInterval(lifecycleTimer);
    clearInterval(refreshTimer);
    theme.removeEventListener('change', updateTheme);
    window.removeEventListener('pageshow', refresh);
    document.removeEventListener('visibilitychange', checkVisibility);
    return false;
  }
  async function refresh() {
    if (!alive()) return;
    try { apply(await chrome.runtime.sendMessage({ type: 'blockState' })); }
    catch { alive(); } // Transient worker failures should not dismiss a block.
  }
  function checkVisibility() { if (!document.hidden) refresh(); }
  chrome.runtime.onMessage.addListener((message, sender, respond) => {
    if (sender.id !== chrome.runtime.id || message.type !== 'blockState') return;
    apply({ ok: true, ...message });
    respond({ ok: true });
  });
  theme.addEventListener('change', updateTheme);
  window.addEventListener('pageshow', refresh);
  document.addEventListener('visibilitychange', checkVisibility);
  // Disabling/uninstalling invalidates the extension context, but leaves its
  // injected DOM behind. Remove that DOM without reloading the original page.
  const lifecycleTimer = setInterval(alive, 1000);
  const refreshTimer = setInterval(refresh, 30000);
  refresh();
})();
