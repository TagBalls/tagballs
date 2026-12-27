//! Drawn walls (MapDef.drawn: old polylines and CAD shapes, resolved by cad.rs as cad.ts resolveDrawn does) in the
//! room, as parseMap and createWorld have them:
//! - shapeGrid: each wall's cells (drawnCells: every cell its edges touch, and inside a closed one) read as wall where
//!   they were not ('#', cover 2), with its material there (cover 2 cells only); a ghost (looks only) and a one-way
//!   line are not wall on the grid;
//! - traceShaped: those cells count as floor for the tile outline (the drawn wall is its own body);
//! - createWorld: on the walls body after the tile loops, a chain each (a closed one a loop, then a loop per hole; not
//!   a ghost nor a one-way line), every hit taking its own material (physics.ts fixtureMat: the edge's own of a path's
//!   per-edge materials, else the wall's, 0 plain; never the tile's); a one-way line an edge per segment on the
//!   one-way body, passable toward its side (you must cross all the way, as the one-way tiles: sim.rs `oneway`);
//! - a deadly one pops a ball touching its edge, as a spike does (room.ts tileRules; cad.rs DeadlyIndex);
//! - sticky and slick ones grip as sticky walls (stretch.ts stickyIndex: each edge its own material).
//! Movable drawn shapes are props (contraptions.ts), not walls: a map with one stays out until they're ported.
use crate::cad::{FlatWall, Mat};
use serde_json::Value;

/// MAT_CODE of a material (0 plain)
pub fn mat_code(m: Option<Mat>) -> u8 {
    match m {
        Some(Mat::Rubber) => 1,
        Some(Mat::Cushion) => 2,
        Some(Mat::Sticky) => 3,
        Some(Mat::Slick) => 4,
        Some(Mat::Ice) => 5,
        Some(Mat::Metal) => 6,
        Some(Mat::Bouncy) => 7,
        None => 0,
    }
}
/// MapDef.drawn as this port plays it: any; a movable shape (movable.ts movablesOf's drawn ones are props) on a map
/// whose props it plays (contraptions.rs map_ok: the walls leave them out, fixed_drawn_of)
pub fn playable(def: &Value) -> bool {
    crate::cad::movables_of(def).drawn.is_empty() || crate::room::contraptions::map_ok(def)
}
/// the ground's drawn walls (resolveDrawn over fixedDrawn)
pub fn resolve(def: &Value, w: usize, h: usize) -> Vec<FlatWall> {
    crate::cad::resolve_drawn(&crate::cad::fixed_drawn_of(def, 0), w, h)
}
/// a wall that is a body on the walls body (not looks only, not a one-way line)
pub fn solid(d: &FlatWall) -> bool {
    !d.ghost && !(d.ow != 0 && !d.closed)
}
/// the material of edge i of a wall's outline (a path's own, else the wall's)
pub fn edge_mat(d: &FlatWall, i: usize) -> u8 {
    match d.em.as_ref().and_then(|em| em.get(i).copied()) {
        Some(Some(m)) => mat_code(Some(m)),
        _ => mat_code(d.mat),
    }
}
/// stretch.ts stickyIndex's drawn walls: each edge of a sticky or slick one (holes too, the wall's own material),
/// [ax, ay, bx, by, material code]
pub fn sticky_edges(list: &[FlatWall]) -> Vec<[f64; 5]> {
    let mut out = vec![];
    let sticky = |m: Option<Mat>| matches!(m, Some(Mat::Sticky) | Some(Mat::Slick));
    for d in list {
        if !solid(d) || !(sticky(d.mat) || d.em.as_ref().map_or(false, |em| em.iter().any(|m| sticky(*m)))) {
            continue;
        }
        let mut edges = |pts: &[(f64, f64)], closed: bool, own: bool| {
            let n = if closed { pts.len() } else { pts.len().saturating_sub(1) };
            for i in 0..n {
                let (a, b) = (pts[i], pts[(i + 1) % pts.len()]);
                let mt = if own { edge_mat(d, i) } else { mat_code(d.mat) };
                out.push([a.0, a.1, b.0, b.1, mt as f64]);
            }
        };
        edges(&d.pts, d.closed, true);
        for h in d.holes.as_deref().unwrap_or(&[]) {
            edges(h, true, false);
        }
    }
    out
}
/// physics.ts buildBodies' one-way drawn lines: an edge per segment, (a, b, the way through n, the line's c)
pub fn oneway_edges(list: &[FlatWall]) -> Vec<((f64, f64), (f64, f64), f64, f64, f64)> {
    let mut out = vec![];
    for d in list {
        if d.ow == 0 || d.closed || d.ghost {
            continue;
        }
        for i in 0..d.pts.len().saturating_sub(1) {
            let (a, b) = (d.pts[i], d.pts[i + 1]);
            let (dx, dy) = (b.0 - a.0, b.1 - a.1);
            let l = (dx * dx + dy * dy).sqrt();
            if l < 1e-6 {
                continue;
            }
            let ow = d.ow as f64;
            let (nx, ny) = ((-dy / l) * ow, (dx / l) * ow);
            out.push((a, b, nx, ny, a.0 * nx + a.1 * ny));
        }
    }
    out
}
