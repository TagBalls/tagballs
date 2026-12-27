/* (site only: World's match, never a room's bundle, so a change here leaves the boxes alone: deploy/which.mjs) */
import type { Region, Where } from './regions';

export function farHome(where: Where, seated: Region, boxes: readonly string[], o: { homeOnly?: boolean; spec?: boolean; nobox?: boolean; share: number }): Region | null {
  if (where.picked || o.homeOnly || o.spec || o.nobox || o.share < 1) return null;
  return seated !== where.region && !boxes.includes(where.region) ? where.region : null;
}
