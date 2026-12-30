import { useEffect, useMemo, useState } from 'react';
import toast from 'react-hot-toast';
import { BarChart3, FileDown, FileSpreadsheet, RefreshCw, IndianRupee, Smartphone, Banknote, Printer, Palette } from 'lucide-react';
import { api, downloadBlob } from '../../lib/api';
import { inr } from '../../lib/format';
import Spinner from '../../components/Spinner';
import Empty from '../../components/Empty';

// All dates are the shop's day in India (IST), same as token numbers
const istToday = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
const shift = (day, n) => { const d = new Date(`${day}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const monthStart = (day) => `${day.slice(0, 7)}-01`;
const prevMonth = (day) => shift(monthStart(day), -1);

function presets() {
  const t = istToday();
  const lastEnd = prevMonth(t);
  const dow = (new Date(`${t}T00:00:00Z`).getUTCDay() + 6) % 7; // Monday = 0
  return [
    { k: 'today', label: 'Today', from: t, to: t, group: 'day' },
    { k: 'yesterday', label: 'Yesterday', from: shift(t, -1), to: shift(t, -1), group: 'day' },
    { k: 'week', label: 'This Week', from: shift(t, -dow), to: t, group: 'day' },
    { k: 'month', label: 'This Month', from: monthStart(t), to: t, group: 'day' },
    { k: 'last', label: 'Last Month', from: monthStart(lastEnd), to: lastEnd, group: 'day' },
    { k: 'year', label: 'This Year', from: `${t.slice(0, 4)}-01-01`, to: t, group: 'month' },
  ];
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const label = (k, group) => {
  const [y, m, d] = k.split('-').map(Number);
  if (group === 'month') return `${MONTHS[m - 1]} ${y}`;
  const wd = new Date(`${k}T00:00:00Z`).toLocaleDateString('en-IN', { weekday: 'short', timeZone: 'UTC' });
  return `${String(d).padStart(2, '0')} ${MONTHS[m - 1]}, ${wd}`;
};
const n = (x) => Number(x || 0).toLocaleString('en-IN');

function Stat({ icon: Icon, title, value, sub, tone = 'text-ink' }) {
  return (
    <div className="card p-4">
      <p className="flex items-center gap-1.5 text-xs font-semibold uppercase text-ink-mute"><Icon size={13} /> {title}</p>
      <p className={`mt-1 font-display text-2xl font-extrabold ${tone}`}>{value}</p>
      {sub && <p className="text-xs text-ink-mute">{sub}</p>}
    </div>
  );
}

export default function Reports() {
  const list = useMemo(presets, []);
  const [range, setRange] = useState({ ...list[3] }); // This Month
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState('');
  const [hideEmpty, setHideEmpty] = useState(true);

  const qs = `from=${range.from}&to=${range.to}&group=${range.group}`;
  const load = async () => {
    setLoading(true);
    try { setData(await api(`/shop/reports/earnings?${qs}`, { auth: 'shop' })); }
    catch (e) { toast.error(e.message); }
    finally { setLoading(false); }
  };
  useEffect(() => { load(); }, [qs]); // eslint-disable-line react-hooks/exhaustive-deps

  const download = async (format) => {
    setBusy(format);
    try { await downloadBlob(`/shop/reports/earnings/export.${format}?${qs}`, 'shop', `earnings-report.${format}`); }
    catch (e) { toast.error(e.message); }
    finally { setBusy(''); }
  };

  const t = data?.totals;
  const rows = (data?.rows || []).filter((r) => !hideEmpty || r.jobs > 0);

  return (
    <div className="mx-auto max-w-6xl">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-extrabold"><BarChart3 className="text-brand-600" /> Earnings Report</h1>
          <p className="text-sm text-ink-soft">Jobs, Pages (B&amp;W vs Colour) And Money (UPI vs Cash). Kept Even After Files And Jobs Are Deleted.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" className="btn-outline" onClick={load} disabled={loading}><RefreshCw size={16} /> Refresh</button>
          <button type="button" className="btn-soft" onClick={() => download('pdf')} disabled={!!busy || !t}><FileDown size={16} /> {busy === 'pdf' ? 'Making…' : 'Download PDF'}</button>
          <button type="button" className="btn-primary" onClick={() => download('xlsx')} disabled={!!busy || !t}><FileSpreadsheet size={16} /> {busy === 'xlsx' ? 'Making…' : 'Download Excel'}</button>
        </div>
      </div>

      <div className="card mt-5 flex flex-wrap items-end gap-3 p-4">
        <div className="flex flex-wrap gap-1.5">
          {list.map((p) => (
            <button key={p.k} type="button" onClick={() => setRange({ ...p })}
              className={`rounded-xl px-3 py-2 text-sm font-semibold transition ${range.k === p.k ? 'bg-brand-600 text-white' : 'bg-slate-50 text-ink-soft hover:bg-slate-100'}`}>{p.label}</button>
          ))}
        </div>
        <div className="ml-auto flex flex-wrap items-end gap-2">
          <label className="block"><span className="label">From</span>
            <input type="date" className="input" value={range.from} max={range.to} onChange={(e) => e.target.value && setRange((r) => ({ ...r, k: 'custom', from: e.target.value }))} /></label>
          <label className="block"><span className="label">To</span>
            <input type="date" className="input" value={range.to} min={range.from} max={istToday()} onChange={(e) => e.target.value && setRange((r) => ({ ...r, k: 'custom', to: e.target.value }))} /></label>
          <div className="flex rounded-xl bg-slate-50 p-1">
            {[['day', 'Daily'], ['month', 'Monthly']].map(([g, l]) => (
              <button key={g} type="button" onClick={() => setRange((r) => ({ ...r, k: r.k === 'year' && g === 'day' ? 'custom' : r.k, group: g }))}
                className={`rounded-lg px-3 py-1.5 text-sm font-semibold ${range.group === g ? 'bg-white text-brand-700 shadow-soft' : 'text-ink-soft'}`}>{l}</button>
            ))}
          </div>
        </div>
      </div>

      {loading && !data && <Spinner full />}
      {t && (
        <>
          <div className="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Stat icon={IndianRupee} title="Total Earned" value={inr(t.collected)} tone="text-emerald-600" sub={t.due > 0 ? `${inr(t.due)} Not Collected Yet` : 'Everything Collected'} />
            <Stat icon={Smartphone} title="UPI" value={inr(t.upi)} sub={t.collected ? `${Math.round((t.upi / t.collected) * 100)}% Of Earnings` : ' '} />
            <Stat icon={Banknote} title="Cash" value={inr(t.cash)} sub={t.collected ? `${Math.round((t.cash / t.collected) * 100)}% Of Earnings` : ' '} />
            <Stat icon={Printer} title="Jobs" value={n(t.jobs)} sub={`${n(t.walkIn)} Walk-In · ${n(t.files)} Files`} />
            <Stat icon={Printer} title="B&W Pages" value={n(t.bwPages)} sub={`${inr(t.bwAmount)} Billed`} />
            <Stat icon={Palette} title="Colour Pages" value={n(t.colorPages)} tone="text-fuchsia-600" sub={`${inr(t.colorAmount)} Billed`} />
            <Stat icon={IndianRupee} title="Services" value={inr(t.servicesAmount)} sub="Lamination, Binding…" />
            <Stat icon={IndianRupee} title="Total Billed" value={inr(t.billed)} sub={Math.abs(t.otherAmount) >= 0.01 ? `Incl. ${inr(t.otherAmount)} Manual / Discount` : ' '} />
          </div>
          {t.pagesUnknownJobs > 0 && <p className="mt-2 text-xs text-ink-mute">{t.pagesUnknownJobs} Job(s) Had A File With No Page Count (e.g. .doc). Those Pages Are Not Counted.</p>}

          <div className="card mt-5 overflow-hidden">
            <div className="flex items-center justify-between border-b border-slate-100 px-4 py-3">
              <p className="text-sm font-bold">{range.group === 'month' ? 'Month Wise' : 'Day Wise'}</p>
              {range.group === 'day' && (
                <label className="flex items-center gap-2 text-xs font-semibold text-ink-soft">
                  <input type="checkbox" checked={hideEmpty} onChange={(e) => setHideEmpty(e.target.checked)} /> Hide Days With No Jobs
                </label>
              )}
            </div>
            {rows.length === 0 ? (
              <div className="p-5"><Empty icon={BarChart3} title="No Jobs In This Period" text="Pick Another Date Range." /></div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[860px] text-sm">
                  <thead className="bg-slate-50 text-xs uppercase text-ink-mute">
                    <tr>
                      {[range.group === 'month' ? 'Month' : 'Date', 'Jobs', 'B&W Pages', 'Colour Pages', 'Billed', 'UPI', 'Cash', 'Earned', 'Not Collected'].map((h, i) => (
                        <th key={h} className={`px-3 py-2.5 font-semibold ${i ? 'text-right' : 'text-left'}`}>{h}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {rows.map((r) => (
                      <tr key={r.period} className={r.jobs ? '' : 'text-ink-mute'}>
                        <td className="px-3 py-2 font-semibold">{label(r.period, range.group)}</td>
                        <td className="px-3 py-2 text-right">{n(r.jobs)}</td>
                        <td className="px-3 py-2 text-right">{n(r.bwPages)}</td>
                        <td className="px-3 py-2 text-right">{n(r.colorPages)}</td>
                        <td className="px-3 py-2 text-right">{inr(r.billed)}</td>
                        <td className="px-3 py-2 text-right">{inr(r.upi)}</td>
                        <td className="px-3 py-2 text-right">{inr(r.cash)}</td>
                        <td className="px-3 py-2 text-right font-semibold text-emerald-700">{inr(r.collected)}</td>
                        <td className={`px-3 py-2 text-right ${r.due > 0 ? 'text-amber-600' : ''}`}>{inr(r.due)}</td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot className="bg-brand-50 font-bold">
                    <tr>
                      <td className="px-3 py-2.5">Total</td>
                      <td className="px-3 py-2.5 text-right">{n(t.jobs)}</td>
                      <td className="px-3 py-2.5 text-right">{n(t.bwPages)}</td>
                      <td className="px-3 py-2.5 text-right">{n(t.colorPages)}</td>
                      <td className="px-3 py-2.5 text-right">{inr(t.billed)}</td>
                      <td className="px-3 py-2.5 text-right">{inr(t.upi)}</td>
                      <td className="px-3 py-2.5 text-right">{inr(t.cash)}</td>
                      <td className="px-3 py-2.5 text-right text-emerald-700">{inr(t.collected)}</td>
                      <td className="px-3 py-2.5 text-right">{inr(t.due)}</td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            )}
          </div>
          <p className="mt-3 text-xs text-ink-mute">Earned = Payments You Marked Paid (Cash / UPI) Or Verified. A Job Counts On The Day It Came In. Pages = Printed Pages × Copies.</p>
        </>
      )}
    </div>
  );
}
