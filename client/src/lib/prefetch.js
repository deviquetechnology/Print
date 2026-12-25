import { api } from './api';

/**
 * Starts a GET early (e.g. the dashboard job list together with the login check) so the page
 * does not wait for one request to finish before starting the next. A warmed result is used once
 * and only while fresh; otherwise take() simply makes the request.
 */
const cache = new Map();
const FRESH_MS = 8000;

export function warm(path, auth) {
  const c = cache.get(path);
  if (c && Date.now() - c.at < FRESH_MS) return;
  const p = api(path, { auth });
  p.catch(() => {});
  cache.set(path, { p, at: Date.now() });
}

export function take(path, auth) {
  const c = cache.get(path);
  cache.delete(path);
  if (c && Date.now() - c.at < FRESH_MS) return c.p;
  return api(path, { auth });
}
