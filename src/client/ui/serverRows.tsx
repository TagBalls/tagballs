/* Every region and what it has, Dedicated server or backup servers, with the games on each (shared/hostsView.ts
   serverRows): the Games page above its region chips and the status page. Reads what the page already polls: the
   room boxes (lib/joiner.ts useHosts) and World's public games list (lib/pulse.ts 'rooms'). */
import { serverRows, type HostRegionView } from '../../shared/hostsView';
import { BACKUP_NOTE } from '../../shared/roomRuns';
import type { RegionWake } from '../../shared/regionWake';
import { t } from '../../i18n/t/game';

export const startingWords = (s: { eta: number; booting?: boolean }) => (s.booting ? t('game.serverRows.starting', { n: s.eta }) : t('game.serverRows.onDemand', { n: s.eta }));

export function ServerRows({ hosts, rooms, wake, testid }: { hosts: readonly HostRegionView[]; rooms: readonly { region: string; humans: number; runsOn?: string }[] | undefined; wake?: readonly RegionWake[]; testid: string }) {
  if (!rooms) return null;
  return (
    <ul className="server-rows" data-testid={testid}>
      {serverRows(hosts, rooms, wake).map((r) => (
        <li key={r.region} className={`server-row${r.up ? '' : ' down'}${r.starting ? ' starting' : ''}`} data-region={r.region} title={r.dedicated ? undefined : BACKUP_NOTE}>
          <span className="server-line">{r.line}{r.starting && <span className="server-starting" data-testid={`${testid}-starting-${r.region}`}> · {startingWords(r.starting)}</span>}</span>
          {r.backup && <span className="server-backup" title={BACKUP_NOTE}>{r.backup}</span>}
        </li>
      ))}
    </ul>
  );
}
