/* A map in memory: { width, height, tiles, odd, json }.
   tiles: one character a tile, row by row (see pieces.mjs). json: the JSON file as it was, unknown keys too.
   odd: pixels in a color no piece has, by tile number. They are written back unchanged, so opening and saving a file loses nothing. */
import { BY_CHAR, BY_COLOR, nearest } from './pieces.mjs';
import { readPng, writePng } from './png.mjs';
export { PIECES, BY_CHAR } from './pieces.mjs';
export { readPng, writePng, SIDE_MAX } from './png.mjs';
export { check } from './check.mjs';

export const emptyJson = (name = 'Untitled', author = 'Unknown') => ({ info: { name, author, gameMode: 'normal' }, switches: {}, fields: {}, portals: {}, spawnPoints: { red: [], blue: [] }, marsballs: [] });

/* png: a Uint8Array. json: text, an object or nothing. */
export async function readMap(png, json = null) {
  const pic = await readPng(png), odd = {}, notes = [], strange = new Set();
  const data = typeof json === 'string' ? JSON.parse(json) : json;
  if (data !== null && (typeof data !== 'object' || Array.isArray(data))) throw new Error('The JSON file does not hold a map.');
  let tiles = '', off = 0;
  for (let i = 0; i < pic.width * pic.height; i++) {
    const [r, g, b, a] = pic.rgba.subarray(i * 4, i * 4 + 4), exact = a === 255 ? BY_COLOR.get(`${r},${g},${b}`) : undefined;
    if (exact) { tiles += exact.char; continue; }
    odd[i] = [r, g, b, a];
    const near = a < 128 ? BY_CHAR[' '] : nearest(r, g, b);
    if (near) off++; else strange.add(`${r},${g},${b}`);
    tiles += near ? near.char : '#';
  }
  if (off) notes.push(`Pixels a shade off a known color: ${off}. They are read as the nearest piece.`);
  if (strange.size) notes.push(`Unknown colors: ${strange.size}. They are read as wall and kept in the file.`);
  if (!data) notes.push('There is no JSON file, so gates, buttons and portals have no settings.');
  return { width: pic.width, height: pic.height, tiles, odd, json: data ?? emptyJson(), notes };
}

/* gives { png, json }: the bytes of the picture and the text of the JSON file */
export async function writeMap(map) {
  const rgba = new Uint8Array(map.width * map.height * 4);
  if (map.tiles.length !== map.width * map.height) throw new Error('The number of tiles does not fit the size.');
  for (let i = 0; i < map.tiles.length; i++) {
    const piece = BY_CHAR[map.tiles[i]];
    if (!piece) throw new Error(`There is no piece for the character ${JSON.stringify(map.tiles[i])}.`);
    rgba.set(map.odd?.[i] ?? [...piece.rgb, 255], i * 4);
  }
  return { png: await writePng({ width: map.width, height: map.height, rgba }), json: JSON.stringify(map.json, null, 4) + '\n' };
}

/* rows of text to a map, handy for tests and for maps written by a program */
export function fromText(rows, json = emptyJson()) {
  const width = Math.max(...rows.map((r) => r.length));
  return { width, height: rows.length, tiles: rows.map((r) => r.padEnd(width)).join(''), odd: {}, json };
}
export const toText = (map) => Array.from({ length: map.height }, (_, y) => map.tiles.slice(y * map.width, (y + 1) * map.width).trimEnd());
