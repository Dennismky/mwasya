import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { Icon } from '../components/ui';
import { useT } from '../lib/i18n';
import { useAuth } from '../lib/auth';
import BotLogo, { botHue } from '../components/BotLogo';

interface XmlBot { id: string; name: string; description: string; status: 'draft' | 'published'; catalog?: boolean; downloads: number; size: number; updated_at: string }
/** A file waiting to be uploaded, with the title and note the mentor gives it. */
interface Queued { key: string; file: File; name: string; description: string; error?: string }

const kb = (n: number) => `${(n / 1024).toFixed(n < 10240 ? 1 : 0)} KB`;
// EDIT HERE: the largest bot file a mentor can upload, and how many files at once.
const MAX_BYTES = 400_000, MAX_AT_ONCE = 20;
const titleFrom = (file: string) => file.replace(/\.xml$/i, '').replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80);

export default function XmlBots() {
  const t = useT();
  const isOwner = useAuth().me?.operator.role === 'owner';
  const [bots, setBots] = useState<XmlBot[]>([]);
  const [queue, setQueue] = useState<Queued[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [over, setOver] = useState(false);
  const [editing, setEditing] = useState<{ id: string; name: string } | null>(null);
  const input = useRef<HTMLInputElement>(null);

  const load = () => fetch('/api/xmlbots', { credentials: 'same-origin' }).then((r) => (r.ok ? r.json() : { bots: [] })).then((j) => setBots(j.bots ?? [])).catch(() => undefined);
  useEffect(() => { void load(); }, []);

  const add = (files: FileList | File[] | null) => {
    setError('');
    const list = Array.from(files ?? []);
    const xml = list.filter((f) => /\.xml$/i.test(f.name));
    if (list.length && !xml.length) return setError('Choose .xml files exported from Deriv Bot.');
    const big = xml.filter((f) => f.size > MAX_BYTES);
    if (big.length) setError(`${big.map((f) => f.name).join(', ')} ${big.length > 1 ? 'are' : 'is'} too large (max 400 KB).`);
    setQueue((q) => [...q, ...xml.filter((f) => f.size <= MAX_BYTES).map((file) => ({ key: `${file.name}-${file.size}-${Math.random()}`, file, name: titleFrom(file.name), description: '' }))].slice(0, MAX_AT_ONCE));
    if (input.current) input.current.value = '';
  };
  const edit = (key: string, patch: Partial<Queued>) => setQueue((q) => q.map((x) => (x.key === key ? { ...x, ...patch, error: undefined } : x)));

  const uploadAll = async () => {
    setBusy(true); setError('');
    const left: Queued[] = [];
    for (const q of queue) {
      if (!q.name.trim()) { left.push({ ...q, error: 'Give this bot a title' }); continue; }
      try {
        const r = await fetch('/api/xmlbots', { method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'same-origin', body: JSON.stringify({ name: q.name.trim(), description: q.description.trim(), xml: await q.file.text() }) });
        const j = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(j.error && j.error !== 'server_error' ? j.error : 'Upload failed.');
        setBots((b) => [j.bot, ...b]);
      } catch (e) {
        left.push({ ...q, error: (e as Error).message });
      }
    }
    setQueue(left);
    setBusy(false);
  };

  const patch = async (id: string, body: Record<string, unknown>) => {
    const r = await fetch(`/api/xmlbots/${id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, credentials: 'same-origin', body: JSON.stringify(body) });
    if (r.status === 402) return setError('Activate your account in Billing to publish.');
    if (r.ok) { const { bot } = await r.json(); setBots((b) => b.map((x) => (x.id === id ? bot : x))); }
  };
  const saveTitle = async () => {
    if (!editing) return;
    const name = editing.name.trim();
    const was = bots.find((b) => b.id === editing.id)?.name;
    setEditing(null);
    if (name && name !== was) await patch(editing.id, { name });
  };
  const remove = async (id: string) => {
    if (!confirm('Delete this bot? Clients will no longer see it.')) return;
    const r = await fetch(`/api/xmlbots/${id}`, { method: 'DELETE', credentials: 'same-origin' });
    if (r.ok) setBots((b) => b.filter((x) => x.id !== id));
  };

  const live = bots.filter((b) => b.status === 'published').length;

  return (
    <div className="stack" style={{ gap: 24 }}>
      <div className="stack" style={{ gap: 6 }}>
        <h1 style={{ fontSize: 28, fontWeight: 700 }}>{t('xml.title')}</h1>
        <p className="muted">{t('xml.sub')}</p>
      </div>

      <section className="card stack" style={{ gap: 16, maxWidth: 900 }}>
        <h2 style={{ fontSize: 18, fontWeight: 600 }}>Add bots</h2>
        <label className={`dropzone ${over ? 'over' : ''}`} onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)}
          onDrop={(e) => { e.preventDefault(); setOver(false); add(e.dataTransfer.files); }}>
          <Icon.Upload />
          <span>Drop one or more <b>.xml</b> files here or <u>browse</u></span>
          <input ref={input} type="file" multiple accept=".xml,application/xml,text/xml" hidden onChange={(e) => add(e.target.files)} />
        </label>
        {queue.length > 0 && (
          <div className="xb-queue">
            <p className="hint">Give each bot the title clients will see.</p>
            {queue.map((q) => (
              <div key={q.key} className="xb-q">
                <BotLogo seed={q.key} size={40} still />
                <div className="field" style={{ margin: 0 }}>
                  <input className="input" aria-label={`Title for ${q.file.name}`} maxLength={80} value={q.name} placeholder="Bot title" onChange={(e) => edit(q.key, { name: e.target.value })} />
                  <small>{q.file.name} · {kb(q.file.size)}</small>
                  {q.error && <small className="error" role="alert">{q.error}</small>}
                </div>
                <input className="input xb-desc" aria-label={`Description for ${q.file.name}`} maxLength={500} value={q.description} placeholder="Short description (optional)" onChange={(e) => edit(q.key, { description: e.target.value })} />
                <button className="xb-x" aria-label={`Remove ${q.file.name}`} onClick={() => setQueue((x) => x.filter((y) => y.key !== q.key))}>✕</button>
              </div>
            ))}
          </div>
        )}
        {error && <p className="error" role="alert">{error}</p>}
        {queue.length > 0 && (
          <button className="btn btn-primary" style={{ alignSelf: 'flex-start' }} disabled={busy || queue.some((q) => !q.name.trim())} onClick={uploadAll}>
            {busy ? 'Uploading…' : `Upload ${queue.length} bot${queue.length > 1 ? 's' : ''}`}
          </button>
        )}
      </section>

      <section className="stack" style={{ gap: 14 }}>
        <div className="row" style={{ justifyContent: 'space-between', alignItems: 'baseline', gap: 8, flexWrap: 'wrap' }}>
          <h2 style={{ fontSize: 18, fontWeight: 600 }}>Your bots</h2>
          {bots.length > 0 && <span className="hint">{live} of {bots.length} on your site</span>}
        </div>
        {bots.length === 0 ? <section className="card"><p className="muted">No bots yet. Drop your Deriv Bot files above.</p></section> : (
          <div className="fb-grid">
            {bots.map((b) => (
              <article key={b.id} className="fb-card xb-card" style={{ '--h': botHue(b.id) } as CSSProperties}>
                <div className="fb-stage">
                  <span className="fb-num">{kb(b.size)}</span>
                  <span className="fb-tag">{b.status === 'published' ? '● Live' : 'Draft'}</span>
                  <BotLogo seed={b.id} size={88} />
                </div>
                {editing?.id === b.id ? (
                  <div className="xb-title">
                    <input className="input" autoFocus maxLength={80} aria-label="Bot title" value={editing.name}
                      onChange={(e) => setEditing({ id: b.id, name: e.target.value })}
                      onKeyDown={(e) => { if (e.key === 'Enter') void saveTitle(); if (e.key === 'Escape') setEditing(null); }} onBlur={() => void saveTitle()} />
                  </div>
                ) : (
                  <div className="xb-title">
                    <h2 style={{ flex: 1, minWidth: 0 }}>{b.name}</h2>
                    <button className="xb-edit" title="Rename" aria-label={`Rename ${b.name}`} onClick={() => setEditing({ id: b.id, name: b.name })}>✎</button>
                  </div>
                )}
                {b.description && <p className="hint">{b.description}</p>}
                <div className="xb-stats"><span><b>{b.downloads}</b> downloads</span>{isOwner && <label className="row" style={{ gap: 6, alignItems: 'center' }}><input type="checkbox" checked={!!b.catalog} onChange={(e) => patch(b.id, { catalog: e.target.checked })} /> Catalog</label>}</div>
                <div className="fb-actions">
                  <button className={`btn ${b.status === 'published' ? 'btn-secondary' : 'btn-primary'}`} onClick={() => patch(b.id, { status: b.status === 'published' ? 'draft' : 'published' })}>
                    {b.status === 'published' ? 'Unpublish' : 'Publish to my site'}
                  </button>
                  <a className="btn btn-secondary" title="Download .xml" aria-label="Download .xml" href={`/api/xmlbots/download?id=${b.id}`} style={{ flex: '0 0 auto' }}><Icon.Download /></a>
                  <button className="btn btn-secondary" style={{ flex: '0 0 auto' }} onClick={() => remove(b.id)}>Delete</button>
                </div>
              </article>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
