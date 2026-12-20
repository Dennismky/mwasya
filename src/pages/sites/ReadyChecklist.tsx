import { useNavigate } from 'react-router-dom';
import { CopyButton } from '../../components/CopyButton';

export interface Readiness {
  items: { id: string; state: 'ok' | 'todo' | 'warn'; title: string; detail: string; steps?: string[]; example?: string; fix?: { label: string; step?: string; copy?: string } }[];
  left: number;
  done: boolean;
  clientLogins: number;
}

/**
 * A step's text with its links clickable (https://… addresses and developers.deriv.com) and addresses in code style.
 * `copy`: real addresses get a copy icon (steps); examples (yoursite…) never do, so nobody copies a placeholder.
 */
function StepText({ text, copy }: { text: string; copy?: boolean }) {
  const parts = text.split(/(https?:\/\/[^\s,]*[^\s,.)]|developers\.deriv\.com)/g);
  return <>{parts.map((p, i) => {
    if (p === 'developers.deriv.com') return <a key={i} href="https://developers.deriv.com" target="_blank" rel="noreferrer"><b>developers.deriv.com</b></a>;
    if (/^https?:\/\//.test(p)) return copy && !/\/\/yoursite\./.test(p)
      ? <span key={i} className="cpy-cell"><code className="mono" style={{ overflowWrap: 'anywhere' }}>{p}</code><CopyButton text={p} label="Copy link" className="cpy-sm" /></span>
      : <code key={i} className="mono" style={{ overflowWrap: 'anywhere' }}>{p}</code>;
    return p;
  })}</>;
}

/** What still stops clients from opening the site, logging in and trading — with a one-tap fix for each. */
/** `as`: open fixes in the owner's view of the mentor's cards ('owner' = look only, 'setup' = set up for them). */
export function ReadyChecklist({ siteId, ready, compact, as, noFix }: { siteId: string; ready: Readiness; compact?: boolean; as?: 'owner' | 'setup'; noFix?: boolean }) {
  const navigate = useNavigate();
  // The first unfinished row shows its steps open; the rest fold away under "How to do it".
  const firstOpen = ready.items.find((i) => i.state !== 'ok' && i.steps?.length)?.id;
  return (
    <div className={`ready ${compact ? 'ready-compact' : ''}`}>
      <div className="ready-head">
        <b>{ready.done ? 'Ready for clients' : `${ready.left} step${ready.left === 1 ? '' : 's'} before clients can trade`}</b>
        {ready.clientLogins > 0 && <span className="hint">{ready.clientLogins} client login{ready.clientLogins === 1 ? '' : 's'}</span>}
      </div>
      <ul>
        {ready.items.map((i) => (
          <li key={i.id} className={`ready-${i.state}`}>
            <span className="ready-icon" aria-hidden="true">{i.state === 'ok' ? '✓' : i.state === 'warn' ? '!' : '•'}</span>
            <span className="stack" style={{ gap: 2, flex: 1, minWidth: 0 }}>
              <span style={{ fontWeight: 600, overflowWrap: 'anywhere' }}>{i.title}</span>
              <span className="hint">{i.detail}</span>
              {i.state !== 'ok' && !!i.steps?.length && (
                <details className="ready-steps" open={!compact && i.id === firstOpen}>
                  <summary>How to do it</summary>
                  <ol>{i.steps.map((t) => <li key={t}><StepText text={t} copy /></li>)}</ol>
                  {i.example && <p className="ready-example"><b>Example:</b> <StepText text={i.example} /></p>}
                </details>
              )}
            </span>
            {i.state !== 'ok' && i.fix && !noFix && (
              i.fix.copy
                ? <CopyButton text={i.fix.copy} label="Copy link" className="ready-fix" />
                : <button className="btn btn-secondary ready-fix" onClick={() => navigate(`/sites/${siteId}?step=${i.fix!.step ?? 'review'}${as ? `&as=${as}` : ''}`)}>{i.fix.label}</button>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
