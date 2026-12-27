
interface CountRoom { custom: boolean; region: string; humans: number }
interface Looking { all: number; by: Record<string, number>; egg?: { all: number; by: Record<string, number> } }
/* the counts of the game looked for: Capture the flag's (the view's own), or Eggball's beside it (an older server
   without it: unknown; Duel's: none sent yet, unknown) */
export const lookingFor = (l: Looking | undefined, game: 'ctf' | 'egg' | 'duel'): Looking | undefined => (!l ? undefined : game === 'egg' ? l.egg : game === 'ctf' ? l : undefined);
interface RegionCount { looking: number | null; playing: number | null; games: number | null }

export function regionCount(region: string, rooms: readonly CountRoom[] | undefined, looking: Looking | undefined): RegionCount {
  const here = rooms?.filter((x) => !x.custom && x.region === region && x.humans > 0);
  return {
    looking: looking ? looking.by[region] ?? 0 : null,
    playing: here ? here.reduce((t, x) => t + x.humans, 0) : null,
    games: here ? here.length : null,
  };
}
export function allCount(rooms: readonly CountRoom[] | undefined, looking: Looking | undefined): RegionCount {
  const pub = rooms?.filter((x) => !x.custom && x.humans > 0);
  return { looking: looking ? looking.all : null, playing: pub ? pub.reduce((t, x) => t + x.humans, 0) : null, games: pub ? pub.length : null };
}
/* "3 looking · 12 playing" (a part not known yet left out) */
export function countWords(c: RegionCount): string {
  return [c.looking !== null ? `${c.looking} looking` : '', c.playing !== null ? `${c.playing} playing` : ''].filter(Boolean).join(' · ');
}
/* the full words on hover, naming the game: "3 looking for Eggball · 2 public games with people" */
export function countTitle(c: RegionCount, game: string): string {
  return [c.looking !== null ? `${c.looking} looking for ${game}` : '', c.games !== null ? `${c.games} public ${c.games === 1 ? 'game' : 'games'} with people` : ''].filter(Boolean).join(' · ');
}
const people = (c: RegionCount) => (c.looking ?? 0) + (c.playing ?? 0);

/* the rows' order: your region first, then the most people (looking and playing), then the list's own order */
export function regionOrder(regions: readonly string[], near: string | null, countOf: (r: string) => RegionCount): string[] {
  const at = new Map(regions.map((r, i) => [r, i]));
  return [...regions].sort((a, b) => Number(b === near) - Number(a === near) || people(countOf(b)) - people(countOf(a)) || at.get(a)! - at.get(b)!);
}

/* My region only with nobody there while another region has people: the one quiet line under it, "Nobody in US West
   right now. 6 looking in US East." (null: no hint) */
export function emptyHint(o: { homeOnly: boolean; near: string | null; regions: readonly string[]; countOf: (r: string) => RegionCount; label: (r: string) => string }): { text: string; region: string } | null {
  if (!o.homeOnly || !o.near) return null;
  const mine = o.countOf(o.near);
  if (mine.looking === null || mine.playing === null || people(mine) > 0) return null;
  const best = o.regions.filter((r) => r !== o.near).map((r) => ({ r, c: o.countOf(r) })).filter((x) => people(x.c) > 0).sort((a, b) => (b.c.looking ?? 0) - (a.c.looking ?? 0) || people(b.c) - people(a.c))[0];
  if (!best) return null;
  const what = (best.c.looking ?? 0) > 0 ? `${best.c.looking} looking` : `${best.c.playing} playing`;
  return { text: `Nobody in ${o.label(o.near)} right now. ${what} in ${o.label(best.r)}.`, region: best.r };
}
