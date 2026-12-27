/* How a low wall tile ('_', the hurdle a jump clears) is drawn (render.ts drawLowWall): one bar or two, by the low walls
   beside it. The tile has no way of its own (in play each one is a whole-tile box, server-rs bwalls.rs), so a run along
   a row is a bar across, a run down a column the same bar turned, a corner or crossing both, and a low wall alone a
   small block (it looks the same turned). Each arm: [from, to] along it in the tile's own units, and whether it runs
   down (drawn transposed). Pure, so scripts/editor-turn-test.ts checks a turned run draws as the run turned. */
type LowArm = readonly [number, number, boolean];
export function lowWallArms(low: (dx: number, dy: number) => boolean): LowArm[] {
  const l = low(-1, 0), r = low(1, 0), u = low(0, -1), d = low(0, 1);
  const arms: LowArm[] = [];
  if (l || r) arms.push([l ? 0 : 0.08, r ? 1 : 0.92, false]);
  if (u || d) arms.push([u ? 0 : 0.08, d ? 1 : 0.92, true]);
  if (!arms.length) arms.push([0.22, 0.76, false]);
  return arms;
}
