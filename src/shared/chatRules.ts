
export type GuestChat = 'full' | 'quick' | 'none';
export const isGuestChat = (v: unknown): v is GuestChat => v === 'full' || v === 'quick' || v === 'none';
export const GUEST_CHAT_KEY = 'guest-chat';

/* typed chat: guests share one limit per network (new tabs don't reset it); guests also get a slow mode */
export const CHAT_BURST = 5;
export const CHAT_BURST_MS = 6000;
export const GUEST_SLOW_MS = 3000;
/* the same line again from the same person within this long is dropped */
export const REPEAT_MS = 30_000;
/* links: not from guests or accounts younger than this */
export const LINK_AGE_MS = 864e5;
/* whispers: accounts younger than this (and guests, in public games) whisper friends only */
export const WHISPER_AGE_MS = 10 * 60_000;

/* Links: a web address (http://, www.) or a bare domain ("example.com", "discord.gg/x"), also with the dot
   dressed up ("example . com", "example[.]com", "example(dot)com"). A plain sentence with a dot ("ok. me too",
   "3.14", "e.g.") isn't one: the part after the dot must be a known ending, right after the dot or with spaces on
   both sides of it. Used by the server's spam rule and by the browser's "Hide links" ([link]). */
const TLD_LIST = ['com', 'net', 'org', 'io', 'gg', 'xyz', 'ru', 'ly', 'me', 'co', 'tk', 'info', 'biz', 'app', 'link', 'site', 'online', 'top', 'club', 'shop', 'live', 'tv', 'us', 'uk', 'de', 'cc', 'to', 'be', 'fr', 'ca', 'au', 'in', 'cn', 'jp', 'nl', 'pl', 'br', 'es', 'it', 'eu', 'dev', 'ai', 'so', 'fm', 'sh', 'ws', 'pw', 'su', 'cf', 'ga', 'ml', 'gq'];
const TLDS = new Set(TLD_LIST);
const DOT = '(?:\\.|\\s+\\.\\s+|\\s*\\[\\s*(?:\\.|dot)\\s*\\]\\s*|\\s*\\(\\s*(?:\\.|dot)\\s*\\)\\s*|\\s*\\{\\s*(?:\\.|dot)\\s*\\}\\s*)';
const LABEL = '[a-z0-9](?:[a-z0-9-]*[a-z0-9])?';
const SCAN = new RegExp(`(?:https?:\\/\\/|www\\.)[^\\s]+|\\b${LABEL}(?:${DOT}${LABEL})*`, 'gi');
const LABEL_AT = new RegExp(LABEL, 'iy');
const DOT_AT = new RegExp(DOT, 'iy');
const URL_START = /^(?:https?:\/\/|www\.)/i;
const URL_IN = /https?:\/\/|www\./i;
/* at most this many links counted in one text (the spam rule needs one; masking past it is pointless) */
const LINKS_MAX = 100;

/* [start, end) of each link in the text */
export function linkSpans(text: string, max = LINKS_MAX): [number, number][] {
  const s = String(text ?? '');
  const out: [number, number][] = [];
  SCAN.lastIndex = 0;
  for (let m: RegExpExecArray | null; out.length < max && (m = SCAN.exec(s)); ) {
    if (URL_START.test(m[0])) {
      out.push([m.index, m.index + m[0].length]);
      continue;
    }
    /* the chain's labels */
    const end = m.index + m[0].length;
    const labels: [number, number][] = [];
    let p = m.index;
    while (p < end) {
      LABEL_AT.lastIndex = p;
      if (!LABEL_AT.exec(s)) break;
      labels.push([p, LABEL_AT.lastIndex]);
      DOT_AT.lastIndex = LABEL_AT.lastIndex;
      if (LABEL_AT.lastIndex >= end || !DOT_AT.exec(s)) break;
      p = DOT_AT.lastIndex;
    }
    /* a known ending, the whole label (not followed by a letter, digit or hyphen) */
    const ending = (k: number) => TLDS.has(s.slice(labels[k][0], labels[k][1]).toLowerCase()) && !/[a-z0-9-]/i.test(s[labels[k][1]] ?? '');
    let tail = m.index;
    for (let i = 0; i < labels.length - 1 && out.length < max; ) {
      let j = -1;
      for (let k = labels.length - 1; k > i; k--) if (ending(k)) { j = k; break; }
      if (j < 0) break;
      let e = labels[j][1];
      /* a path after the last label ("discord.gg/x") */
      if (j === labels.length - 1 && /[/?#]/.test(s[e] ?? '')) {
        while (e < s.length && !/\s/.test(s[e])) e++;
        SCAN.lastIndex = e;
      }
      out.push([labels[i][0], e]);
      tail = e;
      i = j + 1;
    }
    /* a web address starting inside the rest of the chain ("xhttp://", "awww.x"): from there */
    if (tail < end) {
      const at = URL_IN.exec(s.slice(tail, end + 8));
      if (at && tail + at.index < end && tail + at.index > m.index) SCAN.lastIndex = tail + at.index;
    }
  }
  return out;
}
export const OWN_HOSTS = ['tagballs.example', 'www.tagballs.example'];
const OWN_DENY = ['api', '__internal', 'account', 'desktop-signin', 'auth', 'login', 'logout', 'signin', 'oauth', 'cdn-cgi'];
const OWN_PATH = /^(?:\/[A-Za-z0-9._~-]*)*$/;
const OWN_QUERY = /^[A-Za-z0-9._~=&-]*$/;
const OWN_FRAG = /^[A-Za-z0-9._~-]*$/;
export function ownLink(span: string): boolean {
  let t = span.replace(/[,!;:)]+$/, '');
  if (/^https:\/\//i.test(t)) t = t.slice(8);
  const end = t.search(/[/?#]/);
  const host = (end < 0 ? t : t.slice(0, end)).replace(/[A-Z]/g, (c) => c.toLowerCase());
  if (!OWN_HOSTS.includes(host)) return false;
  const rest = end < 0 ? '' : t.slice(end);
  const h = rest.indexOf('#');
  const beforeFrag = h < 0 ? rest : rest.slice(0, h);
  const q = beforeFrag.indexOf('?');
  const path = q < 0 ? beforeFrag : beforeFrag.slice(0, q);
  if (!OWN_PATH.test(path) || /\/\/|\/\.\.?(?:\/|$)/.test(path)) return false;
  if (q >= 0 && !OWN_QUERY.test(beforeFrag.slice(q + 1))) return false;
  if (h >= 0 && !OWN_FRAG.test(rest.slice(h + 1))) return false;
  const first = (path.split('/')[1] ?? '').replace(/[A-Z]/g, (c) => c.toLowerCase());
  return !OWN_DENY.includes(first);
}
export const hasLink = (text: string) => linkSpans(text).some(([a, b]) => !ownLink(text.slice(a, b)));

const IP4_AT = new RegExp(`(?:^|[^a-z0-9.])((?:\\d{1,3}${DOT}){3}\\d{1,3})(?::\\d{1,5})?[/?#]`, 'gi');
const IP6_BRACKET = /\[([0-9a-f:.]{2,45})\](?::\d{1,5})?[/?#]/gi;
const IP6_BARE = /(?:^|[^a-z0-9:.])([0-9a-f:]{3,39})[/?#]/gi;
const isV4 = (t: string) => {
  const n = t.match(/\d+/g) ?? [];
  return n.length === 4 && n.every((x) => Number(x) <= 255);
};
const isV6 = (t: string) => {
  let s = t;
  /* an IPv4 tail ("::ffff:1.2.3.4") stands for two groups */
  const v4 = /:((?:\d{1,3}\.){3}\d{1,3})$/.exec(s);
  if (v4) {
    if (!isV4(v4[1])) return false;
    s = `${s.slice(0, v4.index)}:0:0`;
  }
  const halves = s.split('::');
  if (halves.length > 2 || s.includes('.')) return false;
  const groups = halves.flatMap((h) => (h ? h.split(':') : []));
  if (!groups.length || !groups.every((g) => /^[0-9a-f]{1,4}$/i.test(g))) return false;
  return halves.length === 2 ? groups.length <= 7 : groups.length === 8;
};
export function ipLink(text: string): boolean {
  const s = String(text ?? '');
  for (const [re, ok] of [[IP4_AT, isV4], [IP6_BRACKET, isV6], [IP6_BARE, isV6]] as const) {
    re.lastIndex = 0;
    for (let m: RegExpExecArray | null; (m = re.exec(s)); ) {
      if (ok(m[1])) return true;
      /* (the next try starts inside this one: "1.2.3.4.5.6.7/a") */
      re.lastIndex = m.index + 1;
    }
  }
  return false;
}
