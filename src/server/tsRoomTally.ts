
import type { TsTallyView } from '../shared/ops';

export const TS_REASONS = {
  running: 'a join to a game already running on the TypeScript room',
  'no-place': 'no Backup place on for the region',
  'place-kind': 'a kind Backup on Rust does not take',
  'place-line': 'a line no Rust process or place plays there',
  'map-asked': 'a map was asked for',
  spec: 'a spectate-any join',
  'unreached-place': 'the page could not reach its Backup place',
  'unreached-old': 'the page could not reach its server (an older page)',
  'unreached-asked': 'a page back from a room it could not reach, asked by name or code',
  'place-down': 'the place or its process did not answer',
  'place-gate': 'the place answered but could not take it (protocol, full, records, a feat)',
  gate: 'the Rust room cannot play its map, rules or kind',
  'refused-before': 'a Rust room refused it or closed before the game',
  'asked-unboxed': 'a room asked for by name in a region with no server or place',
  'no-key': 'servers are off here (no ROOM_HOST_KEY)',
  'no-game': 'a code with no game (the room says it ended)',
  'group-map': 'a group asked for a map',
  other: 'anything else (the text is kept)',
} as const;
type TsReason = keyof typeof TS_REASONS;
const TS_REASON_KEYS = Object.keys(TS_REASONS) as TsReason[];

/* the note's text (worker.ts rustNote, rustBackup.ts backupMay and backupChoose, rustRooms.ts rustProcWhy, rustCustom.ts
   the gate's whys) as a reason; first match wins, so the more specific rules come first */
const RULES: [RegExp, TsReason][] = [
  [/spectate-any/, 'spec'],
  [/group .*asked for a map|a group asked for a map/, 'group-map'],
  [/a map was asked for/, 'map-asked'],
  [/could not reach its Backup place/, 'unreached-place'],
  [/back from a room|could not reach its room/, 'unreached-asked'],
  [/could not reach its (server|box)/, 'unreached-old'],
  [/refused it before|closed before the game|can't play it \(|went to Backup: its Rust room/, 'refused-before'],
  [/no Backup place is on|no Backup place on/, 'no-place'],
  [/RUST_ROOMS kinds does not name|stays on the TypeScript Backup room|its kind \(|a kind Rust does not take/, 'place-kind'],
  [/is not one tb-rooms plays|no Backup place plays|has no Rust share|no Rust process plays|it plays [a-z0-9]+, not|does not say it plays|did not say it plays/, 'place-line'],
  [/did not answer|is failing|is not awake|has not answered|no Rust process answered|no answer|no recent answer|no server|no Rust process$|answered as /, 'place-down'],
  [/its build does not play|protocol|^full$|full\b|lacked|its last \d+ rooms are kept|finishing its games|for port |records|rated|does not play custom games yet/, 'place-gate'],
  [/Rust room|could not be checked|map is missing|plan is not one|champion week|does not play yet|can't play/, 'gate'],
  [/ROOM_HOST_KEY/, 'no-key'],
  [/a region with no server|asked for by name/, 'asked-unboxed'],
  [/already running/, 'running'],
];
export function tsReasonOf(why: string): TsReason {
  const code = /^ts:([a-z-]+)$/.exec(why)?.[1];
  if (code && code in TS_REASONS) return code as TsReason;
  for (const [re, r] of RULES) if (re.test(why)) return r;
  return 'other';
}
/* what a player is told when no Rust room can take a game (the TypeScript Backup room that did is gone): plain, the reason in
   their words, never the room's or a server's name */
export function tsRefusal(r: TsReason): string {
  const why =
    r === 'gate' || r === 'refused-before' ? 'its map or settings use something the servers don\u2019t play yet'
    : r === 'place-kind' || r === 'place-line' ? 'the servers don\u2019t host this kind of game yet'
    : r === 'map-asked' || r === 'group-map' ? 'the servers don\u2019t play that map in this line yet'
    : null;
  /* (an outage, or every place busy: plain, no "yet") */
  if (!why) return 'No server could take this game right now. Try again in a minute.';
  return `This game can\u2019t be played on a server yet: ${why}.`;
}
/* a reason by its code, as the call sites that know it say it (no text to read) */
export const tsWhy = (r: TsReason) => `ts:${r}`;

const MIN = 60_000;
export class TsTally {
  readonly since: number;
  private total = new Map<TsReason, number>();
  private byRegion = new Map<TsReason, Map<string, number>>();
  /* minute buckets for the last hour: minute -> reason -> n */
  private mins = new Map<number, Map<TsReason, number>>();
  private heard = new Map<string, number>();
  private others: { t: number; text: string }[] = [];
  private logAt = new Map<string, { at: number; n: number }>();
  constructor(private now: () => number = Date.now, private log: (line: string) => void = (l) => console.log(l)) {
    this.since = now();
  }
  /* one join or room on the TypeScript room, by the note's text (or tsWhy(code)) */
  count(why: string, region: string): TsReason {
    const reason = tsReasonOf(why);
    const t = this.now();
    const reg = /^[a-z0-9-]{1,16}$/.test(region) ? region : '?';
    this.total.set(reason, (this.total.get(reason) ?? 0) + 1);
    const rm = this.byRegion.get(reason) ?? new Map<string, number>();
    rm.set(reg, (rm.get(reg) ?? 0) + 1);
    this.byRegion.set(reason, rm);
    const m = Math.floor(t / MIN);
    const b = this.mins.get(m) ?? new Map<TsReason, number>();
    b.set(reason, (b.get(reason) ?? 0) + 1);
    this.mins.set(m, b);
    for (const k of this.mins.keys()) if (k <= m - 60) this.mins.delete(k);
    if (reason === 'other') {
      this.others.unshift({ t, text: why.replace(/(wss?|https?):\/\/[^\s)]+/g, '<address>').slice(0, 160) });
      if (this.others.length > 8) this.others.length = 8;
    }
    /* (the log: at most a line a minute per reason and region, with the count since the last line) */
    const key = `${reason}:${reg}`;
    const l = this.logAt.get(key);
    if (!l || t - l.at >= MIN) {
      this.log(`ts room: ${reason} ${reg} n=${(l?.n ?? 0) + 1} total=${this.total.get(reason)}`);
      this.logAt.set(key, { at: t, n: 0 });
    } else l.n++;
    if (this.logAt.size > 400) this.logAt.clear();
    return reason;
  }
  /* a GameRoom room's report (World's single 'report' path with no server): distinct rooms in the last hour */
  heardRoom(id: string) {
    const t = this.now();
    if (!this.heard.has(id) && this.heard.size >= 5000) for (const [k, at] of this.heard) if (t - at > 60 * MIN) this.heard.delete(k);
    if (this.heard.size < 5000 || this.heard.has(id)) this.heard.set(id, t);
  }
  view(live?: TsTallyView['live']): TsTallyView {
    const t = this.now();
    const m = Math.floor(t / MIN);
    const hourOf = (r: TsReason) => {
      let n = 0;
      for (const [k, b] of this.mins) if (k > m - 60) n += b.get(r) ?? 0;
      return n;
    };
    const rows = TS_REASON_KEYS.filter((r) => this.total.has(r)).map((r) => ({ reason: r, label: TS_REASONS[r], hour: hourOf(r), total: this.total.get(r)!, regions: Object.fromEntries(this.byRegion.get(r) ?? []) }))
      .sort((a, b) => b.hour - a.hour || b.total - a.total);
    let heardHour = 0;
    for (const at of this.heard.values()) if (t - at <= 60 * MIN) heardHour++;
    return {
      since: this.since, rows, heardHour, ...(live ? { live } : {}), other: this.others.map((o) => ({ ...o })),
      total: rows.reduce((s, r) => s + r.total, 0), hour: rows.reduce((s, r) => s + r.hour, 0),
    };
  }
}
