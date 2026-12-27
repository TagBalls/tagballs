/* The editor's side of the hazards pack (shared/traps.ts) and tracks (shared/movers.ts): the settings of a hazard
 tile (MapDef.traps by "x,y") or a hazard object (its params, the same names), turning lasers and crushers, and the
 settings block both the tile inspector and the free objects panel show. Only values that differ from the game's
 defaults (TRAP_DEFAULTS) are saved, so maps stay small. */
import { CRUMBLE_CHAR, CRUSHER_CHAR, LASER_CHAR, SAW_CHAR, TRAP_CHAR, TRAP_DEFAULTS, type LaserMode, type TrapMode, type TrapOpt } from '../../shared/traps';
import type { Track } from '../../shared/movers';
import type { MapDef } from '../../shared/map';
import { SHOCK_TILE } from '../../shared/constants';
import { SPIKE_SWITCH_LIVE } from '../../shared/spikeSwitchLive';
import { SPIKE_B, SPIKE_DEFAULTS, SPIKE_G, SPIKE_Y, SW_FLOOR, SW_PRESS, SW_TIMER, YELLOW_DEFAULTS } from '../../shared/spikeBlocks';
import { NumField, Row, Seg } from './inspector';
import { t as te } from '../../i18n/t/editor';

export type TrapKind = 'laser' | 'trap' | 'saw' | 'crusher' | 'crumble' | 'platform' | 'mfloor' | 'sblock' | 'swfloor' | 'swpress' | 'swtimer' | 'shock';
export const TRAP_KIND_OF: Record<string, TrapKind> = {
  [LASER_CHAR]: 'laser', [TRAP_CHAR]: 'trap', [SAW_CHAR]: 'saw', [CRUSHER_CHAR]: 'crusher', [CRUMBLE_CHAR]: 'crumble', [SHOCK_TILE]: 'shock',
  /* spike blocks and switches (shared/spikeBlocks.ts) */
  ...(SPIKE_SWITCH_LIVE ? { [SPIKE_Y]: 'sblock', [SPIKE_B]: 'sblock', [SPIKE_G]: 'sblock', [SW_FLOOR]: 'swfloor', [SW_PRESS]: 'swpress', [SW_TIMER]: 'swtimer' } as Record<string, TrapKind> : {}),
};
/* tiles that face somewhere (dir, eighths of a turn from → clockwise): lasers any of eight ways, crushers four */
const TRAP_DIR_DEFAULT: Record<string, number> = { [LASER_CHAR]: 0, [CRUSHER_CHAR]: 2 };
export const trapDirStep = (ch: string) => (ch === CRUSHER_CHAR ? 2 : 1);
const ARROWS = ['→', '↘', '↓', '↙', '←', '↖', '↑', '↗'];

/* a hazard tile's settings (the defaults for what isn't set) */
export const trapOptAt = (def: MapDef, x: number, y: number): TrapOpt => def.traps?.[`${x},${y}`] ?? {};
/* Sets (or clears, with undefined) some of a hazard tile's settings on every one of `cells`. */
export function setTrapOpt(def: MapDef, cells: [number, number][], patch: Partial<TrapOpt>): MapDef {
  const all: Record<string, TrapOpt> = { ...(def.traps ?? {}) };
  for (const [x, y] of cells) {
    const k = `${x},${y}`;
    const o: Record<string, unknown> = { ...(all[k] ?? {}), ...patch };
    for (const f of Object.keys(o)) if (o[f] === undefined) delete o[f];
    if (Object.keys(o).length) all[k] = o as TrapOpt;
    else delete all[k];
  }
  return { ...def, traps: Object.keys(all).length ? all : undefined };
}
/* A second click on a laser or crusher turns it (a laser an eighth of a turn, a crusher a quarter). Null otherwise. */
export function cycleTrapDir(def: MapDef, x: number, y: number, back = false): MapDef | null {
  const ch = def.tiles[y]?.[x];
  if (ch === undefined || TRAP_DIR_DEFAULT[ch] === undefined) return null;
  const d0 = trapOptAt(def, x, y).dir ?? TRAP_DIR_DEFAULT[ch];
  const step = trapDirStep(ch) * (back ? -1 : 1);
  const d = (((d0 + step) % 8) + 8) % 8;
  return setTrapOpt(def, [[x, y]], { dir: d === TRAP_DIR_DEFAULT[ch] ? undefined : d });
}

/* the timing rows' hover tips, by label */
const SEC_TIPS: Record<string, string> = {
  On: 'On: seconds the beam is on each cycle',
  Off: 'Off: seconds the beam is off each cycle',
  Phase: 'Phase: seconds into its cycle it starts, so pieces side by side can take turns',
  Flicker: 'Flicker: seconds the beam flickers as a warning before it comes on',
  Up: 'Up: seconds the spikes stay up',
  Out: 'Out: seconds the spikes stay out each turn',
  In: 'In: seconds they stay in each turn, the flicker included',
  Down: 'Down: seconds the spikes stay down',
  Warning: 'Warning: seconds the spikes peek out before they come up',
  Delay: 'Delay: seconds after a ball steps on it before the spikes come up',
  Rest: 'Rest: seconds the crusher waits pulled back',
  Slam: 'Slam: seconds it takes to slam out',
  Hold: 'Hold: seconds it stays out',
  Back: 'Back: seconds it takes to pull back',
  'Cracks for': 'Cracks for: seconds it cracks after a ball touches it, before it breaks',
  'Broken for': 'Broken for: seconds it stays broken',
  'Regrows in': 'Regrows in: seconds it takes to grow back',
  Blue: 'Blue: seconds blue stays out each turn',
  Green: 'Green: seconds green stays out each turn',
  Start: 'Start: seconds into its turns it starts, so it lines up with other timed pieces',
  Shocks: 'Shocks: seconds it stays on each cycle',
  Rests: 'Rests: seconds it stays off each cycle, its charge-up included',
  'Charge-up': 'Charge-up: seconds it lights up as a warning before each shock',
};
const LASER_MODES: Record<string, string> = {
  on: 'Always on: the beam never stops',
  timed: 'Timed: on and off on a clock',
  wired: 'Wired: a linked button turns it off, or on',
  spin: 'Spinning: the beam turns round its tile',
  switch: 'Switch: on while its color, blue or green, is out',
};
const YELLOW_MODES: Record<string, string> = {
  on: 'Always out: the spikes never go in',
  timed: 'Timed: out and in on a clock',
  wired: 'Wired: a linked button pulls them in, or brings them out',
};
const PRESS_MODES: Record<string, string> = {
  jump: 'Jump: jump into it, or hit it from below on gravity maps',
  hit: 'Hard hit: roll or jump into it fast, from any side',
};
/* a timed block's turn as a bar (out, in, flicker) with a marker going round it at the game's pace */
function CycleBar({ on, off, warn, phase }: { on: number; off: number; warn: number; phase: number }) {
  const cyc = on + off, w = Math.min(warn, off), pc = (v: number) => `${(100 * v) / cyc}%`;
  return (
    <div className="tbe-cycle" data-testid="sblock-cycle" aria-hidden>
      <i style={{ width: pc(on), background: 'var(--red-ink)' }} />
      <i style={{ width: pc(off - w), background: 'var(--line2)' }} />
      <i style={{ width: pc(w), background: 'var(--yellow)' }} />
      <b style={{ animationDuration: `${cyc}s`, animationDelay: `${-(((phase % cyc) + cyc) % cyc)}s` }} />
    </div>
  );
}
const SPIKE_MODES: Record<string, string> = {
  timed: 'Timed: up and down on a clock',
  triggered: 'Stepped on: the spikes come up a moment after a ball rolls on',
  wired: 'Wired: a linked button lowers or raises them',
  switch: 'Switch: up while its color, blue or green, is out',
};
/* a value, or undefined when it's the default (so it isn't saved) */
const nd = <T,>(v: T | null | undefined, d: T): T | undefined => (v === null || v === undefined || v === d ? undefined : v);

/* The settings of one hazard. `tile`: a hazard tile (it has a way of its own to face); otherwise an object (its angle
   is the object's). onSet gets the fields to change, undefined clearing one. */
export function TrapFields({ kind, o, tile, tracks, onSet, onTrack, gravity, teams4 }: {
  kind: TrapKind;
  o: TrapOpt;
  tile?: string;
  tracks: Track[];
  onSet(patch: Partial<TrapOpt>): void;
  /* ask the editor to pick a track on the map, or draw a new one, for this hazard */
  onTrack?(mode: 'pick' | 'draw'): void;
  gravity?: boolean;
  /* a 4-team map: team lasers can be green or gold too */
  teams4?: boolean;
}) {
  /* which spike color a piece on the switch follows */
  const follows = (
    <Row label="Follows" tip="Follows: the spike color it goes with. A switch swaps blue and green.">
      <Seg value={String(o.col ?? 1)} opts={[['1', 'Blue'], ['2', 'Green']]} onPick={(v) => onSet({ col: v === '2' ? 2 : undefined })} />
    </Row>
  );
  const sec = (label: string, k: 'on' | 'off' | 'phase' | 'warn' | 'slam' | 'back' | 'regrow', dflt: number, max = 30) => (
    <Row label={label} tip={SEC_TIPS[label]}>
      <NumField value={typeof o[k] === 'number' && (o[k] as number) >= 0 ? (o[k] as number) : null} placeholder={String(dflt)} min={0} max={max} step={0.05} suffix="s" onSet={(v) => onSet({ [k]: nd(v, dflt) })} />
    </Row>
  );
  const faces = tile && TRAP_DIR_DEFAULT[tile] !== undefined && (
    <Row label="Faces" tip={tile === CRUSHER_CHAR ? 'Faces: which way the crusher slams' : 'Faces: which way the beam points'}>
      <Seg
        value={String(o.dir ?? TRAP_DIR_DEFAULT[tile])}
        opts={ARROWS.map((a, i) => [String(i), a] as [string, string]).filter(([i]) => Number(i) % trapDirStep(tile) === 0)}
        onPick={(v) => onSet({ dir: nd(Number(v), TRAP_DIR_DEFAULT[tile]) })}
      />
    </Row>
  );
  /* a tile's inspector already names it in its title, so only objects (the Free objects panel) get a heading */
  const head = (t: string) => (tile ? null : <h4>{t}</h4>);
  const ride = (kind === 'saw' || !tile) && (
    <TrackPick tracks={tracks} o={o} onSet={onSet} onTrack={onTrack} />
  );
  switch (kind) {
    case 'laser': {
      const D = TRAP_DEFAULTS.laser, mode = (o.mode as LaserMode) ?? 'on';
      return (
        <div className="tbe-insp-block" data-testid="trap-laser">
          {head('Laser')}
          <Seg wide value={mode} opts={[['on', 'Always on'], ['timed', 'Timed'], ['wired', 'Wired'], ['spin', 'Spinning'], ...(SPIKE_SWITCH_LIVE ? [['switch', 'Switch'] as [string, string]] : [])]} tips={LASER_MODES} onPick={(v) => onSet({ mode: nd(v as LaserMode, 'on'), ...(v === 'switch' ? {} : { col: undefined }) })} />
          {faces}
          {mode === 'timed' && <>{sec('On', 'on', D.on)}{sec('Off', 'off', D.off)}{sec('Phase', 'phase', D.phase)}{sec('Flicker', 'warn', D.warn, 5)}</>}
          {mode === 'wired' && (
            <>
              {sec('Flicker', 'warn', D.warn, 5)}
              <label className="tbe-insp-check" data-tip="Button turns it on: off until a linked button is held. Off: on until one is held."><input type="checkbox" checked={!!o.inv} onChange={(e) => onSet({ inv: e.target.checked || undefined })} /> Button turns it on</label>
              <span className="muted small">{o.inv ? 'Off until a linked button is held.' : 'On until a linked button is held.'}</span>
            </>
          )}
          {mode === 'switch' && <>{follows}{sec('Flicker', 'warn', D.warn, 5)}</>}
          {mode === 'spin' && (
            <Row label="Turns" tip="Turns: how fast the beam spins, in degrees a second; below 0 turns the other way">
              <NumField value={o.spin ?? null} placeholder={String(D.spin)} min={-720} max={720} step={5} suffix="°/s" onSet={(v) => onSet({ spin: nd(v === null ? null : Math.round(v), D.spin) })} />
            </Row>
          )}
          <Row label="Colour" tip={teams4 ? 'Colour: Hazard pops everyone; a team color lets that team through and pops the rest' : 'Colour: Hazard pops everyone; Red or Blue pops only the other team'}>
            <Seg value={String(o.team ?? 0)} opts={[['0', 'Hazard'], ['1', 'Red'], ['2', 'Blue'], ...((teams4 || (o.team ?? 0) > 2) && SPIKE_SWITCH_LIVE ? [['3', 'Green'], ['4', 'Gold']] as [string, string][] : [])]} onPick={(v) => onSet({ team: Number(v) || undefined })} />
          </Row>
          {o.team ? <span className="muted small">{teams4 ? 'Lets its team through, pops the rest.' : 'Lets its team through, pops the other.'}</span> : null}
          {ride}
        </div>
      );
    }
    case 'trap': {
      const D = TRAP_DEFAULTS.trap, mode = (o.mode as TrapMode) ?? 'timed';
      return (
        <div className="tbe-insp-block" data-testid="trap-spikes">
          {head('Spike trap')}
          <Seg wide value={mode} opts={[['timed', 'Timed'], ['triggered', 'Stepped on'], ['wired', 'Wired'], ...(SPIKE_SWITCH_LIVE ? [['switch', 'Switch'] as [string, string]] : [])]} tips={SPIKE_MODES} onPick={(v) => onSet({ mode: nd(v as TrapMode, 'timed'), ...(v === 'switch' ? {} : { col: undefined }) })} />
          {mode === 'switch' && <>{follows}{sec('Warning', 'warn', D.warn, 5)}</>}
          {mode === 'timed' && <>{sec('Up', 'on', D.on)}{sec('Down', 'off', D.off)}{sec('Warning', 'warn', D.warn, 5)}{sec('Phase', 'phase', D.phase)}</>}
          {mode === 'triggered' && <>{sec('Delay', 'warn', D.delay, 5)}{sec('Up', 'on', D.on)}</>}
          {mode === 'wired' && (
            <>
              {sec('Warning', 'warn', D.warn, 5)}
              <label className="tbe-insp-check" data-tip="Button lowers the spikes: up until a linked button is held. Off: down until one is held."><input type="checkbox" checked={!!o.inv} onChange={(e) => onSet({ inv: e.target.checked || undefined })} /> Button lowers the spikes</label>
              <span className="muted small">{o.inv ? 'Up until a linked button is held.' : 'Down until a linked button is held.'}</span>
            </>
          )}
          {ride}
        </div>
      );
    }
    case 'saw': {
      const D = TRAP_DEFAULTS.saw;
      return (
        <div className="tbe-insp-block" data-testid="trap-saw">
          {head('Saw blade')}
          {!o.track && (
            <>
              <Row label="Circles" tip="Circles: how far from its tile the saw circles, in tiles (0: spins in place)">
                <NumField value={o.r ?? null} placeholder={String(D.r)} min={0} max={8} step={0.25} suffix="tiles" onSet={(v) => onSet({ r: nd(v, D.r) })} />
              </Row>
              <Row label="Speed" tip="Speed: degrees a second round its circle; below 0 goes the other way">
                <NumField value={o.spin ?? null} placeholder={String(D.spin)} min={-720} max={720} step={5} suffix="°/s" onSet={(v) => onSet({ spin: nd(v === null ? null : Math.round(v), D.spin) })} />
              </Row>
              {sec('Phase', 'phase', 0)}
            </>
          )}
          <Row label="Size" tip="Size: how big the blade is, in tiles">
            <NumField value={o.size ?? null} placeholder={String(D.size)} min={0.2} max={1.5} step={0.05} suffix="tiles" onSet={(v) => onSet({ size: nd(v, D.size) })} />
          </Row>
          {ride}
        </div>
      );
    }
    case 'crusher': {
      const D = TRAP_DEFAULTS.crusher;
      return (
        <div className="tbe-insp-block" data-testid="trap-crusher">
          {head('Crusher')}
          {faces}
          <Row label="Reach" tip="Reach: how far the crusher slams out, in tiles">
            <NumField value={o.len ?? null} placeholder={String(D.len)} min={0.25} max={8} step={0.25} suffix="tiles" onSet={(v) => onSet({ len: nd(v, D.len) })} />
          </Row>
          {sec('Rest', 'off', D.off)}{sec('Slam', 'slam', D.slam, 5)}{sec('Hold', 'on', D.on)}{sec('Back', 'back', D.back, 5)}{sec('Phase', 'phase', D.phase)}
          {!tile && ride}
        </div>
      );
    }
    case 'crumble': {
      const D = TRAP_DEFAULTS.crumble, B = TRAP_DEFAULTS.brittle, offOf = (r: number, rg: number) => Math.round((r - rg) * 20) / 20;
      /* a gravity map's crumbling tile can be a brittle platform (room feature grav-brittle): Breaks after is its crack,
         Returns after its time gone (off plus the regrow), Never as the crumbling floor's */
      const kindSeg = gravity && (
        <Seg wide value={o.brittle ? 'brittle' : 'crumble'} opts={[['crumble', te('editor.brittle.crumble')], ['brittle', te('editor.brittle.kind')]]} onPick={(v) => onSet(v === 'brittle' ? { brittle: true, single: true, warn: o.warn ?? B.warn, off: o.off === -1 ? -1 : offOf(B.back, D.regrow), regrow: undefined } : { brittle: undefined })} />
      );
      if (gravity && o.brittle) {
        const rg = o.regrow ?? D.regrow, never = o.off === -1;
        const back = typeof o.off === 'number' && o.off >= 0 ? Math.round((o.off + rg) * 20) / 20 : null;
        return (
          <div className="tbe-insp-block" data-testid="trap-brittle">
            {kindSeg}
            <Row label={te('editor.brittle.break')}>
              <NumField value={o.warn ?? null} placeholder={String(B.warn)} min={0.2} max={5} step={0.05} suffix="s" onSet={(v) => onSet({ warn: v ?? B.warn })} />
            </Row>
            {!never && (
              <Row label={te('editor.brittle.back')}>
                <NumField value={back} placeholder={String(B.back)} min={1} max={30} step={0.05} suffix="s" onSet={(v) => onSet({ off: offOf(v ?? B.back, rg) })} />
              </Row>
            )}
            <label className="tbe-insp-check"><input type="checkbox" data-testid="brittle-never" checked={never} onChange={(e) => onSet({ off: e.target.checked ? -1 : offOf(B.back, rg) })} /> {te('editor.brittle.never')}</label>
            <label className="tbe-insp-check" data-tip="Breaks on its own: only this tile breaks. Off: the whole patch of crumbling floor it touches breaks together."><input type="checkbox" checked={!!o.single} onChange={(e) => onSet({ single: e.target.checked || undefined })} /> Breaks on its own</label>
          </div>
        );
      }
      return (
        <div className="tbe-insp-block" data-testid="trap-crumble">
          {head('Crumbling floor')}
          {kindSeg}
          {sec('Cracks for', 'warn', D.warn, 5)}
          {o.off !== -1 && sec('Broken for', 'off', D.off)}
          <label className="tbe-insp-check" data-tip="Never grows back: once broken, it stays a hole all game"><input type="checkbox" checked={o.off === -1} onChange={(e) => onSet({ off: e.target.checked ? -1 : undefined })} /> Never grows back</label>
          {o.off !== -1 && sec('Regrows in', 'regrow', D.regrow, 10)}
          <label className="tbe-insp-check" data-tip="Only flag carriers break it: other balls roll over it safely"><input type="checkbox" checked={!!o.carrier} onChange={(e) => onSet({ carrier: e.target.checked || undefined })} /> Only flag carriers break it</label>
          <label className="tbe-insp-check" data-tip="Breaks on its own: only this tile breaks. Off: the whole patch of crumbling floor it touches breaks together."><input type="checkbox" checked={!!o.single} onChange={(e) => onSet({ single: e.target.checked || undefined })} /> Breaks on its own</label>
          <span className="muted small">{o.single ? 'Only this tile breaks.' : 'The whole patch it touches breaks.'} {gravity ? 'Balls fall through.' : 'The hole pops you.'}</span>
        </div>
      );
    }
    case 'shock': {
      const D = TRAP_DEFAULTS.shock, timed = o.mode === 'timed';
      return (
        <div className="tbe-insp-block" data-testid="trap-shock">
          <Seg wide value={timed ? 'timed' : 'on'} opts={[['on', 'Always on'], ['timed', 'Timed']]} tips={{ on: 'Always on: it never stops', timed: 'Timed: shock, off, shock on a clock, with a charge-up before each shock' }} onPick={(v) => onSet({ mode: v === 'timed' ? 'timed' : undefined })} />
          <Row label="Effect" tip="Effect: Stuns: no steering for a moment, the ball glides on. Pops: pops the ball.">
            <Seg value={o.pop ? 'pop' : 'stun'} opts={[['stun', 'Stuns'], ['pop', 'Pops']]} onPick={(v) => onSet({ pop: v === 'pop' || undefined })} />
          </Row>
          {timed && <>{sec('Shocks', 'on', D.on)}{sec('Rests', 'off', D.off)}{sec('Charge-up', 'warn', D.warn, 5)}{sec('Phase', 'phase', D.phase)}</>}
          <span className="muted small">{o.pop ? 'Pops balls on it' : 'Stuns balls on it'}{timed ? ' while on. It lights up before each shock.' : '.'}</span>
        </div>
      );
    }
    case 'sblock': {
      const yellow = tile === SPIKE_Y;
      if (yellow) {
        const mode = o.mode === 'timed' || o.mode === 'wired' ? o.mode : 'on';
        const num = (k: 'on' | 'off' | 'phase' | 'warn', d: number) => (typeof o[k] === 'number' && (o[k] as number) >= 0 ? (o[k] as number) : d);
        return (
          <div className="tbe-insp-block" data-testid="trap-sblock">
            <Seg wide value={mode} opts={[['on', 'Always out'], ['timed', 'Timed'], ['wired', 'Wired']]} tips={YELLOW_MODES} onPick={(v) => onSet({ mode: v === 'on' ? undefined : (v as TrapMode), ...(v === 'wired' ? {} : { inv: undefined }), ...(v === 'timed' ? {} : { on: undefined, off: undefined, phase: undefined }) })} />
            {mode === 'timed' && <>{sec('Out', 'on', YELLOW_DEFAULTS.on)}{sec('In', 'off', YELLOW_DEFAULTS.off)}{sec('Flicker', 'warn', SPIKE_DEFAULTS.warn, 5)}{sec('Start', 'phase', YELLOW_DEFAULTS.phase)}</>}
            {mode === 'timed' && <CycleBar on={Math.max(1 / 60, num('on', YELLOW_DEFAULTS.on))} off={Math.max(1 / 60, num('off', YELLOW_DEFAULTS.off))} warn={num('warn', SPIKE_DEFAULTS.warn)} phase={num('phase', 0)} />}
            {mode === 'wired' && (
              <>
                <label className="tbe-insp-check" data-tip="Button brings the spikes out: in until a linked button is held. Off: out until one is held."><input type="checkbox" checked={!!o.inv} onChange={(e) => onSet({ inv: e.target.checked || undefined })} /> Button brings the spikes out</label>
                {sec('Flicker', 'warn', SPIKE_DEFAULTS.warn, 5)}
              </>
            )}
            <span className="muted small">{mode === 'on' ? 'Spikes always out.' : mode === 'timed' ? 'Out, then in, on a clock. They flicker before coming out.' : o.inv ? 'In until a linked button is held.' : 'Out until a linked button is held.'}</span>
          </div>
        );
      }
      return (
        <div className="tbe-insp-block" data-testid="trap-sblock">
          {(
            <>
              {sec('Flicker', 'warn', SPIKE_DEFAULTS.warn, 5)}
              <span className="muted small">{tile === SPIKE_B ? 'Out while blue is on.' : 'Out while green is on.'} A switch swaps blue and green.</span>
            </>
          )}
        </div>
      );
    }
    case 'swfloor':
      return <div className="tbe-insp-block" data-testid="trap-swfloor"><span className="muted small">Roll onto it to swap blue and green.</span></div>;
    case 'swpress': {
      const hit = o.mode === 'hit';
      return (
        <div className="tbe-insp-block" data-testid="trap-swpress">
          <Seg wide value={hit ? 'hit' : 'jump'} opts={[['jump', 'Jump'], ['hit', 'Hard hit']]} tips={PRESS_MODES} onPick={(v) => onSet({ mode: v === 'hit' ? 'hit' : undefined })} />
          <span className="muted small">{hit ? 'Hit it hard from any side to swap blue and green.' : gravity ? 'Hit it from below to swap blue and green.' : 'Jump into it to swap blue and green. Needs Jumping on.'}</span>
        </div>
      );
    }
    case 'swtimer':
      return (
        <div className="tbe-insp-block" data-testid="trap-swtimer">
          {sec('Blue', 'on', SPIKE_DEFAULTS.blue)}{sec('Green', 'off', SPIKE_DEFAULTS.green)}{sec('Start', 'phase', SPIKE_DEFAULTS.phase)}
          <span className="muted small">Swaps blue and green on its own. Switches still swap them too.</span>
        </div>
      );
    case 'platform':
    case 'mfloor':
      return (
        <div className="tbe-insp-block" data-testid={`trap-${kind}`}>
          {head(kind === 'platform' ? 'Moving platform' : 'Moving floor')}
          <span className="muted small">{kind === 'platform' ? (gravity ? 'Carries balls standing on it.' : 'A moving wall: it pushes balls.') : gravity ? 'Top-down maps only.' : 'Carries the balls on it.'}</span>
          {ride}
        </div>
      );
  }
}

/* which track a hazard rides, and how far along it starts */
function TrackPick({ tracks, o, onSet, onTrack }: { tracks: Track[]; o: TrapOpt; onSet(p: Partial<TrapOpt>): void; onTrack?(mode: 'pick' | 'draw'): void }) {
  const known = !!o.track && tracks.some((t) => t.id === o.track);
  return (
    <>
      <Row label="Track" tip="Track: a path this hazard rides along. None: it stays put.">
        <select className="tbe-insp-select" aria-label="Track" value={known ? o.track : ''} onChange={(e) => onSet({ track: e.target.value || undefined, ...(e.target.value ? {} : { at: undefined }) })}>
          <option value="">None</option>
          {tracks.map((t, i) => <option key={t.id} value={t.id}>{trackLabel(t, i)}</option>)}
        </select>
      </Row>
      {onTrack && (
        <div className="tbe-insp-btns">
          {tracks.length > 0 && <button className="btn sm ghost" data-tip="Pick on map: click a track for it to ride" onClick={() => onTrack('pick')}>Pick on map</button>}
          <button className="btn sm ghost" data-testid="trap-add-path" data-tip="Add a path: draw a new track for it to ride" onClick={() => onTrack('draw')}>Add a path</button>
        </div>
      )}
      {known && (
        <Row label="Starts at" tip="Starts at: how far along the track it starts, so several can share one track">
          <NumField value={o.at === undefined ? null : Math.round(o.at * 100)} placeholder="0" min={0} max={100} step={5} suffix="%" onSet={(v) => onSet({ at: v === null || v === 0 ? undefined : v / 100 })} />
        </Row>
      )}
    </>
  );
}
export const trackLabel = (t: Track, i: number) => `Track ${i + 1} · ${t.loop ? 'loop' : 'there and back'} · ${t.speed ?? 2} tiles/s`;
