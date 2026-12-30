import { useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { CreditCard, QrCode, KeyRound, Upload, AlertTriangle, Gift } from 'lucide-react';
import { api, assetUrl } from '../../lib/api';
import Spinner from '../../components/Spinner';
import { PageHead, Toggle } from './ui';

export default function Settings() {
  const [s, setS] = useState(null);
  const [envInfo, setEnvInfo] = useState({});
  const [busy, setBusy] = useState(false);
  useEffect(() => { api('/admin/settings', { auth: 'admin' }).then((d) => { setS(d.settings); setEnvInfo(d.env); }); }, []);
  if (!s) return <Spinner full />;

  const save = async () => {
    setBusy(true);
    try {
      const d = await api('/admin/settings', { method: 'PUT', auth: 'admin', body: {
        razorpayEnabled: s.razorpayEnabled, upiEnabled: s.upiEnabled, codeEnabled: s.codeEnabled, upiId: s.upiId, upiPayeeName: s.upiPayeeName, supportPhone: s.supportPhone, supportEmail: s.supportEmail,
        referralEnabled: s.referralEnabled, referralRewardDays: Number(s.referralRewardDays), referralOfferText: s.referralOfferText,
      } });
      setS(d.settings);
      toast.success('Settings Saved');
    } catch (e) { toast.error(e.message); } finally { setBusy(false); }
  };
  const uploadQr = async (file) => {
    if (!file) return;
    const fd = new FormData();
    fd.append('qr', file);
    try { const d = await api('/admin/settings/upi-qr', { method: 'POST', auth: 'admin', form: fd }); setS((prev) => ({ ...prev, upiQr: d.settings.upiQr })); toast.success('UPI QR Uploaded'); } catch (e) { toast.error(e.message); }
  };

  return (
    <div className="mx-auto max-w-4xl space-y-5">
      <PageHead title="Payment & Referral Settings" sub="Control Payment Options And Shop Referral Rewards."><button type="button" className="btn-primary" onClick={save} disabled={busy}>{busy ? 'Saving…' : 'Save Settings'}</button></PageHead>

      <div className="card p-5">
        <div className="flex items-center justify-between gap-4">
          <div className="flex items-center gap-3"><CreditCard className="text-brand-600" /><div><h2 className="font-bold">Razorpay</h2><p className="text-xs text-ink-mute">Card, UPI, Netbanking. Auto Activates On Verified Payment.</p></div></div>
          <Toggle checked={s.razorpayEnabled} onChange={(v) => setS({ ...s, razorpayEnabled: v })} />
        </div>
        {!envInfo.razorpayKeysPresent && <p className="mt-3 flex items-center gap-2 rounded-xl bg-amber-50 p-3 text-xs text-amber-800"><AlertTriangle size={14} /> RAZORPAY_KEY_ID / RAZORPAY_KEY_SECRET Are Not Set In Server .env – Razorpay Will Stay Hidden For Shops.</p>}
        {envInfo.razorpayKeysPresent && !envInfo.razorpayWebhookSecretPresent && <p className="mt-3 rounded-xl bg-amber-50 p-3 text-xs text-amber-800">Tip: Set RAZORPAY_WEBHOOK_SECRET For Webhook Backup Activation.</p>}
      </div>

      <div className="card p-5">
        <div className="flex items-center justify-between gap-4">
          <div className="flex items-center gap-3"><QrCode className="text-brand-600" /><div><h2 className="font-bold">Manual UPI</h2><p className="text-xs text-ink-mute">Shop Pays To Your UPI, Uploads Screenshot + UTR, You Approve.</p></div></div>
          <Toggle checked={s.upiEnabled} onChange={(v) => setS({ ...s, upiEnabled: v })} />
        </div>
        <div className="mt-5 grid gap-5 sm:grid-cols-[1fr_180px]">
          <div className="space-y-4">
            <div><label className="label">UPI Id</label><input className="input font-mono" value={s.upiId} onChange={(e) => setS({ ...s, upiId: e.target.value.trim() })} placeholder="yourname@okaxis" /></div>
            <div><label className="label">Payee Name</label><input className="input" value={s.upiPayeeName} onChange={(e) => setS({ ...s, upiPayeeName: e.target.value })} /></div>
          </div>
          <div className="text-center">
            {s.upiQr?.url ? <img src={assetUrl(s.upiQr.url)} alt="UPI QR" className="mx-auto h-40 w-40 rounded-xl border border-slate-100 object-contain" /> : <div className="grid h-40 place-items-center rounded-xl bg-slate-50 text-xs text-ink-mute">No QR Uploaded</div>}
            <label className="btn-soft btn-sm mt-2 cursor-pointer"><Upload size={13} /> Upload QR<input type="file" accept="image/png,image/jpeg,image/webp" hidden onChange={(e) => uploadQr(e.target.files?.[0])} /></label>
          </div>
        </div>
      </div>

      <div className="card p-5">
        <div className="flex items-center justify-between gap-4">
          <div className="flex items-center gap-3"><KeyRound className="text-brand-600" /><div><h2 className="font-bold">Activation Codes</h2><p className="text-xs text-ink-mute">Shops Can Redeem Codes You Generate.</p></div></div>
          <Toggle checked={s.codeEnabled} onChange={(v) => setS({ ...s, codeEnabled: v })} />
        </div>
      </div>

      <div className="card space-y-4 p-5">
        <div className="flex items-center justify-between gap-4">
          <div className="flex items-center gap-3"><Gift className="text-brand-600" /><div><h2 className="font-bold">Shop Referrals</h2><p className="text-xs text-ink-mute">Shops Earn Reward Days Only After You Verify And Approve A Referral.</p></div></div>
          <Toggle checked={s.referralEnabled} onChange={(v) => setS({ ...s, referralEnabled: v })} label={s.referralEnabled ? 'On' : 'Off'} />
        </div>
        <div className="grid gap-4 sm:grid-cols-[180px_1fr]">
          <div><label className="label">Default Reward Days</label><input type="number" min="1" max="3650" className="input" value={s.referralRewardDays} onChange={(e) => setS({ ...s, referralRewardDays: e.target.value })} /></div>
          <div><label className="label">Offer Text Shown To Shops</label><textarea className="input min-h-24" maxLength={500} value={s.referralOfferText} onChange={(e) => setS({ ...s, referralOfferText: e.target.value })} placeholder="Write the referral offer shops will see." /></div>
        </div>
      </div>

      <div className="card grid gap-4 p-5 sm:grid-cols-2">
        <h2 className="font-bold sm:col-span-2">Support Contact (Shown To Shops)</h2>
        <div><label className="label">Support Phone</label><input className="input" value={s.supportPhone} onChange={(e) => setS({ ...s, supportPhone: e.target.value })} /></div>
        <div><label className="label">Support Email</label><input className="input" value={s.supportEmail} onChange={(e) => setS({ ...s, supportEmail: e.target.value })} /></div>
      </div>
      <p className="text-xs text-ink-mute">File Storage: {envInfo.storage}</p>
    </div>
  );
}
