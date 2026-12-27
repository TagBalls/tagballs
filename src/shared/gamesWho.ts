
/* one person or bot as the card shows them */
export interface WhoPerson {
  /* the name as shown in the game, or "Player" when hidden from this viewer */
  name: string;
  team: number;
  flair?: string | null;
  /* the account name, for the staff mark (only when the name isn't hidden) */
  user?: string;
  friend?: true;
  you?: true;
  bot?: true;
  /* a bot's level (Regular, Elite...) */
  level?: string;
  guest?: true;
  /* hidden from this viewer (they hide their online status, or blocked you) */
  anon?: true;
}

export interface WhoView {
  /* each playing team, red then blue then the rest, its people in order (orderTeam) */
  teams: { team: number; people: WhoPerson[] }[];
  /* people spectating (never a staff ghost: it's in no room's list) */
  specs: number;
  /* your friends in the game, playing or spectating */
  friends: number;
  /* false: the room didn't say who is in it (older code): nothing to show, which isn't "nobody" */
  known?: false;
}

/* a team's order: you, your friends, everyone else, then bots; the room's own order within each */
function orderTeam(people: readonly WhoPerson[]): WhoPerson[] {
  const rank = (p: WhoPerson) => (p.bot ? 3 : p.you ? 0 : p.friend ? 1 : 2);
  return people.map((p, i) => ({ p, i })).sort((a, b) => rank(a.p) - rank(b.p) || a.i - b.i).map((x) => x.p);
}

/* the people and bots of a game as one view: teams in order (red 1, blue 2, then others), spectators counted */
export function viewOf(people: readonly WhoPerson[]): WhoView {
  const byTeam = new Map<number, WhoPerson[]>();
  let specs = 0, friends = 0;
  for (const p of people) {
    if (p.friend) friends++;
    if (p.team === 0) {
      if (!p.bot) specs++;
      continue;
    }
    if (!byTeam.has(p.team)) byTeam.set(p.team, []);
    byTeam.get(p.team)!.push(p);
  }
  const teams = [...byTeam.entries()].sort((a, b) => a[0] - b[0]).map(([team, ps]) => ({ team, people: orderTeam(ps) }));
  return { teams, specs, friends };
}

/* "2 friends here", "1 friend here" */
export const friendsLine = (n: number) => (n > 0 ? `${n} ${n === 1 ? 'friend' : 'friends'} here` : '');
