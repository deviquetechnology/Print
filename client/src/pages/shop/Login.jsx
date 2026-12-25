import { useRef, useState } from 'react';
import { Link, Navigate, useLocation, useNavigate } from 'react-router-dom';
import toast from 'react-hot-toast';
import { Eye, EyeOff, Store, ShieldCheck } from 'lucide-react';
import AuthShell from './AuthShell';
import Captcha from '../../components/Captcha';
import { api, tokens } from '../../lib/api';
import { useShopAuth } from '../../lib/auth';

/**
 * ONE login for Super Admin and Shopkeeper.
 * The server answers with the user's role and we open the right dashboard:
 *   superadmin -> /admin      shopkeeper -> /dashboard
 */
export default function Login() {
  const nav = useNavigate();
  const loc = useLocation();
  const { user, signIn } = useShopAuth();
  const [f, setF] = useState({ email: '', password: '' });
  const [cap, setCap] = useState({});
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const capRef = useRef(null);

  if (user) return <Navigate to="/dashboard" replace />;
  if (tokens.get('admin') && !loc.state?.loggedOut) return <Navigate to="/admin" replace />;

  const submit = async (e) => {
    e.preventDefault();
    if (cap.captchaId && (cap.captchaText || '').length < 5) return toast.error('Please Type The 5 Captcha Letters');
    setBusy(true);
    try {
      const d = await api('/auth/login', { method: 'POST', body: { ...f, ...cap } });
      if (d.user.role === 'superadmin') {
        tokens.clear('shop');
        tokens.set('admin', d.token);
        toast.success('Welcome, Super Admin');
        nav('/admin', { replace: true });
      } else {
        tokens.clear('admin');
        signIn(d);
        toast.success(`Welcome, ${d.shop?.name || d.user.name}`);
        nav(loc.state?.from?.startsWith('/dashboard') ? loc.state.from : '/dashboard', { replace: true });
      }
    } catch (err) {
      toast.error(err.message);
      capRef.current?.reload(); // every captcha works once
    } finally {
      setBusy(false);
    }
    return null;
  };

  return (
    <AuthShell title="Login" subtitle="Shopkeeper Or Admin — One Login. We Open Your Dashboard Automatically.">
      <div className="mb-5 grid grid-cols-2 gap-2 text-xs font-semibold text-ink-soft">
        <span className="flex items-center gap-1.5 rounded-xl bg-brand-50 px-3 py-2 text-brand-700"><Store size={14} /> Shop Dashboard</span>
        <span className="flex items-center gap-1.5 rounded-xl bg-slate-100 px-3 py-2"><ShieldCheck size={14} /> Admin Panel</span>
      </div>
      <form onSubmit={submit} className="space-y-4">
        <div><label className="label">Email</label><input type="email" required className="input" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} autoComplete="email" /></div>
        <div>
          <label className="label">Password</label>
          <div className="relative">
            <input type={show ? 'text' : 'password'} required className="input pr-11" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} autoComplete="current-password" />
            <button type="button" className="absolute right-2 top-1/2 -translate-y-1/2 p-1.5 text-ink-mute" onClick={() => setShow(!show)} aria-label={show ? 'Hide Password' : 'Show Password'}>{show ? <EyeOff size={17} /> : <Eye size={17} />}</button>
          </div>
        </div>
        <Captcha ref={capRef} onChange={setCap} />
        <button className="btn-primary btn-lg w-full" disabled={busy}>{busy ? 'Logging In…' : 'Login'}</button>
      </form>
      <p className="mt-6 text-center text-sm text-ink-soft">New Shop? <Link to="/register" className="font-semibold text-brand-700">Register Free</Link></p>
    </AuthShell>
  );
}
