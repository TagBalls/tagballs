/* Run records in a game (shared/runs.ts, server/runTrack.ts): on a gravity map you can capture on, a run clock under
 the score with the times to beat (the record, your best), the finish line ("12.57, new best"), the R
 key to start over, and the ghosts of the record and your best rolling beside you, translucent (runGhostView, drawn by
 render.ts through runGhostArt.ts). G hides the ghosts. Records opens the map's board over the game (runRecordsPop.tsx),
 never another page. The room times everything; this only shows what it says. */
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { REACT_QUIET, RUN_CLOCK_CANVAS, RUN_CLOCK_GLYPHS } from '../../shared/clientPerfLive';
import type { GameClient } from './client';
import { decodeGhost, fmtRunTime, ghostAt, isCourseMap, runSizes, SIZE_NAME, type Ghost, type RunBoard, type RunResult } from '../../shared/runs';
import { api } from '../lib/api';
import { goalOn } from '../../shared/goal';
import { RunRecordsPop } from './runRecordsPop';
import './runHud.css';
import { gameAway } from '../lib/gameKeep';
import { typingKey } from '../lib/gameKeys';
import { CourseCard } from './courseCard';

export interface RunGhostDraw { x: number; y: number; label: string; color: string }

interface Live {
  mapId: string;
  /* the server tick your run started at; null while waiting at the start */
  start: number | null;
  off?: string;
  board: RunBoard | null;
  ghosts: { kind: 'wr' | 'pb'; g: Ghost }[];
  done?: { ticks: number; res?: RunResult; off?: string; at: number };
  showGhosts: boolean;
  /* the board's team size */
  size?: number;
}

const lives = new WeakMap<GameClient, Live>();
const listeners = new Set<() => void>();
let version = 0;
const changed = () => {
  version++;
  listeners.forEach((l) => l());
};

export const GHOST_COLORS = { wr: '#f5c542', pb: '#6fd0ff' } as const;
const GHOST_LABEL = { wr: 'Record', pb: 'Your best' } as const;

/* a course map this HUD serves: gravity maps with a goal (a race shows its own) */
/* the last finished run here (the end screen's course card says if it was a new best or record) */
export function lastRun(client: GameClient): { res?: RunResult; size: number; at: number } | null {
  const l = lives.get(client);
  return l?.done && l.mapId === client.mapDef?.id ? { res: l.done.res, size: l.size ?? 1, at: l.done.at } : null;
}

export const runsHere = (client: GameClient) => !!client.mapDef && isCourseMap(client.mapDef) && client.mapDef.mode !== 'race' && !client.room?.sandbox;

/* the ghosts to draw now, beside your ball's own tick */
export function runGhostView(client: GameClient): RunGhostDraw[] | undefined {
  const l = lives.get(client);
  if (!l || !l.showGhosts || !l.ghosts.length || l.mapId !== client.mapDef?.id) return undefined;
  const t = l.start === null ? 0 : client.viewTicks.self - l.start;
  const out: RunGhostDraw[] = [];
  for (const { kind, g } of l.ghosts) {
    const q = ghostAt(g, t);
    if (q) out.push({ ...q, label: GHOST_LABEL[kind], color: GHOST_COLORS[kind] });
  }
  return out;
}

async function loadBoard(client: GameClient, l: Live) {
  try {
    /* the board for the team on the field: solo, duo, trio or quad (where the map keeps it) */
    const me = client.players.get(client.you);
    const size = me ? [...client.players.values()].filter((o) => o.team === me.team && o.team !== 0).length : 1;
    l.size = runSizes(client.mapDef).includes(size) ? size : 1;
    const b = await api<RunBoard>(`/runs/map/${encodeURIComponent(l.mapId)}?ghosts=1&size=${l.size}`);
    if (lives.get(client) !== l) return;
    l.board = b;
    const ghosts: Live['ghosts'] = [];
    for (const kind of ['pb', 'wr'] as const) for (const part of (b.ghosts?.[kind] ?? '').split('~')) {
      const g = decodeGhost(part);
      if (g) ghosts.push({ kind, g });
    }
    l.ghosts = ghosts;
    changed();
  } catch {
    /* no board: the clock still works */
  }
}

export function RunHud({ client }: { client: GameClient }) {
  const here = runsHere(client);
  const mapId = client.mapDef?.id ?? '';
  /* the run messages, through the client's own message path (GameClient.onRoomMsg: it survives a redial) */
  useEffect(() => {
    if (!here) return;
    let l = lives.get(client);
    if (!l || l.mapId !== mapId) {
      l = { mapId, start: null, board: null, ghosts: [], showGhosts: l?.showGhosts ?? true };
      lives.set(client, l);
      void loadBoard(client, l);
      changed();
    }
    return client.onRoomMsg((m) => {
      if (m.t === 'run') {
        const live = lives.get(client);
        if (!live) return;
        if (m.done !== undefined) {
          live.done = { ticks: m.done, res: m.res, off: m.off, at: performance.now() };
          live.start = null;
          /* a new best or record: the board and ghosts again */
          if (m.res?.pb || m.res?.wr) void loadBoard(client, live);
        } else if (typeof m.s === 'number') {
          live.start = m.s >= 0 ? m.s : null;
          live.off = m.off;
          /* back at the start: if the team on the field changed size, that size's board and ghosts */
          if (m.s < 0) {
            const me = client.players.get(client.you);
            const n = me ? [...client.players.values()].filter((o) => o.team === me.team && o.team !== 0).length : 1;
            if ((runSizes(client.mapDef).includes(n) ? n : 1) !== live.size) void loadBoard(client, live);
          }
          if (m.s >= 0) live.done = undefined;
        }
        changed();
      }
    });
  }, [client, here, mapId]);

  /* R: back to the start; G: ghosts on or off (not while typing) */
  useEffect(() => {
    if (!here) return;
    const key = (e: KeyboardEvent) => {
      if (gameAway()) return;
      if (e.repeat || e.ctrlKey || e.metaKey || e.altKey || typingKey(e)) return;
      if (e.code === 'KeyR') client.send({ t: 'runRestart' });
      else if (e.code === 'KeyG') {
        const l = lives.get(client);
        if (l) {
          l.showGhosts = !l.showGhosts;
          changed();
        }
      }
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [client, here]);

  useSyncExternalStore(
    (f) => {
      listeners.add(f);
      return () => void listeners.delete(f);
    },
    () => version,
  );
  /* the clock runs off your ball's tick */
  const [, tick] = useState(0);
  /* the records panel over the game (runRecordsPop.tsx) */
  const [pop, setPop] = useState(false);
  const recBtn = useRef<HTMLButtonElement>(null);
  /* (shut at the game's end and on another map: it doesn't come back up by itself) */
  const ended = !!client.end;
  useEffect(() => {
    setPop(false);
  }, [ended, mapId]);
  const l = lives.get(client);
  const running = !!l && l.start !== null;
  /* (REACT_QUIET: the running clock's text is set straight on its text node each frame, not by rendering the HUD each
     frame; anything else that changes renders as before) */
  const clockRef = useRef<HTMLDivElement>(null);
  /* (RUN_CLOCK_CANVAS) the running digits on a canvas inside the pill: the page is neither laid out nor painted for
     them. Drawn as the pill's text would be: its computed font and color, every digit at the tabular width (the widest
     digit, as font-variant-numeric: tabular-nums gives), the baseline where a line box of one line-height puts it. */
  const cvRef = useRef<HTMLCanvasElement>(null);
  const onCanvas = RUN_CLOCK_CANVAS && REACT_QUIET && running;
  useEffect(() => {
    if (!running) return;
    let raf = 0;
    const cv = onCanvas ? cvRef.current : null, g = cv?.getContext('2d') ?? null;
    let font = '', color = '', w = 0, h = 0, adv = 0, base = 0, cx = 0, last = '';
    const widths = new Map<string, number>();
    /* (RUN_CLOCK_GLYPHS) each character drawn once per spot it's drawn at (the exact x, so its pixels are the same as a
       fillText there), the canvas's full height, put down with drawImage at a whole pixel */
    const glyphs = new Map<string, Map<number, { c: HTMLCanvasElement; x: number }>>();
    let glyphN = 0;
    const setup = () => {
      if (!cv || !g) return;
      const pill = cv.parentElement!, cs = getComputedStyle(pill), dpr = window.devicePixelRatio || 1;
      const r = cv.getBoundingClientRect();
      w = Math.max(1, Math.round(r.width * dpr));
      h = Math.max(1, Math.round(r.height * dpr));
      if (cv.width !== w || cv.height !== h) {
        cv.width = w;
        cv.height = h;
      }
      font = `${cs.fontStyle} ${cs.fontWeight} ${parseFloat(cs.fontSize) * dpr}px ${cs.fontFamily}`;
      color = cs.color;
      g.font = font;
      adv = 0;
      for (let d = 0; d <= 9; d++) adv = Math.max(adv, g.measureText(String(d)).width);
      widths.clear();
      glyphs.clear();
      glyphN = 0;
      /* the line box is one line-height tall (runHud.css: line-height 1): its baseline sits half the leading down, then
         the font's ascent, as the page lays the text */
      const m = g.measureText('0'), fontPx = parseFloat(cs.fontSize) * dpr, lhRaw = parseFloat(cs.lineHeight);
      /* (a computed line-height is in px; a bare number would be a factor of the font size; 'normal' is not a number) */
      const lh = Number.isFinite(lhRaw) ? (lhRaw < 4 ? lhRaw * fontPx : lhRaw * dpr) : h;
      /* the canvas covers the pill's padding box; the text's line box starts under the top padding and is centered
         between the side paddings, so the digits land where the page's text did */
      const padT = (parseFloat(cs.paddingTop) || 0) * dpr, padL = (parseFloat(cs.paddingLeft) || 0) * dpr, padR = (parseFloat(cs.paddingRight) || 0) * dpr;
      cx = padL + (w - padL - padR) / 2;
      /* (the page rounds the font's ascent and descent to whole CSS pixels, then snaps the baseline to a device pixel) */
      const asc = Math.round(m.fontBoundingBoxAscent / dpr) * dpr, desc = Math.round(m.fontBoundingBoxDescent / dpr) * dpr;
      base = Math.round(padT + (lh - (asc + desc)) / 2 + asc);
      last = '';
    };
    const glyph = (ch: string, at: number, cw: number) => {
      let m = glyphs.get(ch);
      if (!m) glyphs.set(ch, (m = new Map()));
      let gl = m.get(at);
      if (!gl) {
        if (glyphN > 512) { glyphs.clear(); glyphN = 0; glyphs.set(ch, (m = new Map())); }
        const pad = Math.ceil(cw * 0.5) + 2, x = Math.floor(at - cw / 2) - pad;
        const c = document.createElement('canvas');
        c.width = Math.ceil(cw) + 2 * pad + 1;
        c.height = h;
        const cg = c.getContext('2d')!;
        cg.font = font;
        cg.fillStyle = color;
        cg.textBaseline = 'alphabetic';
        cg.textAlign = 'center';
        cg.fillText(ch, at - x, base);
        m.set(at, (gl = { c, x }));
        glyphN++;
      }
      return gl;
    };
    const draw = (s: string) => {
      if (!g) return;
      g.clearRect(0, 0, w, h);
      if (RUN_CLOCK_GLYPHS) {
        let total = 0;
        for (let i = 0; i < s.length; i++) { const ch = s[i]; total += ch >= '0' && ch <= '9' ? adv : widths.get(ch) ?? (g.font = font, widths.set(ch, g.measureText(ch).width), widths.get(ch)!); }
        let x = cx - total / 2;
        for (let i = 0; i < s.length; i++) {
          const ch = s[i], cw = ch >= '0' && ch <= '9' ? adv : widths.get(ch)!;
          const gl = glyph(ch, x + cw / 2, cw);
          g.drawImage(gl.c, gl.x, 0);
          x += cw;
        }
        return;
      }
      g.font = font;
      g.fillStyle = color;
      g.textBaseline = 'alphabetic';
      g.textAlign = 'center';
      let total = 0;
      for (const ch of s) total += ch >= '0' && ch <= '9' ? adv : widths.get(ch) ?? (widths.set(ch, g.measureText(ch).width), widths.get(ch)!);
      let x = cx - total / 2;
      for (const ch of s) {
        const cw = ch >= '0' && ch <= '9' ? adv : widths.get(ch)!;
        g.fillText(ch, x + cw / 2, base);
        x += cw;
      }
    };
    setup();
    const f = () => {
      const tn = clockRef.current?.firstChild, live = lives.get(client);
      if (g && live && live.start !== null) {
        const s = fmtRunTime(Math.max(0, client.viewTicks.self - live.start));
        if (s !== last) {
          last = s;
          draw(s);
        }
      } else if (REACT_QUIET && tn && tn.nodeType === 3 && live && live.start !== null) tn.nodeValue = fmtRunTime(Math.max(0, client.viewTicks.self - live.start));
      else tick((n) => n + 1);
      raf = requestAnimationFrame(f);
    };
    raf = requestAnimationFrame(f);
    /* (the screen's scale or the pill's size changed: fonts loaded, a zoom) */
    const ro = cv ? new ResizeObserver(() => { setup(); if (last) draw(last); }) : null;
    if (cv) ro!.observe(cv);
    document.fonts?.ready.then(() => { if (cv) { setup(); if (last) draw(last); } });
    return () => {
      cancelAnimationFrame(raf);
      ro?.disconnect();
    };
  }, [running, onCanvas]);
  if (!here || !l || client.end) return null;
  const b = l.board;
  const now = l.start !== null ? Math.max(0, client.viewTicks.self - l.start) : l.done?.ticks ?? 0;
  const fresh = l.done && performance.now() - l.done.at < 6000;
  const res = l.done?.res;
  return (
    <div className="run-hud" data-testid="run-hud">
      {/* (a Reach the goal map's clock is its own HUD's: game/modes/goalHud.tsx) */}
      {!goalOn(client.mapDef) && <div className={`run-clock${l.start === null && !fresh ? ' idle' : ''}${fresh && (res?.pb || res?.wr) ? ' best' : ''}`} data-testid="run-clock" ref={clockRef}>{onCanvas ? <canvas ref={cvRef} className="run-clock-cv" aria-label={fmtRunTime(now)} /> : fmtRunTime(now)}</div>}
      {fresh && l.done && (
        <div className={`run-done${res?.wr ? ' wr' : res?.pb ? ' pb' : ''}`} data-testid="run-done" role="status">
          {res?.wr ? 'New record!' : res?.pb ? (res.prevPb === undefined ? 'First time saved' : `New best, ${fmtRunTime(res.prevPb - l.done.ticks)} faster`) : res?.ok ? `Best ${fmtRunTime(Math.min(res.prevPb ?? l.done.ticks, l.done.ticks))}` : l.done.off ?? res?.error ?? 'Finished'}
          {res?.rank ? <span> · #{res.rank}</span> : null}
        </div>
      )}
      {!client.runPlain && <div className="run-targets">
        {b && b.size > 1 && <span>{SIZE_NAME[b.size]}</span>}
        {b?.wr && <span title={`Record by ${(b.wr.members ?? [b.wr]).map((m) => m.display || m.name).join(', ')}`}><i style={{ background: GHOST_COLORS.wr }} />Record <b>{fmtRunTime(b.wr.ticks)}</b></span>}
        {b?.you && b.you.userId !== b.wr?.userId && <span><i style={{ background: GHOST_COLORS.pb }} />Best <b>{fmtRunTime(b.you.ticks)}</b></span>}
      </div>}
      {!client.runPlain && !fresh && l.off && l.start === null && <div className="run-off">{l.off}</div>}
      {/* (Records: a panel over the game, not another page; a press doesn't leave the focus on it, so Space stays the game's) */}
      {client.runPlain ? <div className="run-keys">R restart</div> : <div className="run-keys">R restart · G ghosts {l.showGhosts ? 'on' : 'off'} · <button ref={recBtn} type="button" className="link" data-testid="run-records-open" aria-haspopup="dialog" aria-expanded={pop} onMouseDown={(e) => e.preventDefault()} onClick={() => setPop((o) => !o)}>Records</button></div>}
      {/* the course card after a finish: first clear, record, your place; it stays while you wait at the start and goes
          when the next run starts (game/courseCard.tsx) */}
      {!client.runPlain && l.done && l.start === null && <CourseCard mapId={l.mapId} size={l.size ?? 1} res={l.done.res} again={l.done.at} signedIn={!!client.me?.registered} variant="game" />}
      {pop && <RunRecordsPop mapId={l.mapId} size={l.size ?? 1} board={l.board} anchor={() => recBtn.current} onClose={() => setPop(false)} />}
    </div>
  );
}
