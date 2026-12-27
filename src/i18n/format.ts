/* The message format: a small part of ICU MessageFormat, done with the browser's
   own Intl, no library.
     {name}                              a value as it is (a number is not grouped: "1234")
     {n, number} {n, number, integer|percent|compact}   a number in the language's way ("1,234", "1.234")
     {d, date, short|medium|long|full} {d, time, short|medium}   a date or time (a Date or ms since 1970)
     {n, plural, =0 {none} one {# player} other {# players}}   # is the number as it is
     {n, selectordinal, one {#st} two {#nd} few {#rd} other {#th}}
     {kind, select, flag {...} other {...}}
     <link>text</link>  <br/>            a part the page draws (a link, bold): T in client/ui/T.tsx
   Apostrophes are plain text (no ICU quoting); { and } are always placeholders. Shared by the browser, the rooms and
   World (server lines are formatted in English there), so nothing here touches the DOM. */

type Value = string | number | boolean | Date | null | undefined;
export type Params = Record<string, Value>;
/* a part of a message: text, a placeholder, a plural/select, '#', or a tag */
type Node =
  | string
  | { a: string; f?: 'number' | 'date' | 'time'; s?: string }
  | { a: string; p: 'plural' | 'select' | 'selectordinal'; c: Record<string, Node[]> }
  | { h: 1 }
  | { g: string; c: Node[] };

const NAME = /[A-Za-z_][\w]*/y;
const WORD = /[=]?[\w-]+/y;

/* Throws on a malformed message (scripts/i18n-test.ts checks every message, so the page never meets one). */
function parseMsg(src: string): Node[] {
  let i = 0;
  const fail = (why: string): never => {
    throw new Error(`${why} at ${i} in "${src}"`);
  };
  const ws = () => {
    while (i < src.length && /\s/.test(src[i])) i++;
  };
  const re = (r: RegExp) => {
    r.lastIndex = i;
    const m = r.exec(src);
    if (!m) return '';
    i += m[0].length;
    return m[0];
  };
  /* inPlural: '#' is the number; tag: the closing tag that ends this run */
  const run = (inPlural: boolean, tag: string | null, inCase: boolean): Node[] => {
    const out: Node[] = [];
    let text = '';
    const flush = () => {
      if (text) out.push(text);
      text = '';
    };
    while (i < src.length) {
      const ch = src[i];
      if (ch === '}') {
        if (!inCase) fail('stray }');
        break;
      }
      if (ch === '{') {
        flush();
        out.push(arg(inPlural));
        continue;
      }
      if (ch === '#' && inPlural) {
        flush();
        out.push({ h: 1 });
        i++;
        continue;
      }
      if (ch === '<') {
        const m = /^<(\/?)([A-Za-z][\w]*)(\/?)>/.exec(src.slice(i));
        if (m) {
          if (m[1]) {
            if (m[2] !== tag) fail(`</${m[2]}> without <${m[2]}>`);
            break;
          }
          flush();
          i += m[0].length;
          if (m[3]) out.push({ g: m[2], c: [] });
          else {
            const c = run(inPlural, m[2], false);
            if (!src.startsWith(`</${m[2]}>`, i)) fail(`<${m[2]}> not closed`);
            i += m[2].length + 3;
            out.push({ g: m[2], c });
          }
          continue;
        }
      }
      text += ch;
      i++;
    }
    flush();
    if (tag && !src.startsWith(`</${tag}>`, i)) fail(`<${tag}> not closed`);
    return out;
  };
  const arg = (inPlural: boolean): Node => {
    i++;
    ws();
    const a = re(NAME) || fail('a placeholder needs a name');
    ws();
    if (src[i] === '}') {
      i++;
      return { a };
    }
    if (src[i] !== ',') fail('expected , or }');
    i++;
    ws();
    const type = re(NAME);
    ws();
    if (type === 'number' || type === 'date' || type === 'time') {
      let s: string | undefined;
      if (src[i] === ',') {
        i++;
        ws();
        s = re(NAME) || fail('expected a style');
        ws();
      }
      if (src[i] !== '}') fail('expected }');
      i++;
      return s ? { a, f: type, s } : { a, f: type };
    }
    if (type !== 'plural' && type !== 'select' && type !== 'selectordinal') return fail(`unknown type "${type}"`);
    if (src[i] !== ',') fail('expected ,');
    i++;
    const c: Record<string, Node[]> = {};
    for (;;) {
      ws();
      if (src[i] === '}') {
        i++;
        break;
      }
      const k = re(WORD) || fail('expected a case');
      ws();
      if (src[i] !== '{') fail('expected {');
      i++;
      c[k] = run(type !== 'select' || inPlural, null, true);
      if (src[i] !== '}') fail('case not closed');
      i++;
    }
    if (!c.other) fail('a plural or select needs other {...}');
    return { a, p: type, c };
  };
  const out = run(false, null, false);
  if (i < src.length) fail('stray }');
  return out;
}

/* Intl objects are slow to make: one per locale and style */
const cache = new Map<string, Intl.NumberFormat | Intl.DateTimeFormat | Intl.PluralRules>();
const intl = <T>(k: string, make: () => T): T => {
  let v = cache.get(k) as T | undefined;
  if (!v) cache.set(k, (v = make()) as never);
  return v;
};
const NUM: Record<string, Intl.NumberFormatOptions> = { integer: { maximumFractionDigits: 0 }, percent: { style: 'percent' }, compact: { notation: 'compact' } };
const fmtNumber = (n: number, locale: string, style = '') => intl(`n${locale}${style}`, () => new Intl.NumberFormat(locale, NUM[style])).format(n);
export const fmtDate = (d: Date | number, locale: string, kind: 'date' | 'time' = 'date', style = 'medium') =>
  intl(`d${locale}${kind}${style}`, () => new Intl.DateTimeFormat(locale, kind === 'date' ? { dateStyle: style as 'medium' } : { timeStyle: style as 'short' })).format(d);
const plural = (n: number, locale: string, ordinal: boolean) => intl(`p${locale}${ordinal}`, () => new Intl.PluralRules(locale, { type: ordinal ? 'ordinal' : 'cardinal' })).select(n);

const parsed = new Map<string, Node[] | null>();
/* a message's parts, parsed once (null: malformed; it then shows as written) */
export function partsOf(msg: string): Node[] | null {
  let v = parsed.get(msg);
  if (v === undefined) {
    try {
      v = parseMsg(msg);
    } catch {
      v = null;
    }
    if (parsed.size > 4000) parsed.clear();
    parsed.set(msg, v);
  }
  return v;
}

/* (false and true draw nothing, as in React: {done && 'x'} as a value) */
const str = (v: unknown) => (v == null || typeof v === 'boolean' ? '' : v instanceof Date ? v.toISOString() : String(v));

/* The message with its values: text and, where a tag says, whatever tags[name] makes of its inside. A value that is
   not text, a number or a date (a page part: an element) goes in as it is. */
export function formatParts<R>(nodes: Node[], params: Record<string, unknown>, locale: string, tags?: Record<string, (inside: (string | R)[]) => R>, num?: number): (string | R)[] {
  const out: (string | R)[] = [];
  const push = (v: string | R) => {
    if (typeof v === 'string' && typeof out[out.length - 1] === 'string') out[out.length - 1] += v;
    else out.push(v);
  };
  for (const n of nodes) {
    if (typeof n === 'string') push(n);
    else if ('h' in n) push(str(num));
    else if ('g' in n) {
      const inside = formatParts(n.c, params, locale, tags, num);
      const f = tags?.[n.g];
      if (f) push(f(inside));
      else for (const x of inside) push(x);
    } else if ('p' in n) {
      const v = params[n.a];
      let c: Node[] | undefined;
      if (n.p === 'select') c = n.c[str(v as Value)] ?? n.c.other;
      else {
        const x = Number(v);
        c = n.c[`=${x}`] ?? n.c[plural(x, locale, n.p === 'selectordinal')] ?? n.c.other;
      }
      for (const x of formatParts(c, params, locale, tags, n.p === 'select' ? num : Number(v))) push(x);
    } else {
      const v = params[n.a];
      if (n.f === 'number' && typeof v === 'number') push(fmtNumber(v, locale, n.s));
      else if ((n.f === 'date' || n.f === 'time') && (typeof v === 'number' || v instanceof Date)) push(fmtDate(v, locale, n.f, n.s ?? (n.f === 'date' ? 'medium' : 'short')));
      else if (v !== null && typeof v === 'object' && !(v instanceof Date)) push(v as R);
      else push(str(v));
    }
  }
  return out;
}

/* The message as text (tags keep only their inside). A message with no { or < is returned as it is. */
export function formatMsg(msg: string, params: Params | undefined, locale: string): string {
  if (!params && msg.indexOf('<') < 0 && msg.indexOf('{') < 0) return msg;
  const nodes = partsOf(msg);
  if (!nodes) return msg;
  return formatParts<string>(nodes, params ?? {}, locale).join('');
}

