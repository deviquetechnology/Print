import { useCallback, useEffect, useState } from 'react';
import { useNavigate, useOutletContext } from 'react-router-dom';
import toast from 'react-hot-toast';
import { Check, CreditCard, QrCode, KeyRound, Gift, Copy, CheckCircle2, Upload, Tag, AlertTriangle } from 'lucide-react';
import { api, assetUrl } from '../../lib/api';
import { inr, dateOnly, dateTime } from '../../lib/format';
import Spinner from '../../components/Spinner';
import StatusBadge from '../../components/StatusBadge';

/** Bug #34: plan names like "one month" show as "One Month" */
const titleCase = (v) => String(v || '').replace(/\b([a-z])/g, (m) => m.toUpperCase());

function loadRazorpay() {
  if (window.Razorpay) return Promise.resolve(true);
  return new Promise((resolve) => {
    const s = document.createElement('script');
    s.src = 'https://checkout.razorpay.com/v1/checkout.js';
    s.onload = () => resolve(true);
    s.onerror = () => resolve(false);
    document.body.appendChild(s);
  });
}

function RedeemCard({ onDone }) {
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    try {
      const d = await api('/billing/redeem', { method: 'POST', auth: 'shop', body: { code } });
      toast.success(`${d.plan.name} Activated For ${d.plan.durationDays} Days`);
      setCode('');
      onDone();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <form onSubmit={submit} className="card p-5">
      <div className="flex items-center gap-2"><KeyRound size={18} className="text-brand-600" /><h3 className="font-bold">Have An Activation Code?</h3></div>
      <p className="mt-1 text-xs text-ink-mute">Enter The Code You Got From Devique. Plan Starts Immediately.</p>
      <div className="mt-3 flex gap-2">
        <input className="input font-mono uppercase" placeholder="DVQ-XXXX-XXXX" value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} required minLength={4} />
        <button className="btn-primary" disabled={busy}>{busy ? '…' : 'Activate'}</button>
      </div>
    </form>
  );
}

function UpiPay({ upi, plan, quote, coupon, onDone }) {
  const [utr, setUtr] = useState('');
  const [file, setFile] = useState(null);
  const [busy, setBusy] = useState(false);
  const amount = quote?.amount ?? plan.priceInr;
  // Bug #1: unique tr per attempt. Manual UPI is a personal/admin VPA, so customers scan the QR and enter the UTR.
  const [txnRef] = useState(() => `DPB${Date.now().toString(36).toUpperCase()}${Math.random().toString(36).slice(2, 6).toUpperCase()}`);
  const upiLink = `upi://pay?pa=${encodeURIComponent(upi.upiId)}&pn=${encodeURIComponent(upi.payeeName || 'Devique Technology')}&tr=${txnRef}&am=${Number(amount).toFixed(2)}&cu=INR&tn=${encodeURIComponent(`Devique Print ${titleCase(plan.name)}`)}`;
  const submit = async (e) => {
    e.preventDefault();
    if (!file) return toast.error('Please Upload Payment Screenshot');
    const fd = new FormData();
    fd.append('screenshot', file);
    fd.append('planId', plan._id);
    fd.append('couponCode', coupon || '');
    fd.append('utr', utr.trim());
    setBusy(true);
    try {
      const d = await api('/billing/upi', { method: 'POST', auth: 'shop', form: fd });
      if (d.activated) toast.success('Plan Activated');
      else toast.success('Payment Submitted. Plan Starts After Verification (Usually Within A Few Hours).', { duration: 6000 });
      onDone();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <form onSubmit={submit} className="grid gap-5 sm:grid-cols-[200px_1fr]">
      <div className="text-center">
        {upi.qrUrl ? <img src={assetUrl(upi.qrUrl)} alt="UPI QR" className="mx-auto w-48 rounded-2xl border border-slate-100" /> : <div className="grid h-48 place-items-center rounded-2xl bg-slate-50 text-xs text-ink-mute">No QR Image</div>}
        {/* Bug #1: manual UPI is a personal VPA, so no app-intent button (GPay/PhonePe decline it). Scan QR or pay to the UPI ID, then enter the UTR. */}
        {upi.merchant && <a href={upiLink} className="btn-soft btn-sm mt-3 sm:hidden">Open UPI App</a>}
      </div>
      <div className="space-y-3">
        <div className="rounded-2xl bg-brand-50 p-4">
          <p className="text-xs font-semibold uppercase text-ink-mute">Pay Exactly</p>
          <p className="font-display text-3xl font-extrabold text-brand-700">{inr(amount)}</p>
          <div className="mt-2 flex items-center gap-2 text-sm"><span className="font-mono font-semibold">{upi.upiId}</span>
            <button type="button" className="text-brand-700" aria-label="Copy UPI ID" onClick={() => { navigator.clipboard.writeText(upi.upiId); toast.success('UPI Id Copied'); }}><Copy size={14} /></button>
          </div>
        </div>
        <div><label className="label">UTR / Transaction Id</label><input className="input font-mono" required value={utr} onChange={(e) => setUtr(e.target.value.replace(/\s/g, ''))} placeholder="12 Digit UTR From UPI App" /></div>
        <div>
          <label className="label">Payment Screenshot</label>
          <label className="flex cursor-pointer items-center gap-2 rounded-xl border border-dashed border-slate-300 px-3.5 py-3 text-sm text-ink-soft hover:border-brand-400">
            <Upload size={16} /> {file ? file.name : 'Choose Image (JPG / PNG, Max 5 MB)'}
            <input type="file" accept="image/png,image/jpeg,image/webp" hidden onChange={(e) => setFile(e.target.files?.[0] || null)} />
          </label>
        </div>
        <button className="btn-primary w-full" disabled={busy}>{busy ? 'Submitting…' : 'Submit For Verification'}</button>
      </div>
    </form>
  );
}

export default function Billing() {
  const nav = useNavigate();
  const { refresh } = useOutletContext();
  const [opt, setOpt] = useState(null);
  const [history, setHistory] = useState({ payments: [], subscriptions: [] });
  const [plan, setPlan] = useState(null);
  const [coupon, setCoupon] = useState('');
  const [quote, setQuote] = useState(null);
  const [method, setMethod] = useState(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const [o, h] = await Promise.all([api('/billing/options', { auth: 'shop' }), api('/billing/history', { auth: 'shop' })]);
    setOpt(o);
    setHistory(h);
    setMethod((m) => m || (o.methods.razorpay ? 'razorpay' : o.methods.upi ? 'upi' : null));
  }, []);
  const [loadError, setLoadError] = useState('');
  // Bug #15: first load can hit a cold API; retry once, then show a Retry button instead of a blank page
  const firstLoad = useCallback(async () => {
    setLoadError('');
    try { await load(); } catch {
      await new Promise((r) => setTimeout(r, 1500));
      try { await load(); } catch (e) { setLoadError(e.message || 'Could Not Load Billing'); }
    }
  }, [load]);
  useEffect(() => { firstLoad(); }, [firstLoad]);

  const done = async () => {
    setPlan(null); setQuote(null); setCoupon('');
    await Promise.all([load(), refresh()]);
  };

  const applyCoupon = async () => {
    if (!coupon.trim()) return setQuote(null);
    try {
      setQuote(await api('/billing/quote', { method: 'POST', auth: 'shop', body: { planId: plan._id, couponCode: coupon.trim() } }));
      toast.success('Coupon Applied');
    } catch (e) {
      setQuote(null);
      toast.error(e.message);
    }
  };

  const startTrial = async (p) => {
    try {
      await api('/billing/trial', { method: 'POST', auth: 'shop', body: { planId: p._id } });
      toast.success(`${p.trialDays} Day Free Trial Started`);
      await done();
      nav('/dashboard');
    } catch (e) { toast.error(e.message); }
  };

  const payRazorpay = async () => {
    setBusy(true);
    try {
      const o = await api('/billing/razorpay/order', { method: 'POST', auth: 'shop', body: { planId: plan._id, couponCode: quote?.coupon?.code || '' } });
      if (o.activated) { toast.success('Plan Activated'); return await done(); }
      if (!(await loadRazorpay())) throw new Error('Could Not Load Razorpay. Check Internet.');
      const rz = new window.Razorpay({
        key: o.keyId, order_id: o.orderId, amount: o.amount, currency: o.currency,
        name: 'Devique Print', description: `${o.quote.plan.name} · ${o.quote.plan.durationDays} Days`,
        prefill: o.prefill, theme: { color: '#1B55F5' },
        handler: async (resp) => {
          try {
            await api('/billing/razorpay/verify', { method: 'POST', auth: 'shop', body: resp });
            toast.success('Payment Successful! Plan Activated.');
            await done();
          } catch (e) { toast.error(`${e.message}. If Money Was Deducted, It Will Activate Automatically.`); }
        },
        modal: { ondismiss: () => setBusy(false) },
      });
      rz.on('payment.failed', (r) => toast.error(r.error?.description || 'Payment Failed'));
      rz.open();
    } catch (e) {
      toast.error(e.message);
    } finally {
      setBusy(false);
    }
  };

  if (!opt && loadError) {
    return (
      <div className="card mx-auto max-w-md p-6 text-center">
        <p className="font-bold">Could Not Load Plan & Billing</p>
        <p className="mt-1 text-sm text-ink-soft">{loadError}</p>
        <button type="button" className="btn-primary mt-4" onClick={firstLoad}>Retry</button>
      </div>
    );
  }
  if (!opt) return <Spinner full />;
  const sub = opt.subscription;
  const anyPay = opt.methods.razorpay || opt.methods.upi;

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <div>
        <h1 className="text-2xl font-extrabold">Plan & Billing</h1>
        <p className="text-sm text-ink-soft">Renew Or Extend Anytime. New Days Are Added On Top Of Your Current Plan.</p>
      </div>

      <div className={`card flex flex-wrap items-center justify-between gap-4 p-5 ${sub.active ? '' : 'ring-2 ring-amber-200'}`}>
        <div className="flex items-center gap-3">
          <div className={`grid h-11 w-11 place-items-center rounded-2xl ${sub.active ? 'bg-emerald-50 text-emerald-600' : 'bg-amber-50 text-amber-600'}`}>{sub.active ? <CheckCircle2 size={22} /> : <AlertTriangle size={22} />}</div>
          <div>
            <p className="font-bold">{sub.active ? 'Plan Active' : 'Subscription Expired'}</p>
            <p className="text-sm text-ink-soft">{sub.active ? `${sub.daysLeft} Days Left · Valid Till ${dateOnly(sub.endsAt)}` : 'Choose A Plan Below To Start Accepting Uploads.'}</p>
          </div>
        </div>
      </div>

      <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
        {opt.plans.map((p) => (
          <div key={p._id} className={`card flex flex-col p-5 transition ${plan?._id === p._id ? 'ring-2 ring-brand-500' : ''}`}>
            <div className="flex items-start justify-between gap-2">
              <h3 className="font-bold">{titleCase(p.name)}</h3>
              {p.trialDays > 0 && opt.trialAvailable && !sub.active && <span className="chip bg-emerald-50 text-emerald-700">{p.trialDays} Day Trial</span>}
            </div>
            <p className="mt-2"><span className="font-display text-3xl font-extrabold">{inr(p.priceInr)}</span><span className="text-sm text-ink-mute"> / {p.durationDays} Days</span></p>
            <ul className="mt-3 flex-1 space-y-1.5 text-sm">
              {(p.features || '').split('\n').filter(Boolean).map((f) => <li key={f} className="flex gap-2"><Check size={15} className="mt-0.5 shrink-0 text-brand-600" /> {f}</li>)}
            </ul>
            <div className="mt-4 grid gap-2">
              {anyPay && <button type="button" className="btn-primary" onClick={() => { setPlan(p); setQuote(null); setCoupon(''); }}>{sub.active ? 'Extend With This Plan' : 'Choose Plan'}</button>}
              {p.trialDays > 0 && opt.trialAvailable && !sub.active && <button type="button" className="btn-soft" onClick={() => startTrial(p)}><Gift size={15} /> Start Free Trial</button>}
            </div>
          </div>
        ))}
      </div>

      {plan && (
        <div className="card p-5 sm:p-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="font-bold">Pay For {titleCase(plan.name)}</h2>
            <div className="text-right text-sm">
              {quote?.discount ? <p className="text-ink-mute line-through">{inr(quote.original)}</p> : null}
              <p className="font-display text-2xl font-extrabold">{inr(quote?.amount ?? plan.priceInr)}</p>
            </div>
          </div>
          <div className="mt-4 flex gap-2">
            <div className="relative flex-1"><Tag size={15} className="absolute left-3 top-3 text-ink-mute" /><input className="input pl-9 uppercase" placeholder="Coupon Code" value={coupon} onChange={(e) => setCoupon(e.target.value.toUpperCase())} /></div>
            <button type="button" className="btn-outline" onClick={applyCoupon}>Apply</button>
          </div>
          {quote?.coupon && <p className="mt-2 text-sm font-semibold text-emerald-600">{quote.coupon.code}: {quote.coupon.percent}% Off · You Save {inr(quote.discount)}</p>}

          <div className="mt-5 flex gap-2">
            {opt.methods.razorpay && <button type="button" onClick={() => setMethod('razorpay')} className={method === 'razorpay' ? 'btn-primary' : 'btn-outline'}><CreditCard size={16} /> Card / UPI / Netbanking</button>}
            {opt.methods.upi && <button type="button" onClick={() => setMethod('upi')} className={method === 'upi' ? 'btn-primary' : 'btn-outline'}><QrCode size={16} /> Manual UPI</button>}
          </div>
          <div className="mt-5">
            {method === 'razorpay' && opt.methods.razorpay && (
              <button type="button" className="btn-primary btn-lg w-full sm:w-auto" onClick={payRazorpay} disabled={busy}>{busy ? 'Opening…' : `Pay ${inr(quote?.amount ?? plan.priceInr)} Securely`}</button>
            )}
            {method === 'upi' && opt.methods.upi && <UpiPay upi={opt.upi} plan={plan} quote={quote} coupon={quote?.coupon?.code} onDone={done} />}
          </div>
        </div>
      )}

      {!anyPay && !opt.methods.code && <p className="text-sm text-ink-soft">Online Payment Is Not Available Right Now. Please Contact {opt.support.email}.</p>}
      {opt.methods.code && <RedeemCard onDone={done} />}

      <div className="card p-5">
        <h2 className="mb-3 font-bold">Payment History</h2>
        {history.payments.length === 0 && history.subscriptions.length === 0 ? <p className="text-sm text-ink-mute">No History Yet.</p> : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[560px] text-sm">
              <thead><tr className="table-head"><th className="py-2">Date</th><th>Plan</th><th>Method</th><th>Amount</th><th>Status</th></tr></thead>
              <tbody className="divide-y divide-slate-100">
                {history.payments.map((p) => (
                  <tr key={p._id}><td className="py-2.5">{dateTime(p.createdAt)}</td><td>{titleCase(p.planSnapshot?.name)}</td><td className="capitalize">{p.method === 'upi' ? 'UPI' : p.method}</td><td>{inr(p.amount)}</td>
                    <td><StatusBadge status={p.status} label={p.status === 'pending' ? 'Under Review' : undefined} />{p.rejectReason && <p className="text-xs text-red-600">{p.rejectReason}</p>}</td></tr>
                ))}
                {history.subscriptions.filter((s) => ['code', 'trial', 'admin', 'referral'].includes(s.source)).map((s) => (
                  <tr key={s._id}><td className="py-2.5">{dateTime(s.createdAt)}</td><td>{titleCase(s.plan?.name) || 'Extension'}</td><td className="capitalize">{s.source === 'code' ? 'Activation Code' : s.source === 'referral' ? 'Referral Reward' : s.source}</td><td>+{s.days} Days</td><td><StatusBadge status="paid" label="Active" /></td></tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
