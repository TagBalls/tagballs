

import { applySink, onOutputChange } from '../lib/audioOut';
import { browserTabEnv, MusicTabs } from '../lib/musicTab';
import type { MusicTrack } from '../../shared/musicTracks';

/* where each genre's music stopped (lib/musicMemory.ts, run by the lazy lib/musicLib.ts; settings.musicMem, set by App.tsx):
   written when a track starts, when the picks change, every 10 s while playing and when the page goes */
let memGet: () => unknown = () => undefined;
let memSet: (m: never) => void = () => {};
export function setMusicMemory(get: () => unknown, set: (m: never) => void) {
  memGet = get;
  memSet = set;
}
function remember() {
  const el = current;
  if (!el || !el.dataset.src || el.dataset.src === modeTrack) return;
  const m = lib?.note(memGet(), el.dataset.src, el.currentTime);
  if (m) memSet(m as never);
}
/* the remembered track to play instead of the shuffle's: first the playing track's genre, then the picked ones in order */
const remembered = (prefer: string | null) => lib?.resume(memGet(), place(), prefer) ?? null;
if (typeof window !== 'undefined') {
  setInterval(() => !document.hidden && current && !current.paused && remember(), 10000);
  window.addEventListener('pagehide', remember);
  /* a phone tab that goes to the background may never fire pagehide */
  document.addEventListener('visibilitychange', () => document.hidden && remember());
}

/* the track record, the genres' pool and the shuffle (lib/musicLib.ts) load the first time music would play, never on a
   page's first load (scripts/route-budget-test.mjs: the entry); then sync() runs again */
let lib: ReturnType<typeof import('../lib/musicLib').musicPicker> | null = null;
let libAsked = false;
function loadLib() {
  if (libAsked) return;
  libAsked = true;
  import('../lib/musicLib').then((m) => {
    lib = m.musicPicker(missing);
    lib.set(...picks);
    sync();
  }, () => void (libAsked = false));
}

/* 'end': a game's end screen, which keeps the game's music unless the site's track is on (lib/musicWhere.ts: Only in a
   game plays to the end screen, Everywhere switches to the site's track there as before) */
type MusicMode = 'lobby' | 'game' | 'end';

/* the genres picked (settings musicGenres) and the streamer safe switch (musicStreamSafe) */
let picks: [readonly string[] | undefined, boolean] = [undefined, false];
const place = () => (siteTrack() ? 'site' : 'game');
const pool = () => lib?.pool(place()) ?? [];
/* where music plays now (the site's or a game's), for the music control's default genres (ui/musicPicks.tsx) */
export const musicPlace = (): 'site' | 'game' => place();
const FADE_MS = 1400;
const MODE_TRACKS: Readonly<Record<string, string>> = { egg: '/music/egg.mp3' };
/* while overtime's answer is on (game/eggAnswer.tsx): the game's track a little faster, same pitch */
const LIFT_RATE = 1.06;

let enabled = true;
/* the site and lobby track, switched apart from the games' music */
let menuEnabled = false;
/* the games' playlist's volume and the site's track's */
let gameVol = 0.4;
let siteVol = 0.4;
let mode: MusicMode = 'lobby';
let current: HTMLAudioElement | null = null;
let unlocked = false;
const missing = new Set<string>();
/* this game's mode's track (MODE_TRACKS), and the answer's lift */
let modeTrack: string | null = null;
let lift = false;
/* every track element still playing (the current one and any fading out) */
const live = new Set<HTMLAudioElement>();
/* the output device picked in Settings > Sound > Audio (lib/audioOut.ts) */
onOutputChange(() => live.forEach(applySink));

/* the next track: a game's mode's own (MODE_TRACKS), else the next of the shuffle; null: nothing to play (streamer
   safe on with no safe track this browser plays) */
function nextTrack(): string | null {
  if (!siteTrack() && modeTrack && !missing.has(modeTrack)) return modeTrack;
  return lib?.next(current?.dataset.src ?? null, place()) ?? null;
}

function fade(el: HTMLAudioElement, to: number, done?: () => void) {
  /* (a hidden tab runs no animation frames: the fade would never end, a track taken over there never heard and one
     handed to another tab never let go; lib/musicTab.ts) */
  if (typeof document !== 'undefined' && document.hidden) {
    el.volume = Math.max(0, Math.min(1, to));
    done?.();
    return;
  }
  const from = el.volume, start = performance.now();
  const step = () => {
    const u = Math.min(1, (performance.now() - start) / FADE_MS);
    el.volume = Math.max(0, Math.min(1, from + (to - from) * u));
    if (u < 1) requestAnimationFrame(step);
    else done?.();
  };
  requestAnimationFrame(step);
}

/* a track's volume: the site's track's or the games' (by what it was started as: the playlist falls back to the site's
   file when none of its own is there) */
const volOf = (el: HTMLAudioElement) => (el.dataset.ch === 'site' ? siteVol : gameVol);

/* at: where to start (s), going on from the track another tab played (lib/musicTab.ts) */
function play(url: string | null, at = 0) {
  if (!url) return;
  const old = current;
  const el = new Audio(url);
  el.dataset.src = url;
  el.dataset.ch = place();
  el.preload = 'auto';
  el.volume = 0;
  if (lift && el.dataset.ch === 'game') el.playbackRate = LIFT_RATE;
  applySink(el);
  live.add(el);
  if (at > 0) {
    el.addEventListener('loadedmetadata', () => {
      /* (past its crossfade: from the start) */
      if (el.duration && at < el.duration - FADE_MS / 1000 - 1) el.currentTime = at;
    }, { once: true });
  }
  /* the other tabs learn what plays and where (lib/musicTab.ts: the one that takes over goes on from here) */
  el.addEventListener('playing', () => current === el && tabs?.owner && tabs.told());
  el.addEventListener('pause', () => live.delete(el));
  el.addEventListener('play', () => live.add(el));
  /* no <audio loop>: MP3s click where they wrap. Near the end, crossfade into the next track (or this one again). */
  let handedOff = false;
  el.addEventListener('timeupdate', () => {
    if (handedOff || current !== el || !el.duration || el.duration - el.currentTime > FADE_MS / 1000 + 0.2) return;
    handedOff = true;
    play(nextTrack());
  });
  el.addEventListener('ended', () => {
    if (current === el && !handedOff) play(nextTrack());
  });
  el.addEventListener('error', () => {
    /* a track that isn't there: skip it from now on */
    missing.add(url);
    if (current === el && pool().length) play(nextTrack());
  });
  current = el;
  trackChanged();
  if (!at) remember();
  void el.play().then(() => fade(el, volOf(el))).catch((e: unknown) => refused(el, e));
  if (old) fade(old, 0, () => letGo(old));
}

/* A browser refusing a play in a tab with no click yet, one that took the music over from a tab that went: it lets the
   music go to another tab and plays from its own first click (unlocked) */
let blocked = false;
function refused(el: HTMLAudioElement, e: unknown) {
  if (unlocked || current !== el || (e as { name?: string } | null)?.name !== 'NotAllowedError') return;
  blocked = true;
  sync();
}

/* a track done with: paused and its file let go */
function letGo(el: HTMLAudioElement) {
  el.pause();
  live.delete(el);
  if (current === el) return;
  el.removeAttribute('src');
  el.load();
}

/* the setting for what's playing now: menu music on the site and in lobbies, game music in games; at volume 0 nothing
   plays (silence played is still the audio device kept busy) */
const wanted = () => (siteTrack() ? menuEnabled && siteVol > 0 : enabled && gameVol > 0);
/* the site's track now (pages and lobbies, and the end screen when it's on), else the games' playlist */
const siteTrack = () => mode === 'lobby' || (mode === 'end' && menuEnabled);

/* One music tab (lib/musicTab.ts): in a browser, only the tab that holds the music plays it; the others wait */
const env = browserTabEnv();
const tabs = env ? new MusicTabs(env, { changed: () => sync(), rank: () => (mode === 'game' ? 2 : 0) + (hidden() ? 0 : 1), playing: nowPlaying }) : null;
function nowPlaying() {
  const el = current;
  if (!el || el.paused || !el.dataset.src) return null;
  return { src: el.dataset.src, ch: el.dataset.ch ?? 'game', pos: el.currentTime, at: Date.now() };
}
/* a deliberate take asked for (takeMusic), done once this tab wants music; entering a game with no click here yet or
   hidden takes on this tab's next click or key */
let takeAt = 0;
let takeOnGesture = false;
const TAKE_MS = 3000;
/* this tab may play: it holds the music; without a click yet, only one it took over from a tab that played */
const mayPlay = () => (tabs ? tabs.owner && (unlocked || tabs.how === 'inherit') : unlocked);
const hidden = () => typeof document !== 'undefined' && document.hidden;

function sync() {
  const w = wanted() && !blocked;
  tabs?.set(w, !unlocked);
  if (w && takeAt && tabs && !tabs.owner) {
    if (performance.now() - takeAt < TAKE_MS) tabs.take();
    takeAt = 0;
  } else if (takeAt && (tabs?.owner || performance.now() - takeAt >= TAKE_MS)) takeAt = 0;
  awayNow();
  if (!w || !mayPlay()) {
    return stopNow();
  }
  const site = siteTrack();
  if (current && current.dataset.ch === (site ? 'site' : 'game')) return;
  if (!lib) return loadLib();
  /* (going on from the track the last tab played, when it is this channel's) */
  const from = tabs?.from(site ? 'site' : 'game');
  if (from && (!site && modeTrack ? from.src === modeTrack : inPool(from.src, place())) && !missing.has(from.src)) return play(from.src, from.pos);
  /* (a reload: the last track on, where it was) */
  const last = !site && modeTrack ? null : lib?.last(memGet(), place());
  if (last && !missing.has(last.url)) return play(last.url, last.at);
  play(nextTrack());
}
const inPool = (url: string | undefined, where: 'site' | 'game') => !!lib?.has(url, where);

/* the genres and the streamer safe switch (App.tsx, from settings): a track outside them crossfades to one inside */
export function setMusicPicks(g: readonly string[] | undefined, safe: boolean) {
  picks = [g, safe];
  lib?.set(g, safe);
  const el = current;
  /* (nothing playing, an empty pool before (the switch on, no safe track picked): a track of the new pool starts) */
  if (!el) {
    if (lib) sync();
    return;
  }
  if (el.dataset.src === modeTrack || inPool(el.dataset.src, el.dataset.ch === 'site' ? 'site' : 'game')) return;
  /* (the genre it leaves: where it stopped is kept; the genre it goes to resumes where it stopped) */
  remember();
  const back = remembered(null);
  const u = back?.url ?? nextTrack();
  if (u) play(u, back?.at ?? 0);
  else stopNow();
}
/* the music off now, fading out */
function stopNow() {
  const el = current;
  if (!el) return;
  current = null;
  trackChanged();
  fade(el, 0, () => letGo(el));
}

/* the music control's Next: the next track of the shuffle now (a mode's own track stays) */
export function nextMusic() {
  takeMusic();
  if (current && current.dataset.src !== modeTrack) play(nextTrack());
}

/* what plays now (its record), for the music control and the now-playing line; told on every change */
const trackSubs = new Set<(t: MusicTrack | null) => void>();
let told: MusicTrack | null = null;
function trackChanged() {
  const t = (current && lib?.track(current.dataset.src)) || null;
  if (t === told) return;
  told = t;
  trackSubs.forEach((f) => f(t));
}
export const musicTrack = () => told;
export function onMusicTrack(f: (t: MusicTrack | null) => void) {
  trackSubs.add(f);
  return () => void trackSubs.delete(f);
}

/* A deliberate act on music in this tab (its music button or slider, Settings' music): this tab plays it, another tab
   that did goes quiet (lib/musicTab.ts) */
export function takeMusic() {
  unlocked = true;
  blocked = false;
  takeAt = performance.now();
  sync();
}

/* the music this tab would play that another tab plays now ('site' or 'game'), for its music buttons */
let away: 'site' | 'game' | null = null;
const awaySubs = new Set<() => void>();
function awayNow() {
  const a = tabs?.away && wanted() && !tabs.owner ? (siteTrack() ? 'site' : 'game') : null;
  if (a === away) return;
  away = a;
  awaySubs.forEach((f) => f());
}
export const musicAway = () => away;
export function onMusicAway(f: () => void) {
  awaySubs.add(f);
  return () => void awaySubs.delete(f);
}

export function setMusicMode(m: MusicMode) {
  if (m === mode) return;
  /* entering a game takes the music from a tab on a page (the last act wins); hidden or with no click here yet, on
     this tab's next click or key */
  if (m === 'game') {
    if (unlocked && !hidden()) takeAt = performance.now();
    else takeOnGesture = true;
  } else takeOnGesture = false;
  mode = m;
  sync();
}

/* the game's mode (Play.tsx, each phase change): its own track when it has one, else the playlist */
export function setMusicGameMode(m: string | undefined) {
  const want = (m && MODE_TRACKS[m]) || null;
  if (want === modeTrack) return;
  modeTrack = want;
  /* (a game's music now: over to the mode's track, or from it back to the playlist) */
  if (current?.dataset.ch === 'game' && wanted() && mayPlay()) play(nextTrack());
}

/* overtime's answer on or off (game/eggAnswer.tsx): the game's track a touch faster while it's on */
export function setMusicLift(on: boolean) {
  if (on === lift) return;
  lift = on;
  for (const el of live) if (el.dataset.ch === 'game') el.playbackRate = on ? LIFT_RATE : 1;
}

export function setMusicEnabled(on: boolean) {
  enabled = on;
  sync();
}

export function setMenuMusicEnabled(on: boolean) {
  menuEnabled = on;
  sync();
}

/* the games' music volume (settings.musicVolume) */
export function setMusicVolume(v: number) {
  setVol('game', v);
}
/* the site's music volume (settings.siteMusicVolume) */
export function setSiteMusicVolume(v: number) {
  setVol('site', v);
}
function setVol(ch: 'game' | 'site', v: number) {
  const was = wanted();
  if (ch === 'site') siteVol = v;
  else gameVol = v;
  if (current?.dataset.ch === ch) current.volume = v;
  /* (to 0 the track stops; up from 0 one starts) */
  if (was !== wanted()) sync();
}

/* (Play alone's pause, pages/CoursePlay.tsx) the game's track held where it is while paused, picked up after */
let held = false;
export function setMusicHeld(on: boolean) {
  if (on === held) return;
  held = on;
  if (on) current?.pause();
  else resume();
}

/* the track the browser held back or paused, picked up where it stopped (its volume fades back in) */
function resume() {
  const el = current;
  if (held || !el || !el.paused || !wanted() || !mayPlay()) return;
  void el.play().then(() => current === el && fade(el, volOf(el))).catch(() => {});
}

/* Every click, tap or key: the first one unlocks music; after that one picks up a track the browser held back (a play
   it refused, say a touch's pointerdown, which doesn't count as a click, or one it paused). Cheap when music plays. */
if (typeof window !== 'undefined') {
  const gesture = () => {
    if (takeOnGesture) {
      takeOnGesture = false;
      takeAt = performance.now();
      unlocked = true;
      blocked = false;
      sync();
    } else if (!unlocked || blocked) {
      unlocked = true;
      blocked = false;
      sync();
    } else resume();
  };
  for (const ev of ['pointerdown', 'pointerup', 'keydown', 'touchend'] as const) window.addEventListener(ev, gesture, { capture: true, passive: true });
  /* back to the tab (or a page restored from the back-forward cache): a phone may have paused it while away */
  document.addEventListener('visibilitychange', () => !document.hidden && resume());
  window.addEventListener('pageshow', (e) => {
    if (e.persisted && tabs) {
      tabs.back();
      sync();
    }
    resume();
  });
  /* leaving the page: the music goes to another tab at once (the back-forward cache keeps no lock) */
  window.addEventListener('pagehide', () => tabs?.leave());
}

/* what's playing, for tests (scripts/nav4-e2e.mjs): the track and the mode */
export const musicNow = () => ({ src: current?.dataset.src ?? null, mode, playing: !!current && !current.paused, ch: current?.dataset.ch ?? null, volume: current?.volume ?? null, gameVol, siteVol, modeTrack, lift, genres: picks[0], streamSafe: picks[1], pool: pool().map((t) => t.file), at: current?.currentTime ?? null, owner: tabs ? tabs.owner : true, away, track: told?.file ?? null });
/* (and Next, for scripts/music-picks-e2e.mjs: a fresh now-playing line at each window size) */
if (typeof window !== 'undefined') Object.assign(window, { __music: musicNow, __musicNext: nextMusic });
