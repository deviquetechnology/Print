import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  QrCode, Upload, Ticket, Printer, ShieldCheck, Timer, MonitorDown, Smartphone, Zap, BellRing, Check, ArrowRight, Menu, X,
  IndianRupee, LockKeyhole, ChevronDown, Store, PlayCircle,
} from 'lucide-react';
import VideoGuide from '../components/VideoGuide';
import HeroStatic from '../components/HeroStatic';
import Logo from '../components/Logo';
import { api } from '../lib/api';
import { inr } from '../lib/format';

const Hero3D = lazy(() => import('../components/Hero3D'));

/** 3D hero only on capable desktops: wide screen, enough cores / memory, WebGL, no reduced motion or data saver. */
function canRun3D() {
  try {
    if (!window.matchMedia('(min-width: 1024px)').matches) return false;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return false;
    if (navigator.connection?.saveData) return false;
    if (/(^|-)2g$/.test(navigator.connection?.effectiveType || '')) return false;
    if ((navigator.hardwareConcurrency || 4) < 4) return false;
    if ((navigator.deviceMemory || 8) < 4) return false;
    const c = document.createElement('canvas');
    const gl = c.getContext('webgl2') || c.getContext('webgl');
    if (!gl) return false;
    // software rendering (no real GPU) would make the 3D scene janky: keep the static hero
    const info = gl.getExtension('WEBGL_debug_renderer_info');
    const renderer = info ? String(gl.getParameter(info.UNMASKED_RENDERER_WEBGL)) : '';
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return !/swiftshader|llvmpipe|software|basic render/i.test(renderer);
  } catch {
    return false;
  }
}

/** Waits for the page load + an idle moment before asking for the 3D scene (keeps it off the critical path). */
function useIdle3D() {
  const [on, setOn] = useState(false);
  useEffect(() => {
    if (!canRun3D()) return undefined;
    let idle; let timer;
    const go = () => {
      if (window.requestIdleCallback) idle = window.requestIdleCallback(() => setOn(true), { timeout: 3000 });
      else timer = setTimeout(() => setOn(true), 1500);
    };
    if (document.readyState === 'complete') go();
    else window.addEventListener('load', go, { once: true });
    return () => {
      window.removeEventListener('load', go);
      if (idle && window.cancelIdleCallback) window.cancelIdleCallback(idle);
      clearTimeout(timer);
    };
  }, []);
  return on;
}

/**
 * Scroll reveal without GSAP. Only elements that start below the fold are hidden ("armed"),
 * and one IntersectionObserver lives for the whole page, so every armed element is revealed
 * once it scrolls in (no blank sections). Elements added later (pricing cards) are armed on `dep`.
 */
const REVEAL_SEL = '.reveal, .step-card, .feature-card, .step-line';
function useReveal(rootRef, dep) {
  const io = useRef(null);
  useEffect(() => {
    if (!('IntersectionObserver' in window)) return undefined;
    io.current = new IntersectionObserver((entries) => {
      entries.forEach((e) => {
        if (!e.isIntersecting) return;
        const el = e.target;
        io.current.unobserve(el);
        el.classList.add('is-in');
        if (el.classList.contains('reveal-armed')) {
          const done = () => { el.classList.remove('reveal-armed', 'is-in'); el.style.transitionDelay = ''; };
          el.addEventListener('transitionend', done, { once: true });
          setTimeout(done, 1600 + Number(el.dataset.delay || 0)); // in case transitionend never fires
        }
      });
    }, { rootMargin: '0px 0px -6% 0px', threshold: 0.01 });
    return () => io.current.disconnect();
  }, []);
  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const vh = window.innerHeight;
    root.querySelectorAll(REVEAL_SEL).forEach((el) => {
      if (el.dataset.rv) return;
      el.dataset.rv = '1';
      if (el.classList.contains('step-line')) {
        if (reduced || !io.current) el.classList.add('is-in'); else io.current.observe(el);
        return;
      }
      if (reduced || !io.current || el.getBoundingClientRect().top < vh * 0.9) return; // on screen: never hide
      el.classList.add('reveal-armed');
      if (el.dataset.delay) el.style.transitionDelay = `${el.dataset.delay}ms`;
      io.current.observe(el);
    });
  }, [rootRef, dep]);
}

const STEPS = [
  { icon: QrCode, title: 'Customer Scans Shop QR', text: 'Your Shop Poster Has A Unique QR Code. No App, No Login Needed.' },
  { icon: Upload, title: 'Uploads Files With Settings', text: 'PDF, Photos Or Word. Copies, Colour, Both Sides, Page Range, Paper Size.' },
  { icon: Ticket, title: 'Gets A Token Number', text: 'Customer Just Tells The Token. You See The Job Instantly On Dashboard.' },
  { icon: Printer, title: 'You Click Print', text: 'One Click Print Or Silent Print To Your Printer With The Desktop App.' },
];

const FEATURES = [
  { icon: Smartphone, title: 'No WhatsApp, No Pen Drive', text: 'Stop Saving Strangers\' Numbers And Virus-Filled Pen Drives.' },
  { icon: Timer, title: 'Auto Delete After 1–24 Hours', text: 'Files Delete Themselves. Customer Privacy Stays Safe.' },
  { icon: ShieldCheck, title: 'Private Cloud Storage', text: 'Files Are Stored Privately. Only Your Dashboard Can Open Them.' },
  { icon: MonitorDown, title: 'Windows Desktop App', text: 'Pick Your Printer Once. Jobs Print Silently With One Click.' },
  { icon: BellRing, title: 'Real-Time Notifications', text: 'Shop Gets A Ring The Second A File Arrives. Customer\'s Phone Lights Up When You Click Print.' },
  { icon: Zap, title: 'Live Job Queue', text: 'Token, Countdown, Preview, Print, Done. All In One Screen.' },
  { icon: IndianRupee, title: 'Your Price, Your Rules', text: 'Set B&W And Colour Rates Per Page, Or Type A Final Amount By Hand On Any Job.' },
  { icon: Ticket, title: 'Pay Now Or After Print', text: 'Show The UPI Pay Button Right After Upload, Or Only Once The Print Is Ready.' },
  { icon: LockKeyhole, title: 'Secure Login With Captcha', text: 'One Login For Shop And Admin, Protected From Bots And Password Guessing.' },
];

const FAQ = [
  ['Does The Customer Need An App Or Login?', 'No. They Scan Your QR, Upload From Their Phone Browser And Get A Token. That\'s It.'],
  ['How Does The Customer Know The Print Is Ready?', 'The Moment You Click Print Or Mark Printed, Their Order Page Shows "Printed, Please Collect" With A Sound, Vibration And Notification.'],
  ['Can I Decide When The Customer Pays?', 'Yes. In Settings Choose "Right After Upload" Or "After Print Is Complete". You Can Also Type A Final Amount On Any Job.'],
  ['What Happens To The Files?', 'They Are Stored Privately And Deleted Automatically After 1 To 24 Hours, Whatever The Customer Chose.'],
  ['Which Files Can Be Printed?', 'PDF, JPG, PNG, WEBP, Word (DOC / DOCX) And Text Files, Up To 10 Files Per Order.'],
];

function FaqItem({ q, a }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="card overflow-hidden">
      <button type="button" onClick={() => setOpen(!open)} className="flex w-full items-center justify-between gap-4 p-5 text-left font-semibold" aria-expanded={open}>
        {q}<ChevronDown size={18} className={`shrink-0 text-brand-600 transition ${open ? 'rotate-180' : ''}`} />
      </button>
      {open && <p className="-mt-1 px-5 pb-5 text-sm text-ink-soft">{a}</p>}
    </div>
  );
}

export default function Landing() {
  const root = useRef(null);
  const [plans, setPlans] = useState([]);
  const [menu, setMenu] = useState(false);

  useEffect(() => {
    api('/public/plans').then((d) => setPlans(d.plans)).catch(() => {});
  }, []);

  useReveal(root, plans.length);
  const idle3D = useIdle3D();
  const [slow3D, setSlow3D] = useState(false);
  const show3D = idle3D && !slow3D;
  const [ready3D, setReady3D] = useState(false);

  const desktopUrl = import.meta.env.VITE_DESKTOP_DOWNLOAD_URL || '#';

  return (
    <div ref={root} className="overflow-x-hidden">
      {/* Nav */}
      <header className="fixed inset-x-0 top-0 z-40 border-b border-white/60 bg-white/90 md:bg-white/75 md:backdrop-blur-xl">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-4 py-3">
          <Logo />
          <nav className="hidden items-center gap-7 text-sm font-medium text-ink-soft md:flex">
            <a href="#how" className="hover:text-brand-700">How It Works</a>
            <a href="#videos" className="hover:text-brand-700">Videos</a>
            <a href="#features" className="hover:text-brand-700">Features</a>
            <a href="#pricing" className="hover:text-brand-700">Pricing</a>
            <a href="#desktop" className="hover:text-brand-700">Desktop App</a>
          </nav>
          <div className="hidden items-center gap-2 md:flex">
            <Link to="/login" className="btn-outline">Login</Link>
            <Link to="/register" className="btn-primary">Start Free</Link>
          </div>
          <button className="rounded-xl p-2 md:hidden" onClick={() => setMenu(!menu)} aria-label="Menu">{menu ? <X /> : <Menu />}</button>
        </div>
        {menu && (
          <div className="space-y-1 border-t border-slate-100 bg-white px-4 py-3 md:hidden">
            {[['#how', 'How It Works'], ['#videos', 'How To Use Videos'], ['#features', 'Features'], ['#pricing', 'Pricing'], ['#desktop', 'Desktop App']].map(([h, l]) => (
              <a key={h} href={h} onClick={() => setMenu(false)} className="block rounded-lg px-2 py-2 font-medium">{l}</a>
            ))}
            <div className="flex gap-2 pt-2"><Link to="/login" className="btn-outline flex-1">Login</Link><Link to="/register" className="btn-primary flex-1">Start Free</Link></div>
          </div>
        )}
      </header>

      {/* Hero */}
      <section className="relative pt-24 sm:pt-28">
        <div className="grid-bg absolute inset-0 -z-10 [mask-image:radial-gradient(ellipse_at_top,black,transparent_70%)]" />
        <div className="absolute -top-40 left-1/2 -z-10 h-[520px] w-[820px] -translate-x-1/2 rounded-full" style={{ background: 'radial-gradient(closest-side, rgba(188,215,255,.55), rgba(188,215,255,.25) 55%, rgba(188,215,255,0))' }} />
        <div className="mx-auto grid max-w-6xl items-center gap-6 px-4 lg:grid-cols-2">
          <div className="py-6 lg:py-16">
            <span className="anim-up chip bg-brand-50 text-brand-700 ring-1 ring-brand-100">
              <QrCode size={13} /> Made For Indian Xerox &amp; Print Shops
            </span>
            <h1 style={{ animationDelay: '60ms' }}
              className="anim-up mt-4 text-4xl font-extrabold leading-[1.08] sm:text-5xl lg:text-6xl">
              Scan. Upload. <span className="bg-gradient-to-r from-brand-600 to-brand-400 bg-clip-text text-transparent">Print.</span>
            </h1>
            <p style={{ animationDelay: '120ms' }} className="anim-up mt-5 max-w-lg text-lg text-ink-soft">
              Customers Scan Your Shop QR, Upload Files From Their Phone And Get A Token. You Print In One Click. Files Auto Delete — No WhatsApp, No Pen Drive.
            </p>
            <div style={{ animationDelay: '180ms' }} className="anim-up mt-8 flex flex-wrap gap-3">
              <Link to="/register" className="btn-primary btn-lg">Register Your Shop <ArrowRight size={18} /></Link>
              <a href="#videos" className="btn-outline btn-lg"><PlayCircle size={18} /> Watch How To Use</a>
            </div>
            <div className="mt-8 flex flex-wrap gap-x-6 gap-y-2 text-sm text-ink-soft">
              {['Free Trial', 'Live Notifications', 'UPI / Razorpay', 'Windows Desktop App'].map((t) => (
                <span key={t} className="flex items-center gap-1.5"><Check size={16} className="text-brand-600" /> {t}</span>
              ))}
            </div>
          </div>
          <div className="relative h-[380px] sm:h-[460px] lg:h-[560px]">
            <HeroStatic className={`transition-opacity duration-700 ${ready3D && show3D ? 'opacity-0' : 'opacity-100'}`} />
            {show3D && (
              <div className={`absolute inset-0 transition-opacity duration-700 ${ready3D ? 'opacity-100' : 'opacity-0'}`}>
                <Suspense fallback={null}><Hero3D onReady={() => setReady3D(true)} onSlow={() => { setSlow3D(true); setReady3D(false); }} /></Suspense>
              </div>
            )}
            <div style={{ animationDelay: '450ms' }}
              className="anim-left card absolute bottom-8 left-2 flex items-center gap-3 px-4 py-3 sm:left-6">
              <div className="grid h-10 w-10 place-items-center rounded-xl bg-emerald-50 font-display text-lg font-extrabold text-emerald-600">#12</div>
              <div><p className="text-sm font-bold">New Job Received</p><p className="text-xs text-ink-mute">Resume.pdf · 2 Copies · B&amp;W</p></div>
            </div>
          </div>
        </div>
      </section>

      {/* How it works */}
      <section id="how" className="mx-auto max-w-6xl px-4 py-20">
        <div className="reveal mx-auto max-w-2xl text-center">
          <p className="text-sm font-bold uppercase tracking-widest text-brand-600">How It Works</p>
          <h2 className="mt-2 text-3xl font-extrabold sm:text-4xl">From Phone To Paper In 30 Seconds</h2>
        </div>
        <div className="steps-grid relative mt-12 grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
          <div className="step-line absolute left-0 right-0 top-12 hidden h-0.5 origin-left scale-x-0 bg-gradient-to-r from-brand-200 via-brand-500 to-brand-200 lg:block" />
          {STEPS.map((s, i) => (
            <div key={s.title} className="step-card card relative p-6" data-delay={i * 90}>
              <div className="mb-4 flex items-center justify-between">
                <div className="grid h-12 w-12 place-items-center rounded-2xl bg-brand-600 text-white shadow-lift"><s.icon size={22} /></div>
                <span className="font-display text-4xl font-extrabold text-brand-100">0{i + 1}</span>
              </div>
              <h3 className="font-bold">{s.title}</h3>
              <p className="mt-1.5 text-sm text-ink-soft">{s.text}</p>
            </div>
          ))}
        </div>
      </section>

      {/* Two sides */}
      <section className="mx-auto max-w-6xl px-4 pb-6">
        <div className="grid gap-5 md:grid-cols-2">
          <div className="reveal card relative overflow-hidden p-7">
            <div className="absolute -right-10 -top-10 h-40 w-40 rounded-full" style={{ background: 'radial-gradient(closest-side, rgba(217,232,255,.9), rgba(217,232,255,0))' }} />
            <div className="relative">
              <div className="mb-4 grid h-12 w-12 place-items-center rounded-2xl bg-brand-50 text-brand-600"><Smartphone size={22} /></div>
              <h3 className="text-xl font-extrabold">For Customers</h3>
              <ul className="mt-4 space-y-2.5 text-sm text-ink-soft">
                {['Scan The Shop QR, No App Needed', 'Upload Files And Choose Copies, Colour, Pages', 'Get A Token Number Instantly', 'Phone Tells You The Moment It Is Printed', 'Pay By UPI Or At The Counter'].map((t) => (
                  <li key={t} className="flex items-start gap-2"><Check size={16} className="mt-0.5 shrink-0 text-brand-600" /> {t}</li>
                ))}
              </ul>
            </div>
          </div>
          <div className="reveal card relative overflow-hidden bg-gradient-to-br from-brand-600 to-brand-800 p-7 text-white">
            <div className="relative">
              <div className="mb-4 grid h-12 w-12 place-items-center rounded-2xl bg-white/15"><Store size={22} /></div>
              <h3 className="text-xl font-extrabold">For Shopkeepers</h3>
              <ul className="mt-4 space-y-2.5 text-sm text-brand-50">
                {['New Job Rings On Your Dashboard Instantly', 'Preview, Edit And Print In One Click', 'Set Your Own Per Page Rates', 'Choose: Payment Before Or After Print', 'Files Delete Themselves, Privacy Safe'].map((t) => (
                  <li key={t} className="flex items-start gap-2"><Check size={16} className="mt-0.5 shrink-0" /> {t}</li>
                ))}
              </ul>
              <Link to="/register" className="btn mt-6 bg-white text-brand-700 hover:bg-brand-50">Register Your Shop <ArrowRight size={16} /></Link>
            </div>
          </div>
        </div>
      </section>

      {/* Videos */}
      <section id="videos" className="mx-auto max-w-6xl px-4 py-20">
        <div className="reveal mx-auto max-w-2xl text-center">
          <p className="text-sm font-bold uppercase tracking-widest text-brand-600">How To Use</p>
          <h2 className="mt-2 text-3xl font-extrabold sm:text-4xl">Watch And Start In Minutes</h2>
          <p className="mt-3 text-ink-soft">Short Videos For Customers And Shopkeepers.</p>
        </div>
        <div className="mt-10"><VideoGuide /></div>
      </section>

      {/* Features */}
      <section id="features" className="bg-gradient-to-b from-brand-50/60 to-white py-20">
        <div className="mx-auto max-w-6xl px-4">
          <div className="reveal mx-auto max-w-2xl text-center">
            <p className="text-sm font-bold uppercase tracking-widest text-brand-600">Features</p>
            <h2 className="mt-2 text-3xl font-extrabold sm:text-4xl">Everything A Busy Print Counter Needs</h2>
          </div>
          <div className="feature-grid mt-12 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
            {FEATURES.map((f, i) => (
              <div key={f.title} className="feature-card card p-6 transition hover:-translate-y-1 hover:shadow-lift" data-delay={(i % 3) * 70}>
                <div className="mb-4 grid h-11 w-11 place-items-center rounded-xl bg-brand-50 text-brand-600"><f.icon size={20} /></div>
                <h3 className="font-bold">{f.title}</h3>
                <p className="mt-1.5 text-sm text-ink-soft">{f.text}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Pricing */}
      <section id="pricing" className="mx-auto max-w-6xl px-4 py-20">
        <div className="reveal mx-auto max-w-2xl text-center">
          <p className="text-sm font-bold uppercase tracking-widest text-brand-600">Pricing</p>
          <h2 className="mt-2 text-3xl font-extrabold sm:text-4xl">Simple Plans, No Hidden Charges</h2>
          <p className="mt-3 text-ink-soft">Pay With UPI, Razorpay Or An Activation Code.</p>
        </div>
        <div className="mt-12 flex flex-wrap justify-center gap-5">
          {plans.length === 0 && <p className="text-sm text-ink-mute">Plans Will Appear Here Soon.</p>}
          {plans.map((p, i) => (
            <div key={p._id} className={`reveal card relative w-full max-w-sm p-7 ${i === 0 ? 'ring-2 ring-brand-500' : ''}`}>
              {p.trialDays > 0 && <span className="chip absolute right-5 top-5 bg-emerald-50 text-emerald-700">{p.trialDays} Days Free Trial</span>}
              <h3 className="text-lg font-bold">{p.name}</h3>
              <p className="mt-3"><span className="font-display text-4xl font-extrabold">{inr(p.priceInr)}</span><span className="text-ink-mute"> / {p.durationDays} Days</span></p>
              <ul className="mt-5 space-y-2.5 text-sm">
                {(p.features || '').split('\n').filter(Boolean).map((f) => (
                  <li key={f} className="flex items-start gap-2"><Check size={16} className="mt-0.5 shrink-0 text-brand-600" /> {f}</li>
                ))}
              </ul>
              <Link to="/register" className={`${i === 0 ? 'btn-primary' : 'btn-soft'} mt-7 w-full`}>Get Started</Link>
            </div>
          ))}
        </div>
      </section>

      {/* FAQ */}
      <section id="faq" className="mx-auto max-w-3xl px-4 pb-20">
        <div className="reveal text-center">
          <p className="text-sm font-bold uppercase tracking-widest text-brand-600">FAQ</p>
          <h2 className="mt-2 text-3xl font-extrabold sm:text-4xl">Questions, Answered</h2>
        </div>
        <div className="mt-8 space-y-3">{FAQ.map(([q, a]) => <FaqItem key={q} q={q} a={a} />)}</div>
      </section>

      {/* Desktop */}
      <section id="desktop" className="px-4 pb-20">
        <div className="reveal mx-auto grid max-w-6xl items-center gap-8 overflow-hidden rounded-[2rem] bg-gradient-to-br from-brand-600 to-brand-800 p-8 text-white sm:p-12 lg:grid-cols-2">
          <div>
            <h2 className="text-3xl font-extrabold">Silent One Click Printing On Windows</h2>
            <p className="mt-3 text-brand-100">Install The Devique Print Desktop App, Choose Your Printer Once And Print Jobs Directly — No Print Dialog. Get A Notification For Every New Job.</p>
            <a href={desktopUrl} className="btn btn-lg mt-6 bg-white text-brand-700 hover:bg-brand-50"><MonitorDown size={18} /> Download For Windows</a>
          </div>
          <div className="grid grid-cols-2 gap-3 text-sm">
            {['Printer Picker', 'Silent Print', 'New Job Alerts', 'Auto Updates Dashboard'].map((t) => (
              <div key={t} className="rounded-2xl bg-white/10 p-4 font-semibold ring-1 ring-white/20"><Check size={16} className="mb-2" />{t}</div>
            ))}
          </div>
        </div>
      </section>

      <footer className="border-t border-slate-100 py-10">
        <div className="mx-auto flex max-w-6xl flex-col items-center justify-between gap-4 px-4 text-sm text-ink-soft sm:flex-row">
          <Logo />
          <p>© {new Date().getFullYear()} Devique Technology. All Rights Reserved.</p>
          <a href="mailto:info@deviquetechnology.in" className="hover:text-brand-700">info@deviquetechnology.in</a>
        </div>
      </footer>
    </div>
  );
}
