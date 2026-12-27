/* Map search words to an FTS5 query (mapIndex.ts map_fts), finding what shared/mapSearch.ts matchDoc finds:

     castle       a word starting so (castle*), a word with it inside ("sandcastle", 3+ letters) or a close spelling
                  ("catsle", 4+ letters: one change, two from 7 letters), in name, author, original maker or description;
                  a piece or mode word ("portals", "rally") also finds maps that have it, and a tag word maps tagged so
     "big cas"    that phrase, its last word a prefix
     -castle      leaves out maps with it anywhere (a NOT IN subquery, so a query of only -words works)
     by:ann       in the author or original maker: starting so, inside, or one change away (4+ letters)
     in:name      words and phrases look at the name only (in:author: the makers)
   (has:portal is a column test on map_rank.pieces, mapSearch.ts)

   A one-letter word is skipped (while typing, "a" would match most of the catalog and find nothing useful).
   Inside words and close spellings come from the index's own words (the vocabulary, fts5vocab), each query word
   expanded to at most EXPAND_MAX of them, commonest first. Close spellings are looked for among words that start
   with the query word's first or second letter (so "rfostbite" finds frostbite, but a wrong first letter doesn't),
   which keeps it a few thousand comparisons at any size. Expansions are kept a minute. */
import { HAS, type ParsedQuery } from '../shared/mapSearch';
import type { Sql } from './db';

const EXPAND_MAX = 40;
const TEXT_COLS = ['name', 'author', 'src_author', 'descr'] as const;
const MODE_WORDS = new Set(['ctf', 'nf', 'rally', 'egg', 'gravity', 'race', 'hang', 'infect', 'trails', 'knock', 'disc', 'mini']);

/* as unicode61 with remove_diacritics splits and folds */
const ftsTokens = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').split(/[^\p{L}\p{N}]+/u).filter(Boolean);
const quote = (t: string) => `"${t.replace(/"/g, '""')}"`;

/* ---------- the vocabulary ---------- */

interface Vocab { n: Map<string, number>; first: Map<string, Set<string>> }
const vocabs = new WeakMap<Sql, Vocab>();

function bucket(v: Vocab, t: string, add: boolean) {
  const k = t[0];
  let s = v.first.get(k);
  if (add) {
    if (!s) v.first.set(k, (s = new Set()));
    s.add(t);
  } else s?.delete(t);
}

/* loaded once (the first search with a word), then kept in step by the index (vocabAdd) */
function vocabOf(sql: Sql): Vocab {
  let v = vocabs.get(sql);
  if (v) return v;
  v = { n: new Map(), first: new Map() };
  for (const r of sql.all<{ term: string; n: number }>(`SELECT term, SUM(doc) n FROM map_fts_vocab WHERE col IN ('name', 'author', 'src_author', 'descr') GROUP BY term`)) {
    v.n.set(r.term, r.n);
    bucket(v, r.term, true);
  }
  vocabs.set(sql, v);
  return v;
}

/* a document in (d = 1) or out (-1) of the index: per column, as fts5vocab counts */
export function vocabAdd(sql: Sql, doc: Record<(typeof TEXT_COLS)[number], string>, d: 1 | -1) {
  const v = vocabs.get(sql);
  if (!v) return;
  for (const col of TEXT_COLS) {
    for (const t of new Set(ftsTokens(doc[col] ?? ''))) {
      const k = (v.n.get(t) ?? 0) + d;
      if (k <= 0) {
        v.n.delete(t);
        bucket(v, t, false);
      } else {
        if (!v.n.has(t)) bucket(v, t, true);
        v.n.set(t, k);
      }
    }
  }
}

/* ---------- close spellings (as matchDoc's dist: changes, adds, drops and swaps of neighbors) ---------- */

const rowA = new Int32Array(64), rowB = new Int32Array(64), rowC = new Int32Array(64);
function dist(a: string, b: string, max: number) {
  const n = a.length, m = b.length;
  if (Math.abs(n - m) > max) return max + 1;
  if (n > 60 || m > 60) return max + 1;
  let prev2 = rowA, prev = rowB, cur = rowC;
  for (let j = 0; j <= m; j++) prev[j] = j;
  for (let i = 1; i <= n; i++) {
    cur[0] = i;
    let best = i;
    for (let j = 1; j <= m; j++) {
      const c = a.charCodeAt(i - 1) === b.charCodeAt(j - 1) ? 0 : 1;
      let v = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + c);
      if (i > 1 && j > 1 && a.charCodeAt(i - 1) === b.charCodeAt(j - 2) && a.charCodeAt(i - 2) === b.charCodeAt(j - 1)) v = Math.min(v, prev2[j - 2] + 1);
      cur[j] = v;
      if (v < best) best = v;
    }
    if (best > max) return max + 1;
    const t = prev2;
    prev2 = prev;
    prev = cur;
    cur = t;
  }
  return prev[m];
}

type Kind = 'word' | 'by' | 'not';
const cache = new WeakMap<Sql, Map<string, { at: number; terms: string[] }>>();

/* the index's words that `p` also matches beyond p* (inside a word; close spellings for words and by:) */
function expand(sql: Sql, p: string, kind: Kind, now: number): string[] {
  if (p.length < 3) return [];
  let c = cache.get(sql);
  if (!c) cache.set(sql, (c = new Map()));
  const key = `${kind}:${p}`;
  const hit = c.get(key);
  if (hit && now - hit.at < 60_000) return hit.terms;
  const v = vocabOf(sql);
  const out = new Set<string>();
  for (const t of v.n.keys()) if (t.length > p.length && !t.startsWith(p) && t.includes(p)) out.add(t);
  if (kind !== 'not' && p.length >= 4) {
    const max = kind === 'by' ? 1 : p.length >= 7 ? 2 : 1;
    for (const k of new Set([p[0], p[1]])) {
      for (const t of v.first.get(k) ?? []) {
        if (t.startsWith(p) || out.has(t)) continue;
        /* words: close to the start of a word or the whole word (matchDoc wordScore); by: the whole word */
        if (kind === 'by' ? dist(p, t, max) <= max : dist(p, t.slice(0, p.length + max), max) <= max || dist(p, t, max) <= max) out.add(t);
      }
    }
  }
  const terms = [...out].sort((a, b) => (v.n.get(b) ?? 0) - (v.n.get(a) ?? 0)).slice(0, EXPAND_MAX);
  if (c.size > 2000) c.clear();
  c.set(key, { at: now, terms });
  return terms;
}

/* p*, and its expansions */
function termSet(sql: Sql, p: string, kind: Kind, now: number, exactOnly = false) {
  const extra = exactOnly ? [] : expand(sql, p, kind, now);
  return `(${[`${quote(p)}*`, ...extra.map(quote)].join(' OR ')})`;
}
/* a word or a phrase: one token expands; several are a phrase, its last word a prefix */
function textExpr(sql: Sql, s: string, kind: Kind, now: number, exactOnly = false): string | null {
  const parts = ftsTokens(s);
  if (!parts.length) return null;
  return parts.length === 1 ? termSet(sql, parts[0], kind, now, exactOnly) : `${quote(parts.join(' '))}*`;
}

interface FtsQuery {
  /* the maps to keep (null: no words, phrases, makers or pieces asked for) */
  match: string | null;
  /* the same with only exact and prefix words: Best match lists these first */
  exact: string | null;
  /* maps to leave out */
  not: string | null;
  /* a word that can match nothing (only punctuation, an unknown has:): no results */
  none: boolean;
}

export function ftsQuery(sql: Sql, q: ParsedQuery, now = Date.now()): FtsQuery {
  const cols = q.scope === 'name' ? '{name}' : q.scope === 'author' ? '{author src_author}' : '{name author src_author descr}';
  const all: string[] = [], exact: string[] = [];
  let none = false;
  for (const w of q.words) {
    /* a single letter narrows nothing worth the cost (a whole catalog's worth of words start with it) */
    if (ftsTokens(w).join('').length < 2 && !HAS[w]) continue;
    const e = textExpr(sql, w, 'word', now), x = textExpr(sql, w, 'word', now, true);
    const alt: string[] = [], altX: string[] = [];
    if (e) alt.push(`(${cols} : ${e})`), altX.push(`(${cols} : ${x})`);
    if (q.scope === 'all') {
      if (HAS[w] || MODE_WORDS.has(w)) alt.push(`(pieces : ${quote(w)})`), altX.push(`(pieces : ${quote(w)})`);
      if (/^[a-z0-9-]+$/.test(w) && w.replace(/-/g, '')) alt.push(`(tags : ${quote(w.replace(/-/g, ''))})`), altX.push(`(tags : ${quote(w.replace(/-/g, ''))})`);
    }
    if (!alt.length) {
      none = true;
      continue;
    }
    all.push(`(${alt.join(' OR ')})`);
    exact.push(`(${altX.join(' OR ')})`);
  }
  for (const ph of q.phrases) {
    const parts = ftsTokens(ph);
    if (!parts.length) continue;
    const e = `(${cols} : ${quote(parts.join(' '))}*)`;
    all.push(e);
    exact.push(e);
  }
  for (const b of q.by) {
    const e = textExpr(sql, b, 'by', now);
    if (!e) {
      none = true;
      continue;
    }
    all.push(`({author src_author} : ${e})`);
    exact.push(`({author src_author} : ${e})`);
  }
  const nots = q.not.map((n) => textExpr(sql, n, 'not', now)).filter((e): e is string => !!e);
  return {
    match: all.length ? all.join(' AND ') : null,
    exact: exact.length ? exact.join(' AND ') : null,
    not: nots.length ? `{name author src_author descr} : (${nots.join(' OR ')})` : null,
    none,
  };
}
