/* Boost (protocol 19): a meter each ball spends to speed up past its top speed, refilled by boost pads.

 - The rule: a custom game's 'boost' (rules.ts, Movement: Map default / On / Off), else the map's own (MapDef.boost).
   Never on gravity maps. Public games pass no rules, so the map decides there (no built-in public map has it).
 - The meter: whole units, 0 to BOOST.full (200; the HUD shows it as 0 to 100), BOOST.start (66, about 33) at each
   spawn and kickoff. Holding the Boost key (constants.ts KEY_BOOST, default Shift) on the ground with units left
   thrusts BOOST.accel tiles/s² the way you steer (your speed's way when no move key is held), up to BOOST.cap tiles/s
   along that way, and spends a unit a tick (BOOST.full ticks: 3.3 s of boost). In the air nothing is spent.
 - Pads (MapDef.marks kinds 'boost' and 'boostbig', editor Mode pieces): a ball on the ground whose centre comes within
   the pad's reach takes BOOST.small (24, about 12) or a full meter, unless it's full already; the pad comes back after
   BOOST.smallBack / BOOST.bigBack ticks. The room keeps the pads (GameState.boostPads: the tick each is back, 0 up).
 - Sync: the snapshot's boost block (tagged block SNAP_BOOST_MARK: id u8, units u8 for each ball), so prediction
   replays your thrust exactly from the server's meter; pad pickups are found the same way on both sides (boostPads
   with the server's pad list at the snapshot), so a pad taken in the replay fills the meter there too.
 Shared by the room and prediction; planck only through the Body it's handed. */
import type { BoostBody as Body } from './simData/bodyLike';
import { TICK_RATE } from './constants';
import type { MapDef } from './map';
import { ruleValue, type Rules } from './rules';
import { marksOf } from './minis/marks';
import { BOOST_RUN } from './boostLive';

export const BOOST = {
  full: 200,
  start: 66,
  small: 24,
  /* tiles/s² along the way you steer, while held */
  accel: 15,
  /* tiles/s: the most boost takes you to along that way (top speed is 6.25 an axis, about 8.8 on a diagonal) */
  cap: 11.5,
  /* below this speed with no move key held there's no way to boost */
  minSpeed: 0.5,
  smallR: 0.8,
  bigR: 1.05,
  smallBack: 4 * TICK_RATE,
  bigBack: 10 * TICK_RATE,
} as const;

const BOOST_AIR_INF = (globalThis as { __TB_BOOST_AIR_INF?: boolean }).__TB_BOOST_AIR_INF !== false;
export const boostInfOn = (def: Pick<MapDef, 'boostInf'> | null | undefined) => !!def?.boostInf;
export const boostInAir = (def: Pick<MapDef, 'boostInf' | 'shell'> | null | undefined) => BOOST_AIR_INF && !!def?.boostInf && !def.shell;

/* the HUD's 0 to 100 */
export const meterPct = (units: number) => Math.round((Math.max(0, Math.min(BOOST.full, units)) * 100) / BOOST.full);

/* Is Boost on in this game: the host's pick, else the map's; never on a gravity map */
export function boostOn(rules: Rules | undefined, def: Pick<MapDef, 'boost'> | null | undefined, gravity: boolean) {
  if (gravity || !BOOST_RUN.on) return false;
  const v = ruleValue(rules, 'boost');
  return v === 1 ? true : v === 2 ? false : !!def?.boost;
}

/* each ball's meter (units) and whether it boosted this tick (for drawing) */
interface BoostState { m: number; on: boolean }
const states = new WeakMap<Body, BoostState>();
export function boostOf(body: Body): BoostState {
  let s = states.get(body);
  if (!s) states.set(body, (s = { m: BOOST.start, on: false }));
  return s;
}
export function setBoost(body: Body, units: number) {
  const s = boostOf(body);
  s.m = Math.max(0, Math.min(BOOST.full, Math.round(units)));
  s.on = false;
}

/* the pads on a map, in order (their index is the wire's): small ones, then big ones */
export interface BoostPad { x: number; y: number; big: boolean }
export function boostPadsOf(def: Pick<MapDef, 'marks'> | null | undefined): BoostPad[] {
  return [...marksOf(def, 'boost').map((m) => ({ x: m.x, y: m.y, big: false })), ...marksOf(def, 'boostbig').map((m) => ({ x: m.x, y: m.y, big: true }))];
}

/* Pads taken this tick (after the step): each ball on the ground (`grounded`) whose centre is within a pad's reach
   takes it, unless its meter is full. back: the tick each pad is up again (0 up), changed in place. Returns the pads
   taken, with who took them, for the room's events. Balls in id order, so the room and prediction pick the same one. */
export function boostPads(pads: readonly BoostPad[], back: number[], balls: readonly { id: number; body: Body; grounded: boolean }[], tick: number): { i: number; id: number }[] {
  const out: { i: number; id: number }[] = [];
  if (!pads.length) return out;
  for (let i = 0; i < pads.length; i++) {
    if ((back[i] ?? 0) > tick) continue;
    const pd = pads[i], r = pd.big ? BOOST.bigR : BOOST.smallR;
    for (const b of balls) {
      if (!b.grounded || !b.body.isActive()) continue;
      const s = boostOf(b.body);
      if (s.m >= BOOST.full) continue;
      const q = b.body.getPosition();
      if ((q.x - pd.x) ** 2 + (q.y - pd.y) ** 2 > r * r) continue;
      s.m = pd.big ? BOOST.full : Math.min(BOOST.full, s.m + BOOST.small);
      back[i] = tick + (pd.big ? BOOST.bigBack : BOOST.smallBack);
      out.push({ i, id: b.id });
      break;
    }
  }
  return out;
}

/* the snapshot's boost block: (id u8, units u8) for each ball */
export const SNAP_BOOST_MARK = 0xb8;
export function readBoostBlock(bytes: Uint8Array | undefined): Map<number, number> {
  const m = new Map<number, number>();
  if (!bytes) return m;
  for (let i = 0; i + 1 < bytes.length; i += 2) m.set(bytes[i], bytes[i + 1]);
  return m;
}
