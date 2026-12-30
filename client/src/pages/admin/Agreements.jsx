import { useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { Plus, Pencil, Trash2, Power, Eye, Users } from 'lucide-react';
import { api } from '../../lib/api';
import Modal from '../../components/Modal';
import { PageHead, Toggle, Pager } from './ui';
import { confirmDialog } from '../../lib/dialog';

const EMPTY = { title: '', slug: '', content: '', active: true, required: true, sortOrder: 0 };
const fmt = (d) => (d ? new Date(d).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' }) : '');

function Acceptances({ agreement }) {
  const [pg, setPg] = useState(1);
  const [d, setD] = useState(null);
  useEffect(() => {
    api(`/admin/agreements/${agreement._id}/acceptances?page=${pg}&limit=20`, { auth: 'admin' }).then(setD).catch((e) => toast.error(e.message));
  }, [agreement._id, pg]);
  if (!d) return <p className="text-sm text-ink-mute">Loading…</p>;
  if (!d.items.length) return <p className="text-sm text-ink-mute">No One Has Accepted This Agreement Yet.</p>;
  return (
    <div>
      <div className="overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead className="text-xs uppercase tracking-wide text-ink-mute"><tr><th className="py-2 pr-3">Account</th><th className="py-2 pr-3">Version</th><th className="py-2 pr-3">Accepted</th><th className="py-2">IP</th></tr></thead>
          <tbody>
            {d.items.map((r) => (
              <tr key={r._id} className="border-t border-slate-100">
                <td className="py-2 pr-3"><p className="font-semibold">{r.user?.name || 'Deleted Account'}</p><p className="text-xs text-ink-mute">{r.user?.email}</p></td>
                <td className="py-2 pr-3">v{r.version}.0</td>
                <td className="py-2 pr-3 whitespace-nowrap">{fmt(r.acceptedAt)}</td>
                <td className="py-2 text-xs text-ink-mute">{r.ip}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <Pager page={d.page} total={d.total} limit={d.limit} onPage={setPg} />
    </div>
  );
}

export default function Agreements() {
  const [list, setList] = useState(null);
  const [edit, setEdit] = useState(null);
  const [view, setView] = useState(null);
  const [who, setWho] = useState(null);
  const [busy, setBusy] = useState(false);
  const load = () => api('/admin/agreements', { auth: 'admin' }).then((d) => setList(d.agreements)).catch((e) => toast.error(e.message));
  useEffect(() => { load(); }, []);

  const save = async (e) => {
    e.preventDefault();
    const body = { title: edit.title, content: edit.content, active: edit.active, required: edit.required, sortOrder: Number(edit.sortOrder || 0), ...(edit.slug ? { slug: edit.slug } : {}) };
    setBusy(true);
    try {
      if (edit._id) {
        const r = await api(`/admin/agreements/${edit._id}`, { method: 'PUT', auth: 'admin', body });
        toast.success(r.newVersion ? `Published v${r.agreement.version}.0 — Shops Will Accept It Again` : 'Agreement Saved');
      } else {
        await api('/admin/agreements', { method: 'POST', auth: 'admin', body });
        toast.success('Agreement Published');
      }
      setEdit(null);
      load();
    } catch (err) { toast.error(err.message); } finally { setBusy(false); }
  };
  const toggle = async (a) => {
    try {
      await api(`/admin/agreements/${a._id}/active`, { method: 'PATCH', auth: 'admin', body: { active: !a.active } });
      toast.success(a.active ? 'Deactivated' : 'Activated');
      load();
    } catch (err) { toast.error(err.message); }
  };
  const del = async (a) => {
    if (!(await confirmDialog({ title: `Delete "${a.title}"?`, message: 'Shops Will No Longer See It. Acceptance Records Are Kept.', tone: 'danger', confirmText: 'Delete' }))) return;
    try { await api(`/admin/agreements/${a._id}`, { method: 'DELETE', auth: 'admin' }); toast.success('Agreement Deleted'); load(); } catch (err) { toast.error(err.message); }
  };

  return (
    <div className="mx-auto max-w-6xl">
      <PageHead title="Agreements & Consent" sub="Publish Versioned Terms, Privacy And Security Policies. Existing Acceptance Records Never Change.">
        <button type="button" className="btn-primary" onClick={() => setEdit({ ...EMPTY })}><Plus size={16} /> New Agreement</button>
      </PageHead>
      <div className="mb-6 rounded-2xl border border-amber-200 bg-amber-50/70 px-5 py-4 text-sm leading-relaxed text-amber-900">
        Shops Cannot Register (Email Or Google) Until Every Active Required Agreement Is Ticked. Editing The Title Or Text Publishes A New Version
        And Asks Every Logged-In Shop To Accept Again, Recording The Account, Version, Time, IP And Browser.
      </div>
      {list === null && <p className="text-sm text-ink-mute">Loading…</p>}
      {list?.length === 0 && <div className="card p-10 text-center text-sm text-ink-mute">No Agreements Yet. Shops Can Register Without Ticking Anything.</div>}
      <div className="grid gap-5 md:grid-cols-2">
        {list?.map((a) => (
          <div key={a._id} className={`card flex flex-col p-6 ${a.active ? '' : 'opacity-60'}`}>
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="truncate text-xs font-semibold uppercase tracking-wide text-amber-700/80">{a.slug}</p>
                <h3 className="mt-1 text-lg font-bold">{a.title}</h3>
              </div>
              <span className="chip shrink-0 bg-slate-100 text-ink-soft">v{a.version}.0</span>
            </div>
            <div className="mt-2 flex flex-wrap gap-1.5">
              <span className={`chip ${a.active ? 'bg-emerald-50 text-emerald-700' : 'bg-slate-100 text-ink-mute'}`}>{a.active ? 'Active' : 'Inactive'}</span>
              <span className={`chip ${a.required ? 'bg-brand-50 text-brand-700' : 'bg-slate-100 text-ink-mute'}`}>{a.required ? 'Required' : 'Optional'}</span>
            </div>
            <p className="mt-3 line-clamp-4 whitespace-pre-line text-sm leading-relaxed text-ink-soft">{a.content}</p>
            <div className="mt-auto border-t border-slate-100 pt-4">
              <div className="mt-1 flex flex-wrap items-center justify-between gap-2">
                <button type="button" className="flex items-center gap-1.5 text-xs text-ink-mute hover:text-brand-700" onClick={() => setWho(a)}>
                  <Users size={13} /> {a.acceptances} Recorded Acceptance(s){a.version > 1 ? ` · ${a.currentAcceptances} On v${a.version}.0` : ''}
                </button>
                <div className="flex flex-wrap gap-1.5">
                  <button type="button" className="btn-outline btn-sm" onClick={() => setView(a)} title="View"><Eye size={14} /></button>
                  <button type="button" className="btn-outline btn-sm" onClick={() => setEdit({ ...a })} title="Edit"><Pencil size={14} /> Edit</button>
                  <button type="button" className="btn-outline btn-sm" onClick={() => toggle(a)}><Power size={14} /> {a.active ? 'Deactivate' : 'Activate'}</button>
                  <button type="button" className="btn-danger btn-sm" onClick={() => del(a)} title="Delete"><Trash2 size={14} /></button>
                </div>
              </div>
            </div>
          </div>
        ))}
      </div>

      <Modal open={!!edit} onClose={() => setEdit(null)} title={edit?._id ? `Edit Agreement (v${edit.version}.0)` : 'New Agreement'} wide>
        {edit && (
          <form onSubmit={save} className="grid gap-4 sm:grid-cols-2">
            <div className="sm:col-span-2"><label className="label">Title</label><input className="input" required minLength={2} maxLength={150} value={edit.title} onChange={(e) => setEdit({ ...edit, title: e.target.value })} placeholder="Terms of Service" /></div>
            <div><label className="label">Slug (Optional)</label><input className="input" maxLength={80} value={edit.slug} onChange={(e) => setEdit({ ...edit, slug: e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, '-') })} placeholder="terms-of-service" /></div>
            <div><label className="label">Order</label><input type="number" min={0} max={1000} className="input" value={edit.sortOrder} onChange={(e) => setEdit({ ...edit, sortOrder: e.target.value })} /></div>
            <div className="sm:col-span-2">
              <label className="label">Agreement Text</label>
              <textarea className="input min-h-[260px] leading-relaxed" required minLength={10} maxLength={50000} value={edit.content} onChange={(e) => setEdit({ ...edit, content: e.target.value })} placeholder="Write the full agreement here. New lines are kept." />
              <p className="mt-1 text-xs text-ink-mute">{edit.content.length.toLocaleString('en-IN')} / 50,000</p>
            </div>
            <Toggle checked={edit.active} onChange={(v) => setEdit({ ...edit, active: v })} label="Active (Shown On Register)" />
            <Toggle checked={edit.required} onChange={(v) => setEdit({ ...edit, required: v })} label="Required To Sign Up" />
            {edit._id && <p className="rounded-xl bg-amber-50 px-3 py-2 text-xs text-amber-800 sm:col-span-2">Changing The Title Or Text Publishes v{edit.version + 1}.0 And Every Shop Must Accept It Again.</p>}
            <div className="flex gap-2 sm:col-span-2">
              <button className="btn-primary" disabled={busy}>{busy ? 'Saving…' : edit._id ? 'Save & Publish' : 'Publish Agreement'}</button>
              <button type="button" className="btn-outline" onClick={() => setEdit(null)}>Cancel</button>
            </div>
          </form>
        )}
      </Modal>

      <Modal open={!!view} onClose={() => setView(null)} title={view ? `${view.title} · v${view.version}.0` : ''} wide>
        {view && <div className="whitespace-pre-line text-sm leading-relaxed text-ink-soft">{view.content}</div>}
      </Modal>

      <Modal open={!!who} onClose={() => setWho(null)} title={who ? `Accepted: ${who.title}` : ''} wide>
        {who && <Acceptances agreement={who} />}
      </Modal>
    </div>
  );
}
