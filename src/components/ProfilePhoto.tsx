import { useEffect, useRef, useState } from 'react';
import { squareImage } from '../lib/imageFile';
import { toast } from './motion';

// EDIT HERE: the size profile pictures are saved at, in pixels.
const PHOTO_SIZE = 160;

/** The plain white person shown when there is no picture. */
function Silhouette() {
  return <svg viewBox="0 0 24 24" fill="#fff" aria-hidden="true"><circle cx="12" cy="9.4" r="4.3" /><path d="M3.8 24c.5-6.2 3.9-9.3 8.2-9.3s7.7 3.1 8.2 9.3z" /></svg>;
}

/**
 * Top-left picture in the studio. Click it to upload, edit or delete.
 * Saved value: null = never set (the mentor's site logo shows), '' = deleted (the white person shows), otherwise the picture.
 */
export default function ProfilePhoto({ fallback, enabled }: { fallback: string | null; enabled: boolean }) {
  const [avatar, setAvatar] = useState<string | null | undefined>(undefined);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!enabled) return;
    fetch('/api/settings/avatar', { credentials: 'same-origin' })
      .then((r) => (r.ok ? r.json() : { avatar: null }))
      .then((j) => setAvatar((j.avatar ?? null) as string | null))
      .catch(() => setAvatar(null));
  }, [enabled]);

  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('pointerdown', away);
    document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('pointerdown', away); document.removeEventListener('keydown', esc); };
  }, [open]);

  const save = async (value: string, done: string) => {
    setBusy(true);
    try {
      const r = await fetch('/api/settings/avatar', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, credentials: 'same-origin', body: JSON.stringify({ avatar: value }) });
      if (!r.ok) throw new Error();
      setAvatar(value);
      toast(done);
    } catch { toast('Could not save your picture. Try again.', 'info'); } finally { setBusy(false); }
  };

  const pick = async (file: File | undefined) => {
    if (input.current) input.current.value = ''; // so the same file can be chosen again
    if (!file) return;
    try { await save(await squareImage(file, PHOTO_SIZE), 'Picture updated'); }
    catch (e) { toast((e as Error).message, 'info'); }
  };

  const shown = avatar === undefined || avatar === '' ? null : avatar ?? fallback;
  return (
    <div className="pf" ref={box}>
      <button type="button" className="pf-btn" aria-label="Profile picture" aria-haspopup="menu" aria-expanded={open} disabled={!enabled || busy} onClick={() => setOpen((o) => !o)}>
        <span className={`ios-icon pf-face ${shown ? 'has-logo' : 'pf-empty'}`}>{shown ? <img src={shown} alt="" /> : <Silhouette />}</span>
        <span className="pf-edit" aria-hidden="true"><svg width="9" height="9" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"><path d="M17 3l4 4L8 20l-5 1 1-5z" /></svg></span>
      </button>
      {open && (
        <div className="pf-menu" role="menu">
          <button type="button" role="menuitem" onClick={() => { setOpen(false); input.current?.click(); }}>{shown ? 'Edit' : 'Upload picture'}</button>
          {shown && <button type="button" role="menuitem" className="pf-del" onClick={() => { setOpen(false); void save('', 'Picture deleted'); }}>Delete</button>}
        </div>
      )}
      <input ref={input} type="file" accept="image/png,image/jpeg,image/webp" hidden aria-label="Choose a picture" onChange={(e) => void pick(e.target.files?.[0])} />
    </div>
  );
}
