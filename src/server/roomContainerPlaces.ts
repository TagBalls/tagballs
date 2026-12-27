/* Where Backup rooms on the Rust room in Cloudflare Containers run and how big: the places, the game region each takes, and the RUST_BACKUP / RUST_BACKUP_SIZE /
   RUST_BACKUP_WARM variables read. No runtime imports, so tests run it in Node (scripts/room-containers-test.ts). */

const CONTAINER_IDS = ['us-west', 'us-east', 'us-central', 'europe', 'oceania', 'asia', 'south-am'] as const;
export type ContainerId = (typeof CONTAINER_IDS)[number];

/* where each runs (its object's location hint; the container starts on or near its object's machine, best effort) and
   the game region (regions.ts) whose Backup rooms it takes. Cloudflare has no central US hint and the game no central
   region, so us-central takes enam's rooms like us-east: turn on one of them (both on: us-east). South America's place
   (south-am) takes sam's rooms under their own region (names, tickets and the Games list say South America) but runs
   on the enam hint: Cloudflare puts an object hinted sam in eastern North America anyway, which is where sam's
   TypeScript Backup rooms run today, so it moves them to the Rust room without moving them farther. asia (apac) is the
   newest hint and unproven: check where its container really runs first. */
export const PLACE: Record<ContainerId, { hint: 'wnam' | 'enam' | 'weur' | 'oc' | 'apac'; region: string }> = {
  'us-west': { hint: 'wnam', region: 'wnam' },
  'us-east': { hint: 'enam', region: 'enam' },
  'us-central': { hint: 'enam', region: 'enam' },
  europe: { hint: 'weur', region: 'weur' },
  oceania: { hint: 'oc', region: 'oc' },
  asia: { hint: 'apac', region: 'apac' },
  'south-am': { hint: 'enam', region: 'sam' },
};
export const isId = (s: string | null | undefined): s is ContainerId => !!s && (CONTAINER_IDS as readonly string[]).includes(s);

/* RUST_BACKUP ("us-west,europe") to {region: id} */
export function roomContainers(raw: string | undefined): Record<string, ContainerId> {
  const on = new Set((raw ?? '').split(',').map((s) => s.trim()));
  const out: Record<string, ContainerId> = {};
  for (const id of CONTAINER_IDS) if (on.has(id) && !out[PLACE[id].region]) out[PLACE[id].region] = id;
  return out;
}
/* RUST_BACKUP_WARM: places kept running when idle; none unless set (a place costs only while it runs) */
export const isWarm = (raw: string | undefined, id: string) => (raw ?? '').split(',').map((s) => s.trim()).includes(id);

type Size = 'lite' | 'standard-1' | 'standard-2' | 'standard-3' | 'standard-4' | { vcpu: number; memoryMib: number; diskMb: number };
const NAMED = new Set(['lite', 'standard-1', 'standard-2', 'standard-3', 'standard-4']);
const BASIC = { vcpu: 0.25, memoryMib: 1024, diskMb: 4000 };
/* the default: basic. The Rust room steps a game in a few microseconds and a process holds its rooms in tens of MB, so
   five lines' processes fit with room to spare; memory is billed on the size, CPU on use */
const DEFAULT_SIZE: Size = BASIC;
function toSize(s: string): Size | null {
  if (NAMED.has(s)) return s as Size;
  if (s === 'basic') return BASIC;
  const m = /^(\d*\.?\d+)\/(\d+)\/(\d+)$/.exec(s);
  return m ? { vcpu: Number(m[1]), memoryMib: Number(m[2]), diskMb: Number(m[3]) } : null;
}
/* RUST_BACKUP_SIZE for one place: "standard-1" for all, "us-west=standard-2" for one, both comma separated; basic
   unless set */
export function sizeFor(raw: string | undefined, id: string): Size {
  let all: Size | null = null, mine: Size | null = null;
  for (const part of (raw ?? '').split(',').map((s) => s.trim()).filter(Boolean)) {
    const [k, v] = part.includes('=') ? part.split('=').map((s) => s.trim()) : ['', part];
    if (!k) all = toSize(v) ?? all;
    else if (k === id) mine = toSize(v) ?? mine;
  }
  return mine ?? all ?? DEFAULT_SIZE;
}
