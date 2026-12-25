import { showLocal } from './push';

/** Browser notification from the open page (works on Android too, via the service worker). */
export function browserNotify(title, body, opts) {
  if (!('Notification' in window) || Notification.permission !== 'granted') return false;
  showLocal(title, body, opts);
  return true;
}

// Permission popups are only allowed after a tap: use enablePush() from a button instead.
export function askNotifyPermission() {}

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
