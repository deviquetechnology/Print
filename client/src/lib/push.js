import { api } from './api';

/**
 * Notifications that work when the tab is in the background, closed, or the phone is locked.
 * - Socket.IO  : instant while the page is open
 * - Web Push   : through the service worker, even with the page closed (needs VAPID keys on the server)
 * Browsers only show the permission popup after a TAP, so enablePush() must run from a button.
 * iPhone: Web Push works only after "Add To Home Screen" (iOS 16.4+).
 */
export const pushSupported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
export const isIos = () => /iphone|ipad|ipod/i.test(navigator.userAgent);
export const isStandalone = () => window.matchMedia?.('(display-mode: standalone)').matches || window.navigator.standalone === true;

let regPromise = null;
export function registerSW() {
  if (!('serviceWorker' in navigator)) return Promise.resolve(null);
  if (!regPromise) regPromise = navigator.serviceWorker.register('/sw.js').catch(() => null);
  return regPromise;
}

function b64ToBytes(b64) {
  const pad = '='.repeat((4 - (b64.length % 4)) % 4);
  const raw = atob((b64 + pad).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}

/**
 * who: 'shop' -> this device rings for new jobs
 * { jobId, key } -> customer phone rings when the order is printed
 * Returns 'on' | 'denied' | 'unsupported' | 'ios-install' | 'local-only'
 */
export async function enablePush(target) {
  if (!('Notification' in window)) return isIos() && !isStandalone() ? 'ios-install' : 'unsupported';
  const perm = Notification.permission === 'granted' ? 'granted' : await Notification.requestPermission();
  if (perm !== 'granted') return 'denied';
  if (!pushSupported()) return isIos() && !isStandalone() ? 'ios-install' : 'local-only';
  const reg = await registerSW();
  if (!reg) return 'local-only';
  const { enabled, publicKey } = await api('/public/push-key').catch(() => ({}));
  if (!enabled || !publicKey) return 'local-only'; // server has no VAPID keys yet: only open-tab alerts
  await navigator.serviceWorker.ready;
  let sub = await reg.pushManager.getSubscription();
  if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToBytes(publicKey) });
  const subscription = sub.toJSON();
  if (target === 'shop') await api('/shop/push', { auth: 'shop', method: 'POST', body: { subscription } });
  else await api(`/public/jobs/${target.jobId}/push`, { method: 'POST', body: { key: target.key, subscription } });
  return 'on';
}

/**
 * Shows a notification from the open page. Uses the service worker because
 * Android Chrome throws on `new Notification()` (the old code silently showed nothing).
 */
export async function showLocal(title, body, { tag, url } = {}) {
  try {
    if (!('Notification' in window) || Notification.permission !== 'granted') return false;
    const reg = await registerSW();
    if (reg?.showNotification) {
      await reg.showNotification(title, { body, icon: '/icon-192.png', badge: '/icon-192.png', tag, renotify: !!tag, vibrate: [200, 100, 200], data: { url: url || window.location.pathname } });
      return true;
    }
    // eslint-disable-next-line no-new
    new Notification(title, { body, icon: '/icon-192.png' });
    return true;
  } catch {
    return false;
  }
}
