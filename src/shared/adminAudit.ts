
/* ---------- money ---------- */


/* ---------- player counts ---------- */

export interface PlayerCounts {
  /* accounts */
  total: number;
  /* accounts that played a game or loaded the site signed in: today (UTC), the last 7 and 30 UTC days */
  active: { day: number; week: number; month: number };
  /* guests (one per browser), the same days */
  guests: { day: number; week: number; month: number };
  at: number;
}

export interface AdminPlayerCounts extends PlayerCounts {
  /* the last 90 UTC days, oldest first */
  daily: { day: number; accounts: number; guests: number }[];
  /* guests and site visits are counted from here (ms); earlier days only have accounts that played */
  guestsSince: number | null;
}

/* ---------- IPs and linked accounts ---------- */

export const IP_KEEP_DAYS = 180;

export interface IpBan {
  ip: string;
  until: number;
  reason: string;
  by: string;
  at: number;
}

