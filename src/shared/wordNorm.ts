/* Word matching for the slur list (shared/slurs.ts) and the swear list (shared/profanity.ts): one normaliser, so a
   blocked name and a masked chat line are judged the same way, on the server and in the browser.

 Each piece of text becomes tokens: lower case, accents dropped, common look-alikes undone (0→o, 1→i, 3→e, 4→a,
 5→s, 7→t, @→a, $→s, !→i, +→t, and Cyrillic or Greek letters that look Latin), zero-width characters ignored, runs
 of 3 or more of a letter cut to 2, and letters typed apart ("s l u r", "s.l.u.r") joined. Each token remembers
 where it sits in the original text, so a match can be masked in place.

 Matching is on whole tokens, so innocent words that contain a short entry ("spice", "Scunthorpe", "class") pass.
 A token with doubled letters also matches when its letters, with doubles cut to one, equal an entry's ("fuuuck").
 A trailing look-alike ("shit!", "fag1") is tried with and without it. */

const LOOK: Record<string, string> = {
  '0': 'o', '1': 'i', '!': 'i', '3': 'e', '4': 'a', '@': 'a', '5': 's', '$': 's', '7': 't', '+': 't',
  /* Cyrillic and Greek letters drawn like Latin ones */
  'а': 'a', 'е': 'e', 'о': 'o', 'р': 'p', 'с': 'c', 'у': 'y', 'х': 'x', 'і': 'i', 'ј': 'j', 'ѕ': 's', 'к': 'k', 'м': 'm', 'т': 't', 'в': 'b', 'н': 'h',
  'α': 'a', 'ο': 'o', 'ε': 'e', 'ι': 'i', 'κ': 'k', 'ν': 'v', 'ρ': 'p', 'τ': 't', 'υ': 'u', 'χ': 'x',
};
/* look-alikes that aren't letters: a trailing one may just be punctuation or a number */
const SOFT = new Set(['0', '1', '!', '3', '4', '@', '5', '$', '7', '+']);
/* zero-width and soft-hyphen characters, and accents typed on their own: they never split a word */
const INVISIBLE = /^[\u00ad\u200b-\u200f\u2060-\u2064\ufeff\u034f\u0300-\u036f\u1ab0-\u1aff\u20d0-\u20ff\ufe20-\ufe2f]$/;

interface Token {
  /* the normalised letters, a to z */
  w: string;
  /* where it is in the original text: from start, and where each letter of w ends */
  start: number;
  ends: number[];
  /* how many of w's last letters came from digits or symbols */
  softTail: number;
}

interface Run {
  letters: string[];
  ends: number[];
  soft: boolean[];
  start: number;
}

/* cut runs of 3 or more of a letter to 2, keeping each letter's position */
function squeeze(r: Run): Run {
  const out: Run = { letters: [], ends: [], soft: [], start: r.start };
  for (let i = 0; i < r.letters.length; i++) {
    const n = out.letters.length;
    if (n >= 2 && out.letters[n - 1] === r.letters[i] && out.letters[n - 2] === r.letters[i]) {
      /* the kept letter now ends where the cut one did, so a mask covers all of it */
      out.ends[n - 1] = r.ends[i];
      continue;
    }
    out.letters.push(r.letters[i]);
    out.ends.push(r.ends[i]);
    out.soft.push(r.soft[i]);
  }
  return out;
}

function toToken(r: Run): Token {
  let softTail = 0;
  for (let i = r.soft.length - 1; i >= 0 && r.soft[i]; i--) softTail++;
  return { w: r.letters.join(''), start: r.start, ends: r.ends, softTail };
}

function tokens(text: string): Token[] {
  const runs: Run[] = [];
  let cur: Run | null = null;
  const close = () => {
    if (cur && cur.letters.length) runs.push(cur);
    cur = null;
  };
  const s = String(text ?? '');
  for (let i = 0; i < s.length; ) {
    const ch = String.fromCodePoint(s.codePointAt(i)!);
    const next = i + ch.length;
    if (INVISIBLE.test(ch)) {
      i = next;
      continue;
    }
    const n = ch.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '');
    for (const c of n) {
      const l = LOOK[c] ?? c;
      if (l >= 'a' && l <= 'z' && l.length === 1) {
        if (!cur) cur = { letters: [], ends: [], soft: [], start: i };
        cur.letters.push(l);
        cur.ends.push(next);
        cur.soft.push(SOFT.has(c));
      } else close();
    }
    i = next;
  }
  close();
  /* join runs of single letters: "n i g" → "nig" */
  const joined: Run[] = [];
  let single: Run | null = null;
  for (const r0 of runs.map(squeeze)) {
    if (r0.letters.length === 1) {
      if (!single) single = { letters: [], ends: [], soft: [], start: r0.start };
      single.letters.push(r0.letters[0]);
      single.ends.push(r0.ends[0]);
      single.soft.push(r0.soft[0]);
      continue;
    }
    if (single) joined.push(squeeze(single));
    single = null;
    joined.push(r0);
  }
  if (single) joined.push(squeeze(single));
  return joined.map(toToken);
}

/* the normalised words alone */
const words = (text: string) => tokens(text).map((t) => t.w);

/* doubled letters cut to one: "fuuck" → "fuck", "nigger" → "niger" */
const dedupe = (w: string) => w.replace(/(.)\1+/g, '$1');
const doubled = (w: string) => /(.)\1/.test(w);

export interface WordList {
  /* whole words */
  words: readonly string[];
  /* also inside longer words: only entries no ordinary word contains */
  inside?: readonly string[];
  /* phrases of whole words, single spaces between */
  phrases?: readonly string[];
  /* innocent words that would otherwise match (Scunthorpe-safe) */
  allow?: readonly string[];
}

interface Matcher {
  /* one normalised word */
  word(w: string): boolean;
  /* [start, end) spans of the original text that match */
  spans(text: string): [number, number][];
  /* any match at all */
  test(text: string): boolean;
}

export function matcher(list: WordList): Matcher {
  const set = new Set(list.words);
  const flat = new Set(list.words.map(dedupe));
  const allow = new Set(list.allow ?? []);
  const inside = list.inside ?? [];
  const phrases = (list.phrases ?? []).map((p) => p.split(' '));
  const word = (w: string) => {
    if (!w || allow.has(w)) return false;
    if (set.has(w) || inside.some((i) => w.includes(i))) return true;
    return doubled(w) && flat.has(dedupe(w));
  };
  /* the end of the matching form of a token, or -1: the whole token, or without its trailing look-alikes */
  const endOf = (t: Token) => {
    if (t.softTail > 0 && t.softTail < t.w.length && word(t.w.slice(0, t.w.length - t.softTail))) return t.ends[t.w.length - t.softTail - 1];
    return word(t.w) ? t.ends[t.ends.length - 1] : -1;
  };
  const spans = (text: string): [number, number][] => {
    const ts = tokens(text);
    const out: [number, number][] = [];
    for (const t of ts) {
      const e = endOf(t);
      if (e >= 0) out.push([t.start, e]);
    }
    for (const p of phrases) {
      for (let i = 0; i + p.length <= ts.length; i++) {
        if (p.every((pw, j) => ts[i + j].w === pw)) out.push([ts[i].start, ts[i + p.length - 1].ends[ts[i + p.length - 1].ends.length - 1]]);
      }
    }
    return out.sort((a, b) => a[0] - b[0]);
  };
  return {
    word,
    spans,
    test: (text) => spans(text).length > 0,
  };
}

/* the text with each span replaced by **** (or its own replacement); overlapping spans become one, the earliest
   and longest winning */
export function maskSpans(text: string, spans: ([number, number] | [number, number, string])[]): string {
  if (!spans.length) return text;
  const sorted = [...spans].sort((a, b) => a[0] - b[0] || b[1] - a[1]);
  let out = '';
  let at = 0;
  for (const [s, e, r] of sorted) {
    if (e <= at) continue;
    if (s >= at) out += text.slice(at, s) + (r ?? '****');
    at = Math.max(at, e);
  }
  return out + text.slice(at);
}
