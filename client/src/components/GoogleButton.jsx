import { useEffect, useRef, useState } from 'react';
import { api } from '../lib/api';

let scriptPromise = null;
function loadGoogleScript() {
  if (window.google?.accounts?.id) return Promise.resolve();
  if (!scriptPromise) {
    scriptPromise = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = 'https://accounts.google.com/gsi/client';
      s.async = true;
      s.defer = true;
      s.onload = () => resolve();
      s.onerror = () => { scriptPromise = null; reject(new Error('Google Sign-In Could Not Load')); };
      document.head.appendChild(s);
    });
  }
  return scriptPromise;
}

let configPromise = null;
const googleConfig = () => {
  if (!configPromise) configPromise = api('/auth/google/config').catch((e) => { configPromise = null; throw e; });
  return configPromise;
};

/**
 * "Continue with Google" button (Google Identity Services).
 * onCredential(credential) gets the Google ID token; the server verifies it.
 * Hidden when the server has no GOOGLE_CLIENT_ID.
 * text: 'signin_with' | 'signup_with' | 'continue_with'
 */
export default function GoogleButton({ onCredential, text = 'continue_with', disabled = false }) {
  const box = useRef(null);
  const cb = useRef(onCredential);
  const [state, setState] = useState('loading'); // loading | ready | off | error
  cb.current = onCredential;

  useEffect(() => {
    let dead = false;
    googleConfig()
      .then(async (cfg) => {
        if (!cfg?.enabled || !cfg.clientId) { if (!dead) setState('off'); return; }
        await loadGoogleScript();
        if (dead || !box.current) return;
        window.google.accounts.id.initialize({
          client_id: cfg.clientId,
          callback: (r) => r?.credential && cb.current?.(r.credential),
          ux_mode: 'popup',
          auto_select: false,
          cancel_on_tap_outside: true,
        });
        const width = Math.min(400, Math.max(220, box.current.offsetWidth || 320));
        window.google.accounts.id.renderButton(box.current, { theme: 'outline', size: 'large', shape: 'pill', text, logo_alignment: 'center', width });
        setState('ready');
      })
      .catch(() => { if (!dead) setState('error'); });
    return () => { dead = true; };
  }, [text]);

  const label = text === 'signin_with'
    ? 'Sign in with Google'
    : text === 'signup_with'
      ? 'Sign up with Google'
      : 'Continue with Google';

  if (state === 'off') {
    return (
      <div>
        <button type="button" disabled className="flex h-11 w-full items-center justify-center gap-3 rounded-full border border-slate-300 bg-white text-sm font-semibold text-slate-500 opacity-70">
          <span aria-hidden="true" className="text-base font-bold text-blue-600">G</span>
          {label}
        </button>
        <p className="mt-2 text-center text-xs text-ink-mute">Google Sign-In Is Not Configured. Set GOOGLE_CLIENT_ID On The Server.</p>
      </div>
    );
  }
  return (
    <div className={disabled ? 'pointer-events-none opacity-60' : ''}>
      <div ref={box} className="flex min-h-[44px] w-full justify-center" />
      {state === 'loading' && <div className="-mt-11 h-11 w-full animate-pulse rounded-full bg-slate-100" />}
      {state === 'error' && <p className="-mt-9 text-center text-xs text-ink-mute">Google Sign-In Could Not Load. Use Email Below.</p>}
    </div>
  );
}

export function OrDivider({ label = 'Or Use Email' }) {
  return (
    <div className="my-5 flex items-center gap-3 text-xs font-semibold uppercase tracking-wide text-ink-mute">
      <span className="h-px flex-1 bg-slate-200" />{label}<span className="h-px flex-1 bg-slate-200" />
    </div>
  );
}
