import { api } from './api';

/**
 * /admin/stats is needed by both the admin layout (pending badge) and the Stats page.
 * Calls within a few seconds share one request instead of fetching twice.
 */
let last = null;
export function adminStats(fresh = false) {
  if (!fresh && last && Date.now() - last.at < 4000) return last.promise;
  const promise = api('/admin/stats', { auth: 'admin' });
  last = { at: Date.now(), promise };
  promise.catch(() => { if (last && last.promise === promise) last = null; });
  return promise;
}
