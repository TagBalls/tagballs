import { TICK_RATE } from '../../shared/constants';

const TITLE_RUN = '*** PLAYING TAGBALLS ';
const TITLE_RUN_WATCH = '*** SPECTATING TAGBALLS ';
const TITLE_LOOPS = 3;
const TITLE_STILL = 'Playing TagBalls';
const TITLE_STILL_WATCH = 'Spectating TagBalls';
const runOf = (watch: boolean) => (watch ? TITLE_RUN_WATCH : TITLE_RUN);
/* the steps the roll takes before it stands still (the playing run's length: a switch keeps the same end) */
export const TITLE_STEPS = TITLE_RUN.length * TITLE_LOOPS;
/* the still title */
const titleStill = (watch = false) => (watch ? TITLE_STILL_WATCH : TITLE_STILL);
/* the title at step i: rolling, then still once the loops are done */
export const titleStep = (i: number, watch = false) => (i >= TITLE_STEPS ? titleStill(watch) : titleAt(i, watch));
const titleAt = (i: number, watch = false) => {
  const run = runOf(watch);
  const k = i % run.length;
  return (run + run + run).slice(k, k + run.length + 3);
};

/* watching the game (the title's SPECTATING): seated as a spectator (TEAM_SPEC, 0: by choice, moved there as away, or
   waiting in the seat line), or, before the room has said who you are, a watch page (/watch, ?watch=1) */
export const watchingGame = (me: { team: number } | undefined | null, path: string, search: string) =>
  me ? me.team === 0 : path === '/watch' || /[?&]watch=1(&|$)/.test(search);

const LIVE_MODES = new Set(['ctf', 'nf', 'egg', 'rally', 'disc']);
export const liveFits = (mode: string | undefined, teams?: number, endless?: unknown, sandbox?: unknown) =>
  !!mode && LIVE_MODES.has(mode) && !((teams ?? 2) > 2) && !endless && !sandbox;
const LIVE_SEP = ' – ';
type LiveView = {
  phase: string;
  score: readonly [number, number];
  phaseEnds: number;
  /* clutch time's last tick, Eggball's added time's end (state.clutch, state.egg.add.ends) */
  clutch?: number;
  eggAdd?: number;
  teams?: number;
  endless?: unknown;
  mode?: string;
  sandbox?: unknown;
  /* the game is over (client.end) */
  ended?: boolean;
  /* your seat (TEAM_RED 1, TEAM_BLUE 2) and whether you watch (watchingGame) */
  team: number | null | undefined;
  watch: boolean;
  tick: number;
  modeName: string;
};
/* the line, or '' where today's title stays (no two scores, warmup, the countdown, a game with no clock); fmt is the
   HUD's own m:ss (ui/bits.tsx fmtDuration) */
export function liveTitle(v: LiveView, fmt: (ticks: number) => string): string {
  if (!liveFits(v.mode, v.teams, v.endless, v.sandbox)) return '';
  let clock: string;
  if (v.ended || v.phase === 'ended') clock = 'Final';
  else if (v.phase === 'overtime') clock = 'Overtime';
  else if (v.phase !== 'playing') return '';
  else if (v.clutch) clock = `Clutch time ${Math.max(0, Math.ceil((v.clutch - v.tick) / TICK_RATE))}`;
  else if (v.eggAdd) clock = `+${fmt(v.eggAdd - v.tick)}`;
  else if (v.phaseEnds) clock = fmt(v.phaseEnds - v.tick);
  else return '';
  const [r, b] = v.score;
  const pts = !v.watch && v.team === 2 ? `${b}${LIVE_SEP}${r}` : `${r}${LIVE_SEP}${b}`;
  return `${v.watch ? 'Spectating · ' : ''}${pts} · ${clock} · ${v.modeName}`;
}
/* the titles the game's own title code puts up (the still ones and any live line), which it may replace */
const LIVE_RE = /^(?:Spectating · )?\d+ – \d+ · /;
const ownTitle = (t: string) => t === TITLE_STILL || t === TITLE_STILL_WATCH || LIVE_RE.test(t);
/* the latest line and the game (its GameClient) it is for, so another game's line never shows */
let liveLine = '';
let liveOf: object | null = null;
/* the still title is up for this game (ui/playFrame.tsx useTitleScroll), and who is watching */
let stillOf: object | null = null;
let stillWatch: () => boolean = () => false;
export const stillTitle = (watch: boolean, of: object | null) => (of && of === liveOf && liveLine) || titleStill(watch);
/* (only over the game's own titles: another title put up meanwhile, such as the spot-join count, stays) */
export function settleTitle(watch: boolean, of: object | null) {
  const next = stillTitle(watch, of);
  if (document.title !== next && ownTitle(document.title)) document.title = next;
}
export function holdStill(of: object | null, watch: () => boolean = () => false) {
  stillOf = of;
  stillWatch = watch;
}
/* the clock's once-a-second update: a new line goes up at once while the still title shows for that game */
export function setLiveTitle(line: string, of: object) {
  if (line === liveLine && of === liveOf) return;
  liveLine = line;
  liveOf = of;
  if (stillOf && stillOf === of) settleTitle(stillWatch(), of);
}
/* the page's own title when the game's title starts (a game title left up from a game before is not it) */
let pageWas = '';
export function titleWas(t: string) {
  const b = titleBase(t);
  if (!ownTitle(b) || !pageWas) pageWas = b;
  return pageWas;
}

/* The count between games (ui/nextGame.tsx NextTitle): "Next 0:22 · <the page's title>", and in its last 5 seconds a
   flash, swapping each second with the loud form "*** STARTS 0:05 ***" (the marquee's stars). titleBase gives the
   page's own title back from either, so the marquee and the pages' titles (lib/seo.ts) never keep a stale count. */
const COUNT_RE = /^(?:Next|Starts) \d+:\d\d \u00b7 /;
const LOUD_RE = /^\*\*\* STARTS \d+:\d\d \*\*\*$/;
let countBase = '';
export const countTitle = (label: string, clock: string, loud: boolean) => (loud ? `*** STARTS ${clock} ***` : `${label} ${clock}`);
export function titleBase(t: string) {
  if (LOUD_RE.test(t)) return countBase;
  countBase = t.replace(COUNT_RE, '');
  return countBase;
}

export function titleBack(mine: (t: string) => boolean, real: string) {
  if (mine(countBase)) countBase = real;
  const t = document.title;
  const pre = COUNT_RE.exec(t)?.[0] ?? '';
  if (mine(t.slice(pre.length))) document.title = pre + real;
}
