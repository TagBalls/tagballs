
import type { SiteBanner } from './siteBanner';

export interface UpdateNotice {
  id: number;
  /* when the update starts (UTC ms) */
  at: number;
  /* about how long the site is down, minutes */
  downMin: number;
  /* when it was scheduled */
  created: number;
}

/* GET /api/update */
export interface UpdateInfo {
  notice: UpdateNotice | null;
  /* this deploy's BUILD (seconds since 1970, set by `npm run deploy`; '0' on a dev server) */
  build: string;
  /* the site notice (siteBanner.ts), only while SITE_BANNER is set */
  banner?: SiteBanner;
  sale?: any;
  /* SALES_OFF is set (the router, server/siteBanner.ts): every sale stopped, the page drops the one it shows */
  saleOff?: true;
  siteTheme?: any;
  /* SPOTS_OFF is set: the feature spotlights in those places stop (ui/spotSlot.tsx), no deploy */
  spotsOff?: string[];
}

/* a notice whose update should have finished this long ago is dropped (the deploy clears it sooner: a newer build ends
   it). So a "Go now" with no deploy behind it shows "Updating now" for a few minutes, then clears itself. */
const NOTICE_STALE_MS = 5 * 60_000;
const MIN = 60_000;

/* still worth showing: not past its update plus the downtime plus a margin */
export function noticeLive(n: UpdateNotice | null | undefined, now = Date.now()): n is UpdateNotice {
  return !!n && Number.isFinite(n.at) && now < n.at + Math.max(1, n.downMin) * MIN + NOTICE_STALE_MS;
}

/* 'soon': before its time; 'now': its time came (the deploy is under way) */
export function noticePhase(n: UpdateNotice | null | undefined, now = Date.now()): 'none' | 'soon' | 'now' {
  if (!noticeLive(n, now)) return 'none';
  return now < n.at ? 'soon' : 'now';
}

/* whole minutes left, rounded up (0 once it's time) */
export const minsLeft = (n: UpdateNotice, now = Date.now()) => Math.max(0, Math.ceil((n.at - now) / MIN));

const downText = (m: number) => `Down about ${m <= 1 ? 'a minute' : `${m} min`}.`;

/* "2:30 PM" in the viewer's clock, with the weekday when it isn't today ("Sat 2:30 PM") */
export function localTime(at: number, now = Date.now(), locale?: string): string {
  const d = new Date(at);
  const time = d.toLocaleTimeString(locale, { hour: 'numeric', minute: '2-digit' });
  if (new Date(now).toDateString() === d.toDateString()) return time;
  return `${d.toLocaleDateString(locale, { weekday: 'short' })} ${time}`;
}

/* The banner's line. `time` formats the update's time in the viewer's clock (localTime). */
export function bannerText(n: UpdateNotice, now = Date.now(), time: (at: number) => string = (at) => localTime(at, now)): string {
  if (noticePhase(n, now) === 'now') return 'Updating now. Back in a moment.';
  const m = minsLeft(n, now);
  if (m >= 60) return `Update at ${time(n.at)}. ${downText(n.downMin)}`;
  if (m <= 1) return `Update in under a minute. ${downText(n.downMin)}`;
  return `Update in ${m} min, at ${time(n.at)}. ${downText(n.downMin)}`;
}

