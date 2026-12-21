// Automatic updates. When you deploy a new version to the server, every till picks it up by itself:
// - the server tells each till the latest version at check-in (every minute),
// - the till downloads the new files in the background (it keeps working offline meanwhile),
// - it switches over at a quiet moment: no sale in progress, no window open, nobody typing.
import { APP_VERSION } from './license.js';

const CHECK_EVERY = 30 * 60000;
let reg = null;
let ready = false;

export function startUpdates({ isSafe, onUpdated }) {
  if (!('serviceWorker' in navigator)) return;
  let hadController = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' }).then((r) => { reg = r; }).catch(() => {});
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadController) { hadController = true; return; } // first install, not an update
    ready = true;
    apply();
  });
  const apply = () => {
    if (!ready || !isSafe()) return;
    ready = false;
    try { sessionStorage.setItem('tengesa-updated-from', APP_VERSION); } catch {}
    location.reload();
  };
  setInterval(apply, 4000);
  setInterval(checkNow, CHECK_EVERY);
  // After the reload: say so once.
  try {
    const from = sessionStorage.getItem('tengesa-updated-from');
    if (from) { sessionStorage.removeItem('tengesa-updated-from'); if (from !== APP_VERSION) onUpdated(APP_VERSION); }
  } catch {}
}

export function checkNow() { if (reg) reg.update().catch(() => {}); }

// Called with the version the server says is current.
export function serverVersion(v) { if (v && v !== APP_VERSION) checkNow(); }
