import assert from 'node:assert/strict';
import fs from 'node:fs';
import { check, emptyJson, fromText, PIECES, readMap, toText, writeMap } from '../src/index.mjs';
const bad = (m) => check(m).filter((f) => f.level === 'bad').map((f) => f.text);

/* every piece goes out and comes back */
const all = fromText([PIECES.map((p) => p.char).join('')]), f = await writeMap(all), back = await readMap(f.png, f.json);
assert.equal(back.tiles, all.tiles); assert.deepEqual(back.notes, []);

/* a color no piece has, and a JSON key nobody knows, are kept */
const odd = fromText(['###', '#.#', '###'], { ...emptyJson(), later: { a: 1 } }); odd.odd = { 4: [1, 200, 77, 255] };
const o = await writeMap(odd), again = await readMap(o.png, o.json);
assert.deepEqual(again.odd, odd.odd); assert.deepEqual(again.json.later, { a: 1 }); assert.equal(again.notes.length, 1);
assert.deepEqual((await writeMap(again)).png, o.png);

/* the example has no faults, and each fault is found when we make it */
const read = () => readMap(new Uint8Array(fs.readFileSync(new URL('../examples/four-gates.png', import.meta.url))), fs.readFileSync(new URL('../examples/four-gates.json', import.meta.url), 'utf8'));
assert.deepEqual(bad(await read()), []);
const small = (rows, json) => fromText(rows, { ...emptyJson(), ...json });
assert.deepEqual(bad(small(['#####', '#R.B#', '#####'])), []);
assert.deepEqual(bad(small(['#####', '#...#', '#####'])).includes('There is no flag.'), true);
assert.deepEqual(bad(small(['#####', '#R#B#', '#####'])), ['There is no way from the red flag to the blue flag.']);
assert.deepEqual(bad(small(['#####', '#R.B.', '#####'])), ['A ball can leave the map here.']);
assert.deepEqual(bad(small(['######', '#RpB.#', '######'])), ['A portal leads nowhere.']);
assert.deepEqual(bad(small(['######', '#RpB.#', '######'], { portals: { '2,1': { destination: { x: 0, y: 0 } } } })), ['A portal leads into a wall.']);
await assert.rejects(readMap(new Uint8Array([1, 2, 3])), /not a PNG/);
assert.equal(toText(all).length, 1);
console.log('All tests passed.');
