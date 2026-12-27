import { fromClassicGame, type ImportResult } from '../../shared/classicgameImport';
import { api } from './api';
import { fortunateId } from '../../shared/fortunate';

/* Reads a PNG's exact pixel colors (no color management, no premultiplying). */
async function pixels(blob: Blob) {
  const bmp = await createImageBitmap(blob, { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
  const c = document.createElement('canvas');
  c.width = bmp.width;
  c.height = bmp.height;
  const g = c.getContext('2d', { willReadFrequently: true })!;
  g.drawImage(bmp, 0, 0);
  return { w: bmp.width, h: bmp.height, data: g.getImageData(0, 0, bmp.width, bmp.height).data };
}

/* A Fortunate Maps link (or just its number): the server fetches and reads it (server/fortunate.ts) */
type FortunateImport = ImportResult & { id: string; url: string };
export async function importFortunate(input: string): Promise<FortunateImport> {
  const id = fortunateId(input);
  if (!id) throw new Error('Paste a Fortunate Maps link, like fortunatemaps.herokuapp.com/map/79800, or just its number.');
  const r = await api<Partial<ImportResult> & { url: string; png?: string; json?: unknown; name?: string; author?: string }>(`/import/fortunate/${id}`);
  if (r.def) return { def: r.def, warnings: r.warnings ?? [], errors: r.errors ?? [], id, url: r.url };
  /* a server from before it read maps itself (mid-deploy): read the files here */
  const bytes = Uint8Array.from(atob(r.png ?? ''), (c) => c.charCodeAt(0));
  const px = await pixels(new Blob([bytes], { type: 'image/png' }));
  return { ...fromClassicGame(px.w, px.h, px.data, r.json as never, { name: r.name || undefined, author: r.author || undefined, source: 'via Fortunate Maps', url: r.url }), id, url: r.url };
}

export async function importFiles(files: FileList | File[]): Promise<ImportResult> {
  const list = [...files];
  const png = list.find((f) => f.type === 'image/png' || f.name.toLowerCase().endsWith('.png'));
  const js = list.find((f) => f.name.toLowerCase().endsWith('.json'));
  if (!png) throw new Error('Choose the map’s PNG file, and its JSON file if it has one.');
  const px = await pixels(png);
  let json = null;
  if (js) {
    try {
      json = JSON.parse(await js.text());
    } catch {
      throw new Error('That JSON file could not be read.');
    }
  }
  /* the JSON's own name wins over the file's, as in scripts/import-tbmaps.ts */
  const named = typeof json?.info?.name === 'string' && json.info.name.trim() && !/^untitled$/i.test(json.info.name.trim());
  return fromClassicGame(px.w, px.h, px.data, json, { name: named ? undefined : png.name.replace(/\.png$/i, ''), source: 'ClassicGame map files' });
}
