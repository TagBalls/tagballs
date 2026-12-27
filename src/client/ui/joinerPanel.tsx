import { usePulse } from '../lib/pulse';
import { REGION_LABEL, setSettings, useSettings } from '../lib/settings';
import { joinerPatch, joinerSet, tickRegion } from '../lib/joiner';
import { playBotsNow, useWaitLine } from '../lib/waitLine';
import { ALONE_LINE, gameByOf } from '../lib/joinerCard';
import { serverNow } from '../lib/serverClock';
import { capLine, lookClock, useElapsed } from '../lib/lookAlive';
import type { WaitView } from '../../shared/waiting';

const JOINER_REGIONS = Object.keys(REGION_LABEL);

/* each region's numbers from World's public view (lib/pulse 'wait'), else this tab's own poll */
function joinerRows(v: Pick<WaitView, 'looking' | 'rs' | 'jn'> | null | undefined): { region: string; line: number; ranked: number; playing: number }[] {
  const by = v?.looking?.by ?? {};
  return JOINER_REGIONS.map((r) => ({ region: r, line: Math.max(0, by[r] ?? 0), ranked: Math.max(0, v?.rs?.[r]?.n ?? 0), playing: Math.max(0, v?.jn?.playing?.[r] ?? 0) }));
}
/* nobody but (maybe) you, anywhere */
const onlyYou = (rows: { line: number; ranked: number; playing: number }[], me: boolean) => rows.reduce((n, r) => n + r.line + r.ranked + r.playing, 0) <= (me ? 1 : 0);

/* Casual's line at the top of the sheet */
export function CasualTop({ onPlay, onLeave }: { onPlay: () => void; onLeave: () => void }) {
  const w = useWaitLine();
  const looking = w.want && w.look;
  const you = w.view?.you;
  const elapsed = useElapsed(you?.since, looking);
  const g = gameByOf(you, serverNow());
  /* (held for a game with people after two with bots: when, and bots now if you'd rather) */
  const cap = looking && !w.lost ? capLine(you?.cap) : null;
  return (
    <section className="ld-top" aria-label="Casual" data-testid="joiner-casual">
      <div>
        <b data-testid="look-count">
          Casual
          {looking && (
            <span className="ld-time" data-testid="look-time">
              {' '}
              {w.lost ? 'Reconnecting…' : cap ?? `${lookClock(elapsed)}${g.by !== null ? ` · game by ${lookClock(g.by)}` : ''}${g.why ? ` · ${g.why}` : ''}`}
            </span>
          )}
        </b>
      </div>
      {cap && <button className="btn sm" data-testid="look-bots" onClick={() => void playBotsNow()}>Play with bots</button>}
      {looking ? (
        <button className="btn primary sm" data-testid="look-stop" onClick={onLeave}>Leave</button>
      ) : (
        <button className="btn primary sm" data-testid="look-start" onClick={onPlay}>Play</button>
      )}
    </section>
  );
}

/* the region rows: a tick keeps games to the regions ticked (never widened); Automatic widens after 10 s and 20 s */
export function JoinerRegions({ testid, pings }: { testid: string; pings: Record<string, number> | null }) {
  const s = useSettings();
  const w = useWaitLine();
  const pulse = usePulse<WaitView>('wait');
  const rows = joinerRows(pulse ?? w.view);
  const set = joinerSet(s);
  const auto = !set.length && !s.regionHome;
  const alone = onlyYou(rows, w.want && w.look);
  return (
    <section className="joiner-sec" aria-label="Regions" data-testid={`${testid}-j2`}>
      <div className="joiner-row joiner-j2-head" aria-hidden>
        <span className="joiner-name">Region</span>
        <span className="joiner-j2-n">In line</span>
        <span className="joiner-j2-n">Ranked</span>
        <span className="joiner-j2-n">Playing</span>
        <span className="joiner-ms">Ping</span>
      </div>
      <label className="joiner-row">
        <input type="checkbox" checked={auto} data-region="auto" onChange={() => setSettings(joinerPatch([]))} />
        <span className="joiner-name" data-testid={`${testid}-all`}>Automatic</span>
      </label>
      {rows.map((r) => (
        <label key={r.region} className="joiner-row" data-testid={`${testid}-row-${r.region}`}>
          <input type="checkbox" checked={set.includes(r.region)} data-region={r.region} onChange={() => setSettings(joinerPatch(tickRegion(set, r.region)))} />
          <span className="joiner-name">{REGION_LABEL[r.region] ?? r.region}</span>
          <span className="joiner-j2-n" data-testid={`${testid}-line-${r.region}`}>{r.line}</span>
          <span className="joiner-j2-n" data-testid={`${testid}-ranked-${r.region}`}>{r.ranked}</span>
          <span className="joiner-j2-n" data-testid={`${testid}-playing-${r.region}`}>{r.playing}</span>
          <span className="joiner-ms">{pings?.[r.region] !== undefined ? `${pings[r.region]} ms` : ''}</span>
        </label>
      ))}
      {alone && <p className="joiner-muted" data-testid={`${testid}-alone`}>{ALONE_LINE}</p>}
    </section>
  );
}
