/* room_balls (the balls as bytes, the bot playtest's read) against room_peek (the same as JSON), every tick: a
   recording's room with its bots thinking in the instance and nobody pressing keys, N ticks; each ball's id, team, bot,
   alive, place (x and y as peek's numbers, or none), floor, flag carried, keys, powerups, route and role, and the
   tick, phase and flag lock must be the same.
   Usage: node room-wasm/tools/balls.mjs <room.wasm> <game>... [TICKS=3600]. One process; it starts nothing. */
import { readFileSync } from 'node:fs';
import { basename } from 'node:path';
import { RsRoom } from '../js/room.mjs';

const [wasmPath, ...games] = process.argv.slice(2);
const TICKS = Number(process.env.TICKS ?? 3600);
const mod = new WebAssembly.Module(readFileSync(wasmPath));
const dec = new TextDecoder();
let bad = 0;
for (const game of games) {
  const js = JSON.parse(readFileSync(`${game}.shapes.json`, 'utf8'));
  const room = new RsRoom(mod);
  room.open({ map: js.map, base: js, teams: js.players.map((p) => p.team0 ?? p.team) }, 0, true);
  const t0 = typeof js.t0 === 'number' ? js.t0 : 1_794_830_400_000;
  const x = room.x;
  let checked = 0, first = '';
  for (let t = 1; t <= TICKS && !first; t++) {
    room.day(t0 + (t * 1000) / 60);
    room.step();
    const pn = x.room_peek();
    const pk = JSON.parse(dec.decode(new Uint8Array(x.memory.buffer, x.room_out(), pn)));
    const n = x.room_balls();
    const dv = new DataView(x.memory.buffer.slice(x.room_out(), x.room_out() + n));
    const same = (what, a, b) => {
      if (!Object.is(a, b)) first ||= `tick ${t}: ${what} ${a} (bytes) against ${b} (peek)`;
    };
    same('tick', dv.getUint32(0, true), pk.tick);
    same('phase', dv.getUint8(4), pk.phase);
    same('flag lock', dv.getUint32(5, true), pk.flagLock);
    same('balls', dv.getUint8(9), pk.players.length);
    same('length', n, 10 + 36 * pk.players.length);
    pk.players.forEach((p, k) => {
      const o = 10 + 36 * k, f = dv.getUint8(o + 2);
      same(`ball ${k} id`, dv.getUint8(o), p.id);
      same(`ball ${p.id} team`, dv.getUint8(o + 1), p.team);
      same(`ball ${p.id} bot`, (f & 1) !== 0, p.bot);
      same(`ball ${p.id} placed`, (f & 2) !== 0, p.x !== null);
      same(`ball ${p.id} defense`, (f & 4) !== 0, p.defense ?? false);
      same(`ball ${p.id} spare`, (f & 8) !== 0, p.spare);
      same(`ball ${p.id} route known`, (f & 16) !== 0, p.route !== undefined);
      same(`ball ${p.id} alive`, (f & 32) !== 0, p.alive);
      same(`ball ${p.id} carrying`, dv.getInt32(o + 3, true), p.carrying);
      same(`ball ${p.id} keys`, dv.getUint32(o + 7, true), p.keys);
      same(`ball ${p.id} powerups`, dv.getUint32(o + 11, true), p.pu);
      same(`ball ${p.id} route`, dv.getInt32(o + 15, true), p.route ?? -1);
      same(`ball ${p.id} floor`, dv.getUint8(o + 19), p.l);
      same(`ball ${p.id} x`, dv.getFloat64(o + 20, true), p.x ?? 0);
      same(`ball ${p.id} y`, dv.getFloat64(o + 28, true), p.y ?? 0);
      checked++;
    });
  }
  room.close();
  if (first) bad++;
  console.log(`${basename(game)}: ${checked} balls read both ways${first ? `; first difference ${first}` : ', all the same'}`);
}
process.exit(bad ? 1 : 0);
