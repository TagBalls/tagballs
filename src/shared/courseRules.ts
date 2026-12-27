/* Course boards' keys beyond the map's own hash (server/runs.ts saveRun, courseClears.ts, courseRecords.ts). Its own
   file, apart from shared/runs.ts, which the room relay bundles: nothing here goes to the rooms. */
import type { MapDef } from './map';
import { mapHash } from './runs';

/* The rule set a board was played under (RECORDS-STATE "Rule set"). The id is the room's own integer, the gravity feel
   it reports (RoomInfo.gf; a finished run carries it: soloLog gf, and the room's run report once room-14c sends it);
   a run without one is rule set 1. Every rule set up to RULES_PLAIN keeps the plain map hash, so the boards stored so
   far (played at feel 6 or before) stay as they are; a later one keys its own board: `<mapHash>.r<n>`.
   COURSE_RULES is the rule set the boards are read at: the single hook, bumped to the room's number in the same batch
   as the room change that raises it (room-14c: 7, 8, 9). No new column: the fold is in run_times.hash. */
const RULES_PLAIN = 6;
/* room-14c: gravity rule set 9 (launch-jump 7, wall-kick-key 8, slope-roll 9), with the room change that plays it */
const COURSE_RULES: number = 9;
export const rulesOf = (n: unknown): number => (Number.isInteger(n) && (n as number) > 0 && (n as number) < 1000 ? (n as number) : 1);
/* a board's key: a run saved without a rule set is rule set 1 (rulesOf), never the current one */
export const foldRules = (hash: string, rules: unknown): string => {
  const r = rulesOf(rules);
  return r <= RULES_PLAIN ? hash : `${hash}.r${r}`;
};
/* the rule set boards are read at: COURSE_RULES (a test may read them at another, setReadRules) */
let readRules = COURSE_RULES;
export const readRulesNow = () => readRules;
/* the rule set a course's runs are played under now: the rule set boards are read at on a map the gravity feel plays
   (server-rs gravity.rs feel2: a gravity map that is no mini-game and no shell, boxy.rs box_map; there the room says gf
   in RoomInfo and its run report), else rule set 1 (a top-down course: its room says none, its board as before) */
const feelPlays = (def: Pick<MapDef, 'gravity' | 'mode' | 'shell'>): boolean => typeof def.gravity === 'number' && def.gravity > 0 && def.mode !== 'mini' && !def.shell;
export const rulesFor = (def: Pick<MapDef, 'gravity' | 'mode' | 'shell'>): number => (feelPlays(def) ? readRules : 1);
/* two rule sets that share a board (both up to RULES_PLAIN, or equal) */
export const sameRules = (a: unknown, b: unknown): boolean => foldRules('', a) === foldRules('', b);
/* the board a course's current version is read from (its map hash under the rule set its runs are played under now) */
export const boardOf = (def: MapDef): string => foldRules(mapHash(def), rulesFor(def));
/* the rule set shared/maps/daily.json's bot times were found under (scripts/tas.ts --daily, before room-14c), and the
   one a daily_maps row saved before the rules column was kept (dailyGen.ts saveChoice) */
export const DAILY_LIST_RULES = 6;
/* shared/maps/tas.json: a map's row is its best-possible time found under rule set 6 (scripts/tas.ts before room-14c);
   a later rule set's own time sits beside it in the row as r<n> ({ ticks, hash, ghost }), written by scripts/tas.ts
   with the module that plays that rule set. A course reads the time of the rule set its runs are played under now
   (rulesFor), else none: no time shown, no "tas" hold, no floor from it. */
export const TAS_LIST_RULES = 6;
export type TasTime = { ticks: number; hash: string; ghost?: string };
const tasRulesKey = (rules: unknown): string | null => (sameRules(rules, TAS_LIST_RULES) ? null : `r${rulesOf(rules)}`);
export function tasOf(row: (TasTime & Record<string, unknown>) | undefined, rules: unknown): TasTime | undefined {
  if (!row) return undefined;
  const k = tasRulesKey(rules);
  return k ? (row[k] as TasTime | undefined) : row;
}
/* the tie order after time and date on every board: the lower account id as a number (a solo team is one id; a team's
   sorted ids compare by length, then as text) */
export const TEAM_ORDER = 'length(team), team';
