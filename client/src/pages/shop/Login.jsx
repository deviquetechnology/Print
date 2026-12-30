import { useEffect, useRef, useState } from 'react';
import { Link, Navigate, useLocation, useNavigate } from 'react-router-dom';
import toast from 'react-hot-toast';
import { Eye, EyeOff } from 'lucide-react';
import AuthShell from './AuthShell';
import Captcha from '../../components/Captcha';
import OtpInput from '../../components/OtpInput';
import PasswordInput from '../../components/PasswordInput';
import GoogleButton, { OrDivider } from '../../components/GoogleButton';
import { api, tokens } from '../../lib/api';
import { useShopAuth } from '../../lib/auth';

/**
 * ONE login for Super Admin and Shopkeeper.
 * The server answers with the user's role and we open the right dashboard:
 *   superadmin -> /admin      shopkeeper -> /dashboard
 */
export default function Login() {
  const nav = useNavigate();
  const loc = useLocation();
  const { user, signIn } = useShopAuth();
  const [f, setF] = useState({ email: '', password: '' });
  const [cap, setCap] = useState({});
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [googleBusy, setGoogleBusy] = useState(false);
  const [loginError, setLoginError] = useState(null); // { message, register }
  const isForgotPath = (path) => /^\/(forgot-password|forgot|reset-password)\/?$/.test(path);
  const [flow, setFlow] = useState(() => (isForgotPath(loc.pathname) ? 'forgot' : 'login'));
  const [loginChallenge, setLoginChallenge] = useState('');
  const [loginOtp, setLoginOtp] = useState('');
  const [verifyingLogin, setVerifyingLogin] = useState(false);
  const [resetOtp, setResetOtp] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [resetError, setResetError] = useState('');
  const [sendingReset, setSendingReset] = useState(false);
  const [verifyingReset, setVerifyingReset] = useState(false);
  const [resendSeconds, setResendSeconds] = useState(0);
  const capRef = useRef(null);

  // Bug #2/#21: /forgot-password has its own URL, browser back returns to /login
  useEffect(() => {
    if (isForgotPath(loc.pathname)) setFlow((cur) => (cur === 'reset' ? cur : 'forgot'));
    else if (loc.pathname === '/login') setFlow((cur) => (cur === 'forgot' || cur === 'reset' ? 'login' : cur));
  }, [loc.pathname]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (resendSeconds <= 0) return undefined;
    const timer = setTimeout(() => setResendSeconds((seconds) => Math.max(0, seconds - 1)), 1000);
    return () => clearTimeout(timer);
  }, [resendSeconds]);

  if (user) return <Navigate to="/dashboard" replace />;
  if (tokens.get('admin') && !loc.state?.loggedOut) return <Navigate to="/admin" replace />;

  const completeLogin = (d) => {
    if (d.user.role === 'superadmin') {
      tokens.clear('shop'); tokens.set('admin', d.token);
      toast.success('Welcome, Super Admin'); nav('/admin', { replace: true });
    } else {
      tokens.clear('admin'); signIn(d);
      toast.success(`Welcome, ${d.shop?.name || d.user.name}`);
      nav(loc.state?.from?.startsWith('/dashboard') ? loc.state.from : '/dashboard', { replace: true });
    }
  };

  const submit = async (e) => {
    e.preventDefault();
    if (cap.captchaId && (cap.captchaText || '').length < 5) return toast.error('Please Type The 5 Captcha Letters');
    setBusy(true);
    try {
      setLoginError(null);
      const d = await api('/auth/login', { method: 'POST', body: { ...f, ...cap } });
      if (d.otpRequired) {
        setLoginChallenge(d.challengeId); setLoginOtp(''); setFlow('login-otp');
        toast.success(`Verification code sent to ${d.emailHint}`);
      } else completeLogin(d);
    } catch (err) {
      setLoginError({ message: err.message, register: err.code === 'ACCOUNT_NOT_FOUND' });
      capRef.current?.reload(); // every captcha works once
    } finally {
      setBusy(false);
    }
    return null;
  };

  const googleLogin = async (credential) => {
    setGoogleBusy(true);
    try {
      completeLogin(await api('/auth/google', { method: 'POST', body: { credential } }));
    } catch (err) {
      if (err.code === 'GOOGLE_NOT_REGISTERED') {
        toast('No Shop With This Google Account Yet. Accept The Agreement To Create One.', { icon: '👋' });
        nav('/register', { state: { googleCredential: credential } });
      } else toast.error(err.message);
    } finally {
      setGoogleBusy(false);
    }
  };

  const verifyLogin = async (e) => {
    e.preventDefault();
    if (loginOtp.length !== 6 || !loginChallenge) return;
    setVerifyingLogin(true);
    try {
      const d = await api('/auth/login/verify', { method: 'POST', body: { challengeId: loginChallenge, otp: loginOtp } });
      completeLogin(d);
    } catch (err) { toast.error(err.message); }
    finally { setVerifyingLogin(false); }
  };

  const requestPasswordReset = async (e) => {
    e.preventDefault();
    setResetError('');
    setSendingReset(true);
    try {
      const d = await api('/auth/password/forgot', { method: 'POST', body: { email: f.email } });
      setFlow('reset');
      setResetOtp('');
      setResendSeconds(d.resendAfter || 60);
      toast.success(`Reset Code Sent To ${f.email}`);
    } catch (err) {
      setResetError(err.message);
      toast.error(err.message);
    } finally {
      setSendingReset(false);
    }
  };

  const resendPasswordReset = async () => {
    setResetError('');
    setSendingReset(true);
    try {
      const d = await api('/auth/password/forgot', { method: 'POST', body: { email: f.email } });
      setResendSeconds(d.resendAfter || 60);
      setResetOtp('');
      toast.success('A New Reset Code Has Been Sent');
    } catch (err) {
      setResetError(err.message);
      toast.error(err.message);
    } finally {
      setSendingReset(false);
    }
  };

  const submitPasswordReset = async (e) => {
    e.preventDefault();
    setResetError('');
    if (resetOtp.length !== 6) {
      setResetError('Enter The 6 Digit Verification Code');
      return;
    }
    if (newPassword.length < 10 || !/[A-Za-z]/.test(newPassword) || !/\d/.test(newPassword) || !/[^A-Za-z0-9]/.test(newPassword)) {
      setResetError('Password Must Be At Least 10 Characters With A Letter, A Number And A Symbol');
      return;
    }
    if (newPassword !== confirmPassword) {
      setResetError('Passwords Do Not Match');
      return;
    }
    setVerifyingReset(true);
    try {
      await api('/auth/password/reset', {
        method: 'POST',
        body: { email: f.email, otp: resetOtp, newPassword },
      });
      setFlow('login');
      nav('/login', { replace: true });
      setF((previous) => ({ ...previous, password: '' }));
      setResetOtp('');
      setNewPassword('');
      setConfirmPassword('');
      setResendSeconds(0);
      toast.success('Password Reset. Please Login With Your New Password.');
    } catch (err) {
      setResetError(err.message);
      toast.error(err.message);
    } finally {
      setVerifyingReset(false);
    }
  };

  const resetBusy = sendingReset || verifyingReset;
  const countdown = `${String(Math.floor(resendSeconds / 60)).padStart(2, '0')}:${String(resendSeconds % 60).padStart(2, '0')}`;

  return (
    <AuthShell
      title={flow === 'login' ? 'Login' : flow === 'login-otp' ? 'Verify Sign-In' : flow === 'forgot' ? 'Forgot Password' : 'Reset Password'}
      subtitle={flow === 'login-otp' ? 'Enter the 6-digit code sent to your registered email.' : flow === 'login' ? 'Welcome Back! Login To See Your Print Jobs.' : 'Securely Recover Access To Your Account.'}
      showPrintAnimation={flow === 'login'}
    >
      {flow === 'forgot' && (
        <form onSubmit={requestPasswordReset} className="space-y-4">
          <div>
            <label className="label">Account Email</label>
            <input type="email" required autoComplete="email" className="input" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} disabled={sendingReset} />
          </div>
          {resetError && <p role="alert" className="rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700">{resetError}{/Register/.test(resetError) && <Link to="/register" className="ml-1 font-semibold underline">Register Now</Link>}</p>}
          <button className="btn-primary btn-lg w-full" disabled={sendingReset}>
            {sendingReset ? 'Sending Code…' : 'Send Reset Code'}
          </button>
          <button type="button" className="w-full text-sm font-semibold text-brand-700" onClick={() => { setFlow('login'); setResetError(''); nav('/login'); }} disabled={resetBusy}>
            Back To Login
          </button>
        </form>
      )}
      {flow === 'reset' && (
        <form onSubmit={submitPasswordReset} className="space-y-4">
          <p className="text-sm text-ink-soft">Enter The 6 Digit Code Sent To <span className="font-semibold">{f.email}</span>.</p>
          <div>
            <label className="label">6 Digit Reset Code</label>
            <OtpInput value={resetOtp} onChange={(value) => { setResetOtp(value); setResetError(''); }} disabled={resetBusy} />
            {resetOtp.length !== 6 && <p className="mt-2 text-xs text-ink-mute">The code expires in 10 minutes.</p>}
          </div>
          <div>
            <label className="label">New Password</label>
            <PasswordInput required minLength={10} maxLength={72} autoComplete="new-password" value={newPassword} onChange={(e) => setNewPassword(e.target.value)} disabled={resetBusy} />
            <p className="mt-1 text-xs text-ink-mute">At least 10 characters, with a letter, a number and a symbol.</p>
          </div>
          <div>
            <label className="label">Confirm New Password</label>
            <PasswordInput required minLength={10} maxLength={72} autoComplete="new-password" value={confirmPassword} onChange={(e) => setConfirmPassword(e.target.value)} disabled={resetBusy} />
          </div>
          {resetError && <p role="alert" className="rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700">{resetError}</p>}
          <button className="btn-primary btn-lg w-full" disabled={resetBusy || resetOtp.length !== 6}>
            {verifyingReset ? 'Resetting Password…' : 'Verify Code & Reset Password'}
          </button>
          <button type="button" className="w-full text-sm font-semibold text-brand-700 disabled:text-ink-mute" onClick={resendPasswordReset} disabled={resetBusy || resendSeconds > 0}>
            {sendingReset ? 'Sending…' : resendSeconds > 0 ? `Resend Code In ${countdown}` : 'Resend Code'}
          </button>
          <button type="button" className="w-full text-sm text-ink-soft" onClick={() => { setFlow('login'); setResetError(''); nav('/login'); }} disabled={resetBusy}>
            Back To Login
          </button>
        </form>
      )}
      {flow === 'login-otp' && (
        <form onSubmit={verifyLogin} className="space-y-4">
          <p className="text-sm text-ink-soft">For account security, enter the sign-in code sent to your email. It expires in 10 minutes.</p>
          <div><label className="label">6 Digit Sign-In Code</label><OtpInput value={loginOtp} onChange={setLoginOtp} disabled={verifyingLogin} /></div>
          <button className="btn-primary btn-lg w-full" disabled={verifyingLogin || loginOtp.length !== 6}>{verifyingLogin ? 'Verifying…' : 'Verify & Sign In'}</button>
          <button type="button" className="w-full text-sm font-semibold text-brand-700" onClick={() => { setFlow('login'); setLoginOtp(''); setLoginChallenge(''); }}>Back To Login</button>
        </form>
      )}
      {flow === 'login' && (
      <>
      <GoogleButton text="signin_with" onCredential={googleLogin} disabled={googleBusy || busy} />
      <OrDivider label="Or Login With Email" />
      <form onSubmit={submit} className="space-y-4">
        <div><label className="label">Email</label><input type="email" required className="input" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} autoComplete="email" /></div>
        <div>
          <label className="label">Password</label>
          <div className="relative">
            <input type={show ? 'text' : 'password'} required className="input pr-11" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} autoComplete="current-password" />
            <button type="button" className="absolute right-2 top-1/2 -translate-y-1/2 p-1.5 text-ink-mute" onClick={() => setShow(!show)} aria-label={show ? 'Hide Password' : 'Show Password'} disabled={busy}>{show ? <EyeOff size={17} /> : <Eye size={17} />}</button>
          </div>
        </div>
        <div className="-mt-2 flex justify-end">
          <button type="button" className="text-sm font-semibold text-brand-700 hover:text-brand-800" onClick={() => { setResetError(''); setFlow('forgot'); nav('/forgot-password'); }} disabled={busy}>
            Forgot Password?
          </button>
        </div>
        <Captcha
          ref={capRef}
          onChange={(c) => {
            setCap(c);
            // Bug #20: old "Wrong Captcha" message goes away once the new captcha is being typed
            if (c?.captchaText) setLoginError((e) => (e && /captcha/i.test(e.message) ? null : e));
          }}
        />
        {loginError && (
          <div role="alert" className="rounded-xl bg-red-50 px-3 py-2.5 text-sm text-red-700">
            {loginError.message}
            {loginError.register && <Link to="/register" className="ml-1 font-semibold underline">Register Now</Link>}
          </div>
        )}
        <button className="btn-primary btn-lg w-full" disabled={busy || googleBusy}>{busy ? 'Logging In…' : 'Login'}</button>
      </form>
      </>
      )}
      <p className="mt-6 text-center text-sm text-ink-soft">New Shop? <Link to="/register" className="font-semibold text-brand-700">Register Free</Link></p>
    </AuthShell>
  );
}
