/* the clan tag itself (ui/clanTag.tsx loads this only while CLANS_ON is on): [TAG] before the name, a link to the clan
   unless the line is a link already */
import { useClanTag } from '../lib/clans';
import { clanHref } from '../../shared/clans';
import { Link } from './bits';

const STYLE = { fontWeight: 700, marginRight: '0.3em', color: 'var(--accent, #2f8fe0)' } as const;

export function ClanTagOf({ name, plain }: { name: string | null | undefined; plain?: boolean }) {
  const t = useClanTag(name);
  if (!t) return null;
  if (plain) return <span className="clan-tag" style={STYLE} title={t.name}>[{t.tag}]</span>;
  return <Link to={clanHref(t.name)} className="clan-tag" style={STYLE} title={t.name} data-testid="clan-tag">[{t.tag}]</Link>;
}
