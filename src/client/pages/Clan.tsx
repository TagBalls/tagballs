import { useEffect, useState } from 'react';
import { useMe } from '../lib/me';
import { clanAct, clanMembers, getClan, reportClan, staffClan } from '../lib/clans';
import { Link } from '../ui/bits';
import { PlayerAvatar } from '../ui/avatar';
import { PresenceLine } from '../ui/socialBits';
import { Pager } from '../ui/pager';
import { pageOf } from '../../shared/paging';
import { CLAN_TEAMS_MAX, MEMBERS_PER, clanHref, mayDo, type ClanMember, type ClanView } from '../../shared/clans';
import { navigate } from '../lib/router';
import { usePageMissing } from '../lib/seo';
import './clans.css';

const n = (x: number) => x.toLocaleString('en-US');
const shown = (u: { name: string; displayName?: string | null }) => u.displayName || u.name;
const since = (ms: number) => new Date(ms).toLocaleDateString('en-US', { month: 'short', year: 'numeric' });
type Confirm = { kind: 'owner' | 'remove'; name: string } | { kind: 'leave' | 'disband' } | null;

/* no clan at this address: the page says so and its head says not found and noindex (the Worker answered 404) */
function Gone() {
  usePageMissing();
  return <div className="page clan-page"><div className="panel clan-empty" data-testid="clan-gone"><span>No clan here.</span><Link to="/clans" className="btn sm">All clans</Link></div></div>;
}

export default function Clan({ slug }: { slug: string }) {
  const me = useMe();
  const [c, setC] = useState<ClanView | null | undefined>(undefined);
  const [err, setErr] = useState('');
  const [note, setNote] = useState('');
  const [tries, setTries] = useState(0);
  const [page, setPage] = useState(1);
  const [rows, setRows] = useState<ClanMember[] | null>(null);
  const [confirm, setConfirm] = useState<Confirm>(null);
  const code = new URLSearchParams(location.search).get('join');
  useEffect(() => {
    let alive = true;
    setErr('');
    getClan(slug).then((v) => {
      if (!alive) return;
      setC(v);
      /* an old name (held 90 days) or another spelling: the address follows the clan's name now */
      const want = clanHref(v.name);
      if (decodeURIComponent(location.pathname) !== decodeURIComponent(want)) history.replaceState(history.state, '', want + location.search);
    }, (e) => alive && ((e as { status?: number }).status === 404 ? setC(null) : setErr((e as Error).message)));
    return () => void (alive = false);
  }, [slug, tries, me?.id]);
  useEffect(() => {
    if (!c) return;
    if (page === 1) return setRows(c.roster);
    let alive = true;
    clanMembers(c.id, page).then((p) => alive && setRows(p.rows), () => {});
    return () => void (alive = false);
  }, [c, page]);
  const run = async (action: string, body: Record<string, unknown> = {}) => {
    if (!c) return;
    setNote('');
    try {
      const v = await clanAct(c.id, action, body);
      setConfirm(null);
      /* disbanded (or the last one out): back to the list */
      if (!v) return navigate('/clans');
      setC(v);
      if (code && v.you) history.replaceState(history.state, '', clanHref(v.name));
    } catch (e) {
      setNote((e as Error).message);
    }
  };
  if (err) return <div className="page clan-page"><div className="panel clan-empty" data-testid="clan-error"><span>This clan didn’t load.</span><button type="button" className="btn sm" onClick={() => setTries((x) => x + 1)}>Try again</button></div></div>;
  if (c === null) return <Gone />;
  if (!c) return <div className="page clan-page" aria-busy="true"><div className="clan-top page-head"><h1><span className="clan-skel skel" /></h1></div><div className="clan-row skel" /><div className="clan-row skel" /></div>;

  const role = c.you?.role ?? null;
  const officer = mayDo(role, 'answer');
  const owner = role === 'owner';
  const meta = [`${n(c.members)} ${c.members === 1 ? 'member' : 'members'}`, c.online ? `${n(c.online)} on now` : '', c.active ? `${n(c.active)} played this week` : '', c.teams ? `${c.teams} ${c.teams === 1 ? 'team' : 'teams'}` : '', c.mode === 'invite' ? 'invite only' : '', `since ${since(c.created)}`].filter(Boolean).join(' · ');
  const door = (() => {
    if (!me) return <Link to="/account" className="btn sm primary">Sign in to join</Link>;
    if (code && !c.you && (c.door === 'ask' || c.door === 'closed' || c.door === 'asked' || c.door === 'invited')) return <button type="button" className="btn sm primary" onClick={() => run('join', { code })} data-testid="clan-join">Join</button>;
    switch (c.door) {
      case 'ask': return <button type="button" className="btn sm primary" onClick={() => run('join')} data-testid="clan-ask">Ask to join</button>;
      case 'asked': return <button type="button" className="btn sm" onClick={() => run('cancel')} data-testid="clan-cancel">Asked · take back</button>;
      case 'invited': return <><button type="button" className="btn sm primary" onClick={() => run('reply', { accept: true })} data-testid="clan-accept">Join</button><button type="button" className="btn sm ghost" onClick={() => run('reply', { accept: false })}>No thanks</button></>;
      case 'full': return <span className="muted small">Full</span>;
      case 'closed': return <span className="muted small">Invite only</span>;
      case 'elsewhere': return <span className="muted small">You are in another clan</span>;
      case 'cooldown': return <span className="muted small">You can’t join yet</span>;
      default: return null;
    }
  })();
  const per = pageOf(c.rosterTotal, page, MEMBERS_PER);
  return (
    <div className="page clan-page" data-testid="clan-page">
      <div className="clan-top page-head">
        <h1><span className="clan-tagb clan-h-tag">[{c.tag}]</span> <span data-testid="clan-name">{c.name}</span></h1>
        <div className="clan-door">{door}</div>
      </div>
      <p className="muted small clan-meta" data-testid="clan-meta">{meta}</p>
      {c.about && <p className="clan-about">{c.about}</p>}
      {note && <p className="clan-err" role="alert" data-testid="clan-note">{note}</p>}

      <section className="panel clan-sec" data-testid="clan-members">
        <h2>Members</h2>
        {confirm && (confirm.kind === 'owner' || confirm.kind === 'remove') && (
          <div className="clan-confirm" data-testid="clan-confirm">
            <span>{confirm.kind === 'owner' ? `Hand the clan to ${confirm.name}? You become an officer.` : `Remove ${confirm.name}? They can’t come back for 7 days.`}</span>
            <button type="button" className="btn sm danger" onClick={() => run(confirm.kind, confirm.kind === 'owner' ? { name: confirm.name, confirm: true } : { name: confirm.name })} data-testid="clan-confirm-yes">{confirm.kind === 'owner' ? 'Hand over' : 'Remove'}</button>
            <button type="button" className="btn sm ghost" onClick={() => setConfirm(null)}>Cancel</button>
          </div>
        )}
        <ul className="clan-members">
          {(rows ?? c.roster).map((u) => (
            <li key={u.name} className="clan-mem" data-testid="clan-member">
              <Link to={`/u/${encodeURIComponent(u.name)}`} className="clan-mem-who">
                <PlayerAvatar name={u.name} av={u.av} flair={u.flair} size={28} />
                <span className="clan-mem-t"><b>{shown(u)}</b>{u.presence && <PresenceLine p={u.presence} />}</span>
              </Link>
              {u.role !== 'member' && <span className="clan-role" data-testid="clan-role">{u.role === 'owner' ? 'Owner' : 'Officer'}</span>}
              {u.name !== me?.name && u.role !== 'owner' && (owner || (officer && u.role === 'member')) && (
                <span className="clan-mem-do">
                  {owner && <button type="button" className="btn xs ghost" onClick={() => run('role', { name: u.name, role: u.role === 'officer' ? 'member' : 'officer' })} data-testid="clan-promote">{u.role === 'officer' ? 'Make member' : 'Make officer'}</button>}
                  {owner && <button type="button" className="btn xs ghost" onClick={() => setConfirm({ kind: 'owner', name: u.name })} data-testid="clan-handover">Hand over</button>}
                  <button type="button" className="btn xs ghost danger" onClick={() => setConfirm({ kind: 'remove', name: u.name })} data-testid="clan-remove">Remove</button>
                </span>
              )}
            </li>
          ))}
        </ul>
        {c.rosterTotal > MEMBERS_PER && <Pager info={per} onPage={setPage} className="clan-pager" />}
      </section>

      <Teams c={c} run={run} canTakeOut={mayDo(role, 'teams')} />
      {officer && <Asks c={c} run={run} />}
      {officer && <Invite c={c} run={run} />}
      {owner && <Settings c={c} run={run} />}

      <div className="clan-foot">
        {c.you && !owner && (confirm?.kind === 'leave'
          ? <span className="clan-confirm"><span>Leave {c.name}? You can join another clan in 12 hours.</span><button type="button" className="btn sm danger" onClick={() => run('leave')} data-testid="clan-leave-yes">Leave</button><button type="button" className="btn sm ghost" onClick={() => setConfirm(null)}>Cancel</button></span>
          : <button type="button" className="btn sm ghost" onClick={() => setConfirm({ kind: 'leave' })} data-testid="clan-leave">Leave clan</button>)}
        {owner && c.members === 1 && <button type="button" className="btn sm ghost" onClick={() => run('leave')} data-testid="clan-leave">Leave and close the clan</button>}
        {me && !owner && <Report id={c.id} />}
      </div>
      {c.staff && <Staff c={c} onDone={(v) => (v ? setC(v) : navigate('/clans'))} />}
    </div>
  );
}

type Run = (action: string, body?: Record<string, unknown>) => Promise<void>;

function Teams({ c, run, canTakeOut }: { c: ClanView; run: Run; canTakeOut: boolean }) {
  const [pick, setPick] = useState('');
  if (!c.teamsList.length && !c.attachable?.length) return null;
  return (
    <section className="panel clan-sec" data-testid="clan-teams">
      <h2>Teams</h2>
      {c.teamsList.length ? (
        <ul className="clan-teams">
          {c.teamsList.map((t) => (
            <li key={t.id} className="clan-team" data-testid="clan-team">
              <span className="clan-team-dot" style={{ background: t.color }} aria-hidden />
              <Link to={`/team/${encodeURIComponent(t.tag)}`}><b>[{t.tag}]</b> {t.name}</Link>
              <span className="muted small">{t.rating} rating · {t.members} {t.members === 1 ? 'player' : 'players'}</span>
              {canTakeOut && <button type="button" className="btn xs ghost" onClick={() => run('unteam', { team: t.id })} data-testid="clan-unteam">Take out</button>}
            </li>
          ))}
        </ul>
      ) : null}
      {!!c.attachable?.length && c.teamsList.length < CLAN_TEAMS_MAX && (
        <div className="clan-row-form">
          <select value={pick} onChange={(e) => setPick(e.target.value)} aria-label="Your team" data-testid="clan-team-pick">
            <option value="">Your team</option>
            {c.attachable.map((t) => <option key={t.id} value={t.id}>[{t.tag}] {t.name}</option>)}
          </select>
          <button type="button" className="btn sm" disabled={!pick} onClick={() => run('team', { team: Number(pick) })} data-testid="clan-team-add">Put in clan</button>
        </div>
      )}
    </section>
  );
}

function Asks({ c, run }: { c: ClanView; run: Run }) {
  if (!c.requests?.length) return null;
  return (
    <section className="panel clan-sec" data-testid="clan-asks">
      <h2>Asks <span className="muted small">{c.requests.length}</span></h2>
      <ul className="clan-members">
        {c.requests.map((u) => (
          <li key={u.name} className="clan-mem" data-testid="clan-ask-row">
            <Link to={`/u/${encodeURIComponent(u.name)}`} className="clan-mem-who"><PlayerAvatar name={u.name} av={u.av} flair={u.flair} size={28} /><b>{shown(u)}</b></Link>
            <span className="clan-mem-do">
              <button type="button" className="btn xs primary" onClick={() => run('answer', { name: u.name, accept: true })} data-testid="clan-ask-yes">Let in</button>
              <button type="button" className="btn xs ghost" onClick={() => run('answer', { name: u.name, accept: false })}>Turn down</button>
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

function Invite({ c, run }: { c: ClanView; run: Run }) {
  const [name, setName] = useState('');
  const [copied, setCopied] = useState(false);
  const full = c.link ? `${location.origin}${c.link}` : '';
  return (
    <section className="panel clan-sec" data-testid="clan-invite">
      <h2>Invite</h2>
      <form className="clan-row-form" onSubmit={(e) => (e.preventDefault(), void run('invite', { name: name.trim() }).then(() => setName('')))}>
        <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Friend’s name" aria-label="Friend’s name" maxLength={24} data-testid="clan-invite-name" />
        <button type="submit" className="btn sm" disabled={!name.trim()} data-testid="clan-invite-go">Invite</button>
      </form>
      {full && (
        <div className="clan-row-form">
          <input readOnly value={full} aria-label="Invite link" data-testid="clan-link" onFocus={(e) => e.target.select()} />
          <button type="button" className="btn sm" onClick={() => void navigator.clipboard?.writeText(full).then(() => setCopied(true), () => {})}>{copied ? 'Copied' : 'Copy'}</button>
          <button type="button" className="btn sm ghost" onClick={() => run('link')} data-testid="clan-newlink">New link</button>
        </div>
      )}
      {!!c.invites?.length && (
        <p className="muted small">Invited: {c.invites.map((u, i) => <span key={u.name}>{i ? ', ' : ''}{shown(u)} <button type="button" className="linkish" onClick={() => run('uninvite', { name: u.name })}>take back</button></span>)}</p>
      )}
    </section>
  );
}

function Settings({ c, run }: { c: ClanView; run: Run }) {
  const [name, setName] = useState(c.name);
  const [tag, setTag] = useState(c.tag);
  const [about, setAbout] = useState(c.about);
  const [mode, setMode] = useState(c.mode);
  const [sure, setSure] = useState(false);
  const [typed, setTyped] = useState('');
  return (
    <section className="panel clan-sec" data-testid="clan-settings">
      <h2>Settings</h2>
      <form className="clan-form" onSubmit={(e) => (e.preventDefault(), void run('edit', { ...(name !== c.name ? { name } : {}), ...(tag !== c.tag ? { tag } : {}), about, mode }))}>
        <label>Name<input value={name} onChange={(e) => setName(e.target.value)} maxLength={24} /></label>
        <label className="clan-form-tag">Tag<input value={tag} onChange={(e) => setTag(e.target.value.toUpperCase())} maxLength={5} /></label>
        <label className="clan-form-wide">About<input value={about} onChange={(e) => setAbout(e.target.value)} maxLength={140} /></label>
        <label>Joining<select value={mode} onChange={(e) => setMode(e.target.value as 'ask' | 'invite')}><option value="ask">Ask to join</option><option value="invite">Invite only</option></select></label>
        <div className="clan-form-go">
          <button type="submit" className="btn sm">Save</button>
          {c.renameAt && c.renameAt > Date.now() && <span className="muted small">Name and tag again after {new Date(c.renameAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}</span>}
        </div>
      </form>
      {sure ? (
        <div className="clan-confirm" data-testid="clan-disband-confirm">
          <span>Type {c.tag} to disband {c.name}. All {n(c.members)} members leave.</span>
          <input value={typed} onChange={(e) => setTyped(e.target.value.toUpperCase())} maxLength={5} aria-label="Tag" data-testid="clan-disband-tag" />
          <button type="button" className="btn sm danger" disabled={typed !== c.tag} onClick={() => run('disband', { confirm: typed })} data-testid="clan-disband-yes">Disband</button>
          <button type="button" className="btn sm ghost" onClick={() => (setSure(false), setTyped(''))}>Cancel</button>
        </div>
      ) : (
        <button type="button" className="btn sm ghost danger" onClick={() => setSure(true)} data-testid="clan-disband">Disband clan</button>
      )}
    </section>
  );
}

function Report({ id }: { id: number }) {
  const [open, setOpen] = useState(false);
  const [why, setWhy] = useState('');
  const [done, setDone] = useState(false);
  if (done) return <span className="muted small">Reported</span>;
  if (!open) return <button type="button" className="btn sm ghost" onClick={() => setOpen(true)} data-testid="clan-report">Report</button>;
  return (
    <form className="clan-row-form" onSubmit={(e) => (e.preventDefault(), void reportClan(id, why).then(() => setDone(true), () => setDone(true)))}>
      <input value={why} onChange={(e) => setWhy(e.target.value)} placeholder="What’s wrong" aria-label="What’s wrong" maxLength={200} />
      <button type="submit" className="btn sm">Send</button>
      <button type="button" className="btn sm ghost" onClick={() => setOpen(false)}>Cancel</button>
    </form>
  );
}

/* moderators: rename, disband (each in the staff log) */
function Staff({ c, onDone }: { c: ClanView; onDone: (v: ClanView | null) => void }) {
  const [name, setName] = useState(c.name);
  const [tag, setTag] = useState(c.tag);
  const [reason, setReason] = useState('');
  const [sure, setSure] = useState(false);
  const [err, setErr] = useState('');
  const go = (body: Record<string, unknown>) => staffClan(c.id, { ...body, reason }).then((r) => onDone(r.clan), (e) => setErr((e as Error).message));
  return (
    <section className="panel clan-sec clan-staff" data-testid="clan-staff">
      <h2>Staff</h2>
      <div className="clan-row-form">
        <input value={name} onChange={(e) => setName(e.target.value)} aria-label="Name" maxLength={24} />
        <input value={tag} onChange={(e) => setTag(e.target.value.toUpperCase())} aria-label="Tag" maxLength={5} className="clan-in-tag" />
        <input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Reason" aria-label="Reason" maxLength={200} />
        <button type="button" className="btn sm" onClick={() => void go({ action: 'rename', name, tag })}>Rename</button>
        {sure ? <button type="button" className="btn sm danger" onClick={() => void go({ action: 'disband' })}>Disband for good</button> : <button type="button" className="btn sm ghost danger" onClick={() => setSure(true)}>Disband</button>}
      </div>
      {err && <p className="clan-err" role="alert">{err}</p>}
    </section>
  );
}
