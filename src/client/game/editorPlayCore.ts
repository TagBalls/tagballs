/* The editor's Play here, room side, with no DOM (it runs where the room runs: the in-tab worker, game/tabHost.ts, or
 the page). You start (and respawn) at your start point, bots at their own spawns; bots by the toggle, in place of the
 room's own rule. The page is editor/playHere.tsx. The rules go to the Rust room as its scenario (server/rsRoom.ts
 RsScenario, server-rs scenario.rs) and the calls below as its acts. A live edit the site's gate flags plays anyway, you
 told what may not play right; one the room refuses (its edit_in_place) is not taken: the game goes on with the last
 map, you told why. */
import { isSolidChar, parseMap, type MapCell, type MapDef } from '../../shared/map';
import type { Team } from '../../shared/constants';
import type { LocalCore } from './localCore';
import type { RsHost, RsScenario } from '../../server/rsRoom';
import { cantEditMsg, gapEditMsg } from '../../shared/rustLocalOnly';

export type BotFill = 'none' | 'other' | 'both';
type Cell = [number, number];
export interface PlayStart { cell: Cell | null; team: Team }

export interface EditorPlayInit {
  start: PlayStart;
  bots: BotFill;
}

/* an open tile near the middle of the map, for maps with no spawn or flag */
function middleOf(def: MapDef): Cell {
  const h = def.tiles.length, w = Math.max(...def.tiles.map((r) => r.length));
  let best: Cell = [w >> 1, h >> 1], bd = Infinity;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const c = def.tiles[y][x] ?? '#';
      if (c === ' ' || isSolidChar(c)) continue;
      const d = (x - w / 2) ** 2 + (y - h / 2) ** 2;
      if (d < bd) [bd, best] = [d, [x, y]];
    }
  return best;
}

export class EditorPlayCore {
  private start: PlayStart;
  private bots: BotFill;
  private fallback: Cell | null;
  /* the Rust room playing this game, once picked */
  private rs: RsHost | null = null;
  /* a live edit while the room is picked: played on the room once it plays */
  private early: MapDef | null = null;

  constructor(readonly core: LocalCore, o: EditorPlayInit) {
    this.start = o.start;
    this.bots = o.bots;
    const map = core.mapDef;
    let mapOk = true;
    try { parseMap(map); } catch { mapOk = false; }
    this.fallback = mapOk ? middleOf(map) : null;
    /* (the Rust room: these rules as its scenario, before anyone is seated) */
    core.onRoom((rs) => {
      this.rs = rs;
      rs.scenario((r) => r.hook(this.scenario()));
      const def = this.early;
      this.early = null;
      if (def) this.setMap(def);
    });
  }

  /* the rules above as the Rust room's scenario */
  private scenario(): RsScenario {
    const c = this.start.cell, f = this.fallback;
    return { spawn: c ? [c[0] + 0.5, c[1] + 0.5, (c as MapCell)[2] ?? 0] : null, fallback: f ? [f[0] + 0.5, f[1] + 0.5] : null, team: this.start.team, fill: this.bots };
  }

  /* where you start from now on (the editor's start point moved) */
  setStart(s: PlayStart) {
    this.start = s;
    this.rs?.scenario((r) => r.hook(this.scenario()));
  }

  /* you play on team t (while the room is picked: the room starts with it) */
  setTeam(t: Team) {
    this.start = { ...this.start, team: t };
    this.rs?.scenario((r) => {
      r.hook(this.scenario());
      r.act({ a: 'team', team: t });
    });
  }

  setBots(b: BotFill) {
    this.bots = b;
    this.rs?.scenario((r) => {
      r.hook(this.scenario());
      r.act({ a: 'balance' });
    });
  }

  /* live edit (editor/liveEdit.tsx): the edited map, under the balls where they are */
  setMap(def: MapDef) {
    const rs = this.rs;
    if (!rs) {
      this.early = def;
      return;
    }
    const why = rs.scenario((r) => {
      const gate = r.why(def, this.core.settings);
      if (r.act({ a: 'edit', map: def })) {
        /* (an edit the site's gate flags plays anyway, you told what: tsoff5b-05) */
        if (gate) this.core.gapNote(gate, gapEditMsg(gate));
        return null;
      }
      return gate ?? 'the room refused the edit';
    });
    /* (played, or the room stopped: it said why) */
    if (!why || rs.closed) return;
    /* (not taken: the game goes on with the last map, you told why) */
    this.core.say(cantEditMsg(why));
  }
}
