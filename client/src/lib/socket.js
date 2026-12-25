import { io } from 'socket.io-client';
import { tokens } from './api';

// Same server as the API. Empty VITE_API_URL (dev proxy) -> this site's own origin.
const ORIGIN = (import.meta.env.VITE_API_URL || '').replace(/\/$/, '') || window.location.origin;

/**
 * Opens a live connection.
 *   connectSocket({ who: 'shop' })             shop dashboard  (job:new, job:updated)
 *   connectSocket({ who: 'admin' })            super admin     (payment:new)
 *   connectSocket({ jobId, key })              customer order  (job:status, job:updated)
 * Returns the socket; call socket.disconnect() on unmount. Polling in the pages stays as a fallback.
 */
export function connectSocket({ who, jobId, key } = {}) {
  const auth = who ? { token: tokens.get(who) } : { jobId, key };
  return io(ORIGIN, {
    path: '/socket.io',
    auth,
    transports: ['websocket', 'polling'],
    reconnection: true,
    reconnectionDelay: 2000,
    reconnectionDelayMax: 15000,
    timeout: 20000,
  });
}

/** Browser notification (asks permission once). Returns true when shown. */
export function browserNotify(title, body) {
  try {
    if (!('Notification' in window)) return false;
    if (Notification.permission === 'granted') {
      // eslint-disable-next-line no-new
      new Notification(title, { body, icon: '/favicon.svg' });
      return true;
    }
  } catch { /* some phones block the constructor */ }
  return false;
}

export function askNotifyPermission() {
  try {
    if ('Notification' in window && Notification.permission === 'default') Notification.requestPermission();
  } catch { /* ignore */ }
}

/** Short "ding" for live alerts */
export function ding() {
  try {
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    [0, 0.16].forEach((t, i) => {
      const o = ctx.createOscillator(); const g = ctx.createGain();
      o.frequency.value = i ? 1175 : 880; o.connect(g); g.connect(ctx.destination);
      g.gain.setValueAtTime(0.14, ctx.currentTime + t); g.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + t + 0.15);
      o.start(ctx.currentTime + t); o.stop(ctx.currentTime + t + 0.16);
    });
  } catch { /* no audio */ }
}
