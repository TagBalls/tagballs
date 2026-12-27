import { useEffect, useState } from 'react';
import { api } from '../lib/api';
import { IconCheck, IconCopy } from '../ui/icons';
import { linkUrl, type DraftLink, type DraftLinks, type LinkKind } from '../../shared/draftLinks';
import './draftLinks.css';
import { confirmUi } from '../ui/confirmUi';

const ROWS: { kind: LinkKind; title: string; note: string }[] = [
  { kind: 'view', title: 'View and test', note: 'Watch live and play. No editing.' },
  { kind: 'edit', title: 'Edit', note: 'Edit live. Signed-in people are added to People.' },
];

function LinkRow({ doc, link, title, note, busy, onSet }: { doc: string; link: DraftLink; title: string; note: string; busy: boolean; onSet(b: { on?: boolean; signedIn?: boolean; reset?: boolean }): void }) {
  const [copied, setCopied] = useState(false);
  const url = link.token ? linkUrl(location.origin, link.kind, doc, link.token) : '';
  const copy = () =>
    void navigator.clipboard?.writeText(url).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    }, () => {});
  return (
    <div className={`dl-row${link.on ? ' on' : ''}`} data-testid={`dlink-${link.kind}`}>
      <label className="dl-head" data-tip={`${title} link: on, anyone with the link can ${link.kind === 'view' ? 'watch live and play, not edit' : 'edit live'}. Off, the link stops working.`}>
        <span className="dl-k">
          <b>{title}</b>
          <small className="muted">{note}</small>
        </span>
        <input type="checkbox" role="switch" checked={link.on} disabled={busy} onChange={(e) => onSet({ on: e.target.checked })} aria-label={`${title} link`} data-testid={`dlink-${link.kind}-on`} />
        <i aria-hidden />
      </label>
      {link.on && link.token && (
        <>
          <div className="dl-url">
            <input readOnly value={url} onFocus={(e) => e.target.select()} aria-label={`${title} link address`} data-tip="The link to send" data-testid={`dlink-${link.kind}-url`} />
            <button className="btn sm" onClick={copy} data-tip="Copy the link" data-testid={`dlink-${link.kind}-copy`}>
              {copied ? <IconCheck size={14} /> : <IconCopy size={14} />}{copied ? 'Copied' : 'Copy'}
            </button>
          </div>
          <div className="dl-opts">
            <label className="dl-check" data-tip="Signed-in only: the link works only for people signed in to TagBalls">
              <input type="checkbox" checked={link.signedIn} disabled={busy} onChange={(e) => onSet({ signedIn: e.target.checked })} data-testid={`dlink-${link.kind}-signed`} />
              Signed-in only
            </label>
            <button className="link dl-reset" disabled={busy} data-tip="Reset link: makes a new link; the old one stops working and anyone using it is put out" data-testid={`dlink-${link.kind}-reset`} onClick={async () => { if (await confirmUi('Make a new link? The old one stops working and anyone using it is put out.')) onSet({ reset: true }); }}>
              Reset link
            </button>
          </div>
        </>
      )}
    </div>
  );
}

/* onOn: a link was turned on (the draft goes live, so people coming in by it edit the same copy as you) */
export function LinkShare({ doc, onOn }: { doc: string; onOn?: () => void }) {
  const [links, setLinks] = useState<DraftLinks | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  useEffect(() => {
    setLinks(null);
    api<{ links: DraftLinks }>(`/draft-links/${doc}`).then((r) => setLinks(r.links), (e) => setErr((e as Error).message));
  }, [doc]);
  const set = async (kind: LinkKind, b: { on?: boolean; signedIn?: boolean; reset?: boolean }) => {
    setBusy(true);
    setErr('');
    try {
      setLinks((await api<{ links: DraftLinks }>(`/draft-links/${doc}/${kind}`, { method: 'POST', body: b })).links);
      if (b.on) onOn?.();
    } catch (e) {
      setErr((e as Error).message);
    }
    setBusy(false);
  };
  return (
    <section className="dl-links" data-testid="share-by-link">
      <h3>Share by link</h3>
      {!links ? (
        err ? <p className="form-err">{err}</p> : <div className="skel tbe-row-skel" />
      ) : (
        <>
          {ROWS.map((r) => <LinkRow key={r.kind} doc={doc} link={links[r.kind]} title={r.title} note={r.note} busy={busy} onSet={(b) => void set(r.kind, b)} />)}
          {err && <p className="form-err">{err}</p>}
        </>
      )}
    </section>
  );
}
