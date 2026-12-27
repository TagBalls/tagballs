/* /friends: your friends and what they're doing, requests both ways, player search and blocked players. */
import { useEffect, useRef, useState } from 'react';
import { api } from '../lib/api';
import { useMe } from '../lib/me';
import { setSettings, useSettings } from '../lib/settings';
import { friendAction, loadFriends, useFriends, useSocial, type FriendAction } from '../lib/social';
import { Link } from '../ui/bits';
import { IconSearch, IconUsers } from '../ui/icons';
import { PlusMark } from '../ui/storebits';
import { Avatar, FriendButton, IconMessage, PresenceLine, messageUser, shown } from '../ui/social';

import { lastGameTip } from '../ui/lastSeen';
import type { Friend, Relation, SocialUser } from '../../shared/social';
import { startGroup } from './Group';
import { useGroup } from '../lib/group';
import { navigate } from '../lib/router';
import { PagedList, Pager, usePage } from '../ui/pager';
import { PER, pageOf, type PageInfo } from '../../shared/paging';
import { confirmUi } from '../ui/confirmUi';
import '../ui/privacy.css';
import { presenceJoin, presenceWatch } from '../lib/peopleWhere';
import { hornMutedNames, setHornMuted, useHornMutes } from '../lib/hornMute';
import { t as tr } from '../../i18n/t/common';
import { CallButton } from '../ui/callButton';

/* Friends sorted: active (the server's order: online first, then most recently on), by name, or by when you became friends */
type FriendSort = 'active' | 'name' | 'new' | 'old';
const FRIEND_SORTS: [FriendSort, string][] = [['active', 'Active'], ['name', 'A–Z'], ['new', 'Newest'], ['old', 'Oldest']];
const SORT_KEY = 'tb:friendSort';
const sortFriends = (list: Friend[], k: FriendSort) =>
  k === 'active' ? list : [...list].sort((a, b) => (k === 'name' ? shown(a).localeCompare(shown(b), undefined, { sensitivity: 'base' }) : k === 'new' ? b.since - a.since : a.since - b.since));

export default function Friends() {
  const me = useMe();
  const data = useFriends(0);
  const { poll } = useSocial();
  const settings = useSettings();
  const grp = useGroup();
  /* how the list is ordered, remembered on this device */
  const [sort, setSort] = useState<FriendSort>(() => {
    try {
      const v = localStorage.getItem(SORT_KEY);
      return FRIEND_SORTS.some(([k]) => k === v) ? (v as FriendSort) : 'active';
    } catch {
      return 'active';
    }
  });
  const pickSort = (k: FriendSort) => {
    setSort(k);
    try {
      localStorage.setItem(SORT_KEY, k);
    } catch {
      /* this visit only */
    }
  };
  /* presence moves: refresh while the page is open */
  useEffect(() => {
    if (!me) return;
    const t = setInterval(() => !document.hidden && loadFriends(), 30_000);
    return () => clearInterval(t);
  }, [me?.id]);

  if (me === undefined) return <div className="page narrow"><div className="skel" style={{ height: 320 }} /></div>;
  if (!me) {
    return (
      <div className="page narrow center-page">
        <div className="panel empty" style={{ width: '100%', maxWidth: 460 }}>
          <span className="empty-ico"><IconUsers size={26} /></span>
          <h3>Friends</h3>
          <p>Sign in to add friends.</p>
          <Link to="/account" className="btn primary sm">Sign in</Link>
        </div>
      </div>
    );
  }
  const online = data?.friends.filter((f) => f.presence.state !== 'offline').length ?? 0;
  const unread = poll?.unread ?? 0;

  return (
    <div className="page narrow friends-page">
      <div className="page-head">
        <div>
          <span className="eyebrow">Social</span>
          <h1>Friends</h1>
        </div>
        <span className="fr-head-actions">
        <button className="btn sm" onClick={() => (grp.code ? navigate(`/group/${grp.code}`) : void startGroup().catch(() => {}))}>
          <IconUsers size={16} />
          {grp.code ? 'Your group' : 'Create group'}
        </button>
        <Link to="/messages" className="btn sm fr-msgs">
          <IconMessage size={16} />
          Messages
          {unread > 0 && <span className="count-badge">{unread > 99 ? '99+' : unread}</span>}
        </Link>
        </span>
      </div>

      {/* accounts under 13 add friends by code only (server/privacy.ts) */}
      {!me?.kid && <Search />}
      <FriendCode />

      {data && data.incoming.length > 0 && (
        <section className="panel fr-panel">
          <div className="fr-panel-head"><h2>Requests</h2><span className="count-badge">{data.incoming.length}</span></div>
          <PagedList items={data.incoming} per={PER.rows} param="rpage" keyOf={(u) => u.name} label="Request pages" className="tight" render={(u) => (
            <Row u={u} sub={<span className="muted small">Wants to be friends</span>}>
              <Act action="accept" name={u.name} primary>Accept</Act>
              <Act action="decline" name={u.name}>Decline</Act>
            </Row>
          )} />
        </section>
      )}

      <section className="panel fr-panel">
        <div className="fr-panel-head">
          <h2>Friends</h2>
          {data && data.friends.length > 0 && <span className="muted small">{online} online · {data.friends.length} total</span>}
          {data && data.friends.length > 1 && (
            <div className="seg fr-sort" role="radiogroup" aria-label="Sort friends">
              {FRIEND_SORTS.map(([k, label]) => (
                <button key={k} role="radio" aria-checked={sort === k} className={sort === k ? 'on' : ''} onClick={() => pickSort(k)}>{label}</button>
              ))}
            </div>
          )}
        </div>
        {!data ? (
          <div className="skel" style={{ height: 120, margin: 4 }} />
        ) : data.friends.length === 0 ? (
          <p className="fr-empty muted">No friends yet.</p>
        ) : (
          <PagedList items={sortFriends(data.friends, sort)} per={PER.people} reset={sort} keyOf={(f) => f.name} label="Friend pages" className="tight" testId="friends-pager" render={(f) => <FriendRow f={f} canInvite={!!data.inGame} />} />
        )}
      </section>

      {data && data.outgoing.length > 0 && (
        <section className="panel fr-panel">
          <div className="fr-panel-head"><h2>Sent</h2></div>
          <PagedList items={data.outgoing} per={PER.rows} param="spage" keyOf={(u) => u.name} label="Sent pages" className="tight" render={(u) => (
            <Row u={u} sub={<span className="muted small">Requested</span>}>
              <Act action="cancel" name={u.name}>Cancel</Act>
            </Row>
          )} />
        </section>
      )}

      {/* (never shown for an account under 13: server/social.ts showsOnline) */}
      {!me?.kid && (
        <section className="panel fr-panel fr-settings">
          <label className="toggle first">
            <span>Show when I’m online</span>
            <input type="checkbox" checked={settings.showOnline !== false} onChange={(e) => setSettings({ showOnline: e.target.checked })} />
            <i />
          </label>
        </section>
      )}

      {data && data.blocked.length > 0 && (
        <details className="panel fr-panel fr-blocked">
          <summary><h2>Blocked</h2><span className="muted small">{data.blocked.length}</span></summary>
          <PagedList items={data.blocked} per={PER.rows} param="bpage" keyOf={(u) => u.name} label="Blocked pages" className="tight" render={(u) => (
            <Row u={u}>
              <Act action="unblock" name={u.name}>Unblock</Act>
            </Row>
          )} />
        </details>
      )}

      {data && data.ignored?.length > 0 && (
        <details className="panel fr-panel fr-blocked fr-ignored">
          <summary><h2>Muted</h2><span className="muted small">{data.ignored.length}</span></summary>
          <PagedList items={data.ignored} per={PER.rows} param="mpage" keyOf={(u) => u.name} label="Muted pages" className="tight" render={(u) => (
            <Row u={u}>
              <Act action="unignore" name={u.name}>Unmute</Act>
            </Row>
          )} />
        </details>
      )}

      <HornMutedList />
    </div>
  );
}

/* horns you muted (lib/hornMute.ts: kept in this browser), each with Unmute horn */
function HornMutedList() {
  useHornMutes();
  const names = [...hornMutedNames()].reverse();
  if (!names.length) return null;
  return (
    <details className="panel fr-panel fr-blocked fr-horns" data-testid="fr-horns">
      <summary><h2>{tr('common.hornMute.list')}</h2><span className="muted small">{names.length}</span></summary>
      <PagedList items={names} per={PER.rows} param="hpage" keyOf={(n) => n} label={tr('common.hornMute.list')} className="tight" render={(n) => (
        <div className="fr-row">
          <div className="fr-who">
            <Link to={`/u/${encodeURIComponent(n)}`} className="fr-name"><b>{n}</b></Link>
          </div>
          <div className="fr-actions">
            <button type="button" className="btn sm ghost" data-testid="fr-horn-unmute" onClick={() => setHornMuted({ user: n }, false)}>{tr('common.hornMute.unmute')}</button>
          </div>
        </div>
      )} />
    </details>
  );
}

function Row({ u, sub, extra, children }: { u: SocialUser; sub?: React.ReactNode; extra?: React.ReactNode; children?: React.ReactNode }) {
  return (
    <div className="fr-row">
      <Avatar u={u} />
      <div className="fr-who">
        <Link to={`/u/${encodeURIComponent(u.name)}`} className="fr-name">
          {u.plus && <PlusMark />}
          <b>{shown(u)}</b>
          <span className="lvl-chip">{u.level}°</span>
        </Link>
        <span className="fr-sub">
          {u.displayName && <span className="muted small">@{u.name}</span>}
          {sub}
        </span>
        {extra}
      </div>
      <div className="fr-actions">{children}</div>
    </div>
  );
}

/* a friend action button; errors show beside the row's buttons */
function Act({ action, name, primary, children, confirmText }: { action: FriendAction; name: string; primary?: boolean; children: React.ReactNode; confirmText?: string }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  return (
    <>
      {err && <span className="form-err fr-err">{err}</span>}
      <button
        className={`btn sm${primary ? ' primary' : ' ghost'}`}
        disabled={busy}
        onClick={async () => {
          if (confirmText && !(await confirmUi(confirmText))) return;
          setBusy(true);
          setErr('');
          try {
            await friendAction(action, name);
          } catch (e) {
            setErr((e as Error).message);
            setBusy(false);
          }
        }}
      >
        {children}
      </button>
    </>
  );
}

function FriendRow({ f, canInvite }: { f: Friend; canInvite: boolean }) {
  const [menu, setMenu] = useState(false);
  const [invited, setInvited] = useState('');
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!menu) return;
    const close = (e: PointerEvent) => !box.current?.contains(e.target as Node) && setMenu(false);
    window.addEventListener('pointerdown', close);
    return () => window.removeEventListener('pointerdown', close);
  }, [menu]);
  const p = f.presence;
  const join = p.state === 'game' ? presenceJoin(p) : null;
  const watch = p.state === 'game' ? presenceWatch(p) : null;
  const invite = async () => {
    try {
      await api(`/messages/${encodeURIComponent(f.name)}`, { method: 'POST', body: { invite: true } });
      setInvited('Invited');
    } catch (e) {
      setInvited((e as Error).message);
    }
  };
  return (
    <Row u={f} sub={<><PresenceLine p={p} lastOn={f.lastOn} tip={lastGameTip(f.lastGame)} /></>}>
      {invited && <span className={invited === 'Invited' ? 'muted small' : 'form-err fr-err'}>{invited}</span>}
      {join && <Link to={join} className="btn sm primary">Join</Link>}
      {watch && <Link to={watch} className="btn sm ghost">Spectate</Link>}
      {canInvite && !join && invited !== 'Invited' && <button className="btn sm ghost" onClick={invite}>Invite</button>}
      <button className="btn sm ghost fr-msg" onClick={() => messageUser(f.name)} aria-label={`Message ${shown(f)}`}>
        <IconMessage size={15} />
        <span className="fr-msg-label">Message</span>
        {f.unread > 0 && <span className="count-badge">{f.unread}</span>}
      </button>
      <CallButton name={f.name} label={shown(f)} className="btn sm ghost fr-msg call-row-btn" />
      <div className="fr-more" ref={box}>
        <button className="btn sm ghost fr-more-btn" onClick={() => setMenu((m) => !m)} aria-label="More" aria-expanded={menu}>⋯</button>
        {menu && (
          <div className="nav-menu fr-menu" role="menu">
            { }
            
            <button role="menuitem" onClick={async () => { setMenu(false); if (await confirmUi(`Remove ${shown(f)} from friends?`, { ok: 'Remove', danger: true })) await friendAction('remove', f.name).catch(() => {}); }}>Remove friend</button>
            <button role="menuitem" className="danger" onClick={async () => { setMenu(false); if (await confirmUi(`Block ${shown(f)}? They can’t message you or send requests.`, { ok: 'Block', danger: true })) await friendAction('block', f.name).catch(() => {}); }}>Block</button>
          </div>
        )}
      </div>
    </Row>
  );
}

function Search() {
  const [q, setQ] = useState('');
  const [res, setRes] = useState<(SocialUser & { relation: Relation })[] | null>(null);
  const [info, setInfo] = useState<PageInfo | null>(null);
  const [err, setErr] = useState('');
  const friends = useFriends();
  const term = q.trim();
  /* numbered pages of matches from the server (?qpage=, 20 a page) */
  const [page, setPage] = usePage({ param: 'qpage', reset: term.length < 2 ? '' : term });
  useEffect(() => {
    if (term.length < 2) {
      setRes(null);
      return;
    }
    let live = true;
    const t = setTimeout(() => {
      api<{ users: (SocialUser & { relation: Relation })[]; total: number; page: number; per: number }>(`/users/search?q=${encodeURIComponent(term)}&page=${page}`)
        .then((r) => live && (setRes(r.users), setInfo(pageOf(r.total ?? r.users.length, r.page ?? 1, r.per ?? (r.users.length || 1))), setErr('')))
        .catch((e) => live && setErr(e.message));
    }, 250);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [term, page]);
  return (
    <section className="panel fr-panel fr-search">
      <div className="search-box fr-search-box">
        <IconSearch size={17} />
        <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find players" aria-label="Find players" maxLength={20} />
      </div>
      {err && <p className="form-err">{err}</p>}
      {res && (res.length === 0 ? (
        <p className="fr-empty muted">No players match “{q.trim()}”.</p>
      ) : (
        <div className="fr-results">
          {res.map((u) => (
            <Row key={u.name} u={u}>
              {/* the button reads the live friends list once loaded, so it follows what you do here */}
              {friends ? <FriendButton name={u.name} /> : null}
            </Row>
          ))}
          {info && <Pager info={info} onPage={setPage} label="Search pages" className="tight" testId="fr-search-pager" />}
        </div>
      ))}
    </section>
  );
}

/* Friend codes (server/privacy.ts): yours to share, and someone's to add. The only way to friend an account under 13. */
function FriendCode() {
  const [mine, setMine] = useState('');
  const [code, setCode] = useState('');
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => void api<{ code: string }>('/friends/code').then((r) => setMine(r.code)).catch(() => {}), []);
  return (
    <section className="panel fr-panel" data-testid="friend-code">
      <div className="fr-panel-head"><h2>Friend code</h2></div>
      <div className="friend-code">
        {mine && <span className="code" data-testid="my-code">{mine}</span>}
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            setBusy(true);
            setMsg('');
            try {
              const r = await api<{ relation?: Relation }>('/friends/request', { method: 'POST', body: { code } });
              await loadFriends();
              setCode('');
              setMsg(r.relation === 'friend' ? 'Friends now.' : 'Request sent.');
            } catch (err) {
              setMsg((err as Error).message);
            }
            setBusy(false);
          }}
        >
          <input value={code} onChange={(e) => setCode(e.target.value)} placeholder="Their code" aria-label="Their friend code" maxLength={12} />
          <button className="btn sm" disabled={busy || code.trim().length < 8}>Add</button>
        </form>
        {msg && <span className="muted small">{msg}</span>}
      </div>
    </section>
  );
}
