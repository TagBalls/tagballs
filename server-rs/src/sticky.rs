//! Sticky walls on a top-down map (shared/stretch.ts stickyIndex, stickyNear, stickyTick): the sticky surfaces ('&'
//! sticky, '$' slick, and any wall shape MapDef.wallMat makes sticky or slick) as segments, found once from the traced
//! walls; near one, a ball's velocity is pulled back toward it and dragged along it, and it snaps free past the zone.
//! No state per ball: where it is and how fast it goes (physics.ts applyInput, before the ice spin-out).
//! The traced walls, then drawn walls' sticky edges (drawn.rs) and sticky or slick fixed blocks' (freeobjs.rs).

/// stretch.ts PULL_MAX: the pull never reaches your own acceleration
const PULL_MAX: f64 = 0.92;
/// stretch.ts STICKY_REACH: how far from a segment its cells are listed
const STICKY_REACH: f64 = 1.3;
/// stretch.ts STICKY_GRIPS (MapDef.pieceOpts k: Light, Normal, Strong)
const STICKY_GRIPS: [f64; 3] = [0.6, 1.0, 1.3];

/// PHYS's sticky numbers (constants.ts)
#[derive(Clone, Copy, Debug)]
pub struct StickyPhys {
    pub zone: f64,
    pub pull: f64,
    pub slick_pull: f64,
    pub drag: f64,
    pub slick_drag: f64,
    pub snap: f64,
}

/// stretch.ts StickyIx: segments (ax, ay, bx, by), hold (sticky, not slick), strength (a Float32Array), the segments
/// within reach of each cell
pub struct StickyIx {
    w: i64,
    h: i64,
    seg: Vec<[f64; 4]>,
    hold: Vec<bool>,
    k: Vec<f32>,
    cells: Vec<Vec<u32>>,
    pub phys: StickyPhys,
    /// the players' balls' normal radius (a ball's own comes with each tick: Shrink and Grow change it)
    #[allow(dead_code)]
    pub radius: f64,
}

/// stretch.ts snapK: the nearest of STICKY_GRIPS (the first of equals), 1 when not a number
fn snap_k(v: &serde_json::Value) -> f64 {
    let Some(v) = v.as_f64().filter(|v| v.is_finite()) else { return 1.0 };
    STICKY_GRIPS.iter().copied().fold(STICKY_GRIPS[0], |b, x| if (x - v).abs() < (b - v).abs() { x } else { b })
}

/// stretch.ts stickyIndex for a map with one layer: None when it has no sticky or slick wall
/// (extra: the drawn walls' sticky edges after the loops', each [ax, ay, bx, by, its material code]: drawn.rs)
pub fn index(grid: &[Vec<char>], mat: &[u8], loops: &[Vec<(f64, f64)>], extra: &[[f64; 5]], def: &serde_json::Value, phys: StickyPhys, radius: f64) -> Option<StickyIx> {
    if !mat.iter().any(|&m| m == 3 || m == 4) && extra.is_empty() {
        return None;
    }
    let (w, h) = (grid[0].len() as i64, grid.len() as i64);
    // (the material of the wall tile at (x, y), 0 when it's floor)
    let cell = |x: f64, y: f64| -> u8 {
        let (cx, cy) = (x.floor(), y.floor());
        if cx < 0.0 || cy < 0.0 || cx >= w as f64 || cy >= h as f64 {
            return 0;
        }
        let c = grid[cy as usize][cx as usize];
        if crate::mapgrid::is_solid(c) || matches!(c, '7' | '9' | '1' | '3') { mat[(cy as i64 * w + cx as i64) as usize] } else { 0 }
    };
    let k_at = |x: f64, y: f64| snap_k(&def["pieceOpts"][format!("{},{}", x.floor() as i64, y.floor() as i64)]["k"]);
    let (mut seg, mut hold, mut ks) = (vec![], vec![], vec![]);
    for lp in loops {
        let n = lp.len();
        for i in 0..n {
            let (a, b) = (lp[i], lp[(i + 1) % n]);
            let (ax, ay) = (a.0, a.1);
            let (dx, dy) = (b.0 - ax, b.1 - ay);
            let l = crate::room::js_hypot(dx, dy);
            if l < 1e-9 {
                continue;
            }
            let mut ts = vec![0.0, 1.0];
            for (p0, d) in [(ax, dx), (ay, dy)] {
                if d.abs() < 1e-9 {
                    continue;
                }
                let (lo, hi) = (p0.min(p0 + d), p0.max(p0 + d));
                let mut v = (lo + 1e-9).ceil();
                while v < hi - 1e-9 {
                    ts.push((v - p0) / d);
                    v += 1.0;
                }
            }
            ts.sort_by(|p, q| p.partial_cmp(q).unwrap_or(std::cmp::Ordering::Equal));
            let (nx, ny) = (-dy / l, dx / l);
            for j in 0..ts.len() - 1 {
                if ts[j + 1] - ts[j] < 1e-9 {
                    continue;
                }
                let (mx, my) = (ax + dx * (ts[j] + ts[j + 1]) / 2.0, ay + dy * (ts[j] + ts[j + 1]) / 2.0);
                let front = cell(mx + nx * 0.02, my + ny * 0.02);
                let mt = if front != 0 { front } else { cell(mx - nx * 0.02, my - ny * 0.02) };
                if mt != 3 && mt != 4 {
                    continue;
                }
                // (its strength: the wall tile's own, whichever side of the edge it is)
                let (kx, ky) = if front != 0 { (mx + nx * 0.02, my + ny * 0.02) } else { (mx - nx * 0.02, my - ny * 0.02) };
                seg.push([ax + dx * ts[j], ay + dy * ts[j], ax + dx * ts[j + 1], ay + dy * ts[j + 1]]);
                hold.push(mt == 3);
                ks.push(k_at(kx, ky) as f32);
            }
        }
    }
    for e in extra {
        if e[4] == 3.0 || e[4] == 4.0 {
            seg.push([e[0], e[1], e[2], e[3]]);
            hold.push(e[4] == 3.0);
            ks.push(1.0);
        }
    }
    if seg.is_empty() {
        return None;
    }
    let mut cells: Vec<Vec<u32>> = vec![vec![]; (w * h) as usize];
    for (s, q) in seg.iter().enumerate() {
        let (ax, ay, bx, by) = (q[0], q[1], q[2], q[3]);
        let y0 = 0f64.max((ay.min(by) - STICKY_REACH).floor()) as i64;
        let y1 = ((h - 1) as f64).min((ay.max(by) + STICKY_REACH).floor()) as i64;
        let x0 = 0f64.max((ax.min(bx) - STICKY_REACH).floor()) as i64;
        let x1 = ((w - 1) as f64).min((ax.max(bx) + STICKY_REACH).floor()) as i64;
        for y in y0..=y1 {
            for x in x0..=x1 {
                cells[(y * w + x) as usize].push(s as u32);
            }
        }
    }
    Some(StickyIx { w, h, seg, hold, k: ks, cells, phys, radius })
}

/// stretch.ts StickyNear
pub struct Near {
    gap: f64,
    nx: f64,
    ny: f64,
    hold: bool,
    k: f64,
}

impl StickyIx {
    /// stretch.ts stickyNear: the nearest sticky surface to a ball at (x, y), when its surface is within the zone
    fn near(&self, x: f64, y: f64, rad: f64) -> Option<Near> {
        let (cx, cy) = (x.floor(), y.floor());
        if cx < 0.0 || cy < 0.0 || cx >= self.w as f64 || cy >= self.h as f64 {
            return None;
        }
        let list = &self.cells[(cy as i64 * self.w + cx as i64) as usize];
        let (mut best, mut bs, mut bqx, mut bqy) = (rad + self.phys.zone, usize::MAX, 0.0, 0.0);
        for &s in list {
            let q = &self.seg[s as usize];
            let (ax, ay, dx, dy) = (q[0], q[1], q[2] - q[0], q[3] - q[1]);
            let l2 = dx * dx + dy * dy;
            let t = if l2 > 0.0 { 0f64.max(1f64.min(((x - ax) * dx + (y - ay) * dy) / l2)) } else { 0.0 };
            let (qx, qy) = (ax + dx * t, ay + dy * t);
            let d = ((qx - x) * (qx - x) + (qy - y) * (qy - y)).sqrt();
            if d < best && d > 1e-6 {
                best = d;
                bs = s as usize;
                bqx = qx;
                bqy = qy;
            }
        }
        if bs == usize::MAX {
            return None;
        }
        Some(Near { gap: best - rad, nx: (bqx - x) / best, ny: (bqy - y) / best, hold: self.hold[bs], k: self.k[bs] as f64 })
    }
    /// stretch.ts stickyTick on a ball at (x, y) with velocity (vx, vy) and its own acceleration `accel`, when one is
    /// near: the pull back, the drag along it, the snap as it lets go
    /// (rad: the ball's own radius, physics.ts radiusOf)
    pub fn tick(&self, x: f64, y: f64, rad: f64, vx: f64, vy: f64, accel: f64, dt: f64) -> Option<(f64, f64)> {
        let sn = self.near(x, y, rad)?;
        let p = &self.phys;
        // (stickyHold: 1 at contact, falling off with the square of the gap to 0 at the zone's edge)
        let w = if sn.gap >= p.zone { 0.0 } else { let f = 1.0 - sn.gap.max(0.0) / p.zone; f * f };
        let pull = PULL_MAX.min((if sn.hold { p.pull } else { p.slick_pull }) * sn.k) * accel * w * dt;
        let (mut vx, mut vy) = (vx + sn.nx * pull, vy + sn.ny * pull);
        let (tx, ty) = (-sn.ny, sn.nx);
        let vt = vx * tx + vy * ty;
        let drag = (if sn.hold { p.drag } else { p.slick_drag }) * sn.k * w;
        let dv = vt / (1.0 + drag * dt) - vt;
        vx += tx * dv;
        vy += ty * dv;
        let away = -(vx * sn.nx + vy * sn.ny);
        if p.snap > 0.0 && away > 0.2 && sn.gap < p.zone && sn.gap + away * dt >= p.zone {
            vx -= sn.nx * p.snap;
            vy -= sn.ny * p.snap;
        }
        Some((vx, vy))
    }
}
