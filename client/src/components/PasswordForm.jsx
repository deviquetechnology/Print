import { useState } from 'react';
import toast from 'react-hot-toast';
import { api, tokens } from '../lib/api';
import PasswordInput from './PasswordInput';

/** noCurrent = Google sign-up without a password yet (sets the first password) */
export default function PasswordForm({ auth, noCurrent = false, onDone }) {
  const [f, setF] = useState({ currentPassword: '', newPassword: '', confirm: '' });
  const [busy, setBusy] = useState(false);
  const submit = async (e) => {
    e.preventDefault();
    if (f.newPassword !== f.confirm) return toast.error('New Passwords Do Not Match');
    if (f.newPassword.length < 10 || !/[A-Za-z]/.test(f.newPassword) || !/\d/.test(f.newPassword) || !/[^A-Za-z0-9]/.test(f.newPassword)) {
      return toast.error('Min 10 Characters With A Letter, A Number And A Symbol');
    }
    setBusy(true);
    try {
      const d = await api('/auth/change-password', { method: 'POST', auth, body: { currentPassword: noCurrent ? '' : f.currentPassword, newPassword: f.newPassword } });
      if (d?.token) tokens.set(auth, d.token); // old tokens on other devices stop working
      toast.success(noCurrent ? 'Password Set' : 'Password Changed');
      setF({ currentPassword: '', newPassword: '', confirm: '' });
      onDone?.();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(false);
    }
    return null;
  };
  const fields = [['currentPassword', 'Current Password'], ['newPassword', 'New Password'], ['confirm', 'Confirm New Password']].filter(([k]) => !(noCurrent && k === 'currentPassword'));
  return (
    <form onSubmit={submit} className="space-y-4">
      {fields.map(([k, l]) => (
        <div key={k}>
          <label className="label">{l}</label>
          <PasswordInput required value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} autoComplete={k === 'currentPassword' ? 'current-password' : 'new-password'} />
        </div>
      ))}
      <p className="text-xs text-ink-mute">Min 10 Characters, With A Letter, A Number And A Symbol.</p>
      <button className="btn-primary" disabled={busy}>{busy ? 'Saving…' : noCurrent ? 'Set Password' : 'Change Password'}</button>
    </form>
  );
}
