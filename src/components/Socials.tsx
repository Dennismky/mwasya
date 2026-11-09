import { useEffect, useState } from 'react';
import { SOCIALS, type SocialId, type Socials } from '../shared/socials';

// EDIT HERE: the icons shown next to each social.
const PATHS: Record<SocialId, string> = {
  whatsapp: 'M12 2a10 10 0 0 0-8.6 15.1L2 22l5-1.3A10 10 0 1 0 12 2zm0 18.2c-1.5 0-3-.4-4.3-1.2l-.3-.2-3 .8.8-2.9-.2-.3A8.2 8.2 0 1 1 12 20.2zm4.5-6.1c-.2-.1-1.5-.7-1.7-.8s-.4-.1-.6.1-.7.8-.8 1-.3.2-.5.1a6.7 6.7 0 0 1-3.3-2.9c-.2-.4.2-.4.7-1.3.1-.2 0-.3 0-.4l-.8-1.8c-.2-.5-.4-.4-.6-.4h-.5a1 1 0 0 0-.7.3 3 3 0 0 0-.9 2.2 5.2 5.2 0 0 0 1.1 2.7 11.8 11.8 0 0 0 4.5 4c1.7.7 2.3.8 3.2.6a2.7 2.7 0 0 0 1.8-1.3 2.2 2.2 0 0 0 .2-1.3c-.1-.1-.3-.2-.5-.3z',
  telegram: 'M21.9 4.3 18.7 19.5c-.2 1-.9 1.3-1.7.8l-4.8-3.5-2.3 2.2c-.3.3-.5.5-1 .5l.4-4.9 8.9-8c.4-.3-.1-.5-.6-.2l-11 6.9-4.7-1.5c-1-.3-1-1 .2-1.5L20.6 3c.9-.3 1.6.2 1.3 1.3z',
  tiktok: 'M16.6 2h-3.3v13.4a2.9 2.9 0 1 1-2-2.8V9.2a6.3 6.3 0 1 0 5.3 6.2V8.6a8 8 0 0 0 4.7 1.5V6.8a4.7 4.7 0 0 1-4.7-4.8z',
};

export function SocialIcon({ id }: { id: SocialId }) {
  return <svg className={`sc-ico sc-${id}`} width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d={PATHS[id]} /></svg>;
}

/** Client site: one row per social the mentor added, icon on the left. Tapping opens the mentor's link. */
export function SocialLinks({ socials, className, tabIndex }: { socials: Socials; className?: string; tabIndex?: number }) {
  return (
    <>
      {SOCIALS.filter((s) => socials[s.id]).map((s) => (
        <a key={s.id} className={className} href={socials[s.id]} target="_blank" rel="noopener noreferrer" tabIndex={tabIndex}>
          <SocialIcon id={s.id} /><span>{s.name}</span>
        </a>
      ))}
    </>
  );
}

/** Loads and saves one site's socials. Pass no site id to stay idle. */
export function useSocials(siteId: string | undefined) {
  const [values, setValues] = useState<Socials>({});
  const [loaded, setLoaded] = useState(false);
  const [errors, setErrors] = useState<Partial<Record<SocialId, string>>>({});
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!siteId) return;
    setLoaded(false); setErrors({}); setError('');
    fetch(`/api/sites/${siteId}/socials`, { credentials: 'same-origin' })
      .then((r) => (r.ok ? r.json() : { socials: {} }))
      .then((j) => { setValues(j.socials ?? {}); setLoaded(true); })
      .catch(() => setLoaded(true));
  }, [siteId]);

  const save = async (): Promise<boolean> => {
    if (!siteId || !loaded) return true;
    setBusy(true); setErrors({}); setError('');
    try {
      const r = await fetch(`/api/sites/${siteId}/socials`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, credentials: 'same-origin', body: JSON.stringify(values) });
      const j = await r.json().catch(() => ({}));
      if (r.status === 422 && j.errors) { setErrors(j.errors); return false; }
      if (!r.ok) { setError(typeof j.error === 'string' && j.error !== 'server_error' ? j.error : 'Could not save your socials. Try again.'); return false; }
      setValues(j.socials ?? values);
      return true;
    } catch { setError('Could not save your socials. Try again.'); return false; } finally { setBusy(false); }
  };

  const set = (id: SocialId, v: string) => { setValues((c) => ({ ...c, [id]: v })); setErrors((e) => ({ ...e, [id]: undefined })); };
  return { values, set, save, errors, error, busy, loaded };
}

/** The boxes where a mentor pastes their links: in site setup and in Settings. */
export function SocialFields({ s }: { s: ReturnType<typeof useSocials> }) {
  return (
    <div className="stack" style={{ gap: 12, textAlign: 'left' }}>
      {SOCIALS.map((x) => (
        <div className="field" key={x.id}>
          <label className="label sc-label" htmlFor={`sc-${x.id}`}><SocialIcon id={x.id} /> {x.name}</label>
          <input id={`sc-${x.id}`} className="input" type="url" inputMode="url" maxLength={200} placeholder={x.placeholder} value={s.values[x.id] ?? ''} disabled={!s.loaded} onChange={(e) => s.set(x.id, e.target.value)} />
          {s.errors[x.id] && <p className="error" role="alert">{s.errors[x.id]}</p>}
        </div>
      ))}
      {s.error && <p className="error" role="alert">{s.error}</p>}
    </div>
  );
}
