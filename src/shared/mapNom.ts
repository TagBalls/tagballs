
/* every number nominations run on, in one place */
export const NOM = {
  /* games played on it (map_stats.plays) */
  minPlays: 200,
  /* different signed-in players in its saved games, not counting its maker */
  minPlayers: 30,
  /* ratings (likes, mehs and dislikes, not its maker's) and the liked share: a like counts 1, a meh half */
  minRatings: 20,
  minLiked: 0.7,
  /* nominations waiting for a verdict per maker at once; TagBalls Plus makers get more */
  slots: 1,
  plusSlots: 3,
  /* after a decline, that map waits this long before it can be nominated again */
  cooldownDays: 14,
  noteMax: 300,
} as const;

export interface NomProgress { plays: number; players: number; ratings: number; liked: number }
export type NomStatus = 'pending' | 'approved' | 'declined' | 'withdrawn';
export interface Nomination {
  id: number;
  mapId: string;
  name: string;
  author: string;
  /* who nominated it (the maker or an editor) */
  by: string;
  /* the saved version nominated: approval pins this one (server/mapPins.ts) */
  version: number;
  status: NomStatus;
  note: string;
  at: number;
  decided: number | null;
  decidedBy: string;
  /* the numbers when it was nominated */
  progress: NomProgress;
  mode: string;
}
/* the map page's and editor's box: where the map stands */
export interface NomState {
  progress: NomProgress;
  /* every threshold met */
  ready: boolean;
  /* you may nominate it (maker or editor) */
  mine: boolean;
  /* why the button is off right now ('' when it isn't) */
  why: string;
  /* its latest nomination */
  last: Nomination | null;
  /* the maker's waiting nominations and how many they may have */
  used: number;
  max: number;
  /* a decline's wait ends then (0: none) */
  until: number;
  inRotation: boolean;
}

/* "142/200 plays, 18/20 ratings": what's still short, or all four when nothing is */
export function nomShort(p: NomProgress): string[] {
  const out: string[] = [];
  if (p.plays < NOM.minPlays) out.push(`${p.plays}/${NOM.minPlays} plays`);
  if (p.players < NOM.minPlayers) out.push(`${p.players}/${NOM.minPlayers} players`);
  if (p.ratings < NOM.minRatings) out.push(`${p.ratings}/${NOM.minRatings} ratings`);
  if (p.ratings >= NOM.minRatings ? p.liked < NOM.minLiked : false) out.push(`${Math.round(p.liked * 100)}% liked, needs ${Math.round(NOM.minLiked * 100)}%`);
  return out;
}

export const nomReady = (p: NomProgress) => p.plays >= NOM.minPlays && p.players >= NOM.minPlayers && p.ratings >= NOM.minRatings && p.liked >= NOM.minLiked;
