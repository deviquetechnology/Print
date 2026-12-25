import { motion, useReducedMotion } from 'framer-motion';
import { Check, FileText, QrCode, Printer, Timer } from 'lucide-react';
import Logo from '../../components/Logo';

function PrintAnimation() {
  const reduceMotion = useReducedMotion();
  const float = (distance, duration) => reduceMotion
    ? {}
    : { y: [0, distance, 0], transition: { duration, repeat: Infinity, ease: 'easeInOut' } };

  return (
    <>
      <div className="relative mx-auto mb-7 hidden h-64 w-full max-w-sm items-center justify-center lg:flex" aria-hidden="true">
        <div className="absolute inset-8 rounded-full bg-brand-300/20 blur-3xl" />
        <motion.div
          className="relative h-48 w-64"
          initial={reduceMotion ? false : { opacity: 0, scale: 0.9, rotateX: 8 }}
          animate={reduceMotion ? { opacity: 1 } : { opacity: 1, scale: 1, rotateX: [4, -2, 4], rotateY: [-5, 3, -5] }}
          transition={{ duration: 0.8, rotateX: { duration: 8, repeat: Infinity, ease: 'easeInOut' }, rotateY: { duration: 10, repeat: Infinity, ease: 'easeInOut' } }}
          style={{ transformPerspective: 900, transformStyle: 'preserve-3d' }}
        >
          <motion.div
            className="absolute left-[5.5rem] top-0 z-10 flex h-28 w-32 flex-col rounded-xl bg-white p-3 text-brand-700 shadow-xl ring-1 ring-white/60"
            animate={float(-9, 3.2)}
            style={{ z: 42 }}
          >
            <div className="mb-3 flex items-center justify-between"><FileText size={19} /><span className="rounded bg-brand-50 px-1.5 py-0.5 text-[9px] font-bold">PRINT JOB</span></div>
            <div className="space-y-1.5"><span className="block h-1 w-full rounded bg-slate-200" /><span className="block h-1 w-4/5 rounded bg-slate-200" /><span className="block h-1 w-3/5 rounded bg-slate-200" /></div>
            <motion.div className="mt-auto flex items-center gap-1 text-[9px] font-bold text-emerald-600" animate={reduceMotion ? undefined : { opacity: [0.65, 1, 0.65] }} transition={{ duration: 2, repeat: Infinity }}><Check size={12} /> READY TO PRINT</motion.div>
          </motion.div>
          <div className="absolute bottom-1 left-5 right-5 h-24 rounded-2xl bg-gradient-to-br from-white to-blue-100 shadow-2xl ring-1 ring-white/70" style={{ transform: 'translateZ(20px)' }}>
            <div className="absolute -top-3 left-7 right-7 h-5 rounded-t-lg bg-slate-200/80 shadow-inner" />
            <div className="absolute left-1/2 top-7 h-2 w-24 -translate-x-1/2 rounded-full bg-slate-300" />
            <div className="absolute bottom-3 left-1/2 flex h-7 w-32 -translate-x-1/2 items-center justify-center rounded-lg bg-brand-600 text-white shadow-md"><Printer size={16} /><span className="ml-2 text-[9px] font-bold tracking-widest">DEVIQUE PRINT</span></div>
            <span className="absolute right-4 top-4 h-2 w-2 rounded-full bg-emerald-400 shadow-[0_0_12px_rgba(52,211,153,0.9)]" />
          </div>
          <motion.div
            className="absolute -right-2 top-16 flex h-11 w-11 items-center justify-center rounded-xl bg-white text-brand-700 shadow-lg ring-1 ring-white/60"
            animate={float(8, 2.8)}
            style={{ z: 60 }}
          ><QrCode size={22} /></motion.div>
        </motion.div>
      </div>
      <motion.div
        className="relative mx-auto mb-3 flex h-14 w-20 items-center justify-center rounded-xl bg-white/10 shadow-lg ring-1 ring-white/20 lg:hidden"
        initial={reduceMotion ? false : { opacity: 0, rotateY: -18, y: 6 }}
        animate={reduceMotion ? { opacity: 1 } : { opacity: 1, rotateY: [0, 8, 0], y: [0, -3, 0] }}
        transition={{ duration: 0.7, rotateY: { duration: 5, repeat: Infinity, ease: 'easeInOut' }, y: { duration: 3, repeat: Infinity, ease: 'easeInOut' } }}
        style={{ transformPerspective: 500, transformStyle: 'preserve-3d' }}
        aria-hidden="true"
      >
        <motion.div className="absolute top-1 flex h-7 w-6 items-center justify-center rounded-t bg-white text-brand-600 shadow" animate={float(-3, 2.4)} style={{ z: 20 }}><FileText size={14} /></motion.div>
        <div className="absolute bottom-2 flex h-7 w-12 items-center justify-center rounded-md bg-gradient-to-br from-white to-blue-100 text-brand-700 shadow-md" style={{ transform: 'translateZ(12px)' }}><Printer size={18} /><span className="ml-1 text-[6px] font-bold">PRINT</span></div>
      </motion.div>
    </>
  );
}

export default function AuthShell({ title, subtitle, children, showPrintAnimation = false }) {
  return (
    <div className="grid min-h-screen lg:grid-cols-2">
      <div className="flex flex-col px-5 py-6 sm:px-10">
        <Logo />
        <div className="flex flex-1 items-center justify-center py-10">
          <motion.div initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} className="w-full max-w-sm">
            {showPrintAnimation && <div className="lg:hidden"><PrintAnimation /></div>}
            <h1 className="text-2xl font-extrabold">{title}</h1>
            {subtitle && <p className="mt-1 text-sm text-ink-soft">{subtitle}</p>}
            <div className="mt-7">{children}</div>
          </motion.div>
        </div>
      </div>
      <div className="relative hidden overflow-hidden bg-gradient-to-br from-brand-600 to-brand-900 p-12 text-white lg:flex lg:flex-col lg:justify-end">
        <div className="grid-bg absolute inset-0 opacity-30" />
        <div className="relative mb-auto flex flex-1 flex-col justify-center">
          {showPrintAnimation && <PrintAnimation />}
        </div>
        <div className="relative space-y-4">
          {[[QrCode, 'Your Own Shop QR Code'], [Printer, 'One Click Printing'], [Timer, 'Files Auto Delete In 1–24 Hours']].map(([I, t]) => (
            <div key={t} className="flex items-center gap-3 rounded-2xl bg-white/10 p-4 ring-1 ring-white/15 backdrop-blur"><I size={20} /> <span className="font-semibold">{t}</span></div>
          ))}
          <p className="pt-4 text-sm text-brand-100">Devique Print By Devique Technology</p>
        </div>
      </div>
    </div>
  );
}
