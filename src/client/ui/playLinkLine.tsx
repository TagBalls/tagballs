/* A play link's line (lib/playLink.ts): what the link set for this tab's next game ("Test link: Europe, Classic,
   +250 ms") and any value it could not use, at the top of every page, games included, until closed or the game ends.
   "Use my settings" drops the link's test settings at once. */
import { useEffect, useState, useSyncExternalStore } from 'react';
import { dropLinkSettings, hideLink } from '../lib/playLink';
import { linkState, subscribeLink } from '../lib/playLinkGate';
import './playLinkLine.css';

export function PlayLinkLine() {
  const s = useSyncExternalStore(subscribeLink, linkState);
  if (!s.open || (!s.label && !s.notes.length)) return null;
  return (
    <div className="pll" role="status" data-testid="play-link-line">
      <div className="pll-text">
        {s.label && <span data-testid="play-link-label">{s.label}</span>}
        {s.notes.map((n) => <span key={n} className="pll-note" data-testid="play-link-note">{n}</span>)}
      </div>
      {s.label && (
        <button type="button" className="btn sm ghost pll-mine" data-testid="play-link-mine" onClick={dropLinkSettings}>
          Use my settings
        </button>
      )}
      <button type="button" className="pll-x" aria-label="Hide" data-testid="play-link-hide" onClick={hideLink}>
        ✕
      </button>
    </div>
  );
}

/* Copy link (the Play page's filters) and Copy test link (Settings > Network): the address for the choices now,
   built when pressed; "Copied" for two seconds */
export function CopyLinkButton({ link, label, testid, className = 'btn sm ghost' }: { link: () => string; label: string; testid: string; className?: string }) {
  const [done, setDone] = useState<'' | 'ok' | 'no'>('');
  useEffect(() => {
    if (!done) return;
    const t = setTimeout(() => setDone(''), 2000);
    return () => clearTimeout(t);
  }, [done]);
  const copy = () => {
    const url = link();
    const ok = navigator.clipboard?.writeText(url);
    if (!ok) return setDone('no');
    void ok.then(() => setDone('ok'), () => setDone('no'));
  };
  return (
    <button type="button" className={className} data-testid={testid} data-link={link()} onClick={copy}>
      {done === 'ok' ? 'Copied' : done === 'no' ? 'Copy failed' : label}
    </button>
  );
}
