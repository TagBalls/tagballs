import { DEFAULT_GENRES, GAME_DEFAULT_GENRES, MUSIC_GENRES, SAFE_DEFAULT_GENRES, type MusicGenre, type MusicTrack } from '../../shared/musicTracks';

/* where the music plays: the site's music or a game's (game/music.ts siteTrack); the default genres differ */
export type MusicPlace = 'site' | 'game';
const defaultGenres = (place: MusicPlace = 'site') => (place === 'game' ? GAME_DEFAULT_GENRES : DEFAULT_GENRES);

interface PickOpts {
  genres?: readonly string[];
  place?: MusicPlace;
  streamSafe?: boolean;
  /* this browser plays this file (canPlayType) and it has not failed to load */
  playable?: (t: MusicTrack) => boolean;
}

export function genresOf(genres: readonly string[] | undefined, place: MusicPlace = 'site'): readonly MusicGenre[] {
  const g = (genres ?? []).filter((x): x is MusicGenre => (MUSIC_GENRES as readonly string[]).includes(x));
  return g.length ? g : defaultGenres(place);
}

/* every genre picked */
export const allGenres = (genres: readonly string[] | undefined) => genresOf(genres).length === MUSIC_GENRES.length;

export function musicPool(tracks: readonly MusicTrack[], o: PickOpts = {}): MusicTrack[] {
  const ok = o.playable ?? (() => true);
  const safe = (t: MusicTrack) => !o.streamSafe || t.streamSafe === 'yes';
  const picked = (o.genres ?? []).some((x) => (MUSIC_GENRES as readonly string[]).includes(x));
  /* (safe on, nothing picked, on the site: Lofi's safe track first, then the earlier defaults' safe tracks) */
  const wide = !!o.streamSafe && !picked && (o.place ?? 'site') === 'site';
  const g = wide ? SAFE_DEFAULT_GENRES : genresOf(o.genres, o.place);
  const pool = tracks.filter((t) => g.includes(t.genre) && safe(t) && ok(t));
  if (wide) pool.sort((a, b) => g.indexOf(a.genre as MusicGenre) - g.indexOf(b.genre as MusicGenre));
  return pool.length || o.streamSafe ? pool : tracks.filter((t) => ok(t));
}

/* the streamer safe tracks of each genre, for the control's genre list with the switch on */
export const safeCount = (tracks: readonly MusicTrack[], genre: string) => tracks.filter((t) => t.genre === genre && t.streamSafe === 'yes').length;

/* A shuffled round through the pool: next() takes the next file; a new round never starts with the one that just
   played; a change of pool (genres, the switch) starts a new round. */
export class MusicShuffle {
  private queue: string[] = [];
  private key = '';
  last: string | null = null;
  constructor(private rand: () => number = Math.random) {}

  next(pool: readonly MusicTrack[], last: string | null = this.last): string | null {
    if (!pool.length) return null;
    const files = pool.map((t) => t.file);
    const key = files.join('|');
    if (key !== this.key) {
      this.key = key;
      this.queue = [];
    }
    this.queue = this.queue.filter((f) => files.includes(f));
    if (!this.queue.length) this.queue = this.shuffled(files);
    /* (the one just played is next: it goes to the end; alone in the round, the next round comes first) */
    if (files.length > 1 && this.queue[0] === last) {
      if (this.queue.length === 1) this.queue = this.shuffled(files.filter((f) => f !== last)).concat(this.queue);
      else this.queue.push(this.queue.shift()!);
    }
    const f = this.queue.shift()!;
    this.last = f;
    return f;
  }

  private shuffled(files: string[]) {
    const q = files.slice();
    for (let i = q.length - 1; i > 0; i--) {
      const j = Math.floor(this.rand() * (i + 1));
      [q[i], q[j]] = [q[j], q[i]];
    }
    return q;
  }
}

export const trackByFile = (tracks: readonly MusicTrack[], file: string | null | undefined) => tracks.find((t) => t.file === file || `/music/${t.file}` === file) ?? null;
