//! One-way walls (the tiles E W N S, passable going east, west, north or south, and the diagonal ones L H C M, going
//! ↗ ↖ ↘ ↙: map.ts ONEWAY_DIR), as shared/physics.ts buildBodies makes them: edges on the one-way body (the one the
//! drawn one-way lines use, sim.rs `oneway`), a wall only to what comes at them from beyond.
//! - A diagonal one: an edge corner to corner across its tile, square to its way, made as the grid is read (before the
//!   drawn lines' edges).
//! - A straight one: an edge on the side of its tile it lets you out of; tiles in a run along that side (same way, same
//!   line, next to each other) share one edge. The runs, by way and line in the order each first appears reading the
//!   map row by row, each sorted along the line, after the drawn lines' edges.
//! - Not solid in the outline (map.ts isSolidChar): the walls' loops pass them; a ball never spawns or lands a Swap or
//!   Blink on one (Room.spawnClear, physics.ts clearAt, moves.rs).

/// map.ts ONEWAY_DIR: a one-way wall's way through (unit; the diagonals Math.SQRT1_2)
pub fn dir(c: char) -> Option<(f64, f64)> {
    let r2 = std::f64::consts::FRAC_1_SQRT_2;
    Some(match c {
        'E' => (1.0, 0.0),
        'W' => (-1.0, 0.0),
        'N' => (0.0, -1.0),
        'S' => (0.0, 1.0),
        'L' => (r2, -r2),
        'H' => (-r2, -r2),
        'C' => (r2, r2),
        'M' => (-r2, r2),
        _ => return None,
    })
}

/// an edge (a, b) and its way through (nx, ny) with c: beyond it is (position · n) − c > 0
pub type Edge = ((f64, f64), (f64, f64), f64, f64, f64);

/// JS Math.sign
fn sign(v: f64) -> f64 {
    if v > 0.0 { 1.0 } else if v < 0.0 { -1.0 } else { v }
}

/// the one-way tiles' edges: (the diagonal ones', made while reading the grid; the straight runs', made after the drawn
/// lines)
pub fn tile_edges(grid: &[Vec<char>]) -> (Vec<Edge>, Vec<Edge>) {
    let mut diag = vec![];
    // (owRuns: by way and line, in first-seen order; each its cells along the line)
    let mut runs: Vec<((f64, f64), i64, Vec<i64>)> = vec![];
    for (y, row) in grid.iter().enumerate() {
        for (x, &c) in row.iter().enumerate() {
            let Some(od) = dir(c) else { continue };
            if od.0 != 0.0 && od.1 != 0.0 {
                let (cx, cy) = (x as f64 + 0.5, y as f64 + 0.5);
                let (tx, ty) = (sign(-od.1) * 0.5, sign(od.0) * 0.5);
                diag.push(((cx - tx, cy - ty), (cx + tx, cy + ty), od.0, od.1, cx * od.0 + cy * od.1));
            } else {
                let line = if od.0 != 0.0 { x as i64 + if od.0 > 0.0 { 1 } else { 0 } } else { y as i64 + if od.1 > 0.0 { 1 } else { 0 } };
                let at = if od.0 != 0.0 { y as i64 } else { x as i64 };
                match runs.iter_mut().find(|r| r.0 == od && r.1 == line) {
                    Some(r) => r.2.push(at),
                    None => runs.push((od, line, vec![at])),
                }
            }
        }
    }
    let mut straight = vec![];
    for (d, line, mut at) in runs {
        at.sort();
        let l = line as f64;
        let mut i = 0;
        while i < at.len() {
            let mut j = i;
            while j + 1 < at.len() && at[j + 1] == at[j] + 1 {
                j += 1;
            }
            let (a, b) = (at[i] as f64, (at[j] + 1) as f64);
            let (p, q) = if d.0 != 0.0 { ((l, a), (l, b)) } else { ((a, l), (b, l)) };
            // (c: line × (n.x || n.y))
            let k = if d.0 != 0.0 { d.0 } else { d.1 };
            straight.push((p, q, d.0, d.1, l * k));
            i = j + 1;
        }
    }
    (diag, straight)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn runs_join_along_a_side_and_diagonals_cross_their_tile() {
        let g: Vec<Vec<char>> = ["....", ".EE.", ".E..", "..L."].iter().map(|r| r.chars().collect()).collect();
        let (d, s) = tile_edges(&g);
        // (E at (1,1) and (1,2) share the line x = 2, rows 1 to 3; (2,1) is its own on x = 3)
        assert_eq!(s.len(), 2);
        assert_eq!(s[0].0, (2.0, 1.0));
        assert_eq!(s[0].1, (2.0, 3.0));
        assert_eq!(s[0].4, 2.0);
        assert_eq!(s[1].0, (3.0, 1.0));
        assert_eq!(s[1].1, (3.0, 2.0));
        // (L, way ↗: tx = sign(r2)·0.5, ty = sign(r2)·0.5, so (2, 3) to (3, 4))
        assert_eq!(d.len(), 1);
        assert_eq!(d[0].0, (2.0, 3.0));
        assert_eq!(d[0].1, (3.0, 4.0));
    }
    /// the tile maps of rust-tiles (one-way walls; doors, swap pads, exits, the gravity pieces' tiles and magnet walls)
    /// through the whole custom-game map check and the catalog's (custom.rs map_problem, rotations.rs playable), as
    /// custom-check opens each
    #[test]
    fn tile_maps_open_as_custom_games() {
        for text in TILE_MAPS {
            let m: serde_json::Value = serde_json::from_str(text).unwrap();
            // (the Eggball one: mode_playable)
            assert!(crate::room::rotations::playable(&m) || crate::room::rotations::mode_playable(&m), "{} rotations", m["id"]);
            assert_eq!(crate::room::custom::map_problem(&m), None, "{}", m["id"]);
        }
    }
    const TILE_MAPS: [&str; 11] = [include_str!("../maps/ow-ctf.json"), include_str!("../maps/ow-nf.json"), include_str!("../maps/ow-spawn.json"), include_str!("../maps/door-ctf.json"), include_str!("../maps/door-nf.json"), include_str!("../maps/door-blink.json"), include_str!("../maps/pad-ctf.json"), include_str!("../maps/pad-nf.json"), include_str!("../maps/mix-ctf.json"), include_str!("../maps/mix-nf.json"), include_str!("../maps/mix-egg.json")];
}
