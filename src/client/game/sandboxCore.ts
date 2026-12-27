/* The sandbox's room side, with no DOM (it runs where the room runs: the in-tab worker, game/tabHost.ts, or the page):
 a private game that's on with no clock and nothing that ends it (free play), so captures count and show but the game
 never finishes. The page (game/sandbox.ts SandboxGame, pages/Sandbox.tsx) drives it with the calls below: bots per
 team, any powerup now, the physics set, team, respawn or teleport, reset, slow motion and "can't pop". The rules go
 to the Rust room as its scenario (server-rs scenario.rs Sb) and the calls below as its acts; slow motion is RsHost's
 loop. A Try new stuff row's rules the site's gate flags play anyway, you told what may not play right. */
import { TEAM_BLUE, TEAM_RED, type PowerupKind, type Team } from '../../shared/constants';
import { SANDBOX_SPEEDS, sandboxRules, type SandboxBots } from '../../shared/sandbox';
import type { Rules } from '../../shared/rules';
import type { RsAct, RsHost } from '../../server/rsRoom';
import type { LocalCore } from './localCore';
import { gapRulesMsg } from '../../shared/rustLocalOnly';

export interface SandboxInit {
  team: Team;
  /* 0 Classic, 1 TagBalls (rules.ts PHYSICS_NAMES) */
  physics: number;
  bots: SandboxBots;
  speed?: number;
  invincible?: boolean;
}

/* What the site's gate asks about a Sandbox game besides the room's settings, its rules among them (game/localCore.ts
   rsGate): bots on, as the panel can turn them on at any time */
export const sandboxGate = () => ({ bots: true });

export class SandboxCore {
  private bots: SandboxBots;
  private team: Team;
  private invincible = false;
  private speed = 1;
  /* the physics set, and custom rules on top of the Sandbox's (a Try new stuff row's, shared/tryNew.ts) */
  private physics = 0;
  private extra: Rules = {};
  /* a Try new stuff row asked for while the room is picked: your ball goes there once it's on the field */
  private placing: [number, number, number] | null = null;

  constructor(readonly core: LocalCore, o: SandboxInit) {
    this.bots = { ...o.bots };
    this.team = o.team === TEAM_BLUE ? TEAM_BLUE : TEAM_RED;
    this.physics = o.physics;
    /* the Sandbox's rules, on with no clock (in the base the module makes) */
    core.setup({ rules: sandboxRules(o.physics), freePlay: true });
    /* (the Rust room: these rules as its scenario, before anyone is seated, then on with no clock; what the page asked
       while the room was picked goes with them) */
    core.onRoom((h) => {
      h.timeScale = this.speed;
      /* (rules the page gave while the room was picked: the gate asks about them now; flagged ones play anyway, you told
         what: tsoff5b-05) */
      const rules = { ...sandboxRules(this.physics), ...this.extra };
      const why = h.rs.why(this.core.mapDef, { ...this.core.settings, ...sandboxGate(), rules });
      if (why) this.core.gapNote(why, gapRulesMsg(why), true);
      h.scenario((x) => {
        x.hook({ spawn: null, fallback: null, team: this.team, fill: 'none', sb: { team: this.team, bots: { on: this.bots.on, red: this.bots.red, blue: this.bots.blue, mode: this.bots.mode ?? 'play' }, invincible: this.invincible } });
        /* (the rules, then free play, the same draws in the same order as the room made them before) */
        x.act({ a: 'rules', rules });
        x.act({ a: 'reset' });
        const at = this.placing;
        if (at) x.act({ a: 'placeSoon', at });
      });
      this.placing = null;
    });
    this.setSpeed(o.speed ?? 1);
    this.setInvincible(!!o.invincible);
  }

  /* the Rust room playing this game, while it does (null: still picking, or nothing plays) */
  private get rs(): RsHost | null {
    return this.core.rs;
  }

  /* a call on the Rust room, when it plays: its answer (false while it is picked or when nothing plays: the room that
     plays starts as the page has it) */
  private act(a: RsAct): boolean {
    const h = this.rs;
    if (!h) return false;
    return h.scenario((x) => x.act(a)) ?? false;
  }

  setBots(b: Partial<SandboxBots>) {
    this.bots = { ...this.bots, ...b };
    this.act({ a: 'sbBots', bots: b });
  }

  botCount(team: Team) {
    const h = this.rs;
    if (!h || h.rs.dead) return 0;
    return h.rs.peek().players.filter((p) => p.bot && p.team === team).length;
  }

  setTeam(t: Team) {
    this.team = t === TEAM_BLUE ? TEAM_BLUE : TEAM_RED;
    this.act({ a: 'sbTeam', team: this.team });
  }

  /* a powerup now, as if you'd rolled over it (popped: back on the field first) */
  give(kind: PowerupKind) {
    return this.act({ a: 'give', kind });
  }

  respawn() {
    this.act({ a: 'respawn' });
  }

  
  /* Put your ball on the tile at (x, y), stopped: keeps your flag and powerups (if popped, you come back there). */
  teleport(x: number, y: number) {
    return this.act({ a: 'teleport', x, y });
  }

  /* custom rules on top of the Sandbox's (spare balls ...); {} for none */
  setExtraRules(r: Rules) {
    if (JSON.stringify(r) === JSON.stringify(this.extra)) return;
    this.extra = { ...r };
    this.rulesNow();
  }

  /* the Sandbox's rules with the extra ones on the room; rules the site's gate flags play anyway, you told what
     (tsoff5b-05). While the room is picked: it takes them once it plays (onRoom). */
  private rulesNow() {
    const rules = { ...sandboxRules(this.physics), ...this.extra };
    const h = this.rs;
    if (!h || h.rs.dead) return;
    const why = h.rs.why(this.core.mapDef, { ...this.core.settings, ...sandboxGate(), rules });
    this.act({ a: 'rules', rules });
    if (why) this.core.gapNote(why, gapRulesMsg(why));
  }

  /* the layer your ball is on (multi-layer maps; 0 the ground) */
  youLayer() {
    const h = this.rs;
    if (!h || h.rs.dead) return 0;
    return h.rs.peek().players.find((p) => !p.bot)?.l ?? 0;
  }

  /* Your ball at (x, y) on layer l, stopped (back on the field first if popped): a Try new stuff row */
  placeAt(x: number, y: number, l = 0) {
    return this.act({ a: 'placeAt', x, y, l });
  }

  /* placeAt as soon as your ball is on the field (a Try new stuff row on a game just made); null forgets it */
  placeSoon(at: [number, number, number?] | null) {
    if (this.rs) {
      this.act({ a: 'placeSoon', at });
      return;
    }
    this.placing = at ? [at[0], at[1], at[2] ?? 0] : null;
  }

  /* the map back to the start: score, flags, pads, everyone at their spawn */
  reset() {
    this.act({ a: 'reset' });
  }

  setPhysics(physics: number) {
    this.physics = physics;
    this.rulesNow();
  }

  /* slow motion: the game runs at k of normal speed (1, ½, ¼) */
  setSpeed(k: number) {
    this.speed = (SANDBOX_SPEEDS as readonly number[]).includes(k) ? k : 1;
    if (this.rs) this.rs.timeScale = this.speed;
  }

  setInvincible(v: boolean) {
    this.invincible = v;
    this.act({ a: 'safe', on: v });
  }
}
