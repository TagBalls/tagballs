import { api } from './api';
import { joinerSet } from './joiner';
import { keptPings } from './regionPing';
import { nearRegion } from './nearRegion';
import { cleanHostViews } from '../../shared/hostsView';
import type { Settings } from './settings';

export { type NearWait } from './nearWaitRule';
import { cleanWakes, nearWaitFor, wakeFor, type NearWait } from './nearWaitRule';

/* Play's check before a plain Find a game: null (join now) unless the waiting screen is due. Regions you ticked, or My
   region only, are your own choice: no screen. */
export async function nearWaitPlan(s: Pick<Settings, 'regions' | 'region' | 'regionHome'>): Promise<NearWait | null> {
  if (joinerSet(s).length || s.regionHome) return null;
  const pings = keptPings();
  if (!pings) return null;
  const [home, r] = await Promise.all([nearRegion(), api<{ hosts?: unknown; wake?: unknown }>('/hosts').catch(() => null)]);
  if (!r) return null;
  const plan = nearWaitFor({ home, hosts: cleanHostViews(r.hosts), wake: cleanWakes(r.wake), pings });
  if (!plan) return null;
  const w = await api<{ wake?: unknown }>('/wake', { method: 'POST' }).then((x) => wakeFor(x?.wake), () => null);
  return w ? { ...plan, eta: w.eta } : null;
}

export function watchNear(home: string, onUp: () => void, onEta: (eta: number) => void): () => void {
  let live = true;
  const look = () =>
    api<{ hosts?: unknown; wake?: unknown }>('/hosts')
      .then((r) => {
        if (!live) return;
        if (cleanHostViews(r.hosts).some((h) => h.region === home && h.up && !h.full)) return onUp();
        const w = cleanWakes(r.wake).find((x) => x.region === home);
        if (w) onEta(w.eta);
      })
      .catch(() => {});
  const t = setInterval(look, 5_000);
  return () => {
    live = false;
    clearInterval(t);
  };
}
