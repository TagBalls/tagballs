
export const TITLE_MAX = 40;

/* the form titles are compared in */
export const titleKey = (s: string) => String(s ?? '').normalize('NFKC').replace(/\s+/g, ' ').trim().toLowerCase();

/* the title as saved: trimmed, spaces collapsed, at most TITLE_MAX */
export const cleanTitle = (s: string) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, TITLE_MAX).trim();

export const dupeTitleMsg = (name: string) => `You already have a map called ${cleanTitle(name)}. Pick another name.`;

/* `base`, or `base 2`, `base 3` ... the first that none of `taken` uses, kept within TITLE_MAX */
export function freeTitle(base: string, taken: Iterable<string>, max = TITLE_MAX): string {
  const used = new Set([...taken].map(titleKey));
  const b = cleanTitle(base).slice(0, max).trim() || 'Untitled';
  if (!used.has(titleKey(b))) return b;
  for (let n = 2; n < 1000; n++) {
    const tail = ` ${n}`;
    const t = `${b.slice(0, max - tail.length).trim()}${tail}`;
    if (!used.has(titleKey(t))) return t;
  }
  return b;
}

/* does `name` clash with one of `others` (the author's other maps' titles)? */
export const titleClash = (name: string, others: Iterable<string>) => {
  const k = titleKey(name);
  for (const o of others) if (titleKey(o) === k) return true;
  return false;
};
