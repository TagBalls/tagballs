/* Play here: roll around the map you're editing, right in the editor. The map as it is now (unsaved changes
 included) goes into the same in-tab game as offline practice and the tutorial (game/inTab.ts): the real server Room,
 stepped by GameHost in a Web Worker (its rules here in game/editorPlayCore.ts), and a normal GameClient drawn by the
 normal game page (pages/Play.tsx). It's a private game
 left in warmup, so nothing ends, scores or saves. No bots unless asked: the other team, or both.
 The editor stays mounted underneath, hidden, so leaving (the button or E; Esc is the game's settings menu) finds
 it exactly as it was: same map, zoom, scroll, tool, undo history and draft. Live edit (L, editor/liveEdit.tsx) changes
 the map while you play: every change to the editor's map (yours, or a co-editor's) goes to the room a moment later,
 under the balls where they are (Room.editInPlace). */
import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { parseMap, type MapDef } from '../../shared/map';
import { TEAM_BLUE, TEAM_RED, type Team } from '../../shared/constants';
import { localUser } from '../game/localBits';
import { InTab } from '../game/inTab';
import type { BotFill, PlayStart } from '../game/editorPlayCore';
import { setMusicMode } from '../game/music';
import { useMe } from '../lib/me';
import { getSettings } from '../lib/settings';
import { IconBot, IconCheck, IconPencil } from '../ui/icons';
import { IFit, IPaint, ITurnL } from './icons';
import { t as te } from '../../i18n/t/editor';
import { TEST_ZOOM_STEP, onTestZoom, setTestZoomT, testZoomT, wheelStep } from './testZoom';
import Play, { type LocalPlay } from '../pages/Play';
import { LIVE_KEY, gameHasKey } from './liveKey';
import type { LiveHost } from './liveEdit';
import { lazyPart } from '../ui/lazyPart';
/* Live edit loads when it first opens (it brings the Free objects tool: editor/toolLoad.ts); its styles stay here */
const LiveEdit = lazyPart(() => import('./liveEdit').then((m) => m.LiveEdit));
import './liveEdit.css';
import './itemPadEdit.css';
import './playHere.css';

/* the key that starts playing in the editor, and stops (unless the game has it bound) */
export const PLAY_KEY = 'KeyE';
/* R starts the run over from your start point (unless the game has it bound) */
const RESTART_KEY = 'KeyR';

export type { PlayStart } from '../game/editorPlayCore';
const BOT_LABEL: Record<BotFill, string> = { none: 'No bots', other: 'Other team', both: 'Both teams' };
const BOT_TIPS: Record<BotFill, string> = { none: 'Just you on the map.', other: 'Bots fill the team you’re not on, up to the team size.', both: 'Bots fill both teams, yours too, up to the team size.' };

/* the last run's path, in tiles: one list per life (a pop starts a new one) */
let trail: [number, number][][] = [];
let trailOn = true;
const trailSubs = new Set<() => void>();
const trailTell = () => trailSubs.forEach((f) => f());
export const usePlayTrail = () =>
  useSyncExternalStore(
    (f) => {
      trailSubs.add(f);
      return () => trailSubs.delete(f);
    },
    () => (trailOn && trail.length ? trail : null),
  );
export const playTrailOn = () => trailOn;
/* a run's path is kept (shown or not) */
export const hasPlayTrail = () => trail.length > 0;
export function setPlayTrailOn(v: boolean) {
  trailOn = v;
  trailTell();
}
/* forget the last run's path */
export function clearPlayTrail() {
  trail = [];
  trailTell();
}
/* the path as a soft line that fades from where you started to where you ended (older lives fainter), with a dot
   where each life began */
export function drawPlayTrail(g: CanvasRenderingContext2D, lives: [number, number][][] | null) {
  if (!lives?.length) return;
  g.save();
  /* butt ends, so the faded pieces meet without darker dots where they overlap */
  g.lineJoin = 'round';
  g.lineCap = 'butt';
  g.lineWidth = 0.12;
  lives.forEach((life, li) => {
    if (life.length < 2) return;
    /* the last life full strength, each earlier one a little fainter */
    const lifeK = Math.max(0.3, 1 - (lives.length - 1 - li) * 0.25);
    /* a few runs of segments per alpha step keep it light on long paths */
    const steps = Math.min(24, life.length - 1);
    for (let k = 0; k < steps; k++) {
      const a = Math.floor((k * (life.length - 1)) / steps), b = Math.floor(((k + 1) * (life.length - 1)) / steps);
      g.beginPath();
      g.moveTo(life[a][0], life[a][1]);
      for (let i = a + 1; i <= b; i++) g.lineTo(life[i][0], life[i][1]);
      g.strokeStyle = `rgba(255, 210, 63, ${(0.12 + 0.68 * ((k + 1) / steps)) * lifeK})`;
      g.stroke();
    }
    g.fillStyle = `rgba(255, 210, 63, ${0.95 * lifeK})`;
    g.beginPath();
    g.arc(life[0][0], life[0][1], 0.16, 0, Math.PI * 2);
    g.fill();
  });
  g.restore();
}

/* the start you'll play from, a ring with a small flag pole */
export function drawPlayStart(g: CanvasRenderingContext2D, s: PlayStart | null) {
  if (!s?.cell) return;
  const [x, y] = [s.cell[0] + 0.5, s.cell[1] + 0.5];
  g.save();
  g.strokeStyle = s.team === TEAM_RED ? '#ff6b81' : '#5cb2ff';
  g.lineWidth = 0.08;
  g.setLineDash([0.16, 0.1]);
  g.beginPath();
  g.arc(x, y, 0.42, 0, Math.PI * 2);
  g.stroke();
  g.restore();
}

/* local games open right now (the e2e check reads it to make sure leaving closes them) */
let openGames = 0;
/* (and the live game, for scripts/live-edit-e2e.mjs and rs-room-editor-e2e.mjs: your ball, the map the game has) */
const dev: { game: InTab<'editor'> | null } = { game: null };
if (import.meta.env.DEV)
  (window as unknown as { __playHere?: unknown }).__playHere = {
    open: () => openGames,
    you: () => {
      const c = dev.game?.client;
      const b = c?.simBalls().find((x) => x.id === c.you);
      return b ? { x: b.x, y: b.y, alive: b.alive } : null;
    },
    /* (scripts/stomp-e2e.mjs: every ball, and the bots asked for as the strip's menu asks) */
    balls: () => dev.game?.client?.simBalls().map((b) => ({ id: b.id, x: b.x, y: b.y, alive: b.alive, team: dev.game?.client?.teamOf(b.id) })) ?? [],
    bots: (b: BotFill) => dev.game?.call({ m: 'setBots', a: [b] }),
    tiles: () => dev.game?.client?.mapDef?.tiles ?? null,
    objects: () => dev.game?.client?.mapDef?.objects ?? [],
    map: () => dev.game?.client?.mapDef ?? null,
    /* (scripts/rs-room-editor-e2e.mjs: the room's side, e.g. which room plays: core.runsOn) */
    peek: (fn: string) => dev.game?.peek(fn) ?? null,
    /* (and a map pushed as a live edit is) */
    push: (d: MapDef) => dev.game?.call({ m: 'setMap', a: [d] }),
  };

/* withGame: the room takes the map's own settings (MapDef.game: rules, team size for the bots); off, a plain warmup.
   The strip's Map settings button switches it (a fresh run). */
/* how often live edits reach the room at most (ms): a paint stroke goes in steps, not a rebuild per cell */
const LIVE_PUSH_MS = 120;

export function PlayHere({ def, top, onLeave, start, onTeam, withGame = true, onWithGame, live }: { def: MapDef; top: HTMLElement | null; onLeave: () => void; start: PlayStart; onTeam: (t: Team) => void; withGame?: boolean; onWithGame?: (v: boolean) => void; live?: LiveHost | null }) {
  /* the map now; a new run (Restart, Map settings) starts from it */
  const defRef = useRef(def);
  defRef.current = def;
  const me = useMe();
  const meRef = useRef(me);
  meRef.current = me;
  const [bots, setBots] = useState<BotFill>('none');
  const botsRef = useRef(bots);
  botsRef.current = bots;
  const [round, setRound] = useState(0);
  const [menu, setMenu] = useState(false);

  const startRef = useRef(start);
  startRef.current = start;
  /* you start (and respawn) at your start point, bots at their own spawns, bots by the toggle (game/editorPlayCore.ts) */
  /* the map the room has */
  const pushed = useRef<MapDef | null>(null);
  const game = useMemo(() => {
    const map = structuredClone(defRef.current);
    pushed.current = defRef.current;
    const played = withGame || !map.game ? map : { ...map, game: undefined };
    const g = new InTab({ kind: 'editor', core: { map: played, isPrivate: true, settings: { bots: false } }, init: { start: startRef.current, bots: botsRef.current }, user: () => localUser(meRef.current) });
    openGames++;
    return g;
  }, [round, withGame]);
  /* live edit: the map as it is now into the room, keeping the balls where they are (at most every LIVE_PUSH_MS); a map
     that can't be played yet waits, and the overlay says why */
  const [problem, setProblem] = useState('');
  const lastPush = useRef(0);
  useEffect(() => {
    if (def === pushed.current) return;
    const t = window.setTimeout(() => {
      const d = defRef.current;
      pushed.current = d;
      lastPush.current = performance.now();
      try {
        parseMap(d);
      } catch (e) {
        return setProblem((e as Error).message || 'This map can’t be played yet.');
      }
      setProblem('');
      game.call({ m: 'setMap', a: [withGame || !d.game ? d : { ...d, game: undefined }] });
    }, Math.max(0, LIVE_PUSH_MS - (performance.now() - lastPush.current)));
    return () => clearTimeout(t);
  }, [def, game, withGame]);
  /* the overlay (L or the strip's Edit), and the game's camera for its clicks */
  const [editing, setEditing] = useState(false);
  const liveRef = useRef(live);
  liveRef.current = live;
  const renderer = useRef<{ toWorld(x: number, y: number): { x: number; y: number } } | null>(null);
  /* the start point moved (the editor's): from the next spawn on */
  useEffect(() => {
    game.call({ m: 'setStart', a: [startRef.current] });
  }, [game, start.cell?.join()]); // eslint-disable-line react-hooks/exhaustive-deps
  /* the path: where your ball is, ten times a second (as your client has it); a pop starts a new life */
  useEffect(() => {
    trail = [];
    trailTell();
    let life: [number, number][] | null = null;
    const t = window.setInterval(() => {
      const c = game.client;
      const you = c ? c.simBalls().find((b) => b.id === c.you) : null;
      const pos = you?.alive ? you : null;
      if (!pos) {
        life = null;
        return;
      }
      if (!life) {
        life = [];
        trail.push(life);
      }
      const last = life[life.length - 1];
      if (!last || Math.hypot(last[0] - pos.x, last[1] - pos.y) > 0.08) life.push([pos.x, pos.y]);
    }, 100);
    return () => {
      clearInterval(t);
      /* a new list, so the editor sees the finished path */
      trail = trail.slice();
      trailTell();
    };
  }, [game]);
  const pickTeam = (t: Team) => {
    /* now, not on the next render: switching teams runs balanceBots, which reads it */
    startRef.current = { ...startRef.current, team: t };
    onTeam(t);
    game.call({ m: 'setTeam', a: [t] });
  };
  useEffect(
    () => () => {
      game.close();
      openGames--;
    },
    [game],
  );
  useEffect(() => {
    game.call({ m: 'setBots', a: [bots] });
  }, [game, bots]);
  const local = useMemo<LocalPlay>(() => ({ connect: () => game.connect(), exitTo: location.pathname + location.search, endScreen: false, onRenderer: (r) => (renderer.current = r), testZoom: testZoomT }), [game]);
  const zoomT = useSyncExternalStore(onTestZoom, testZoomT);
  useEffect(() => {
    if (!import.meta.env.DEV) return;
    dev.game = game;
    return () => {
      if (dev.game === game) dev.game = null;
    };
  }, [game]);

  /* E goes back to the editor, unless you've bound it to something in the game; never while typing (chat) */
  const leaveRef = useRef(onLeave);
  leaveRef.current = onLeave;
  const restartRef = useRef(() => setRound((r) => r + 1));
  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      /* - and = zoom the view out and in (editor/testZoom.ts), unless the game has them bound */
      if ((e.code === 'Minus' || e.code === 'Equal' || e.code === 'NumpadSubtract' || e.code === 'NumpadAdd') && !e.metaKey && !e.ctrlKey && !e.altKey) {
        const t = e.target as HTMLElement | null;
        if (t && (t.isContentEditable || t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT')) return;
        if (Object.values(getSettings().keys).some((list) => list.includes(e.code))) return;
        e.preventDefault();
        setTestZoomT(testZoomT() + (e.code === 'Minus' || e.code === 'NumpadSubtract' ? TEST_ZOOM_STEP : -TEST_ZOOM_STEP));
        return;
      }
      if ((e.code !== PLAY_KEY && e.code !== RESTART_KEY && e.code !== LIVE_KEY) || e.repeat || e.metaKey || e.ctrlKey || e.altKey) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.isContentEditable || t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT')) return;
      if (gameHasKey(getSettings().keys, e.code)) return;
      if (e.code === LIVE_KEY && !liveRef.current) return;
      e.preventDefault();
      if (e.code === LIVE_KEY) setEditing((v) => !v);
      else if (e.code === RESTART_KEY) restartRef.current();
      else leaveRef.current();
    };
    window.addEventListener('keydown', down);
    return () => {
      window.removeEventListener('keydown', down);
      /* back to the editor's music */
      setMusicMode('lobby');
    };
  }, []);

  /* the wheel, a trackpad pinch (ctrl + wheel) and a two-finger pinch zoom the view (editor/testZoom.ts) */
  const stageRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      const t = e.target as HTMLElement | null;
      if (!t || t.tagName !== 'CANVAS' || !e.deltaY) return;
      e.preventDefault();
      setTestZoomT(testZoomT() + wheelStep(e.deltaY * (e.deltaMode === 1 ? 33 : 1), e.ctrlKey));
    };
    let pinch = 0;
    const gap = (e: TouchEvent) => Math.hypot(e.touches[0].clientX - e.touches[1].clientX, e.touches[0].clientY - e.touches[1].clientY);
    const onTouch = (e: TouchEvent) => {
      if (e.touches.length !== 2) {
        pinch = 0;
        return;
      }
      const d = gap(e);
      if (pinch > 0 && d > 0) setTestZoomT(testZoomT() + Math.log(pinch / d) / Math.log(4));
      pinch = d;
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    el.addEventListener('touchmove', onTouch, { passive: true });
    el.addEventListener('touchend', onTouch, { passive: true });
    return () => {
      el.removeEventListener('wheel', onWheel);
      el.removeEventListener('touchmove', onTouch);
      el.removeEventListener('touchend', onTouch);
    };
  }, []);

  /* the bots menu closes on a click elsewhere */
  useEffect(() => {
    if (!menu) return;
    const close = (e: PointerEvent) => !(e.target as Element).closest?.('.ph-bots') && setMenu(false);
    window.addEventListener('pointerdown', close, true);
    return () => window.removeEventListener('pointerdown', close, true);
  }, [menu]);

  /* the game sits under the top bar, over everything else */
  const [y, setY] = useState(() => (top ? top.offsetTop + top.offsetHeight : 0));
  useLayoutEffect(() => {
    if (!top) return;
    const fit = () => setY(top.offsetTop + top.offsetHeight);
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(top);
    return () => ro.disconnect();
  }, [top]);

  const strip = (
    <div className="ph-strip" data-testid="play-strip">
      <span className="ph-live"><i aria-hidden />Playing</span>
      <button className="btn sm primary" data-testid="play-back" aria-label="Back to editor" data-tip="Back to editor · E" onClick={onLeave}><IconPencil size={14} /><span className="ph-lbl">Back to editor</span></button>
      <div className="ph-bots">
        <button className={`btn sm${bots === 'none' ? ' ghost' : ' on'}`} data-testid="play-bots" aria-label={bots === 'none' ? 'Add bots' : `Bots: ${BOT_LABEL[bots].toLowerCase()}`} aria-haspopup="menu" aria-expanded={menu} data-tip="Bots to play against or with: fill the other team, both teams, or none." onClick={() => setMenu(!menu)}>
          <IconBot size={15} /><span className="ph-lbl">{bots === 'none' ? 'Add bots' : `Bots: ${BOT_LABEL[bots].toLowerCase()}`}</span>
        </button>
        {menu && (
          <div className="nav-menu ph-bots-menu" role="menu">
            {(['other', 'both', 'none'] as BotFill[]).map((m) => (
              <button key={m} role="menuitemradio" aria-checked={bots === m} data-bots={m} data-tip={BOT_TIPS[m]} onClick={() => { setBots(m); setMenu(false); }}>
                <span className="ph-check">{bots === m && <IconCheck size={14} />}</span>
                {BOT_LABEL[m]}
              </button>
            ))}
          </div>
        )}
      </div>
      <div className="ph-team" role="radiogroup" aria-label="Team">
        {([TEAM_RED, TEAM_BLUE] as Team[]).map((t) => (
          <button key={t} role="radio" aria-checked={start.team === t} className={`ph-team-${t === TEAM_RED ? 'red' : 'blue'}${start.team === t ? ' on' : ''}`} data-testid={`play-team-${t}`} data-tip={`Play on ${t === TEAM_RED ? 'red' : 'blue'}: you switch teams straight away, and the bots rebalance.`} onClick={() => pickTeam(t)}>
            {t === TEAM_RED ? 'Red' : 'Blue'}
          </button>
        ))}
      </div>
      {live && (
        <button className={`btn sm${editing ? ' le-on' : ' ghost'}`} data-testid="play-live" aria-pressed={editing} aria-label="Live edit" data-tip="Edit while you play · L" onClick={() => setEditing(!editing)}>
          <IPaint size={15} /><span className="ph-lbl">Edit</span>
        </button>
      )}
      <button className={`btn sm${zoomT > 0 ? ' on' : ' ghost'}`} data-testid="play-fit" aria-pressed={zoomT > 0} aria-label={zoomT > 0 ? te('editor.test.reset') : te('editor.test.fit')} data-tip={zoomT > 0 ? te('editor.test.resetTip') : te('editor.test.fitTip')} onClick={() => setTestZoomT(zoomT > 0 ? 0 : 1)}><IFit size={15} /><span className="ph-lbl">{zoomT > 0 ? te('editor.test.reset') : te('editor.test.fit')}</span></button>
      <button className="btn sm ghost" data-testid="play-restart" aria-label="Restart" data-tip="Restart · R" onClick={() => setRound((r) => r + 1)}><ITurnL size={15} /><span className="ph-lbl">Restart</span></button>
      {/* the map's own settings (shared/mapGame.ts), when it has any */}
      {def.game && onWithGame && (
        <button className={`btn sm${withGame ? ' on' : ' ghost'}`} data-testid="play-map-game" aria-pressed={withGame} data-tip={withGame ? 'Playing with the map’s own game settings. Click to play with the usual ones.' : 'Playing with the usual game settings. Click to use the map’s own.'} onClick={() => onWithGame(!withGame)}>
          {withGame && <IconCheck size={14} />}<span className="ph-lbl">Map settings</span>
        </button>
      )}
    </div>
  );

  return (
    <>
      {top && createPortal(strip, top)}
      <div className="ph-stage" style={{ top: y }} data-testid="play-stage" ref={stageRef}>
        <Play key={round} local={local}>
          {editing && live && <LiveEdit host={live} world={() => (renderer.current ? (x, y) => renderer.current!.toWorld(x, y) : null)} onClose={() => setEditing(false)} problem={problem} />}
        </Play>
      </div>
    </>
  );
}
