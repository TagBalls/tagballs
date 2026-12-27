/* Heavyweights (shared/heavyweightsLive.ts): a side-view mini-game. Floating platforms over the drop, and Heavy is
 everyone's only ability (abilitySets.ts abilityCfg: Ability 1, Space, on Knockout's meter, with Knockout's livelier
 ball bounce), public games too. Roll, jump, and hold Heavy to slam and stand firm.

 - Rounds: everyone on a spawn, a short still moment (HW.hold), go. Below the line (HW.drop tiles under the lowest
   platform) and you're out for the round. Last ball on wins the round (teams, rule hwTeams: the last team on). A short
   pause (HW.gap, no hold: the winner rolls on), then everyone back. First to hwWins rounds (3; Party 2) wins the game,
   else the most at the clock.
 - The line rises: from HW.riseAt into a round it climbs at least HW.rise tiles a second, faster on a tall map so it
   passes the highest ledge HW.riseSecs after it starts (hwRate), so a round always ends in time. When everyone
   left would go under on the same tick, the highest ball stays, so a round always has a winner.
 - Knockouts: a fall within HW.credit ticks of a touch is the toucher's.

 Server: server/minis/groupL.ts (rules and bots). Browser: game/minis/groupL.ts (the hold for prediction, the line,
 the round banner). Maps: shared/minis/groupL.ts. */
import { TICK_RATE } from './constants';
import { isDiagChar, isSolidChar, type MapDef } from './map';
import type { JumpState } from './simData/physics';

export const HW_ID = 'heavyweights';

export const HW = {
  /* still on the spawns before a round's go (rounds after the first), the pause after a round */
  hold: TICK_RATE,
  gap: 2 * TICK_RATE,
  /* the line: this many tiles under the lowest platform's top row */
  drop: 3,
  /* it starts rising this long into a round, at this many tiles a second; it glows a warning `warn` before */
  riseAt: 15 * TICK_RATE,
  rise: 0.5,
  riseSecs: 20,
  warn: 2 * TICK_RATE,
  /* a fall this soon after a touch counts as the toucher's knockout */
  credit: 4 * TICK_RATE,
  /* rounds to win in Party */
  partyWins: 2,
} as const;

/* the wire (MiniState.data): round, phase ('go' a round is on, balls holding still until s; 'gap' the pause after),
   start tick, the tick the line starts rising, the line's first height (tiles) and its speed (tiles/s), the pause's end, the last round's
   winner (a player id, or a team in teams games: wt), and rounds to win */
export interface HwData {
  r: number;
  ph: 'go' | 'gap';
  s: number;
  rise: number;
  base: number;
  v: number;
  until: number;
  won?: number;
  wt?: number;
  need: number;
  teams?: boolean;
}

/* the line at a tick (tiles, from the top: smaller is higher). Server and browser alike. */
export function hwLine(d: Pick<HwData, 'rise' | 'base' | 'v'>, tick: number): number {
  if (!d.rise || tick <= d.rise) return d.base;
  return d.base - ((tick - d.rise) / TICK_RATE) * (d.v || HW.rise);
}

/* a round's still moment: is this tick in it (rounds after the first: from the respawn to go) */
export const hwHolding = (d: Pick<HwData, 'ph' | 's' | 'r'> | undefined, tick: number) => !!d && d.ph === 'go' && d.r > 1 && tick >= d.s - HW.hold && tick < d.s;
/* the jump state every ball holds while still (server/minis/groupL.ts settle, and prediction alike) */
export function hwSettle(j: JumpState) {
  j.cooldown = 0;
  j.rising = false;
  j.air = true;
  j.up = false;
}

/* the platforms: runs of solid tiles with open air over them, each [top row, first x, last x], top to bottom */
type HwLedge = { y: number; x0: number; x1: number };
const solidCh = (c: string | undefined) => c !== undefined && (isSolidChar(c) || isDiagChar(c));
function hwLedges(rows: readonly (string | readonly string[])[]): HwLedge[] {
  const out: HwLedge[] = [];
  for (let y = 1; y < rows.length; y++) {
    const row = rows[y], up = rows[y - 1];
    let x0 = -1;
    for (let x = 0; x <= row.length; x++) {
      const on = x < row.length && solidCh(row[x]) && !solidCh(up[x]);
      if (on && x0 < 0) x0 = x;
      if (!on && x0 >= 0) {
        out.push({ y, x0, x1: x - 1 });
        x0 = -1;
      }
    }
  }
  return out;
}

/* what a map for it needs (the editor's Check tab) */
export function hwNeeds(def: MapDef): string[] {
  const out: string[] = [];
  if (!def.gravity) out.push('Turn gravity on (Map tab): it plays side view.');
  const ledges = hwLedges(def.tiles);
  if (!ledges.some((l) => l.x1 - l.x0 >= 5)) out.push('Needs a platform 6 tiles wide or more.');
  const spawns = def.tiles.join('').replace(/[^rb]/g, '').length;
  if (spawns < 2) out.push('Needs 2 or more spawns on the platforms.');
  const low = ledges.reduce((m, l) => Math.max(m, l.y), 0);
  if (low + HW.drop > def.tiles.length - 1) out.push(`Leave ${HW.drop + 1} rows under the lowest platform to fall into.`);
  return out;
}
