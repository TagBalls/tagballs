const MUTE_KEY = 'tagballs.muted';
const SITE_KEY = 'tagballs.siteMuted';

const read = (k: string): string | null => {
  try {
    return localStorage.getItem(k);
  } catch {
    return null;
  }
};
const write = (k: string, m: boolean) => {
  try {
    localStorage.setItem(k, m ? '1' : '0');
  } catch {
    /* storage can be unavailable; the mute still holds for this visit */
  }
};

let muted = read(MUTE_KEY) === '1';
let siteMuted = (() => {
  const s = read(SITE_KEY);
  if (s !== null) return s === '1';
  /* (the split: the one mute from before, copied once) */
  if (read(MUTE_KEY) !== null) write(SITE_KEY, muted);
  return muted;
})();
const muteSubs = new Set<(m: boolean) => void>();
const siteSubs = new Set<(m: boolean) => void>();

export function setMuted(m: boolean) {
  muted = m;
  write(MUTE_KEY, m);
  muteSubs.forEach((f) => f(m));
  return m;
}
export function toggleMute() {
  return setMuted(!muted);
}
export const isMuted = () => muted;
/* told on every game mute change (sound.ts, the corner speaker; never music.ts: music has its own switches); returns the unsubscribe */
export function onMuteChange(f: (m: boolean) => void) {
  muteSubs.add(f);
  return () => void muteSubs.delete(f);
}

export function setSiteMuted(m: boolean) {
  siteMuted = m;
  write(SITE_KEY, m);
  siteSubs.forEach((f) => f(m));
  return m;
}
export const isSiteMuted = () => siteMuted;
export function onSiteMuteChange(f: (m: boolean) => void) {
  siteSubs.add(f);
  return () => void siteSubs.delete(f);
}
