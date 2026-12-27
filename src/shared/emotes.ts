/* Emotes: a word or a small picture over your ball, on the keys 1 to 9. The running game's own drawn emotes are not
   part of this copy; the pictures here are Twemoji (public/emotes/CREDITS.md). */
interface EmoteArt {
  name: string;
  /* a word in a bubble; else a picture: public/emotes/<id>.svg */
  text?: string;
}
export const EMOTE_PAGE = 9;
export const EMOTE_SLOTS = EMOTE_PAGE;
export const EMOTE_ART: Record<string, EmoteArt> = {
  gg: { name: 'gg', text: 'gg' },
  help: { name: 'help!', text: 'help!' },
  thumbsup: { name: 'Thumbs up' },
  laugh: { name: 'Laugh' },
  heart: { name: 'Heart' },
  sad: { name: 'Sad' },
  eyes: { name: 'Eyes' },
  clap: { name: 'Clap' },
};
export const emoteSrc = (id: string) => `/emotes/${id}.svg`;

/* how long one shows, and how often one may be sent: at most one each gap, and `n` in a burst's time */
export const EMOTE_SHOW_MS = 2000;
const EMOTE_GAP_MS = 250;
const EMOTE_BURST = { n: 8, ms: 8_000 };
/* the kept times with this one added, or null when it comes too soon */
export function emoteRateOk(times: number[] | undefined, now: number, gap = EMOTE_GAP_MS, burst = EMOTE_BURST): number[] | null {
  const kept = (times ?? []).filter((t) => now - t < burst.ms);
  if (kept.length >= burst.n || (kept.length && now - kept[kept.length - 1] < gap)) return null;
  return [...kept, now];
}
export const emoteShown = (s: { showEmotes?: boolean; competitive?: boolean }, mine: boolean, hidden: boolean) => s.showEmotes !== false && !hidden && !(s.competitive && !mine);
