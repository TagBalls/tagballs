/* /group/<code>: a party lobby, and the one way to play with friends (Home's "Play with friends" makes one). Members
 in four columns (Red, Blue, Spectating, Just here), group chat, and two choices: Quick Play together (mode only)
 or a custom game (a private room with the group's setup, opened in its lobby with everyone in it and the leader as
 host). Everyone sees the settings; the leader changes them and starts games. Server side: server/groups.ts; the
 poll: lib/group.ts. */
import { PlayerAvatar } from '../ui/avatar';
import { useEffect, useState, type ReactNode } from 'react';
import { api } from '../lib/api';
import { useMe } from '../lib/me';
import { ChatFeedback } from '../ui/feedback';
import { navigate } from '../lib/router';
import { isTouch } from '../lib/device';
import { getSettings } from '../lib/settings';
import { lastSetup, savePending, type Setup } from '../lib/setup';
import { HOSTING_LIVE, WherePick, useGroupWhere } from '../ui/hostedWhere';
import { GroupVoicePill, MemberSpeakingMark } from '../ui/voiceHud';
import { useMemberMark } from '../ui/voiceMark';
import { groupAction, isPasswordError, joinGroup, leaveGroup, makeGroup, pollGroup, sendGroupChat, useGroup } from '../lib/group';
import { isHiddenUser, useIgnores } from '../lib/ignore';
import { BUILTIN_BY_ID } from '../../shared/maps';
import { GROUP_CHAT_MAX, GROUP_COLS, GROUP_MAX, groupTitle, type GroupCol, type GroupMember, type GroupPrivate, type GroupView } from '../../shared/groups';
import { Link } from '../ui/bits';
import { IconCopy, IconEye, IconGear, IconLock, IconOut, IconPlay, IconUsers } from '../ui/icons';
import { InviteFriends } from '../ui/social';
import { guestId } from '../ui/online';
import { PlusMark } from '../ui/storebits';
import { GroupTitle, SuggestBrowse, SuggestCard } from '../ui/groupSuggest';
import { QueueEditor } from '../ui/mapQueue';
import { GravityGames, PastGames, SavedSetups } from '../ui/groupExtras';
import { hasCustomRules } from '../../shared/rules';
import './group.css';
import { LOBBY_UNIFY_ON } from '../../shared/lobbyUnifyLive';
import GroupLobby from './GroupLobby';
import { Clean } from '../lib/cleanText';
import { ChatFilters } from '../ui/chatFilters';
import { EchoLine, useGroupChatItems } from '../ui/groupEcho';
import { NextChip, PrivateSettings, PublicSettings, whenOf } from '../ui/groupSettings';
import { LoadWait } from '../ui/loadWait';
import { TwoStep } from '../ui/twoStep';
import { ChatText } from '../ui/groupEmbed';
import { useChatStick } from '../ui/stickBottom';

/* the group's custom game settings as a setup for a hosted lobby (lib/setup.ts) */
export function setupFromGroup(p: GroupPrivate): Setup {
  return {
    mapId: p.mapId, timeLimitMin: p.timeLimitMin, capLimit: p.capLimit, mercy: p.mercy, teamSize: p.teamSize, bots: p.bots, botLevel: p.botLevel,
    flagReset: p.flagReset, gravityStyle: p.gravityStyle, listed: p.listed, list: p.list ? { id: p.list.id, name: p.list.name, shuffle: !!p.list.shuffle } : null,
  };
}

export const COL_LABEL: Record<GroupCol, string> = { red: 'Red', blue: 'Blue', spec: 'Spectating', here: 'Just here' };

export async function startGroup() {
  const s = getSettings();
  const last = lastSetup();
  const code = await makeGroup({
    pub: { queue: s.playMode ?? 'any', map: '' },
    priv: last ? { ...last, list: null } : undefined,
  });
  navigate(`/group/${code}`);
}

const IconCrown = ({ size = 14 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden className="grp-crown">
    <path d="M3.5 8.5 8 12l4-6.5 4 6.5 4.5-3.5-1.8 10H5.3z" fill="currentColor" />
  </svg>
);
const IconPhone = ({ size = 13 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
    <rect x="7" y="3" width="10" height="18" rx="2.5" />
    <path d="M11 17.5h2" />
  </svg>
);

export default function Group({ code }: { code: string }) {
  const g = useGroup();
  const [err, setErr] = useState('');
  const [joining, setJoining] = useState(false);
  /* a locked group: ask for its password */
  const [gate, setGate] = useState(false);
  const view = g.code === code ? g.view : null;
  const fail = (e: unknown) => {
    const m = (e as Error).message;
    if (isPasswordError(m)) setGate(true);
    setErr(m);
  };
  const join = (pw?: string) => {
    setJoining(true);
    setErr('');
    joinGroup(code, pw)
      .then(() => setGate(false))
      .catch(fail)
      .finally(() => setJoining(false));
  };

  /* arriving: poll at once if this is your group, else join through the link */
  useEffect(() => {
    setErr('');
    setGate(false);
    if (g.code === code) {
      void pollGroup();
      return;
    }
    join();
  }, [code]);
  /* the poll found you're no longer a member while here (removed, or timed out): try joining once */
  useEffect(() => {
    if (g.code === code && !g.view && !joining && !err) {
      const t = setTimeout(() => void joinGroup(code).catch(fail), 2500);
      return () => clearTimeout(t);
    }
  }, [g.code, g.view, joining, err]);

  if (gate && !view) return <PasswordGate err={isPasswordError(err) && /has a password/.test(err) ? '' : err} busy={joining} onEnter={join} />;
  if (err || (g.code !== code && g.ended && !joining)) {
    return (
      <div className="page narrow center-page">
        <div className="panel empty grp-empty">
          <span className="empty-ico"><IconUsers size={26} /></span>
          <h3>Group</h3>
          <p>{err || g.ended}</p>
          <div className="grp-row">
            <button className="btn primary sm" onClick={() => void startGroup().catch((e) => setErr((e as Error).message))}>Create group</button>
            <Link to="/" className="btn sm">Home</Link>
          </div>
        </div>
      </div>
    );
  }
  /* the first poll or the join on its way (ui/loadWait.tsx); Retry asks again */
  if (!view) return <div className="page grp-page"><LoadWait step={g.code === code ? 'Opening your group' : 'Joining the group'} onRetry={() => (g.code === code ? void pollGroup() : join())} backLabel="Home" /></div>;
  /* the one lobby (shared/lobbyUnifyLive.ts): the same layout as a custom game's and Party's */
  return LOBBY_UNIFY_ON ? <GroupLobby view={view} /> : <GroupBody view={view} />;
}

/* Joining a locked group (by link or from Games): the password, like a locked custom game's (Play.tsx). */
function PasswordGate({ err, busy, onEnter }: { err: string; busy: boolean; onEnter: (pw: string) => void }) {
  const [v, setV] = useState('');
  return (
    <div className="page narrow center-page">
      <form
        className="panel empty grp-empty grp-gate"
        onSubmit={(e) => {
          e.preventDefault();
          if (v.trim()) onEnter(v.trim());
        }}
      >
        <span className="empty-ico"><IconLock size={26} /></span>
        <h3>This group has a password</h3>
        {err && <span className="err small grp-gate-wrong">{/Wrong password/.test(err) ? 'That password didn’t work.' : err}</span>}
        <input type="password" autoFocus value={v} maxLength={32} onChange={(e) => setV(e.target.value)} placeholder="Password" aria-label="Password" autoComplete="off" />
        <div className="grp-row">
          <Link to="/games" className="btn sm ghost">Back</Link>
          <button className="btn primary sm" disabled={!v.trim() || busy}>Join</button>
        </div>
      </form>
    </div>
  );
}

/* The leader sets, changes or removes the group's password (a join code; only the leader's view has it). */
export function PasswordBox({ current, act }: { current: string; act: (a: string, b?: Record<string, unknown>) => Promise<unknown> }) {
  const [v, setV] = useState(current);
  useEffect(() => setV(current), [current]);
  const next = v.trim();
  return (
    <form
      className="grp-pw"
      onSubmit={(e) => {
        e.preventDefault();
        if (next && next !== current) void act('settings', { password: next });
      }}
    >
      <IconLock size={15} />
      <input value={v} maxLength={32} placeholder="Password" onChange={(e) => setV(e.target.value)} aria-label="Group password" autoComplete="off" spellCheck={false} />
      {next && next !== current && <button className="btn sm">{current ? 'Change' : 'Set'}</button>}
      {current && <button type="button" className="btn sm ghost" onClick={() => void act('settings', { password: '' })}>Remove</button>}
    </form>
  );
}

function GroupBody({ view }: { view: GroupView }) {
  const me = useMe();
  const touch = isTouch();
  const isLeader = view.leader === view.you;
  const lead = isLeader || !!view.admin;
  const you = view.members.find((m) => m.id === view.you);
  /* co-leaders run the group's games too: settings, maps, starting and removing (not the password or the lead) */
  const runs = lead || !!you?.co;
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const [ask, setAsk] = useState(false);
  const [copied, setCopied] = useState(false);
  const link = `${location.origin}/group/${view.code}`;
  const leader = view.members.find((m) => m.id === view.leader);

  const act = async (action: string, body: Record<string, unknown> = {}) => {
    setMsg('');
    try {
      return await groupAction(action, body);
    } catch (e) {
      setMsg((e as Error).message);
      return null;
    }
  };
  const move = (m: GroupMember, col: GroupCol) => {
    if (m.col !== col) void act('move', { member: m.id, col });
  };
  /* the custom game runs on our server or on the leader's computer (ui/hostedWhere.tsx useGroupWhere) */
  const gw = useGroupWhere(view);
  const where = gw.where;
  const start = async (kind: 'public' | 'private' | 'warmup', vs?: 'same' | 'against') => {
    setBusy(true);
    setAsk(false);
    const region = getSettings().region;
    setMsg('');
    try {
      const body: Record<string, unknown> = { gid: guestId(), kind, vs };
      /* hosted: the game is made on this computer first, with the group's setup for its lobby (game/hosted.ts) */
      if (HOSTING_LIVE && kind !== 'public' && view.mode === 'private' && where === 'computer') {
        /* (loaded here: the hosted room, its bots and the built-in maps are about 1 MB, and the Games and Friends pages
           import this page for startGroup) */
        const { mapDefFor, startHosting } = await import('../game/hosted');
        const def = await mapDefFor(view.priv.mapId);
        if (!def) throw new Error('That map is gone. Pick another.');
        const code = await startHosting({ map: def, name: groupTitle(view.name, leader?.name), group: view.code });
        savePending(code, setupFromGroup(view.priv));
        body.where = 'hosted';
        body.hosted = code;
      }
      const r = await api<{ ask?: boolean; group?: GroupView }>(`/groups/${view.code}/start${region && region !== 'auto' ? `?region=${region}` : ''}`, {
        method: 'POST',
        body,
      });
      if (r.ask) setAsk(true);
      else gw.started();
      void pollGroup();
    } catch (e) {
      setMsg((e as Error).message);
    }
    setBusy(false);
  };
  const red = view.members.filter((m) => m.col === 'red').length, blue = view.members.filter((m) => m.col === 'blue').length;

  return (
    <div className="page grp-page">
      <div className="grp-head">
        <div>
          <span className="eyebrow">Group</span>
          <GroupTitle view={view} lead={runs} act={act} />
          <span className="muted small">{view.members.length} of {GROUP_MAX}</span>
          {view.admin && (
            <div className="grp-admin">
              <span className="staff-log-role r-admin">Admin</span>
              {!isLeader && <button className="btn sm" onClick={() => void act('lead', { member: view.you })}>Take lead</button>}
              <TwoStep ask="Disband? Everyone is taken out." ok="Disband" onOk={() => void act('disband').then((r) => r && leaveGroup().then(() => navigate('/')))}>
                {(arm) => <button className="btn sm ghost grp-disband" onClick={arm}>Disband</button>}
              </TwoStep>
            </div>
          )}
        </div>
        <div className="grp-head-actions">
          {/* public: people in your games can open this group from their players list */}
          <div className="seg grp-open" role="radiogroup" aria-label="Who can open this group">
            {([false, true] as const).map((o) => (
              <button key={String(o)} role="radio" aria-checked={!!view.open === o} className={!!view.open === o ? 'on' : ''} disabled={!runs && !!view.open !== o} onClick={() => runs && !!view.open !== o && void act('settings', { open: o })}>
                {o ? 'Public' : 'Private'}
              </button>
            ))}
          </div>
          {lead ? (
            <PasswordBox current={view.password ?? ''} act={act} />
          ) : (
            view.locked && <span className="grp-locked" title="Joining needs a password"><IconLock size={14} />Password</span>
          )}
          <div className="grp-link">
            <input readOnly value={link} onFocus={(e) => e.target.select()} aria-label="Invite link" />
            <button
              className="btn sm"
              onClick={() => navigator.clipboard?.writeText(link).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500); })}
            >
              <IconCopy size={15} />
              {copied ? 'Copied' : 'Copy link'}
            </button>
          </div>
          {me && <InviteFriends group={view.code} />}
          <button className="btn sm ghost" onClick={() => void leaveGroup().then(() => navigate('/'))}><IconOut size={15} />Leave</button>
        </div>
      </div>

      {view.game && (
        <div className={`panel grp-game${view.game.warmup ? ' warm' : ''}`}>
          <span className="grp-game-tag">{view.game.warmup ? 'Lobby' : 'In game'}</span>
          <span className="grp-game-what">
            {view.game.kind === 'public' ? 'Public game' : view.game.hosted ? `Hosted by ${view.game.hosted} on their computer` : 'Custom game'}
            {view.game.map && <span className="muted"> · {view.game.map}</span>}
          </span>
          {view.game.kind === 'private' && <GameLink path={view.game.join} />}
          <span className="grp-game-go">
            {!touch && <Link to={view.game.join} className="btn sm primary"><IconPlay size={14} />Join</Link>}
            <Link to={view.game.watch} className="btn sm"><IconEye size={15} />Spectate</Link>
          </span>
        </div>
      )}

      <div className="grp-main">
        <div className="grp-left">
          <Columns view={view} lead={lead} runs={runs} touch={touch} move={move} act={act} />
          <section className="panel grp-settings">
            <PlayPick view={view} lead={runs} act={act} />
            <div className="grp-bar">
              {you && (
                <button className={`btn sm${you.ready ? ' grp-ready-on' : ''}`} aria-pressed={you.ready} onClick={() => void act('ready', { on: !you.ready })}>
                  {you.ready ? 'Ready' : 'Not ready'}
                </button>
              )}
              <span className="grp-bar-fill" />
              {/* our server: standard rules give XP (never ranked); changed rules keep XP but no stats */}
              {view.mode === 'private' && !view.priv.sandbox && where !== 'computer' && (
                <span className="muted small grp-xp" data-testid="grp-xp">{hasCustomRules(view.priv.rules) ? 'Changed rules: no stats' : 'XP, not ranked'}</span>
              )}
              {runs ? (
                view.mode === 'public' ? (
                  <button className="btn primary" disabled={busy} onClick={() => void start('public')}><IconPlay size={16} />Play together</button>
                ) : (
                  /* the lobby, with everyone in it: the leader hosts and starts from there */
                  <>
                    {gw.show && <WherePick value={where} onPick={gw.pick} busy={busy} pref cls={gw.cls} />}
                    <button className="btn primary" disabled={busy} onClick={() => void start('warmup')}><IconPlay size={16} />{view.priv.sandbox ? 'Open sandbox' : 'Open lobby'}</button>
                  </>
                )
              ) : (
                <span className="muted small">{leader ? `${leader.name} starts games` : ''}</span>
              )}
            </div>
            {/* a game on: when each change applies (shared/groupNext.ts) */}
            {whenOf(view) && (
              <div className="gs-head" data-testid="gs-head">
                <span className="muted small">{view.game?.kind === 'public' ? 'Changes apply to the next game you start.' : 'Game on: some changes apply now, the rest next game.'}</span>
                <NextChip view={view} />
              </div>
            )}
            {view.mode === 'public' ? <PublicSettings view={view} lead={runs} both={red > 0 && blue > 0} act={act} /> : <PrivateSettings view={view} lead={runs} act={act} />}
            {view.mode === 'private' && (
              <QueueEditor queue={view.priv.queue} lead={runs} act={act} touch={touch} current={view.priv.mapId} currentName={BUILTIN_BY_ID[view.priv.mapId]?.name ?? 'Custom map'} />
            )}
            {view.mode === 'private' && <SavedSetups view={view} runs={runs} act={act} />}
          </section>
          {view.mode === 'private' && <GravityGames view={view} runs={runs} act={act} />}
          
          <PastGames view={view} />
          {ask && runs && (
            <div className="panel grp-ask" role="dialog" aria-label="Same team or against each other?">
              <b>Same team or against each other?</b>
              <div className="grp-row">
                <button className="btn sm primary" onClick={() => void start('public', 'same')}>Same team</button>
                <button className="btn sm" onClick={() => void start('public', 'against')}>Against each other</button>
                <button className="btn sm ghost" onClick={() => setAsk(false)}>Cancel</button>
              </div>
            </div>
          )}
          {msg && <p className="err small grp-msg" role="alert">{msg}</p>}
        </div>
        <GroupChat view={view} voice />
      </div>
    </div>
  );
}

/* ---------- the four columns, with dragging ---------- */

function Columns({ view, lead, runs, touch, move, act }: {
  view: GroupView;
  /* the leader's own powers (the lead, co-leaders) */
  lead: boolean;
  /* the leader or a co-leader: moving and removing */
  runs: boolean;
  touch: boolean;
  move: (m: GroupMember, col: GroupCol) => void;
  act: (a: string, b?: Record<string, unknown>) => Promise<unknown>;
}) {
  const you = view.members.find((m) => m.id === view.you);
  const [drag, setDrag] = useState<{ id: number; x: number; y: number; over: GroupCol | null } | null>(null);
  const [menu, setMenu] = useState<number | null>(null);
  const canMove = (m: GroupMember) => runs || m.id === view.you;
  /* a co-leader never removes the leader or another co-leader */
  const canRemove = (m: GroupMember) => lead || !(m.id === view.leader || m.co);
  const allowed = (m: GroupMember, col: GroupCol) => !(m.touch && (col === 'red' || col === 'blue'));

  /* pointer drag (mouse and pen; touch uses the buttons): past a few pixels it lifts, and the column under the
     pointer lights up */
  const startDrag = (e: React.PointerEvent, m: GroupMember) => {
    if (!canMove(m) || e.button !== 0 || e.pointerType === 'touch') return;
    if ((e.target as HTMLElement).closest('button, a')) return;
    const x0 = e.clientX, y0 = e.clientY;
    let lifted = false;
    const colAt = (x: number, y: number) => ((document.elementFromPoint(x, y) as HTMLElement | null)?.closest('[data-col]') as HTMLElement | null)?.dataset.col as GroupCol | undefined;
    const onMove = (ev: PointerEvent) => {
      if (!lifted && Math.hypot(ev.clientX - x0, ev.clientY - y0) < 6) return;
      lifted = true;
      setDrag({ id: m.id, x: ev.clientX, y: ev.clientY, over: colAt(ev.clientX, ev.clientY) ?? null });
    };
    const onUp = (ev: PointerEvent) => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      setDrag(null);
      if (!lifted) return;
      const col = colAt(ev.clientX, ev.clientY);
      if (col && allowed(m, col)) move(m, col);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  };
  useEffect(() => {
    if (menu === null) return;
    const close = (e: PointerEvent) => !(e.target as HTMLElement).closest('.grp-menu, .grp-more') && setMenu(null);
    window.addEventListener('pointerdown', close);
    return () => window.removeEventListener('pointerdown', close);
  }, [menu]);
  const dragged = drag ? view.members.find((m) => m.id === drag.id) : undefined;

  return (
    <div className={`grp-cols${drag ? ' dragging' : ''}`}>
      {GROUP_COLS.map((col) => {
        const list = view.members.filter((m) => m.col === col);
        const over = drag?.over === col;
        const ok = dragged ? allowed(dragged, col) : true;
        return (
          <section key={col} data-col={col} className={`grp-col c-${col}${over ? (ok ? ' over' : ' over-no') : ''}`} aria-label={COL_LABEL[col]}>
            <div className="grp-col-head">
              <span className="grp-col-name">{COL_LABEL[col]}</span>
              <span className="grp-col-n">{list.length}</span>
              {you && you.col !== col && allowed(you, col) && (
                <button className="btn sm ghost grp-col-join" onClick={() => move(you, col)} aria-label={`Move to ${COL_LABEL[col]}`}>
                  {col === 'here' ? 'Hang out' : col === 'spec' ? 'Spectate' : 'Join'}
                </button>
              )}
            </div>
            <div className="grp-col-list">
              {list.map((m) => (
                <div
                  key={m.id}
                  className={`grp-card${m.id === view.you ? ' you' : ''}${canMove(m) && !touch ? ' movable' : ''}${drag?.id === m.id ? ' lifted' : ''}`}
                  onPointerDown={(e) => startDrag(e, m)}
                  data-member={m.id}
                >
                  <MemberLine m={m} leader={m.id === view.leader} />
                  {(runs && m.id !== view.you) || (m.id === view.you && m.co) ? (
                    <button className="grp-more" aria-label={`Options for ${m.name}`} aria-expanded={menu === m.id} onClick={() => setMenu(menu === m.id ? null : m.id)}>⋯</button>
                  ) : null}
                  {menu === m.id && (
                    <div className="grp-menu" role="menu">
                      {m.id === view.you ? (
                        <button role="menuitem" onClick={() => { setMenu(null); void act('co', { member: m.id, on: false }); }}>Step down as co-leader</button>
                      ) : (
                        <>
                          {GROUP_COLS.filter((c) => c !== m.col && allowed(m, c)).map((c) => (
                            <button key={c} role="menuitem" onClick={() => { setMenu(null); move(m, c); }}>Move to {COL_LABEL[c]}</button>
                          ))}
                          {lead && m.id !== view.leader && (
                            <button role="menuitem" onClick={() => { setMenu(null); void act('co', { member: m.id, on: !m.co }); }}>{m.co ? 'Remove co-leader' : 'Make co-leader'}</button>
                          )}
                          {lead && <button role="menuitem" onClick={() => { setMenu(null); void act('lead', { member: m.id }); }}>Make leader</button>}
                          {canRemove(m) && (
                            <TwoStep menu ask={`Remove ${m.name} from the group?`} ok="Remove" onOk={() => { setMenu(null); void act('kick', { member: m.id }); }}>
                              {(arm) => <button role="menuitem" className="danger" onClick={arm}>Remove</button>}
                            </TwoStep>
                          )}
                        </>
                      )}
                    </div>
                  )}
                </div>
              ))}
              {!list.length && <div className="grp-col-empty" aria-hidden />}
            </div>
          </section>
        );
      })}
      {drag && dragged && (
        <div className="grp-card grp-ghost" style={{ left: drag.x, top: drag.y }} aria-hidden>
          <MemberLine m={dragged} leader={dragged.id === view.leader} />
        </div>
      )}
    </div>
  );
}

export function MemberLine({ m, leader }: { m: GroupMember; leader: boolean }) {
  const status = m.where === 'page' ? 'Here' : m.where === 'game' ? (m.inGroupGame ? 'In game' : 'In a game') : 'Away';
  /* talking now (to the group, or in your game on a channel you hear): the picture glows in the channel's colour
     (ui/voiceNav.css) */
  const talking = useMemberMark(m.id, m.user);
  return (
    <>
      <span className={`grp-av${talking ? ` voice-talking c-${talking}` : ''}`}><PlayerAvatar name={m.name} av={m.av} flair={m.flair} size={26} className="fill" /></span>
      <span className="grp-who">
        <span className="grp-name">
          {m.plus && <PlusMark />}
          {m.user ? <Link to={`/u/${encodeURIComponent(m.user)}`}>{m.name}</Link> : m.name}
          {leader && <span title="Leader"><IconCrown /></span>}
          {m.touch && <span className="grp-phone" title="Phone or tablet"><IconPhone /></span>}
          <MemberSpeakingMark id={m.id} user={m.user} />
        </span>
        <span className={`grp-status w-${m.where}${m.inGroupGame ? ' in' : ''}`} title={status}>
          {/* (the one lobby shows Here as the dot alone: the name needs the room) */}
          <span className="grp-status-t">{status}</span>
          {m.co && <span className="grp-co" title="Co-leader: settings, maps, starting games and removing people">Co-leader</span>}
          {m.ready && <b className="grp-ready">Ready</b>}
        </span>
      </span>
    </>
  );
}

/* ---------- settings ---------- */

/* the two ways to play: Quick Play together, or a custom game (server mode 'public' / 'private') */
const PICKS = [
  { mode: 'public', title: 'Play together', sub: 'Public games', icon: IconPlay },
  { mode: 'private', title: 'Custom game', sub: 'Your map, mode and rules', icon: IconGear },
] as const;

function PlayPick({ view, lead, act }: { view: GroupView; lead: boolean; act: (a: string, b?: Record<string, unknown>) => Promise<unknown> }) {
  return (
    <div className="grp-pick" role="radiogroup" aria-label="What to play">
      {PICKS.map(({ mode, title, sub, icon: Icon }) => (
        <button
          key={mode}
          role="radio"
          aria-checked={view.mode === mode}
          className={`grp-pick-opt${view.mode === mode ? ' on' : ''}`}
          disabled={!lead && view.mode !== mode}
          onClick={() => lead && view.mode !== mode && void act('settings', { mode })}
        >
          <span className="grp-pick-ico"><Icon size={18} /></span>
          <span className="grp-pick-text">
            <b>{title}</b>
            <span>{sub}</span>
          </span>
        </button>
      ))}
    </div>
  );
}

/* a custom game's own link: works for anyone, in the group or not */
export function GameLink({ path }: { path: string }) {
  const [copied, setCopied] = useState(false);
  const link = `${location.origin}${path.split('?')[0]}`;
  return (
    <span className="grp-link grp-game-link">
      <input readOnly value={link} onFocus={(e) => e.target.select()} aria-label="Custom game link" />
      <button className="btn sm" onClick={() => navigator.clipboard?.writeText(link).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500); })}>
        <IconCopy size={15} />
        {copied ? 'Copied' : 'Copy'}
      </button>
    </span>
  );
}

/* ---------- chat ---------- */

/* head: in place of the "Chat" title (the one lobby's Chat and Past games tabs) */
/* voice: the group voice pill (the group page; a game has its own) */
export function GroupChat({ view, head, voice }: { view: GroupView; head?: ReactNode; voice?: boolean }) {
  const g = useGroup();
  useIgnores();
  const [text, setText] = useState('');
  const [err, setErr] = useState('');
  const lines = g.lines.filter((l) => l.sys || !isHiddenUser(l.user));
  const me = useMe();
  const { items, stick: newest } = useGroupChatItems(lines);
  /* the newest line in view (ui/stickBottom.ts) */
  const stick = useChatStick(newest);
  const color = (from: number) => {
    const m = view.members.find((x) => x.id === from);
    return m ? `c-${m.col}` : '';
  };
  return (
    <section className="panel grp-chat" aria-label="Group chat">
      <div className="gs-chat-head">
        {head ?? <h2>Chat</h2>}
        <SuggestBrowse view={view} onError={setErr} />
      </div>
      {voice && <GroupVoicePill />}
      <div className="grp-chat-lines chat-stick" ref={stick.ref} onScroll={stick.onScroll} data-testid="group-chat-lines">
        {items.map((it) => {
          if (it.kind === 'game') return <EchoLine key={it.key} e={it.echo} className="grp-line" />;
          const l = it.line;
          return l.map ? <SuggestCard key={it.key} line={l} view={view} onError={setErr} /> : (
            <div key={it.key} className={`grp-line${l.sys ? ' sys' : ''}`}>
              {!l.sys && <b className={`grp-line-name ${color(l.from)}`}><Clean name text={l.name} /><MemberSpeakingMark id={l.from} user={l.user} chat /></b>}
              <span>{l.sys ? l.text : <ChatText text={l.text} />}</span>
            </div>
          );
        })}
        {stick.chip}
      </div>
      <form
        className="grp-chat-form"
        onSubmit={(e) => {
          e.preventDefault();
          const t = text.trim();
          if (!t) return;
          setText('');
          setErr('');
          stick.down();
          void sendGroupChat(t).catch((x) => setErr((x as Error).message));
        }}
      >
        <input value={text} maxLength={GROUP_CHAT_MAX} onChange={(e) => setText(e.target.value)} placeholder="Message the group" aria-label="Message the group" />
        <ChatFilters />
        <button className="btn sm" disabled={!text.trim()}>Send</button>
      </form>
      {err && <p className="err small">{err}</p>}
      <ChatFeedback />
    </section>
  );
}
