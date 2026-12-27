import { useEffect, useState } from 'react';
import { setSettings, useSettings } from '../lib/settings';
import { MUSIC_GENRES, MUSIC_TRACKS } from '../../shared/musicTracks';
import { allGenres, genresOf, musicPool, safeCount } from '../lib/musicPick';
import { musicPlace, musicTrack, nextMusic, onMusicTrack, takeMusic } from '../game/music';
import './musicPicks.css';

function useMusicTrack() {
  const [t, setT] = useState(musicTrack);
  useEffect(() => onMusicTrack(setT), []);
  return t;
}

/* what plays: the title on one line, "artist · genre" under it, Next beside them; "Nothing playing" with the music off */
function MusicNow({ tid }: { tid: string }) {
  const t = useMusicTrack();
  return (
    <div className="mpk-head">
      <div className="mpk-now" data-testid={`${tid}-now`} title={t ? `${t.title} by ${t.artist}` : undefined}>
        {t ? (
          <>
            <b className="mpk-title">{t.title}</b>
            <span className="mpk-by">{t.artist} · {t.genre}</span>
          </>
        ) : (
          <span className="mpk-none">Nothing playing</span>
        )}
      </div>
      <button type="button" className="mpk-next" data-testid={`${tid}-next`} onClick={() => nextMusic()} disabled={!t}>Next</button>
    </div>
  );
}

/* part: 'now' (what plays and Next, under a panel's heading), 'picks' (the genres and Streamer safe) or both */
export function MusicPicks({ tid = 'mp', part }: { tid?: string; part?: 'now' | 'picks' }) {
  const s = useSettings();
  /* (what plays changes with the place, so the control reads the place again then) */
  useMusicTrack();
  const on = genresOf(s.musicGenres, musicPlace());
  const all = allGenres(s.musicGenres);
  const safe = !!s.musicStreamSafe;
  /* (the switch on and no streamer safe track in the genres in force: nothing plays, lib/musicPick.ts; the control says so) */
  const empty = safe && !musicPool(MUSIC_TRACKS, { genres: s.musicGenres, place: musicPlace(), streamSafe: true }).length;
  const pick = (g: string) => {
    const next = all ? [g] : on.includes(g as never) ? on.filter((x) => x !== g) : [...on, g];
    setSettings({ musicGenres: next.length ? next : undefined });
    takeMusic();
  };
  if (part === 'now') return <div className="mpk"><MusicNow tid={tid} /></div>;
  return (
    <div className="mpk" data-testid={tid}>
      {!part && <MusicNow tid={tid} />}
      <div className="mpk-genres" role="group" aria-label="Genres">
        <button type="button" className={`mpk-chip${all ? ' on' : ''}`} aria-pressed={all} data-testid={`${tid}-genre-all`} onClick={() => { setSettings({ musicGenres: [...MUSIC_GENRES] }); takeMusic(); }}>All</button>
        {MUSIC_GENRES.map((g) => {
          const lit = !all && on.includes(g);
          /* (with the switch on: each genre's count of streamer safe tracks, dimmed at 0) */
          const n = safe ? safeCount(MUSIC_TRACKS, g) : -1;
          return (
            <button key={g} type="button" className={`mpk-chip${lit ? ' on' : ''}${n === 0 ? ' none' : ''}`} aria-pressed={lit} data-testid={`${tid}-genre-${g.toLowerCase()}`} title={n === 0 ? 'No streamer safe tracks' : undefined} onClick={() => pick(g)}>
              {g}
              {n >= 0 && <span className="mpk-count" data-testid={`${tid}-count-${g.toLowerCase()}`}>{n}</span>}
            </button>
          );
        })}
      </div>
      <label className="mpk-safe" data-testid={`${tid}-safe`}>
        <input type="checkbox" checked={!!s.musicStreamSafe} onChange={(e) => setSettings({ musicStreamSafe: e.target.checked })} />
        <span>Streamer safe music only</span>
      </label>
      {empty && <div className="mpk-empty" role="status" data-testid={`${tid}-safe-empty`}>No streamer safe tracks in these genres</div>}
    </div>
  );
}
