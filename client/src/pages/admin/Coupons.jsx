import { useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { Plus, Pencil, Trash2 } from 'lucide-react';
import { api } from '../../lib/api';
import { dateOnly } from '../../lib/format';
import Modal from '../../components/Modal';
import StatusBadge from '../../components/StatusBadge';
import { PageHead, Toggle, toDateInput } from './ui';
import { confirmDialog } from '../../lib/dialog';

const EMPTY = { code: '', percent: 10, maxUses: 0, validTill: '', active: true };

export default function Coupons() {
  const [items, setItems] = useState([]);
  const [edit, setEdit] = useState(null);
  const load = () => api('/admin/coupons', { auth: 'admin' }).then((d) => setItems(d.coupons));
  useEffect(() => { load(); }, []);

  const save = async (e) => {
    e.preventDefault();
    const body = { code: edit.code, percent: Number(edit.percent), maxUses: Number(edit.maxUses || 0), validTill: edit.validTill ? new Date(`${edit.validTill}T23:59:59+05:30`).toISOString() : null, active: edit.active };
    try {
      if (edit._id) await api(`/admin/coupons/${edit._id}`, { method: 'PUT', auth: 'admin', body });
      else await api('/admin/coupons', { method: 'POST', auth: 'admin', body });
      toast.success('Coupon Saved');
      setEdit(null);
      load();
    } catch (err) { toast.error(err.message); }
  };
  const del = async (c) => { if (await confirmDialog({ title: `Delete Coupon ${c.code}?`, message: 'Shops Will Not Be Able To Use This Code Anymore.', tone: 'danger', confirmText: 'Delete Coupon' })) { await api(`/admin/coupons/${c._id}`, { method: 'DELETE', auth: 'admin' }); load(); } };
  const expired = (c) => c.validTill && new Date(c.validTill) < new Date();

  return (
    <div className="mx-auto max-w-6xl">
      <PageHead title="Coupons" sub="Percent Discount On Razorpay And Manual UPI. Price Is Always Recalculated On Server."><button type="button" className="btn-primary" onClick={() => setEdit({ ...EMPTY })}><Plus size={16} /> New Coupon</button></PageHead>
      <div className="card overflow-x-auto">
        <table className="w-full min-w-[640px] text-sm">
          <thead><tr className="table-head border-b border-slate-100"><th className="px-4 py-3">Code</th><th>Discount</th><th>Used</th><th>Valid Till</th><th>Status</th><th className="px-4 text-right">Action</th></tr></thead>
          <tbody className="divide-y divide-slate-100">
            {items.map((c) => (
              <tr key={c._id}>
                <td className="px-4 py-3 font-mono font-bold">{c.code}</td><td>{c.percent}%</td><td>{c.usedCount} / {c.maxUses || '∞'}</td><td>{c.validTill ? dateOnly(c.validTill) : 'No Expiry'}</td>
                <td><StatusBadge status={!c.active || expired(c) ? 'expired' : 'active'} label={!c.active ? 'Inactive' : expired(c) ? 'Expired' : 'Active'} /></td>
                <td className="px-4 text-right"><div className="inline-flex gap-1"><button type="button" className="btn-outline btn-sm" onClick={() => setEdit({ ...c, validTill: toDateInput(c.validTill) })}><Pencil size={13} /></button><button type="button" className="btn-danger btn-sm" onClick={() => del(c)}><Trash2 size={13} /></button></div></td>
              </tr>
            ))}
            {items.length === 0 && <tr><td colSpan={6} className="py-10 text-center text-ink-mute">No Coupons Yet</td></tr>}
          </tbody>
        </table>
      </div>
      <Modal open={!!edit} onClose={() => setEdit(null)} title={edit?._id ? 'Edit Coupon' : 'New Coupon'}>
        {edit && (
          <form onSubmit={save} className="grid gap-4 sm:grid-cols-2">
            <div><label className="label">Code</label><input className="input font-mono uppercase" required value={edit.code} onChange={(e) => setEdit({ ...edit, code: e.target.value.toUpperCase() })} placeholder="DIWALI20" /></div>
            <div><label className="label">Percent Off</label><input type="number" min={1} max={100} className="input" required value={edit.percent} onChange={(e) => setEdit({ ...edit, percent: e.target.value })} /></div>
            <div><label className="label">Max Uses (0 = Unlimited)</label><input type="number" min={0} className="input" value={edit.maxUses} onChange={(e) => setEdit({ ...edit, maxUses: e.target.value })} /></div>
            <div><label className="label">Valid Till</label><input type="date" className="input" value={edit.validTill} onChange={(e) => setEdit({ ...edit, validTill: e.target.value })} /></div>
            <div className="sm:col-span-2"><Toggle checked={edit.active} onChange={(v) => setEdit({ ...edit, active: v })} label="Active" /></div>
            <div className="sm:col-span-2"><button className="btn-primary w-full">Save Coupon</button></div>
          </form>
        )}
      </Modal>
    </div>
  );
}
