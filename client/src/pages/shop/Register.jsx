import { useEffect, useRef, useState } from 'react';
import { Link, Navigate, useNavigate } from 'react-router-dom';
import toast from 'react-hot-toast';
import AuthShell from './AuthShell';
import Captcha from '../../components/Captcha';
import OtpInput from '../../components/OtpInput';
import { api } from '../../lib/api';
import { useShopAuth } from '../../lib/auth';

export default function Register() {
  const nav = useNavigate();
  const { user, signIn } = useShopAuth();
  const [f, setF] = useState({ shopName: '', name: '', email: '', phone: '', city: '', address: '', password: '' });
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

  if (user) return <Navigate to="/dashboard" replace />;

  const submit = async (e) => {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      const d = await api('/auth/register', { method: 'POST', body: { ...f, ...cap } });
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
      ) : (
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
        <div><label className="label">Password</label><input type="password" required minLength={8} className="input" value={f.password} onChange={set('password')} autoComplete="new-password" placeholder="Min 8, Letters + Numbers" /></div>
        <Captcha ref={capRef} onChange={setCap} />
        {error && <p role="alert" className="rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
        <button className="btn-primary btn-lg w-full" disabled={busy}>{busy ? 'Sending Code…' : 'Send Verification Code'}</button>
      </form>
      )}
      <p className="mt-6 text-center text-sm text-ink-soft">Already Registered? <Link to="/login" className="font-semibold text-brand-700">Login</Link></p>
    </AuthShell>
  );
}
