/* Quick chat: fixed phrases sent by id (never as free text), from the in-game menu (Q, then the group's number and the
   phrase's number) and the end screen's buttons. The server checks the id and sends the phrase as a chat line with
   `quick` set, so every screen draws it as a pill, apart from typed lines. Team phrases go to your team only.
   Shared by the server (room.ts) and the client (ui/quickChat.tsx). */

export type QuickGroupId = 'praise' | 'team' | 'where' | 'react' | 'end' | 'cheer';

export interface QuickPhrase {
  id: string;
  text: string;
  group: QuickGroupId;
}

export interface QuickGroup {
  id: QuickGroupId;
  name: string;
  /* sent to your team only */
  team?: boolean;
  phrases: QuickPhrase[];
}

const group = (id: QuickGroupId, name: string, list: [string, string][], team?: boolean): QuickGroup => ({
  id, name, ...(team ? { team } : {}), phrases: list.map(([pid, text]) => ({ id: pid, text, group: id })),
});

/* In menu order: the numbers in the menu follow this order, so add new phrases at the end of a group. */
export const QUICK_GROUPS: QuickGroup[] = [
  group('praise', 'Praise', [
    ['nicecap', 'Nice cap!'], ['save', 'Great save!'], ['pass', 'What a pass!'], ['return', 'Nice return!'],
    ['grab', 'Great grab!'], ['juke', 'Nice juke!'], ['clutch', 'Clutch!'],
    ['snipe', 'Nice snipe!'], ['nice', 'Nice!'],
  ]),
  group('team', 'Team', [
    ['haveflag', "I've got the flag"], ['helpbase', 'Need help in base'], ['goingin', 'Going in'], ['defending', 'Defending'],
    ['boost', 'Take the boost'], ['left', 'On your left'],
    ['regrab', 'Need regrab'], ['powerups', 'Powerups!'], ['help', 'Help!'],
  ], true),
  /* where the flag (or the egg) is, as the map sits on screen */
  group('where', 'Where', [['flagtop', 'Flag top'], ['flagmid', 'Flag mid'], ['flagbot', 'Flag bottom']], true),
  group('react', 'Reactions', [
    ['thanks', 'Thanks!'], ['sorry', 'Sorry!'], ['whoops', 'Whoops'], ['noprob', 'No problem'], ['close', 'Close one!'], ['wow', 'Wow!'],
    ['glhf', 'Good luck, have fun!'],
  ]),
  group('end', 'End', [
    ['gg', 'Good game'], ['wp', 'Well played'], ['fun', 'That was fun'], ['rematch', 'Rematch?'],
  ]),
];

export const CHEER_GROUP: QuickGroup = group('cheer', 'Cheer', [['gored', 'Go Red!'], ['goblue', 'Go Blue!'], ['goboth', 'Go both teams!']]);

export const QUICK_BY_ID: Record<string, QuickPhrase> = Object.fromEntries([...QUICK_GROUPS, CHEER_GROUP].flatMap((g) => g.phrases.map((p) => [p.id, p])));
export const QUICK_GROUP_BY_ID = Object.fromEntries([...QUICK_GROUPS, CHEER_GROUP].map((g) => [g.id, g])) as Record<QuickGroupId, QuickGroup>;

/* Good game: once per player per game; several within GG_COLLAPSE_MS show as one line */
export const GG_ID = 'gg';
const GG_COLLAPSE_MS = 5000;

export const quickPhrase = (id: unknown): QuickPhrase | null => (typeof id === 'string' && Object.hasOwn(QUICK_BY_ID, id) ? QUICK_BY_ID[id] : null);
export const isTeamPhrase = (p: QuickPhrase) => !!QUICK_GROUP_BY_ID[p.group].team;

/* A chat line that may be a quick phrase; `gg` lists everyone in a collapsed Good game line, first sender first. */
export interface QuickLineLike {
  id: number;
  name: string;
  team: number;
  quick?: string;
  system?: boolean;
  /* the sender's account, when the client knows it */
  user?: string;
}
export type Collapsed<T> = T & { gg?: T[] };

/* Good game lines sent within GG_COLLAPSE_MS of the first one fold into that first line (its `gg` lists them all).
   Other lines stay where they are. `at` gives a line's time in ms. Hidden lines (ignores) should be removed first. */
export function collapseGG<T extends QuickLineLike>(lines: readonly T[], at: (l: T) => number): Collapsed<T>[] {
  const out: Collapsed<T>[] = [];
  let head: Collapsed<T> | null = null;
  let headAt = 0;
  for (const l of lines) {
    if (l.quick === GG_ID && !l.system) {
      const t = at(l);
      if (head && t - headAt <= GG_COLLAPSE_MS) {
        if (!head.gg!.some((x) => x.id === l.id)) head.gg!.push(l);
        continue;
      }
      head = { ...l, gg: [l] };
      headAt = t;
      out.push(head);
      continue;
    }
    out.push(l);
  }
  return out;
}

/* ---------- the first layer (shared/chatBits.ts: the quick chat grid) ---------- */

export const QUICK_SLOTS = 12;
export const DEFAULT_QUICK_SLOTS = ['regrab', 'powerups', 'haveflag', 'goingin', 'defending', 'help', 'flagtop', 'flagmid', 'flagbot', 'nice', 'sorry', 'gg'];
const OLD_DEFAULT_QUICK_SLOTS = ['nicecap', 'save', 'pass', 'return', 'haveflag', 'helpbase', 'goingin', 'defending', 'thanks', 'sorry', 'whoops', 'gg'];
const ALL_QUICK = QUICK_GROUPS.flatMap((g) => g.phrases.map((p) => p.id));

/* A saved first layer made whole: QUICK_SLOTS known phrases, none twice. A blank or unknown slot takes its default,
   or the first phrase not used yet. The old defaults, unchanged, are today's defaults. */
export function quickSlots(saved: unknown): string[] {
  const src = Array.isArray(saved) && saved.join() !== OLD_DEFAULT_QUICK_SLOTS.join() ? saved : [];
  const out: string[] = [];
  for (let i = 0; i < QUICK_SLOTS; i++) {
    const id = src[i];
    out.push(typeof id === 'string' && Object.hasOwn(QUICK_BY_ID, id) && !out.includes(id) ? id : '');
  }
  for (let i = 0; i < QUICK_SLOTS; i++) {
    if (out[i]) continue;
    out[i] = (!out.includes(DEFAULT_QUICK_SLOTS[i]) && DEFAULT_QUICK_SLOTS[i]) || ALL_QUICK.find((id) => !out.includes(id)) || '';
  }
  return out.filter(Boolean);
}
/* the second page: every phrase not on the first layer, in menu order */
const quickMore = (slots: readonly string[]) => ALL_QUICK.filter((id) => !slots.includes(id));
/* The menu's pages: 1 is the first layer, then the rest QUICK_SLOTS at a time, so every phrase is on a key (more than
   QUICK_SLOTS left over gets a third page; the quick chat key moves on, past the last it closes) */
export const quickPages = (slots: readonly string[]) => 1 + Math.max(1, Math.ceil(quickMore(slots).length / QUICK_SLOTS));
export const quickPage = (slots: readonly string[], page: number): string[] =>
  page <= 1 ? slots.slice(0, QUICK_SLOTS) : quickMore(slots).slice((page - 2) * QUICK_SLOTS, (page - 1) * QUICK_SLOTS);
/* one slot set to a phrase; if it was on another slot the two swap */
export function setQuickSlot(slots: readonly string[], i: number, id: string): string[] {
  const out = [...slots];
  const was = out.indexOf(id);
  if (was >= 0) out[was] = out[i];
  out[i] = id;
  return out;
}
