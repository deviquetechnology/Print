import { useCallback, useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { Plus, Download, Copy } from 'lucide-react';
import { api, downloadBlob } from '../../lib/api';
import { dateOnly } from '../../lib/format';
import Modal from '../../components/Modal';
import StatusBadge from '../../components/StatusBadge';
import { PageHead, Pager, Toggle } from './ui';

export default function Codes() {
  const [plans, setPlans] = useState([]);
  const [data, setData] = useState({ items: [], total: 0, page: 1, limit: 20 });
  const [filter, setFilter] = useState({ q: '', status: '', batch: '' });
  const [page, setPage] = useState(1);
  const [gen, setGen] = useState(null);
  const [result, setResult] = useState(null);

  const qs = `q=${encodeURIComponent(filter.q)}&status=${filter.status}&batch=${encodeURIComponent(filter.batch)}`;
  const load = useCallback(() => api(`/admin/codes?${qs}&page=${page}`, { auth: 'admin' }).then(setData).catch((e) => toast.error(e.message)), [qs, page]);
  useEffect(() => { const t = setTimeout(load, 250); return () => clearTimeout(t); }, [load]);
  useEffect(() => { api('/admin/plans', { auth: 'admin' }).then((d) => setPlans(d.plans)); }, []);

  const generate = async (e) => {
    e.preventDefault();
    try {
      const body = { planId: gen.planId, count: Number(gen.count), maxUses: Number(gen.maxUses), prefix: gen.prefix || 'DVQ', note: gen.note, expiresAt: gen.expiresAt ? new Date(`${gen.expiresAt}T23:59:59+05:30`).toISOString() : null };
      const d = await api('/admin/codes/generate', { method: 'POST', auth: 'admin', body });
      setGen(null);
      setResult(d);
      load();
    } catch (err) { toast.error(err.message); }
  };
  const toggle = async (c) => { await api(`/admin/codes/${c._id}`, { method: 'PATCH', auth: 'admin', body: { active: !c.active } }); load(); };
  const exportCsv = (extra = qs) => downloadBlob(`/admin/codes/export.csv?${extra}`, 'admin', 'activation-codes.csv').catch((e) => toast.error(e.message));

  return (
    <div className="mx-auto max-w-6xl">
      <PageHead title="Activation Codes" sub="Shop Enters A Code And The Plan Starts Immediately.">
        <button type="button" className="btn-outline" onClick={() => exportCsv()}><Download size={16} /> Export CSV</button>
        <button type="button" className="btn-primary" onClick={() => setGen({ planId: plans.find((p) => p.active)?._id || '', count: 10, maxUses: 1, prefix: 'DVQ', expiresAt: '', note: '' })}><Plus size={16} /> Generate Codes</button>
      </PageHead>
      <div className="mb-4 flex flex-wrap gap-2">
        <input className="input max-w-xs" placeholder="Search Code" value={filter.q} onChange={(e) => { setFilter({ ...filter, q: e.target.value }); setPage(1); }} />
        <input className="input max-w-[180px]" placeholder="Batch" value={filter.batch} onChange={(e) => { setFilter({ ...filter, batch: e.target.value }); setPage(1); }} />
        <select className="input w-auto" value={filter.status} onChange={(e) => { setFilter({ ...filter, status: e.target.value }); setPage(1); }}><option value="">All</option><option value="unused">Unused</option><option value="used">Used</option></select>
      </div>
      <div className="card overflow-x-auto">
        <table className="w-full min-w-[820px] text-sm">
          <thead><tr className="table-head border-b border-slate-100"><th className="px-4 py-3">Code</th><th>Plan</th><th>Uses</th><th>Expires</th><th>Used By</th><th>Batch</th><th className="px-4">Active</th></tr></thead>
          <tbody className="divide-y divide-slate-100">
            {data.items.map((c) => {
              const expired = c.expiresAt && new Date(c.expiresAt) < new Date();
              return (
                <tr key={c._id}>
                  <td className="px-4 py-2.5 font-mono font-bold">{c.code} <button type="button" className="ml-1 text-ink-mute hover:text-brand-700" onClick={() => { navigator.clipboard.writeText(c.code); toast.success('Copied'); }}><Copy size={12} /></button></td>
                  <td>{c.plan?.name} <span className="text-xs text-ink-mute">({c.plan?.durationDays}d)</span></td>
                  <td>{c.usedCount} / {c.maxUses}</td>
                  <td>{c.expiresAt ? <span className={expired ? 'text-red-600' : ''}>{dateOnly(c.expiresAt)}</span> : '—'}</td>
                  <td className="max-w-[200px] truncate text-xs">{c.redemptions.map((r) => r.shop?.name).filter(Boolean).join(', ') || '—'}</td>
                  <td><button type="button" className="text-xs text-brand-700 hover:underline" onClick={() => setFilter({ ...filter, batch: c.batch })}>{c.batch}</button></td>
                  <td className="px-4"><Toggle checked={c.active} onChange={() => toggle(c)} /></td>
                </tr>
              );
            })}
            {data.items.length === 0 && <tr><td colSpan={7} className="py-10 text-center text-ink-mute">No Codes</td></tr>}
          </tbody>
        </table>
      </div>
      <Pager page={data.page} total={data.total} limit={data.limit} onPage={setPage} />

      <Modal open={!!gen} onClose={() => setGen(null)} title="Generate Activation Codes">
        {gen && (
          <form onSubmit={generate} className="grid gap-4 sm:grid-cols-2">
            <div className="sm:col-span-2"><label className="label">Plan</label>
              <select className="input" required value={gen.planId} onChange={(e) => setGen({ ...gen, planId: e.target.value })}>
                <option value="">Select Plan</option>{plans.map((p) => <option key={p._id} value={p._id}>{p.name} – {p.durationDays} Days</option>)}
              </select></div>
            <div><label className="label">How Many Codes</label><input type="number" min={1} max={500} className="input" value={gen.count} onChange={(e) => setGen({ ...gen, count: e.target.value })} /></div>
            <div><label className="label">Uses Per Code</label><input type="number" min={1} className="input" value={gen.maxUses} onChange={(e) => setGen({ ...gen, maxUses: e.target.value })} /></div>
            <div><label className="label">Prefix</label><input className="input uppercase" maxLength={6} value={gen.prefix} onChange={(e) => setGen({ ...gen, prefix: e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '') })} /></div>
            <div><label className="label">Expiry (Optional)</label><input type="date" className="input" value={gen.expiresAt} onChange={(e) => setGen({ ...gen, expiresAt: e.target.value })} /></div>
            <div className="sm:col-span-2"><label className="label">Note (Optional)</label><input className="input" value={gen.note} onChange={(e) => setGen({ ...gen, note: e.target.value })} placeholder="E.g. Sirsa Dealer Batch" /></div>
            <div className="sm:col-span-2"><button className="btn-primary w-full">Generate</button></div>
          </form>
        )}
      </Modal>
      <Modal open={!!result} onClose={() => setResult(null)} title={`${result?.count || 0} Codes Generated`}>
        {result && (
          <div>
            <p className="mb-2 text-sm text-ink-soft">Batch: <b>{result.batch}</b></p>
            <textarea readOnly className="input h-56 font-mono text-xs" value={result.codes.join('\n')} />
            <div className="mt-3 flex gap-2">
              <button type="button" className="btn-soft flex-1" onClick={() => { navigator.clipboard.writeText(result.codes.join('\n')); toast.success('Copied'); }}><Copy size={15} /> Copy All</button>
              <button type="button" className="btn-primary flex-1" onClick={() => exportCsv(`batch=${result.batch}`)}><Download size={15} /> Download CSV</button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
