/* node tools/check.mjs map.png [map.json]: draws the map as text and lists its faults */
import fs from 'node:fs';
import { check, readMap, toText } from '../src/index.mjs';
const [png, json = png?.replace(/\.png$/i, '.json')] = process.argv.slice(2);
if (!png) { console.log('node tools/check.mjs map.png [map.json]'); process.exit(2); }
const map = await readMap(new Uint8Array(fs.readFileSync(png)), fs.existsSync(json) ? fs.readFileSync(json, 'utf8') : null);
console.log(toText(map).join('\n'));
console.log(`${map.json.info?.name ?? 'No name'} by ${map.json.info?.author ?? 'unknown'}, ${map.width} by ${map.height}`);
for (const n of map.notes) console.log('note:', n);
const faults = check(map);
for (const f of faults) console.log(`${f.level}: ${f.text}`, f.at.slice(0, 5).map((p) => `(${p})`).join(' '));
if (!faults.length) console.log('No faults found.');
process.exit(faults.some((f) => f.level === 'bad') ? 1 : 0);
