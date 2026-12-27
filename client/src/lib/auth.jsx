import { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { api, tokens } from './api';
import { warm } from './prefetch';

// first paint of the shop dashboard: start its job list + stats together with /shop/me (no waterfall)
export const DASHBOARD_JOBS = '/shop/jobs?view=active&limit=41';

const ShopAuth = createContext(null);

export function ShopAuthProvider({ children }) {
  const [state, setState] = useState({ user: null, shop: null, loading: !!tokens.get('shop') });

  const refresh = useCallback(async () => {
    if (!tokens.get('shop')) return setState({ user: null, shop: null, loading: false });
    try {
      const d = await api('/shop/me', { auth: 'shop' });
      setState({ user: d.user, shop: d.shop, loading: false });
      return d;
    } catch {
      setState((s) => ({ ...s, loading: false }));
      return null;
    }
  }, []);

  useEffect(() => {
    if (tokens.get('shop') && window.location.pathname.replace(/\/+$/, '') === '/dashboard') {
      warm(DASHBOARD_JOBS, 'shop');
      warm('/shop/stats', 'shop');
    }
    refresh();
    const onLogout = (e) => e.detail === 'shop' && setState({ user: null, shop: null, loading: false });
    window.addEventListener('dp:logout', onLogout);
    return () => window.removeEventListener('dp:logout', onLogout);
  }, [refresh]);

  const signIn = (d) => {
    tokens.set('shop', d.token);
    setState({ user: d.user, shop: d.shop, loading: false });
  };
  const signOut = () => {
    api('/auth/logout', { method: 'POST', auth: 'shop' }).catch(() => {});
    tokens.clear('shop');
    setState({ user: null, shop: null, loading: false });
  };

  return <ShopAuth.Provider value={{ ...state, refresh, signIn, signOut }}>{children}</ShopAuth.Provider>;
}

export const useShopAuth = () => useContext(ShopAuth);
