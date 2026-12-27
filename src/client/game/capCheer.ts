import { TEAM_SPEC } from '../../shared/constants';

export interface CapFeel {
  /* our capture jingle (true) or theirs */
  good: boolean;
  crowd: 'cheer' | 'groan' | 'neutral';
  /* the scorer's celebration (render.ts celebrate) and its sting (sound.ts sfx.capture's celeb) */
  celebrate: boolean;
}

export function capFeel(o: { id: number; team: number; you: number; myTeam: number; noTeams: boolean }): CapFeel {
  if (o.myTeam === TEAM_SPEC) return { good: true, crowd: 'neutral', celebrate: true };
  const good = o.noTeams ? o.id === o.you : o.team === o.myTeam;
  return { good, crowd: good ? 'cheer' : 'groan', celebrate: good };
}

/* the end of a game: a win cheers, a loss groans, watching a game someone won gets the plain cheer */
export function endCrowd(outcome: 'win' | 'loss' | 'draw' | 'watch', hasWinner: boolean): 'win' | 'lose' | 'neutral' | null {
  return outcome === 'win' ? 'win' : outcome === 'loss' ? 'lose' : outcome === 'watch' && hasWinner ? 'neutral' : null;
}
