/* A custom game's own lobby in the room (pages/Play.tsx, while it warms up), as the one lobby (shared/lobbyUnifyLive.ts;
   the old panel is Play.tsx Lobby). The same layout and settings form as the group page and Party (ui/lobby/kit.tsx,
   ui/lobby/setupForm.tsx): the invite code, link and friends in the head; Red and Blue with the host's bot buttons and
   their open seats, Watching under them, dragging yourself to a side; the settings on the right with the host's saved
   setups, where it runs, its name and password in More settings; Start at their foot for the host. A group's own game never shows this: its members start from the group's lobby and come back to
   it after (Play.tsx GroupRoomWait). */
import { useEffect, useRef, useState } from 'react';
import type { GameClient } from '../../game/client';
import type { HostedPlay } from '../../pages/Play';
import { PasswordField, PlayerRow, SetupBar } from '../../pages/Play';
import { rememberSetup, setupMessage, setupOf, applyPending } from '../../lib/setup';
import { TEAM_BLUE, TEAM_GOLD, TEAM_GREEN, TEAM_RED, TEAM_SPEC, teamName, type Team } from '../../../shared/constants';
import { stateTeams, teamCountFor } from '../../../shared/fourTeams';
import { customTeamMax } from '../../../shared/bigRoomsLive';
import type { RoomSettings } from '../../../shared/protocol';
import { isHostedCode } from '../../../shared/hosted';
import { GameRulesLine } from '../gameRules';
import { ScrimLobbyNote, TeamTag, scrimSide } from '../teams';
import { LobbyWhere } from '../hostedWhere';
import { QueueList } from '../mapQueue';
import { TwoStep } from '../twoStep';
import { IconGear, IconLock, IconPlay, IconPlus } from '../icons';
import { FriendButton } from '../socialBits';
import { messageState, whisperTo } from '../../lib/whisper';
import { SignInToMessage } from '../signInMessage';
import { Link } from '../bits';
import { useGroup } from '../../lib/group';
import { navigate } from '../../lib/router';
import { leavingGame } from '../../lib/gameKeep';
import { useMe } from '../../lib/me';

/* the room's own words for a refused start (server-rs expgate.rs STAFF_START_MSG) */
const STAFF_START_LINE = 'Staff start experimental games.';
import { InviteBox, LobbyShell, StartBar, TeamBoard, type BoardCol, type BoardItem } from './kit';
import { SetupForm, type SetupPatch } from './setupForm';
import { isGroupRoom } from './groupRoom';
import { holdDraw } from '../../lib/drawHold';
export { isGroupRoom };

const TEAM_OF: Record<string, Team> = { red: TEAM_RED, blue: TEAM_BLUE, green: TEAM_GREEN, gold: TEAM_GOLD, spec: TEAM_SPEC };
const COL_OF: Record<number, string> = { [TEAM_RED]: 'red', [TEAM_BLUE]: 'blue', [TEAM_GREEN]: 'green', [TEAM_GOLD]: 'gold', [TEAM_SPEC]: 'spec' };

export function RoomLobby({ client, isHost, hosted }: { client: GameClient; isHost: boolean; hosted?: HostedPlay }) {
  const me = useMe();
  const expNoStart = !!client.room?.exp;
  const room = client.room!;
  const s = room.settings;
  /* a game on the host's computer: who could take it over (Make host) */
  const hostable = hosted?.hostable?.();
  /* the host's changes, remembered as the setup for their next private game (lib/setup.ts) */
  const set = (patch: Partial<RoomSettings>) => {
    client.send({ t: 'settings', settings: patch });
    if (isHost) rememberSetup(s, patch);
  };
  /* a game this tab just made: your last setup, once */
  const applied = useRef(false);
  useEffect(() => {
    if (!isHost || applied.current) return;
    applied.current = true;
    /* (and start at once when this tab asked for it, lib/setup.ts applyPending) */
    applyPending(room.code, (m) => client.send(m));
  }, [isHost]);
  const [hidden, setHidden] = useState(false);
  /* open, the lobby covers the warm-up: the game's frames held (lib/drawHold.ts); closed or the game started: drawn again */
  useEffect(() => (hidden ? undefined : holdDraw()), [hidden]);
  if (hidden) {
    return (
      <button className="lobby-pill" data-testid="lobby-pill" onClick={() => setHidden(false)} title="Game settings" aria-label="Game settings">
        <IconGear size={20} />
      </button>
    );
  }
  /* a game hosted on someone's computer has its own page, /h/<code> (pages/Hosted.tsx) */
  const link = `${location.origin}/${isHostedCode(room.code) ? 'h' : 'g'}/${room.code}`;
  const myTeam = client.me?.team;
  /* a scrim: only your team's side (ui/teams.tsx) */
  const canSit = (team: Team) => scrimSide(room.scrim, client.me?.tt, team);
  const players = [...client.players.values()].filter((p) => !p.spare);
  /* (4-team games, shared/fourTeams.ts: green and gold too) */
  const nt = stateTeams(client.state);
  const cols: BoardCol[] = (nt > 3 ? (['red', 'blue', 'green', 'gold', 'spec'] as const) : nt > 2 ? (['red', 'blue', 'green', 'spec'] as const) : (['red', 'blue', 'spec'] as const)).map((c) => {
    const team = TEAM_OF[c];
    return {
      key: c,
      /* (.lobby-team: the old lobby's class, kept for tests and tools) */
      className: c === 'spec' ? undefined : `lobby-team t${team}`,
      label: c === 'spec' ? 'Watching' : teamName(team),
      tone: c,
      seats: c === 'spec' ? undefined : s.teamSize,
      join: myTeam !== team && (team === TEAM_SPEC || canSit(team)) ? { label: c === 'spec' ? 'Spectate' : 'Join', onClick: () => client.send({ t: 'team', team }) } : null,
      aside: (
        <>
          {room.scrim && c !== 'spec' && <TeamTag t={room.scrim.tags[team - 1]} />}
          { }
          {isHost && c !== 'spec' && (() => {
            const here = players.filter((p) => p.team === team);
            const bots = here.filter((p) => p.bot).length;
            return (
              <span className="bot-ctl lb-stepper" role="group" aria-label={`Bots on ${teamName(team)}`}>
                <span className="lb-stepper-k">Bots</span>
                <button type="button" className="lb-step" disabled={!bots} onClick={() => client.send({ t: 'bot', team, add: false })} title="Remove a bot" aria-label={`Remove a bot from ${teamName(team)}`}>
                  <svg width={14} height={14} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.6} strokeLinecap="round" aria-hidden><path d="M5 12h14" /></svg>
                </button>
                <span className="lb-stepper-n" aria-live="polite">{bots}</span>
                <button type="button" className="lb-step" disabled={here.length >= s.teamSize} onClick={() => client.send({ t: 'bot', team, add: true })} title="Add a bot" aria-label={`Add a bot to ${teamName(team)}`}>
                  <IconPlus size={14} />
                </button>
              </span>
            );
          })()}
          {myTeam === team && c !== 'spec' && <span className="lb-here">You're here</span>}
        </>
      ),
    };
  });
  const items: BoardItem[] = players.map((p) => {
    const mod = isHost && !p.bot && p.id !== client.you && !(!client.me?.host && (p.host || p.cohost));
    return {
      id: p.id,
      col: COL_OF[p.team] ?? 'spec',
      you: p.id === client.you,
      bot: !!p.bot,
      className: 'lobby-row',
      /* you move yourself (the room has no moving others) */
      movable: p.id === client.you,
      name: p.name,
      node: <PlayerRow p={p} you={client.you} compact />,
      /* (the card has no room for the scoreboard's friend and message buttons: they're here, for anyone) */
      menu: mod || (!p.bot && p.id !== client.you) ? (close) => (
        <>
          {!p.bot && p.id !== client.you && (messageState(p) === 'signin' ? <SignInToMessage role="menuitem" onClick={close} /> : <button role="menuitem" onClick={() => { close(); whisperTo(p); }}>Message</button>)}
          {!p.bot && p.id !== client.you && p.user && <FriendButton name={p.user} className="lb-menu-friend" />}
          {mod && <>
          <button role="menuitem" onClick={() => { close(); client.send({ t: 'kick', id: p.id }); }}>Kick</button>
          <TwoStep menu ask={`Ban ${p.name} from this game?`} ok="Ban" onOk={() => { close(); client.send({ t: 'kick', id: p.id, ban: true }); }}>
            {(arm) => <button role="menuitem" className="danger" onClick={arm}>Ban</button>}
          </TwoStep>
          {hostable?.has(p.id) && (
            <TwoStep menu ask={`Make ${p.name} the host? The game moves to their computer.`} ok="Make host" danger={false} onOk={() => { close(); hosted?.makeHost?.(p.id); }}>
              {(arm) => <button role="menuitem" onClick={arm}>Make host</button>}
            </TwoStep>
          )}
          </>}
        </>
      ) : null,
    };
  });
  const humans = players.filter((p) => !p.bot).length;
  return (
    <LobbyShell
      overlay
      kind={s.party ? 'party' : 'custom'}
      title={<h2>{room.scrim ? 'Scrim' : room.name || room.mapName}</h2>}
      meta={<><span>{humans} {humans === 1 ? 'player' : 'players'}{s.locked ? ' · password' : ''}</span><GameRulesLine room={client.room} def={client.mapDef} /></>}
      actions={<InviteBox inline link={link} code={room.code ?? ''} />}
      onHide={() => setHidden(true)}
      left={
        <section className="lb-card lb-people" aria-label="Players">
          <TeamBoard
            cols={cols}
            items={items}
            bots={!!s.bots}
            canDrop={(it, col) => it.id === client.you && (col === 'spec' || canSit(TEAM_OF[col]))}
            onDrop={(_it, col) => client.send({ t: 'team', team: TEAM_OF[col] })}
            empty={(c) => (c.key === 'spec' ? 'Nobody watching' : s.bots ? 'Bots fill empty seats' : 'Nobody yet')}
          />
          {room.scrim && <ScrimLobbyNote client={client} />}
        </section>
      }
      right={
        <section className="lb-card lb-sets" aria-label="Settings">
          <SetupForm
            v={{
              mapId: room.mapId, mapName: room.mapName, party: s.party ?? null, list: s.list ?? null, pool: s.pool ?? null, minPing: s.minPing, listed: s.listed,
              timeLimitMin: s.timeLimitMin, capLimit: s.capLimit, mercy: s.mercy, teamSize: s.teamSize, bots: s.bots, botLevel: s.botLevel, botEase: s.botEase, flagReset: s.flagReset,
              gravityStyle: s.gravityStyle, switching: s.switching, rules: s.rules,
            }}
            canEdit={isHost}
            inviteOnly={!!(room.exp || room.tickRate || room.keysAhead)}
            pickedBy={players.find((p) => p.host)?.name}
            humans={players.filter((p) => !p.bot).length}
            set={(p: SetupPatch) => set(p as Partial<RoomSettings>)}
            def={client.mapDef}
            fallbackMode={room.gravity ? 'gravity' : room.mode}
            maxTeam={customTeamMax(teamCountFor(client.mapDef ?? undefined, s.rules))}
            usePool
            mapExtra={
              /* a group's map queue: the group's lobby edits it; here everyone sees it */
              s.queue && s.queue.maps.length > 0 ? (
                <div className="lobby-queue mapq">
                  <div className="mapq-head">
                    <h3>Map queue</h3>
                    <span className="mapq-count">{s.queue.maps.length}</span>
                    {s.queue.loop && <span className="mapq-tag loop">Loop</span>}
                  </div>
                  <QueueList queue={s.queue} />
                </div>
              ) : undefined
            }
            setups={isHost ? <SetupBar current={setupOf(s)} onLoad={(setup) => void setupMessage(setup, true).then(set)} mapName={(id) => (id === room.mapId ? room.mapName : id ?? '')} /> : undefined}
            mapsCount={s.queue?.maps.length || undefined}
            gameExtra={
              client.me?.host ? (
                <>
                  <label className="lb-span">
                    Game name
                    <input maxLength={32} defaultValue={room.name} onKeyDown={(e) => e.stopPropagation()} onBlur={(e) => e.target.value.trim() && e.target.value !== room.name && set({ title: e.target.value })} placeholder="Game name" aria-label="Game name" />
                  </label>
                  <div className="lbm-row"><span>Password</span><PasswordField locked={!!s.locked} onSave={(pw) => set({ password: pw })} /></div>
                  {/* where it runs: our server or the host's computer (ui/hostedWhere.tsx) */}
                  <div className="lb-span"><LobbyWhere client={client} /></div>
                </>
              ) : s.locked ? (
                <p className="lb-note lb-span"><IconLock size={13} /> This game has a password.</p>
              ) : null
            }
          />
        </section>
      }
      bar={
        <StartBar
          note={room.scrim ? null : expNoStart ? STAFF_START_LINE : isHost ? null : room.cup ? `${room.cup}: starts when both teams are in, or 5 minutes after the room opened.` : 'Waiting for the host to start.'}
          start={!room.scrim && isHost ? { label: <><IconPlay size={18} />{s.party ? 'Start party' : 'Start game'}</>, onClick: () => client.send({ t: 'start' }), disabled: expNoStart, testid: 'lobby-start' } : null}
        />
      }
    />
  );
}

/* ---------- a group's own game (the one lobby is the group's page) ---------- */

/* While the group's game waits for everyone (Start sent them all here): a note, and Start now for the host. After the
   game (the room back in its lobby, not Party's next round): back to the group's lobby. */
export function GroupRoomWait({ client, isHost }: { client: GameClient; isHost: boolean }) {
  useGroup();
  const st = client.state;
  const played = useRef(false);
  const live = st.phase === 'countdown' || st.phase === 'playing' || st.phase === 'overtime';
  if (live) played.current = true;
  const mine = isGroupRoom(client);
  const code = new URLSearchParams(location.search).get('group');
  const back = mine && played.current && st.phase === 'warmup' && !client.end;
  useEffect(() => {
    if (!back || !code) return;
    /* out of the room for good, not kept behind the group page (lib/gameKeep.ts): the next Start brings everyone back
       in, and the room counts them arriving (room.ts startWhen) */
    leavingGame();
    navigate(`/group/${code}`, false, true);
  }, [back]);
  if (!mine || live || client.end || st.phase !== 'warmup' || played.current) return null;
  return (
    <div className="lb-wait" data-testid="lobby-wait" role="status">
      <span className="lb-wait-dot" aria-hidden />
      <span>Starting when everyone’s in</span>
      {isHost && <button className="btn sm primary" data-testid="lobby-start-now" onClick={() => client.send({ t: 'start' })}>Start now</button>}
      <Link to={`/group/${code}`} className="btn sm ghost">Lobby</Link>
    </div>
  );
}
