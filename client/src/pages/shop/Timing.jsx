import { useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { Clock, DoorOpen, DoorClosed, Flame, Hourglass, Eye, Save, Copy, RefreshCw } from 'lucide-react';
import { api } from '../../lib/api';
import Spinner from '../../components/Spinner';

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const ORDER = [1, 2, 3, 4, 5, 6, 0]; // Monday first
const CLOSE_FOR = [[30, '30 Min'], [60, '1 Hour'], [120, '2 Hours'], [240, '4 Hours'], [null, 'Until I Open']];

// ON / OFF switch
function Toggle({ checked, onChange, label, hint }) {
  return (
    <div className="flex items-start justify-between gap-4 py-2.5">
      <span><span className="text-sm font-semibold">{label}</span>{hint && <span className="block text-xs text-ink-mute">{hint}</span>}</span>
      <button type="button" role="switch" aria-checked={!!checked} onClick={() => onChange(!checked)}
        className={`relative inline-flex h-7 w-[72px] shrink-0 items-center rounded-full text-[11px] font-bold transition ${checked ? 'bg-emerald-500 text-white' : 'bg-slate-200 text-ink-soft'}`}>
        <span className={`absolute ${checked ? 'left-2.5' : 'right-2.5'}`}>{checked ? 'ON' : 'OFF'}</span>
        <span className={`absolute h-5 w-5 rounded-full bg-white shadow transition-all ${checked ? 'left-[48px]' : 'left-1'}`} />
      </button>
    </div>
  );
}

function Seg({ value, onChange, options }) {
  return (
    <div className="flex flex-wrap gap-1 rounded-xl bg-slate-50 p-1">
      {options.map(([v, l]) => (
        <button key={v} type="button" onClick={() => onChange(v)}
          className={`rounded-lg px-3 py-1.5 text-sm font-semibold ${value === v ? 'bg-white text-brand-700 shadow-soft' : 'text-ink-soft'}`}>{l}</button>
      ))}
    </div>
  );
}

export default function Timing() {
  const [data, setData] = useState(null);
  const [form, setForm] = useState(null);
  const [closeFor, setCloseFor] = useState(60);
  const [busy, setBusy] = useState('');

  const apply = (d) => { setData(d); setForm(JSON.parse(JSON.stringify(d.settings))); };
  const load = () => api('/shop/availability', { auth: 'shop' }).then(apply).catch((e) => toast.error(e.message));
  useEffect(() => { load(); }, []);

  const send = async (body, key, msg) => {
    setBusy(key);
    try { apply(await api('/shop/availability', { method: 'PUT', auth: 'shop', body })); if (msg) toast.success(msg); }
    catch (e) { toast.error(e.message); }
    finally { setBusy(''); }
  };
  if (!form) return <Spinner full />;
  const st = data.status;
  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }));
  const setDay = (i, k, v) => setForm((f) => ({ ...f, hours: f.hours.map((h, j) => (j === i ? { ...h, [k]: v } : h)) }));
  const save = () => send({
    useHours: form.useHours, hours: form.hours, busy: form.busy, busyAtJobs: Number(form.busyAtJobs) || 5,
    waitMode: form.waitMode, waitMinutes: Number(form.waitMinutes) || 0, minutesPerJob: Number(form.minutesPerJob) || 2,
    acceptWhenClosed: form.acceptWhenClosed, note: form.note || '', show: form.show,
  }, 'save', 'Shop Timing Saved');

  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-extrabold"><Clock className="text-brand-600" /> Shop Timing &amp; Status</h1>
          <p className="text-sm text-ink-soft">Open / Closed, Busy And Wait Time Your Customers See On The QR Page.</p>
        </div>
        <button type="button" className="btn-outline" onClick={load}><RefreshCw size={16} /> Refresh</button>
      </div>

      {/* live status + quick buttons */}
      <div className={`card p-5 ${st.open ? (st.busy ? 'ring-2 ring-amber-200' : 'ring-2 ring-emerald-200') : 'ring-2 ring-red-200'}`}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="text-xs font-semibold uppercase text-ink-mute">Right Now</p>
            <p className={`font-display text-3xl font-extrabold ${st.open ? (st.busy ? 'text-amber-600' : 'text-emerald-600') : 'text-red-600'}`}>
              {st.open ? (st.busy ? 'Open · Busy' : 'Open') : 'Closed'}
            </p>
            <p className="text-sm text-ink-soft">
              {st.open && st.waitLabel ? `${st.waitLabel} · ` : ''}{st.pendingJobs} Job{st.pendingJobs === 1 ? '' : 's'} Waiting
              {st.reason === 'manual' ? ` · Set By Hand${st.manualUntil ? ` Till ${new Date(st.manualUntil).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' })}` : ''}` : st.reason === 'hours' ? ' · By Weekly Timing' : ''}
              {!st.open && st.opensLabel ? ` · Opens ${st.opensLabel}` : ''}{st.open && st.closesLabel ? ` · Closes ${st.closesLabel}` : ''}
            </p>
          </div>
        </div>
        <div className="mt-4 flex flex-wrap items-center gap-2">
          <button type="button" className="btn-soft" disabled={!!busy} onClick={() => send({ manual: 'open', manualMinutes: null }, 'open', 'Shop Is Open')}><DoorOpen size={16} /> Open Now</button>
          <div className="flex items-center gap-1">
            <button type="button" className="btn-outline" disabled={!!busy} onClick={() => send({ manual: 'closed', manualMinutes: closeFor }, 'close', 'Shop Is Closed')}><DoorClosed size={16} /> Close</button>
            <select className="input !w-auto !py-2" value={closeFor ?? ''} onChange={(e) => setCloseFor(e.target.value ? Number(e.target.value) : null)}>
              {CLOSE_FOR.map(([v, l]) => <option key={l} value={v ?? ''}>{l}</option>)}
            </select>
          </div>
          {st.reason === 'manual' && <button type="button" className="btn-outline" disabled={!!busy} onClick={() => send({ manual: 'auto' }, 'auto', form.useHours ? 'Following Weekly Timing' : 'Back To Always Open')}>{form.useHours ? 'Follow Weekly Timing' : 'Clear'}</button>}
        </div>
        <div className="mt-4 flex flex-wrap items-center gap-3">
          <span className="flex items-center gap-1 text-sm font-semibold"><Flame size={15} className="text-amber-500" /> Busy</span>
          <Seg value={form.busy} onChange={(v) => send({ busy: v }, 'busy', v === 'on' ? 'Showing Busy' : v === 'off' ? 'Busy Turned Off' : 'Busy Is Automatic')}
            options={[['auto', `Auto (${form.busyAtJobs}+ Jobs)`], ['on', 'Busy'], ['off', 'Not Busy']]} />
        </div>
      </div>

      {/* weekly timing */}
      <div className="card p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-bold">Day Wise Open / Close Time</h2>
          <div className="w-56"><Toggle checked={form.useHours} onChange={(v) => set('useHours', v)} label="Use Weekly Timing" /></div>
        </div>
        {!form.useHours ? (
          <p className="text-sm text-ink-mute">Off: The Shop Shows Open All The Time (Unless You Close It By Hand).</p>
        ) : (
          <>
            <div className="mt-2 divide-y divide-slate-100">
              {ORDER.map((i) => {
                const h = form.hours[i];
                return (
                  <div key={i} className="flex flex-wrap items-center gap-3 py-2.5">
                    <span className="w-28 text-sm font-semibold">{DAYS[i]}</span>
                    <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="h-4 w-4 accent-brand-600" checked={!h.closed} onChange={(e) => setDay(i, 'closed', !e.target.checked)} /> Open</label>
                    {h.closed ? <span className="text-sm text-red-600">Closed All Day</span> : (
                      <div className="flex items-center gap-2">
                        <input type="time" className="input !w-auto !py-1.5" value={h.open} onChange={(e) => setDay(i, 'open', e.target.value)} />
                        <span className="text-ink-mute">to</span>
                        <input type="time" className="input !w-auto !py-1.5" value={h.close} onChange={(e) => setDay(i, 'close', e.target.value)} />
                        {h.open === h.close && <span className="text-xs text-ink-mute">24 Hours</span>}
                        {h.close < h.open && <span className="text-xs text-ink-mute">Past Midnight</span>}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
            <button type="button" className="btn-sm btn-outline mt-2" onClick={() => setForm((f) => ({ ...f, hours: f.hours.map((x, j) => (j === 0 ? x : { ...f.hours[1] })) }))}>
              <Copy size={13} /> Copy Monday To Tuesday–Saturday
            </button>
            <p className="mt-2 text-xs text-ink-mute">Times Are India Time. Same Open And Close Time = Open 24 Hours.</p>
          </>
        )}
      </div>

      {/* wait */}
      <div className="card p-5">
        <h2 className="flex items-center gap-2 font-bold"><Hourglass size={17} className="text-brand-600" /> Wait Time</h2>
        <div className="mt-3"><Seg value={form.waitMode} onChange={(v) => set('waitMode', v)} options={[['auto', 'Auto'], ['manual', 'Set By Me'], ['off', 'Do Not Show']]} /></div>
        {form.waitMode === 'auto' && (
          <label className="mt-3 flex flex-wrap items-center gap-2 text-sm">Waiting Jobs ×
            <input type="number" min="0.5" max="60" step="0.5" className="input !w-24 !py-1.5" value={form.minutesPerJob} onChange={(e) => set('minutesPerJob', e.target.value)} /> Min Per Job
            <span className="text-xs text-ink-mute">(Now: {st.pendingJobs} Waiting → {st.waitLabel || '—'})</span>
          </label>
        )}
        {form.waitMode === 'manual' && (
          <label className="mt-3 flex items-center gap-2 text-sm">Show
            <input type="number" min="0" max="600" className="input !w-24 !py-1.5" value={form.waitMinutes} onChange={(e) => set('waitMinutes', e.target.value)} /> Min Wait
          </label>
        )}
        <label className="mt-3 flex items-center gap-2 text-sm">Auto Busy When
          <input type="number" min="1" max="200" className="input !w-20 !py-1.5" value={form.busyAtJobs} onChange={(e) => set('busyAtJobs', e.target.value)} /> Or More Jobs Are Waiting
        </label>
      </div>

      {/* customer page */}
      <div className="card p-5">
        <h2 className="flex items-center gap-2 font-bold"><Eye size={17} className="text-brand-600" /> What Customers See On The QR Page</h2>
        <p className="text-xs text-ink-mute">Your Choice: Turn Each One ON Or OFF. OFF = Customers Do Not See It.</p>
        <Toggle checked={form.show?.status} onChange={(v) => set('show', { ...form.show, status: v })} label="Show Open / Closed + Today's Open & Close Time" hint="When Closed And Uploads Are Off, Customers Still See When You Open Again." />
        <Toggle checked={form.show?.busy} onChange={(v) => set('show', { ...form.show, busy: v })} label="Show Busy" />
        <Toggle checked={form.show?.wait} onChange={(v) => set('show', { ...form.show, wait: v })} label='Show Wait Time (e.g. "~10 Min Wait")' />
        <Toggle checked={form.show?.hours} onChange={(v) => set('show', { ...form.show, hours: v })} label="Show Full Weekly Timing" hint="All 7 Days With Open And Close Time." />
        <Toggle checked={form.acceptWhenClosed} onChange={(v) => set('acceptWhenClosed', v)} label="Allow Uploads While Closed" hint="Off: Customers Cannot Send Files When The Shop Is Closed. Files Auto Delete Soon, So Keep This Off Normally." />
        <label className="mt-2 block"><span className="label">Message For Customers (Optional)</span>
          <input className="input" maxLength={140} placeholder="e.g. Lunch Break, Back At 2 PM" value={form.note || ''} onChange={(e) => set('note', e.target.value)} /></label>
      </div>

      <div className="sticky bottom-4 flex justify-end">
        <button type="button" className="btn-primary btn-lg shadow-lift" onClick={save} disabled={!!busy}><Save size={16} /> {busy === 'save' ? 'Saving…' : 'Save Timing'}</button>
      </div>
    </div>
  );
}
