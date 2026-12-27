//! Wall pieces (MapDef.shapes: shared/wallShapes.ts), ported: the preset curved and bigger wall pieces placed by their
//! top-left cell ("x,y" → "id:turns" or "id:turns:material"), their polygons (arcs from V8's Math.cos and Math.sin,
//! jsmath.rs, snapped to 1/65536), the cells each covers, and the map with them (map.ts shapeGrid and traceShaped):
//! a covered cell reads as wall ('#') to everything that goes by the grid, a piece's open cells as floor, a piece's
//! material is its covered cells', and the walls' outline runs round each piece's own polygons, every straight edge
//! along a whole tile line cut at every whole point and every piece corner on that line so it cancels against the
//! walls beside it.
//! Pieces are read in the order the map's JSON lists them (serde_json keeps it: Cargo.toml preserve_order), as
//! Object.entries does; one overlapping an earlier one's wall is left out.
use serde_json::Value;
use std::collections::HashMap;

pub type Pt = (f64, f64);

const Q: f64 = 65536.0;
fn snap(v: f64) -> f64 {
    crate::objects::jround(v * Q) / Q
}
const PI: f64 = 3.141592653589793;
/// Math.asin(0.75 / 1.8) as V8 gives it (wallShapes.ts RING_GAP)
const RING_GAP: f64 = 0.42977543130452767;
const RING_R: f64 = 2.5;
const RING_IN: f64 = 1.8;
fn d() -> f64 {
    PI / 180.0
}

/// wallShapes.ts arcSteps
fn arc_steps(r: f64) -> f64 {
    (2.0 * crate::objects::jround(1.5 + 2.0 * r) + 1.0).max(5.0)
}
/// wallShapes.ts arcPts: n segments (by default arcSteps per quarter turn), both ends
pub fn arc_pts(cx: f64, cy: f64, r: f64, a0: f64, a1: f64) -> Vec<Pt> {
    let k = (((a1 - a0).abs() / (PI / 2.0)) * arc_steps(r) - 1e-9).ceil().max(2.0);
    let mut out = vec![];
    let mut i = 0.0;
    while i <= k {
        let a = a0 + ((a1 - a0) * i) / k;
        out.push((snap(cx + r * crate::jsmath::cos(a)), snap(cy + r * crate::jsmath::sin(a))));
        i += 1.0;
    }
    out
}
/// twice the signed area (positive: clockwise on screen)
pub fn area2(poly: &[Pt]) -> f64 {
    let mut s = 0.0;
    for i in 0..poly.len() {
        let (a, b) = (poly[i], poly[(i + 1) % poly.len()]);
        s += a.0 * b.1 - b.0 * a.1;
    }
    s
}
fn tidy_poly(poly: &[Pt]) -> Vec<Pt> {
    let mut out: Vec<Pt> = vec![];
    for &p in poly {
        if out.last().map_or(true, |q| q.0 != p.0 || q.1 != p.1) {
            out.push(p);
        }
    }
    while out.len() > 1 && out[0] == out[out.len() - 1] {
        out.pop();
    }
    if area2(&out) < 0.0 {
        out.reverse();
    }
    out
}
fn cat(parts: Vec<Vec<Pt>>) -> Vec<Pt> {
    parts.into_iter().flatten().collect()
}
fn vex(s: f64) -> Vec<Vec<Pt>> {
    vec![cat(vec![vec![(0.0, 0.0)], arc_pts(0.0, 0.0, s, 0.0, 90.0 * d()), vec![(0.0, 0.0)]])]
}
fn cave(s: f64) -> Vec<Vec<Pt>> {
    vec![cat(vec![vec![(0.0, 0.0)], arc_pts(s, s, s, -90.0 * d(), -180.0 * d())])]
}
fn round_end() -> Vec<Vec<Pt>> {
    vec![cat(vec![vec![(0.0, 0.0), (1.0, 0.0)], arc_pts(0.5, 0.5, 0.5, 0.0, 180.0 * d())])]
}
fn capsule(l: f64) -> Vec<Vec<Pt>> {
    vec![cat(vec![arc_pts(l - 0.5, 0.5, 0.5, -90.0 * d(), 90.0 * d()), arc_pts(0.5, 0.5, 0.5, 90.0 * d(), 270.0 * d())])]
}
fn bump() -> Vec<Vec<Pt>> {
    vec![arc_pts(1.0, 1.0, 1.0, 180.0 * d(), 360.0 * d())]
}
fn pipe() -> Vec<Vec<Pt>> {
    vec![cat(vec![vec![(0.0, 0.0), (0.5, 0.0), (0.5, 1.5)], arc_pts(1.5, 1.5, 1.0, 180.0 * d(), 0.0), vec![(2.5, 0.0), (3.0, 0.0), (3.0, 3.0), (0.0, 3.0)]])]
}
fn pillar(s: f64) -> Vec<Vec<Pt>> {
    let mut a = arc_pts(s / 2.0, s / 2.0, s / 2.0, 0.0, 360.0 * d());
    a.pop();
    vec![a]
}
fn ring_band(a0: f64, a1: f64) -> Vec<Pt> {
    cat(vec![arc_pts(2.5, 2.5, RING_R, a0, a1), arc_pts(2.5, 2.5, RING_IN, a1, a0)])
}
fn ring() -> Vec<Vec<Pt>> {
    vec![ring_band(-PI + RING_GAP, -RING_GAP), ring_band(RING_GAP, PI - RING_GAP)]
}
fn ring_half() -> Vec<Vec<Pt>> {
    vec![ring_band(-PI + RING_GAP, -RING_GAP)]
}
fn lane() -> Vec<Vec<Pt>> {
    vec![cat(vec![arc_pts(3.0, 3.0, 3.0, PI, 1.5 * PI), arc_pts(3.0, 3.0, 2.6, 1.5 * PI, PI)])]
}

/// wallShapes.ts PIECE_LIST: id, size before turning, how many turns it has
const PIECES: [(&str, i64, i64, i64); 16] = [
    ("vex1", 1, 1, 4),
    ("vex2", 2, 2, 4),
    ("vex3", 3, 3, 4),
    ("cave1", 1, 1, 4),
    ("cave2", 2, 2, 4),
    ("cave3", 3, 3, 4),
    ("end", 1, 1, 4),
    ("cap2", 2, 1, 2),
    ("cap3", 3, 1, 2),
    ("bump", 2, 1, 4),
    ("pipe", 3, 3, 4),
    ("pillar2", 2, 2, 1),
    ("pillar3", 3, 3, 1),
    ("ring", 5, 5, 2),
    ("ring1", 5, 2, 4),
    ("lane3", 3, 3, 4),
];
fn build(id: &str) -> Vec<Vec<Pt>> {
    match id {
        "vex1" => vex(1.0),
        "vex2" => vex(2.0),
        "vex3" => vex(3.0),
        "cave1" => cave(1.0),
        "cave2" => cave(2.0),
        "cave3" => cave(3.0),
        "end" => round_end(),
        "cap2" => capsule(2.0),
        "cap3" => capsule(3.0),
        "bump" => bump(),
        "pipe" => pipe(),
        "pillar2" => pillar(2.0),
        "pillar3" => pillar(3.0),
        "ring" => ring(),
        "ring1" => ring_half(),
        _ => lane(),
    }
}
fn piece(id: &str) -> Option<(i64, i64, i64)> {
    PIECES.iter().find(|p| p.0 == id).map(|p| (p.1, p.2, p.3))
}
/// wallShapes.ts normRot
fn norm_rot(id: &str, rot: f64) -> i64 {
    let n = piece(id).map_or(1, |p| p.2) as f64;
    (((crate::objects::jround(rot) % n) + n) % n) as i64
}
/// wallShapes.ts pieceSize
fn piece_size(id: &str, rot: i64) -> (i64, i64) {
    match piece(id) {
        None => (1, 1),
        Some((w, h, _)) => if rot % 2 != 0 { (h, w) } else { (w, h) },
    }
}
/// wallShapes.ts pieceGeom: its solid polygons turned rot quarter turns clockwise, inside its turned size
pub fn piece_geom(id: &str, rot: i64) -> Vec<Vec<Pt>> {
    let Some((w, h, _)) = piece(id) else { return vec![] };
    let r = norm_rot(id, rot as f64);
    let mut polys: Vec<Vec<Pt>> = build(id).iter().map(|p| tidy_poly(p)).collect();
    let (mut ww, mut hh) = (w as f64, h as f64);
    for _ in 0..r {
        polys = polys.into_iter().map(|p| p.into_iter().map(|(x, y)| (hh - y, x)).collect()).collect();
        std::mem::swap(&mut ww, &mut hh);
    }
    polys.iter().map(|p| tidy_poly(p)).collect()
}
/// wallShapes.ts boxArea: a polygon's area inside the box (Sutherland-Hodgman)
pub fn box_area(poly: &[Pt], x0: f64, y0: f64, x1: f64, y1: f64) -> f64 {
    let mut pts: Vec<Pt> = poly.to_vec();
    let cut = |pts: &Vec<Pt>, inside: &dyn Fn(Pt) -> bool, cross: &dyn Fn(Pt, Pt) -> Pt| -> Vec<Pt> {
        let mut out = vec![];
        for i in 0..pts.len() {
            let (a, b) = (pts[i], pts[(i + 1) % pts.len()]);
            let (ia, ib) = (inside(a), inside(b));
            if ia {
                out.push(a);
            }
            if ia != ib {
                out.push(cross(a, b));
            }
        }
        out
    };
    let at_x = |x: f64| move |a: Pt, b: Pt| -> Pt { (x, a.1 + ((b.1 - a.1) * (x - a.0)) / (b.0 - a.0)) };
    let at_y = |y: f64| move |a: Pt, b: Pt| -> Pt { (a.0 + ((b.0 - a.0) * (y - a.1)) / (b.1 - a.1), y) };
    pts = cut(&pts, &|p| p.0 >= x0, &at_x(x0));
    if !pts.is_empty() {
        pts = cut(&pts, &|p| p.0 <= x1, &at_x(x1));
    }
    if !pts.is_empty() {
        pts = cut(&pts, &|p| p.1 >= y0, &at_y(y0));
    }
    if !pts.is_empty() {
        pts = cut(&pts, &|p| p.1 <= y1, &at_y(y1));
    }
    if pts.len() < 3 { 0.0 } else { area2(&pts).abs() / 2.0 }
}
/// wallShapes.ts pieceCover: each cell of the turned piece, 0 open, 1 part wall, 2 all wall
pub fn piece_cover(id: &str, rot: i64) -> Vec<u8> {
    let (w, h) = piece_size(id, rot);
    let polys = piece_geom(id, rot);
    let mut out = vec![0u8; (w * h) as usize];
    for y in 0..h {
        for x in 0..w {
            let a = polys.iter().fold(0.0, |s, p| s + box_area(p, x as f64, y as f64, (x + 1) as f64, (y + 1) as f64));
            out[(y * w + x) as usize] = if a > 1.0 - 1e-4 { 2 } else if a > 1e-4 { 1 } else { 0 };
        }
    }
    out
}

/// a piece placed on the map (wallShapes.ts PlacedPiece)
#[derive(Clone, Debug)]
pub struct Placed {
    pub x: i64,
    pub y: i64,
    pub w: i64,
    pub h: i64,
    pub mat: Option<String>,
    pub polys: Vec<Vec<Pt>>,
    pub cover: Vec<u8>,
}
const MATS: [&str; 6] = ["rubber", "cushion", "sticky", "slick", "metal", "bouncy"];
/// wallShapes.ts parseShapeVal: (id, turns, material)
fn parse_shape_val(v: &Value) -> Option<(String, i64, Option<String>)> {
    let s = v.as_str()?;
    let mut parts = s.split(':');
    let id = parts.next()?;
    let r = parts.next().unwrap_or("");
    let mat = parts.next();
    piece(id)?;
    if r.len() != 1 || !r.chars().all(|c| c.is_ascii_digit()) {
        return None;
    }
    let mat = mat.filter(|m| !m.is_empty() && MATS.contains(m)).map(String::from);
    Some((id.to_string(), norm_rot(id, r.parse::<f64>().ok()?), mat))
}
/// JavaScript's Number(s) for a key's part: digits only here (cleanShapes keeps /^\d{1,4},\d{1,4}$/)
fn js_number(s: &str) -> Option<i64> {
    let t = s.trim();
    if t.is_empty() {
        return Some(0);
    }
    if t.chars().all(|c| c.is_ascii_digit()) { t.parse().ok() } else { None }
}
/// wallShapes.ts placePieces: the pieces that fit the map, in the map's order; one overlapping an earlier one's wall
/// is left out
pub fn place_pieces(shapes: &Value, mw: i64, mh: i64) -> Vec<Placed> {
    let Some(o) = shapes.as_object() else { return vec![] };
    let mut taken = vec![0u8; (mw * mh).max(0) as usize];
    let mut out = vec![];
    for (k, v) in o {
        let Some((id, rot, mat)) = parse_shape_val(v) else { continue };
        let mut it = k.split(',');
        // (k.split(',').map(Number): a third part is ignored)
        let (Some(x), Some(y)) = (it.next().and_then(js_number), it.next().and_then(js_number)) else { continue };
        let (w, h) = piece_size(&id, rot);
        if x + w > mw || y + h > mh {
            continue;
        }
        let cover = piece_cover(&id, rot);
        let clash = (0..h).any(|j| (0..w).any(|i| cover[(j * w + i) as usize] != 0 && taken[((y + j) * mw + x + i) as usize] != 0));
        if clash {
            continue;
        }
        for j in 0..h {
            for i in 0..w {
                if cover[(j * w + i) as usize] != 0 {
                    taken[((y + j) * mw + x + i) as usize] = 1;
                }
            }
        }
        let polys = piece_geom(&id, rot).into_iter().map(|p| p.into_iter().map(|(px, py)| (px + x as f64, py + y as f64)).collect()).collect();
        out.push(Placed { x, y, w, h, mat, polys, cover });
    }
    out
}

/// what the pieces and drawn walls did to the map: the pieces, the drawn walls that are valid (drawn.rs: the old
/// kind), and which cells read as wall because of them (1 a piece's, 2 a drawn wall's)
pub struct Shaped {
    pub pieces: Vec<Placed>,
    pub drawn: Vec<crate::cad::FlatWall>,
    pub cover: Vec<u8>,
}
fn is_diag(c: char) -> bool {
    matches!(c, '7' | '9' | '1' | '3')
}
/// map.ts shapeGrid: each piece's walled cells '#', its open cells floor where they were wall; then each drawn wall's
/// cells '#' where they weren't wall already; None on a map with neither
pub fn shape_grid(def: &Value, grid: &mut [Vec<char>]) -> Option<Shaped> {
    let (h, w) = (grid.len() as i64, grid.first().map_or(0, |r| r.len()) as i64);
    let pieces = place_pieces(&def["shapes"], w, h);
    let drawn = crate::drawn::resolve(def, w as usize, h as usize);
    if pieces.is_empty() && drawn.is_empty() {
        return None;
    }
    let mut cover = vec![0u8; (w * h) as usize];
    for p in &pieces {
        for j in 0..p.h {
            for i in 0..p.w {
                let (x, y) = ((p.x + i) as usize, (p.y + j) as usize);
                if p.cover[(j * p.w + i) as usize] != 0 {
                    grid[y][x] = '#';
                    cover[y * w as usize + x] = 1;
                } else if crate::mapgrid::is_solid(grid[y][x]) || is_diag(grid[y][x]) {
                    grid[y][x] = '.';
                }
            }
        }
    }
    // (a ghost is looks only, and a one-way line lets balls through, so neither is wall on the grid)
    for d in drawn.iter().filter(|d| !d.ghost && d.ow == 0) {
        for k in crate::cad::drawn_cells(d, w as usize, h as usize) {
            let (x, y) = (k % w as usize, k / w as usize);
            if cover[k] != 0 || crate::mapgrid::is_solid(grid[y][x]) || is_diag(grid[y][x]) {
                continue;
            }
            grid[y][x] = '#';
            cover[k] = 2;
        }
    }
    Some(Shaped { pieces, drawn, cover })
}
/// map.ts parseMap: a piece's material on the cells it covers (one without keeps what wallMat gives), then a drawn
/// wall's on the cells that read as wall because of it
pub fn piece_mats(s: &Shaped, w: usize, mat: &mut [u8]) {
    let h = s.cover.len() / w.max(1);
    for d in &s.drawn {
        if d.mat.is_none() {
            continue;
        }
        let code = crate::drawn::mat_code(d.mat);
        for k in crate::cad::drawn_cells(d, w, h) {
            if s.cover[k] == 2 {
                mat[k] = code;
            }
        }
    }
    for p in &s.pieces {
        let Some(m) = p.mat.as_deref() else { continue };
        let code = match m {
            "rubber" => 1,
            "cushion" => 2,
            "sticky" => 3,
            "slick" => 4,
            "metal" => 6,
            _ => 7,
        };
        for j in 0..p.h {
            for i in 0..p.w {
                if p.cover[(j * p.w + i) as usize] != 0 {
                    mat[(p.y + j) as usize * w + (p.x + i) as usize] = code;
                }
            }
        }
    }
}

/// a number's identity as a JavaScript string key ("-0" reads as "0")
fn nk(v: f64) -> u64 {
    (v + 0.0).to_bits()
}
type Edge = (Pt, Pt);
/// a Map with JavaScript's order (a key deleted then set again goes to the end)
#[derive(Default)]
struct Ordered {
    list: Vec<Option<Edge>>,
    at: HashMap<(u64, u64, u64, u64), usize>,
}
impl Ordered {
    fn key(a: Pt, b: Pt) -> (u64, u64, u64, u64) {
        (nk(a.0), nk(a.1), nk(b.0), nk(b.1))
    }
    fn add(&mut self, a: Pt, b: Pt) {
        let rev = Ordered::key(b, a);
        if let Some(i) = self.at.remove(&rev) {
            self.list[i] = None;
        } else {
            let k = Ordered::key(a, b);
            match self.at.get(&k) {
                Some(&i) => self.list[i] = Some((a, b)),
                None => {
                    self.at.insert(k, self.list.len());
                    self.list.push(Some((a, b)));
                }
            }
        }
    }
}
fn tile_outline(c: char, x: f64, y: f64) -> Option<Vec<Pt>> {
    let (tl, tr, br, bl) = ((x, y), (x + 1.0, y), (x + 1.0, y + 1.0), (x, y + 1.0));
    if crate::mapgrid::is_solid(c) {
        return Some(vec![tl, tr, br, bl]);
    }
    match c {
        '7' => Some(vec![tl, tr, bl]),
        '9' => Some(vec![tl, tr, br]),
        '3' => Some(vec![tr, br, bl]),
        '1' => Some(vec![tl, br, bl]),
        _ => None,
    }
}
const SIDE: [(i64, i64); 4] = [(0, -1), (1, 0), (0, 1), (-1, 0)];
fn turn(d: Pt, e: &Edge) -> f64 {
    let n = (e.1 .0 - e.0 .0, e.1 .1 - e.0 .1);
    -(d.0 * n.1 - d.1 * n.0)
}
fn simplify(pts: Vec<Pt>) -> Vec<Pt> {
    let mut out = pts;
    let mut changed = true;
    while changed && out.len() > 3 {
        changed = false;
        let mut res: Vec<Pt> = vec![];
        let n = out.len();
        for i in 0..n {
            let a = *res.last().unwrap_or(&out[n - 1]);
            let b = out[i];
            let c = out[(i + 1) % n];
            let cross = (b.0 - a.0) * (c.1 - b.1) - (b.1 - a.1) * (c.0 - b.0);
            let dot = (b.0 - a.0) * (c.0 - b.0) + (b.1 - a.1) * (c.1 - b.1);
            if cross == 0.0 && dot > 0.0 && res.len() + (n - i) > 3 {
                changed = true;
                continue;
            }
            res.push(b);
        }
        out = res;
    }
    out
}
fn is_int(v: f64) -> bool {
    v.is_finite() && v.fract() == 0.0
}
/// map.ts traceShaped: the wall outline with each piece's polygons in place of its cells' squares
pub fn trace_shaped(grid: &[Vec<char>], s: &Shaped) -> Vec<Vec<Pt>> {
    let (h, w) = (grid.len() as i64, grid[0].len() as i64);
    let real = |x: i64, y: i64| -> char {
        if x < 0 || y < 0 || x >= w || y >= h {
            '#'
        } else if s.cover[(y * w + x) as usize] != 0 {
            '.'
        } else {
            grid[y as usize][x as usize]
        }
    };
    let mut raw: Vec<Edge> = vec![];
    // (piece corners on whole lines: (vertical?, the line) → the other coordinate of each)
    let mut cuts: HashMap<(bool, u64), Vec<f64>> = HashMap::new();
    for y in -1..=h {
        for x in -1..=w {
            let c = real(x, y);
            let Some(poly) = tile_outline(c, x as f64, y as f64) else { continue };
            let solid = crate::mapgrid::is_solid(c);
            for i in 0..poly.len() {
                if solid && crate::mapgrid::is_solid(real(x + SIDE[i].0, y + SIDE[i].1)) {
                    continue;
                }
                raw.push((poly[i], poly[(i + 1) % poly.len()]));
            }
        }
    }
    for pc in &s.pieces {
        for poly in &pc.polys {
            for i in 0..poly.len() {
                let (a, b) = (poly[i], poly[(i + 1) % poly.len()]);
                raw.push((a, b));
                if a.0 == b.0 && is_int(a.0) {
                    let l = cuts.entry((true, nk(a.0))).or_default();
                    l.push(a.1);
                    l.push(b.1);
                }
                if a.1 == b.1 && is_int(a.1) {
                    let l = cuts.entry((false, nk(a.1))).or_default();
                    l.push(a.0);
                    l.push(b.0);
                }
            }
        }
    }
    let mut edges = Ordered::default();
    for &(a, b) in &raw {
        let vert = a.0 == b.0 && is_int(a.0);
        let horiz = a.1 == b.1 && is_int(a.1);
        if !vert && !horiz {
            edges.add(a, b);
            continue;
        }
        let (v0, v1) = if vert { (a.1, b.1) } else { (a.0, b.0) };
        let (lo, hi) = (v0.min(v1), v0.max(v1));
        // (a Set: SameValueZero, first seen first)
        let mut at: Vec<f64> = vec![];
        let mut put = |v: f64, at: &mut Vec<f64>| {
            if !at.iter().any(|&x| x == v) {
                at.push(v);
            }
        };
        let mut v = lo.floor() + 1.0;
        while v < hi {
            put(v, &mut at);
            v += 1.0;
        }
        if let Some(list) = cuts.get(&if vert { (true, nk(a.0)) } else { (false, nk(a.1)) }) {
            for &v in list {
                if v > lo && v < hi {
                    put(v, &mut at);
                }
            }
        }
        if at.is_empty() {
            edges.add(a, b);
            continue;
        }
        if v1 > v0 {
            at.sort_by(|p, q| p.partial_cmp(q).unwrap());
        } else {
            at.sort_by(|p, q| q.partial_cmp(p).unwrap());
        }
        let mut prev = a;
        for v in at {
            let p = if vert { (a.0, v) } else { (v, a.1) };
            edges.add(prev, p);
            prev = p;
        }
        edges.add(prev, b);
    }
    // (the padding ring's outside goes)
    let (fw, fh) = (w as f64, h as f64);
    let on_frame = |p: Pt| p.0 == -1.0 || p.1 == -1.0 || p.0 == fw + 1.0 || p.1 == fh + 1.0;
    for i in 0..edges.list.len() {
        if let Some((a, b)) = edges.list[i] {
            if on_frame(a) && on_frame(b) {
                edges.list[i] = None;
            }
        }
    }
    let live: Vec<(usize, Edge)> = edges.list.iter().enumerate().filter_map(|(i, e)| e.map(|e| (i, e))).collect();
    let mut from: HashMap<(u64, u64), Vec<usize>> = HashMap::new();
    for &(i, e) in &live {
        from.entry((nk(e.0 .0), nk(e.0 .1))).or_default().push(i);
    }
    let mut used = vec![false; edges.list.len()];
    let mut loops = vec![];
    for &(start, _) in &live {
        if used[start] {
            continue;
        }
        let mut pts: Vec<Pt> = vec![];
        let mut e = Some(start);
        while let Some(i) = e.filter(|&i| !used[i]) {
            used[i] = true;
            let (a, b) = edges.list[i].unwrap();
            pts.push(a);
            let pd = (b.0 - a.0, b.1 - a.1);
            let mut options: Vec<usize> = from.get(&(nk(b.0), nk(b.1))).map_or(vec![], |l| l.iter().copied().filter(|&o| !used[o]).collect());
            if options.len() > 1 {
                let list = &edges.list;
                options.sort_by(|&p, &q| turn(pd, &list[p].unwrap()).partial_cmp(&turn(pd, &list[q].unwrap())).unwrap());
            }
            e = options.first().copied();
        }
        let simple = simplify(pts);
        if simple.len() >= 3 {
            loops.push(simple);
        }
    }
    loops
}

/// TB_PIECES_DUMP=<file> (tools/pieces-dump.ts): each map's grid after its pieces, each tile's material and the wall
/// loops as Node's parseMap has them, every loop point the same bits
#[cfg(test)]
mod dump {
    use super::*;
    fn bits(v: &Value) -> f64 {
        f64::from_bits(u64::from_str_radix(v.as_str().unwrap(), 16).unwrap())
    }
    #[test]
    fn pieces_dump() {
        let Ok(path) = std::env::var("TB_PIECES_DUMP") else { return };
        let text = std::fs::read_to_string(path).expect("dump");
        let (mut n, mut bad) = (0, 0);
        for line in text.lines() {
            let case: Value = serde_json::from_str(line).unwrap();
            n += 1;
            let def = &case["def"];
            let mut grid: Vec<Vec<char>> = def["tiles"].as_array().unwrap().iter().map(|r| r.as_str().unwrap().chars().collect()).collect();
            let (w, h) = (grid[0].len() as i32, grid.len() as i32);
            let shaped = shape_grid(def, &mut grid);
            let loops: Vec<Vec<Pt>> = match &shaped {
                Some(s) => trace_shaped(&grid, s),
                None => crate::mapgrid::trace_walls(&grid, w, h).into_iter().map(|lp| lp.into_iter().map(|p| (p.0 as f64, p.1 as f64)).collect()).collect(),
            };
            let mut why = vec![];
            let want_grid: Vec<String> = case["grid"].as_array().unwrap().iter().map(|r| r.as_str().unwrap().to_string()).collect();
            let got_grid: Vec<String> = grid.iter().map(|r| r.iter().collect()).collect();
            if want_grid != got_grid {
                why.push("grid".to_string());
            }
            let mut mat: Vec<u8> = vec![0; (w * h) as usize];
            for (y, r) in grid.iter().enumerate() {
                for (x, &c) in r.iter().enumerate() {
                    mat[y * w as usize + x] = match c {
                        '=' => 1,
                        '~' => 2,
                        '&' => 3,
                        '$' => 4,
                        '#' | '7' | '9' | '1' | '3' => match def["wallMat"][format!("{x},{y}")].as_str() {
                            Some("rubber") => 1,
                            Some("cushion") => 2,
                            Some("sticky") => 3,
                            Some("slick") => 4,
                            Some("metal") => 6,
                            Some("bouncy") => 7,
                            _ => 0,
                        },
                        _ => 0,
                    };
                }
            }
            if let Some(s) = &shaped {
                piece_mats(s, w as usize, &mut mat);
            }
            let want_mat: Vec<u8> = case["mat"].as_array().unwrap().iter().map(|v| v.as_u64().unwrap() as u8).collect();
            if want_mat != mat {
                why.push("materials".to_string());
            }
            let want: Vec<Vec<Pt>> = case["loops"].as_array().unwrap().iter().map(|lp| lp.as_array().unwrap().iter().map(|p| (bits(&p[0]), bits(&p[1]))).collect()).collect();
            if want.len() != loops.len() {
                why.push(format!("{} loops, Node {}", loops.len(), want.len()));
            } else if let Some(k) = (0..want.len()).find(|&k| want[k].len() != loops[k].len() || want[k].iter().zip(&loops[k]).any(|(a, b)| a.0.to_bits() != b.0.to_bits() || a.1.to_bits() != b.1.to_bits())) {
                why.push(format!("loop {k} ({} points, Node {})", loops[k].len(), want[k].len()));
            }
            if !why.is_empty() {
                if bad < 8 {
                    eprintln!("{}: {}", case["name"], why.join("; "));
                }
                bad += 1;
            }
        }
        eprintln!("pieces dump: {} of {n} maps the same", n - bad);
        assert_eq!(bad, 0);
    }
}
