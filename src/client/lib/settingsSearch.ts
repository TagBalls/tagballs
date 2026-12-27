
/* the words of a search, lower case */
const searchWords = (q: string) => q.toLowerCase().split(/\s+/).filter(Boolean);

/* every word somewhere in the text */
const matchesAll = (text: string, words: string[]) => {
  const t = text.toLowerCase();
  return words.every((w) => t.includes(w));
};

/* what one row says: its text and every tip on it or inside it */
function rowText(el: Element): string {
  const tips: string[] = [];
  for (const e of [el, ...el.querySelectorAll('[data-tip],[title],[aria-label]')]) {
    for (const a of ['data-tip', 'title', 'aria-label']) {
      const v = e.getAttribute(a);
      if (v) tips.push(v);
    }
  }
  return `${el.textContent ?? ''} ${tips.join(' ')}`;
}

/* a setting row: a labelled control (Settings' Toggle and range rows, the voice, joiner and mod rows) */
const ROW = 'label, .range, .toggle, .voice-row, .cm-row, .joiner-row, .mod-row';
const OFF = 'data-search-off';
const HIT = 'data-search-hit';

/* the rows of a card: the innermost row elements (a row inside a row counts once, as the outer one) */
function cardRows(card: Element): Element[] {
  const all = [...card.querySelectorAll(ROW)].filter((e) => !e.closest('.set-head'));
  return all.filter((e) => !all.some((o) => o !== e && o.contains(e)));
}

/* applies a search to the cards under root; returns how many rows match ('' clears: everything shows) */
export function applySearch(root: Element, q: string): number {
  for (const e of root.querySelectorAll(`[${OFF}],[${HIT}]`)) {
    e.removeAttribute(OFF);
    e.removeAttribute(HIT);
  }
  const words = searchWords(q);
  if (!words.length) return 0;
  let hits = 0;
  for (const card of root.querySelectorAll('.set-card')) {
    const head = card.querySelector('.set-head');
    const title = head ? rowText(head) : '';
    const rows = cardRows(card);
    const whole = matchesAll(title, words);
    let shown = 0;
    for (const r of rows) {
      if (whole || matchesAll(`${rowText(r)} ${title}`, words)) {
        shown++;
        if (!whole) r.setAttribute(HIT, '');
      } else r.setAttribute(OFF, '');
    }
    if (!shown) {
      card.setAttribute(OFF, '');
      continue;
    }
    hits += shown;
    /* the parts of a card left with no row showing (a group's heading over hidden rows) go too */
    for (const e of [...card.querySelectorAll('*')].reverse()) {
      if (e.hasAttribute(OFF) || e.closest('.set-head')) continue;
      const inner = rows.filter((r) => e.contains(r));
      if (inner.length ? inner.every((r) => r.hasAttribute(OFF)) : !rows.some((r) => r.contains(e)) && !e.querySelector('input,select,button') && e.parentElement === card) e.setAttribute(OFF, '');
    }
  }
  return hits;
}
