/* Which game server you're on, and a nudge to a nearer one: the region next to the ping meter, and on the Esc
   scoreboard "Far server" when ping is high and another region is nearer (FarServer). The nearest region comes from
   the Worker (/api/near, from where Cloudflare sees you). */
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { REGION_LABEL, setSettings, useSettings, type Netcode, type Settings } from '../lib/settings';
import { ADAPTIVE } from '../../shared/adaptiveLive';
import { CONN_CHOICE } from '../../shared/connChoiceLive';
import { choiceFor } from '../lib/netPath';
import type { GameClient } from '../game/client';
import { TEAM_SPEC } from '../../shared/constants';
import { LIGHT_NET_ON } from '../../shared/lightNetLive';
import { keptPings, measurePings } from '../lib/regionPing';
import { joinerSet } from '../lib/joiner';
import { JoinerSheet } from './joinerSheet';
import { Link } from './bits';
import { PlusMark } from './storebits';
import { askLookPanel } from '../lib/cornerPanel';
import { lookButtonShown } from '../lib/lookButton';
import { JOINER2_ON, JOINER_ON } from '../../shared/joinerLive';
import { onPlayPage } from '../lib/playLine';
import { isTouch } from '../lib/device';
import { IconGlobe } from './icons';
import './serverNear.css';
import { homeName, useNear, useNearRegion } from '../lib/nearRegion';
import { waitFirst, type WaitPick } from '../lib/waitPlan';

/* the chip's While you wait word, when the order isn't the default one (lib/waitPlan.ts) */
const CHIP_WAIT: Record<WaitPick, string> = { watch: 'Spectate', mini: 'Mini-game', bots: 'Bots' };

export const regionName = (r: string) => REGION_LABEL[r] ?? (r === 'local' ? 'Local' : r);
/* a region's short name, for the in-game corner when its row is out of room (ui/readoutFit.ts); the full name is in
   the readout's tooltip */
const REGION_SHORT: Record<string, string> = { wnam: 'USW', enam: 'USE', weur: 'EU', oc: 'OCE', apac: 'APAC', sam: 'SA' };
export const regionShort = (r: string) => REGION_SHORT[r] ?? regionName(r);

/* the same steps as the ping meter's colors */
const pingLevel = (ms: number) => (ms < 80 ? 'good' : ms < 160 ? 'ok' : 'bad');

/* a far server: ping this high (ms, the median of the last few) with a nearer region to go to */
const FAR_PING_MS = 60;

/* your own region (lib/nearRegion.ts: one ask a page load, and how My region only names it) */
export { useNearRegion } from '../lib/nearRegion';

const median = (xs: number[]) => {
  const s = xs.filter((v) => v > 0).sort((a, b) => a - b);
  return s.length ? s[Math.floor(s.length / 2)] : 0;
};

/* The nearer region to offer, or null: only in a public game (leaving a custom game would leave your friends) */
function fartherThan(client: GameClient, near: string | null): string | null {
  const here = client.room?.region;
  if (!near || !here || !REGION_LABEL[here] || here === near || client.room?.private) return null;
  return median(client.pingHistory.slice(-8)) >= FAR_PING_MS ? near : null;
}

export function NetcodeRow({ s, className = 'range region-row', tip }: { s: Settings; className?: string; tip?: string }) {
  return (
    <label className={tip ? `${className} has-tip tip-lines` : className} data-tip={tip}>
      <span>Netcode</span>
      <select value={s.netcode} onChange={(e) => { const v = e.target.value as Netcode; setSettings({ netcode: v, prediction: v !== 'off' }); }} aria-label="Netcode">
        <option value="auto">Automatic (Classic, Light if your computer lags)</option>
        <option value="classicgame">Classic (input delay, smoothest)</option>
        <option value="classic">Instant (no delay, can snap)</option>
        {LIGHT_NET_ON ? <option value="off">Light (for slow computers, a ping late)</option> : <option value="off">Off (the server's view, a ping late)</option>}
      </select>
      {className.includes('range') && <b />}
    </label>
  );
}

/* Settings, Network: which transport games use (lib/netPath.ts). WebTransport always is Plus only (page-side): for
   anyone else it is a choice they can see but not pick, with the Plus mark beside the row leading to Plus; a stored one
   from a lapsed membership shows and plays as Automatic. */
export function ConnectionRow({ s, plus, tip }: { s: Settings; plus: boolean; tip?: string }) {
  /* (the choice of two, shared/connChoiceLive.ts: where games start; a game in play is moved from its own connection
     details, ui/netServer.tsx. The Plus mark only where starting on WebTransport is a Plus benefit) */
  if (CONN_CHOICE && !ADAPTIVE) {
    const locked = false;
    return (
      <label className={`range region-row${tip ? ' has-tip tip-lines' : ''}`} data-tip={tip} data-testid="set-connection">
        <span>Connection</span>
        <select value={choiceFor(s.transport, plus)} onChange={(e) => setSettings({ transport: e.target.value as 'ws' | 'wt' })} aria-label="Connection">
          <option value="ws">WebSocket</option>
          <option value="wt" disabled={false}>{'WebTransport'}</option>
        </select>
        <b></b>
      </label>
    );
  }
  const v = s.transport === 'wt' && !plus ? 'auto' : s.transport ?? 'auto';
  return (
    <label className={`range region-row${tip ? ' has-tip tip-lines' : ''}`} data-tip={tip} data-testid="set-connection">
      <span>Connection</span>
      <select value={v} onChange={(e) => setSettings({ transport: e.target.value as 'auto' | 'ws' | 'wt' })} aria-label="Connection">
        <option value="auto">Automatic</option>
        <option value="ws">WebSocket</option>
        <option value="wt" disabled={!plus}>{plus ? 'WebTransport always' : 'WebTransport always (Plus)'}</option>
      </select>
      <b>{!plus && <Link to="/learn" data-testid="connection-plus"><PlusMark title="Comes with TagBalls Plus" label="Plus" /></Link>}</b>
    </label>
  );
}

/* where a Joiner settings sheet opens beside an element: centered on it, below it or over it, whichever side has more
   room (it scrolls inside when even that's short) */
function sheetAt(el: Element | null) {
  const r = el?.getBoundingClientRect();
  if (!r) return null;
  /* (the sheet's own width, joinerSheet.css .joiner: 380 px, the window less 24 on a narrow one) */
  const w = Math.min(380, innerWidth - 24), left = Math.max(12, Math.min(innerWidth - w - 12, r.left + r.width / 2 - w / 2));
  const below = innerHeight - r.bottom - 12, above = r.top - 12;
  return below >= 420 || below >= above ? { left, top: r.bottom + 6, maxHeight: below } : { left, bottom: innerHeight - r.top + 6, maxHeight: above };
}

/* whether this game's region was picked when it was joined (game/joinUrl.ts): a fixed Server or the one-off ?region= (Play
   nearer) as region=, or among the regions ticked in Joiner settings as regions=; Automatic and My region only send
   neither */
function pickedHere(joinUrl: string | null, here: string | undefined): boolean {
  if (!joinUrl || !here) return false;
  try {
    const q = new URL(joinUrl).searchParams;
    return q.get('region') === here || (q.get('regions') ?? '').split(',').includes(here);
  } catch {
    return false;
  }
}

export function FarServer({ client }: { client: GameClient }) {
  const near = useNearRegion();
  const here = client.room?.region;
  const better = fartherThan(client, near);
  /* playing: a second press, like the Leave button (the router keeps /play mounted when only ?region= changes, so
     this is a fresh page load) */
  const [armed, setArmed] = useState(false);
  useEffect(() => {
    if (!armed) return;
    const t = setTimeout(() => setArmed(false), 3000);
    return () => clearTimeout(t);
  }, [armed]);
  /* Other servers: Joiner settings over the scoreboard */
  const [open, setOpen] = useState(false);
  const [pings, setPings] = useState(keptPings);
  const box = useRef<HTMLSpanElement>(null);
  const [at, setAt] = useState<ReturnType<typeof sheetAt>>(null);
  useEffect(() => {
    if (!open) return;
    setAt(sheetAt(box.current));
    void measurePings().then((m) => m && setPings(m));
    const out = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node) && !(e.target as Element)?.closest?.('.joiner')) setOpen(false); };
    addEventListener('pointerdown', out);
    return () => removeEventListener('pointerdown', out);
  }, [open]);
  if (!here || !better || pickedHere(client.joinUrl, here)) return null;
  const ph = client.state.phase;
  const seated = !!client.me && client.me.team !== TEAM_SPEC && !client.end && (ph === 'countdown' || ph === 'playing' || ph === 'overtime');
  const go = (r: string) => (seated && !armed ? setArmed(true) : location.assign(`/play?region=${r}`));
  return (
    <span className="gm-net-far" data-testid="gm-net-far" ref={box}>
      <span>Far server.</span>
      <button className="btn sm primary" onClick={() => go(better)}>{armed ? 'Leave this game?' : `Play nearer: ${regionName(better)}`}</button>
      <button type="button" className="btn sm ghost" data-testid="gm-net-far-other" aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen((v) => !v)}>Other servers</button>
      {open && at && createPortal(<JoinerSheet pings={pings} at={at} onClose={() => setOpen(false)} testid="gm-net-far-sheet" />, document.body)}
    </span>
  );
}

export function RegionChip({ testid = 'region-chip' }: { testid?: string }) {
  const s = useSettings();
  /* (the looking circle is there: its panel is where Joiner settings live, ui/lookDock.tsx; not on the Play page under
     the Casual joiner, where the circle draws nothing: this chip's own Joiner settings there, as with the joiner off) */
  const home = !(JOINER2_ON && onPlayPage()) && lookButtonShown({ joinerOn: JOINER_ON, touch: isTouch(), active: false });
  const [open, setOpen] = useState(false);
  const [pings, setPings] = useState(keptPings);
  /* (your own region, for My region only's name: "My region (US West)", "(finding…)" while asked) */
  const nearSt = useNear();
  const near = nearSt.region;
  const box = useRef<HTMLDivElement>(null);
  /* (drawn on top of the page, fixed under the chip, or over it when there's no room below) */
  const [at, setAt] = useState<{ left: number; top?: number; bottom?: number; maxHeight: number } | null>(null);
  useEffect(() => {
    if (!open) return;
    const r = box.current?.getBoundingClientRect();
    if (r) {
      const w = Math.min(380, innerWidth - 24), left = Math.max(12, Math.min(innerWidth - w - 12, r.left + r.width / 2 - w / 2));
      /* (the side with more room; it scrolls inside when even that's short) */
      const below = innerHeight - r.bottom - 12, above = r.top - 12;
      setAt(below >= 420 || below >= above ? { left, top: r.bottom + 6, maxHeight: below } : { left, bottom: innerHeight - r.top + 6, maxHeight: above });
    }
    void measurePings().then((m) => m && setPings(m));
    const out = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node) && !(e.target as Element)?.closest?.('.joiner')) setOpen(false); };
    addEventListener('pointerdown', out);
    return () => removeEventListener('pointerdown', out);
  }, [open]);
  const set = joinerSet(s);
  const vals = pings ? (set.length ? set.map((r) => pings[r]).filter((v): v is number => v !== undefined) : Object.values(pings)) : [];
  const ms = vals.length ? Math.min(...vals) : null;
  const label = !set.length && s.regionHome ? homeName(near, nearSt.done, true) : !set.length ? 'All regions' : set.length === 1 ? REGION_LABEL[set[0]] : `${REGION_LABEL[set[0]]} +${set.length - 1}`;
  return (
    <div className="region-chip" ref={box} data-testid={testid}>
      <button type="button" className={`btn sm region-chip-btn${open ? ' on' : ''}`} aria-haspopup="dialog" aria-expanded={home ? undefined : open} aria-label="Joiner settings" title="Joiner settings" data-opens={home ? 'look' : 'sheet'} onClick={() => {
        if (!home) return setOpen((v) => !v);
        void measurePings();
        askLookPanel(location.pathname);
      }}>
        <IconGlobe size={14} />
        <span data-testid={`${testid}-label`}>{label}</span>
        {ms !== null && <span className={`region-chip-ms ${pingLevel(ms)}`}>{ms} ms</span>}
        {/* (the first thing While you wait tries, when it isn't the default's: a mini-game switched on after it changes nothing here) */}
        {waitFirst(s) !== waitFirst({}) && <span className="region-chip-wait" title="While you wait">{CHIP_WAIT[waitFirst(s)]}</span>}
      </button>
      {open && at && createPortal(<JoinerSheet pings={pings} near={near} at={at} onClose={() => setOpen(false)} testid={`${testid}-sheet`} />, document.body)}
    </div>
  );
}
