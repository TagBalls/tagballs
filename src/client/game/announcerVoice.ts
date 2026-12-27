/* The announcer's sound (game/announcer.ts says what and when): one sprite, public/sounds/announcer/lines.mp3 (about
   120 KB), fetched and decoded once when a game it reads starts (Play.tsx), never on a page's first load. A line is
   its parts started back to back on the audio clock from that one buffer, through one gain (the announcer's volume)
   into the game's bus (sound.ts audioOut: the game's volume and mute): no work per sample, nothing levelled at play
   time (scripts/announcer-voice.sh levelled the file). Kept out of sound.ts so pages that make sounds but never read a
   score (the Store) don't carry it. */
import { audioOut, holdVoice } from './sound';
import { schedule } from './announcer';
import type { AnnouncerPart } from './announcerSprite';

const ANNOUNCER_URL = '/sounds/announcer/lines.mp3';
let buf: AudioBuffer | null = null;
let asked = false;
export function loadAnnouncer() {
  if (asked) return;
  asked = true;
  const { c } = audioOut();
  void fetch(ANNOUNCER_URL)
    .then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(String(r.status)))))
    .then((b) => c.decodeAudioData(b))
    .then((d) => void (buf = d))
    /* (a failed load: silent this page, asked again on the next) */
    .catch(() => void (asked = false));
}
/* (tests: every line asked for, in order, loaded or not) */
const announcerLog: string[][] = [];
export function playAnnouncer(parts: readonly AnnouncerPart[], gain: number): boolean {
  if (announcerLog.length < 200) announcerLog.push([...parts]);
  if (!buf || gain <= 0) return false;
  const { c, out } = audioOut();
  const { segs, len } = schedule(parts);
  const g = c.createGain();
  g.gain.value = gain;
  g.connect(out);
  const t0 = c.currentTime + 0.02;
  for (const s of segs) {
    const src = c.createBufferSource();
    src.buffer = buf;
    src.connect(g);
    src.start(t0 + s.at, s.from, s.len);
  }
  holdVoice(t0 + len);
  return true;
}
