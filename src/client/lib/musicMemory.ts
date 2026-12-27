import { MUSIC_GENRES, type MusicTrack } from '../../shared/musicTracks';

interface MusicMem {
  /* the last track played: genre, file, seconds */
  last?: { g: string; t: string; s: number };
  /* each genre's: file, seconds */
  by?: Record<string, { t: string; s: number }>;
}

const known = (g: string) => (MUSIC_GENRES as readonly string[]).includes(g);
const secs = (s: number) => (Number.isFinite(s) && s > 0 ? Math.round(s * 10) / 10 : 0);

/* the memory with this track's position noted (a track not in the record, or of no known genre, changes nothing) */
export function note(mem: MusicMem | undefined, tracks: readonly MusicTrack[], file: string | null | undefined, s: number): MusicMem | undefined {
  const t = file ? tracks.find((x) => x.file === file || `/music/${x.file}` === file) : null;
  if (!t || !known(t.genre)) return mem;
  const e = { t: t.file, s: secs(s) };
  return { last: { g: t.genre, ...e }, by: { ...(mem?.by ?? {}), [t.genre]: e } };
}

/* what to play: the remembered track of a genre in force (the playing genre first via `prefer`, then the order of
   `order`) that is in the pool, with its seconds; null: none remembered, the caller plays the shuffle's next from the start */
export function resume(mem: MusicMem | undefined, pool: readonly MusicTrack[], order: readonly string[], prefer?: string | null): { file: string; at: number } | null {
  if (!mem) return null;
  for (const g of [...(prefer ? [prefer] : []), ...order]) {
    const e = mem.by?.[g];
    if (e && known(g) && pool.some((t) => t.file === e.t && t.genre === g)) return { file: e.t, at: e.s };
  }
  return null;
}

/* after a reload: the last track, when the pool has it */
export function resumeLast(mem: MusicMem | undefined, pool: readonly MusicTrack[]): { file: string; at: number } | null {
  const l = mem?.last;
  return l && known(l.g) && pool.some((t) => t.file === l.t) ? { file: l.t, at: l.s } : null;
}

/* stored data cleaned: only genres that exist, small */
export function clean(m: unknown): MusicMem | undefined {
  if (!m || typeof m !== 'object') return undefined;
  const o = m as MusicMem, out: MusicMem = {};
  const ok = (e: unknown): e is { t: string; s: number } => !!e && typeof (e as { t?: unknown }).t === 'string' && typeof (e as { s?: unknown }).s === 'number';
  if (o.last && known(o.last.g) && ok(o.last)) out.last = { g: o.last.g, t: o.last.t, s: secs(o.last.s) };
  for (const [g, e] of Object.entries(o.by ?? {})) if (known(g) && ok(e)) (out.by ??= {})[g] = { t: e.t, s: secs(e.s) };
  return out.last || out.by ? out : undefined;
}
