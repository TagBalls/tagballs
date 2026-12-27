/* The solver bot (run records' TAS times and the daily course's check): finds a fast way through a course map with the
 real game, the Rust room (room_rs.wasm, the module the browser's local games and the Dedicated servers' room run),
 nothing simplified. The search and the exact run are runSolverRs.ts's; the parts with no room are solverCore.ts's.
 Since tsoff9-9a (TS-OFF stage 9) there is no TypeScript solver: the TypeScript room's answers it was proven against
 are kept in scripts/expect/solver-ts.json (scripts/solver-rs-test.ts).

 The module is the one setSolverRoomRs gave (the helpers Worker's MapCheck, helpersWorker.ts), else the file beside
 this one in Node (rsRoomSource.ts: index.ts's daily pass, scripts/tas.ts, tests). With no module, a map the module
 won't open or a trap, the solve is a failed one (ok false): the daily check then moves to its next step and, at
 the end, the precomputed list (dailyGen.ts), so a day is never left without a map.
 scripts/tas.ts runs it for the built-in maps and the daily courses; scripts/runs-test.ts checks one map. */
import type { MapDef } from '../shared/map';
import { runSync, type SolveOpts, type SolveResult } from './solverCore';
import { solveCourseRsG, solverRoomRs, solverRsCount } from './runSolverRs';
import { roomRsModule } from './rsRoomSource';

/* (the parts that need no room live in solverCore.ts; these names are still asked for here) */
export { SLICE_STEPS, runSliced, runSync } from './solverCore';

/* the module solves play on: the one given, else Node's file (null in a Worker that gave none) */
const moduleNow = () => solverRoomRs() ?? roomRsModule();
let saidNone = false;

/* the same, in slices (runSliced) */
export function* solveCourseG(def: MapDef, opts: SolveOpts = {}): Generator<void, SolveResult> {
  const failed: SolveResult = { ok: false, ticks: 0, keys: [], ghost: '', replans: 0, seed: opts.seed ?? 1, ms: 0, steps: 0 };
  const mod = moduleNow();
  if (!mod) {
    solverRsCount.ts++;
    if (!saidNone) console.error('the course solver: no Rust room module (room_rs.wasm): every solve fails');
    saidNone = true;
    return failed;
  }
  try {
    const r = yield* solveCourseRsG(mod, def, opts);
    if (r) return r;
    console.error(`the course solver: the Rust room won't open ${def.id}: the solve fails`);
  } catch (e) {
    solverRsCount.ts++;
    console.error('the Rust room stopped in the course solver: the solve fails', e);
  }
  return failed;
}

