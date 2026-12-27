/* The players list as changes (wireSizeLive.ts PLAYERS_DIFF): a page that says `pd: 1` in its wire hello gets
   { t: 'pd' } instead of the whole list each time it changes, made on the list every page has (the room's last one; an
   init since then sends the next list whole to everyone). The Rust room writes the same bytes (server-rs session.rs
   players_diff; server-rs/tests/players-diff.json holds this file's answers for its test).
   - ids: every id in order, only when who is in the list or their order changed
   - s: [id, fields]: a newcomer's whole entry, else its fields added or changed (in the new entry's order)
   - u: [id, keys]: its fields gone (in the old entry's order)
   A field's value is compared as its JSON text. */
import type { PlayerInfo } from './protocol';

type PlayersDiff = { t: 'pd'; ids?: number[]; s?: [number, Record<string, unknown>][]; u?: [number, string[]][] };

type Entry = Record<string, unknown>;

/* the page's side: the list after the changes, on the list it has */
export function applyPlayersDiff(prev: readonly PlayerInfo[], d: PlayersDiff): PlayerInfo[] {
  const by = new Map<number, Entry>(prev.map((p) => [p.id, p as unknown as Entry]));
  for (const [id, f] of d.s ?? []) by.set(id, { ...(by.get(id) ?? {}), ...f });
  for (const [id, ks] of d.u ?? []) {
    const o = by.get(id);
    if (!o) continue;
    const c = { ...o };
    for (const k of ks) delete c[k];
    by.set(id, c);
  }
  const out: PlayerInfo[] = [];
  for (const id of d.ids ?? prev.map((p) => p.id)) {
    const e = by.get(id);
    if (e) out.push(e as unknown as PlayerInfo);
  }
  return out;
}
