import type { MapDef } from '../../shared/map';
import { applyPatch, diffMap, type MapPatch } from '../../shared/mapPatch';

export interface OpenedCopy {
  doc: string;
  /* a kept copy's id, or null: this device's copy */
  id: number | null;
  /* what the Open changed (null: nothing) */
  change: MapPatch | null;
  /* saves to skip first: a live session's save already on its way holds the map before it */
  skip: number;
}

/* before: the map as it was; opened: the map the Open made of it */
export const openedCopy = (doc: string, id: number | null, before: MapDef, opened: MapDef, skip: number): OpenedCopy => ({ doc, id, change: diffMap(before, opened), skip });

/* whether a saved map holds the opened copy: putting the Open's changes on it changes nothing */
export const holdsCopy = (o: OpenedCopy, saved: MapDef) => !o.change || !diffMap(saved, applyPatch(saved, o.change));
