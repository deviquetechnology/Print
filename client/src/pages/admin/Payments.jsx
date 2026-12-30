import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import toast from 'react-hot-toast';
import { Check, X, Image as ImageIcon } from 'lucide-react';
import { api } from '../../lib/api';
import { dateTime, inr } from '../../lib/format';
import Modal from '../../components/Modal';
import StatusBadge from '../../components/StatusBadge';
import Spinner from '../../components/Spinner';
import { PageHead, Pager } from './ui';
import { confirmDialog } from '../../lib/dialog';

function Screenshot({ payment, onClose }) {
  const [url, setUrl] = useState(null);
  useEffect(() => {
    if (!payment) return undefined;
    let u;
    api(`/admin/payments/${payment._id}/screenshot`, { auth: 'admin', raw: true }).then((r) => r.blob()).then((b) => { u = URL.createObjectURL(b); setUrl(u); }).catch((e) => toast.error(e.message));
    return () => { if (u) URL.revokeObjectURL(u); setUrl(null); };
  }, [payment]);
  return (
    <Modal open={!!payment} onClose={onClose} title={`Screenshot · UTR ${payment?.utr || ''}`}>
      {url ? <img src={url} alt="Payment Screenshot" className="mx-auto max-h-[70vh] rounded-xl" /> : <Spinner full />}
    </Modal>
  );
}

export default function Payments() {
  const [tab, setTab] = useState('pending');
  const [method, setMethod] = useState('');
  const [page, setPage] = useState(1);
  const [data, setData] = useState(null);
  const [shot, setShot] = useState(null);
  const [reject, setReject] = useState(null);

  const load = useCallback(() => {
    const status = tab === 'pending' ? 'pending' : '';
    api(`/admin/payments?status=${status}&method=${method}&page=${page}`, { auth: 'admin' }).then(setData).catch((e) => toast.error(e.message));
  }, [tab, method, page]);
  useEffect(() => { load(); }, [load]);

  const approve = async (p) => {
    if (!(await confirmDialog({ title: `Approve ${inr(p.amount)}?`, message: `From ${p.shop?.name || 'This Shop'}. Their Subscription Will Start Right Away.`, tone: 'success', confirmText: 'Approve Payment' }))) return;
    try { await api(`/admin/payments/${p._id}/approve`, { method: 'POST', auth: 'admin' }); toast.success('Approved – Subscription Started'); load(); } catch (e) { toast.error(e.message); }
  };
  const doReject = async (e) => {
    e.preventDefault();
    try { await api(`/admin/payments/${reject.p._id}/reject`, { method: 'POST', auth: 'admin', body: { reason: reject.reason } }); toast.success('Rejected'); setReject(null); load(); } catch (err) { toast.error(err.message); }
  };

  return (
    <div className="mx-auto max-w-6xl">
      <PageHead title="Payments" sub="Approve Manual UPI Payments And See Full History." />
      <div className="mb-4 flex flex-wrap gap-2">
        {[['pending', 'Pending Approval'], ['all', 'Payment History']].map(([k, l]) => (
          <button type="button" key={k} onClick={() => { setTab(k); setPage(1); }} className={tab === k ? 'btn-primary' : 'btn-outline'}>{l}</button>
        ))}
        {tab === 'all' && (
          <select className="input w-auto" value={method} onChange={(e) => { setMethod(e.target.value); setPage(1); }}>
            <option value="">All Methods</option><option value="razorpay">Razorpay</option><option value="upi">Manual UPI</option><option value="coupon">100% Coupon</option>
          </select>
        )}
      </div>
      {!data ? <Spinner full /> : (
        <div className="card overflow-x-auto">
          <table className="w-full min-w-[900px] text-sm">
            <thead><tr className="table-head border-b border-slate-100"><th className="px-4 py-3">Date</th><th>Shop</th><th>Plan</th><th>Method</th><th>Amount</th><th>UTR / Ref</th><th>Status</th><th className="px-4 text-right">Action</th></tr></thead>
            <tbody className="divide-y divide-slate-100">
              {data.items.map((p) => (
                <tr key={p._id}>
                  <td className="px-4 py-3 text-xs">{dateTime(p.createdAt)}</td>
                  <td>{p.shop ? <Link to={`/admin/shops/${p.shop._id}`} className="font-semibold text-brand-700 hover:underline">{p.shop.name}</Link> : <span className="text-ink-mute">{p.shopLabel || 'Deleted Shop'}</span>}</td>
                  <td>{p.planSnapshot?.name}</td>
                  <td className="uppercase">{p.method}</td>
                  <td><b>{inr(p.amount)}</b>{p.couponCode && <p className="text-xs text-emerald-600">{p.couponCode} (−{inr(p.discountAmount)})</p>}</td>
                  <td className="font-mono text-xs">{p.utr || p.razorpayPaymentId || p.razorpayOrderId || '—'}</td>
                  <td><StatusBadge status={p.status} />{p.rejectReason && <p className="max-w-[160px] text-xs text-red-600">{p.rejectReason}</p>}</td>
                  <td className="px-4 text-right">
                    <div className="inline-flex gap-1">
                      {p.hasScreenshot && <button type="button" className="btn-outline btn-sm" onClick={() => setShot(p)}><ImageIcon size={13} /> View</button>}
                      {p.status === 'pending' && (<>
                        <button type="button" className="btn-sm btn bg-emerald-600 text-white hover:bg-emerald-700" onClick={() => approve(p)}><Check size={13} /> Approve</button>
                        <button type="button" className="btn-danger btn-sm" onClick={() => setReject({ p, reason: '' })}><X size={13} /> Reject</button>
                      </>)}
                    </div>
                  </td>
                </tr>
              ))}
              {data.items.length === 0 && <tr><td colSpan={8} className="py-10 text-center text-ink-mute">{tab === 'pending' ? 'No Pending Payments 🎉' : 'No Payments Yet'}</td></tr>}
            </tbody>
          </table>
        </div>
      )}
      {data && <Pager page={data.page} total={data.total} limit={data.limit} onPage={setPage} />}
      <Screenshot payment={shot} onClose={() => setShot(null)} />
      <Modal open={!!reject} onClose={() => setReject(null)} title="Reject Payment">
        {reject && (
          <form onSubmit={doReject} className="space-y-4">
            <p className="text-sm text-ink-soft">{reject.p.shop?.name} · {inr(reject.p.amount)} · UTR {reject.p.utr}</p>
            <div><label className="label">Reason (Shown To Shop)</label><input className="input" required minLength={3} value={reject.reason} onChange={(e) => setReject({ ...reject, reason: e.target.value })} placeholder="E.g. Amount Not Received" /></div>
            <button className="btn-danger w-full">Reject Payment</button>
          </form>
        )}
      </Modal>
    </div>
  );
}
