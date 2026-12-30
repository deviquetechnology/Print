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
    transports: ['websocket'], // Bug #26: skip the slow long-polling handshake
    reconnection: true,
    reconnectionDelay: 2000,
    reconnectionDelayMax: 15000,
    timeout: 20000,
  });
}

/**
 * One shared live connection per signed-in dashboard ("shop" / "admin"), reference counted.
 * Remounting a page (tab switch, React StrictMode in dev) reuses the open socket instead of
 * opening a second one; it closes a moment after the last user releases it.
 *   const { socket, release } = acquireSocket('shop');  ...  release();
 */
const shared = {};
export function acquireSocket(who) {
  let entry = shared[who];
  if (entry && entry.token !== tokens.get(who)) { entry.socket.disconnect(); entry = null; delete shared[who]; }
  if (!entry) {
    entry = { socket: connectSocket({ who }), refs: 0, token: tokens.get(who), timer: null };
    shared[who] = entry;
  }
  clearTimeout(entry.timer);
  entry.refs += 1;
  let released = false;
  return {
    socket: entry.socket,
    release() {
      if (released) return;
      released = true;
      entry.refs -= 1;
      if (entry.refs <= 0) {
        entry.timer = setTimeout(() => {
          if (entry.refs <= 0 && shared[who] === entry) { entry.socket.disconnect(); delete shared[who]; }
        }, 3000);
      }
    },
  };
}

// Kept for old imports: notification helpers now live in ./notify (no socket.io needed for them)
export { browserNotify, askNotifyPermission, ding } from './notify';
