import { useCallback, useEffect, useRef, useState } from 'react';
import { Paperclip, Send, MessageCircle, FileText, Image as ImageIcon, Music2, RefreshCw, X } from 'lucide-react';
import { api } from '../../lib/api';

function Attachment({ threadId, message, file, auth = 'shop' }) {
  const [url, setUrl] = useState('');
  const [error, setError] = useState(false);
  useEffect(() => {
    let live = true; let objectUrl;
    const path = `/${auth}/support/${threadId}/messages/${message._id}/files/${file._id}`;
    api(path, { auth, raw: true }).then((res) => res.blob()).then((blob) => {
      objectUrl = URL.createObjectURL(blob); if (live) setUrl(objectUrl); else URL.revokeObjectURL(objectUrl);
    }).catch(() => { if (live) setError(true); });
    return () => { live = false; if (objectUrl) URL.revokeObjectURL(objectUrl); };
  }, [auth, threadId, message._id, file._id]);
  const image = file.mimeType?.startsWith('image/'); const audio = file.mimeType?.startsWith('audio/');
  const Icon = image ? ImageIcon : audio ? Music2 : FileText;
  if (error) return <span className="text-xs opacity-70">Attachment unavailable</span>;
  if (!url) return <span className="text-xs opacity-70">Loading {file.fileName}…</span>;
  return <div className="mt-2 max-w-full rounded-xl border border-black/5 bg-white/70 p-2 text-slate-700">
    {image && <a href={url} target="_blank" rel="noreferrer"><img src={url} alt={file.fileName} className="max-h-64 max-w-full rounded-lg object-contain" /></a>}
    {audio && <audio controls preload="none" src={url} className="max-w-full" aria-label={file.fileName} />}
    <a className="mt-1 flex items-center gap-2 text-xs font-semibold text-brand-700 hover:underline" href={url} target="_blank" rel="noreferrer"><Icon size={14} />{file.fileName} <span className="font-normal text-ink-mute">({Math.max(1, Math.round(file.size / 1024))} KB)</span></a>
  </div>;
}

const friendly = (e) => e?.message || 'Could not send your message. Please try again.';
function Composer({ onSend, busy }) {
  const [text, setText] = useState(''); const [files, setFiles] = useState([]); const input = useRef(null);
  const submit = async (e) => { e.preventDefault(); if (busy || (!text.trim() && !files.length)) return; const ok = await onSend(text.trim(), files); if (ok) { setText(''); setFiles([]); if (input.current) input.current.value = ''; } };
  return <form onSubmit={submit} className="border-t border-slate-100 bg-white p-3 sm:p-4">
    {files.length > 0 && <div className="mb-2 flex flex-wrap gap-2">{files.map((f, i) => <span key={`${f.name}-${i}`} className="flex max-w-full items-center gap-1 rounded-lg bg-slate-100 px-2 py-1 text-xs">{f.name}<button type="button" aria-label={`Remove ${f.name}`} onClick={() => setFiles(files.filter((_, j) => i !== j))}><X size={13}/></button></span>)}</div>}
    <div className="flex items-end gap-2"><label className="btn-outline h-11 w-11 shrink-0 cursor-pointer justify-center p-0" aria-label="Attach files"><Paperclip size={18}/><input ref={input} type="file" multiple accept=".pdf,.jpg,.jpeg,.png,.webp,.mp3,.wav,.m4a,.ogg,.webm,audio/*,image/*" className="sr-only" onChange={(e) => setFiles((old) => [...old, ...Array.from(e.target.files || [])].slice(0, 3))} /></label>
      <label className="sr-only" htmlFor="shop-support-text">Your message</label><textarea id="shop-support-text" className="input min-h-11 max-h-36 flex-1 resize-y py-2.5" rows={1} maxLength={5000} value={text} onChange={(e) => setText(e.target.value)} placeholder="Write a message…" />
      <button className="btn-primary h-11 shrink-0 px-3 sm:px-4" disabled={busy || (!text.trim() && !files.length)} aria-label="Send message">{busy ? 'Sending…' : <><Send size={16}/><span className="hidden sm:inline">Send</span></>}</button></div>
    <p className="mt-1 pl-1 text-[11px] text-ink-mute">Attach one or more files. Please avoid sharing sensitive personal information.</p>
  </form>;
}

export default function ShopSupport() {
  const [thread, setThread] = useState(null); const [loading, setLoading] = useState(true); const [sending, setSending] = useState(false); const [error, setError] = useState(''); const endRef = useRef(null);
  const load = useCallback(async (initial = false) => { try { const d = await api('/shop/support', { auth: 'shop' }); setThread(d.thread || null); setError(''); } catch (e) { if (initial) setError(friendly(e)); } finally { if (initial) setLoading(false); } }, []);
  useEffect(() => { load(true); const timer = setInterval(() => { if (!document.hidden) load(); }, 15000); return () => clearInterval(timer); }, [load]);
  useEffect(() => { endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' }); }, [thread?.messages?.length]);
  const send = async (text, files) => { setSending(true); setError(''); try { const form = new FormData(); form.append('text', text); files.forEach((f) => form.append('files', f)); const d = await api('/shop/support/message', { method: 'POST', auth: 'shop', form }); if (d.thread) setThread(d.thread); else await load(); return true; } catch (e) { setError(friendly(e)); return false; } finally { setSending(false); } };
  return <div className="mx-auto max-w-4xl">
    <div className="mb-5 flex items-center justify-between gap-3"><div><h1 className="text-2xl font-extrabold">Support</h1><p className="text-sm text-ink-soft">Contact our team and follow the conversation here.</p></div><button type="button" onClick={() => load()} className="btn-outline btn-sm" aria-label="Refresh conversation"><RefreshCw size={15}/> Refresh</button></div>
    <section className="card flex h-[min(72vh,760px)] min-h-[440px] flex-col overflow-hidden" aria-label="Support conversation">
      <div className="flex items-center gap-3 border-b border-slate-100 bg-white px-4 py-3"><span className="grid h-10 w-10 place-items-center rounded-2xl bg-brand-50 text-brand-700"><MessageCircle size={20}/></span><div><h2 className="font-bold">Devique Print Support</h2><p className="text-xs text-ink-mute">{thread?.status ? `Conversation · ${thread.status}` : 'We usually respond as soon as possible'}</p></div></div>
      <div className="flex-1 space-y-4 overflow-y-auto bg-slate-50/60 p-4 sm:p-6" aria-live="polite" aria-relevant="additions text">
        {loading ? <p className="py-12 text-center text-sm text-ink-mute">Loading conversation…</p> : error && !thread ? <div className="mx-auto max-w-md rounded-xl bg-red-50 p-4 text-center text-sm text-red-700">{error}<button className="ml-2 underline" onClick={() => load(true)}>Try again</button></div> : !thread ? <div className="mx-auto mt-8 max-w-md rounded-2xl border border-brand-100 bg-white p-6 text-center shadow-sm"><span className="mx-auto grid h-12 w-12 place-items-center rounded-2xl bg-brand-50 text-brand-600"><MessageCircle/></span><h3 className="mt-3 font-bold">Welcome to support</h3><p className="mt-1 text-sm text-ink-soft">Send us a message below and our team will help you. Your conversation will appear here.</p></div> : (thread.messages || []).map((m) => { const mine = m.sender === 'shopkeeper'; return <div key={m._id} className={`flex ${mine ? 'justify-end' : 'justify-start'}`}><article className={`max-w-[88%] rounded-2xl px-4 py-3 shadow-sm sm:max-w-[75%] ${mine ? 'rounded-br-md bg-brand-600 text-white' : 'rounded-bl-md border border-slate-100 bg-white text-ink'}`}><p className="whitespace-pre-wrap break-words text-sm">{m.text}</p>{m.attachments?.map((f) => <Attachment key={f._id} threadId={thread._id} message={m} file={f}/ >)}<time className={`mt-2 block text-right text-[10px] ${mine ? 'text-white/70' : 'text-ink-mute'}`} dateTime={m.createdAt}>{new Date(m.createdAt).toLocaleString()}</time></article></div>; })}
        <div ref={endRef}/>
      </div>
      {error && thread && <div role="alert" className="bg-red-50 px-4 py-2 text-sm text-red-700">{error}</div>}
      <Composer onSend={send} busy={sending}/>
    </section>
    {thread?.purgeAt && <p className="mt-2 text-center text-xs text-ink-mute">Conversation retention ends {new Date(thread.purgeAt).toLocaleDateString()}.</p>}
  </div>;
}
