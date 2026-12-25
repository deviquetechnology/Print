import { useRef, useState } from 'react';
import { Link, Navigate, useNavigate } from 'react-router-dom';
import toast from 'react-hot-toast';
import AuthShell from './AuthShell';
import Captcha from '../../components/Captcha';
import { api } from '../../lib/api';
import { useShopAuth } from '../../lib/auth';

export default function Register() {
  const nav = useNavigate();
  const { user, signIn } = useShopAuth();
  const [f, setF] = useState({ shopName: '', name: '', email: '', phone: '', city: '', address: '', password: '' });
  const [busy, setBusy] = useState(false);
  const [cap, setCap] = useState({});
  const capRef = useRef(null);
  if (user) return <Navigate to="/dashboard" replace />;
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    try {
      const d = await api('/auth/register', { method: 'POST', body: { ...f, ...cap } });
      signIn(d);
      toast.success('Shop Registered! Choose A Plan To Start.');
      nav('/dashboard/billing');
    } catch (err) {
      toast.error(err.message);
      capRef.current?.reload();
    } finally {
      setBusy(false);
    }
  };
  return (
    <AuthShell title="Register Your Shop" subtitle="Get Your Shop QR Code In 1 Minute.">
      <form onSubmit={submit} className="space-y-3.5">
        <div><label className="label">Shop Name</label><input required minLength={2} className="input" value={f.shopName} onChange={set('shopName')} placeholder="Sharma Xerox Centre" /></div>
        <div className="grid grid-cols-2 gap-3">
          <div><label className="label">Your Name</label><input required minLength={2} className="input" value={f.name} onChange={set('name')} /></div>
          <div><label className="label">Mobile</label><input className="input" inputMode="tel" value={f.phone} onChange={set('phone')} placeholder="98XXXXXXXX" /></div>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div><label className="label">City</label><input className="input" value={f.city} onChange={set('city')} /></div>
          <div><label className="label">Address</label><input className="input" value={f.address} onChange={set('address')} /></div>
        </div>
        <div><label className="label">Email</label><input type="email" required className="input" value={f.email} onChange={set('email')} autoComplete="email" /></div>
        <div><label className="label">Password</label><input type="password" required minLength={8} className="input" value={f.password} onChange={set('password')} autoComplete="new-password" placeholder="Min 8, Letters + Numbers" /></div>
        <Captcha ref={capRef} onChange={setCap} />
        <button className="btn-primary btn-lg w-full" disabled={busy}>{busy ? 'Creating…' : 'Create Shop Account'}</button>
      </form>
      <p className="mt-6 text-center text-sm text-ink-soft">Already Registered? <Link to="/login" className="font-semibold text-brand-700">Login</Link></p>
    </AuthShell>
  );
}
