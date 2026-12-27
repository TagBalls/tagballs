
export const RANK_PLACES = 10;
export const FIRST_POINTS = 5;
/* 10 for the record down to 1 for 10th; nothing past it */
export const placePoints = (place: number) => (Number.isInteger(place) && place >= 1 && place <= RANK_PLACES ? RANK_PLACES + 1 - place : 0);
/* the line the pages show under the ranking */
export const POINTS_LINE = `Points per course: 10 for the record, 9 for 2nd, down to 1 for 10th, and ${FIRST_POINTS} for the first clear. Solo times on built-in courses and on community courses staff pick for records; none on maps you made.`;

export interface RecName {
  /* the account name (its profile link), or null when the profile rules hide it */
  name: string | null;
  display?: string | null;
}

export interface RankRow extends RecName {
  rank: number;
  pts: number;
  /* records held, top 10 places and first clears, on the counted courses */
  wr: number;
  top: number;
  fc: number;
}

export interface Ranking {
  rows: RankRow[];
  total: number;
  page: number;
  pages: number;
  per: number;
  /* you, signed in with points */
  you?: Omit<RankRow, 'name' | 'display'>;
  /* counted courses still waiting to be scored (the first pass after this ships goes a few dozen courses a read) */
  pending: number;
}

export interface FirstClearRow extends RecName {
  mapId: string;
  mapName: string;
  ticks: number;
  /* absent on a profile whose activity times are private */
  at?: number;
  /* the date was rebuilt (the clear is that old or older): shown as "about" */
  approx?: true;
}

export interface Standing {
  pts: number;
  rank: number | null;
  wr: number;
  top: number;
  fc: number;
  firsts: FirstClearRow[];
}

/* an earlier version of a course's board (its map changed since): GET /api/records/versions/<id> */
export interface BoardVersion {
  hash: string;
  current: boolean;
  finishers: number;
  record?: RecName & { ticks: number; at: number };
}
