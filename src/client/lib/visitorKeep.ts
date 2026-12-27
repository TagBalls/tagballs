import { COOKIELESS_LIVE } from '../../shared/privacyLive';

const VISITOR_FORGETS = ['tb:perfProbe', 'tb:seen', 'tb:feat-seen'] as const;
type VisitorKey = (typeof VISITOR_FORGETS)[number];

/* undefined until lib/me.ts has an answer */
let signedIn: boolean | undefined;
/* waiting for sign-in (the newest value per key); `gone`: what a signed-out answer cleared, still this page's */
const later = new Map<VisitorKey, string>();
const gone = new Map<VisitorKey, string>();

/* (lib/me.ts, on each /api/me answer) signed in stores what waited; signed out clears the old keys */
export function setSignedIn(state: boolean) {
  signedIn = state;
  try {
    if (state || !COOKIELESS_LIVE) {
      for (const [k, v] of later) localStorage.setItem(k, v);
      later.clear();
    } else
      for (const k of VISITOR_FORGETS) {
        const v = localStorage.getItem(k);
        if (v === null) continue;
        gone.set(k, v);
        localStorage.removeItem(k);
      }
  } catch {
    /* (no storage) */
  }
}

/* the value this page has: waiting for sign-in, stored, or cleared on this page's load */
export function readKept(k: VisitorKey): string | null {
  let v: string | null = null;
  try {
    v = localStorage.getItem(k);
  } catch {}
  return later.get(k) ?? v ?? gone.get(k) ?? null;
}

/* store `v` under `k` if signed in, else keep it for this page (true: stored) */
export function keepSignedIn(k: VisitorKey, v: string): boolean {
  if (COOKIELESS_LIVE && !signedIn) {
    later.set(k, v);
    return false;
  }
  try {
    localStorage.setItem(k, v);
    return true;
  } catch {
    return false;
  }
}
