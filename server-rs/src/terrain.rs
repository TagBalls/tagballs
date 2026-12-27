//! Smooth terrain (shared/terrain.ts, MapDef.terrain): a top-down map's ground as a uniform cubic B-spline over its tile
//! corners' levels (TERRAIN.step tiles each), so its height, slope and curvature are continuous. The physics on it is
//! the ground's (air.rs: rolling on the slope and its curvature, leaving it over a crest or a lip, the flight and the
//! landing over the ground, balls meeting by height), the same code as the ramps', with the terrain's sample added in.
//! None on a gravity map or a multi-layer map, or when every corner is one level.
use serde_json::Value;

/// terrain.ts TERRAIN.step: tiles per level
const STEP: f64 = 0.25;
/// terrain.ts LEVEL_CHARS
const LEVEL_CHARS: &str = "0123456789abcdefghijklmnopqrstuvwxyz";

/// terrain.ts Terrain: corner heights in tiles, (w + 1) × (h + 1), row by row
#[derive(Clone, Debug)]
pub struct Terrain {
    cw: usize,
    ch: usize,
    c: Vec<f64>,
}

/// terrain.ts TerrainSample: height, slope and curvature
#[derive(Clone, Copy, Debug, Default)]
pub struct Ts {
    pub h: f64,
    pub hx: f64,
    pub hy: f64,
    pub hxx: f64,
    pub hxy: f64,
    pub hyy: f64,
}

fn level_of(c: Option<char>) -> f64 {
    c.and_then(|c| LEVEL_CHARS.find(c)).unwrap_or(0) as f64
}

/// terrainOf: the map's terrain, or None (none, all one level, a gravity map, a multi-layer map)
pub fn terrain_of(def: &Value) -> Option<Terrain> {
    let rows = def["terrain"].as_array().filter(|r| !r.is_empty())?;
    let gravity = def["gravity"].as_f64().map_or(false, |g| g != 0.0) || def["gravity"].as_bool() == Some(true);
    if gravity || def["layers"].as_array().map_or(false, |l| !l.is_empty()) {
        return None;
    }
    let tiles = def["tiles"].as_array()?;
    let h = tiles.len();
    let w = tiles.iter().map(|r| r.as_str().map_or(0, |s| s.chars().count())).max().unwrap_or(0);
    let (cw, ch) = (w + 1, h + 1);
    let mut c = vec![0.0f64; cw * ch];
    let mut any = false;
    for y in 0..ch {
        let r: Vec<char> = rows.get(y).and_then(|v| v.as_str()).unwrap_or("").chars().collect();
        for x in 0..cw {
            let v = level_of(r.get(x).copied()) * STEP;
            c[y * cw + x] = v;
            if v != c[0] {
                any = true;
            }
        }
    }
    any.then_some(Terrain { cw, ch, c })
}

/// B-spline weights for t in a cell: values, first differences, second differences
fn weights(t: f64) -> ([f64; 4], [f64; 3], [f64; 2]) {
    let s = 1.0 - t;
    let t2 = t * t;
    let t3 = t2 * t;
    (
        [(s * s * s) / 6.0, (3.0 * t3 - 6.0 * t2 + 4.0) / 6.0, (-3.0 * t3 + 3.0 * t2 + 3.0 * t + 1.0) / 6.0, t3 / 6.0],
        [(s * s) / 2.0, (-2.0 * t2 + 2.0 * t + 1.0) / 2.0, t2 / 2.0],
        [s, t],
    )
}

impl Terrain {
    /// sampleTerrain: everything at (x, y) in tiles
    pub fn sample(&self, x: f64, y: f64) -> Ts {
        let (w, h) = (self.cw as i64 - 1, self.ch as i64 - 1);
        let (xf, yf) = (x.floor(), y.floor());
        let (bx, qx, lx) = weights(x - xf);
        let (by, qy, ly) = weights(y - yf);
        let (xi, yi) = (xf as i64, yf as i64);
        let mut ix = [0usize; 5];
        let mut iy = [0usize; 5];
        for k in 0..5 {
            let (a, b) = (xi - 1 + k as i64, yi - 1 + k as i64);
            ix[k] = (if a < 0 { 0 } else if a > w { w } else { a }) as usize;
            iy[k] = (if b < 0 { 0 } else if b > h { h } else { b }) as usize;
        }
        let (c, cw) = (&self.c, self.cw);
        let (mut sh, mut hx, mut hy, mut hxx, mut hxy, mut hyy) = (0.0f64, 0.0f64, 0.0f64, 0.0f64, 0.0f64, 0.0f64);
        for j in 0..4 {
            let r = iy[j] * cw;
            let (p0, p1, p2, p3) = (c[r + ix[0]], c[r + ix[1]], c[r + ix[2]], c[r + ix[3]]);
            let (d0, d1, d2) = (p1 - p0, p2 - p1, p3 - p2);
            let v = bx[0] * p0 + bx[1] * p1 + bx[2] * p2 + bx[3] * p3;
            let vx = qx[0] * d0 + qx[1] * d1 + qx[2] * d2;
            let vxx = lx[0] * (d1 - d0) + lx[1] * (d2 - d1);
            sh += by[j] * v;
            hx += by[j] * vx;
            hxx += by[j] * vxx;
            if j < 3 {
                let r2 = iy[j + 1] * cw;
                let (e0, e1, e2, e3) = (c[r2 + ix[0]] - p0, c[r2 + ix[1]] - p1, c[r2 + ix[2]] - p2, c[r2 + ix[3]] - p3);
                hy += qy[j] * (bx[0] * e0 + bx[1] * e1 + bx[2] * e2 + bx[3] * e3);
                hxy += qy[j] * (qx[0] * (e1 - e0) + qx[1] * (e2 - e1) + qx[2] * (e3 - e2));
            }
        }
        for j in 0..2 {
            let (ra, rb, rc) = (iy[j] * cw, iy[j + 1] * cw, iy[j + 2] * cw);
            let mut s = 0.0f64;
            for i in 0..4 {
                s += bx[i] * (c[rc + ix[i]] - 2.0 * c[rb + ix[i]] + c[ra + ix[i]]);
            }
            hyy += ly[j] * s;
        }
        Ts { h: sh, hx, hy, hxx, hxy, hyy }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn a_ramp_of_levels() {
        // (a straight ramp of levels stays a straight ramp: slope one level a tile, no curvature, inside it)
        let t = terrain_of(&serde_json::json!({ "tiles": ["....", "....", "...."], "terrain": ["01234", "01234", "01234", "01234"] })).unwrap();
        let s = t.sample(2.5, 1.5);
        assert!((s.h - 0.625).abs() < 1e-12 && (s.hx - 0.25).abs() < 1e-12 && s.hy == 0.0 && s.hxx.abs() < 1e-12);
        assert!(terrain_of(&serde_json::json!({ "tiles": [".."], "terrain": ["000", "000"] })).is_none());
    }
}
