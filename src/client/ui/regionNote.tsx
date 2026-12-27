import { useEffect, useState, useSyncExternalStore } from 'react';
import { api, DISCORD_URL } from '../lib/api';
import { REGION_LABEL } from '../lib/settings';
import { cleanHostViews } from '../../shared/hostsView';
import { cleanWakes } from '../lib/nearWaitRule';
import { DEDICATED_CITY } from '../../shared/status';
import type { RegionWake } from '../../shared/regionWake';
import { t } from '../../i18n/t/game';
import { Link } from './bits';
import './regionNote.css';

/* regions with Dedicated servers, once per page load (null until known: no note flashes for one that has them) */
let known: Set<string> | null = null;
let wakes: RegionWake[] = [];
let asked: Promise<void> | null = null;
const subs = new Set<() => void>();
function ask() {
  asked ??= api<{ hosts?: unknown; wake?: unknown }>('/hosts')
    .then((r) => {
      known = new Set(cleanHostViews(r.hosts).map((h) => h.region));
      wakes = cleanWakes((r as { wake?: unknown }).wake);
    })
    .catch(() => {
      /* unknown: no note rather than a wrong one */
    })
    .finally(() => subs.forEach((f) => f()));
  return asked;
}
function useDedicatedRegions(): Set<string> | null {
  const v = useSyncExternalStore(
    (f) => {
      subs.add(f);
      return () => void subs.delete(f);
    },
    () => known,
  );
  useEffect(() => void ask(), []);
  return v;
}

const SUPPORT_TO = '/store?tab=plus';

const KEY = 'tb:regionNoteOff';
const closedNow = new Set<string>();
const closed = (r: string) => {
  if (closedNow.has(r)) return true;
  try {
    return (sessionStorage.getItem(KEY) ?? '').split(',').includes(r);
  } catch {
    return false;
  }
};
function close(r: string) {
  closedNow.add(r);
  try {
    sessionStorage.setItem(KEY, [...closedNow].join(','));
  } catch {
    /* storage off: this page only */
  }
}

export function RegionNote({ region, testid = 'region-note' }: { region: string | null | undefined; testid?: string }) {
  const dedicated = useDedicatedRegions();
  const [, bump] = useState(0);
  if (!region || !REGION_LABEL[region] || !dedicated || dedicated.has(region) || closed(region)) return null;
  const w = wakes.find((x) => x.region === region);
  if (w) {
    const city = DEDICATED_CITY[region] ?? REGION_LABEL[region];
    return (
      <p className="region-note" role="note" data-testid={testid} data-region={region} data-wake={w.booting ? 'booting' : w.starting ? 'on-demand' : 'off'}>
        <span>{w.booting ? t('game.regionNote.starting', { city, n: w.eta }) : w.starting ? t('game.regionNote.onDemand', { city, n: w.eta }) : t('game.regionNote.off', { city })}</span>
        <button type="button" className="region-note-x" aria-label={t('game.farSeat.close')} data-testid={`${testid}-close`} onClick={() => { close(region); bump((n) => n + 1); }}>×</button>
      </p>
    );
  }
  return (
    <p className="region-note" role="note" data-testid={testid} data-region={region}>
      <span>
        No Dedicated Server in {REGION_LABEL[region]} yet. Games here run on a Backup Server. Want one? Ask in{' '}
        <a href={DISCORD_URL} target="_blank" rel="noreferrer">Discord</a>.{' '}
        {/* the store's TagBalls Plus tab, in the app (a kept game stays) */}
        <Link to={SUPPORT_TO} data-testid={`${testid}-support`}>Support us</Link>.
      </span>
      <button type="button" className="region-note-x" aria-label="Close" data-testid={`${testid}-close`} onClick={() => { close(region); bump((n) => n + 1); }}>×</button>
    </p>
  );
}
