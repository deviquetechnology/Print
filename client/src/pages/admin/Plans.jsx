import { useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { Plus, Pencil, Trash2 } from 'lucide-react';
import { api } from '../../lib/api';
import { inr } from '../../lib/format';
import Modal from '../../components/Modal';
import StatusBadge from '../../components/StatusBadge';
import { PageHead, Toggle } from './ui';
import { confirmDialog } from '../../lib/dialog';

const EMPTY = { name: '', priceInr: 299, durationDays: 30, trialDays: 0, features: '', active: true, sortOrder: 0 };

export default function Plans() {
  const [plans, setPlans] = useState([]);
  const [edit, setEdit] = useState(null);
  const load = () => api('/admin/plans', { auth: 'admin' }).then((d) => setPlans(d.plans));
  useEffect(() => { load(); }, []);

  const save = async (e) => {
    e.preventDefault();
    const body = { name: edit.name, priceInr: Number(edit.priceInr), durationDays: Number(edit.durationDays), trialDays: Number(edit.trialDays || 0), features: edit.features, active: edit.active, sortOrder: Number(edit.sortOrder || 0) };
    try {
      if (edit._id) await api(`/admin/plans/${edit._id}`, { method: 'PUT', auth: 'admin', body });
      else await api('/admin/plans', { method: 'POST', auth: 'admin', body });
      toast.success('Plan Saved');
      setEdit(null);
      load();
    } catch (err) { toast.error(err.message); }
  };
  const quickToggle = async (p) => { await api(`/admin/plans/${p._id}`, { method: 'PUT', auth: 'admin', body: { active: !p.active } }); load(); };
  const del = async (p) => {
    if (!(await confirmDialog({ title: `Delete ${p.name}?`, message: 'If Any Shop Has Used This Plan, It Will Be Disabled Instead Of Deleted.', tone: 'danger', confirmText: 'Delete Plan' }))) return;
    const r = await api(`/admin/plans/${p._id}`, { method: 'DELETE', auth: 'admin' });
    toast.success(r.disabled ? 'Plan In Use – Disabled Instead' : 'Plan Deleted');
    load();
  };

  return (
    <div className="mx-auto max-w-6xl">
      <PageHead title="Plans" sub="Shops See Only Active Plans."><button type="button" className="btn-primary" onClick={() => setEdit({ ...EMPTY })}><Plus size={16} /> New Plan</button></PageHead>
      <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
        {plans.map((p) => (
          <div key={p._id} className={`card p-5 ${p.active ? '' : 'opacity-60'}`}>
            <div className="flex items-start justify-between"><h3 className="font-bold">{p.name}</h3><StatusBadge status={p.active ? 'active' : 'expired'} label={p.active ? 'Active' : 'Disabled'} /></div>
            <p className="mt-2 font-display text-2xl font-extrabold">{inr(p.priceInr)} <span className="text-sm font-normal text-ink-mute">/ {p.durationDays} Days</span></p>
            {p.trialDays > 0 && <p className="text-xs font-semibold text-emerald-600">{p.trialDays} Day Free Trial</p>}
            <p className="mt-2 whitespace-pre-line text-sm text-ink-soft">{p.features}</p>
            <div className="mt-4 flex items-center justify-between">
              <Toggle checked={p.active} onChange={() => quickToggle(p)} label={p.active ? 'Enabled' : 'Disabled'} />
              <div className="flex gap-1"><button type="button" className="btn-outline btn-sm" onClick={() => setEdit({ ...p })}><Pencil size={13} /></button><button type="button" className="btn-danger btn-sm" onClick={() => del(p)}><Trash2 size={13} /></button></div>
            </div>
          </div>
        ))}
      </div>
      <Modal open={!!edit} onClose={() => setEdit(null)} title={edit?._id ? 'Edit Plan' : 'New Plan'}>
        {edit && (
          <form onSubmit={save} className="grid gap-4 sm:grid-cols-2">
            <div className="sm:col-span-2"><label className="label">Name</label><input className="input" required value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} /></div>
            <div><label className="label">Price (INR)</label><input type="number" min={0} step="0.01" className="input" required value={edit.priceInr} onChange={(e) => setEdit({ ...edit, priceInr: e.target.value })} /></div>
            <div><label className="label">Duration (Days)</label><input type="number" min={1} className="input" required value={edit.durationDays} onChange={(e) => setEdit({ ...edit, durationDays: e.target.value })} /></div>
            <div><label className="label">Trial Days (0 = None)</label><input type="number" min={0} max={90} className="input" value={edit.trialDays} onChange={(e) => setEdit({ ...edit, trialDays: e.target.value })} /></div>
            <div><label className="label">Sort Order</label><input type="number" className="input" value={edit.sortOrder} onChange={(e) => setEdit({ ...edit, sortOrder: e.target.value })} /></div>
            <div className="sm:col-span-2"><label className="label">Features (One Per Line)</label><textarea className="input min-h-[110px]" value={edit.features} onChange={(e) => setEdit({ ...edit, features: e.target.value })} /></div>
            <div className="sm:col-span-2"><Toggle checked={edit.active} onChange={(v) => setEdit({ ...edit, active: v })} label="Active (Visible To Shops)" /></div>
            <div className="sm:col-span-2"><button className="btn-primary w-full">Save Plan</button></div>
          </form>
        )}
      </Modal>
    </div>
  );
}
