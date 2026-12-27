import { estPing, isRegion, type Pings, type Region, type Where } from './regions';

export function chooseInSet<T extends { region: string; humans: number }>(open: readonly T[], o: { where: Where; set: readonly Region[]; pings?: Pings | null; alike?: (r: T) => number; boxes?: readonly Region[]; takes?: readonly Region[] }): { room: T | null; region: Region; none?: true } {
  const rank = (r: Region) => o.pings?.[r] ?? estPing(o.where, r);
  const order = [...o.set].sort((a, b) => rank(a) - rank(b));
  const boxed = new Set<string>(o.boxes ?? []);
  const view = open
    .filter((src) => isRegion(src.region) && o.set.includes(src.region))
    .map((src) => ({ src, region: src.region as Region, humans: src.humans, runsOn: (src as { runsOn?: string }).runsOn }))
    .filter((v) => !(v.humans === 0 && v.runsOn === 'cloud' && boxed.has(v.region)));
  const fits = (v: (typeof view)[number]) => (o.alike && o.alike(v.src) >= 0.5 ? 1 : 0);
  const people = view.filter((v) => v.humans > 0).sort((a, b) => b.humans - a.humans || rank(a.region) - rank(b.region) || fits(b) - fits(a));
  if (people[0]) return { room: people[0].src, region: people[0].region };
  const ded = o.takes ? order.filter((r) => o.takes!.includes(r)) : null;
  const fresh = ded?.[0] ?? order[0];
  const empty = view.find((v) => v.region === fresh && !(ded?.length && v.runsOn === 'cloud'));
  return { room: empty?.src ?? null, region: fresh, ...(ded && !ded.length ? { none: true as const } : {}) };
}
