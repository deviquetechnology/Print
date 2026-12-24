import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import toast from 'react-hot-toast';
import { ShieldCheck } from 'lucide-react';
import Logo from '../../components/Logo';
import { api, tokens } from '../../lib/api';

export default function AdminLogin() {
  const nav = useNavigate();
  const [f, setF] = useState({ email: '', password: '' });
  const [busy, setBusy] = useState(false);
  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    try {
      const d = await api('/auth/login', { method: 'POST', body: { ...f, role: 'superadmin' } });
      tokens.set('admin', d.token);
      nav('/admin');
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="grid min-h-screen place-items-center bg-gradient-to-br from-brand-50 to-white px-4">
      <form onSubmit={submit} className="card w-full max-w-sm space-y-4 p-7">
        <Logo />
        <div className="flex items-center gap-2 pt-2"><ShieldCheck className="text-brand-600" size={20} /><h1 className="text-xl font-extrabold">Super Admin Login</h1></div>
        <div><label className="label">Email</label><input type="email" className="input" required value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} autoComplete="username" /></div>
        <div><label className="label">Password</label><input type="password" className="input" required value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} autoComplete="current-password" /></div>
        <button className="btn-primary w-full" disabled={busy}>{busy ? 'Logging In…' : 'Login'}</button>
      </form>
    </div>
  );
}
