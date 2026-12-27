/* Clans: find a clan, or make one. A Social place (pages/Social.tsx). One title row with the
   search, your clan or your invites in one line, then the clans by size, a page at a time. English first. Only routed while CLANS_ON is on (App.tsx). */
import { useEffect, useState } from 'react';
import { useMe } from '../lib/me';
import { listClans, makeClan, useMyClan } from '../lib/clans';
import { Link } from '../ui/bits';
import { IconSearch } from '../ui/icons';
import { Pager } from '../ui/pager';
import { pageOf } from '../../shared/paging';
import { CLAN_MAX, CREATE_LEVEL, clanHref, type ClanList, type ClanLite } from '../../shared/clans';
import { navigate } from '../lib/router';
import './clans.css';

const n = (x: number) => x.toLocaleString('en-US');

export default function Clans() {
  const me = useMe();
  const my = useMyClan(!!me);
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const [res, setRes] = useState<ClanList | null>(null);
  const [err, setErr] = useState('');
  const [making, setMaking] = useState(false);
  const [tries, setTries] = useState(0);
  const term = q.trim();
  useEffect(() => setPage(1), [term]);
  useEffect(() => {
    let alive = true;
    setErr('');
    const tm = setTimeout(() => {
      listClans(term, page).then((r) => alive && setRes(r), (e) => alive && (setErr((e as Error).message), setRes({ rows: [], total: 0, page: 1, per: 24 })));
    }, term.length >= 2 ? 200 : 0);
    return () => (alive = false, clearTimeout(tm));
  }, [term.length >= 2 ? term : '', page, tries]);
  const rows = res?.rows ?? null;
  const canMake = !!me && !!my?.canCreate;
  return (
    <div className="page clan-page">
      <div className="clan-top page-head">
        <h1>Clans</h1>
        <div className="page-find">
          <div className="clan-search">
            <IconSearch size={16} />
            <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find a clan" aria-label="Find a clan" maxLength={24} data-testid="clan-search" />
          </div>
        </div>
        {canMake && !making && <button type="button" className="btn sm primary" onClick={() => setMaking(true)} data-testid="clan-make">Make a clan</button>}
      </div>
      {my?.clan && (
        <Link to={clanHref(my.clan.name)} className="panel clan-mine" data-testid="clan-mine">
          <b className="clan-tagb">[{my.clan.tag}]</b> <b>{my.clan.name}</b> <span className="muted small">Your clan · {n(my.clan.members)} members</span>
        </Link>
      )}
      {!my?.clan && !!my?.invites.length && (
        <div className="panel clan-invites" data-testid="clan-invites">
          {my.invites.map((i) => (
            <Link key={i.id} to={clanHref(i.name)} className="clan-invite">
              <b className="clan-tagb">[{i.tag}]</b> {i.name} <span className="muted small">{i.by ? `${i.by} invited you` : 'Invited you'}</span>
            </Link>
          ))}
        </div>
      )}
      {me && my && !my.clan && !making && my.why !== 'kid' && !my.invites.length && (
        <p className="muted small clan-what" data-testid="clan-what">
          A clan is a crew of up to {n(CLAN_MAX)} players with one tag.{(my.why === 'age' || my.why === 'level') ? ` You can make one at level ${CREATE_LEVEL} with an account 3 days old.` : my.why === 'cooldown' && my.cooldown > Date.now() ? ` You left a clan. Join or make one in ${Math.max(1, Math.ceil((my.cooldown - Date.now()) / 3_600_000))} h.` : ''}
        </p>
      )}
      {making && <MakeClan onClose={() => setMaking(false)} />}
      {err ? (
        <div className="panel clan-empty" data-testid="clan-error"><span>Clans didn’t load.</span><button type="button" className="btn sm" onClick={() => setTries((x) => x + 1)}>Try again</button></div>
      ) : rows && !rows.length ? (
        <div className="panel clan-empty" data-testid="clan-empty"><span>{term.length >= 2 ? `No clan matches “${term}”.` : 'No clans yet.'}</span></div>
      ) : (
        <section className="clan-list" data-testid="clan-list" aria-busy={!rows}>
          {(rows ?? Array.from({ length: 6 }, () => null)).map((c, i) => (c ? <Row key={c.id} c={c} /> : <div key={i} className="clan-row skel" aria-hidden />))}
        </section>
      )}
      {res && res.total > res.per && <Pager info={pageOf(res.total, page, res.per)} onPage={setPage} className="clan-pager" />}
      {me === null && <p className="muted small clan-out">Sign in to join or make a clan.</p>}
    </div>
  );
}

function Row({ c }: { c: ClanLite }) {
  return (
    <Link to={clanHref(c.name)} className="clan-row" data-testid="clan-row">
      <b className="clan-tagb">[{c.tag}]</b>
      <span className="clan-row-t"><b>{c.name}</b>{c.about && <span className="muted small clan-row-about">{c.about}</span>}</span>
      <span className="muted small clan-row-n">{n(c.members)} {c.members === 1 ? 'member' : 'members'}{c.teams ? ` · ${c.teams} ${c.teams === 1 ? 'team' : 'teams'}` : ''}</span>
    </Link>
  );
}

/* making one, in the page (no dialog): name, tag, a line about it, how people get in */
function MakeClan({ onClose }: { onClose: () => void }) {
  const [name, setName] = useState('');
  const [tag, setTag] = useState('');
  const [about, setAbout] = useState('');
  const [mode, setMode] = useState<'ask' | 'invite'>('ask');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const go = async () => {
    setBusy(true);
    setErr('');
    try {
      const r = await makeClan({ name, tag, about, mode });
      navigate(clanHref(r.name));
    } catch (e) {
      setErr((e as Error).message);
      setBusy(false);
    }
  };
  return (
    <form className="panel clan-form" data-testid="clan-make-form" onSubmit={(e) => (e.preventDefault(), void go())}>
      <label>Name<input value={name} onChange={(e) => setName(e.target.value)} maxLength={24} required data-testid="clan-make-name" /></label>
      <label className="clan-form-tag">Tag<input value={tag} onChange={(e) => setTag(e.target.value.toUpperCase())} maxLength={5} required data-testid="clan-make-tag" /></label>
      <label className="clan-form-wide">About<input value={about} onChange={(e) => setAbout(e.target.value)} maxLength={140} data-testid="clan-make-about" /></label>
      <label>Joining<select value={mode} onChange={(e) => setMode(e.target.value as 'ask' | 'invite')} data-testid="clan-make-mode"><option value="ask">Ask to join</option><option value="invite">Invite only</option></select></label>
      <div className="clan-form-go">
        <button type="submit" className="btn sm primary" disabled={busy} data-testid="clan-make-go">Make clan</button>
        <button type="button" className="btn sm ghost" onClick={onClose}>Cancel</button>
        {err && <span className="clan-err" role="alert" data-testid="clan-make-err">{err}</span>}
      </div>
    </form>
  );
}
