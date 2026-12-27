
import { FORUM_IMG_LINE } from './forumImages';

export type MdInline =
  | { t: 'text'; v: string }
  | { t: 'code'; v: string }
  | { t: 'b' | 'i' | 's' | 'spoiler'; c: MdInline[] }
  | { t: 'link'; href: string; c: MdInline[] };

export type MdBlock =
  | { t: 'p'; lines: MdInline[][] }
  | { t: 'h'; level: 3 | 4 | 5 | 6; c: MdInline[] }
  | { t: 'quote'; lines: MdInline[][] }
  | { t: 'ul' | 'ol'; items: MdInline[][] }
  | { t: 'pre'; v: string }
  | { t: 'img'; id: string; alt: string };

const MD_BLOCKS_MAX = 300;
const DEPTH_MAX = 3;

/* an address a post may link to: http(s) anywhere, or a path on this site ("/map/u-x"); anything else is text */
function safeHref(raw: string): string | null {
  const h = raw.trim();
  if (!h || h.length > 2000 || /\s/.test(h)) return null;
  if (/^\/(?![/\\])/.test(h)) return h;
  if (!/^https?:\/\//i.test(h)) return null;
  try {
    const u = new URL(h);
    return u.protocol === 'http:' || u.protocol === 'https:' ? u.href : null;
  } catch {
    return null;
  }
}

const PAIRS: [string, 'b' | 's' | 'spoiler'][] = [['**', 'b'], ['~~', 's'], ['||', 'spoiler']];
const ESCAPABLE = /[*_~`|[\]\\#>-]/;
const WORD = /[A-Za-z0-9]/;

function mdInline(s: string, depth = 0): MdInline[] {
  const out: MdInline[] = [];
  let buf = '';
  const flush = () => {
    if (buf) out.push({ t: 'text', v: buf });
    buf = '';
  };
  /* where each mark was last found from an earlier position: a later search reuses it while it's still ahead */
  const seen = new Map<string, number>();
  const find = (d: string, from: number) => {
    const k = seen.get(d);
    if (k !== undefined && (k === -1 || k >= from)) return k;
    const r = s.indexOf(d, from);
    seen.set(d, r);
    return r;
  };
  for (let i = 0; i < s.length; ) {
    const c = s[i];
    if (c === '\\' && i + 1 < s.length && ESCAPABLE.test(s[i + 1])) {
      buf += s[i + 1];
      i += 2;
      continue;
    }
    if (c === '`') {
      const j = find('`', i + 1);
      if (j > i + 1) {
        flush();
        out.push({ t: 'code', v: s.slice(i + 1, j) });
        i = j + 1;
        continue;
      }
    }
    if (depth < DEPTH_MAX) {
      let hit = false;
      for (const [d, t] of PAIRS) {
        if (!s.startsWith(d, i)) continue;
        const j = find(d, i + 2);
        if (j > i + 2) {
          flush();
          out.push({ t, c: mdInline(s.slice(i + 2, j), depth + 1) });
          i = j + 2;
          hit = true;
        }
        break;
      }
      if (hit) continue;
      /* *italic* or _italic_: not "* " (a list-like star), and _ only between words ("snake_case" stays text) */
      if ((c === '*' || c === '_') && s[i + 1] !== c && s[i + 1] !== undefined && s[i + 1] !== ' ' && !(c === '_' && i > 0 && WORD.test(s[i - 1]))) {
        const j = find(c, i + 1);
        if (j > i + 1 && s[j - 1] !== ' ' && !(c === '_' && WORD.test(s[j + 1] ?? ''))) {
          flush();
          out.push({ t: 'i', c: mdInline(s.slice(i + 1, j), depth + 1) });
          i = j + 1;
          continue;
        }
      }
      if (c === '[') {
        const j = find('](', i + 1);
        const k = j > i ? find(')', j + 2) : -1;
        const href = k > j ? safeHref(s.slice(j + 2, k)) : null;
        if (href && j > i + 1) {
          flush();
          out.push({ t: 'link', href, c: mdInline(s.slice(i + 1, j), depth + 1) });
          i = k + 1;
          continue;
        }
      }
    }
    buf += c;
    i++;
  }
  flush();
  return out;
}

const FENCE = /^\s{0,3}```/;
const HEAD = /^(#{1,6})\s+(.+)$/;
const QUOTE = /^>\s?(.*)$/;
const UL = /^\s{0,6}[-*+]\s+(.*)$/;
const OL = /^\s{0,6}\d{1,3}[.)]\s+(.*)$/;

export function parseMd(src: string): MdBlock[] {
  const lines = String(src ?? '').replace(/\r\n?/g, '\n').split('\n');
  const out: MdBlock[] = [];
  let para: MdInline[][] | null = null;
  const end = () => {
    para = null;
  };
  for (let n = 0; n < lines.length && out.length < MD_BLOCKS_MAX; n++) {
    const line = lines[n];
    if (FENCE.test(line)) {
      end();
      const code: string[] = [];
      for (n++; n < lines.length && !FENCE.test(lines[n]); n++) code.push(lines[n]);
      out.push({ t: 'pre', v: code.join('\n') });
      continue;
    }
    if (!line.trim()) {
      end();
      continue;
    }
    const im = FORUM_IMG_LINE.exec(line);
    if (im) {
      end();
      out.push({ t: 'img', id: im[2], alt: im[1].trim() });
      continue;
    }
    const h = HEAD.exec(line);
    if (h) {
      end();
      out.push({ t: 'h', level: Math.min(6, h[1].length + 2) as 3 | 4 | 5 | 6, c: mdInline(h[2].trim()) });
      continue;
    }
    const q = QUOTE.exec(line);
    if (q) {
      end();
      const last = out[out.length - 1];
      if (last?.t === 'quote' && n > 0 && QUOTE.test(lines[n - 1])) last.lines.push(mdInline(q[1]));
      else out.push({ t: 'quote', lines: [mdInline(q[1])] });
      continue;
    }
    const u = UL.exec(line), o = u ? null : OL.exec(line);
    if (u || o) {
      end();
      const kind = u ? 'ul' : 'ol';
      const last = out[out.length - 1];
      const item = mdInline((u ?? o)![1]);
      if (last && last.t === kind && n > 0 && (u ? UL : OL).test(lines[n - 1])) last.items.push(item);
      else out.push({ t: kind, items: [item] });
      continue;
    }
    if (para) para.push(mdInline(line));
    else {
      para = [mdInline(line)];
      out.push({ t: 'p', lines: para });
    }
  }
  return out;
}

/* the text of a post without its marks (thread previews, notifications, staff logs) */
export function mdPlain(src: string, max = 200): string {
  const walk = (l: MdInline[]): string => l.map((x) => (x.t === 'text' || x.t === 'code' ? x.v : x.t === 'spoiler' ? '…' : walk(x.c))).join('');
  const parts: string[] = [];
  for (const b of parseMd(String(src ?? '').slice(0, max * 4))) {
    if (b.t === 'pre') parts.push(b.v);
    else if (b.t === 'h') parts.push(walk(b.c));
    else if (b.t === 'p' || b.t === 'quote') parts.push(b.lines.map(walk).join(' '));
    else if (b.t === 'img') parts.push(b.alt);
    else parts.push(b.items.map(walk).join(' '));
    if (parts.join(' ').length > max) break;
  }
  const t = parts.join(' ').replace(/\s+/g, ' ').trim();
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
}

/* the images a post names, once each, in order (lines inside code blocks aren't images) */
export function mdImageIds(src: string): string[] {
  if (!String(src ?? '').includes('](img:')) return [];
  return [...new Set(parseMd(src).flatMap((b) => (b.t === 'img' ? [b.id] : [])))];
}
