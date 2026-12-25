import { useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { PlayCircle, Smartphone, Store, Clock3, Clapperboard } from 'lucide-react';
import { VIDEOS } from '../lib/videos';

const TABS = [
  ['customer', 'For Customers', Smartphone],
  ['shopkeeper', 'For Shopkeepers', Store],
];

/** Lazy YouTube player: shows the thumbnail, loads the iframe only on tap (fast page, no tracking before play) */
function VideoCard({ v }) {
  const [play, setPlay] = useState(false);
  return (
    <div className="card overflow-hidden">
      <div className="relative aspect-video bg-gradient-to-br from-brand-600 to-brand-900">
        {v.id && play && (
          <iframe
            className="absolute inset-0 h-full w-full"
            src={`https://www.youtube-nocookie.com/embed/${v.id}?autoplay=1&rel=0&modestbranding=1`}
            title={v.title}
            allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
            allowFullScreen
          />
        )}
        {v.id && !play && (
          <button type="button" onClick={() => setPlay(true)} className="group absolute inset-0" aria-label={`Play ${v.title}`}>
            <img src={`https://i.ytimg.com/vi/${v.id}/hqdefault.jpg`} alt="" loading="lazy" className="h-full w-full object-cover opacity-90 transition group-hover:opacity-100" />
            <PlayCircle className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 text-white drop-shadow-lg transition group-hover:scale-110" size={64} />
          </button>
        )}
        {!v.id && (
          <div className="absolute inset-0 grid place-items-center text-center text-white">
            <div>
              <Clapperboard className="mx-auto opacity-80" size={40} />
              <p className="mt-2 text-sm font-semibold">Video Coming Soon</p>
            </div>
          </div>
        )}
      </div>
      <div className="flex items-start justify-between gap-3 p-4">
        <p className="font-semibold leading-snug">{v.title}</p>
        {v.length && <span className="chip shrink-0 bg-slate-100 text-ink-soft"><Clock3 size={12} /> {v.length}</span>}
      </div>
    </div>
  );
}

export default function VideoGuide() {
  const [tab, setTab] = useState('customer');
  const list = VIDEOS[tab] || [];
  return (
    <div>
      <div className="mx-auto flex w-fit gap-1 rounded-2xl bg-white p-1.5 shadow-soft ring-1 ring-slate-100">
        {TABS.map(([k, label, Icon]) => (
          <button key={k} type="button" onClick={() => setTab(k)}
            className={`flex items-center gap-2 rounded-xl px-4 py-2.5 text-sm font-semibold transition ${tab === k ? 'bg-brand-600 text-white shadow-soft' : 'text-ink-soft hover:bg-slate-50'}`}>
            <Icon size={16} /> {label}
          </button>
        ))}
      </div>
      <AnimatePresence mode="wait">
        <motion.div key={tab} initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -8 }} transition={{ duration: 0.25 }}
          className="mt-8 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
          {list.map((v) => <VideoCard key={v.title} v={v} />)}
        </motion.div>
      </AnimatePresence>
    </div>
  );
}
