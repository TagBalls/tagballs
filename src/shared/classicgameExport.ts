import type { MapDef } from './map';
import { hasArt } from './mapArt';
import { COLORS, PORTAL_TEAM } from './classicgameImport';
import { TILE_SWAP, classicgameCompat } from './classicgameCompat';
import { crc32 } from './zip';

type XY = { x: number; y: number };
interface ClassicGameJsonOut {
  info: { name: string; author: string; gameMode?: string };
  switches: Record<string, { toggle: { pos: XY }[] }>;
  fields: Record<string, { defaultState: 'off' | 'on' | 'red' | 'blue' }>;
  portals: Record<string, { destination?: XY; cooldown?: number }>;
  spawnPoints?: { red: (XY & { radius: number })[]; blue: (XY & { radius: number })[] };
  marsballs?: XY[];
}

const RGB: Record<string, [number, number, number]> = {};
for (const [rgb, c] of Object.entries(COLORS)) RGB[c] ??= rgb.split(',').map(Number) as [number, number, number];
const GATE: Record<string, 'off' | 'on' | 'red' | 'blue'> = { g: 'off', k: 'on', h: 'red', j: 'blue' };
const PORTAL_RGB: Record<number, [number, number, number]> = Object.fromEntries(Object.entries(PORTAL_TEAM).map(([rgb, t]) => [t, rgb.split(',').map(Number) as [number, number, number]]));

interface ClassicGameExport {
  width: number;
  height: number;
  rgba: Uint8Array;
  json: ClassicGameJsonOut;
  /* what changed on the way, one short line each */
  notes: string[];
}

export function toClassicGame(def: MapDef): ClassicGameExport {
  const height = def.tiles.length;
  const width = Math.max(0, ...def.tiles.map((r) => r.length));
  const rgba = new Uint8Array(width * height * 4);
  const fields: ClassicGameJsonOut['fields'] = {};
  const marsballs: XY[] = [];
  let unknown = 0;
  const swapEnds = def.mode === 'nf' && def.scoreIn !== 'own';
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    let c = def.tiles[y][x] ?? ' ';
    /* a rally ball tile is a mars ball: in the JSON, on floor */
    if (c === 'Q') {
      marsballs.push({ x, y });
      c = '.';
    }
    const s = TILE_SWAP[c];
    if (s) c = s.to;
    if (swapEnds && (c === '[' || c === ']')) c = c === '[' ? ']' : '[';
    if (GATE[c]) {
      fields[`${x},${y}`] = { defaultState: GATE[c] };
      c = 'gate';
    }
    let rgb = (c === 'p' && PORTAL_RGB[def.tileTeam?.[`${x},${y}`] ?? 0]) || RGB[c];
    if (!rgb) { unknown++; rgb = RGB['.']; }
    const o = (y * width + x) * 4;
    rgba[o] = rgb[0]; rgba[o + 1] = rgb[1]; rgba[o + 2] = rgb[2]; rgba[o + 3] = 255;
  }

  const switches: ClassicGameJsonOut['switches'] = {};
  for (const l of def.links ?? []) {
    const k = `${l.button[0]},${l.button[1]}`;
    const toggle = (switches[k] ??= { toggle: [] }).toggle;
    for (const [x, y] of l.targets) {
      const c = def.tiles[y]?.[x];
      if (c === undefined || !'dD¦¨'.includes(c)) toggle.push({ pos: { x, y } });
    }
  }

  /* portals: a pair is two trips, one each way; a portal that is only an exit keeps just its rest time */
  const portals: ClassicGameJsonOut['portals'] = {};
  const rest = def.portalRest ?? {};
  const trip = (a: readonly number[], d: readonly number[]) => {
    const k = `${a[0]},${a[1]}`;
    portals[k] = { destination: { x: d[0], y: d[1] } };
    if (typeof rest[k] === 'number') portals[k].cooldown = Math.round(rest[k] * 1000);
  };
  const isPortal = (q: readonly number[]) => def.tiles[q[1]]?.[q[0]] === 'p';
  for (const [a, b] of def.portals ?? []) if (isPortal(a) && isPortal(b)) { trip(a, b); trip(b, a); }
  const best = new Map<string, { d: readonly number[]; w: number }>();
  for (const [a, d] of def.oneWay ?? []) {
    const k = `${a[0]},${a[1]}`, w = def.oneWayWeight?.[`${k}>${d[0]},${d[1]}`] ?? 1;
    const b = best.get(k);
    if (!b || w > b.w) best.set(k, { d, w });
  }
  for (const [a] of def.oneWay ?? []) {
    const b = best.get(`${a[0]},${a[1]}`);
    if (b) trip(a, b.d);
  }
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const k = `${x},${y}`;
    if (def.tiles[y][x] !== 'p' || portals[k]) continue;
    if (typeof rest[k] === 'number') portals[k] = { cooldown: Math.round(rest[k] * 1000) };
  }

  const json: ClassicGameJsonOut = { info: { name: def.name.trim() || 'Untitled', author: def.author?.trim() || 'Unknown' }, switches, fields, portals };
  if (def.gravity) json.info.gameMode = 'gravity';
  if (def.spawnZones?.length) {
    const pick = (t: 1 | 2) => def.spawnZones!.filter((z) => z.team === t).map((z) => ({ x: Math.round(z.x), y: Math.round(z.y), radius: z.r }));
    json.spawnPoints = { red: pick(1), blue: pick(2) };
  }
  if (marsballs.length) json.marsballs = marsballs;

  const notes = classicgameCompat(def).issues.map((i) => i.note);
  if (unknown) notes.push(`${unknown} unknown ${unknown === 1 ? 'tile' : 'tiles'} exported as floor`);
  /* map art (shared/mapArt.ts) is looks only: left out, and the map stays compatible */
  if (hasArt(def)) notes.push('Map art left out: ClassicGame maps have none');
  return { width, height, rgba, json, notes };
}

/* ---------- PNG: 8-bit RGB, one row filter byte each ---------- */

/* the scanlines before compression */
export function pngRaw(w: number, h: number, rgba: Uint8Array) {
  const raw = new Uint8Array(h * (w * 3 + 1));
  for (let y = 0, p = 0; y < h; y++) {
    raw[p++] = 0;
    for (let x = 0; x < w; x++) {
      const o = (y * w + x) * 4;
      raw[p++] = rgba[o]; raw[p++] = rgba[o + 1]; raw[p++] = rgba[o + 2];
    }
  }
  return raw;
}

/* a zlib stream of stored (uncompressed) blocks, for when no compressor is at hand */
export function zlibStored(data: Uint8Array) {
  const blocks = Math.max(1, Math.ceil(data.length / 65535));
  const out = new Uint8Array(2 + data.length + blocks * 5 + 4);
  out[0] = 0x78; out[1] = 0x01;
  let p = 2;
  for (let i = 0; i < blocks; i++) {
    const part = data.subarray(i * 65535, (i + 1) * 65535);
    out[p++] = i === blocks - 1 ? 1 : 0;
    out[p++] = part.length & 255; out[p++] = part.length >> 8;
    out[p++] = ~part.length & 255; out[p++] = (~part.length >> 8) & 255;
    out.set(part, p);
    p += part.length;
  }
  let a = 1, b = 0;
  for (let i = 0; i < data.length; i++) { a = (a + data[i]) % 65521; b = (b + a) % 65521; }
  new DataView(out.buffer).setUint32(p, ((b << 16) | a) >>> 0);
  return out;
}

/* wraps a zlib stream of pngRaw's scanlines into a PNG file */
export function pngFile(w: number, h: number, zlib: Uint8Array) {
  const chunk = (type: string, data: Uint8Array) => {
    const c = new Uint8Array(12 + data.length);
    const v = new DataView(c.buffer);
    v.setUint32(0, data.length);
    for (let i = 0; i < 4; i++) c[4 + i] = type.charCodeAt(i);
    c.set(data, 8);
    v.setUint32(8 + data.length, crc32(c.subarray(4, 8 + data.length)));
    return c;
  };
  const ihdr = new Uint8Array(13);
  const v = new DataView(ihdr.buffer);
  v.setUint32(0, w);
  v.setUint32(4, h);
  ihdr[8] = 8; /* bit depth */
  ihdr[9] = 2; /* RGB */
  const parts = [new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib), chunk('IEND', new Uint8Array(0))];
  const out = new Uint8Array(parts.reduce((s, p) => s + p.length, 0));
  let p = 0;
  for (const part of parts) { out.set(part, p); p += part.length; }
  return out;
}

export const classicGameJsonText = (json: ClassicGameJsonOut) => JSON.stringify(json, null, 4) + '\n';

/* file names from the map name: lowercase, with dashes */
export const fileSlug = (name: string) => name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'map';
