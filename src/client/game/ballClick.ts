interface Watching {
  spectator: boolean;
  outOfRound: boolean;
}
export const ballClicks = (v: Watching): boolean => v.spectator || v.outOfRound;
export const petClicks = (v: Watching & { hangout: boolean }): boolean => v.hangout || ballClicks(v);

/* The touch Switch ball button (the Z key's action, for a touch screen without a keyboard): on a team in a game that
   has spares or map balls (shared/spares.ts canSwitchBalls), before the end, with a spare you could take over: one on
   your team, or a neutral map ball (a spare on no team). */
export function switchButtonShows(v: {
  touch: boolean;
  me: { team: number; spare?: boolean } | null | undefined;
  spec: number;
  canSwitch: boolean;
  ended: boolean;
  players: Iterable<{ team: number; spare?: boolean }>;
}): boolean {
  const me = v.me;
  if (!v.touch || !me || me.team === v.spec || me.spare || !v.canSwitch || v.ended) return false;
  for (const p of v.players) if (p.spare && (p.team === me.team || p.team === v.spec)) return true;
  return false;
}
