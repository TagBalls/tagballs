import type { PowerupKind, Team } from '../../shared/constants';
import type { MapDef } from '../../shared/map';
import type { SandboxBots } from '../../shared/sandbox';
import type { Rules } from '../../shared/rules';
import type { UserLite } from '../../server/hostTypes';
import type { RsHost } from '../../server/rsRoom';
import type { GameClient } from './client';
import { InTab } from './inTab';
import type { LocalCore, LocalCoreOpts } from './localCore';
import type { SandboxCore } from './sandboxCore';
import { SANDBOX_MAX_BOTS, SANDBOX_SPEEDS } from '../../shared/sandbox';

/* the room's own options for a sandbox on `map` (here, not in game/sandboxCore.ts: the page doesn't load the room's
   code when the room runs in the worker) */
const sandboxCoreOpts = (map: LocalCoreOpts['map'], bots: SandboxBots): LocalCoreOpts => ({
  map,
  isPrivate: true,
  name: 'Sandbox',
  settings: { bots: false, teamSize: SANDBOX_MAX_BOTS + 1, botLevel: bots.level, listed: false, switching: 'any', capLimit: 0, mercy: 0 },
});

interface SandboxOptions {
  map: MapDef;
  user: () => UserLite;
  team: Team;
  /* 0 Classic, 1 TagBalls (rules.ts PHYSICS_NAMES) */
  physics: number;
  bots: SandboxBots;
  speed?: number;
  invincible?: boolean;
  /* run the room in the page whatever the browser has */
  inPage?: boolean;
}

/* Calls return what the room said (false: refused) when it runs in the page; in the worker they just go. */
export class SandboxGame {
  readonly tab: InTab<'sandbox'>;
  private clients = new Set<GameClient>();
  private speed = 1;
  invincible = false;

  constructor(o: SandboxOptions) {
    this.tab = new InTab({
      kind: 'sandbox',
      core: sandboxCoreOpts(o.map, o.bots),
      init: { team: o.team, physics: o.physics, bots: { ...o.bots }, speed: o.speed, invincible: o.invincible },
      user: o.user,
      inPage: o.inPage,
    });
    this.speed = (SANDBOX_SPEEDS as readonly number[]).includes(o.speed ?? 1) ? (o.speed ?? 1) : 1;
    this.invincible = !!o.invincible;
  }

  /* A client seated in this game (Play calls it); it follows slow motion and "can't pop". */
  connect(): GameClient {
    const c = this.tab.connect();
    this.clients.add(c);
    c.setTimeScale(this.speed);
    c.invincible = this.invincible;
    return c;
  }

  /* ---------- the room itself, when it runs in the page (Node tests) ---------- */

  /* the Rust room playing it (null while it is picked) */
  get rs(): RsHost | null {
    return this.tab.rs;
  }
  get local(): LocalCore {
    const c = this.tab.core;
    if (!c) throw new Error('The room runs in the worker (use peek).');
    return c;
  }
  private get core(): SandboxCore | null {
    return this.tab.scenario;
  }
  botCount(team: Team) {
    return this.core?.botCount(team) ?? 0;
  }
  youLayer() {
    return this.core?.youLayer() ?? 0;
  }

  /* development builds: run a function on the room where it is (scripts/sandbox-e2e.mjs) */
  peek<T = unknown>(fn: string | ((room: unknown, sb: SandboxCore, arg: unknown) => T), arg?: unknown) {
    return this.tab.peek<T>(fn, arg);
  }

  /* ---------- the panel's tools ---------- */

  private call(c: Parameters<InTab<'sandbox'>['call']>[0]) {
    const r = this.tab.call(c);
    return this.tab.mode === 'page' ? (r as boolean | undefined) : true;
  }

  setBots(b: Partial<SandboxBots>) {
    this.call({ m: 'setBots', a: [b] });
  }

  setTeam(t: Team) {
    this.call({ m: 'setTeam', a: [t] });
  }

  /* a powerup now, as if you'd rolled over it (popped: back on the field first) */
  give(kind: PowerupKind) {
    return !!this.call({ m: 'give', a: [kind] });
  }

  respawn() {
    this.call({ m: 'respawn', a: [] });
  }

  /* Put your ball on the tile at (x, y), stopped: keeps your flag and powerups (if popped, you come back there). */
  teleport(x: number, y: number) {
    return !!this.call({ m: 'teleport', a: [x, y] });
  }

  /* custom rules on top of the Sandbox's (spare balls ...); {} for none */
  setExtraRules(r: Rules) {
    this.call({ m: 'setExtraRules', a: [r] });
  }

  /* Your ball at (x, y) on layer l, stopped (back on the field first if popped): a Try new stuff row */
  placeAt(x: number, y: number, l = 0) {
    return !!this.call({ m: 'placeAt', a: [x, y, l] });
  }

  /* placeAt once your ball is on the field (up to 8 s); null forgets a pending one */
  placeSoon(at: [number, number, number?] | null) {
    this.call({ m: 'placeSoon', a: [at] });
  }

  /* the map back to the start: score, flags, pads, everyone at their spawn */
  reset() {
    this.call({ m: 'reset', a: [] });
  }

  setPhysics(physics: number) {
    this.call({ m: 'setPhysics', a: [physics] });
  }

  /* slow motion: the game runs at k of normal speed (1, ½, ¼) */
  setSpeed(k: number) {
    this.speed = (SANDBOX_SPEEDS as readonly number[]).includes(k) ? k : 1;
    this.call({ m: 'setSpeed', a: [this.speed] });
    for (const c of this.clients) c.setTimeScale(this.speed);
  }

  setInvincible(v: boolean) {
    this.invincible = v;
    this.call({ m: 'setInvincible', a: [v] });
    for (const c of this.clients) c.invincible = v;
  }

  close() {
    this.clients.clear();
    this.tab.close();
  }
}
