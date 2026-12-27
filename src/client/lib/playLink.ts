import { STATUS_REGION_LABEL } from '../../shared/status';
import { regionOf } from './regionWord';
import { QUEUE_LABEL, isQueue, lineLabel, lineOf, type Queue } from '../../shared/maps/queues';
import { isPlayQueue } from '../../shared/featured';
import { SIM, SIM_MAX, SIM_OFF, linkNum, type SimCfg } from '../game/simLink';
import { setTempSettings, type Settings } from './settings';
import { navigate } from './router';
import { TEST_KEYS, WHERE_KEYS, hasPlayLink, linkState, setLink } from './playLinkGate';

type LinkTemp = Partial<Pick<Settings, 'netcode' | 'prediction' | 'transport' | 'quality'>>;
interface PlayLink {
  /* the address to show: path and query, canonical */
  to: string;
  /* test settings over the saved ones, for the next game */
  temp: LinkTemp;
  /* Add ping from the link (SimLink reads the address itself), clamped as it will be; null if none */
  sim: SimCfg | null;
  /* "Test link: Europe, Capture the flag, Classic, +250 ms"; '' when the link sets no test setting */
  label: string;
  /* a short line for each value that could not be used */
  notes: string[];
}

/* the test parameters: kept in the address (a reload applies them again, as ?ping= did); "Use my settings" drops them */

/* case, spaces, dashes, dots and underscores never matter */
const norm = (v: string) => v.toLowerCase().replace(/[\s_.'’-]+/g, '');

/* mode: a Quick Play line (QUEUES, the daily key lines), its name, or a common short form; ranked is the Ranked page */
const MODE_ALIAS: Record<string, string> = {
  capture: 'ctf', flag: 'ctf', capturetheflag: 'ctf', neutral: 'nf', neutralflag: 'nf', oneflag: 'nf', '1v1': 'duel',
  eggball: 'egg', rankedeggball: 'egg6', boostball: 'boost', knockout: 'knock', minigames: 'mini', minis: 'mini', minigame: 'mini',
  gravitygames: 'gravity', all: 'any', anymode: 'any',
};
function modeOf(v: string, now = Date.now()): string | null {
  const n = norm(v);
  const m = MODE_ALIAS[n] ?? (Object.entries(QUEUE_LABEL).find(([, l]) => norm(l) === n)?.[0] as string | undefined) ?? n;
  return m === 'ranked' || m === 'mini' || isPlayQueue(m, isQueue, now) ? m : null;
}
/* a line's name as players see it (lib/playLine.ts lineName, without its imports) */
const modeName = (m: string) => (m === 'gravity' ? 'Gravity games' : m === 'mini' ? 'Mini-games' : isQueue(lineOf(m)) ? lineLabel(lineOf(m) as Queue) : m);

/* the test settings: the link's word, the setting's value, the line's word */
const NET: Record<string, [Settings['netcode'], string]> = {
  classic: ['classicgame', 'Classic'], instant: ['classic', 'Instant'], light: ['off', 'Light'], off: ['off', 'Light'], auto: ['auto', 'Automatic netcode'], automatic: ['auto', 'Automatic netcode'],
};
const CONN: Record<string, [NonNullable<Settings['transport']>, string]> = {
  auto: ['auto', 'Automatic connection'], automatic: ['auto', 'Automatic connection'], ws: ['ws', 'WebSocket'], websocket: ['ws', 'WebSocket'], tcp: ['ws', 'WebSocket'],
  wt: ['wt', 'WebTransport'], webtransport: ['wt', 'WebTransport'], udp: ['wt', 'WebTransport'],
};
const QUALITY: Record<string, [Settings['quality'], string]> = {
  auto: ['auto', 'Auto quality'], high: ['high', 'High quality'], hi: ['high', 'High quality'], medium: ['medium', 'Medium quality'], med: ['medium', 'Medium quality'],
  low: ['low', 'Low quality'], lo: ['low', 'Low quality'],
};
/* the link word for each setting value, for Copy test link (the first word in each table above) */
const wordOf = <T>(t: Record<string, [T, string]>, v: T | undefined) => Object.keys(t).find((k) => t[k][0] === v);

const BOT_LEVELS = ['rookie', 'regular', 'elite', 'expert'];
const YES = new Set(['1', 'yes', 'true', 'on']);
const NO = new Set(['0', 'no', 'false', 'off']);
const MAP_ID = /^[a-z0-9-]{1,40}$/;
/* a value as written, short and safe to show */
const shown = (v: string) => (v.length > 24 ? `${v.slice(0, 24)}...` : v);

/* The link in an address, or null when it has none of these parameters (everything stays as it was). Pure. */
function readPlayLink(path: string, search: string, now = Date.now()): PlayLink | null {
  if (!hasPlayLink(path, search)) return null;
  const q = new URLSearchParams(search);
  const play = path === '/play';
  const notes: string[] = [];
  const temp: LinkTemp = {};
  const where: string[] = [];
  const tests: string[] = [];
  let to = path;
  const bad = (k: string, what: string, then: string) => {
    notes.push(`No ${what} called ${shown(q.get(k) ?? '')}.${then ? ` ${then}` : ''}`);
    q.delete(k);
  };

  if (play) {
    const r = q.has('region') ? regionOf(q.get('region')!) : undefined;
    if (r === 'auto') q.delete('region');
    else if (r) {
      q.set('region', r);
      where.push(STATUS_REGION_LABEL[r]);
    } else if (r === null) bad('region', 'region', 'Nearest server instead.');
    const m = q.has('mode') ? modeOf(q.get('mode')!, now) : undefined;
    if (m === null) bad('mode', 'mode', 'Your usual mode instead.');
    else if (m) q.set('mode', m);
    if (q.has('map')) {
      const id = (q.get('map') ?? '').trim().toLowerCase();
      if (!MAP_ID.test(id)) bad('map', 'map', '');
      else q.set('map', id);
    }
    const b = q.has('bots') ? norm(q.get('bots')!) : '';
    const bots = !q.has('room') && (YES.has(b) || BOT_LEVELS.includes(b));
    if (q.has('bots') && !bots && !NO.has(b) && !q.has('room')) notes.push(`No bot level called ${shown(q.get('bots') ?? '')}.`);
    if (m === 'ranked') {
      /* Ranked: its page, where its own ready step starts a game; nothing of the link's where goes with it */
      to = '/ranked';
      for (const k of WHERE_KEYS) q.delete(k);
      if (q.has('ping') || q.has('jitter') || q.has('loss')) notes.push('Add ping is off in Ranked.');
      for (const k of ['ping', 'jitter', 'loss']) q.delete(k);
      where.length = 0;
      where.push('Ranked');
    } else if (bots) {
      /* a private game with bots (pages/BotGame.tsx): that map and level when they're good */
      to = '/bots';
      const size = Number(q.get('size'));
      const keep: [string, string][] = [];
      if (q.has('map')) keep.push(['map', q.get('map')!]);
      if (BOT_LEVELS.includes(b)) keep.push(['bots', b]);
      /* (the game's server: BotGame.tsx makes it there) */
      if (q.get('region')) keep.push(['region', q.get('region')!]);
      if (Number.isInteger(size) && size >= 1 && size <= 4) keep.push(['size', String(size)]);
      for (const k of WHERE_KEYS) q.delete(k);
      for (const [k, v] of keep) q.set(k, v);
      where.length = 0;
      where.push(b && BOT_LEVELS.includes(b) ? `Bots (${b})` : 'Bots');
      if (q.get('region') && STATUS_REGION_LABEL[q.get('region')!]) where.unshift(STATUS_REGION_LABEL[q.get('region')!]);
    } else {
      q.delete('bots');
      q.delete('size');
      /* a public game's map is the room's pick; only a mini-game is chosen by name */
      if (q.has('map') && m !== 'mini') {
        notes.push('Quick Play picks its own map.');
        q.delete('map');
      }
      /* nf folds into the one Capture line (queues.ts lineOf): the line says both kinds can come, and why */
      if (m && m !== 'any' && lineOf(m) !== m) {
        where.push(`${modeName(m)} (one or two flags)`);
        notes.push('One-flag and two-flag games share one line.');
      } else if (m && m !== 'any') where.push(modeName(m));
    }
  }

  const pick = <T>(k: string, table: Record<string, [T, string]>, what: string, set: (v: T) => void) => {
    if (!q.has(k)) return;
    const hit = table[norm(q.get(k)!)];
    if (!hit) return bad(k, what, '');
    q.set(k, wordOf(table, hit[0]) ?? norm(q.get(k)!));
    set(hit[0]);
    tests.push(hit[1]);
  };
  pick('net', NET, 'netcode', (v) => {
    temp.netcode = v;
    temp.prediction = v !== 'off';
  });
  pick('conn', CONN, 'connection', (v) => void (temp.transport = v));
  q.delete('far');
  pick('quality', QUALITY, 'quality', (v) => void (temp.quality = v));

  let sim: SimCfg | null = null;
  for (const k of ['ping', 'jitter', 'loss'] as const) {
    if (!q.has(k)) continue;
    const n = linkNum(q.get(k));
    if (!Number.isFinite(n)) {
      notes.push(`${k === 'ping' ? 'Ping' : k === 'jitter' ? 'Jitter' : 'Loss'} needs a number.`);
      q.delete(k);
      continue;
    }
    const v = Math.min(SIM_MAX[k], Math.max(0, Math.round(n)));
    q.set(k, String(v));
    sim = { ...(sim ?? SIM_OFF), [k]: v };
  }
  if (sim) {
    if (sim.ping) tests.push(`+${sim.ping} ms`);
    if (sim.jitter) tests.push(`${sim.jitter} ms jitter`);
    if (sim.loss) tests.push(`${sim.loss}% loss`);
    if (!sim.ping && !sim.jitter && !sim.loss) sim = null;
  }

  const qs = q.toString();
  return { to: qs ? `${to}?${qs}` : to, temp, sim, label: tests.length ? `Test link: ${[...where, ...tests].join(', ')}` : '', notes };
}

/* The Play page's Copy link: Quick Play in this region and mode ('' / 'any': none) */
export function playLinkFor(o: { region?: string; mode?: string; map?: string }, origin = location.origin): string {
  const q = new URLSearchParams();
  if (o.region && STATUS_REGION_LABEL[o.region]) q.set('region', o.region);
  if (o.mode && o.mode !== 'any') q.set('mode', o.mode);
  if (o.map && o.mode === 'mini' && MAP_ID.test(o.map)) q.set('map', o.map);
  const qs = q.toString();
  return `${origin}/play${qs ? `?${qs}` : ''}`;
}

/* Settings > Network's Copy test link: your Server, netcode, connection, and Add ping when it is on */
export function testLinkFor(s: Pick<Settings, 'region' | 'netcode' | 'transport'>, sim: SimCfg, origin = location.origin): string {
  const q = new URLSearchParams();
  if (s.region && STATUS_REGION_LABEL[s.region]) q.set('region', s.region);
  q.set('net', wordOf(NET, s.netcode) ?? 'auto');
  q.set('conn', wordOf(CONN, s.transport ?? 'auto') ?? 'auto');
  if (sim.ping) q.set('ping', String(sim.ping));
  if (sim.jitter) q.set('jitter', String(sim.jitter));
  if (sim.loss) q.set('loss', String(sim.loss));
  return `${origin}/play?${q}`;
}

/* ---- the page's one link (lib/playLinkGate.ts calls applyPlayLink once, from App.tsx's first lines) ---- */
/* the line's close: the settings stay */
export const hideLink = () => setLink({ open: false });

let ended: (() => void) | null = null;
let linkSim = false;
/* "Use my settings": the link's test settings and its Add ping off now (a pending one too: SimLink.set drops it), and
   out of the address */
export function dropLinkSettings() {
  setTempSettings(null);
  if (linkSim) SIM.set(SIM_OFF);
  linkSim = false;
  ended?.();
  ended = null;
  try {
    const u = new URL(location.href);
    for (const k of TEST_KEYS) u.searchParams.delete(k);
    history.replaceState(history.state, '', u.pathname + u.search + u.hash);
  } catch {
    /* the address stays; the settings are off either way */
  }
  setLink({ label: '', notes: [], open: false });
}

export function applyPlayLink(loc: { pathname: string; search: string; hash: string } = location) {
  const link = readPlayLink(loc.pathname, loc.search);
  if (!link) return null;
  /* (through the router, so its idea of the page on screen is the new address) */
  if (link.to !== loc.pathname + loc.search) navigate(link.to, true);
  const tests = Object.keys(link.temp).length > 0;
  if (tests) setTempSettings(link.temp);
  linkSim = !!link.sim;
  /* the next game: once a game client is made and every one is closed again, the link's settings end (Add ping ends
     with its game by itself, SimLink) */
  if (tests || link.sim) {
    let started = SIM.live > 0;
    const off = SIM.subscribe(() => {
      if (SIM.live > 0) started = true;
      else if (started) {
        off();
        ended = null;
        linkSim = false;
        setTempSettings(null);
        setLink({ label: '', open: linkState().notes.length > 0 && linkState().open });
      }
    });
    ended = off;
  }
  setLink({ label: link.label, notes: link.notes, open: !!link.label || link.notes.length > 0 });
  return link;
}
