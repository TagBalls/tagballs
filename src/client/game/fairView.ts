
const FAIR_TILES_W = 32;
const FAIR_TILES_H = 20;
/* css px a tile at the classic 1280 × 800 */
const FAIR_TILE_PX = 40;

/* css px per tile for the game's canvas of w × h css px at a zoom (1 for players): the picture fills the canvas and
   never shows more than 32 × 20 tiles at zoom 1 (a canvas off 16:10 shows fewer one way) */
export function viewScale(w: number, h: number, zoom = 1): number {
  return FAIR_TILE_PX * Math.max(w / (FAIR_TILE_PX * FAIR_TILES_W), h / (FAIR_TILE_PX * FAIR_TILES_H)) * zoom;
}

