use super::*;

/// a ball takes the floor plane while its centre is no more than this far BELOW the floor (deeper it is in a hole and
/// falls on; pushed back up it would pop out of a hole it fell into)
pub const UNDER: f32 = BALL_RADIUS * 0.5;
/// a face takes a ball whose centre is at most this far behind the face's line (a fast ball sinks into a face in one
/// tick before the contact pushes it back: up to 0.3 at 45.96 tiles/s; a ball past a one-tile wall's middle is on the
/// other side)
pub const BEHIND: f32 = 0.5;
/// how deep a face's piece reaches behind the face (its ends cut at 45 degrees so it stays inside the solid at a
/// diagonal's tip): deeper than BEHIND, so the front is the piece's nearest side wherever the filter lets a ball meet it
pub const FACE_DEPTH: f32 = 1.0;
/// a ball's soft continuous collision (rapier soft CCD prediction, tiles): contacts are made this far ahead along the
/// ball's motion, so a ball falling at up to 120 tiles/s (2 tiles a tick) meets the floor or a wall top instead of
/// passing through; 25% over that
pub const BALL_SOFT_CCD: f32 = 120.0 * DT * 1.25;
/// the ticks ahead a ball approaching a wall's side above the top may meet it (Support::side_meets)
pub const RIM_TICKS: f32 = 1.0;
/// control only (Support::band_rim true, tests): a ball over a wall's edge band meets the rim while it is within
/// BALL_RADIUS + this of it where it is now (never a tick ahead). Not in the shipped build: band_rim is false there
#[cfg(test)]
pub const RIM_SLACK: f32 = 0.01;
/// how high a face's or corner's side piece stands: from the top up by a radius and soft CCD's reach, so a ball above
/// the top that the filter lets meet it meets an upright side (a level normal), never the face piece's top edge (the
/// rim: round 10, handover-01). The filter keeps every ball whose centre is over the wall (or that passes over it) from
/// it, and every ball whose centre is at or under the top (the face piece's, unchanged)
pub const SIDE_TOP: f32 = WALL_HEIGHT + BALL_RADIUS + BALL_SOFT_CCD;

/// collider user_data of the statics: the floor plane, the top plane, a floor slab and a wall cuboid (bodies that are
/// not balls only); FEATURE + i: face i, then the corners
const FLOOR_PLANE: u128 = 1;
const TOP_PLANE: u128 = 2;
const SLAB: u128 = 3;
const WALLBOX: u128 = 4;
const FEATURE: u128 = 16;

type R4 = (i32, i32, i32, i32);

fn dims(grid: &[Vec<char>]) -> (i32, i32) {
    (grid.iter().map(|r| r.len()).max().unwrap_or(0) as i32, grid.len() as i32)
}

/// greedy rectangles (x0, y0, x1, y1), x1 and y1 exclusive: rows first, then grown down while the whole span fits.
/// Row then column order: a pure function of the map
pub fn rects(grid: &[Vec<char>], f: impl Fn(Cell) -> bool) -> Vec<R4> {
    let (gw, gh) = dims(grid);
    let ok = |x: i32, y: i32| f(cell_at(grid, x, y));
    let mut used = vec![vec![false; gw as usize]; gh as usize];
    let mut out = vec![];
    for y in 0..gh {
        let mut x = 0;
        while x < gw {
            if !ok(x, y) || used[y as usize][x as usize] {
                x += 1;
                continue;
            }
            let mut x1 = x;
            while x1 < gw && ok(x1, y) && !used[y as usize][x1 as usize] {
                x1 += 1;
            }
            let mut y1 = y + 1;
            while y1 < gh && (x..x1).all(|i| ok(i, y1) && !used[y1 as usize][i as usize]) {
                y1 += 1;
            }
            for row in used.iter_mut().take(y1 as usize).skip(y as usize) {
                for u in row.iter_mut().take(x1 as usize).skip(x as usize) {
                    *u = true;
                }
            }
            out.push((x, y, x1, y1));
            x = x1;
        }
    }
    out
}

/// a diagonal tile's solid triangle and its open triangle ('7' top left, '9' top right, '3' bottom right, '1' bottom
/// left: mapgrid's tile_outline)
pub fn diag(d: char, x: i32, y: i32) -> ([(i32, i32); 3], [(i32, i32); 3]) {
    let (tl, tr, br, bl) = ((x, y), (x + 1, y), (x + 1, y + 1), (x, y + 1));
    match d {
        '7' => ([tl, tr, bl], [tr, br, bl]),
        '9' => ([tl, tr, br], [tl, br, bl]),
        '3' => ([tr, br, bl], [tl, tr, bl]),
        _ => ([tl, br, bl], [tl, tr, br]),
    }
}

fn mat(c: ColliderBuilder) -> ColliderBuilder {
    c.friction(WALL_FRICTION).restitution(RESTITUTION)
}

fn cuboid(r: R4, z0: f32, z1: f32) -> ColliderBuilder {
    let (w, h) = ((r.2 - r.0) as f32, (r.3 - r.1) as f32);
    mat(ColliderBuilder::cuboid(w * 0.5, h * 0.5, (z1 - z0) * 0.5)).translation(Vector::new(r.0 as f32 + w * 0.5, r.1 as f32 + h * 0.5, (z0 + z1) * 0.5))
}

fn hull(pts: &[(f32, f32)], z0: f32, z1: f32) -> ColliderBuilder {
    let v: Vec<Vector> = pts.iter().flat_map(|&(x, y)| [Vector::new(x, y, z0), Vector::new(x, y, z1)]).collect();
    mat(ColliderBuilder::convex_hull(&v).expect("convex piece"))
}

fn prism(t: [(i32, i32); 3], z0: f32, z1: f32) -> ColliderBuilder {
    hull(&t.map(|(x, y)| (x as f32, y as f32)), z0, z1)
}

const R2: f32 = std::f32::consts::FRAC_1_SQRT_2;
/// outward normals of the outline's eight directions: up (-y), right, down, left, then a diagonal's open side for
/// '7', '9', '3', '1'
const NORMALS: [[f32; 2]; 8] = [[0.0, -1.0], [1.0, 0.0], [0.0, 1.0], [-1.0, 0.0], [R2, R2], [-R2, R2], [-R2, -R2], [R2, -R2]];

/// a straight run of the wall outline: from a to b (b's x larger, or y for an upright run), outward normal n, unit
/// tangent t (a to b), length
#[derive(Clone, Debug, PartialEq)]
pub struct Face {
    pub a: [i32; 2],
    pub b: [i32; 2],
    pub dir: u8,
    pub n: [f32; 2],
    pub t: [f32; 2],
    pub len: f32,
}

impl Face {
    /// (s along the run from a, d in front of it) of a point
    fn sd(&self, x: f32, y: f32) -> (f32, f32) {
        let (px, py) = (x - self.a[0] as f32, y - self.a[1] as f32);
        (px * self.t[0] + py * self.t[1], px * self.n[0] + py * self.n[1])
    }
    /// the centre's foot is on the run and the centre is in front of it, or at most BEHIND past it
    fn takes(&self, x: f32, y: f32) -> bool {
        let (s, d) = self.sd(x, y);
        s >= 0.0 && s <= self.len && d >= -BEHIND
    }
    fn through(&self, p: [i32; 2]) -> bool {
        let on = match self.dir {
            0 | 2 => p[1] == self.a[1],
            1 | 3 => p[0] == self.a[0],
            4 | 6 => p[0] + p[1] == self.a[0] + self.a[1],
            _ => p[0] - p[1] == self.a[0] - self.a[1],
        };
        let k = if self.dir == 1 || self.dir == 3 { 1 } else { 0 };
        on && p[k] >= self.a[k] && p[k] <= self.b[k]
    }
}

/// does a cell's solid part cover its side (0 top, 1 right, 2 bottom, 3 left) whole
fn covers(c: Cell, side: u8) -> bool {
    match c {
        Cell::Full => true,
        Cell::Diag(d) => matches!((d, side), ('7', 0 | 3) | ('9', 0 | 1) | ('3', 1 | 2) | ('1', 2 | 3)),
        _ => false,
    }
}

/// the wall outline as straight runs: every unit edge between solid and not solid (and every diagonal's slant), merged
/// along a line while the next edge starts where the last ended. Sorted by (direction, line, start): a pure function of
/// the map
pub fn faces(grid: &[Vec<char>]) -> Vec<Face> {
    let (gw, gh) = dims(grid);
    // (dir, line key, start, a, b)
    let mut e: Vec<(u8, i32, i32, [i32; 2], [i32; 2])> = vec![];
    for y in 0..gh {
        for x in 0..gw {
            let c = cell_at(grid, x, y);
            for (side, (nx, ny), a, b) in [(0u8, (x, y - 1), [x, y], [x + 1, y]), (1, (x + 1, y), [x + 1, y], [x + 1, y + 1]), (2, (x, y + 1), [x, y + 1], [x + 1, y + 1]), (3, (x - 1, y), [x, y], [x, y + 1])] {
                if covers(c, side) && !covers(cell_at(grid, nx, ny), (side + 2) % 4) {
                    let (key, start) = if side % 2 == 0 { (a[1], a[0]) } else { (a[0], a[1]) };
                    e.push((side, key, start, a, b));
                }
            }
            if let Cell::Diag(d) = c {
                let (dir, a, b) = match d {
                    '7' => (4u8, [x, y + 1], [x + 1, y]),
                    '9' => (5, [x, y], [x + 1, y + 1]),
                    '3' => (6, [x, y + 1], [x + 1, y]),
                    _ => (7, [x, y], [x + 1, y + 1]),
                };
                let key = if dir == 4 || dir == 6 { a[0] + a[1] } else { a[0] - a[1] };
                e.push((dir, key, a[0], a, b));
            }
        }
    }
    e.sort();
    let mut runs: Vec<(u8, [i32; 2], [i32; 2])> = vec![];
    let mut last_key = None;
    for (dir, key, _, a, b) in e {
        match runs.last_mut() {
            Some(r) if last_key == Some((dir, key)) && r.2 == a => r.2 = b,
            _ => runs.push((dir, a, b)),
        }
        last_key = Some((dir, key));
    }
    runs.into_iter()
        .map(|(dir, a, b)| {
            let n = NORMALS[dir as usize];
            let (dx, dy) = (b[0] - a[0], b[1] - a[1]);
            let (t, len) = if dir < 4 { ([dx.signum() as f32, dy.signum() as f32], (dx + dy) as f32) } else { ([R2, dy.signum() as f32 * R2], dx as f32 * std::f32::consts::SQRT_2) };
            Face { a, b, dir, n, t, len }
        })
        .collect()
}

/// a face's piece: the run as its front, FACE_DEPTH behind it (half its length if shorter), its ends cut at 45 degrees
fn face_piece(f: &Face, depth: f32, z0: f32, top: f32) -> ColliderBuilder {
    let d = depth.min(f.len * 0.5);
    let (a, b) = ((f.a[0] as f32, f.a[1] as f32), (f.b[0] as f32, f.b[1] as f32));
    let back = |p: (f32, f32), along: f32| (p.0 - f.n[0] * d + f.t[0] * along, p.1 - f.n[1] * d + f.t[1] * along);
    if f.len > 2.0 * d {
        hull(&[a, b, back(b, -d), back(a, d)], z0, top)
    } else {
        hull(&[a, b, back(a, d)], z0, top)
    }
}

/// the balls' contact filter: which plane, face or corner a ball may touch, from where its centre is
#[derive(Clone)]
pub struct Support {
    pub grid: Vec<Vec<Cell>>,
    pub faces: Vec<Face>,
    /// a corner: its point and the faces whose run passes through it (ends or middle)
    pub corners: Vec<([i32; 2], Vec<u32>)>,
    /// round 5 measurement only: candidate W2 (faces met unfiltered, no corners, the top plane by the floor's rule)
    pub w2: bool,
    /// how many ticks ahead a ball approaching a side above the top may meet it (RIM_TICKS); 0 only in controls: then
    /// only where it is now
    pub rim_ticks: f32,
    /// false (built): a ball over the edge band (centre less than a radius in front, above the top) meets the side
    /// piece too, and is put out level (dropped 0.1 short of a top at 29.353: most |vx| 0.43, ends 1.5 tiles out);
    /// true only in controls (r7_wall_top_edge_owner_rule): the rim there, where the ball is now, which throws the same
    /// ball out at 2.07 tiles/s to 7.5 tiles out, as one cuboid does, and fails r4_side_landing_at_a_cuboid_seam
    pub band_rim: bool,
}

impl Support {
    /// the solid shape at a point (a wall tile, a diagonal's solid half)
    pub fn solid(&self, x: f32, y: f32) -> bool {
        self.top_of(x, y) == Some(1)
    }

    /// 1 over a wall tile or a diagonal's solid half, 0 over floor, none over an empty tile or outside the map
    fn top_of(&self, px: f32, py: f32) -> Option<u32> {
        let (x, y) = (px.floor(), py.floor());
        let c = if x < 0.0 || y < 0.0 { Cell::Empty } else { self.grid.get(y as usize).and_then(|r| r.get(x as usize)).copied().unwrap_or(Cell::Empty) };
        let (fx, fy) = (px - x, py - y);
        match c {
            Cell::Empty => None,
            Cell::Open => Some(0),
            Cell::Full => Some(1),
            Cell::Diag(d) => Some(match d {
                '7' => fx + fy < 1.0,
                '3' => fx + fy > 1.0,
                '9' => fx > fy,
                _ => fy > fx,
            } as u32),
        }
    }

    /// the level (0 floor, 1 top) a ball centred at p rests on, or none (over an empty tile or outside the map, or more
    /// than UNDER below the level)
    pub fn level(&self, p: [f32; 3]) -> Option<u32> {
        let top = self.top_of(p[0], p[1])?;
        let top = if top == 1 && p[2] < WALL_HEIGHT - UNDER { 0 } else { top };
        if p[2] < top as f32 * WALL_HEIGHT - UNDER {
            return None;
        }
        Some(top)
    }

    fn over_top(&self, side: bool, d: f32, wn: f32, z: f32, vz: f32) -> bool {
        let band = self.band_rim && d < BALL_RADIUS;
        if !side {
            #[cfg(test)]
            {
                let h = z - WALL_HEIGHT;
                return band && d * d + h * h < (BALL_RADIUS + RIM_SLACK) * (BALL_RADIUS + RIM_SLACK);
            }
            #[cfg(not(test))]
            return false;
        }
        !band && self.side_meets(d, wn, z, vz)
    }

    pub(crate) fn side_meets(&self, d: f32, wn: f32, z: f32, vz: f32) -> bool {
        let b = z - BALL_RADIUS - WALL_HEIGHT;
        if b < 0.0 {
            return true;
        }
        let vz = vz - GRAVITY * DT;
        if d < BALL_RADIUS || vz >= 0.0 || self.rim_ticks <= 0.0 {
            return false;
        }
        let tb = b / -vz;
        tb <= DT * self.rim_ticks && d + wn * tb > 0.0
    }

    /// may a ball centred at p moving at v meet the static feature `which` (a collider's user_data) this tick
    pub fn ball_meets(&self, which: u128, p: [f32; 3], v: [f32; 3]) -> bool {
        match which {
            FLOOR_PLANE => self.level(p) == Some(0),
            TOP_PLANE if self.w2 => self.level(p) == Some(1),
            TOP_PLANE => self.solid(p[0], p[1]) && p[2] >= WALL_HEIGHT,
            SLAB | WALLBOX => false,
            _ if self.w2 => true,
            _ => {
                let i = (which - FEATURE) as usize;
                let n = self.faces.len() + self.corners.len();
                // a feature's piece (0..top) under the top, its side piece (top..SIDE_TOP) over it
                let (i, side) = if i >= n { (i - n, true) } else { (i, false) };
                if side && p[2] <= WALL_HEIGHT {
                    return false;
                }
                if let Some(f) = self.faces.get(i) {
                    let d = f.sd(p[0], p[1]).1;
                    if !f.takes(p[0], p[1]) {
                        return false;
                    }
                    if p[2] <= WALL_HEIGHT {
                        return true;
                    }
                    // above the top: behind the face's line the centre is over the wall (the top plane's); in front,
                    // over the edge band the rim (the face piece's top edge) where it is now, else the side piece
                    d >= 0.0 && self.over_top(side, d, v[0] * f.n[0] + v[1] * f.n[1], p[2], v[2])
                } else {
                    let (c, through) = &self.corners[i - self.faces.len()];
                    if self.solid(p[0], p[1]) || through.iter().any(|&k| self.faces[k as usize].takes(p[0], p[1])) {
                        return false;
                    }
                    if p[2] <= WALL_HEIGHT {
                        return true;
                    }
                    // above the top past a convex corner: the corner's upright as a wall, by the faces' rule
                    let (dx, dy) = (p[0] - c[0] as f32, p[1] - c[1] as f32);
                    let dc = (dx * dx + dy * dy).sqrt();
                    let wn = if dc > 0.0 { (v[0] * dx + v[1] * dy) / dc } else { 0.0 };
                    self.over_top(side, dc, wn, p[2], v[2])
                }
            }
        }
    }
}

impl PhysicsHooks for Support {
    fn filter_contact_pair(&self, ctx: &PairFilterContext) -> Option<SolverFlags> {
        let (a, b) = (&ctx.colliders[ctx.collider1], &ctx.colliders[ctx.collider2]);
        if a.parent().is_some() == b.parent().is_some() {
            // two moving bodies (a hook of a body's own), or two statics: not this filter's to refuse
            return Some(SolverFlags::COMPUTE_RIGID_IMPULSES);
        }
        let (stat, other, body) = if a.parent().is_none() { (a.user_data, b, ctx.rigid_body2) } else { (b.user_data, a, ctx.rigid_body1) };
        let yes = Some(SolverFlags::COMPUTE_RIGID_IMPULSES);
        if other.shape().as_ball().is_none() {
            return if stat == SLAB || stat == WALLBOX { yes } else { None };
        }
        let rb = &ctx.bodies[body?];
        let (t, v) = (rb.translation(), rb.linvel());
        // judged where the ball is now (round 7: round 5's "higher of now and a tick ago" was removed: with soft CCD on
        // balls no drop goes through without it, 0 of 24 at 13.4 to 150 tiles/s in r4_drop_speeds and
        // hard_landings_do_not_go_through, box 2)
        self.ball_meets(stat, [t.x, t.y, t.z], [v.x, v.y, v.z]).then_some(SolverFlags::COMPUTE_RIGID_IMPULSES)
    }
}

/// the Space of a map's tiles: the two planes, wall cuboids and prisms, slabs (other bodies), faces, corners (balls),
/// in that order (ORDER; a pure function of the map)
pub fn build(grid: &[Vec<char>]) -> (Space, Built) {
    build_in(grid, &ORDER)
}

/// the groups of static colliders, in the order `build` inserts them
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Part {
    Floor,
    Top,
    Faces,
    Corners,
    Walls,
    Slabs,
}
/// the two planes, then the parts a ball never meets (wall boxes and prisms, slabs), then the faces and corners. Rapier
/// solves a ball's contacts in the order its pairs began, same-tick pairs by contact graph edge, so the order decides
/// which of a floor and a face contact the solver meets first. Round 7: planes before faces (a ball pressed rolling
/// along a slant equals the floor-first ideal; planes after faces: 0.072 off at 26.52). Round 9: walls and slabs before
/// the faces (a ball resting in the wedge of a slant and a wall sinks 0.0009 like the floor-first ideal; faces first:
/// 0.0116, like the walls-first ideal). Measured on box 1 in round6_tests::r9_build_order, which fails if this changes
pub const ORDER: [Part; 6] = [Part::Floor, Part::Top, Part::Walls, Part::Slabs, Part::Faces, Part::Corners];

/// `build` with the groups inserted in `order` (tests try other orders against ORDER)
pub fn build_in(grid: &[Vec<char>], order: &[Part]) -> (Space, Built) {
    #[cfg(test)]
    let w2 = std::env::var("SPACE_DESIGN").map_or(false, |v| v == "W2");
    #[cfg(not(test))]
    let w2 = false;
    let mut s = Space::empty();
    let mut built = Built::default();
    for &c in grid.iter().flatten() {
        match cell_of(c) {
            Cell::Full => built.wall_tiles += 1,
            Cell::Diag(_) => built.diag_tiles += 1,
            Cell::Open => built.floor_tiles += 1,
            Cell::Empty => {}
        }
    }
    built.floor_tiles += built.diag_tiles;
    built.left_out = left_out_tiles(grid);
    let (gw, gh) = dims(grid);
    let dg: Vec<(char, i32, i32)> = (0..gh).flat_map(|y| (0..gw).map(move |x| (x, y))).filter_map(|(x, y)| if let Cell::Diag(d) = cell_at(grid, x, y) { Some((d, x, y)) } else { None }).collect();
    let fs = faces(grid);
    let mut corners: Vec<[i32; 2]> = fs.iter().flat_map(|f| [f.a, f.b]).collect();
    corners.sort_by_key(|p| (p[1], p[0]));
    corners.dedup();
    let corners: Vec<([i32; 2], Vec<u32>)> = corners.into_iter().map(|p| (p, fs.iter().enumerate().filter(|(_, f)| f.through(p)).map(|(i, _)| i as u32).collect())).collect();
    let f = ActiveHooks::FILTER_CONTACT_PAIRS;
    let mut part: [Vec<ColliderBuilder>; 6] = Default::default();
    // inserted in ORDER below (why: ORDER)
    part[0].push(mat(ColliderBuilder::new(SharedShape::halfspace(Vector::Z))).user_data(FLOOR_PLANE).active_hooks(f));
    part[1].push(mat(ColliderBuilder::new(SharedShape::halfspace(Vector::Z))).translation(Vector::new(0.0, 0.0, WALL_HEIGHT)).user_data(TOP_PLANE).active_hooks(f));
    for (i, face) in fs.iter().enumerate() {
        // W2 (measurement): round 4's wall tops EPS below the plane, a diagonal slant's piece shallow (the notches
        // behind a run of slants are floor)
        let (depth, top) = if w2 { (if face.dir >= 4 { 0.15 } else { FACE_DEPTH }, WALL_HEIGHT - 0.05) } else { (FACE_DEPTH, WALL_HEIGHT) };
        part[2].push(face_piece(face, depth, 0.0, top).user_data(FEATURE + i as u128).active_hooks(f));
    }
    if !w2 {
        for (k, (p, _)) in corners.iter().enumerate() {
            let (x, y) = (p[0] as f32, p[1] as f32);
            let c = mat(ColliderBuilder::segment(Vector::new(x, y, 0.0), Vector::new(x, y, WALL_HEIGHT)));
            part[3].push(c.user_data(FEATURE + (fs.len() + k) as u128).active_hooks(f));
        }
    }
    for r in rects(grid, |c| c == Cell::Full) {
        part[4].push(cuboid(r, 0.0, WALL_HEIGHT).user_data(WALLBOX).active_hooks(f));
    }
    for &(d, x, y) in &dg {
        part[4].push(prism(diag(d, x, y).0, 0.0, WALL_HEIGHT).user_data(WALLBOX).active_hooks(f));
    }
    for r in rects(grid, |c| c == Cell::Open) {
        part[5].push(cuboid(r, -0.5, 0.0).user_data(SLAB).active_hooks(f));
    }
    for &(d, x, y) in &dg {
        part[5].push(prism(diag(d, x, y).1, -0.5, 0.0).user_data(SLAB).active_hooks(f));
    }
    let mut cols: Vec<ColliderBuilder> = vec![];
    for &o in order {
        cols.append(&mut part[o as usize]);
    }
    if !w2 {
        // the side pieces over the top (round 10), after everything else so no other collider's handle moves
        let n = fs.len() + corners.len();
        for (i, face) in fs.iter().enumerate() {
            cols.push(face_piece(face, FACE_DEPTH, WALL_HEIGHT, SIDE_TOP).user_data(FEATURE + (n + i) as u128).active_hooks(f));
        }
        for (k, (p, _)) in corners.iter().enumerate() {
            let (x, y) = (p[0] as f32, p[1] as f32);
            let c = mat(ColliderBuilder::segment(Vector::new(x, y, WALL_HEIGHT), Vector::new(x, y, SIDE_TOP)));
            cols.push(c.user_data(FEATURE + (n + fs.len() + k) as u128).active_hooks(f));
        }
    }
    built.colliders = cols.len();
    for c in cols {
        s.walls.push(s.w.colliders.insert(c));
    }
    let grid = grid.iter().map(|r| r.iter().map(|&c| cell_of(c)).collect()).collect();
    s.support = Some(std::sync::Arc::new(Support { grid, faces: fs, corners, w2, rim_ticks: RIM_TICKS, band_rim: false }));
    (s, built)
}
