/* "This game's rules" (shared/gameRules.ts) on screen: the card over the score bar's map name, the Tab line, the toast
 when a game starts, the lobby line and the map page line. Nothing shows when the game is normal. */
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import type { MapDef } from '../../shared/map';
import type { RoomInfo } from '../../shared/protocol';
import { mapGameSettings } from '../../shared/mapGame';
import { briefRules, gameRules, rulesHeading, rulesLine, type GameRule } from '../../shared/gameRules';
import type { GameClient } from '../game/client';
import { makerLine } from '../lib/mapInfo';
import { modeCallout } from './modeBanner';
import { isRankedGame } from './rankedBadge';
import './gameRules.css';

/* the list for a room on a map (custom games read the room's settings) */
function rulesOf(room: RoomInfo | null | undefined, def: MapDef | null | undefined): GameRule[] {
  if (!room || !def) return [];
  const s = room.settings;
  return gameRules({
    def,
    isPrivate: room.private,
    settings: room.private ? { rules: s.rules, timeLimitMin: s.timeLimitMin, capLimit: s.capLimit, mercy: s.mercy, flagReset: s.flagReset, gravityStyle: s.gravityStyle, sandbox: !!s.sandbox || !!room.sandbox } : undefined,
  });
}

/* (the game page renders often: work it out again only when the map or the settings change) */
function useGameRules(room: RoomInfo | null | undefined, def: MapDef | null | undefined): GameRule[] {
  const s = room?.settings;
  const key = room && def ? JSON.stringify([room.private, s?.rules, s?.timeLimitMin, s?.capLimit, s?.mercy, s?.flagReset, s?.gravityStyle, s?.sandbox, !!room.sandbox]) : '';
  return useMemo(() => rulesOf(room, def), [key, def]); // eslint-disable-line react-hooks/exhaustive-deps
}

const titleOf = (list: readonly GameRule[]) => `${rulesHeading(list)}’s rules`;

/* the card: every rule, where it came from (custom games), what it does, and whose map it is */
function GameRulesCard({ list, def }: { list: readonly GameRule[]; def?: MapDef | null }) {
  const by = def ? makerLine(def) : '';
  return (
    <div className="gr-box" data-testid="rules-card">
      <div className="gr-head">
        <b>{titleOf(list)}</b>
        {def && <span className="gr-map">{def.name}{by ? ` by ${by}` : ''}</span>}
      </div>
      <ul className="gr-list">
        {list.map((r) => (
          <li key={r.id} className="gr-item">
            <span className="gr-text">{r.text}</span>
            {r.from && <span className={`gr-from ${r.from}`} title={r.from === 'map' ? 'The map’s own setting' : 'The host’s pick'}>{r.from === 'map' ? 'Map' : 'Host'}</span>}
            {r.tip && <span className="gr-tip">{r.tip}</span>}
          </li>
        ))}
      </ul>
    </div>
  );
}

/* the card in a layer over the page, beside what opened it: above it in the lower half of the screen, below it in the
   upper half, kept inside the window */
function RulesPop({ anchor, list, def, onEnter, onLeave }: { anchor: RefObject<HTMLElement | null>; list: readonly GameRule[]; def?: MapDef | null; onEnter?: () => void; onLeave?: () => void }) {
  const [pos, setPos] = useState<CSSProperties | null>(null);
  useLayoutEffect(() => {
    let raf = 0;
    const place = () => {
      const r = anchor.current?.getBoundingClientRect();
      if (!r) return void (raf = requestAnimationFrame(place));
      const half = Math.min(170, innerWidth / 2 - 8);
      const x = Math.max(8 + half, Math.min(innerWidth - 8 - half, r.left + r.width / 2));
      setPos(r.top + r.height / 2 > innerHeight / 2 ? { left: x, bottom: innerHeight - r.top + 8 } : { left: x, top: r.bottom + 8 });
    };
    place();
    addEventListener('resize', place);
    return () => {
      cancelAnimationFrame(raf);
      removeEventListener('resize', place);
    };
  }, [anchor]);
  return createPortal(
    <div className="gr-pop" style={pos ?? { visibility: 'hidden' }} onMouseEnter={onEnter} onMouseLeave={onLeave} role="dialog" aria-label={titleOf(list)}>
      <GameRulesCard list={list} def={def} />
    </div>,
    document.body,
  );
}

/* open on hover, or pinned by a click (touch screens, or to keep it); a click outside closes a pinned one */
function usePop() {
  const [open, setOpen] = useState<'' | 'hover' | 'pin'>('');
  const ref = useRef<HTMLElement | null>(null);
  const shut = useRef<ReturnType<typeof setTimeout>>(undefined);
  const enter = () => {
    clearTimeout(shut.current);
    setOpen((o) => o || 'hover');
  };
  const leave = () => {
    clearTimeout(shut.current);
    shut.current = setTimeout(() => setOpen((o) => (o === 'hover' ? '' : o)), 160);
  };
  const toggle = () => setOpen((o) => (o === 'pin' ? '' : 'pin'));
  useEffect(() => {
    if (open !== 'pin') return;
    const down = (e: PointerEvent) => {
      const t = e.target as Node;
      if (ref.current?.contains(t) || (t as Element).closest?.('.gr-pop')) return;
      setOpen('');
    };
    addEventListener('pointerdown', down, true);
    return () => removeEventListener('pointerdown', down, true);
  }, [open]);
  useEffect(() => () => clearTimeout(shut.current), []);
  return { open, ref, enter, leave, toggle, close: () => setOpen('') };
}

/* One line, "Rules Jump on · Mystery powerups · Respawn 1 s", and "more" for the card. The Tab scoreboard and the lobby. */
export function GameRulesLine({ room, def, max = 3 }: { room: RoomInfo | null | undefined; def: MapDef | null | undefined; max?: number }) {
  const list = useGameRules(room, def);
  const pop = usePop();
  const brief = briefRules(list);
  if (!brief.length) return null;
  const { text, more } = rulesLine(brief, max, ' · ');
  return (
    <span className="gr-line" data-testid="rules-line">
      <span className="gr-k">Rules</span>
      <span className="gr-line-text">{text}</span>
      <button type="button" ref={pop.ref as RefObject<HTMLButtonElement>} className="gr-more" data-testid="rules-more" aria-expanded={!!pop.open} onClick={pop.toggle}>
        {more ? `${more} more` : 'more'}
      </button>
      {pop.open === 'pin' && <RulesPop anchor={pop.ref} list={list} def={def} />}
    </span>
  );
}

const TOAST_MS = 5000;

/* When a game starts (the countdown) on a map or with rules that change something, a few seconds of "This map: Jump on,
   Mystery powerups, 2 more". Joining a game already on shows it once for that map. */
export function GameRulesToast({ client }: { client: GameClient }) {
  const room = client.room;
  const def = client.mapDef;
  const list = briefRules(useGameRules(room, def));
  const phase = client.state.phase;
  const last = useRef<{ phase?: string; map?: string }>({});
  const [show, setShow] = useState<{ key: number; until: number; below?: boolean } | null>(null);
  useEffect(() => {
    const was = last.current;
    const map = def?.id;
    const fresh = map !== was.map;
    /* (a ranked game's countdown is its intro's: the rules come at kickoff instead, ui/rankedBadge.tsx RankedCountQuiet) */
    const ranked = isRankedGame(client.state);
    const started = ranked ? phase === 'playing' && was.phase === 'countdown' && !fresh : phase === 'countdown' && (was.phase !== 'countdown' || fresh);
    /* (joining mid-game, or a map that changed under a game that's on) */
    const joined = fresh && (phase === 'playing' || phase === 'overtime');
    last.current = { phase, map };
    /* (under the mode's name when that shows too, ui/modeBanner.tsx) */
    if ((started || joined) && list.length) setShow({ key: Date.now(), until: performance.now() + TOAST_MS, below: started && !ranked && !!modeCallout(client) });
    else if (fresh) setShow(null);
  }, [phase, def?.id, list.length]);
  useEffect(() => {
    if (!show) return;
    const id = setTimeout(() => setShow(null), Math.max(0, show.until - performance.now()));
    return () => clearTimeout(id);
  }, [show]);
  if (!show || !list.length) return null;
  const { text, more } = rulesLine(list, 3);
  return (
    <div key={show.key} className={`gr-toast${show.below ? ' below-mode' : ''}`} role="status" data-testid="rules-toast">
      <span className="gr-toast-k">{rulesHeading(list)}</span>
      <span>{text}{more ? `, ${more} more` : ''}</span>
    </div>
  );
}

/* The map page: what the map changes in every game, and what its own custom-game settings add (the powerups have
   their own line there) */
export function MapRulesLine({ def }: { def: MapDef }) {
  const { always, custom } = useMemo(() => {
    const skip = new Set(['pu', 'pu+', 'pu-', 'puReroll']);
    const pub = briefRules(gameRules({ def, isPrivate: false })).filter((r) => !skip.has(r.id));
    const seen = new Set(pub.map((r) => r.text));
    const priv = briefRules(gameRules({ def, isPrivate: true, settings: mapGameSettings(def.game, def) })).filter((r) => !skip.has(r.id) && !seen.has(r.text));
    return { always: pub, custom: priv };
  }, [def]);
  if (!always.length && !custom.length) return null;
  return (
    <p className="map-pu-line small" data-testid="map-rules-line">
      <span className="k">Rules</span> {always.map((r) => r.text).join(' · ')}
      {custom.length > 0 && <span className="muted">{always.length ? ' · custom games: ' : 'Custom games: '}{custom.map((r) => r.text).join(' · ')}</span>}
    </p>
  );
}
