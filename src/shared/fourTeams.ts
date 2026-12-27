import { TEAM_BLUE, TEAM_GOLD, TEAM_GREEN, TEAM_RED, type Team } from './constants';
import type { MapDef, MapMode } from './map';
import { ruleValue, type Rules } from './rules';

const MAX_TEAMS = 4;
/* the modes a host can play with 3 or 4 teams (Knockout: its Teams setting; Light trails: Teams), and the mini-games
   (mode 'mini': Teams, the miniTeams rule) */
export const FOUR_TEAM_MODES: readonly MapMode[] = ['knock', 'trails', 'mini'];
const FOUR_TEAM_MINIS: readonly string[] = ['paint'];

/* Green and gold, picked against red, blue and the neutral yellow so they read apart with the common colour
   blindnesses: a bluish green (Okabe-Ito's) and an amber gold (deeper than the neutral flag's yellow). c: the ball and
   label, dark: its rim and shade; light: for packs with a pale floor. */
export const FOUR_TEAM_SHADES = {
  green: { dark: { c: '#19c48a', dark: '#0b6b4b' }, light: { c: '#0f9d6e', dark: '#075c40' } },
  gold: { dark: { c: '#f5b400', dark: '#9a6a00' }, light: { c: '#d99a00', dark: '#7d5600' } },
} as const;
/* every team's colour for pages and HUD text (the in-game look follows the pack: render.ts teamColor) */
export const TEAM_HEX: Record<number, string> = { 1: '#ff3b55', 2: '#2f8cff', 3: FOUR_TEAM_SHADES.green.dark.c, 4: FOUR_TEAM_SHADES.gold.dark.c };

/* teams 1..n */
export const teamIds = (n: number): Team[] => [TEAM_RED, TEAM_BLUE, TEAM_GREEN, TEAM_GOLD].slice(0, Math.max(2, Math.min(MAX_TEAMS, n))) as Team[];

/* how many teams a game plays: 2 unless a custom game's host set more for a mode that has them */
export function teamCountFor(def: Pick<MapDef, 'mode' | 'mini'> | undefined, rules: Rules | undefined): number {
  if (!def || !rules || !FOUR_TEAM_MODES.includes(def.mode)) return 2;
  if (def.mode === 'mini') {
    if (!def.mini || !FOUR_TEAM_MINIS.includes(def.mini)) return 2;
    const v = ruleValue(rules, 'miniTeams');
    return v >= 4 ? 4 : v === 3 ? 3 : 2;
  }
  if (def.mode === 'knock') {
    /* Knockout's Teams: 0 everyone for themselves (balls still wear red and blue), 1 two teams, 2 three, 3 four */
    const v = ruleValue(rules, 'knockTeams');
    return v >= 3 ? 4 : v === 2 ? 3 : 2;
  }
  const v = ruleValue(rules, 'teams');
  return v >= 4 ? 4 : v === 3 ? 3 : 2;
}

type Scored = { score: readonly number[]; score34?: readonly number[] };
/* a team's points: red and blue in score, green and gold in score34 */
export const teamScore = (s: Scored, t: number) => (t === TEAM_RED ? s.score[0] ?? 0 : t === TEAM_BLUE ? s.score[1] ?? 0 : t === TEAM_GREEN ? s.score34?.[0] ?? 0 : t === TEAM_GOLD ? s.score34?.[1] ?? 0 : 0);
/* how many teams a state or result plays (2 unless it says) */
export const stateTeams = (s: { teams?: number } | null | undefined) => (s?.teams && s.teams > 2 ? Math.min(MAX_TEAMS, s.teams) : 2);
/* the teams best first by points (ties keep team order) */
export const teamsRanked = (s: Scored & { teams?: number }) =>
  teamIds(stateTeams(s)).map((t) => ({ team: t, score: teamScore(s, t) })).sort((a, b) => b.score - a.score || a.team - b.team);
