/* Development builds only: a hosted game's dev handle while the Rust room plays it (game/hostCore.ts keeps it when it
   makes its RsHost; game/hosted.ts `room` gives it to tests as window.__hosted.room), as game/localCore.ts devRoom is
   a local game's: endGame() (room_act end), phase, tick, and game/devRoomRs.ts's reads and acts; with a test's
   window.__TB_RS_TEST, the test build's acts over it (game/devRsTest.ts). Anything else throws, naming it: no
   TypeScript room stands behind it. undefined in a production build. */
import { RS_PHASES, type RsHost } from '../../server/rsRoom';
import { DEV_RS_NONE, devRoomRs } from './devRoomRs';
import { devRsTest } from './devRsTest';

export function devHostRoom(rs: RsHost): unknown {
  if (!import.meta.env?.DEV || typeof window === 'undefined') return undefined;
  const inner = new Proxy(
    {},
    {
      get(_t, k) {
        if (k === 'endGame') return () => rs.rs.act({ a: 'end' });
        if (k === 'phase') return RS_PHASES[rs.rs.peek().phase];
        if (k === 'tick') return rs.rs.peek().tick;
        const v = typeof k === 'string' ? devRoomRs(rs, k) : DEV_RS_NONE;
        if (v !== DEV_RS_NONE) return v;
        /* (a promise check, a console's look) */
        if (typeof k === 'symbol' || k === 'then' || k === 'toJSON') return undefined;
        throw new Error(`window.__hosted.room.${String(k)}: the Rust room plays this hosted game and has no such thing`);
      },
      set(_t, k) {
        throw new Error(`window.__hosted.room.${String(k)} = ...: the Rust room plays this hosted game`);
      },
    },
  );
  const w = { __localRoom: inner as unknown };
  devRsTest(w, rs);
  return w.__localRoom;
}
