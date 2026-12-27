/* Box movement's art (shared/boxy.ts): a little squash and stretch on the box. Stretched tall (and as much thinner)
   while it rises or falls fast; squashed flat for a moment as it lands, by how hard. Each box remembers its last
   speed to see a landing, by ball id. The scale keeps the area, and render.ts draws it from the box's bottom. */
const mem = new Map<number, { vy: number; at: number; k: number; seen: number }>();
const LAND_MS = 170;

export function boxLook(id: number, vy: number, now = performance.now()): { sx: number; sy: number } {
  let m = mem.get(id);
  if (!m || now - m.seen > 500) mem.set(id, (m = { vy, at: 0, k: 0, seen: now }));
  /* a landing: falling fast a moment ago, all but stopped now */
  if (Math.abs(m.vy) > 4 && Math.abs(vy) < 1.5) {
    m.at = now;
    m.k = Math.min(1, (Math.abs(m.vy) - 3) / 10);
  }
  m.vy = vy;
  m.seen = now;
  if (mem.size > 64) for (const [k, v] of mem) if (now - v.seen > 2000) mem.delete(k);
  const stretch = Math.min(0.16, Math.max(0, Math.abs(vy) - 1.5) * 0.014);
  const age = (now - m.at) / LAND_MS;
  const squash = age < 1 ? m.k * 0.24 * Math.sin(Math.PI * Math.min(1, age * 1.4)) * (1 - age * 0.5) : 0;
  const sy = 1 + stretch - squash;
  return { sx: 1 / sy, sy };
}
