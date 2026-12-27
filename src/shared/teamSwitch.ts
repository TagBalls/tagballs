import { TEAM_RED, TICK_RATE, otherTeam, teamName, type Team } from './constants';

/* private games, host's choice: 'fair' (the rule above, the default), 'any' (any time there's a seat), 'off' */
type SwitchRule = 'fair' | 'any' | 'off';
/* least time between two team switches in a live game */
const SWITCH_COOLDOWN = 10 * TICK_RATE;
/* bonus XP at the end of a game for a player who switched to the losing team and finished there */
export const HELP_XP = 20;

interface SwitchView {
  rule: SwitchRule;
  to: Team;
  /* people (not bots) on your team, you included, and on the other team */
  mine: number;
  theirs: number;
  teamSize: number;
  /* red, blue */
  score: [number, number];
  carrying: boolean;
  /* ticks since your last team switch in this game */
  since: number;
  /* already credited for helping once this game: no second bonus */
  spent?: boolean;
  /* 4-team games (shared/fourTeams.ts): every team's points by team id, and the team you're on (else red and blue) */
  all?: number[];
  from?: Team;
  /* the only person in the room (bots aside, nobody watching): any switch, any time */
  alone?: boolean;
}

const scoreOf = (score: [number, number], t: Team) => (t === TEAM_RED ? score[0] : score[1]);
const ptsOf = (v: SwitchView, t: Team) => (v.all ? v.all[t] ?? 0 : scoreOf(v.score, t));
const fromOf = (v: SwitchView) => v.from ?? otherTeam(v.to);

/* moving to `to` helps: it's behind on caps right now and isn't the bigger team. Not to a team that's tied or ahead,
   and only once a game. */
export function helps(v: SwitchView) {
  if (v.spent || v.alone) return false;
  const them = ptsOf(v, v.to), us = ptsOf(v, fromOf(v));
  return them < us && v.theirs <= v.mine;
}

/* why this switch isn't allowed, or '' */
export function switchProblem(v: SwitchView): string {
  if (v.alone) return '';
  if (v.rule === 'off') return 'Switching is off';
  if (v.carrying) return 'Not with the flag';
  if (v.since < SWITCH_COOLDOWN) return `Wait ${Math.ceil((SWITCH_COOLDOWN - v.since) / TICK_RATE)} s`;
  if (v.theirs >= v.teamSize) return `${teamName(v.to)} is full`;
  if (v.rule === 'any') return '';
  if (v.theirs > v.mine) return `${teamName(v.to)} has more players`;
  if (v.theirs === v.mine) {
    const them = ptsOf(v, v.to), us = ptsOf(v, fromOf(v));
    if (them >= us) return them > us ? `${teamName(v.to)} is ahead` : 'Teams are even';
  }
  return '';
}

/* the only person in the room: no other player who isn't a bot or a spare ball, on a team or watching */
export const aloneIn = (players: Iterable<{ id: number; bot?: unknown; spare?: unknown }>, you: number) => {
  for (const p of players) if (p.id !== you && !p.bot && !p.spare) return false;
  return true;
};
