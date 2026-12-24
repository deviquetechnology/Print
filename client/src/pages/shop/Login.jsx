import { useState } from 'react';
import { Link, Navigate, useNavigate } from 'react-router-dom';
import toast from 'react-hot-toast';
import AuthShell from './AuthShell';
import { api } from '../../lib/api';
import { useShopAuth } from '../../lib/auth';

export default function Login() {
  const nav = useNavigate();
  const { user, signIn } = useShopAuth();
  const [f, setF] = useState({ email: '', password: '' });
  const [busy, setBusy] = useState(false);
  if (user) return <Navigate to="/dashboard" replace />;
  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    try {
      const d = await api('/auth/login', { method: 'POST', body: { ...f, role: 'shopkeeper' } });
      signIn(d);
      nav('/dashboard');
    } catch (err) {
      toast.error(err.code === 'WRONG_ROLE' ? 'Superadmin? Use /admin/login' : err.message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <AuthShell title="Shop Login" subtitle="Welcome Back! Login To See Your Print Jobs.">
      <form onSubmit={submit} className="space-y-4">
        <div><label className="label">Email</label><input type="email" required className="input" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} autoComplete="email" /></div>
        <div><label className="label">Password</label><input type="password" required className="input" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} autoComplete="current-password" /></div>
        <button className="btn-primary btn-lg w-full" disabled={busy}>{busy ? 'Logging In…' : 'Login'}</button>
      </form>
      <p className="mt-6 text-center text-sm text-ink-soft">New Shop? <Link to="/register" className="font-semibold text-brand-700">Register Free</Link></p>
    </AuthShell>
  );
}
