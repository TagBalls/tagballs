import { useEffect, useRef, useState } from 'react';
import { navigate } from '../lib/router';
import { isGamePath } from '../lib/social';
import { useMe } from '../lib/me';
import { REGION_LABEL, setSettings } from '../lib/settings';
import { useFrameGame, frameGameNow } from '../lib/playWindow';
import { abandonOnline, keptHref, leavingGame } from '../lib/gameKeep';
import type { GameClient } from '../game/client';
import { prefetchRoomRs } from '../lib/physicsReady';
import { serverNow } from '../lib/serverClock';
import { clearLookErr, joinReady, leaveLine, playBotsNow, setLookBye, startLook, useWaitLine, waitState } from '../lib/waitLine';
import { clearRankedErr, joinRanked, leaveRanked, rankedState, startRanked, useRanked } from '../lib/rankedLine';
import { rankedOn } from '../lib/rankedOn';
import { rankedPicked } from '../lib/rankedGames';
import { JOINER_PATH, casualOf, gameOver, joinerHref, joinerQ, rankedOf, type JoinerPrimary } from '../lib/joinerPage';
import { joinerKeepsLine, markArrival, markJoinerHide } from '../lib/joinerArrival';
import { isJoinerRoom } from '../../shared/joinerRules';
import { moreText, rankedGameName, useRankedSummary } from '../ui/rankedSummary';
import { JoinerView } from '../ui/joinerView';

/* a Casual joiner game whose game the room said is over, on its fresh word (lib/joinerPage.ts gameOver) */
const joinerOver = (g: GameClient) => !g.dead && !g.closed && !!g.room && isJoinerRoom(g.room.id) && gameOver({ phase: g.state.phase, endedSeen: g.endedSeen, heardAt: g.heardAt }, Date.now());
/* in a game this page would take you out of: a joiner game not over, a game with people, a cup or scrim match */
/* (a game left on purpose, its client dead, is no game: lib/gameKeep.ts abandonOnline) */
const inGameOf = (g: GameClient | null, block: string | undefined) => !!g && !g.dead && !g.closed && !!g.room && (isJoinerRoom(g.room.id) ? !joinerOver(g) : block === 'people' || block === 'match');

/* (dev builds only: a browser test holds a found game on this page for its frame, scripts/joiner-page-e2e.mjs) */
const holdFound = () => !!import.meta.env?.DEV && !!(globalThis as { __TB_JOIN_HOLD?: boolean }).__TB_JOIN_HOLD;

export default function Joiner() {
  const q = joinerQ(location.search);
  /* (the ranked corner's chips, a lock or a break, say what this page says: off while it shows; its ready card stays) */
  useEffect(() => {
    document.documentElement.classList.add('on-joiner');
    return () => document.documentElement.classList.remove('on-joiner');
  }, []);
  return q === 'ranked' ? <RankedJoin /> : <CasualJoin />;
}

function CasualJoin() {
  const w = useWaitLine();
  const g = useFrameGame();
  const [started, setStarted] = useState(false);
  const where = useRef<string | undefined>(undefined);
  const inGame = inGameOf(g, w.block);
  useEffect(() => {
    /* (mounted with the address already off this page, on the way into a found game: nothing to start, nothing to
       leave. App.tsx keeps one mount per joiner address, shared/joinerPageLive.ts joinerKeyOf; this is the second lock, and a
       dev build counts it for scripts/play-again-e2e.mjs) */
    if (location.pathname !== JOINER_PATH) {
      if (import.meta.env?.DEV) (globalThis as { __TB_JOINER_LATE?: number }).__TB_JOINER_LATE = ((globalThis as { __TB_JOINER_LATE?: number }).__TB_JOINER_LATE ?? 0) + 1;
      return;
    }
    prefetchRoomRs();
    let jg = frameGameNow();
    const s = waitState();
    if (jg && joinerOver(jg)) {
      /* (the kept game let go as a Leave does, whether or not App has marked it away yet: App.tsx GameKeep) */
      leavingGame();
      abandonOnline();
      /* (and the left game's page no longer speaks for this tab: a game found now goes straight in, as after the Leave
         button's fresh load, never through the found-while-playing check, lib/waitLine.ts joinReady) */
      setLookBye(null);
    }
    const busy = inGameOf(jg, s.block);
    if (!busy) {
      setSettings({ playMode: 'ctf' });
      if (!(s.want && s.look) && !s.ready) void startLook('any', { j2: true });
      setStarted(true);
    }
    /* (gone by a full load while in line: the next page decides, lib/joinerArrival.ts joinerLeftByLoad) */
    const hide = () => {
      const n = waitState();
      markJoinerHide(!!(n.want && n.look));
    };
    const show = () => markJoinerHide(false);
    window.addEventListener('pagehide', hide);
    window.addEventListener('pageshow', show);
    return () => {
      window.removeEventListener('pagehide', hide);
      window.removeEventListener('pageshow', show);
      /* (still in line as the page goes: kept only for a reload, Spectate or the game this tab is in; any other page,
         another game included, is out of the line, as Stop looking, however it was reached: lib/joinerArrival.ts) */
      const n = waitState();
      const fg = frameGameNow();
      if (n.want && n.look && !joinerKeepsLine(location.pathname + location.search, { game: keptHref(), room: fg && !fg.closed ? fg.room?.id : null })) void leaveLine({ stop: true });
    };
  }, []);
  /* a game found: straight in, and the game page's wait for it keeps this screen (lib/joinerArrival.ts) */
  useEffect(() => {
    if (w.ready?.look && !holdFound()) {
      markArrival(w.ready.room, [w.ready.n > 0 ? `${w.ready.n} ${w.ready.n === 1 ? 'player' : 'players'}` : '', where.current ?? ''].filter(Boolean).join(' · '));
      joinReady();
    }
  }, [w.ready]);
  if (w.view?.you?.at) where.current = REGION_LABEL[w.view.you.at];
  const o = casualOf({ want: w.want, look: w.look, busy: w.busy, ready: w.ready, view: w.view, lookErr: w.lookErr, lost: w.lost, started, inGame, where: where.current, region: (id) => REGION_LABEL[id] ?? id }, serverNow());
  const act = (p: JoinerPrimary) => {
    if (p === 'retry') {
      clearLookErr();
      void startLook('any', { j2: true });
      setStarted(true);
    } else if (p === 'bots') void playBotsNow();
    else if (p === 'game') navigate(keptHref() || '/games');
  };
  /* (the live games under the card: picking one in this tab leaves the line as the page goes, above; one opened in a new
     tab (Cmd, Ctrl, Shift or middle click) leaves it here at once. Spectate keeps the place) */
  return <JoinerView q="casual" what="Casual · Capture the flag" o={o} onAct={act} games={{ onNewTab: () => void leaveLine({ stop: true }) }} />;
}

function RankedJoin() {
  const s = useRanked();
  const me = useMe();
  const on = rankedOn();
  const [started, setStarted] = useState(false);
  const sum = useRankedSummary(5000, on, s.rk);
  const known = me !== undefined;
  useEffect(() => {
    if (!on) return;
    /* (the line's poll and a reload's kept line: before looking at whether we are in it) */
    startRanked();
    prefetchRoomRs();
    return () => {
      if (!isGamePath() && rankedState().rk?.s === 'line') void leaveRanked();
    };
  }, []);
  useEffect(() => {
    if (!on || !known || started) return;
    /* (signed out, too new, too few games or locked out: the page says so and asks World nothing) */
    const o = rankedOf({ on, me, rk: rankedState(), started: false }, Date.now());
    if (o.state === 'signedout' || o.state === 'blocked' || o.state === 'failed') return;
    setStarted(true);
    if (o.state === 'joining') void joinRanked();
  }, [known]);
  const went = s.rk?.s === 'play' && s.went === s.rk.room;
  const o = rankedOf({ on, me, rk: s, more: sum ? moreText(sum) : null, started, went }, Date.now());
  const act = (p: JoinerPrimary) => {
    if (p === 'retry') {
      clearRankedErr();
      setStarted(true);
      void joinRanked();
    } else if (p === 'signin') navigate('/account');
    else if (p === 'casual') navigate(joinerHref('casual'), true);
    else if (p === 'game' && s.rk?.s === 'play') navigate(`/g/${encodeURIComponent(s.rk.room)}`);
  };
  const what = `Ranked · ${rankedPicked().map(rankedGameName).join(', ')}`;
  return <JoinerView q="ranked" what={what} o={o} onAct={act} />;
}

