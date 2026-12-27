import { MUSIC_TRACKS, type MusicTrack } from '../../shared/musicTracks';
import { clean, note, resume, resumeLast } from './musicMemory';
import { musicPool, MusicShuffle, trackByFile, type MusicPlace } from './musicPick';

const src = (t: MusicTrack) => `/music/${t.file}`;
const canPlay = new Map<string, boolean>();
function plays(t: MusicTrack) {
  const ext = t.file.split('.').pop() ?? '';
  if (!canPlay.has(ext)) {
    const type = ext === 'webm' ? 'audio/webm; codecs="opus"' : ext === 'mp3' ? 'audio/mpeg' : `audio/${ext}`;
    canPlay.set(ext, typeof Audio === 'undefined' ? true : new Audio().canPlayType(type) !== '');
  }
  return canPlay.get(ext)!;
}

/* missing: the URLs that failed to load (game/music.ts), skipped from then on */
export function musicPicker(missing: ReadonlySet<string>) {
  let genres: readonly string[] | undefined;
  let streamSafe = false;
  /* (a round each: the site's and a game's pools differ until the player picks) */
  const shuffles: Record<MusicPlace, MusicShuffle> = { site: new MusicShuffle(), game: new MusicShuffle() };
  const pool = (place: MusicPlace) => musicPool(MUSIC_TRACKS, { genres, streamSafe, place, playable: (t) => !missing.has(src(t)) && plays(t) });
  return {
    set(g: readonly string[] | undefined, safe: boolean) {
      genres = g;
      streamSafe = safe;
    },
    pool,
    has: (url: string | undefined, place: MusicPlace) => !!url && pool(place).some((t) => src(t) === url),
    next(cur: string | null, place: MusicPlace) {
      const f = shuffles[place].next(pool(place), cur?.replace('/music/', '') ?? null);
      return f ? `/music/${f}` : null;
    },
    track: (url: string | undefined): MusicTrack | null => trackByFile(MUSIC_TRACKS, url),
    /* the music memory (lib/musicMemory.ts; here so the first load carries none of it): the stored value with this track's place noted (null: nothing to write) */
    note: (raw: unknown, file: string, s: number) => note(clean(raw), MUSIC_TRACKS, file, s) ?? null,
    /* the remembered track to play (URL and seconds): the preferred genre's, else the picked genres' in order; after a reload, the last one */
    resume(raw: unknown, place: MusicPlace, prefer: string | null) {
      const p = pool(place), r = resume(clean(raw), p, [...new Set(p.map((t) => t.genre))], prefer);
      return r ? { url: `/music/${r.file}`, at: r.at } : null;
    },
    last(raw: unknown, place: MusicPlace) {
      const r = resumeLast(clean(raw), pool(place));
      return r ? { url: `/music/${r.file}`, at: r.at } : null;
    },
  };
}
