/* room-wasm's bots in the same instance (room_open bots 1): a recording's room (map, base, teams) with nobody pressing
   keys, stepped N ticks three times: bots in this instance's Rust brain twice (the same digests: deterministic), and
   once with no brain at all (the bots stand still: different digests, so the brain is what moves them). Also how many
   ticks the snapshot changed and the step's time. Writes <out>/<name>.bots.calls and .digests for the native twin.
   Usage: node room-wasm/tools/smoke.mjs <room.wasm> <out dir> <game> [ticks=1800]. One process; it starts nothing. */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { basename, join } from 'node:path';
import { RsRoom } from '../js/room.mjs';

const [wasmPath, outDir, game, ticksArg] = process.argv.slice(2);
const ticks = Number(ticksArg ?? 1800);
mkdirSync(outDir, { recursive: true });
const mod = new WebAssembly.Module(readFileSync(wasmPath));
const js = JSON.parse(readFileSync(`${game}.shapes.json`, 'utf8'));
const name = basename(game).replace(/\.game$/, '');
const FF = Uint8Array.of(0xff);

function run(bots, log) {
  const room = new RsRoom(mod, { log });
  room.open({ map: js.map, base: js, teams: js.players.map((p) => p.team0 ?? p.team) }, 0, bots);
  const t0 = typeof js.t0 === 'number' ? js.t0 : 1_794_830_400_000;
  const digests = [];
  let moved = 0, prev = null, ns = 0n;
  for (let t = 1; t <= ticks; t++) {
    room.day(t0 + (t * 1000) / 60);
    const a = process.hrtime.bigint();
    const tick = room.step();
    ns += process.hrtime.bigint() - a;
    const snap = room.snap(0), msgs = room.msgsRaw(0), bo = room.brainOutRaw();
    const h = createHash('sha1').update(snap).update(FF).update(msgs).update(FF).update(bo).digest('hex');
    digests.push(`${tick} ${h}`);
    const sh = createHash('sha1').update(snap.subarray(11)).digest('hex');
    if (prev !== null && sh !== prev) moved++;
    prev = sh;
  }
  room.close();
  return { digests, moved, ms: Number(ns) / 1e6 / ticks, calls: room.calls() };
}
const a = run(true, true), b = run(true, false), c = run(false, false);
writeFileSync(join(outDir, `${name}.bots.calls`), a.calls);
writeFileSync(join(outDir, `${name}.bots.digests`), a.digests.join('\n') + '\n');
const same = a.digests.join() === b.digests.join();
const differ = a.digests.findIndex((d, i) => d !== c.digests[i]);
console.log(`${name} with the Rust brain in the instance, ${ticks} ticks: twice ${same ? 'identical' : 'DIFFERENT'}; without a brain first differs at step ${differ}; the snapshot changed on ${a.moved} ticks (${c.moved} without a brain); step ${a.ms.toFixed(4)} ms a tick (${c.ms.toFixed(4)} without)`);
process.exit(same && differ >= 0 ? 0 : 1);
