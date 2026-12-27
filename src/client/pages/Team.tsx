/* /team/<tag>: a team's name, tag and color, its rating and tier, its roster (captains, starters, subs) with who's
   online, its scrim record and recent matches, open challenges and a scrim that's on. Captains invite, set roles and
   slots, kick and challenge from here. Tabs: Team, Chat (members only, ui/teamChat.tsx) and History (every scrim and
   the totals). Someone outside the team can write to its captains (a bell notice). Server: src/server/teams.ts. */
import { useEffect, useRef, useState } from 'react';
import { api } from '../lib/api';
import { useMe } from '../lib/me';
import { navigate } from '../lib/router';
import { Link } from '../ui/bits';
import { Pager, usePaged } from '../ui/pager';
import { IconUsers } from '../ui/icons';
import { PlusMark } from '../ui/storebits';
import { Avatar, PresenceLine, shown } from '../ui/social';
import { ChallengeForm, TeamInvite, TeamTag, loadMyTeams, useMyTeams } from '../ui/teams';
import { TeamChat } from '../ui/teamChat';
import { PageTabs, usePageTab } from '../ui/pageTabs';
import { TierBadge } from '../ui/ratedBadge';
import { QUEUE_LABEL } from '../../shared/maps';
import { TEAM_PLACEMENT, TIERS } from '../../shared/ranks';
import { agoText } from '../../shared/social';
import { TEAM_MAX, TEAM_NOTE_MAX, type ScrimView, type TeamCupRow, type TeamHistory, type TeamHistoryRow, type TeamMemberView, type TeamRank, type TeamView } from '../../shared/teams';
import { confirmUi } from '../ui/confirmUi';

/* teams seen this visit (per account, as the view differs for members), shown at once on the way back while they refresh */
const seenTeams = new Map<string, TeamView>();

export default function Team({ tag }: { tag: string }) {
  const me = useMe();
  const mine = useMyTeams();
  const seenKey = `${me?.id ?? 0}:${tag.toLowerCase()}`;
  const [team, setTeamRaw] = useState<TeamView | null | undefined>(() => seenTeams.get(seenKey));
  const setTeam = (t: TeamView | null | undefined) => {
    if (t) seenTeams.set(seenKey, t);
    setTeamRaw(t);
  };
  const [err, setErr] = useState('');
  const [challenging, setChallenging] = useState(false);
  const [writing, setWriting] = useState(false);
  const [tabRaw, setTab] = usePageTab(['team', 'chat', 'history'] as const);
  const load = async () => {
    try {
      setTeam((await api<{ team: TeamView }>(`/teams/${encodeURIComponent(tag)}`)).team);
    } catch {
      setTeam(null);
    }
  };
  useEffect(() => {
    void load();
    const t = setInterval(() => !document.hidden && void load(), 15_000);
    return () => clearInterval(t);
  }, [tag, me?.id]);
  /* the address shows the tag as the team wrote it */
  useEffect(() => {
    if (team && team.tag !== tag) history.replaceState(null, '', `/team/${team.tag}${location.search}`);
  }, [team?.tag]);

  if (team === undefined) return <div className="page narrow"><div className="skel" style={{ height: 420 }} /></div>;
  if (team === null) {
    return (
      <div className="page narrow center-page">
        <div className="panel empty" style={{ width: '100%', maxWidth: 460 }}>
          <span className="empty-ico"><IconUsers size={26} /></span>
          <h3>No team with that tag</h3>
          <Link to="/teams" className="btn sm">Your teams</Link>
        </div>
      </div>
    );
  }

  const act = async (path: string, body?: Record<string, unknown>) => {
    setErr('');
    try {
      const r = await api<{ team?: TeamView; join?: string; disbanded?: boolean }>(path, { method: 'POST', body: body ?? {} });
      if (r.team) setTeam(r.team);
      return r;
    } catch (e) {
      setErr((e as Error).message);
      return null;
    }
  };
  const you = team.you;
  const captain = you?.role === 'captain' || you?.role === 'co';
  /* chat is for members */
  const tab = tabRaw === 'chat' && !you ? 'team' : tabRaw;
  const tabs = [
    { id: 'team' as const, label: 'Team' },
    ...(you ? [{ id: 'chat' as const, label: 'Chat', count: tab === 'chat' ? 0 : team.unread }] : []),
    { id: 'history' as const, label: 'History' },
  ];
  /* other teams you captain: they can challenge this one */
  const asOthers = (mine?.teams ?? []).filter((t) => (t.role === 'captain' || t.role === 'co') && t.tag !== team.tag);
  const color = { '--tc': team.color } as React.CSSProperties;
  const captains = team.roster.filter((m) => m.role !== 'member');
  const starters = team.roster.filter((m) => m.role === 'member' && m.slot === 'starter');
  const subs = team.roster.filter((m) => m.role === 'member' && m.slot === 'sub');
  const leave = async () => {
    if (!(await confirmUi(team.roster.length === 1 ? `Leave and disband ${team.tag}?` : `Leave ${team.tag}?`, { ok: 'Leave', danger: true }))) return;
    const r = await act(`/teams/${team.tag}/leave`);
    if (r) {
      void loadMyTeams().catch(() => {});
      if (r.disbanded) navigate('/teams');
      else void load();
    }
  };

  return (
    <div className="page narrow tm-page" style={color}>
      <section className="panel tm-hero">
        <TeamTag t={team} big />
        <div className="tm-hero-text">
          <span className="eyebrow">Team</span>
          <h1>{team.name}</h1>
          <RankLine rank={team.rank} />
          <span className="tm-hero-stats">
            <span><b>{team.wins}</b> won</span>
            <span><b>{team.losses}</b> lost</span>
            {team.draws > 0 && <span><b>{team.draws}</b> drawn</span>}
            <span className="muted">{team.roster.length}/{TEAM_MAX} players</span>
          </span>
        </div>
        <div className="tm-hero-actions">
          {team.invited && !you && (
            <>
              <button className="btn sm primary" onClick={async () => { if (await act(`/teams/${team.tag}/answer`, { accept: true })) void loadMyTeams().catch(() => {}); }}>Join team</button>
              <button className="btn sm ghost" onClick={async () => { await act(`/teams/${team.tag}/answer`, { accept: false }); void loadMyTeams().catch(() => {}); }}>Decline</button>
            </>
          )}
          {captain && <TeamInvite team={team} onChange={setTeam} />}
          {(captain || asOthers.length > 0) && !challenging && (
            <button className="btn sm primary" onClick={() => setChallenging(true)}>Challenge</button>
          )}
          {me && !you && !team.invited && !writing && <button className="btn sm" onClick={() => setWriting(true)}>Message captains</button>}
          {you && <button className="btn sm ghost" onClick={leave}>Leave</button>}
        </div>
      </section>

      {err && <p className="form-err tm-err">{err}</p>}

      {writing && <WriteCaptains tag={team.tag} onClose={() => setWriting(false)} />}

      <PageTabs tabs={tabs} tab={tab} onTab={(t) => { setTab(t); if (t !== 'chat') void load(); }} label="Team sections" />

      {tab === 'chat' && <TeamChat tag={team.tag} />}
      {tab === 'history' && <History tag={team.tag} />}
      {tab === 'team' && (
        <>
          {challenging && (
            <section className="panel tm-panel">
              <div className="fr-panel-head"><h2>Challenge</h2></div>
              <ChallengeForm
                from={captain ? [team] : asOthers}
                vs={captain ? undefined : team.tag}
                onDone={(t) => {
                  setChallenging(false);
                  if (t) {
                    if (t.tag === team.tag) setTeam(t);
                    else void load();
                  }
                }}
              />
            </section>
          )}

          {team.open.length > 0 && (
            <section className="panel tm-panel">
              <div className="fr-panel-head"><h2>Scrims</h2></div>
              {team.open.map((s) => <OpenScrim key={s.id} s={s} captain={captain} member={!!you} act={act} />)}
            </section>
          )}

          <section className="panel tm-panel">
            <div className="fr-panel-head"><h2>Roster</h2></div>
            <Group title="Captains" list={captains} team={team} act={act} />
            <Group title="Starters" list={starters} team={team} act={act} />
            <Group title="Subs" list={subs} team={team} act={act} />
            {captain && (team.pending?.length ?? 0) > 0 && (
              <>
                <h3 className="tm-group-h">Invited</h3>
                {team.pending!.map((u) => (
                  <div key={u.name} className="fr-row tm-member">
                    <Avatar u={u} />
                    <div className="fr-who">
                      <Link to={`/u/${encodeURIComponent(u.name)}`} className="fr-name"><b>{shown(u)}</b></Link>
                      <span className="fr-sub muted small">Waiting for an answer</span>
                    </div>
                    <button className="btn sm ghost" onClick={() => act(`/teams/${team.tag}/uninvite`, { name: u.name })}>Cancel</button>
                  </div>
                ))}
              </>
            )}
          </section>

          <section className="panel tm-panel">
            <div className="fr-panel-head">
              <h2>Recent matches</h2>
              {team.recent.length > 0 && <button className="btn sm ghost tm-see-all" onClick={() => setTab('history')}>See all</button>}
            </div>
            {team.recent.length === 0 ? <p className="fr-empty muted">No scrims yet.</p> : team.recent.map((s) => <Match key={s.id} s={s} />)}
          </section>
        </>
      )}
    </div>
  );
}

const tierName = (id: string | null) => TIERS.find((t) => t.id === id)?.name ?? 'Unranked';

/* "Gold · 1042 · #3" or "Unranked · 3 of 5 placement scrims" */
function RankLine({ rank }: { rank: TeamRank }) {
  return (
    <span className={`rank-line tm-rank${rank.tier ? ` t-${rank.tier}` : ' none'}`}>
      <TierBadge tier={rank.tier} size={20} />
      <b className="rank-tier">{tierName(rank.tier)}</b>
      {rank.tier ? (
        <>
          <span className="rank-num">{rank.rating}</span>
          {rank.rank && <Link to="/leaders?board=teams" className="rank-place" title="Place on the Teams board">#{rank.rank}</Link>}
        </>
      ) : (
        <span className="rank-num muted">{Math.min(rank.rated, TEAM_PLACEMENT)} of {TEAM_PLACEMENT} placement scrims</span>
      )}
    </span>
  );
}

/* someone outside the team: a short note to its captains, in their bell */
function WriteCaptains({ tag, onClose }: { tag: string; onClose: () => void }) {
  const [text, setText] = useState('');
  const [err, setErr] = useState('');
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const send = async () => {
    const t = text.trim();
    if (!t || busy) return;
    setBusy(true);
    setErr('');
    try {
      await api(`/teams/${tag}/message`, { method: 'POST', body: { text: t } });
      setSent(true);
      setText('');
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="panel tm-panel tm-write">
      <div className="fr-panel-head"><h2>Message the captains</h2></div>
      {sent ? (
        <div className="tm-write-done">
          <span>Sent to the captains.</span>
          <button className="btn sm ghost" onClick={onClose}>Close</button>
        </div>
      ) : (
        <form className="tm-write-form" onSubmit={(e) => { e.preventDefault(); void send(); }}>
          <input value={text} maxLength={TEAM_NOTE_MAX} onChange={(e) => setText(e.target.value)} placeholder="Scrim this weekend?" aria-label="Message to the captains" autoFocus />
          <button className="btn sm primary" disabled={!text.trim() || busy}>Send</button>
          <button type="button" className="btn sm ghost" onClick={onClose}>Cancel</button>
        </form>
      )}
      {err && <p className="form-err tm-err">{err}</p>}
    </section>
  );
}

/* ---------- History ---------- */

const day = (t: number) => {
  const d = new Date(t);
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', ...(d.getFullYear() !== new Date().getFullYear() ? { year: 'numeric' } : {}) });
};

function History({ tag }: { tag: string }) {
  const [h, setH] = useState<TeamHistory | null | undefined>(undefined);
  useEffect(() => {
    let live = true;
    api<TeamHistory>(`/teams/${encodeURIComponent(tag)}/history`).then((r) => live && setH(r)).catch(() => live && setH(null));
    return () => {
      live = false;
    };
  }, [tag]);
  const cupsTop = useRef<HTMLElement>(null);
  const scrimsTop = useRef<HTMLElement>(null);
  const cups = usePaged(h?.cups, 20, { param: 'cpage', anchor: cupsTop });
  const scrims = usePaged(h?.rows, 25, { param: 'spage', anchor: scrimsTop });
  if (h === undefined) return <div className="skel" style={{ height: 320 }} />;
  if (h === null) return <p className="form-err">Couldn’t load the history.</p>;
  const t = h.totals;
  const streak = t.streak ? `${t.streak.result === 'won' ? 'W' : 'L'}${t.streak.n}` : '–';
  return (
    <>
      <div className="tm-totals">
        <Total label="Won" v={t.wins} />
        <Total label="Lost" v={t.losses} />
        {t.draws > 0 && <Total label="Drawn" v={t.draws} />}
        <Total label="Win rate" v={t.winRate === null ? '–' : `${t.winRate}%`} />
        <Total label="Streak" v={streak} tone={t.streak?.result} />
        <Total label="Best streak" v={t.best ? `W${t.best}` : '–'} />
        <Total label="Forfeited" v={t.forfeitLosses} sub={t.forfeitWins ? `${t.forfeitWins} won by forfeit` : undefined} />
      </div>
      {h.cups && h.cups.length > 0 && (
        <section className="panel tm-panel" ref={cupsTop}>
          <div className="fr-panel-head"><h2>Cups</h2><span className="muted small">{h.cups.filter((c) => c.finish === 1).length} won</span></div>
          {cups.shown.map((c) => <CupRow key={c.id} c={c} />)}
          <Pager info={cups.info} onPage={cups.setPage} label="Cup pages" className="tight" />
        </section>
      )}
      <section className="panel tm-panel" ref={scrimsTop}>
        <div className="fr-panel-head"><h2>Scrims</h2><span className="muted small">{t.played}</span></div>
        {h.rows.length === 0 ? <p className="fr-empty muted">No scrims yet.</p> : scrims.shown.map((s) => <HistoryRow key={s.id} s={s} />)}
        <Pager info={scrims.info} onPage={scrims.setPage} label="Scrim pages" className="tight" />
      </section>
    </>
  );
}

function Total({ label, v, sub, tone }: { label: string; v: React.ReactNode; sub?: string; tone?: string }) {
  return (
    <div className={`panel tm-total${tone ? ` ${tone}` : ''}`}>
      <span className="tm-total-v">{v}</span>
      <span className="tm-total-k">{label}</span>
      {sub && <span className="tm-total-sub muted">{sub}</span>}
    </div>
  );
}

const CUP_FINISH = ['Out early', 'Champions', 'Runners-up', 'Semifinals'];
function CupRow({ c }: { c: TeamCupRow }) {
  return (
    <div className="fr-row tm-match tm-hist">
      <span className={`tm-result ${c.finish === 1 ? 'won' : c.finish ? 'draw' : 'lost'}`} aria-label={CUP_FINISH[c.finish]}>{c.finish === 1 ? 'W' : c.finish === 2 ? '2' : c.finish === 3 ? 'SF' : '–'}</span>
      <div className="fr-who">
        <span className="fr-name">
          <Link to={`/cups?id=${c.id}`} className="tm-hist-vs"><b>{c.name}</b></Link>
          <span className="tm-ff">{CUP_FINISH[c.finish]}</span>
        </span>
        <span className="fr-sub muted small">{day(c.start)}</span>
        {c.players.length > 0 && (
          <span className="tm-played">
            {c.players.map((p) => (
              <Link key={p.name} to={`/u/${encodeURIComponent(p.name)}`} className="tm-played-who" title={`@${p.name}`}>
                <Avatar u={p} size={16} />
                <span>{shown(p)}</span>
              </Link>
            ))}
          </span>
        )}
      </div>
    </div>
  );
}

function HistoryRow({ s }: { s: TeamHistoryRow }) {
  const label = { won: 'W', lost: 'L', draw: 'D' }[s.result ?? 'draw'];
  const forfeit = s.status === 'forfeit';
  const delta = s.rating ? s.rating.after - s.rating.before : null;
  return (
    <div className="fr-row tm-match tm-hist">
      <span className={`tm-result ${s.result}`} aria-label={s.result}>{label}</span>
      <div className="fr-who">
        <span className="fr-name">
          <span className="muted">vs</span>
          <TeamTag t={s.vs} to={`/team/${s.vs.tag}`} />
          <Link to={`/team/${s.vs.tag}`} className="tm-hist-vs"><b>{s.vs.name}</b></Link>
          {forfeit && <span className="tm-ff">{s.result === 'won' ? 'Won by forfeit' : 'Forfeit'}</span>}
        </span>
        <span className="fr-sub muted small">{[day(s.at), `${s.size}v${s.size}`, s.map || QUEUE_LABEL[s.mode]].join(' · ')}</span>
        {s.players && s.players.length > 0 && (
          <span className="tm-played">
            {s.players.map((p) => (
              <Link key={p.name} to={`/u/${encodeURIComponent(p.name)}`} className="tm-played-who" title={`@${p.name}`}>
                <Avatar u={p} size={16} />
                <span>{shown(p)}</span>
              </Link>
            ))}
          </span>
        )}
      </div>
      <span className="tm-hist-end">
        {!forfeit && s.score && <span className="tm-score">{s.score[0]}<span className="muted">-</span>{s.score[1]}</span>}
        {delta !== null && <span className={`tm-delta${delta > 0 ? ' up' : delta < 0 ? ' down' : ''}`} title={`Rating ${s.rating!.before} to ${s.rating!.after}`}>{delta > 0 ? '+' : delta < 0 ? '−' : '±'}{Math.abs(delta)}</span>}
      </span>
    </div>
  );
}

const details = (s: ScrimView) =>
  [`${s.size}v${s.size}`, QUEUE_LABEL[s.mode], s.map || 'Any map', `${s.minutes} min`, s.caps ? `first to ${s.caps}` : 'no cap limit'].join(' · ');

function OpenScrim({ s, captain, member, act }: { s: ScrimView; captain: boolean; member: boolean; act: (path: string, body?: Record<string, unknown>) => Promise<{ join?: string } | null> }) {
  return (
    <div className={`fr-row tm-scrim${s.status === 'set' ? ' live' : ''}`}>
      <TeamTag t={s.vs} to={`/team/${s.vs.tag}`} />
      <div className="fr-who">
        <span className="fr-name"><span className="muted">vs</span> <b>{s.vs.name}</b></span>
        <span className="fr-sub muted small">{details(s)}</span>
      </div>
      <span className="fr-actions">
        {s.status === 'set' ? (
          <>
            <span className="tm-live">Live</span>
            {member ? <Link to={s.join!} className="btn sm primary">Join</Link> : <Link to={s.watch!} className="btn sm">Spectate</Link>}
          </>
        ) : s.home ? (
          <>
            <span className="muted small">Sent</span>
            {captain && <button className="btn sm ghost" onClick={() => act(`/scrims/${s.id}/cancel`)}>Cancel</button>}
          </>
        ) : captain ? (
          <>
            <button className="btn sm primary" onClick={async () => { const r = await act(`/scrims/${s.id}/accept`); if (r?.join) navigate(r.join); }}>Accept</button>
            <button className="btn sm ghost" onClick={() => act(`/scrims/${s.id}/decline`)}>Decline</button>
          </>
        ) : (
          <span className="muted small">Challenged you</span>
        )}
      </span>
    </div>
  );
}

function Match({ s }: { s: ScrimView }) {
  const label = { won: 'W', lost: 'L', draw: 'D' }[s.result ?? 'draw'];
  return (
    <div className="fr-row tm-match">
      <span className={`tm-result ${s.result}`} aria-label={s.result}>{label}</span>
      <div className="fr-who">
        <span className="fr-name">
          <TeamTag t={s.vs} to={`/team/${s.vs.tag}`} />
          <b>{s.vs.name}</b>
        </span>
        <span className="fr-sub muted small">{s.status === 'forfeit' ? (s.result === 'won' ? 'Won by forfeit' : 'Lost by forfeit') : `${s.size}v${s.size} · ${s.map || QUEUE_LABEL[s.mode]}`} · {agoText(s.at)}</span>
      </div>
      {s.status === 'done' && s.score && <span className="tm-score">{s.score[0]}<span className="muted">-</span>{s.score[1]}</span>}
    </div>
  );
}

function Group({ title, list, team, act }: { title: string; list: TeamMemberView[]; team: TeamView; act: (path: string, body?: Record<string, unknown>) => Promise<unknown> }) {
  if (!list.length) return null;
  return (
    <>
      <h3 className="tm-group-h">{title}<span className="muted">{list.length}</span></h3>
      {list.map((m) => <Member key={m.name} m={m} team={team} act={act} />)}
    </>
  );
}

function Member({ m, team, act }: { m: TeamMemberView; team: TeamView; act: (path: string, body?: Record<string, unknown>) => Promise<unknown> }) {
  const me = useMe();
  const self = me?.name === m.name;
  const you = team.you;
  const isCap = you?.role === 'captain';
  const canEdit = (you?.role === 'captain' || you?.role === 'co') && !self;
  const canKick = canEdit && m.role !== 'captain' && (m.role !== 'co' || isCap);
  return (
    <div className={`fr-row tm-member${self ? ' you' : ''}`}>
      <Avatar u={m} />
      <div className="fr-who">
        <Link to={`/u/${encodeURIComponent(m.name)}`} className="fr-name">
          {m.plus && <PlusMark />}
          <b>{shown(m)}</b>
          <span className="lvl-chip">{m.level}°</span>
          {m.role === 'captain' && <span className="tm-role">Captain</span>}
          {m.role === 'co' && <span className="tm-role co">Co-captain</span>}
        </Link>
        <span className="fr-sub">
          <PresenceLine p={m.presence} />
          {m.role !== 'member' && <span className="muted small">{m.slot === 'starter' ? 'Starter' : 'Sub'}</span>}
        </span>
      </div>
      {canEdit && (
        <MemberMenu>
          <button role="menuitem" onClick={() => act(`/teams/${team.tag}/slot`, { name: m.name, slot: m.slot === 'starter' ? 'sub' : 'starter' })}>{m.slot === 'starter' ? 'Make sub' : 'Make starter'}</button>
          {isCap && m.role !== 'captain' && (
            <button role="menuitem" onClick={() => act(`/teams/${team.tag}/role`, { name: m.name, role: m.role === 'co' ? 'member' : 'co' })}>{m.role === 'co' ? 'Remove co-captain' : 'Make co-captain'}</button>
          )}
          {isCap && <button role="menuitem" onClick={async () => { if (await confirmUi(`Make ${shown(m)} the captain?`)) act(`/teams/${team.tag}/captain`, { name: m.name }); }}>Make captain</button>}
          {canKick && <button role="menuitem" className="danger" onClick={async () => { if (await confirmUi(`Remove ${shown(m)} from ${team.tag}?`, { ok: 'Remove', danger: true })) act(`/teams/${team.tag}/kick`, { name: m.name }); }}>Remove</button>}
        </MemberMenu>
      )}
    </div>
  );
}

function MemberMenu({ children }: { children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: PointerEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    window.addEventListener('pointerdown', close);
    return () => window.removeEventListener('pointerdown', close);
  }, [open]);
  return (
    <div className="fr-more" ref={box}>
      <button className="btn sm ghost fr-more-btn" aria-haspopup="menu" aria-expanded={open} aria-label="Member options" onClick={() => setOpen((o) => !o)}>⋯</button>
      {open && (
        <div className="nav-menu fr-menu" role="menu" onClick={() => setOpen(false)}>
          {children}
        </div>
      )}
    </div>
  );
}
