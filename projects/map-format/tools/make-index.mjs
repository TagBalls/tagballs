/* node tools/make-index.mjs <folder with pairs> <licence>: writes the catalog index (CATALOG.md) of a folder to the screen */
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { readMap } from '../src/index.mjs';
const [dir, license = 'unknown'] = process.argv.slice(2);
if (!dir) { console.log('node tools/make-index.mjs <folder> <licence>'); process.exit(2); }
const maps = [];
for (const f of fs.readdirSync(dir).filter((n) => n.endsWith('.png')).sort()) {
  const id = f.slice(0, -4), png = fs.readFileSync(path.join(dir, f)), text = fs.readFileSync(path.join(dir, `${id}.json`));
  const m = await readMap(new Uint8Array(png), text.toString('utf8')), has = (c) => m.tiles.includes(c);
  maps.push({ id, name: m.json.info?.name ?? id, author: m.json.info?.author ?? 'unknown', license, mode: has('Y') || has('U') ? 'neutral flag' : 'two flags',
    width: m.width, height: m.height, png: `${path.basename(dir)}/${f}`, json: `${path.basename(dir)}/${id}.json`, sha256: createHash('sha256').update(png).update(text).digest('hex') });
}
console.log(JSON.stringify({ version: 1, maps }, null, 1));
