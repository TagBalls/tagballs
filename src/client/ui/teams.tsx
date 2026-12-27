/* Teams on the site: the tag chip, the Teams section on the Friends page (your teams, invites, Make a team), the
   challenge form, inviting friends, the bell's team rows and the scrim bits of the private game lobby.
   Server: src/server/teams.ts; the team page is pages/Team.tsx. */
import { useEffect, useRef, useState } from 'react';
import { api } from '../lib/api';
import { useMe } from '../lib/me';
import { navigate } from '../lib/router';
import { loadFriends, useFriends } from '../lib/social';
import { Link } from './bits';
import { IconPlus, IconUsers } from './icons';
import { Avatar, shown } from './avatar';
import { PresenceLine } from './socialBits';
import { lazyPart } from './lazyPart';
import { TEAM_BLUE, TEAM_RED } from '../../shared/constants';
import { TEAM_COLORS, TEAM_TAG_RE, TEAMS_PER_PLAYER, type ScrimRoomInfo, type TeamTagInfo, type TeamView } from '../../shared/teams';
import type { Note } from '../../shared/social';
import type { GameClient } from '../game/client';
import './teams.css';
import { PagedList } from './pager';
import { PER } from '../../shared/paging';

/* ---------- the tag ---------- */

export function TeamTag({ t, big, to }: { t: { tag: string; color: string }; big?: boolean; to?: string }) {
  const chip = (
    <span className={`tm-tag${big ? ' big' : ''}`} style={{ '--tc': t.color } as React.CSSProperties}>
      {t.tag}
    </span>
  );
  return to ? <Link to={to} className="tm-tag-link">{chip}</Link> : chip;
}

/* in-game (scoreboard): the scrim tag beside a name */
export function GameTeamTag({ t }: { t?: TeamTagInfo }) {
  return t ? <TeamTag t={t} /> : null;
}

/* ---------- your teams ---------- */

/* (the store is lib/myTeams.ts, so the top bar's menu doesn't load this file) */
import { loadMyTeams, useMyTeams } from '../lib/myTeams';
export { loadMyTeams, useMyTeams };

const record = (t: { wins: number; losses: number }) => `${t.wins}-${t.losses}`;
const ROLE: Record<string, string> = { captain: 'Captain', co: 'Co-captain', member: 'Member' };

/* Friends page: your teams, invites to answer, and Make a team */
export function TeamsSection() {
  const me = useMe();
  const mine = useMyTeams();
  const [making, setMaking] = useState(false);
  const [err, setErr] = useState('');
  const box = useRef<HTMLElement>(null);
  useEffect(() => {
    if (location.hash === '#teams') box.current?.scrollIntoView({ block: 'start' });
  }, []);
  const answer = async (tag: string, accept: boolean) => {
    setErr('');
    try {
      await api(`/teams/${tag}/answer`, { method: 'POST', body: { accept } });
      await loadMyTeams();
      if (accept) navigate(`/team/${tag}`);
    } catch (e) {
      setErr((e as Error).message);
    }
  };
  const full = (mine?.teams.length ?? 0) >= TEAMS_PER_PLAYER;
  return (
    <section className="panel fr-panel tm-section" id="teams" ref={box}>
      <div className="fr-panel-head">
        <h2>Your teams</h2>
        {!making && me && (
          <button className="btn sm tm-make" disabled={full} title={full ? `${TEAMS_PER_PLAYER} teams at most` : undefined} onClick={() => setMaking(true)}>
            <IconPlus size={15} />
            Make a team
          </button>
        )}
      </div>
      {making && <MakeTeam onCancel={() => setMaking(false)} />}
      {err && <p className="form-err tm-err">{err}</p>}
      {mine?.invites.map((t) => (
        <div key={t.tag} className="fr-row tm-row">
          <TeamTag t={t} />
          <div className="fr-who">
            <Link to={`/team/${t.tag}`} className="fr-name"><b>{t.name}</b></Link>
            <span className="fr-sub muted small">Invited{t.by ? ` by ${shown(t.by)}` : ''}</span>
          </div>
          <span className="fr-actions">
            <button className="btn sm primary" onClick={() => answer(t.tag, true)}>Accept</button>
            <button className="btn sm ghost" onClick={() => answer(t.tag, false)}>Decline</button>
          </span>
        </div>
      ))}
      {me === null ? (
        <p className="fr-empty muted"><Link to="/account">Sign in</Link> to make or join a team.</p>
      ) : !mine ? (
        <div className="skel" style={{ height: 60, margin: 4 }} />
      ) : mine.teams.length === 0 && !mine.invites.length && !making ? (
        <p className="fr-empty muted">No teams yet.</p>
      ) : (
        mine.teams.map((t) => (
          <Link key={t.tag} to={`/team/${t.tag}${t.unread ? '?tab=chat' : ''}`} className="fr-row tm-row tm-row-link">
            <TeamTag t={t} />
            <div className="fr-who">
              <span className="fr-name"><b>{t.name}</b></span>
              <span className="fr-sub muted small">
                {ROLE[t.role]} · {t.slot === 'starter' ? 'Starter' : 'Sub'} · {t.members} {t.members === 1 ? 'player' : 'players'}
              </span>
            </div>
            <span className="tm-row-end">
              {!!t.unread && <span className="count-badge" title="Unread team chat" aria-label={`${t.unread} unread`}>{t.unread > 99 ? '99+' : t.unread}</span>}
              {t.live && <span className="tm-live">Live</span>}
              <span className="tm-rec" title="Scrims won and lost">{record(t)}</span>
            </span>
          </Link>
        ))
      )}
    </section>
  );
}

function MakeTeam({ onCancel }: { onCancel: () => void }) {
  const [name, setName] = useState('');
  const [tag, setTag] = useState('');
  const [color, setColor] = useState(TEAM_COLORS[4].id);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const hex = TEAM_COLORS.find((c) => c.id === color)!.hex;
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr('');
    setBusy(true);
    try {
      const r = await api<{ tag: string }>('/teams', { method: 'POST', body: { name, tag, color } });
      void loadMyTeams().catch(() => {});
      navigate(`/team/${r.tag}`);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <form className="tm-make-form" onSubmit={submit}>
      <div className="tm-make-fields">
        <label className="tm-field tm-field-name">
          <span>Name</span>
          <input value={name} maxLength={24} onChange={(e) => setName(e.target.value)} placeholder="Team name" autoFocus />
        </label>
        <label className="tm-field tm-field-tag">
          <span>Tag</span>
          <input value={tag} maxLength={4} onChange={(e) => setTag(e.target.value.replace(/[^A-Za-z0-9]/g, ''))} placeholder="ABC" />
        </label>
      </div>
      <div className="tm-colors" role="radiogroup" aria-label="Color">
        {TEAM_COLORS.map((c) => (
          <button
            key={c.id}
            type="button"
            role="radio"
            aria-checked={color === c.id}
            aria-label={c.name}
            title={c.name}
            className={`tm-swatch${color === c.id ? ' on' : ''}`}
            style={{ '--tc': c.hex } as React.CSSProperties}
            onClick={() => setColor(c.id)}
          />
        ))}
        <span className="tm-preview">
          <TeamTag t={{ tag: tag || 'TAG', color: hex }} />
          <b>{name.trim() || 'Team name'}</b>
        </span>
      </div>
      {err && <p className="form-err">{err}</p>}
      <div className="tm-make-actions">
        <button className="btn sm primary" disabled={busy || name.trim().length < 3 || !TEAM_TAG_RE.test(tag)}>Make team</button>
        <button type="button" className="btn sm ghost" onClick={onCancel}>Cancel</button>
      </div>
    </form>
  );
}

export const ChallengeForm = lazyPart(() => import('./teamChallenge').then((m) => m.ChallengeForm));

/* ---------- invite friends ---------- */

export function TeamInvite({ team, onChange }: { team: TeamView; onChange: (t: TeamView) => void }) {
  const friends = useFriends(10_000);
  const [open, setOpen] = useState(false);
  const [err, setErr] = useState('');
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    void loadFriends();
    const close = (e: PointerEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    window.addEventListener('pointerdown', close);
    return () => window.removeEventListener('pointerdown', close);
  }, [open]);
  const on = new Set(team.roster.map((m) => m.name));
  const asked = new Set((team.pending ?? []).map((u) => u.name));
  const list = (friends?.friends ?? []).filter((f) => !on.has(f.name));
  const invite = async (name: string) => {
    setErr('');
    try {
      onChange((await api<{ team: TeamView }>(`/teams/${team.tag}/invite`, { method: 'POST', body: { name } })).team);
    } catch (e) {
      setErr((e as Error).message);
    }
  };
  return (
    <div className="invite-friends tm-invite" ref={box}>
      <button className="btn sm" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
        <IconUsers size={15} />
        Invite friends
      </button>
      {open && (
        <div className="invite-pop">
          {err && <p className="form-err tm-err">{err}</p>}
          {!friends ? (
            <div className="muted small invite-empty">Loading</div>
          ) : list.length === 0 ? (
            <div className="muted small invite-empty">No friends to invite. <Link to="/friends">Find players</Link></div>
          ) : (
            <PagedList items={list} per={PER.popover} param={false} keyOf={(f) => f.name} label="Friend pages" className="tight" testId="tm-invite-pager" render={(f) => (
              <div className="invite-row">
                <Avatar u={f} size={16} />
                <span className="invite-name">
                  <b>{shown(f)}</b>
                  <PresenceLine p={f.presence} />
                </span>
                <button className="btn sm" disabled={asked.has(f.name)} onClick={() => invite(f.name)}>{asked.has(f.name) ? 'Invited' : 'Invite'}</button>
              </div>
            )} />
          )}
        </div>
      )}
    </div>
  );
}

/* ---------- the bell ---------- */

export function teamNoteText(n: Note, who: React.ReactNode): React.ReactNode {
  const t = n.team!;
  const tag = <TeamTag t={t} />;
  const vs = t.vs ? <TeamTag t={t.vs} /> : null;
  if (t.kind === 'invite') return <>{who} invited you to {tag}</>;
  if (t.kind === 'challenge') return <>{vs} challenged {tag} to a {t.size}v{t.size} scrim</>;
  return <>Scrim on: {tag} vs {vs}</>;
}

/* Accept or Decline (invites, challenges), Join (a scrim that's on) */
export function TeamNoteActions({ n, go }: { n: Note; go: (to: string) => void }) {
  const t = n.team!;
  const [done, setDone] = useState<'' | 'yes' | 'no'>('');
  const [err, setErr] = useState('');
  if (!t.pending && t.kind !== 'ready') return null;
  if (t.kind === 'ready') return t.pending && n.join ? <button className="btn sm primary" onClick={(e) => { e.stopPropagation(); go(n.join!); }}>Join</button> : null;
  if (done) return <span className="muted small">{done === 'yes' ? 'Accepted' : 'Declined'}</span>;
  const answer = async (yes: boolean) => {
    setErr('');
    try {
      if (t.kind === 'invite') {
        await api(`/teams/${t.tag}/answer`, { method: 'POST', body: { accept: yes } });
        void loadMyTeams().catch(() => {});
        setDone(yes ? 'yes' : 'no');
        if (yes) go(`/team/${t.tag}`);
      } else {
        const r = await api<{ join?: string }>(`/scrims/${t.scrim}/${yes ? 'accept' : 'decline'}`, { method: 'POST' });
        setDone(yes ? 'yes' : 'no');
        if (yes && r.join) go(r.join);
      }
    } catch (e) {
      setErr((e as Error).message);
    }
  };
  return (
    <>
      <button className="btn sm primary" onClick={(e) => { e.stopPropagation(); void answer(true); }}>Accept</button>
      <button className="btn sm ghost" onClick={(e) => { e.stopPropagation(); void answer(false); }}>Decline</button>
      {err && <span className="err small">{err}</span>}
    </>
  );
}

/* ---------- the scrim lobby (Play.tsx) ---------- */

const clock = (ms: number) => {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

/* the lobby's Join red / Join blue: in a scrim, only your team's side */
export function scrimSide(sc: ScrimRoomInfo | undefined, mine: TeamTagInfo | undefined, team: number) {
  if (!sc) return true;
  return !!mine && sc.tags[team - 1]?.tag === mine.tag;
}

/* in place of "Start game": who's in, the no-show clock, and Start for captains once the sides are even */
export function ScrimLobbyNote({ client }: { client: GameClient }) {
  const sc = client.room?.scrim;
  const [, tick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, []);
  if (!sc) return null;
  const players = [...client.players.values()];
  const n = (team: number) => players.filter((p) => p.team === team && !p.bot && !p.spare).length;
  const r = n(TEAM_RED), b = n(TEAM_BLUE);
  const left = sc.deadline - Date.now();
  const cap = !!client.me?.tt?.cap && client.me.team !== 0;
  if (sc.over) return <p className="muted tm-lobby-note">This scrim is decided.</p>;
  return (
    <div className="tm-lobby-note">
      <span className="tm-lobby-count">
        <TeamTag t={sc.tags[0]} /> {r}/{sc.size}
        <span className="muted">vs</span>
        <TeamTag t={sc.tags[1]} /> {b}/{sc.size}
      </span>
      <span className="muted small" title={r && b ? 'Starts then with who’s here' : 'A team with nobody here by then forfeits'}>{left <= 0 ? 'Starting' : r && b ? `Starts in ${clock(left)}` : `No-show in ${clock(left)}`}</span>
      {cap && (
        <button className="btn primary sm" disabled={!r || r !== b} onClick={() => client.send({ t: 'start' })}>
          Start {r && r === b ? `${r}v${b}` : ''}
        </button>
      )}
    </div>
  );
}
