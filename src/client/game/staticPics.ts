/* The map's still pictures (render.ts ensureLayer): the whole-map layer and the sharp pieces drawn over it, and what a
   frame has to build again. Pure, so scripts/static-pics-test.ts checks it without a browser.
   Building the whole-map layer is the costly part (grand-tour at 6x CPU: about 1 s), so it is built only when what it
   shows changes: never for a start-over of the same map (client.ts resync) and, when the frame is drawn from pieces,
   never for a change of the frame's size (Auto's pixel steps): the low-res layer under the pieces does not depend on it. */

type PicKeys = { layer: string; chunk: string };

/* want: the layer's pixels a tile; sharp: the frame's; chunked: drawn from pieces; rest: the looks it is keyed on */
export function picKeys(id: string, want: number, sharp: number, chunked: boolean, rest: string): PicKeys {
  const layer = `${id}:${want}:${chunked ? 'c' : sharp}:${rest}`;
  return { layer, chunk: `${layer}:${sharp}` };
}

/* 'all': the layer and the pieces; 'chunks': the pieces only; '': nothing */
export function picPlan(had: PicKeys & { built: boolean }, want: PicKeys): 'all' | 'chunks' | '' {
  if (!had.built || had.layer !== want.layer) return 'all';
  return had.chunk !== want.chunk ? 'chunks' : '';
}

/* a new map for the renderer keeps the pictures when it is the same map def started over (a resync parses the same def
   object again); any other def, an edit included, is a new object and builds them again */
export function keepsPictures(prevDef: object | null | undefined, nextDef: object, built: boolean): boolean {
  return built && !!prevDef && prevDef === nextDef;
}
