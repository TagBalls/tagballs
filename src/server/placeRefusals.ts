import type { PlaceRefusalView } from '../shared/placeRefusals';
import { TS_REASONS, tsReasonOf } from './tsRoomTally';
import { isRegion } from './regions';

const PLACE_STEPS = {
  before: {
    'world-cap': 'World holds its most public rooms (MAX_ROOMS)',
  },
  dedicated: {
    off: 'no Dedicated rooms set (RUST_ROOMS)',
    kind: 'RUST_ROOMS kinds does not name this kind',
    'no-share': 'its line has no Dedicated share here',
    'no-server': 'no Dedicated server in the region',
    'share-skip': 'outside the share (the room id’s hash)',
    stale: 'health too old; no read since failed',
    slow: 'health too old; its last read ran out of time',
    down: 'health too old; its last read failed',
    feature: 'a feature or line missing, or another protocol',
    cap: 'full, finishing its games or its capacity gate',
    other: 'anything else',
  },
  node: {
    off: 'no Node box here',
    'rust-only': 'its boxes run Node off',
    none: 'no Node box could take it',
  },
  backup: Object.fromEntries(Object.entries(TS_REASONS).map(([k, v]) => [k, v])) as Record<keyof typeof TS_REASONS, string>,
  plan: {
    here: 'alone and due a game, still seated in a game elsewhere',
    capped: 'alone and due a game, held for a people game',
    other: 'alone and due a game, skipped by the rules',
  },
} as const;
type PlaceStep = keyof typeof PLACE_STEPS;
export type DedReason = keyof typeof PLACE_STEPS.dedicated;
export type NodeReason = keyof typeof PLACE_STEPS.node;
type PlanReason = keyof typeof PLACE_STEPS.plan;

/* a Dedicated refusal's note text (worker.ts rustNow, rustRooms.ts rustProcWhy and rustChoose, worldCapacity.ts) as a
   reason; first match wins */
const DED_RULES: [RegExp, DedReason][] = [
  [/RUST_ROOMS kinds does not name/, 'kind'],
  [/has no Rust share/, 'no-share'],
  [/no Rust process plays/, 'no-server'],
  [/not a Rust process|protocol|it plays [a-z0-9]+, not|does not say it plays|its build does not play|does not play custom|lack|records|rated|ranked|record games|rate games/, 'feature'],
  [/full|finishing its games|draining|kept for|capacity|weighted|brake|share|limit|TLS port/, 'cap'],
];
/* a region whose Dedicated processes are all past the line: the reason of its best one (stale over slow over down), so a
   pair's idle port, which never answers, does not make a live port that is only old read as down. latest: that
   process's latest read (HostPicker.list), absent when none was made */
const STALE_RANK = { stale: 0, slow: 1, down: 2 } as const;
type StaleReason = keyof typeof STALE_RANK;
export function staleWhy(was: DedReason | null, latest: { ok: boolean; err?: string } | undefined): DedReason {
  const r: StaleReason = !latest || latest.ok ? 'stale' : /^no answer in /.test(latest.err ?? '') ? 'slow' : 'down';
  return was && was in STALE_RANK && STALE_RANK[was as StaleReason] <= STALE_RANK[r] ? was : r;
}
export function dedReasonOf(why: string): DedReason {
  for (const [re, r] of DED_RULES) if (re.test(why)) return r;
  return 'other';
}

const MIN = 60_000;
const key = (s: PlaceStep, r: string) => `${s}:${r}`;
export class PlaceRefusals {
  readonly since: number;
  private total = new Map<string, number>();
  private byRegion = new Map<string, Map<string, number>>();
  private mins = new Map<number, Map<string, number>>();
  private failed = 0;
  private failedMins = new Map<number, number>();
  private last = new Map<string, { t: number; dedicated: string; node: string; backup: string }>();
  constructor(private now: () => number = Date.now) {
    this.since = now();
  }
  private reg(region: string): string {
    return isRegion(region) ? region : '?';
  }
  private add(step: PlaceStep, reason: string, reg: string, t: number) {
    const k = key(step, reason);
    this.total.set(k, (this.total.get(k) ?? 0) + 1);
    const rm = this.byRegion.get(k) ?? new Map<string, number>();
    rm.set(reg, (rm.get(reg) ?? 0) + 1);
    this.byRegion.set(k, rm);
    const m = Math.floor(t / MIN);
    const b = this.mins.get(m) ?? new Map<string, number>();
    b.set(k, (b.get(k) ?? 0) + 1);
    this.mins.set(m, b);
    for (const x of this.mins.keys()) if (x <= m - 60) this.mins.delete(x);
  }
  /* a fresh room none of the three tries took: each try's reason (backup: the Backup note's text, tsRoomTally.ts) */
  failedTry(region: string, ded: DedReason, node: NodeReason, backupWhy: string) {
    const t = this.now();
    const reg = this.reg(region);
    const bk = tsReasonOf(backupWhy);
    this.add('dedicated', ded, reg, t);
    this.add('node', node, reg, t);
    this.add('backup', bk, reg, t);
    this.failed++;
    const m = Math.floor(t / MIN);
    this.failedMins.set(m, (this.failedMins.get(m) ?? 0) + 1);
    for (const x of this.failedMins.keys()) if (x <= m - 60) this.failedMins.delete(x);
    this.last.set(reg, { t, dedicated: ded, node, backup: bk });
  }
  /* World at its room cap: no try was made */
  worldCap(region: string) {
    this.add('before', 'world-cap', this.reg(region), this.now());
  }
  /* the joiner's plan skipped a lone player due a game (waiting.ts joinerPass) */
  planSkip(region: string, why: PlanReason) {
    this.add('plan', why, this.reg(region), this.now());
  }
  view(): PlaceRefusalView {
    const m = Math.floor(this.now() / MIN);
    const hourOf = (k: string) => {
      let n = 0;
      for (const [x, b] of this.mins) if (x > m - 60) n += b.get(k) ?? 0;
      return n;
    };
    let failedHour = 0;
    for (const [x, n] of this.failedMins) if (x > m - 60) failedHour += n;
    const rows: PlaceRefusalView['rows'] = [];
    for (const step of Object.keys(PLACE_STEPS) as PlaceStep[])
      for (const [reason, label] of Object.entries(PLACE_STEPS[step])) {
        const k = key(step, reason);
        const total = this.total.get(k);
        if (total) rows.push({ step, reason, label, hour: hourOf(k), total, regions: Object.fromEntries(this.byRegion.get(k) ?? []) });
      }
    return {
      since: this.since, failed: this.failed, failedHour, rows,
      last: [...this.last].map(([region, l]) => ({ region, ...l })).sort((a, b) => b.t - a.t),
    };
  }
}
