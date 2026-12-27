/* The 2D minimap (game/minimap2d.ts, shared/minimap.ts): the switch while it's being built. Off: no minimap in 2D, no
   Minimap rule, map setting or player setting, and the game behaves exactly as before. */
const MINIMAP2D_LIVE: boolean = true;
/* (dev and tests turn it on before it's live: globalThis.__TB_MINIMAP2D = true, set before the app loads) */
export const minimap2dLive = () => MINIMAP2D_LIVE || (globalThis as { __TB_MINIMAP2D?: boolean }).__TB_MINIMAP2D === true;
