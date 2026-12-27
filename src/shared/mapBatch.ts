import { decodePng } from './png';
import { fromClassicGame } from './classicgameImport';
import { DRAFT_MAX, MAP_SIDE_MAX, draftShapeError, validateMap, type MapDef } from './map';
import { cleanTitle } from './mapTitles';
import { contentHash, FOLDER_NAME_MAX } from './mapFiles';
import { blockedText } from './slurs';
import type { ZipEntry } from './zip';

const MB = 1024 * 1024;
/* the limits, as the help panel states them */
export const BATCH_LIMITS = {
  /* a .zip's own size */
  archiveBytes: 100 * MB,
  /* files (or zip entries) looked at, folders included */
  entries: 2000,
  /* one PNG or JSON, unpacked */
  fileBytes: 4 * MB,
  /* everything read, unpacked */
  totalBytes: 200 * MB,
  /* folders deep */
  depth: 12,
} as const;

export interface BatchFile { path: string; size: number; read(): Promise<Uint8Array> }
export interface BatchSkip { path: string; reason: string }
export interface BatchMap {
  /* its place in the list */
  n: number;
  /* the files it came from, as found */
  files: string[];
  folder: string | null;
  kind: 'classic' | 'tagballs';
  name: string;
  /* null when it can't be read into a map at all (too big to decode) */
  def: MapDef | null;
  w: number;
  h: number;
  /* what reading it changed (unknown colors became wall, ...) */
  warnings: string[];
  /* the map check's errors (validateMap): it saves, but won't publish until they're fixed */
  problems: string[];
  /* why it can't be saved at all; such rows can't be ticked */
  blocked: string | null;
  hash: string;
}

const SYSTEM = /^(\.|__MACOSX$|Thumbs\.db$|desktop\.ini$)/i;
const ARCHIVE = /\.(zip|rar|7z|tar|gz|tgz|bz2|xz|zst|jar|cab|iso|dmg)$/i;

/* A path split into its folders and file name, or why it's refused. */
function safePath(raw: string): { parts: string[] } | { reason: string } {
  if (typeof raw !== 'string' || !raw) return { reason: 'no name' };
  if (/[\x00-\x1f\x7f]/.test(raw)) return { reason: 'its name has control characters' };
  const p = raw.replace(/\\/g, '/');
  if (p.startsWith('/') || /^[a-z]:/i.test(p)) return { reason: 'absolute paths aren’t read' };
  /* (a doubled slash is one; a trailing one is a folder entry, with an empty name) */
  const parts = p.split('/').filter((s, i, a) => s !== '' || i === a.length - 1);
  if (parts.some((s) => s === '..' || s === '.')) return { reason: 'paths with .. aren’t read' };
  if (parts.length - 1 > BATCH_LIMITS.depth) return { reason: `more than ${BATCH_LIMITS.depth} folders deep` };
  return { parts };
}

const noHalfPair = (s: string) => (/[\uD800-\uDBFF]$/.test(s) ? s.slice(0, -1).trimEnd() : s);
/* a map's name as the editor keeps a typed one: spaces collapsed, trimmed, at most 40 characters */
export const cleanImportName = (s: unknown) => noHalfPair(cleanTitle(String(s ?? '').replace(/[\x00-\x1f\x7f]/g, ' ')));
/* a folder's name as My maps keeps one (server/mapFiles.ts cleanName) */
const cleanFolderName = (s: unknown) => noHalfPair(String(s ?? '').replace(/[\x00-\x1f\x7f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, FOLDER_NAME_MAX).trim());

const extOf = (f: string) => (/\.([a-z0-9]+)$/i.exec(f)?.[1] ?? '').toLowerCase();
const baseOf = (f: string) => f.replace(/\.[a-z0-9]+$/i, '');
const sentence = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

interface Group { dir: string[]; base: string; png?: BatchFile; json?: BatchFile; tb?: boolean }

/* Sorts files into groups (same folder, same base name, any case) and the ones skipped by their names alone. */
function groupFiles(files: BatchFile[]): { groups: Group[]; skipped: BatchSkip[] } {
  const skipped: BatchSkip[] = [];
  const by = new Map<string, Group>();
  for (const f of files) {
    const sp = safePath(f.path);
    if ('reason' in sp) { skipped.push({ path: f.path, reason: sentence(sp.reason) }); continue; }
    const name = sp.parts[sp.parts.length - 1];
    if (!name) continue;
    if (sp.parts.some((s) => SYSTEM.test(s))) { skipped.push({ path: f.path, reason: 'Hidden or system file' }); continue; }
    if (ARCHIVE.test(name)) { skipped.push({ path: f.path, reason: 'Archives inside archives aren’t opened' }); continue; }
    const ext = extOf(name);
    if (ext !== 'png' && ext !== 'json' && ext !== 'tbmap') { skipped.push({ path: f.path, reason: 'Not a map file (.png, .json)' }); continue; }
    if (f.size > BATCH_LIMITS.fileBytes) { skipped.push({ path: f.path, reason: `Over ${BATCH_LIMITS.fileBytes / MB} MB` }); continue; }
    const dir = sp.parts.slice(0, -1);
    const base = baseOf(name);
    const key = `${dir.join('/').toLowerCase()}/${base.toLowerCase()}`;
    const g = by.get(key) ?? { dir, base };
    by.set(key, g);
    const slot = ext === 'png' ? 'png' : 'json';
    if (g[slot]) { skipped.push({ path: f.path, reason: `Another file is also ${base}.${slot}` }); continue; }
    g[slot] = f;
    if (ext === 'tbmap') g.tb = true;
  }
  const groups = [...by.values()].sort((a, b) => [...a.dir, a.base].join('/').localeCompare([...b.dir, b.base].join('/'), undefined, { numeric: true, sensitivity: 'base' }));
  return { groups, skipped };
}

/* the PNG's size from its header, before decoding anything */
function pngSize(b: Uint8Array): { w: number; h: number } | null {
  if (b.length < 24 || b[0] !== 137 || b[1] !== 80 || b[2] !== 78 || b[3] !== 71) return null;
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  return { w: dv.getUint32(16), h: dv.getUint32(20) };
}

const isTagBalls = (j: unknown): j is MapDef => !!j && typeof j === 'object' && !Array.isArray(j) && Array.isArray((j as MapDef).tiles);

/* Reads every map in a set of files. Slow parts yield to the page every ~12 ms; onProgress(done, total) per group. */
export async function scanBatch(files: BatchFile[], opts: { onProgress?(done: number, total: number): void; stop?(): boolean } = {}): Promise<{ maps: BatchMap[]; skipped: BatchSkip[] }> {
  const { groups, skipped } = groupFiles(files);
  const maps: BatchMap[] = [];
  let total = 0;
  const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());
  let t0 = now();
  const breathe = async () => {
    if (now() - t0 < 12) return;
    await new Promise((r) => setTimeout(r, 0));
    t0 = now();
  };
  const read = async (f: BatchFile) => {
    if (total + f.size > BATCH_LIMITS.totalBytes) throw new Error(`Past the ${BATCH_LIMITS.totalBytes / MB} MB read limit`);
    const b = await f.read();
    total += b.length;
    if (b.length > BATCH_LIMITS.fileBytes) throw new Error(`Over ${BATCH_LIMITS.fileBytes / MB} MB`);
    return b;
  };
  const readJson = async (f: BatchFile): Promise<unknown> => {
    const b = await read(f);
    try {
      return JSON.parse(new TextDecoder().decode(b));
    } catch {
      throw new Error('The JSON could not be read');
    }
  };
  const folderOf = (g: Group) => (g.dir.length ? cleanFolderName(g.dir[g.dir.length - 1]) || null : null);
  const nameFrom = (j: string | undefined, g: Group) => cleanImportName(j) || cleanImportName(g.base) || 'Imported map';

  /* first the JSONs: which groups are TagBalls maps (their pictures are passed over below) */
  const parsed = new Map<Group, unknown>();
  const tbKeys = new Set<string>();
  const gkey = (dir: string[], base: string) => `${dir.join('/').toLowerCase()}/${base.toLowerCase()}`;
  for (const g of groups) {
    if (opts.stop?.()) break;
    if (!g.json) continue;
    try {
      const j = await readJson(g.json);
      parsed.set(g, j);
      if (isTagBalls(j)) tbKeys.add(gkey(g.dir, g.base));
    } catch (e) {
      skipped.push({ path: g.json.path, reason: (e as Error).message });
      if (g.png) skipped.push({ path: g.png.path, reason: `Its ${g.base}.json could not be read` });
      g.json = undefined;
      g.png = undefined;
    }
    await breathe();
  }

  let done = 0;
  for (const g of groups) {
    if (opts.stop?.()) break;
    opts.onProgress?.(done++, groups.length);
    if (!g.json && !g.png) continue;
    const j = parsed.get(g);
    try {
      if (g.json && isTagBalls(j)) {
        if (g.png) skipped.push({ path: g.png.path, reason: `Picture of ${g.base}.json` });
        const name = nameFrom(typeof j.name === 'string' ? j.name : undefined, g);
        const def: MapDef = { links: [], portals: [], ...j, id: 'new', name };
        const shape = draftShapeError(def);
        const w = Array.isArray(def.tiles) ? Math.max(0, ...def.tiles.map((r) => (typeof r === 'string' ? r.length : 0))) : 0;
        const h = Array.isArray(def.tiles) ? def.tiles.length : 0;
        const bytes = shape ? 0 : JSON.stringify({ map: def, folder: 0 }).length;
        const blocked = shape ?? (bytes > DRAFT_MAX ? `Too large to save (${(bytes / MB).toFixed(1)} MB; ${(DRAFT_MAX / MB).toFixed(1)} MB at most)` : null);
        maps.push({ n: maps.length, files: [g.json.path], folder: folderOf(g), kind: 'tagballs', name, def: shape ? null : def, w, h, warnings: nameWarnings(name), problems: blocked ? [] : validateMap(def), blocked, hash: shape ? '' : contentHash(def.mode, def.tiles) });
      } else if (g.json && g.png) {
        if (g.tb) throw new Error('Not a TagBalls map');
        if (!j || typeof j !== 'object' || Array.isArray(j)) throw new Error('Not a classic map’s JSON');
        const info = (j as { info?: { name?: unknown } }).info;
        const jn = typeof info?.name === 'string' && !/^untitled$/i.test(info.name.trim()) ? info.name : undefined;
        const name = nameFrom(jn, g);
        const bytes = await read(g.png);
        const size = pngSize(bytes);
        if (!size) throw new Error('That is not a PNG image');
        const files = [g.png.path, g.json.path];
        if (size.w > MAP_SIDE_MAX || size.h > MAP_SIDE_MAX) {
          maps.push({ n: maps.length, files, folder: folderOf(g), kind: 'classic', name, def: null, w: size.w, h: size.h, warnings: [], problems: [], blocked: `Too big: ${size.w} by ${size.h} (${MAP_SIDE_MAX} a side at most)`, hash: '' });
        } else {
          const px = await decodePng(bytes);
          await breathe();
          const r = fromClassicGame(px.w, px.h, px.data, j as never, { name, source: 'ClassicGame map files' });
          const def = r.def;
          const blocked = draftShapeError(def) ?? (JSON.stringify({ map: def, folder: 0 }).length > DRAFT_MAX ? 'Too large to save' : null);
          maps.push({ n: maps.length, files, folder: folderOf(g), kind: 'classic', name, def, w: px.w, h: px.h, warnings: [...r.warnings.map(sentence), ...nameWarnings(name)], problems: r.errors, blocked, hash: contentHash(def.mode, def.tiles) });
        }
      } else if (g.json) {
        skipped.push({ path: g.json.path, reason: g.tb ? 'Not a TagBalls map' : `No ${g.base}.png beside it` });
      } else if (g.png) {
        const pic = /-picture$/i.exec(g.base) ? gkey(g.dir, g.base.replace(/-picture$/i, '')) : null;
        skipped.push({ path: g.png.path, reason: pic && tbKeys.has(pic) ? `Picture of ${g.base.replace(/-picture$/i, '')}.json` : `No ${g.base}.json beside it` });
      }
    } catch (e) {
      const why = sentence((e as Error).message.replace(/\.$/, ''));
      for (const f of [g.png, g.json]) if (f) skipped.push({ path: f.path, reason: why });
    }
    await breathe();
  }
  opts.onProgress?.(groups.length, groups.length);
  return { maps, skipped };
}

function nameWarnings(name: string) {
  return blockedText(name) ? ['The name has words that can’t be used. Rename it to publish'] : [];
}

/* Duplicates: a map the account already has (by content hash), or an earlier one in the same import. */
export function duplicateOf(maps: BatchMap[], account: Map<string, string>): Map<number, string> {
  const out = new Map<number, string>();
  const seen = new Map<string, string>();
  for (const m of maps) {
    if (!m.hash) continue;
    const had = account.get(m.hash);
    if (had !== undefined) out.set(m.n, `Already in your maps as ${had}`);
    else if (seen.has(m.hash)) out.set(m.n, `Same map as ${seen.get(m.hash)}`);
    else seen.set(m.hash, m.name);
  }
  return out;
}

/* a file or folder name from a map or folder name: no slashes or characters file systems refuse, at most 60 */
function exportBase(name: string): string {
  const s = noHalfPair(String(name ?? '').normalize('NFC').replace(/[\x00-\x1f\x7f/\\:*?"<>|]+/g, '-').replace(/\s+/g, ' ').replace(/^[\s.-]+|[\s.]+$/g, '').slice(0, 60).trim());
  return s || 'map';
}

/* Export all's files: each map as name.json (TagBalls' own format, as the editor's single export writes it), in a
   folder named after its My maps folder; names made unique within a folder. Import reads this layout back. */
export function exportEntries(items: { def: MapDef; folder: string | null }[]): ZipEntry[] {
  const enc = new TextEncoder();
  const used = new Map<string, Set<string>>();
  const out: ZipEntry[] = [];
  for (const it of items) {
    const dir = it.folder ? exportBase(it.folder) : '';
    const taken = used.get(dir.toLowerCase()) ?? new Set<string>();
    used.set(dir.toLowerCase(), taken);
    const b = exportBase(it.def.name);
    let name = b;
    for (let i = 2; taken.has(name.toLowerCase()); i++) name = `${b} ${i}`;
    taken.add(name.toLowerCase());
    out.push({ name: `${dir ? `${dir}/` : ''}${name}.json`, data: enc.encode(JSON.stringify(it.def, null, 2) + '\n') });
  }
  return out;
}
