const REGIONS = ['wnam', 'enam', 'weur', 'apac', 'oc', 'sam'] as const;
const KEY = 'tb:regionPings';
const KEEP_MS = 24 * 3600_000;
type Kept = { at: number; ms: Record<string, number>; set?: string };
const SET = REGIONS.join();

export function keptPings(): Record<string, number> | null {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Kept | null;
    return v && v.set === SET && Date.now() - v.at < KEEP_MS && v.ms && Object.keys(v.ms).length ? v.ms : null;
  } catch {
    return null;
  }
}

async function once(region: string): Promise<number | null> {
  const t0 = performance.now();
  try {
    const r = await fetch(`/api/ping?region=${region}`, { cache: 'no-store' });
    return r.status === 204 ? performance.now() - t0 : null;
  } catch {
    return null;
  }
}

let running: Promise<Record<string, number> | null> | null = null;
/* measure now (each region at most 2.5 s), unless there are fresh numbers */
export function measurePings(force = false): Promise<Record<string, number> | null> {
  const have = force ? null : keptPings();
  if (have) return Promise.resolve(have);
  running ??= (async () => {
    const ms: Record<string, number> = {};
    await Promise.all(REGIONS.map(async (r) => {
      const deadline = new Promise<null>((res) => setTimeout(() => res(null), 2500));
      const a = await Promise.race([once(r), deadline]);
      const b = a === null ? null : await Promise.race([once(r), deadline]);
      const best = [a, b].filter((x): x is number => x !== null);
      if (best.length) ms[r] = Math.round(Math.min(...best));
    }));
    if (!Object.keys(ms).length) return null;
    try {
      localStorage.setItem(KEY, JSON.stringify({ at: Date.now(), ms, set: SET } satisfies Kept));
    } catch {
      /* this page still has them */
    }
    return ms;
  })().finally(() => {
    running = null;
  });
  return running;
}

/* for the join: "wnam.23-enam.61" (regions.ts parsePings) */
export const pingsParam = (ms: Record<string, number> | null) => (ms ? Object.entries(ms).map(([r, n]) => `${r}.${n}`).join('-') : '');
