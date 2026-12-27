import { useEffect, useState, type ReactNode } from 'react';
import { api } from '../lib/api';
import { navigate } from '../lib/router';
import { TP_PACK_BY_ID } from '../../shared/tpPacks';


let links: Record<string, string> | null = null;
let loading: Promise<void> | null = null;
const subs = new Set<() => void>();

function usePackLinks() {
  const [, bump] = useState(0);
  useEffect(() => {
    const on = () => bump((n) => n + 1);
    subs.add(on);
    loading ??= api<{ links: Record<string, string> }>('/packs/authors')
      .then((r) => {
        links = r.links ?? {};
        subs.forEach((s) => s());
      })
      .catch(() => {});
    return () => void subs.delete(on);
  }, []);
  return links;
}

const go = (e: { stopPropagation: () => void; preventDefault: () => void }, name: string) => {
  e.stopPropagation();
  e.preventDefault();
  navigate(`/u/${encodeURIComponent(name)}`);
};

/* the credited text with each verified maker's name as a link; inside cards that are buttons, so not an <a> */
function Linked({ text, authors, links }: { text: string; authors: string[]; links: Record<string, string> }) {
  const out: ReactNode[] = [];
  let rest = text;
  for (const name of authors) {
    const i = rest.toLowerCase().indexOf(name.toLowerCase());
    if (i < 0) continue;
    if (i) out.push(rest.slice(0, i));
    const who = rest.slice(i, i + name.length), to = links[name];
    out.push(
      to ? (
        <span key={out.length} role="link" tabIndex={0} className="pack-by-link" title={`@${to}`} onClick={(e) => go(e, to)} onKeyDown={(e) => e.key === 'Enter' && go(e, to)}>
          {who}
        </span>
      ) : (
        who
      ),
    );
    rest = rest.slice(i + name.length);
  }
  if (rest) out.push(rest);
  return <>{out}</>;
}

export function PackBy({ id, className = 'pack-by' }: { id: string; className?: string }) {
  const tp = TP_PACK_BY_ID[id];
  const l = usePackLinks();
  if (!tp) return <span className={className}>by TagBalls</span>;
  return <span className={className}>by {l ? <Linked text={tp.author} authors={tp.authors} links={l} /> : tp.author}</span>;
}
