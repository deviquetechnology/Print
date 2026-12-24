import { useEffect, useState } from 'react';
import { useOutletContext } from 'react-router-dom';
import toast from 'react-hot-toast';
import { api } from '../../lib/api';
import PasswordForm from '../../components/PasswordForm';

export default function Settings() {
  const { shop, refresh } = useOutletContext();
  const [f, setF] = useState({ name: '', phone: '', city: '', address: '' });
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (shop) setF({ name: shop.name || '', phone: shop.phone || '', city: shop.city || '', address: shop.address || '' }); }, [shop]);
  const save = async (e) => {
    e.preventDefault();
    setBusy(true);
    try {
      await api('/shop/profile', { method: 'PUT', auth: 'shop', body: f });
      await refresh();
      toast.success('Shop Details Saved');
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <h1 className="text-2xl font-extrabold">Settings</h1>
      <div className="card p-6">
        <h2 className="mb-4 font-bold">Shop Details</h2>
        <form onSubmit={save} className="grid gap-4 sm:grid-cols-2">
          <div className="sm:col-span-2"><label className="label">Shop Name</label><input className="input" required value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></div>
          <div><label className="label">Phone</label><input className="input" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} /></div>
          <div><label className="label">City</label><input className="input" value={f.city} onChange={(e) => setF({ ...f, city: e.target.value })} /></div>
          <div className="sm:col-span-2"><label className="label">Address</label><input className="input" value={f.address} onChange={(e) => setF({ ...f, address: e.target.value })} /></div>
          <p className="text-xs text-ink-mute sm:col-span-2">Your QR Link (/s/{shop?.slug}) Stays The Same Even If You Change The Name.</p>
          <div><button className="btn-primary" disabled={busy}>{busy ? 'Saving…' : 'Save Details'}</button></div>
        </form>
      </div>
      <div className="card p-6">
        <h2 className="mb-4 font-bold">Change Password</h2>
        <PasswordForm auth="shop" />
      </div>
    </div>
  );
}
