/* Map suggestions in group chat, and the group's name (groups.ts calls these).

 POST /api/groups/<code>/suggest {gid, map}     any member: posts the map to chat as a card → {group}
 POST /api/groups/<code>/vote {gid, line, on}   any member: 👍 on a suggestion (on: false takes it back)
 POST /api/groups/<code>/try {gid, line}        leader only: the group's custom game uses that map; an open custom
                                                game lobby switches to it (GroupHooks.switchMap, the host's switch)
 POST /api/groups/<code>/settings {name}        leader only: 2 to 32 characters, '' clears it

 Only maps the suggester may open can be suggested (mapVisibility.ts), and a private map only by its maker. The group
 remembers who shared a private map, so the leader can try it and open a lobby on it (the room carries the map, as
 with any private map its maker hosts). One suggestion per 5 s and 20 per 10 minutes per member. */
import { limit } from './limits';
import type { Sql } from './db';
import { limited } from './auth';
import { blockedText } from './wordfilter';
import { visibilityOf } from './mapVisibility';
import { queueOf } from '../shared/maps';
import type { MapDef } from '../shared/map';
import { GROUP_NAME_MAX, GROUP_NAME_MIN, SUGGEST_BURST, SUGGEST_GAP_MS, type GroupLine, type GroupMapCard } from '../shared/groups';

type Fail = { status: number; error: string };
type Resolve = (id: string, userId: number | null) => MapDef | null;

/* the fields of a group these use (groups.ts Group) */
export interface SuggestGroup {
  chat: GroupLine[];
  /* member keys that voted 👍, by suggestion line id */
  votes?: Record<string, string[]>;
  /* private maps shared by their maker: map id → maker's account id */
  shared?: Record<string, number>;
}

const CONTROL = /[\u0000-\u001f\u007f​-‏‪-‮⁦-⁩﻿]/g;

/* A group name as typed: '' (clear it), the cleaned name, or why not. The chat word filter, like group chat. */
export function cleanGroupName(v: unknown): string | Fail {
  const name = String(v ?? '').replace(CONTROL, '').replace(/\s+/g, ' ').trim();
  if (!name) return '';
  if (name.length < GROUP_NAME_MIN || name.length > GROUP_NAME_MAX) return { status: 400, error: `Group names are ${GROUP_NAME_MIN} to ${GROUP_NAME_MAX} characters.` };
  if (blockedText(name)) return { status: 400, error: 'That name can’t be used.' };
  return name;
}

/* who made a map, as its credit line says it (client lib/mapInfo.ts mapCredit) */
function makerOf(def: MapDef) {
  const src = def.source;
  const author = def.author && def.author !== 'TagBalls' ? def.author : '';
  if (!src || src.from.startsWith('Remix of')) return author;
  return src.author && src.author !== 'unknown' ? src.author : '';
}

/* The card for a suggestion of map `id` by `userId` (null: a guest), or why it can't be suggested. */
export function suggestCard(sql: Sql, resolve: Resolve, id: string, userId: number | null): { card: GroupMapCard; def: MapDef } | Fail {
  if (!id || id.length > 80) return { status: 400, error: 'Pick a map.' };
  const vis = visibilityOf(sql, id);
  if (vis === 'private') {
    const row = sql.get<{ author_id: number | null }>('SELECT author_id FROM maps WHERE id = ?', id);
    if (!row || userId === null || row.author_id !== userId) return { status: 403, error: 'Only its maker can suggest a private map.' };
  }
  const def = vis ? resolve(id, userId) : null;
  if (!def) return { status: 404, error: 'No such map.' };
  return { card: { id: def.id, name: def.name, author: makerOf(def), mode: queueOf(def), private: vis === 'private' || undefined }, def };
}

/* the rate limit, counted only for suggestions that go through */
export function suggestLimited(key: string): Fail | null {
  if (limited(`gsug:${key}`, limit('groupSuggest.gsug.count'), SUGGEST_GAP_MS)) return { status: 429, error: 'Wait a few seconds.' };
  if (limited(`gsugb:${key}`, SUGGEST_BURST.n, SUGGEST_BURST.ms)) return { status: 429, error: 'That’s a lot of suggestions. Wait a few minutes.' };
  return null;
}

/* after a suggestion: remember who shared a private map, and drop votes and shares for lines gone from chat */
export function afterSuggest(g: SuggestGroup, card: GroupMapCard, userId: number | null) {
  const live = new Set(g.chat.filter((l) => l.map).map((l) => String(l.id)));
  if (g.votes) for (const k of Object.keys(g.votes)) if (!live.has(k)) delete g.votes[k];
  /* the newest 20 shares (the group's map may be one whose card scrolled away) */
  if (card.private && userId !== null) {
    const { [card.id]: _old, ...rest } = g.shared ?? {};
    g.shared = Object.fromEntries([...Object.entries(rest), [card.id, userId] as const].slice(-20));
  }
}

/* a 👍 from member `key` on suggestion `line` (on: false takes it back) */
export function voteSuggestion(g: SuggestGroup, line: unknown, key: string, on: boolean): Fail | null {
  const l = g.chat.find((x) => x.id === Number(line) && x.map);
  if (!l) return { status: 404, error: 'That suggestion is gone.' };
  const votes = (g.votes ??= {});
  const had = votes[l.id] ?? [];
  votes[l.id] = on ? [...had.filter((k) => k !== key), key] : had.filter((k) => k !== key);
  return null;
}

/* the votes for the view: every suggestion still in chat */
export function votesView(g: SuggestGroup, key: string): Record<number, { n: number; mine?: boolean }> | undefined {
  const lines = g.chat.filter((l) => l.map);
  if (!lines.length) return undefined;
  const out: Record<number, { n: number; mine?: boolean }> = {};
  for (const l of lines) {
    const v = g.votes?.[l.id] ?? [];
    out[l.id] = { n: v.length, mine: v.includes(key) || undefined };
  }
  return out;
}

/* The map behind a suggestion for the leader's Try it: what they may open, or a private map its maker shared here. */
export function tryMap(g: SuggestGroup, resolve: Resolve, line: unknown, leaderId: number | null): { def: MapDef } | Fail {
  const l = g.chat.find((x) => x.id === Number(line) && x.map);
  if (!l?.map) return { status: 404, error: 'That suggestion is gone.' };
  const id = l.map.id;
  const by = g.shared?.[id];
  const def = resolve(id, leaderId) ?? (by !== undefined ? resolve(id, by) : null);
  return def ? { def } : { status: 404, error: 'That map is gone.' };
}

/* the group's custom game map for starting a game: as the leader may open it, or shared here by its maker */
export function groupMap(g: SuggestGroup, resolve: Resolve, id: string, leaderId: number | null): MapDef | null {
  const by = g.shared?.[id];
  return resolve(id, leaderId) ?? (by !== undefined ? resolve(id, by) : null);
}
