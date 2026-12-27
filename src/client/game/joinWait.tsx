/* The wait between opening a game and seeing its map (Play.tsx), as steps (ui/loadWait.tsx):
   - Quick Play and Watch: Connecting (your account), Finding a game (the socket opens once home base picked a room),
     Loading map (the room's first message carries the map)
   - a game by link or from a group: Connecting, Joining the game, Loading map
   - either, sent to a Backup Server that is starting for it (client.ts booting, server/rustBackup.ts): Connecting,
     Starting a Backup Server, Loading map; past 8 s the usual "Still working", never a countdown. While that room's
     region's Dedicated server boots (GET /api/hosts wake, as the server list has it), a second line: "Dedicated server
     starting, about 2 min"
   - a game in this tab (practice, the Sandbox, the editor's Play here, hosting): Loading map (the page fetched it
     before the game, so it's done here), Loading the game (the room's module downloading), Starting the room (compiling it), Starting (its first message)
   The socket gives no event for opening, so this looks ten times a second while it's up. A socket that closes, or an
   error from the server before the map, is a hard failure: what the server said, with Retry and Back. A game with
   all the spectators it can take (shared/spectators.ts) offers another game to spectate, or Quick Play, instead. The
   Rust test room's link (shared/rustTest.ts) that can't go there (off, down, full, another version, no invite) says
   "Rust test room unavailable" and why, and offers Retry, and a normal game only as a plainly named second choice. */
import { useEffect, useState, type ReactNode } from 'react';
import type { GameClient } from './client';
import { LoadWait, SLOW_MS, useSlow } from '../ui/loadWait';
import { SPECTATORS_FULL_MSG } from '../../shared/spectators';
import { RUST_PLAY_NORMAL, RUST_UNAVAILABLE } from '../../shared/rustTest';
import { PROTOCOL_VERSION } from '../../shared/protocol';
import { freshLoad, mine, requestUpdate } from '../lib/autoUpdate';
import { joinerPatch, useHostsWake } from '../lib/joiner';
import { setSettings } from '../lib/settings';
import { dedicatedBootEta } from '../lib/nearWaitRule';
import { t } from '../../i18n/t/game';
import { arrivalFor } from '../lib/joinerArrival';
import { navigate } from '../lib/router';
import { JoinerView } from '../ui/joinerView';
import { findAnotherPath, pressRetry, presses, tryHelp } from './tryAgain';
import { roomRsStage } from '../../server/rsRoomSource';
import { lastGame } from './joinUrl';

export type JoinKind = 'quick' | 'watch' | 'join' | 'local';

const STEPS: Record<JoinKind, string[]> = {
  quick: ['Connecting', 'Finding a game', 'Loading map'],
  watch: ['Connecting', 'Finding a game', 'Loading map'],
  join: ['Connecting', 'Joining the game', 'Loading map'],
  local: ['Loading map', 'Loading the game', 'Starting the room', 'Starting'],
};

const BOOT_STEP = 'Starting a Backup Server';
/* the joiner's card on the game page (above): the usual error screen past this long without the game (a Backup Server
   starting, longer) */
const ARRIVAL_HARD_MS = 45_000;
const ARRIVAL_BOOT_HARD_MS = 150_000;
const ARRIVAL_HUNG_MSG = 'The game took too long to load.';
const BOOT_STEPS = ['Connecting', BOOT_STEP, 'Loading map'];

function joinStep(kind: JoinKind, client: GameClient | null) {
  const steps = STEPS[kind];
  if (kind === 'local') return { steps, step: client && client.ws.readyState === 1 ? steps[3] : ['idle', 'download'].includes(roomRsStage()) ? steps[1] : steps[2] };
  if (!client) return { steps, step: steps[0] };
  if (client.booting) return { steps: BOOT_STEPS, step: BOOT_STEP };
  return { steps, step: client.ws.readyState === 1 ? steps[2] : steps[1] };
}

export function JoinWait({ client, kind, back, children, variant = 'over', rust = false }: { client: GameClient | null; kind: JoinKind; back: string | (() => void); children?: ReactNode; variant?: 'over' | 'full'; rust?: boolean }) {
  const [, tick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => tick((n) => n + 1), 100);
    return () => clearInterval(t);
  }, []);
  const { steps, step } = joinStep(kind, client);
  /* (a password ask is Play's own screen) */
  const failed = !!client && !client.map && !client.needPassword && (client.closed || !!client.error);
  /* the game server is on a newer protocol than this page (client.ts outdated): load the new version at once, the same
     address (lib/autoUpdate.ts, once per version); the loop guard spent: say so */
  const outdated = failed && !!client?.outdated;
  const [loading, setLoading] = useState(false);
  useEffect(() => {
    if (outdated) setLoading(requestUpdate('proto', `proto:${PROTOCOL_VERSION}:${mine ?? ''}`, (how) => void (how === 'fresh' ? freshLoad() : location.reload())));
  }, [outdated]);
  const [arrival] = useState(() => (kind === 'local' ? null : arrivalFor(client?.room?.id ?? new URLSearchParams(location.search).get('room'))));
  const [mounted] = useState(() => Date.now());
  const slow = useSlow(SLOW_MS);
  const hung = !!arrival && Date.now() - mounted >= (client?.booting ? ARRIVAL_BOOT_HARD_MS : ARRIVAL_HARD_MS);
  /* (a player's Retry is a fresh attempt, as a refresh; after two that didn't get in, the plain words and Find another
     game first: game/tryAgain.ts) */
  const help = failed && kind !== 'local' && !outdated && !client!.regionsOut && !rust && client!.error !== SPECTATORS_FULL_MSG ? tryHelp({ presses: presses().length, said: client!.error, watch: kind === 'watch' }) : null;
  const error = outdated && loading ? null : outdated ? 'This page is out of date. Reload to play.' : help ? help.line : failed ? (client!.regionsOut ? t('game.joinWait.regionsOut') : client!.error ?? 'The connection closed before the game loaded.') : hung ? ARRIVAL_HUNG_MSG : null;
  if (arrival && !error) {
    const lines = [arrival.line, step === BOOT_STEP ? step : '', slow ? 'Still working' : ''].filter(Boolean);
    return (
      <JoinerView q="casual" what="Casual · Capture the flag" o={{ state: 'starting', head: 'Game found', lines, out: 'back', ...(slow ? { primary: 'retry' as const } : {}) }} onAct={() => location.reload()} cont games={{ hard: true, skip: arrival.room }} onOut={typeof back === 'function' ? back : () => navigate(back)}>
        {step === BOOT_STEP && client?.bootRegion ? <DedicatedBoot region={client.bootRegion} /> : null}
      </JoinerView>
    );
  }
  return (
    <LoadWait variant={variant} step={step} steps={steps} error={error} errorTitle={kind === 'local' ? 'Couldn’t start' : rust ? RUST_UNAVAILABLE : 'Couldn’t join'} back={back} onRetry={onRetry} errorActions={error === SPECTATORS_FULL_MSG ? <SpecFullActions /> : failed && client?.regionsOut ? <AnyRegion /> : rust ? <RustActions /> : help?.find ? <FindAnother room={client?.room?.id ?? new URLSearchParams(location.search).get('room') ?? lastGame()} back={back} /> : undefined}>
      {step === BOOT_STEP && client?.bootRegion ? <DedicatedBoot region={client.bootRegion} /> : null}
      {children}
    </LoadWait>
  );
}

/* Retry: a fresh attempt, counted, one an attempt; offline, when the network is back (game/tryAgain.ts) */
const onRetry = () => void pressRetry();

/* after two presses that didn't get in: another game first, then Retry and Back */
function FindAnother({ room, back }: { room: string | null | undefined; back: string | (() => void) }) {
  return (
    <>
      <button type="button" className="btn sm primary" data-testid="join-find" onClick={() => (location.href = findAnotherPath(room))}>Find another game</button>
      <button type="button" className="btn sm" data-testid="load-retry" onClick={onRetry}>Retry</button>
      <button type="button" className="btn sm ghost" data-testid="load-back" onClick={() => (typeof back === 'function' ? back() : navigate(back))}>Back</button>
    </>
  );
}

/* the room's region's Dedicated server booting meanwhile: about how long (mounted only while a Backup Server starts,
   so /api/hosts is asked only then) */
function DedicatedBoot({ region }: { region: string }) {
  const { wake } = useHostsWake();
  const eta = dedicatedBootEta(wake, region);
  return eta === null ? null : <p className="lw-msg" data-testid="join-dedicated-boot">{t('game.joinWait.dedicatedStarting', { n: eta })}</p>;
}

/* a game with all the spectators it can take: another public game to spectate (not this one), or Quick Play (a fresh
   page load each, so the game page starts its join over) */
function SpecFullActions() {
  const room = new URLSearchParams(location.search).get('room');
  const other = room && /^pub-[a-z0-9_-]{3,80}$/.test(room) ? `/watch?new=${encodeURIComponent(room)}` : '/watch';
  return (
    <>
      <button type="button" className="btn sm primary" data-testid="spec-full-other" onClick={() => (location.href = other)}>Spectate another game</button>
      <button type="button" className="btn sm ghost" data-testid="spec-full-play" onClick={() => (location.href = '/play')}>Play</button>
    </>
  );
}

/* no server in the ticked regions could take the join (worker.ts match): one click to All regions, the page's join
   again without this game's own ?region= */
function AnyRegion() {
  const go = () => {
    setSettings(joinerPatch([]));
    const u = new URL(location.href);
    u.searchParams.delete('region');
    location.href = u.toString();
  };
  return <button type="button" className="btn sm primary" data-testid="regions-out-any" onClick={go}>{t('game.joinWait.anyRegion')}</button>;
}

/* the Rust test room couldn't take you: try it again, or, named as such, a normal game (a fresh page load without its
   marker) */
function RustActions() {
  return (
    <>
      <button type="button" className="btn sm primary" data-testid="rust-retry" onClick={() => location.reload()}>Retry</button>
      <button type="button" className="btn sm ghost" data-testid="rust-play" onClick={() => (location.href = '/play')}>{RUST_PLAY_NORMAL}</button>
    </>
  );
}
