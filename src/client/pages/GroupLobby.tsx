import { LeaveKept } from '../ui/keptGame';
import { KeptNext } from '../ui/nextGame';
import { useEffect, useState } from 'react';
import { api } from '../lib/api';
import { useMe } from '../lib/me';
import { navigate } from '../lib/router';
import { isTouch } from '../lib/device';
import { getSettings } from '../lib/settings';
import { savePending } from '../lib/setup';
import { HOSTING_LIVE, WherePick, useGroupWhere } from '../ui/hostedWhere';
import { canEndGame, groupAction, leaveGroup, pollGroup, recallGroup } from '../lib/group';
import { useGameKeep } from '../lib/gameKeep';
import { useFrameGame } from '../lib/playWindow';
import { BUILTIN_BY_ID } from '../../shared/maps';
import { seatsNote } from '../../shared/groupSeats';
import { lineTeamSize } from '../../shared/lineTeamSize';
import { teamCountFor } from '../../shared/fourTeams';
import { GROUP_COLS, GROUP_MAX, groupTitle, type GroupCol, type GroupMember, type GroupView } from '../../shared/groups';
import { hasCustomRules } from '../../shared/rules';
import { Link } from '../ui/bits';
import { IconEye, IconGear, IconLock, IconOut, IconPlay } from '../ui/icons';
import { guestId } from '../ui/online';
import { GroupTitle } from '../ui/groupSuggest';
import { QueueEditor } from '../ui/mapQueue';
import { PastGames, SavedSetups } from '../ui/groupExtras';
import { NextChip, PublicSettings, whenOf } from '../ui/groupSettings';
import { InviteBox, LobbySection, LobbyShell, StartBar, TeamBoard, type BoardCol, type BoardItem } from '../ui/lobby/kit';
import { GroupSetupForm } from '../ui/lobby/groupForm';
import { COL_LABEL, GameLink, GroupChat, MemberLine, PasswordBox, setupFromGroup } from './Group';
import './group.css';
import { inTabStart } from '../lib/hostedDefault';
import { Spin, useSlow } from '../ui/loadWait';
import { TwoStep } from '../ui/twoStep';

const TONE: Record<GroupCol, BoardCol['tone']> = { red: 'red', blue: 'blue', spec: 'spec', here: 'here' };
const JOIN: Record<GroupCol, string> = { red: 'Join', blue: 'Join', spec: 'Spectate', here: 'Hang out' };

export default function GroupLobby({ view }: { view: GroupView }) {
  const me = useMe();
  const touch = isTouch();
  const isLeader = view.leader === view.you;
  const lead = isLeader || !!view.admin;
  const you = view.members.find((m) => m.id === view.you);
  /* co-leaders run the group's games too: settings, maps, starting and removing (not the password or the lead) */
  const runs = lead || !!you?.co;
  /* your game, kept running behind this page (lib/gameKeep.ts), and its client */
  const keep = useGameKeep();
  const keptGame = useFrameGame();
  const kept = keep.away && !!keep.href;
  const leader = view.members.find((m) => m.id === view.leader);
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const [ask, setAsk] = useState(false);
  /* the chat card's tab: the chat, or the group's past games */
  const [talk, setTalk] = useState<'chat' | 'past'>('chat');
  const frame = useFrameGame();
  const gameRoom = view.game ? /^\/g\/(\w+)/.exec(view.game.join)?.[1] ?? new URLSearchParams(view.game.join.split('?')[1] ?? '').get('room') : null;
  const adminGame = null;

  const act = async (action: string, body: Record<string, unknown> = {}) => {
    setMsg('');
    try {
      return await groupAction(action, body);
    } catch (e) {
      setMsg((e as Error).message);
      return null;
    }
  };
  /* the custom game runs on our server or on the leader's computer (ui/hostedWhere.tsx useGroupWhere: on by default
     for a game with bots on a good computer) */
  const gw = useGroupWhere(view);
  const onComputer = HOSTING_LIVE && view.mode === 'private' && gw.where === 'computer';
  /* (the hosted room's code, fetched once hosting here is picked, so Start doesn't wait for it) */
  useEffect(() => {
    if (onComputer) void import('../game/hosted').catch(() => {});
  }, [onComputer]);
  const party = view.mode === 'private' && !!view.priv.party;
  /* alone in the group, a sandbox (and a guest's mini-game) runs in this tab: no room to set up
     (shared/hostedDefaultLive.ts); "Use our server" opens a server room anyway. (An account still loading counts as
     signed in, so it never loses XP to a guess.) */
  const [useServer, setUseServer] = useState(false);
  const tabStart = onComputer ? null : inTabStart(view, me !== null);
  const tab = useServer ? null : tabStart;
  /* Start pressed: "Setting up the room" until the group's poll takes us into the game; after 8 s, Start again */
  const [starting, setStarting] = useState(0);
  const slow = useSlow(8000, starting);
  const start = async (vs?: 'same' | 'against') => {
    if (tab && !vs) return navigate(tab.path);
    setStarting(Date.now());
    setBusy(true);
    setAsk(false);
    setMsg('');
    const region = getSettings().region;
    /* Quick Play together; a custom game or Party straight in; a sandbox or the leader's computer: its room's lobby */
    const kind = view.mode === 'public' ? 'public' : view.priv.sandbox || onComputer ? 'warmup' : 'private';
    try {
      const body: Record<string, unknown> = { gid: guestId(), kind, vs };
      if (onComputer) {
        /* (loaded here: the hosted room and its bots are about 1 MB, and the Games and Friends pages import the group
           page for startGroup) */
        const { mapDefFor, startHosting } = await import('../game/hosted');
        const def = await mapDefFor(view.priv.mapId);
        if (!def) throw new Error('That map is gone. Pick another.');
        const code = await startHosting({ map: def, name: groupTitle(view.name, leader?.name), group: view.code });
        savePending(code, setupFromGroup(view.priv));
        body.where = 'hosted';
        body.hosted = code;
      }
      const r = await api<{ ask?: boolean }>(`/groups/${view.code}/start${region && region !== 'auto' ? `?region=${region}` : ''}`, { method: 'POST', body });
      if (r.ask) {
        setAsk(true);
        setStarting(0);
      } else gw.started();
      void pollGroup();
    } catch (e) {
      setMsg((e as Error).message);
      setStarting(0);
    }
    setBusy(false);
  };
  const settingUp = !!starting && !slow;

  /* ---- people ---- */
  const allowed = (m: GroupMember, col: GroupCol) => !(m.touch && (col === 'red' || col === 'blue'));
  const canMove = (m: GroupMember) => runs || m.id === view.you;
  /* a co-leader never removes the leader or another co-leader */
  const canRemove = (m: GroupMember) => lead || !(m.id === view.leader || m.co);
  const move = (m: GroupMember, col: GroupCol) => m.col !== col && void act('move', { member: m.id, col });
  const cols: BoardCol[] = GROUP_COLS.map((c) => ({
    key: c,
    label: c === 'spec' ? 'Watching' : COL_LABEL[c],
    tone: TONE[c],
    seats: view.mode === 'private' && (c === 'red' || c === 'blue') && !view.priv.sandbox ? view.priv.teamSize : undefined,
    join: you && you.col !== c && allowed(you, c) ? { label: JOIN[c], onClick: () => move(you, c) } : null,
  }));
  const items: BoardItem[] = view.members.map((m) => ({
    id: m.id,
    col: m.col,
    you: m.id === view.you,
    movable: canMove(m),
    name: m.name,
    node: <MemberLine m={m} leader={m.id === view.leader} />,
    menu: (runs && m.id !== view.you) || (m.id === view.you && m.co) ? (close) => (
      m.id === view.you ? (
        <button role="menuitem" onClick={() => { close(); void act('co', { member: m.id, on: false }); }}>Step down as co-leader</button>
      ) : (
        <>
          {GROUP_COLS.filter((c) => c !== m.col && allowed(m, c)).map((c) => (
            <button key={c} role="menuitem" onClick={() => { close(); move(m, c); }}>Move to {c === 'spec' ? 'Watching' : COL_LABEL[c]}</button>
          ))}
          {lead && m.id !== view.leader && <button role="menuitem" onClick={() => { close(); void act('co', { member: m.id, on: !m.co }); }}>{m.co ? 'Remove co-leader' : 'Make co-leader'}</button>}
          {lead && <button role="menuitem" onClick={() => { close(); void act('lead', { member: m.id }); }}>Make leader</button>}
          {canRemove(m) && (
            <TwoStep menu ask={`Remove ${m.name} from the group?`} ok="Remove" onOk={() => { close(); void act('kick', { member: m.id }); }}>
              {(arm) => <button role="menuitem" className="danger" onClick={arm}>Remove</button>}
            </TwoStep>
          )}
        </>
      )
    ) : null,
  }));
  const red = view.members.filter((m) => m.col === 'red').length, blue = view.members.filter((m) => m.col === 'blue').length;
  const ready = view.members.filter((m) => m.ready).length;

  /* ---- a game on: shown unless it's the room waiting between games (Start reuses it) ---- */
  const g = view.game;
  const showGame = !!g && (!g.warmup || !!g.hosted || !!view.priv.sandbox);
  const banner = (
    <>
      {showGame && g && (
        <div className="lb-banner" data-testid="lobby-game-on">
          <span className="lb-banner-tag">{g.warmup ? 'Lobby' : 'In game'}</span>
          <span className="lb-banner-what">
            {g.kind === 'public' ? 'Public game' : g.hosted ? `Hosted by ${g.hosted} on their computer` : party ? 'Party' : 'Custom game'}
            {g.map && <span className="muted"> · {g.map}</span>}
          </span>
          {/* a custom game's own link: works for anyone, in the group or not */}
          {g.kind === 'private' && <GameLink path={g.join} />}
          <span className="lb-banner-go">
            { }
            {kept ? (
              <>
                <Link to={keep.href} className="btn sm primary" data-testid="grp-back-game"><IconPlay size={14} />Back to game<KeptNext /></Link>
                <LeaveKept className="sm" icon={14} />
              </>
            ) : (
              <>
                {!touch && <Link to={g.join} className="btn sm primary"><IconPlay size={14} />Join</Link>}
                <Link to={g.watch} className="btn sm"><IconEye size={15} />Spectate</Link>
              </>
            )}
            {/* those allowed end the game they're in from here too (lib/group.ts canEndGame) */}
            {kept && keptGame && canEndGame(keptGame) && (
              <button className="btn sm danger" data-testid="grp-end" onClick={() => keptGame.send({ t: 'endGame' })}>{keptGame.state.phase === 'countdown' ? 'Cancel start' : 'End game'}</button>
            )}
            {/* the leader brings everyone in the group's game back here */}
            {runs && !g.warmup && <button className="btn sm" data-testid="grp-back-all" onClick={() => recallGroup()}>Back to group</button>}
          </span>
        </div>
      )}
      {ask && runs && (
        <div className="lb-banner grp-ask" role="dialog" aria-label="Same team or against each other?">
          <b className="lb-banner-what">Same team or against each other?</b>
          <span className="lb-banner-go">
            <button className="btn sm primary" onClick={() => void start('same')}>Same team</button>
            <button className="btn sm" onClick={() => void start('against')}>Against each other</button>
            <button className="btn sm ghost" onClick={() => setAsk(false)}>Cancel</button>
          </span>
        </div>
      )}
    </>
  );

  /* who can open the group, and its password: the Game section */
  const access = (
    <>
      <div className="lbm-row">
        <span>Who can open it</span>
        {/* public: people in your games can open this group from their players list */}
        <div className="seg grp-open" role="radiogroup" aria-label="Who can open this group">
          {([false, true] as const).map((o) => (
            <button key={String(o)} role="radio" aria-checked={!!view.open === o} className={!!view.open === o ? 'on' : ''} disabled={!runs && !!view.open !== o} onClick={() => runs && !!view.open !== o && void act('settings', { open: o })}>
              {o ? 'Public group' : 'Private group'}
            </button>
          ))}
        </div>
      </div>
      {lead ? (
        <div className="lbm-row"><span>Password</span><PasswordBox current={view.password ?? ''} act={act} /></div>
      ) : view.locked && <p className="lb-note"><span className="grp-locked" title="Joining needs a password"><IconLock size={14} />Password</span></p>}
    </>
  );
  const challenge = null;
  const pastN = view.past?.n ?? 0;
  const showPast = talk === 'past' && pastN > 0;
  const talkTabs = pastN > 0 ? (
    <div className="lb-tabs lb-talk-tabs" role="tablist" aria-label="Chat or past games">
      <button type="button" role="tab" aria-selected={!showPast} className={!showPast ? 'on' : ''} onClick={() => setTalk('chat')}>Chat</button>
      <button type="button" role="tab" aria-selected={showPast} className={showPast ? 'on' : ''} data-testid="lobby-past-tab" onClick={() => setTalk('past')}>Past games<span className="lb-tab-n">{pastN}</span></button>
    </div>
  ) : undefined;
  const role = isLeader ? 'Leader' : you?.co ? 'Co-leader' : '';

  const startLabel = view.mode === 'public' ? 'Play together' : view.priv.sandbox ? 'Open sandbox' : onComputer ? 'Open lobby' : party ? 'Start party' : 'Start';
  const xp = view.mode === 'private' && !view.priv.sandbox && !onComputer ? (hasCustomRules(view.priv.rules) ? 'Changed rules: no stats' : 'XP, not ranked') : '';
  /* the room waiting between games plays on from its map queue or list: say which map is next */
  /* the game can't seat everyone playing: said before Start (shared/groupSeats.ts; World seats in turns, the rest watch) */
  const playing = view.members.filter((m) => m.where === 'page' && !m.touch && m.col !== 'spec').length;
  const seatsAll = view.mode === 'public' ? lineTeamSize(view.pub.queue) * 2 : view.priv.sandbox || view.priv.party ? 0 : view.priv.teamSize * teamCountFor(BUILTIN_BY_ID[view.priv.mapId], view.priv.rules);
  const short = seatsNote(seatsAll, playing);
  const nextMap = g && g.warmup && !showGame && view.mode === 'private' && g.map && g.map !== (BUILTIN_BY_ID[view.priv.mapId]?.name ?? '') ? g.map : '';

  return (
    <div className="page grp-page lb-page lb-fit-page">
      <LobbyShell
        fit
        kind={party ? 'party' : 'group'}
        title={<GroupTitle view={view} lead={runs} act={act} />}
        meta={
          <>
            <span data-testid="lobby-count">{view.members.length} of {GROUP_MAX}</span>
            {role && <span className="lb-role">{role}</span>}
            {view.locked && !lead && <span className="lb-role" title="Joining needs a password"><IconLock size={12} />Password</span>}
            {view.admin && (
              <span className="grp-admin">
                <span className="staff-log-role r-admin">Admin</span>
                {!isLeader && <button className="btn sm" onClick={() => void act('lead', { member: view.you })}>Take lead</button>}
                <TwoStep ask="Disband? Everyone is taken out." ok="Disband" onOk={() => void act('disband').then((r) => r && leaveGroup().then(() => navigate('/')))}>
                  {(arm) => <button className="btn sm ghost grp-disband" onClick={arm}>Disband</button>}
                </TwoStep>
              </span>
            )}
          </>
        }
        actions={
          <>
            <InviteBox inline link={`${location.origin}/group/${view.code}`} code={view.code} group={view.code} friends={!!me} />
            <button className="btn sm ghost lb-leave" onClick={() => void leaveGroup().then(() => navigate('/'))}><IconOut size={15} />Leave</button>
          </>
        }
        banner={banner}
        left={
          <>
            <section className="lb-card lb-people" aria-label="Players">
              <TeamBoard
                cols={cols}
                items={items}
                touch={touch}
                canDrop={(it, col) => {
                  const m = view.members.find((x) => x.id === it.id);
                  return !!m && allowed(m, col as GroupCol);
                }}
                onDrop={(it, col) => {
                  const m = view.members.find((x) => x.id === it.id);
                  if (m) move(m, col as GroupCol);
                }}
                bots={view.mode === 'private' && !!view.priv.bots}
                empty={(c) => (c.key === 'red' || c.key === 'blue' ? (view.mode === 'private' && view.priv.bots ? 'Bots fill empty seats' : 'Nobody yet') : c.key === 'spec' ? 'Nobody watching' : 'Everyone has picked a side')}
              />
            </section>
            {showPast ? (
              <section className="panel grp-chat lb-past" aria-label="Past games">
                <div className="gs-chat-head">{talkTabs}</div>
                <div className="grp-chat-lines"><PastGames view={view} bare /></div>
              </section>
            ) : (
              <GroupChat view={view} head={talkTabs} voice />
            )}
          </>
        }
        right={
          <section className="lb-card lb-sets" aria-label="Settings">
            {/* the two ways to play: Quick Play together, or a custom game (Party is one of its modes) */}
            <div className="lb-pick" role="radiogroup" aria-label="What to play">
              {([['public', 'Play together', 'Public games', IconPlay], ['private', 'Custom game', 'Your map, mode and rules', IconGear]] as const).map(([mode, title, sub, Icon]) => (
                <button key={mode} role="radio" aria-checked={view.mode === mode} className={view.mode === mode ? 'on' : ''} disabled={!runs && view.mode !== mode} data-testid={`lobby-pick-${mode}`} onClick={() => runs && view.mode !== mode && void act('settings', { mode })}>
                  <Icon size={18} />
                  <span><b>{title}</b><small>{sub}</small></span>
                </button>
              ))}
            </div>
            {/* where a custom game runs: a row of its own under what to play (it crowded Start's bar) */}
            {runs && view.mode === 'private' && !tab && gw.show && <div className="lb-where lb-where-row" data-testid="lobby-where"><WherePick value={gw.where} onPick={gw.pick} busy={busy} pref cls={gw.cls} /></div>}
            {/* a game on: when each change applies (shared/groupNext.ts) */}
            {whenOf(view) && (
              <div className="gs-head" data-testid="gs-head">
                <span className="muted small">{view.game?.kind === 'public' ? 'Changes apply to the next game you start.' : 'Game on: some changes apply now, the rest next game.'}</span>
                <NextChip view={view} />
              </div>
            )}
            
            {view.mode === 'public' ? (
              <div className="lb-setup">
                <LobbySection title="Public game" testid="lobby-sec-qp">
                  <PublicSettings view={view} lead={runs} both={red > 0 && blue > 0} act={act} />
                </LobbySection>
                <LobbySection title="Game">
                  <div className="lb-form">
                    {access}
                    
                  </div>
                </LobbySection>
              </div>
            ) : (
              <GroupSetupForm
                view={view}
                lead={runs}
                act={act}
                mapExtra={!view.priv.sandbox && <QueueEditor queue={view.priv.queue} lead={runs} act={act} touch={touch} current={view.priv.mapId} currentName={BUILTIN_BY_ID[view.priv.mapId]?.name ?? 'Custom map'} />}
                gameExtra={<>{access}</>}
                setups={<SavedSetups view={view} runs={runs} act={act} />}
              />
            )}

          </section>
        }
        bar={
          <StartBar
            left={
              <>
                {you && !runs && (
                  <button className={`btn lb-ready${you.ready ? ' on' : ''}`} aria-pressed={you.ready} data-testid="lobby-ready" onClick={() => void act('ready', { on: !you.ready })}>
                    {you.ready ? 'Ready' : 'Ready?'}
                  </button>
                )}
                {view.members.length > 1 && <span className="lb-ready-n" data-testid="lobby-ready-n">{ready} of {view.members.length} ready</span>}
              </>
            }
            note={
              msg ? <span className="err" role="alert">{msg}</span>
              : starting && slow ? <span data-testid="lobby-slow">Still working</span>
              : runs && tabStart ? (
                <span data-testid="lobby-where-tab">
                  {tab ? 'Runs in this tab' : 'On our server'} · <button type="button" className="link" data-testid="lobby-use-server" onClick={() => setUseServer(!useServer)}>{tab ? 'Use our server' : 'Use this tab'}</button>
                </span>
              )
              : [short, nextMap && `Next: ${nextMap}`, runs ? xp : leader ? `${leader.name} starts the game` : ''].filter(Boolean).join(' · ')
            }
            start={runs ? { label: settingUp ? <><Spin size={16} />Setting up the room</> : <><IconPlay size={18} />{startLabel}</>, onClick: () => void start(), disabled: busy || settingUp } : null}
          />
        }
      />
    </div>
  );
}
