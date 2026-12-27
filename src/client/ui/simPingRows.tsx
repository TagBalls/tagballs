/* Settings > Network > More network: Add ping, Jitter and Loss (game/simLink.ts). This tab only, never saved; greyed
   out, with the reason, while a game that is not on its list is up (Quick Play, Ranked, a join by code, a timed run). */
import { useSyncExternalStore } from 'react';
import { JITTER_STEPS, LOSS_STEPS, PING_STEPS, SIM, SIM_BLOCKED, SIM_OFF, type SimCfg } from '../game/simLink';
import { getSettings, useSettings } from '../lib/settings';
import { testLinkFor } from '../lib/playLink';
import { CopyLinkButton } from './playLinkLine';

const sub = (fn: () => void) => SIM.subscribe(fn);
const snap = () => SIM.cfg;
const blockedNow = () => SIM.blocked;

/* a choice that came from the URL (?ping=250) shows as itself */
const steps = (list: readonly number[], v: number) => (list.includes(v) ? list : [...list, v].sort((a, b) => a - b));

export function SimPingRows() {
  const cfg = useSyncExternalStore(sub, snap);
  const blocked = useSyncExternalStore(sub, blockedNow);
  /* (the test link follows the network settings as they change) */
  useSettings();
  const row = (key: keyof SimCfg, label: string, list: readonly number[], unit: string, tip: string) => (
    <label className="range region-row has-tip" data-tip={tip}>
      <span>{label}</span>
      <select value={cfg[key]} disabled={blocked} data-testid={`set-sim-${key}`} onChange={(e) => SIM.set({ [key]: Number(e.target.value) })}>
        {steps(list, cfg[key]).map((v) => <option key={v} value={v}>{v ? `${v}${unit}` : 'Off'}</option>)}
      </select>
      <b data-testid={key === 'ping' ? 'set-sim-why' : undefined}>{blocked && key === 'ping' ? SIM_BLOCKED : ''}</b>
    </label>
  );
  return (
    <section className="panel set-card" data-testid="set-sim">
      <div className="set-head sim-head">
        <h2>Test a slow link</h2>
        <span className="set-head-acts">
          {/* (a play link with your network settings and this Add ping, for a tester: lib/playLink.ts) */}
          <CopyLinkButton link={() => testLinkFor(getSettings(), SIM.cfg)} label="Copy test link" testid="set-copy-test-link" />
          <button className="btn ghost sm" disabled={!SIM.active || blocked} onClick={() => SIM.set(SIM_OFF)}>
            Reset to default
          </button>
        </span>
      </div>
      {row('ping', 'Add ping', PING_STEPS, ' ms', 'Extra round trip on this tab, both ways, to feel a far server. Off on reload.')}
      {row('jitter', 'Jitter', JITTER_STEPS, ' ms', 'A random extra wait on each message.')}
      {row('loss', 'Loss', LOSS_STEPS, '%', 'Lost snapshots. On WebSocket, a short stall instead.')}
    </section>
  );
}
