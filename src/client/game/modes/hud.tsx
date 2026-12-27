/* The new modes on the game page (shared/modes.ts): the line under the score, the end screen's extras and the
 countdown tips. Each mode's own pieces live in its file; this picks by the room's mode. */
import type { MapMode } from '../../../shared/map';
import type { GameClient } from '../client';
import { InfectEnd, InfectHud, INFECT_TIPS } from './infectHud';
import { RaceEnd, RaceHud, RACE_TIPS } from './raceHud';
import { TrailsEnd, TrailsHud, TRAILS_TIPS } from './trailsHud';
import { KnockEnd, KnockHud, KNOCK_TIPS } from './knockHud';
import './modes.css';
/* (the mini-games' parts come with their code: game/minisLoad.ts) */
import { MiniEnd, MiniHud, PartyEnd } from '../minisLoad';
import { GoalEnd, GoalHud, GOAL_TIPS } from './goalHud';
export { MiniCard } from '../minisLoad';

export function ModeHud({ client }: { client: GameClient }) {
  /* (Reach the goal rides on a flag map: shared/goal.ts) */
  if (client.state.mode?.k === 'goal') return <GoalHud client={client} />;
  switch (client.room?.mode) {
    case 'mini': return <MiniHud client={client} />;
    case 'infect': return <InfectHud client={client} />;
    case 'race': return <RaceHud client={client} />;
    case 'trails': return <TrailsHud client={client} />;
    case 'knock': return <KnockHud client={client} />;
    default: return null;
  }
}

export function ModeEnd({ client }: { client: GameClient }) {
  const r = client.end?.mode;
  const party = client.end?.party;
  if (party) return <><PartyEnd client={client} p={party} />{r?.k === 'mini' && !party.final && <MiniEnd client={client} r={r} />}</>;
  if (!r) return null;
  switch (r.k) {
    case 'mini': return <MiniEnd client={client} r={r} />;
    case 'infect': return <InfectEnd client={client} r={r} />;
    case 'race': return <RaceEnd client={client} r={r} />;
    case 'trails': return <TrailsEnd client={client} r={r} />;
    case 'goal': return <GoalEnd client={client} r={r} />;
    case 'knock': return <KnockEnd client={client} r={r} />;
    default: return null;
  }
}

const HANG_TIPS = ['No score here. Roll around, chat and play with the toys.', 'Emotes and taunts work here too.', 'Copy this map in the editor and make your own hangout.'];
const DISC_TIPS = ['Holding the disc, you can’t move. Throw it within the time.', 'Click to throw the disc where you point, or F to throw it the way you go.', 'Catch it in your end zone to score.', 'A throw that hits a wall or lands is a turnover.'];

/* the countdown's tips for a mode (null: the usual ones) */
/* (goal: a Reach the goal map, shared/goal.ts) */
export function modeTips(mode: MapMode | undefined, goal = false): readonly string[] | null {
  if (goal) return GOAL_TIPS;
  switch (mode) {
    case 'infect': return INFECT_TIPS;
    case 'race': return RACE_TIPS;
    case 'trails': return TRAILS_TIPS;
    case 'knock': return KNOCK_TIPS;
    case 'hang': return HANG_TIPS;
    case 'disc': return DISC_TIPS;
    default: return null;
  }
}

/* the red and blue score columns: nothing to count in a hangout; Race (unless it's a team race), Light trails and
   Knockout show their own line instead */
export const modeHidesScore = (mode: MapMode | undefined, teamRace = false, soloMini = false) => mode === 'hang' || mode === 'trails' || mode === 'knock' || (mode === 'race' && !teamRace) || (mode === 'mini' && soloMini);
