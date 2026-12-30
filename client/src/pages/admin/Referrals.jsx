import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import toast from 'react-hot-toast';
import { Check, X } from 'lucide-react';
import { api } from '../../lib/api';
import { dateTime } from '../../lib/format';
import Modal from '../../components/Modal';
import StatusBadge from '../../components/StatusBadge';
import Spinner from '../../components/Spinner';
import { PageHead, Pager } from './ui';

export default function Referrals() {
  const [status, setStatus] = useState('pending');
  const [page, setPage] = useState(1);
  const [data, setData] = useState(null);
  const [selected, setSelected] = useState(null);
  const [days, setDays] = useState(7);
  const [reject, setReject] = useState(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    api(`/admin/referrals?status=${status}&page=${page}`, { auth: 'admin' })
      .then((d) => { setData(d); if (!selected) setDays(d.referralRewardDays); })
      .catch((e) => toast.error(e.message));
  }, [status, page, selected]);
  useEffect(() => { load(); }, [load]);

  const approve = async (e) => {
    e.preventDefault();
    setBusy(true);
    try {
      await api(`/admin/referrals/${selected._id}/approve`, { method: 'POST', auth: 'admin', body: { days: Number(days) } });
      toast.success(`${days} Reward Days Added To ${selected.referrer?.name || 'The Referring Shop'}`);
      setSelected(null);
      load();
    } catch (error) { toast.error(error.message); } finally { setBusy(false); }
  };
  const doReject = async (e) => {
    e.preventDefault();
    setBusy(true);
    try {
      await api(`/admin/referrals/${reject.referral._id}/reject`, { method: 'POST', auth: 'admin', body: { reason: reject.reason } });
      toast.success('Referral Rejected');
      setReject(null);
      load();
    } catch (error) { toast.error(error.message); } finally { setBusy(false); }
  };

  return (
    <div className="mx-auto max-w-6xl">
      <PageHead title="Shop Referrals" sub="Verify Who Referred Each Shop And Approve A Custom Reward." />
      <div className="mb-4 flex flex-wrap gap-2">
        {[['pending', 'Pending Review'], ['processing', 'Processing'], ['', 'All Referrals']].map(([value, label]) => (
          <button type="button" key={label} onClick={() => { setStatus(value); setPage(1); }} className={status === value ? 'btn-primary' : 'btn-outline'}>{label}</button>
        ))}
        {data && <p className="self-center text-sm text-ink-mute">Default reward: {data.referralRewardDays} days · Program {data.referralEnabled ? 'On' : 'Off'}</p>}
      </div>
      {!data ? <Spinner full /> : (
        <div className="card overflow-x-auto">
          <table className="w-full min-w-[980px] text-sm">
            <thead><tr className="table-head border-b border-slate-100"><th className="px-4 py-3">Submitted</th><th>Referrer / Owner</th><th>New Shop / Owner</th><th>Status</th><th>Reward</th><th className="px-4 text-right">Action</th></tr></thead>
            <tbody className="divide-y divide-slate-100">
              {data.items.map((r) => (
                <tr key={r._id}>
                  <td className="px-4 py-3 text-xs">{dateTime(r.createdAt)}</td>
                  <td>{r.referrer ? <Link to={`/admin/shops/${r.referrer._id}`} className="font-semibold text-brand-700 hover:underline">{r.referrer.name}</Link> : <span className="text-ink-mute">Shop Removed</span>}<p className="text-xs">{r.referrer?.owner?.name || '—'}</p><p className="text-xs text-ink-mute">{r.referrer?.owner?.email || '—'} · <span className="font-mono">{r.code}</span></p></td>
                  <td>{r.referred ? <Link to={`/admin/shops/${r.referred._id}`} className="font-semibold text-brand-700 hover:underline">{r.referred.name}</Link> : <span className="text-ink-mute">Shop Removed</span>}<p className="text-xs">{r.referred?.owner?.name || '—'}</p><p className="text-xs text-ink-mute">{r.referred?.owner?.email || '—'}</p></td>
                  <td><StatusBadge status={r.status === 'approved' ? 'paid' : r.status} label={r.status === 'approved' ? 'Approved' : undefined} />{r.rejectReason && <p className="mt-1 max-w-[180px] text-xs text-red-600">{r.rejectReason}</p>}</td>
                  <td>{r.rewardDays} days</td>
                  <td className="px-4 text-right">
                    {r.status === 'pending' && <div className="inline-flex gap-1">
                      <button type="button" className="btn-sm btn bg-emerald-600 text-white hover:bg-emerald-700" onClick={() => { setSelected(r); setDays(data.referralRewardDays); }}><Check size={13} /> Verify & Approve</button>
                      <button type="button" className="btn-danger btn-sm" onClick={() => setReject({ referral: r, reason: '' })}><X size={13} /> Reject</button>
                    </div>}
                    {r.status === 'processing' && (r.processingAt && Date.now() - new Date(r.processingAt).getTime() >= 5 * 60 * 1000
                      ? <button type="button" className="btn-outline btn-sm" onClick={() => { setSelected(r); setDays(data.referralRewardDays); }}>Retry Approval</button>
                      : <span className="text-xs text-amber-700">Applying reward…</span>)}
                    {r.status === 'approved' && r.approvedAt && <span className="text-xs text-ink-mute">Approved {dateTime(r.approvedAt)}</span>}
                  </td>
                </tr>
              ))}
              {data.items.length === 0 && <tr><td colSpan={6} className="py-10 text-center text-ink-mute">{status === 'pending' ? 'No Pending Referrals' : status === 'processing' ? 'No Referrals Processing' : 'No Referrals Yet'}</td></tr>}
            </tbody>
          </table>
        </div>
      )}
      {data && <Pager page={data.page} total={data.total} limit={data.limit} onPage={setPage} />}
      <Modal open={!!selected} onClose={() => setSelected(null)} title="Verify Referral & Apply Reward">
        {selected && <form onSubmit={approve} className="space-y-4">
          <p className="text-sm text-ink-soft">{selected.referrer?.name || 'Referring shop'} referred {selected.referred?.name || 'a new shop'}. Approval adds days to the referring shop's subscription.</p>
          <div><label className="label">Reward Days For This Approval</label><input type="number" required min="1" max="3650" className="input" value={days} onChange={(e) => setDays(e.target.value)} /></div>
          <button className="btn-primary w-full" disabled={busy}>{busy ? 'Applying…' : `Approve And Add ${days || 0} Days`}</button>
        </form>}
      </Modal>
      <Modal open={!!reject} onClose={() => setReject(null)} title="Reject Referral">
        {reject && <form onSubmit={doReject} className="space-y-4">
          <p className="text-sm text-ink-soft">{reject.referral.referrer?.name} referred {reject.referral.referred?.name}.</p>
          <div><label className="label">Reason (Optional)</label><input className="input" maxLength={300} value={reject.reason} onChange={(e) => setReject({ ...reject, reason: e.target.value })} /></div>
          <button className="btn-danger w-full" disabled={busy}>{busy ? 'Rejecting…' : 'Reject Referral'}</button>
        </form>}
      </Modal>
    </div>
  );
}
