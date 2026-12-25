import { useState } from 'react';
import toast from 'react-hot-toast';
import { api, tokens } from '../lib/api';

export default function PasswordForm({ auth }) {
  const [f, setF] = useState({ currentPassword: '', newPassword: '', confirm: '' });
  const [busy, setBusy] = useState(false);
  const submit = async (e) => {
    e.preventDefault();
    if (f.newPassword !== f.confirm) return toast.error('New Passwords Do Not Match');
    setBusy(true);
    try {
      const d = await api('/auth/change-password', { method: 'POST', auth, body: { currentPassword: f.currentPassword, newPassword: f.newPassword } });
      if (d?.token) tokens.set(auth, d.token); // old tokens on other devices stop working
      toast.success('Password Changed');
      setF({ currentPassword: '', newPassword: '', confirm: '' });
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <form onSubmit={submit} className="space-y-4">
      {[['currentPassword', 'Current Password'], ['newPassword', 'New Password'], ['confirm', 'Confirm New Password']].map(([k, l]) => (
        <div key={k}>
          <label className="label">{l}</label>
          <input type="password" className="input" required value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} autoComplete={k === 'currentPassword' ? 'current-password' : 'new-password'} />
        </div>
      ))}
      <p className="text-xs text-ink-mute">Min 8 Characters, With At Least One Letter And One Number.</p>
      <button className="btn-primary" disabled={busy}>{busy ? 'Saving…' : 'Change Password'}</button>
    </form>
  );
}
