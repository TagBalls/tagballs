/* A speaker's volume (ui/muteButton.tsx NavMute): the game's corner speaker drives the game's volume (settings.volume,
   the same as Settings > Sound and the game's quick settings) and the game's mute; the top bar's drives the site's
   (settings.siteVolume and the site's mute, game/muteState.ts). The two music buttons work the same way on the music's
   switch and volume: the game's (settings musicOn, musicVolume) and the top bar's, the site's (menuMusicOn,
   siteMusicVolume), where "muted" is the switch off. Each channel remembers its own last level.
   What each gesture does, pure so scripts/nav-volume-test.ts can check it:
   - the icon: muted (or the volume at 0), low (under half) or high;
   - a click mutes; muted, it unmutes and the volume is what it was (mute never touches it); at 0 it unmutes back to
     the last level that was above 0 this visit (or the default);
   - the slider sets the volume, and any level above 0 unmutes (you hear what you set);
   - the wheel nudges by 5 points, kept on the slider's steps. */
type VolIcon = 'off' | 'low' | 'high';
const VOL_STEP = 0.05;
const VOL_DEFAULT = 0.6;
/* (the music's default level, lib/settings.ts DEFAULTS.musicVolume) */
const MUSIC_VOL_DEFAULT = 0.35;

export const volIcon = (volume: number, muted: boolean): VolIcon => (muted || !(volume > 0) ? 'off' : volume < 0.5 ? 'low' : 'high');
export const volPct = (volume: number) => Math.round(Math.max(0, Math.min(1, volume)) * 100);
const snap = (v: number) => Math.round(Math.max(0, Math.min(1, v)) / VOL_STEP) / Math.round(1 / VOL_STEP);

/* the last level above 0 on each channel, for an unmute from 0 (this visit only: not a setting) */
export type VolChannel = 'game' | 'site' | 'gameMusic' | 'siteMusic';
const last: Record<VolChannel, number> = { game: VOL_DEFAULT, site: VOL_DEFAULT, gameMusic: MUSIC_VOL_DEFAULT, siteMusic: MUSIC_VOL_DEFAULT };
export function noteLevel(volume: number, ch: VolChannel = 'game') {
  if (volume > 0) last[ch] = volume;
}

/* what a change does: the new volume (when it changes) and mute (when it changes) */
export type VolChange = { volume?: number; muted?: boolean };

export function clickMute(volume: number, muted: boolean, ch: VolChannel = 'game'): VolChange {
  if (!muted && volume > 0) return { muted: true };
  return volume > 0 ? { muted: false } : { muted: false, volume: last[ch] };
}
export function slide(volume: number, muted: boolean): VolChange {
  const v = snap(volume);
  return muted && v > 0 ? { volume: v, muted: false } : { volume: v };
}
export function nudge(volume: number, muted: boolean, dir: 1 | -1): VolChange {
  return slide(volume + dir * VOL_STEP, muted);
}

const PANEL_GAP = 8;
/* how far right a panel at `r` moves to clear `boxes` (it opens down from its button's left edge), kept inside a window
   `w` wide; pure, for scripts/nav-volume-test.ts (ui/muteButton.tsx: the game's top row's panels) */
export function panelShift(r: { left: number; right: number; top: number; bottom: number }, boxes: { left: number; right: number; top: number; bottom: number }[], w: number): number {
  const width = r.right - r.left;
  let x = r.left;
  for (let i = 0; i < 6; i++) {
    const hit = boxes.filter((b) => b.right > b.left && b.bottom > b.top && b.left < x + width && b.right > x && b.top < r.bottom && b.bottom > r.top);
    if (!hit.length) break;
    x = Math.max(...hit.map((b) => b.right)) + PANEL_GAP;
  }
  x = Math.max(PANEL_GAP, Math.min(x, w - PANEL_GAP - width));
  return Math.round(x - r.left);
}
