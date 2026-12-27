/* The daily race track's bot lap on the Rust room (dailyGen.ts lapCheck): an Elite bot, Race with one lap, the
   countdown cut, played on room_rs.wasm, the module the browser's local games run (room-wasm/), headless. The bot
   thinks in the Rust brain in the same instance; a track its gate refused would be played worse by it (the degrade:
   no TypeScript brain is left since TS-OFF stage 5's patch 93). Every generated track is played by the brain itself
   since tsoff-7b (Race with one lap; scripts/daily-rs-test.ts counts where the bot thinks). The room's base is made in the module (lapBase): no
   TypeScript room is made for a lap.
   The module is the one `setDailyRoomRs` gave (the helpers Worker's MapCheck, helpersWorker.ts; tests), else Node's
   file (dailyGen.ts). A track the site's gate or the module won't play, or a trap mid-lap, is no lap (the step fails).
   The room's random is seeded from the track's id, the brain on the channel draws from a stream of its own, so a
   track's lap is the same every time it is checked. Since tsoff9-9a there is no TypeScript lap; the TypeScript room's
   laps it was proven against (51 tracks the same to the tick with its bot on the same brain path; 48 of 51 with its
   own bot) are kept in scripts/expect/daily-lap-ts.json (scripts/daily-rs-test.ts). */
import type { MapDef } from '../shared/map';
import { TEAM_RED, TICK_RATE } from '../shared/constants';
import { seedOf } from '../shared/course';
import { RsRoom, rsBaseFor, rsBaseRefused, rsFeats, rsRoomWhy } from './rsRoom';

let roomRs: WebAssembly.Module | null = null;
/* the module the laps play on (null: Node's file, dailyGen.ts) */
export function setDailyRoomRs(mod: WebAssembly.Module | null) {
  roomRs = mod;
}
export const dailyRoomRs = () => roomRs;

/* mulberry32, as the Rust room's own Math.random (room.rs random) */
function mulberry(s0: number) {
  let s = s0 >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
/* a track's lap seed */
const lapSeed = (def: MapDef) => seedOf(`${def.id}:lap`) >>> 0 || 1;

/* The lap's room (an Elite bot's private room, Race with one lap, as the TypeScript room's lapRoom made it before
   tsoff9-9a), as the module's base. The rules are
   setRules({raceLaps: 1})'s, over the room's empty ones (raceLaps changes no physics, timing or powerups; the base was
   proven equal to the TypeScript room's on 51 tracks, its hashes kept in scripts/expect/daily-lap-ts.json). Null when
   the module can't make one (a module from before room_base). */
const LAP_SETTINGS = { timeLimitMin: 10, capLimit: 0, mercy: 0, bots: false, botLevel: 'elite', rules: { raceLaps: 1 } };
function lapBase(mod: WebAssembly.Module, def: MapDef, seed: number) {
  return rsBaseFor(mod, { map: def, isPrivate: true, settings: LAP_SETTINGS, name: 'lap', id: 'lap', code: 'lap', region: '', seed });
}

/* why the module won't play this lap (null: it will), from its base's settings */
function rsLapWhy(mod: WebAssembly.Module, def: MapDef, base: Record<string, unknown>): string | null {
  return rsRoomWhy(def, base.settings as Record<string, unknown>, rsFeats(mod));
}

/* The lap on the module, in slices of `slice` ticks (a yield between): its time in ticks, null when the bot didn't lap
   in 150 s or the deadline passed, 'refused' when the site's gate or the module won't play it.
   Throws on a trap. */
export function* rsLapG(mod: WebAssembly.Module, def: MapDef, deadline: number, slice: number, seed = lapSeed(def)): Generator<void, number | null | 'refused'> {
  const rand = mulberry(seed);
  const seeded = <T>(f: () => T): T => {
    const keep = Math.random;
    Math.random = rand;
    try { return f(); } finally { Math.random = keep; }
  };
  const made = seeded(() => {
    const base = lapBase(mod, def, seed);
    /* (rsBaseRefused: the room's own gate refused the map, room.rs room_gate) */
    if (!base || rsBaseRefused(base) || rsLapWhy(mod, def, base)) return null;
    const rs = new RsRoom(mod, { map: def, base, name: 'lap', title: 'lap', headless: true }, { seed });
    rs.addBot(TEAM_RED);
    rs.act({ a: 'go' } as never);
    return rs;
  });
  if (!made) return 'refused';
  const rs = made;
  const t0 = Date.now();
  try {
    for (let i = 0; i < 150 * TICK_RATE; ) {
      const best = seeded(() => {
        for (const end = Math.min(i + slice, 150 * TICK_RATE); i < end; i++) {
          rs.step(t0 + ((rs.tick + 1) * 1000) / TICK_RATE);
          for (const x of rs.said()) {
            const runs = x.t === 'state' ? ((x.state as { mode?: { k?: string; runs?: { best?: number }[] } } | undefined)?.mode?.runs ?? null) : null;
            if (runs?.[0]?.best !== undefined) return runs[0].best;
          }
        }
        return undefined;
      });
      if (best !== undefined) return best;
      if (Date.now() > deadline) return null;
      yield;
    }
    return null;
  } finally {
    rs.close();
  }
}
