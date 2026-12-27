/* Development builds' window.__localRoom while the Rust room plays a local game (game/localCore.ts devRoom): the reads
   and acts a browser test gets through the Rust room's boundary, named as scripts/lib/testRoom.ts names them.
   Reads (room_peek): players (a Map id -> ball: id, name, bot, team, alive, x, y, l, carrying, keys, pu, puOn, spare, as
   scripts/lib/rsLocalGame.ts gives game.room.players; a copy, frozen), score, flagLock.
   Acts (room_act, the shipped module's own calls; each moves your ball, the room's one person, so `p` must be you):
   place(p, x, y, vx?, vy?) (any game), setTeam(p, team) (any game), give(p, kind), respawn(p) (the Sandbox's calls),
   pop(p) and respawn(p) (the Fitting room's), connect(who, deliver) (another person joins). An act the room did not do throws, naming it: a plain game's room has no
   give, pop or respawn, and a dead ball can't be placed. Nothing of the TypeScript room is copied here: a ball has no
   body, air or stats, and a test that needs them is ported to the room's boundary or to TestRoom. */
import type { RsAct, RsHost } from '../../server/rsRoom';

/* (not one of these: devRoom goes on to its own) */
export const DEV_RS_NONE: unique symbol = Symbol('devRoomRs none');

type Who = { id: number } | number;

export function devRoomRs(rs: RsHost, k: string): unknown {
  const peek = () => rs.rs.peek();
  /* the ball the room's acts move: its one person (room_act's own pick, room-wasm lib.rs act) */
  const you = (p: Who, what: string) => {
    const id = typeof p === 'number' ? p : p?.id;
    const me = peek().players.find((q) => !q.bot && !q.spare);
    if (!me) throw new Error(`window.__localRoom.${what}: nobody is seated yet`);
    if (id !== me.id) throw new Error(`window.__localRoom.${what}(${String(id)}): the Rust room's acts move only your ball (${me.id})`);
  };
  const act = (what: string, a: RsAct) => {
    if (rs.scenario((r) => r.act(a)) !== true) throw new Error(`window.__localRoom.${what}: the Rust room did not do it (${JSON.stringify(a)})`);
    return true;
  };
  switch (k) {
    case 'players':
      return new Map(peek().players.map((q) => [q.id, Object.freeze({ ...q, puOn: Object.freeze([...q.puOn]) })] as const));
    case 'score':
      return peek().score;
    case 'flagLock':
      return peek().flagLock;
    case 'place':
      return (p: Who, x: number, y: number, vx = 0, vy = 0) => (you(p, 'place'), act('place', { a: 'place', x, y, vx, vy }));
    case 'setTeam':
      return (p: Who, team: number) => (you(p, 'setTeam'), act('setTeam', { a: 'team', team }));
    case 'give':
      return (p: Who, kind: string, ticks?: number) => {
        if (ticks !== undefined) throw new Error('window.__localRoom.give(p, kind, ticks): the Rust room\'s give has no ticks');
        you(p, 'give');
        return act('give', { a: 'give', kind });
      };
    case 'pop':
      return (p: Who, cause?: string) => {
        if (cause !== undefined) throw new Error('window.__localRoom.pop(p, cause): the Rust room\'s pop has no cause');
        you(p, 'pop');
        return act('pop', { a: 'pop' });
      };
    case 'respawn':
      return (p: Who) => (you(p, 'respawn'), act('respawn', { a: 'respawn' }));    /* (a second person in this game, as a page on the network would join: `who` the join (a name, a team), `deliver`
       what the room sends them; the handlers take what they send. scripts/team-aim-e2e.mjs's teammate and opponent) */
    case 'connect':
      return (who: Record<string, unknown>, deliver: (d: string | Uint8Array) => void) => rs.connectSelf({ deliver, drop() {} }, who);
  }
  return DEV_RS_NONE;
}
