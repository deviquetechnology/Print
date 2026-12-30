/**
 * Verifies a Google Identity Services ID token (the "credential" from the Google button).
 * Uses Google's tokeninfo endpoint, so no extra npm package is needed.
 */
const { env } = require('../config/env');
const { HttpError } = require('../utils/http');

const ISSUERS = new Set(['accounts.google.com', 'https://accounts.google.com']);

async function verifyGoogleCredential(credential) {
  if (!env.googleClientId) throw new HttpError(503, 'Google Sign-In Is Not Set Up Yet', 'GOOGLE_DISABLED');
  if (typeof credential !== 'string' || credential.length < 20 || credential.length > 4096) {
    throw new HttpError(400, 'Google Sign-In Failed. Please Try Again.', 'GOOGLE_BAD_TOKEN');
  }
  let info;
  try {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 10000);
    const r = await fetch(`https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(credential)}`, { signal: ctrl.signal });
    clearTimeout(t);
    if (!r.ok) throw new HttpError(401, 'Google Sign-In Expired. Please Try Again.', 'GOOGLE_BAD_TOKEN');
    info = await r.json();
  } catch (e) {
    if (e instanceof HttpError) throw e;
    throw new HttpError(503, 'Could Not Reach Google. Please Try Again.', 'GOOGLE_UNREACHABLE');
  }
  const ok = info
    && info.aud === env.googleClientId
    && ISSUERS.has(info.iss)
    && Number(info.exp) * 1000 > Date.now()
    && (info.email_verified === true || info.email_verified === 'true')
    && typeof info.email === 'string' && info.sub;
  if (!ok) throw new HttpError(401, 'Google Account Could Not Be Verified', 'GOOGLE_BAD_TOKEN');
  return {
    googleId: String(info.sub),
    email: info.email.trim().toLowerCase(),
    name: String(info.name || info.given_name || info.email.split('@')[0]).trim().slice(0, 80),
    picture: info.picture || '',
  };
}

module.exports = { verifyGoogleCredential };
