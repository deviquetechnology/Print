import { useEffect, useRef, useState } from 'react';
import { Link, Navigate, useLocation, useNavigate } from 'react-router-dom';
import toast from 'react-hot-toast';
import AuthShell from './AuthShell';
import Captcha from '../../components/Captcha';
import OtpInput from '../../components/OtpInput';
import PasswordInput from '../../components/PasswordInput';
import GoogleButton, { OrDivider } from '../../components/GoogleButton';
import AgreementCheckbox, { acceptedList, useAgreements } from '../../components/AgreementCheckbox';
import { api, tokens } from '../../lib/api';

// email + name from the Google ID token, only to show "Signing up as ..." (the server verifies the token)
function googleProfile(credential) {
  try {
    const part = credential.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    const json = decodeURIComponent(atob(part).split('').map((c) => `%${c.charCodeAt(0).toString(16).padStart(2, '0')}`).join(''));
    const p = JSON.parse(json);
    return { email: p.email || '', name: p.name || '', picture: p.picture || '' };
  } catch {
    return { email: '', name: '', picture: '' };
  }
}
import { useShopAuth } from '../../lib/auth';

export default function Register() {
  const nav = useNavigate();
  const loc = useLocation();
  const { user, signIn } = useShopAuth();
  const terms = useAgreements();
  const [agreed, setAgreed] = useState(false);
  // Google credential waiting for the agreement tick (also arrives from the Login page)
  const [google, setGoogle] = useState(() => (loc.state?.googleCredential ? { credential: loc.state.googleCredential, ...googleProfile(loc.state.googleCredential) } : null));
  const [googleBusy, setGoogleBusy] = useState(false);
  const [f, setF] = useState({ shopName: '', name: '', email: '', phone: '', city: '', address: '', password: '' });
  const [referralCode, setReferralCode] = useState(() => new URLSearchParams(window.location.search).get('referral') || '');
  const [referralSettings, setReferralSettings] = useState(null);
  const [busy, setBusy] = useState(false);
  const [cap, setCap] = useState({});
  const [otpStep, setOtpStep] = useState(false);
  const [otp, setOtp] = useState('');
  const [verifying, setVerifying] = useState(false);
  const [resending, setResending] = useState(false);
  const [resendSeconds, setResendSeconds] = useState(0);
  const [error, setError] = useState('');
  const capRef = useRef(null);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });

  useEffect(() => {
    if (resendSeconds <= 0) return undefined;
    const timer = setTimeout(() => setResendSeconds((seconds) => Math.max(0, seconds - 1)), 1000);
    return () => clearTimeout(timer);
  }, [resendSeconds]);

  useEffect(() => {
    let active = true;
    let errorShown = false;
    const refreshReferralSettings = () => api('/public/referrals').then((settings) => {
      if (active) setReferralSettings(settings);
    }).catch((err) => {
      if (active && !errorShown) {
        errorShown = true;
        toast.error(`Referral Offer Could Not Load: ${err.message}`);
      }
    });
    refreshReferralSettings();
    const interval = setInterval(() => { if (!document.hidden) refreshReferralSettings(); }, 60000);
    window.addEventListener('focus', refreshReferralSettings);
    return () => {
      active = false;
      clearInterval(interval);
      window.removeEventListener('focus', refreshReferralSettings);
    };
  }, []);

  if (user) return <Navigate to="/dashboard" replace />;

  const mustAgree = terms.list.some((a) => a.required);
  const agreementsOk = !mustAgree || agreed;
  const agreements = agreed ? acceptedList(terms.list) : [];

  const googleSignUp = async (credential) => {
    if (!agreementsOk) {
      setError('Please Tick The Agreement Box To Create Your Account');
      toast.error('Please Accept The Agreement First');
      return;
    }
    setError('');
    setGoogleBusy(true);
    try {
      const d = await api('/auth/google/register', { method: 'POST', body: { credential, agreements, referralCode } });
      if (d.user.role === 'superadmin') {
        tokens.clear('shop'); tokens.set('admin', d.token); nav('/admin', { replace: true }); return;
      }
      tokens.clear('admin');
      signIn(d);
      if (d.existing) {
        toast.success(`Welcome Back, ${d.shop?.name || d.user.name}`);
        nav('/dashboard', { replace: true });
      } else {
        toast.success('Shop Created! Add Your Shop Details In Settings.');
        nav('/dashboard/settings', { replace: true, state: { completeProfile: true } });
      }
    } catch (err) {
      setError(err.message);
      toast.error(err.message);
      if (err.code === 'GOOGLE_BAD_TOKEN') setGoogle(null);
    } finally {
      setGoogleBusy(false);
    }
  };

  const onGoogle = (credential) => {
    const g = { credential, ...googleProfile(credential) };
    setGoogle(g);
    if (agreementsOk) googleSignUp(credential);
  };

  const submit = async (e) => {
    e.preventDefault();
    if (!agreementsOk) {
      setError('Please Tick The Agreement Box To Create Your Account');
      return;
    }
    setError('');
    setBusy(true);
    try {
      const d = await api('/auth/register', { method: 'POST', body: { ...f, ...cap, agreements, referralCode } });
      setOtpStep(true);
      setOtp('');
      setResendSeconds(d.resendAfter || 60);
      toast.success(`Check Your Inbox For The Verification Code Sent To ${d.email}`);
    } catch (err) {
      setError(err.message);
      toast.error(err.message);
      capRef.current?.reload();
    } finally {
      setBusy(false);
    }
  };

  const verify = async (e) => {
    e.preventDefault();
    if (otp.length !== 6) {
      setError('Enter The 6 Digit Verification Code');
      return;
    }
    setError('');
    setVerifying(true);
    try {
      const d = await api('/auth/register/verify', { method: 'POST', body: { email: f.email, otp } });
      signIn(d);
      toast.success('Shop Registered! Choose A Plan To Start.');
      nav('/dashboard/billing');
    } catch (err) {
      setError(err.message);
      toast.error(err.message);
    } finally {
      setVerifying(false);
    }
  };

  const resend = async () => {
    setError('');
    setResending(true);
    try {
      const d = await api('/auth/register/resend', { method: 'POST', body: { email: f.email } });
      setResendSeconds(d.resendAfter || 60);
      setOtp('');
      toast.success('If Registration Is Pending, A New Code Is On Its Way');
    } catch (err) {
      setError(err.message);
      toast.error(err.message);
    } finally {
      setResending(false);
    }
  };

  const otpBusy = verifying || resending;
  const countdown = `${String(Math.floor(resendSeconds / 60)).padStart(2, '0')}:${String(resendSeconds % 60).padStart(2, '0')}`;

  return (
    <AuthShell
      title={otpStep ? 'Verify Your Email' : 'Register Your Shop'}
      subtitle={otpStep ? `Enter The 6 Digit Code Sent To ${f.email}.` : 'Get Your Shop QR Code In 1 Minute.'}
    >
      {otpStep ? (
        <form onSubmit={verify} className="space-y-4">
          <div>
            <label className="label">Email Verification Code</label>
            <OtpInput value={otp} onChange={(value) => { setOtp(value); setError(''); }} disabled={otpBusy} />
            {otp.length !== 6 && <p className="mt-2 text-xs text-ink-mute">Enter all 6 digits. The code expires in 10 minutes.</p>}
          </div>
          {error && <p role="alert" className="rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
          <button className="btn-primary btn-lg w-full" disabled={otpBusy || otp.length !== 6}>
            {verifying ? 'Verifying…' : 'Verify Email & Create Account'}
          </button>
          <div className="flex flex-col items-center gap-3 text-center text-sm">
            <button type="button" className="font-semibold text-brand-700 disabled:text-ink-mute" onClick={resend} disabled={otpBusy || resendSeconds > 0}>
              {resending ? 'Sending…' : resendSeconds > 0 ? `Resend Code In ${countdown}` : 'Resend Code'}
            </button>
            <button type="button" className="text-ink-soft hover:text-brand-700" onClick={() => { setOtpStep(false); setError(''); }} disabled={otpBusy}>
              Edit Registration Details
            </button>
          </div>
          <p className="text-center text-xs text-ink-mute">Check your inbox and spam folder. Never share this code with anyone.</p>
        </form>
      ) : google ? (
        <div className="space-y-4">
          <div className="flex items-center gap-3 rounded-2xl border border-slate-200 bg-white p-3.5">
            {google.picture ? <img src={google.picture} alt="" className="h-10 w-10 rounded-full" referrerPolicy="no-referrer" /> : <span className="grid h-10 w-10 place-items-center rounded-full bg-brand-50 font-bold text-brand-700">{(google.name || google.email || 'G')[0].toUpperCase()}</span>}
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-bold">{google.name || 'Google Account'}</p>
              <p className="truncate text-xs text-ink-soft">{google.email}</p>
            </div>
          </div>
          <p className="text-xs text-ink-mute">Your Shop Is Created Right Away. Add Shop Name, Mobile, City And Address Anytime In Settings.</p>
          {referralSettings?.enabled && <div><label className="label">Referral Code (Optional)</label><input className="input font-mono uppercase" maxLength={20} value={referralCode} onChange={(e) => setReferralCode(e.target.value.toUpperCase())} placeholder="Enter Your Referral Code" />{referralSettings.offerText && <p className="mt-1 text-xs text-ink-mute">{referralSettings.offerText}</p>}</div>}
          <AgreementCheckbox agreements={terms.list} checked={agreed} onChange={(v) => { setAgreed(v); setError(''); }} disabled={googleBusy} />
          {error && <p role="alert" className="rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
          <button type="button" className="btn-primary btn-lg w-full" disabled={googleBusy || terms.loading || !agreementsOk} onClick={() => googleSignUp(google.credential)}>
            {googleBusy ? 'Creating Account…' : 'Create Shop Account With Google'}
          </button>
          <button type="button" className="w-full text-sm text-ink-soft hover:text-brand-700" onClick={() => { setGoogle(null); setError(''); }} disabled={googleBusy}>
            Use Email And Password Instead
          </button>
        </div>
      ) : (
      <>
      <GoogleButton text="signup_with" onCredential={onGoogle} disabled={googleBusy} />
      <OrDivider label="Or Register With Email" />
      <form onSubmit={submit} className="space-y-3.5">
        <div><label className="label">Shop Name</label><input required minLength={2} className="input" value={f.shopName} onChange={set('shopName')} placeholder="Sharma Xerox Centre" /></div>
        <div className="grid grid-cols-2 gap-3">
          <div><label className="label">Your Name</label><input required minLength={2} className="input" value={f.name} onChange={set('name')} /></div>
          <div><label className="label">Mobile</label><input className="input" inputMode="tel" value={f.phone} onChange={set('phone')} placeholder="98XXXXXXXX" /></div>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div><label className="label">City</label><input className="input" value={f.city} onChange={set('city')} /></div>
          <div><label className="label">Address</label><input className="input" value={f.address} onChange={set('address')} /></div>
        </div>
        <div><label className="label">Email</label><input type="email" required className="input" value={f.email} onChange={set('email')} autoComplete="email" /></div>
        <div><label className="label">Password</label><PasswordInput required minLength={10} pattern="(?=.*[A-Za-z])(?=.*\d)(?=.*[^A-Za-z0-9]).{10,72}" title="Min 10 Characters With A Letter, A Number And A Symbol" value={f.password} onChange={set('password')} autoComplete="new-password" placeholder="Min 10, Letter + Number + Symbol" /></div>
        {referralSettings?.enabled && <div><label className="label">Referral Code (Optional)</label><input className="input font-mono uppercase" maxLength={20} value={referralCode} onChange={(e) => setReferralCode(e.target.value.toUpperCase())} placeholder="Enter Your Referral Code" />{referralSettings.offerText && <p className="mt-1 text-xs text-ink-mute">{referralSettings.offerText}</p>}</div>}
        <Captcha ref={capRef} onChange={setCap} />
        <AgreementCheckbox agreements={terms.list} checked={agreed} onChange={(v) => { setAgreed(v); setError(''); }} disabled={busy} />
        {error && <p role="alert" className="rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
        <button className="btn-primary btn-lg w-full" disabled={busy || terms.loading || !agreementsOk}>{busy ? 'Sending Code…' : 'Send Verification Code'}</button>
        {!agreementsOk && <p className="-mt-1 text-center text-xs text-ink-mute">Tick The Agreement Box To Continue.</p>}
      </form>
      </>
      )}
      <p className="mt-6 text-center text-sm text-ink-soft">Already Registered? <Link to="/login" className="font-semibold text-brand-700">Login</Link></p>
    </AuthShell>
  );
}
