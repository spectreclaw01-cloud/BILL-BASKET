(() => {
  'use strict';

  const storageKey = 'billBasketPendingInvite';
  let code;

  function readInviteFragment() {
    const fragment = window.location.hash.match(/^#invite=([a-f0-9]{32})$/i);
    if (!fragment) return false;
    code = fragment[1].toLowerCase();
    try { sessionStorage.setItem(storageKey, code); } catch {}
    history.replaceState(history.state, '', window.location.pathname + window.location.search);
    return true;
  }

  if (!readInviteFragment()) {
    try { code = sessionStorage.getItem(storageKey); } catch {}
  }

  function fillCode() {
    const input = document.getElementById('invite-code');
    if (input && /^[a-f0-9]{32}$/.test(code || '')) input.value = code;
    if (document.querySelector('[data-household-app]')) {
      try { sessionStorage.removeItem(storageKey); } catch {}
    }
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', fillCode, { once: true });
  else fillCode();
  window.addEventListener('hashchange', () => {
    if (readInviteFragment()) fillCode();
  });
})();
