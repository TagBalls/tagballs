export const SIGN_DWELL_MS = 1000;

interface SignDwell {
  /* the sign you're on now ('' none) and since when (ms) */
  on: string;
  since: number;
}
export const signDwellStart = (): SignDwell => ({ on: '', since: 0 });

/* the text to show now: the sign under you, once you've stayed SIGN_DWELL_MS; null off a sign or before then */
export function signDwellStep(st: SignDwell, text: string | null, now: number): string | null {
  const t = text ?? '';
  if (t !== st.on) {
    st.on = t;
    st.since = now;
  }
  return t && now - st.since >= SIGN_DWELL_MS ? t : null;
}
