import { motion } from 'framer-motion';
import { QrCode, Printer, Timer } from 'lucide-react';
import Logo from '../../components/Logo';

export default function AuthShell({ title, subtitle, children }) {
  return (
    <div className="grid min-h-screen lg:grid-cols-2">
      <div className="flex flex-col px-5 py-6 sm:px-10">
        <Logo />
        <div className="flex flex-1 items-center justify-center py-10">
          <motion.div initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} className="w-full max-w-sm">
            <h1 className="text-2xl font-extrabold">{title}</h1>
            {subtitle && <p className="mt-1 text-sm text-ink-soft">{subtitle}</p>}
            <div className="mt-7">{children}</div>
          </motion.div>
        </div>
      </div>
      <div className="relative hidden overflow-hidden bg-gradient-to-br from-brand-600 to-brand-900 p-12 text-white lg:flex lg:flex-col lg:justify-end">
        <div className="grid-bg absolute inset-0 opacity-30" />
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
