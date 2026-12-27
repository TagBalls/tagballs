const g = globalThis as { __TB_PHYSFIX?: Record<string, boolean>; process?: { env?: Record<string, string | undefined> } };
const LIVE = {
  CORNER_PASS: true,
  /* TOI_TOUCH: an early hit that does touch is taken as at the moment it touches, as planck's continuous pass does:
     the contact's point is the one there (Eggball's splat was drawn 0.11 tiles out from the wall), and at a corner, a
     round post or a rounded end the bounce goes along the normal there (it went 4 to 10 degrees off planck's) */
  TOI_TOUCH: true,
};
type PhysFix = typeof LIVE;
const over: Record<string, boolean> = { ...(g.__TB_PHYSFIX ?? {}) };
for (const s of (g.process?.env?.TB_PHYSFIX ?? '').split(',').filter(Boolean)) {
  const name = s.replace(/^-/, '');
  if (name === 'all') { for (const k of Object.keys(LIVE)) over[k] = !s.startsWith('-'); }
  else over[name] = !s.startsWith('-');
}
export const PHYS_FIX: PhysFix = { ...LIVE };
for (const k of Object.keys(LIVE) as (keyof PhysFix)[]) if (typeof over[k] === 'boolean') PHYS_FIX[k] = over[k];
