import { parseMap, type MapDef } from '../../shared/map';
import { ArtRenderer, type ArtDraw } from '../game/mapArt';
import { fileSlug, pngFile, pngRaw, classicGameJsonText, toClassicGame, zlibStored } from '../../shared/classicgameExport';
import { zipStore } from '../../shared/zip';
import { drawFeatureIdle, drawStatic } from '../game/render';
import { loadArtImages } from '../game/artImages';
import { imageIdsOf } from '../../shared/mapImages';

export interface ExportFile { name: string; data: Uint8Array; type: string }

const text = (s: string) => new TextEncoder().encode(s);

/* zlib through the browser's own compressor when it has one; stored blocks otherwise */
async function zlib(raw: Uint8Array) {
  if (typeof CompressionStream === 'undefined') return zlibStored(raw);
  try {
    const out = new Response(new Blob([raw as BlobPart]).stream().pipeThrough(new CompressionStream('deflate')));
    return new Uint8Array(await out.arrayBuffer());
  } catch {
    return zlibStored(raw);
  }
}

export const tagballsFile = (def: MapDef): ExportFile => ({ name: `${fileSlug(def.name)}.json`, data: text(JSON.stringify(def, null, 2) + '\n'), type: 'application/json' });

export async function classicgameFiles(def: MapDef): Promise<{ png: ExportFile; json: ExportFile; notes: string[] }> {
  const ex = toClassicGame(def);
  const base = `${fileSlug(def.name)}-classicgame`;
  return {
    png: { name: `${base}.png`, data: pngFile(ex.width, ex.height, await zlib(pngRaw(ex.width, ex.height, ex.rgba))), type: 'image/png' },
    json: { name: `${base}.json`, data: text(classicGameJsonText(ex.json)), type: 'application/json' },
    notes: ex.notes,
  };
}

/* the whole map as the game draws it: 20 px a tile, smaller for big maps so the long side stays near 4000 px */
export async function pictureFile(def: MapDef): Promise<ExportFile> {
  const m = parseMap(def);
  const px = Math.max(2, Math.min(20, Math.floor(4000 / Math.max(m.w, m.h))));
  const c = document.createElement('canvas');
  c.width = m.w * px;
  c.height = m.h * px;
  const g = c.getContext('2d')!;
  /* the map's art in its places (shared/mapArt.ts): floor paint, the pieces, then the rest, still; its photos loaded first */
  await loadArtImages(imageIdsOf(def.art));
  const art = def.art ? new ArtRenderer() : null;
  art?.setArt(def.art, m.w, m.h);
  const ao: ArtDraw = { S: px, sx: 0, sy: 0, W: c.width, H: c.height, t: 0, fx: true, floor: 0, layered: !!m.layers, mask: m, eager: true };
  drawStatic(g, m, px);
  art?.draw(g, 'under', ao);
  g.setTransform(px, 0, 0, px, 0, 0);
  for (const f of m.features) drawFeatureIdle(g, f);
  for (const place of ['over', 'sky'] as const) art?.draw(g, place, ao);
  const blob = await new Promise<Blob>((ok, no) => c.toBlob((b) => (b ? ok(b) : no(new Error('The picture could not be made.'))), 'image/png'));
  return { name: `${fileSlug(def.name)}-picture.png`, data: new Uint8Array(await blob.arrayBuffer()), type: 'image/png' };
}

export async function tagballsZip(def: MapDef): Promise<ExportFile> {
  return { name: `${fileSlug(def.name)}-tagballs.zip`, data: zipStore([tagballsFile(def), await pictureFile(def)]), type: 'application/zip' };
}

export async function classicgameZip(def: MapDef): Promise<ExportFile> {
  const tp = await classicgameFiles(def);
  return { name: `${fileSlug(def.name)}-classicgame.zip`, data: zipStore([tp.png, tp.json]), type: 'application/zip' };
}

export function download(f: ExportFile) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([f.data as BlobPart], { type: f.type }));
  a.download = f.name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
