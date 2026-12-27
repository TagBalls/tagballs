use super::*;

/// the kit: name, width, height, mass (in tiles and the room's masses; one ball is contraptions.rs BALL_MASS, 0.709)
pub const KINDS: [(&str, f64, f64, f64); 4] = [("short", 2.0, 0.3, 0.85), ("long", 4.0, 0.3, 1.7), ("crate", 0.9, 0.9, 1.4), ("bigcrate", 1.8, 1.8, 4.6)];
pub const FRICTION: f64 = 0.6;
pub const BOUNCE: f64 = 0.1;
/// a little air, as a gravity map's crate (contraptions.rs)
const LIN_DAMP: f64 = 0.1;
const ANG_DAMP: f64 = 0.3;
/// the props' category and mask (contraptions.rs CAT_PROP, CAT_LIP)
pub const CAT_PIECE: i32 = 0x40;
const MASK_PIECE: i32 = 0xffff & !0x10;
/// the wire
pub const SNAP_PIECE_MARK: u8 = 0xbb;
pub const REC: usize = 13;
pub const REC_MAX: usize = 6;
pub const ORIGIN: f64 = 16.0;
const Q_POS: f64 = 64.0;
const Q_V: f64 = 256.0;
const Q_W: f64 = 1024.0;
const TURN: f64 = std::f64::consts::PI * 2.0;
/// a moving piece's records at most every EVERY ticks, at once on a jolt (speed changed this much since its last)
const EVERY: u32 = 2;
const JOLT: f64 = 1.5;
/// the rest record again this many ticks after the piece fell asleep
pub const REST_AGAIN: u32 = 30;
/// clamps after each step
pub const MAX_SPEED: f64 = 30.0;
pub const MAX_SPIN: f64 = 20.0;
/// "no slot"
pub const GROUND: u8 = 255;

#[derive(Clone, Debug)]
pub struct Piece {
    pub slot: u8,
    pub kind: u8,
    pub h: i32,
    pub sh: i32,
    pub born: u32,
    pub owner: u8,
    pub stat: bool,
    /// the last record sent, when, and whether it was asleep then
    pub sent: Option<[i64; 6]>,
    pub sent_at: u32,
    pub asleep: bool,
    /// the tick its rest record goes out again (0: none)
    pub rest_again: u32,
    /// where it was at its last rest record or when made (the join state's pose)
    pub rest: (f64, f64, f64),
}

#[derive(Clone, Debug)]
pub struct Joint {
    pub h: i32,
    pub a: u8,
    pub b: u8,
    pub x: f64,
    pub y: f64,
}

/// the room's pieces and Bolts (by slot, in the order made)
#[derive(Clone, Debug, Default)]
pub struct Pieces {
    pub list: Vec<Piece>,
    pub joints: Vec<Joint>,
    /// this tick's block, for the snapshot
    pub wire: Option<Vec<u8>>,
}

/// the balls that pass through every piece (the pre-solve's, sim.rs)
#[derive(Clone, Debug, Default)]
pub struct PiecePass {
    pub bodies: Vec<i32>,
    pub balls: Vec<i32>,
}
impl PiecePass {
    pub fn pass(&self, a: i32, b: i32) -> bool {
        (self.balls.contains(&a) && self.bodies.contains(&b)) || (self.balls.contains(&b) && self.bodies.contains(&a))
    }
}

/// an outline: middle, half sizes, its angle's cos and sin
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Obb {
    pub cx: f64,
    pub cy: f64,
    pub hx: f64,
    pub hy: f64,
    pub c: f64,
    pub s: f64,
}
impl Obb {
    pub fn of(kind: u8, x: f64, y: f64, a: f64, pad: f64) -> Obb {
        let k = KINDS[kind as usize % KINDS.len()];
        Obb { cx: x, cy: y, hx: k.1 / 2.0 + pad, hy: k.2 / 2.0 + pad, c: crate::jsmath::cos(a), s: crate::jsmath::sin(a) }
    }
    /// a point in the outline's frame
    fn local(&self, px: f64, py: f64) -> (f64, f64) {
        let (dx, dy) = (px - self.cx, py - self.cy);
        (self.c * dx + self.s * dy, -self.s * dx + self.c * dy)
    }
    pub fn corners(&self) -> [(f64, f64); 4] {
        let p = |u: f64, v: f64| (self.cx + self.c * u - self.s * v, self.cy + self.s * u + self.c * v);
        [p(-self.hx, -self.hy), p(self.hx, -self.hy), p(self.hx, self.hy), p(-self.hx, self.hy)]
    }
    /// the distance from a point to the outline (0 inside)
    pub fn dist(&self, px: f64, py: f64) -> f64 {
        let (u, v) = self.local(px, py);
        let (dx, dy) = ((u.abs() - self.hx).max(0.0), (v.abs() - self.hy).max(0.0));
        js_hypot(dx, dy)
    }
    /// the distance to a box (x0, y0, x1, y1), 0 when they overlap
    pub fn dist_box(&self, b: [f64; 4]) -> f64 {
        if self.overlaps_box(b) {
            return 0.0;
        }
        let mut d = f64::INFINITY;
        for (x, y) in [(b[0], b[1]), (b[2], b[1]), (b[2], b[3]), (b[0], b[3])] {
            d = d.min(self.dist(x, y));
        }
        for (x, y) in self.corners() {
            let (cx, cy) = (x.max(b[0]).min(b[2]), y.max(b[1]).min(b[3]));
            d = d.min(js_hypot(x - cx, y - cy));
        }
        d
    }
    pub fn aabb(&self) -> [f64; 4] {
        let ex = self.c.abs() * self.hx + self.s.abs() * self.hy;
        let ey = self.s.abs() * self.hx + self.c.abs() * self.hy;
        [self.cx - ex, self.cy - ey, self.cx + ex, self.cy + ey]
    }
    fn axes(&self) -> [(f64, f64); 2] {
        [(self.c, self.s), (-self.s, self.c)]
    }
    fn project(&self, ax: (f64, f64)) -> (f64, f64) {
        let m = self.cx * ax.0 + self.cy * ax.1;
        let r = self.hx * (self.c * ax.0 + self.s * ax.1).abs() + self.hy * (-self.s * ax.0 + self.c * ax.1).abs();
        (m - r, m + r)
    }
    /// separating axes: two outlines overlap
    pub fn overlaps(&self, o: &Obb) -> bool {
        for ax in self.axes().into_iter().chain(o.axes()) {
            let (a0, a1) = self.project(ax);
            let (b0, b1) = o.project(ax);
            if a1 <= b0 || b1 <= a0 {
                return false;
            }
        }
        true
    }
    pub fn overlaps_box(&self, b: [f64; 4]) -> bool {
        let o = Obb { cx: (b[0] + b[2]) / 2.0, cy: (b[1] + b[3]) / 2.0, hx: (b[2] - b[0]) / 2.0, hy: (b[3] - b[1]) / 2.0, c: 1.0, s: 0.0 };
        self.overlaps(&o)
    }
}

/// a body's state as the wire has it
pub fn quant(px: f64, py: f64, a: f64, vx: f64, vy: f64, w: f64) -> [i64; 6] {
    let c = |v: f64, lo: f64, hi: f64| if v.is_finite() { js_round(v).max(lo).min(hi) as i64 } else { 0 };
    let t = a / TURN;
    let turn = js_round((t - t.floor()) * 65536.0) as i64 & 0xffff;
    [c((px + ORIGIN) * Q_POS, 0.0, 65535.0), c((py + ORIGIN) * Q_POS, 0.0, 65535.0), turn, c(vx * Q_V, -32768.0, 32767.0), c(vy * Q_V, -32768.0, 32767.0), c(w * Q_W, -32768.0, 32767.0)]
}
/// a record's numbers as a body's: x, y, angle (from -π up to π), vx, vy, spin
pub fn unquant(q: &[i64; 6]) -> (f64, f64, f64, f64, f64, f64) {
    let mut a = q[2] as f64 / 65536.0 * TURN;
    if a >= std::f64::consts::PI {
        a -= TURN;
    }
    (q[0] as f64 / Q_POS - ORIGIN, q[1] as f64 / Q_POS - ORIGIN, a, q[3] as f64 / Q_V, q[4] as f64 / Q_V, q[5] as f64 / Q_W)
}
pub fn encode_rec(slot: u8, q: &[i64; 6], out: &mut Vec<u8>) {
    out.push(slot);
    out.extend_from_slice(&(q[0] as u16).to_le_bytes());
    out.extend_from_slice(&(q[1] as u16).to_le_bytes());
    out.extend_from_slice(&(q[2] as u16).to_le_bytes());
    out.extend_from_slice(&(q[3] as i16).to_le_bytes());
    out.extend_from_slice(&(q[4] as i16).to_le_bytes());
    out.extend_from_slice(&(q[5] as i16).to_le_bytes());
}
/// the block's body (after its mark and length): each record's slot and numbers
pub fn decode_block(b: &[u8]) -> Vec<(u8, [i64; 6])> {
    let Some(&n) = b.first() else { return vec![] };
    let u = |o: usize| u16::from_le_bytes([b[o], b[o + 1]]) as i64;
    let i = |o: usize| i16::from_le_bytes([b[o], b[o + 1]]) as i64;
    (0..n as usize).map_while(|k| {
        let o = 1 + k * REC;
        (o + REC <= b.len()).then(|| (b[o], [u(o + 1), u(o + 3), u(o + 5), i(o + 7), i(o + 9), i(o + 11)]))
    }).collect()
}

#[cfg_attr(tb_units, tb_units::units)] impl Room {
    /// the room's pieces (None off Builder run)
    pub(crate) fn bp(&self) -> Option<&Pieces> {
        match self.mini.as_ref().map(|m| &m.game) {
            Some(mini::Game::Builder(b)) => Some(&b.pcs),
            _ => None,
        }
    }
    pub(crate) fn bp_mut(&mut self) -> Option<&mut Pieces> {
        match self.mini.as_mut().map(|m| &mut m.game) {
            Some(mini::Game::Builder(b)) => Some(&mut b.pcs),
            _ => None,
        }
    }
    /// a piece's body made (the room's cast, or the page hearing of one): a box at (x, y) turned a, static when bolted
    /// to the ground; its book rows in the sim (Kind::Other: neither ball nor wall), the pre-solve's pass list
    pub(crate) fn bp_make(&mut self, slot: u8, kind: u8, x: f64, y: f64, a: f64, stat: bool, owner: u8) {
        let k = KINDS[kind as usize % KINDS.len()];
        let (hw, hh) = (k.1 / 2.0 - crate::world::SKIN, k.2 / 2.0 - crate::world::SKIN);
        let pts: [f32; 8] = [-hw as f32, -hh as f32, hw as f32, -hh as f32, hw as f32, hh as f32, -hw as f32, hh as f32];
        let w = self.sim.w;
        let (h, sh) = unsafe {
            // (sleep on; its own gravity off: the map's pull is bp_before's force)
            let h = crate::tb2::tb_body_create(w, if stat { 0 } else { 2 }, x as f32, y as f32, a as f32, LIN_DAMP as f32, ANG_DAMP as f32, 0.0, 1);
            crate::tb2::tb_def(1.0, FRICTION as f32, BOUNCE as f32, CAT_PIECE, MASK_PIECE, 0, 16);
            let sh = crate::tb2::tb_shape_polygon(h, pts.as_ptr(), 4, crate::world::SKIN as f32);
            if !stat {
                let inertia = k.3 * (k.1 * k.1 + k.2 * k.2) / 12.0;
                crate::tb2::tb_body_set_mass(h, k.3 as f32, 0.0, 0.0, inertia as f32);
            }
            (h, sh)
        };
        self.sim.bodies.grow_to(h as usize + 1);
        self.sim.bodies[h as usize] = crate::sim::Body { h, dynamic: !stat, kin: false, stat, bullet: false, px: x, py: y, angle: a, vx: 0.0, vy: 0.0, w: 0.0, damping: LIN_DAMP, active: true, #[cfg(all(feature = "space", floor_only))] air3d: false };
        if sh >= 0 {
            self.sim.shapes.grow_to(sh as usize + 1);
            let poly = vec![(-hw, -hh), (hw, -hh), (hw, hh), (-hw, hh)];
            self.sim.shapes[sh as usize] = Some(crate::sim::ShapeInfo { body: h, kind: crate::sim::Kind::Other, ball_id: 0, friction: FRICTION, restitution: BOUNCE, sensor: false, fast: false, round: false, circle: false, edge: None, radius: 0.0, poly: Some(poly) });
        }
        if !stat {
            self.sim.moving.push(h);
        }
        self.sim.piece_pass.get_or_insert_with(Default::default).bodies.push(h);
        let t = self.tick;
        if let Some(p) = self.bp_mut() {
            p.list.push(Piece { slot, kind, h, sh, born: t, owner, stat, sent: None, sent_at: 0, asleep: false, rest_again: 0, rest: (x, y, a) });
        }
    }
    /// a Bolt on another piece: a weld at the world point (x, y) between pieces a and b (by slot)
    pub(crate) fn bp_weld(&mut self, a: u8, b: u8, x: f64, y: f64) -> bool {
        let Some(p) = self.bp() else { return false };
        let (Some(pa), Some(pb)) = (p.list.iter().find(|q| q.slot == a), p.list.iter().find(|q| q.slot == b)) else { return false };
        let (ha, hb) = (pa.h, pb.h);
        let (ba, bb) = (self.sim.body(ha).clone(), self.sim.body(hb).clone());
        let local = |b: &crate::sim::Body| {
            let (c, s) = (crate::jsmath::cos(b.angle), crate::jsmath::sin(b.angle));
            let (dx, dy) = (x - b.px, y - b.py);
            (c * dx + s * dy, -s * dx + c * dy)
        };
        let (la, lb) = (local(&ba), local(&bb));
        let j = unsafe { crate::tb2::tb_joint_weld(ha, hb, la.0 as f32, la.1 as f32, lb.0 as f32, lb.1 as f32, (bb.angle - ba.angle) as f32, 0) };
        if j < 0 {
            return false;
        }
        self.bp_mut().unwrap().joints.push(Joint { h: j, a, b, x, y });
        true
    }
    /// a piece gone (and its joints): the body destroyed, its book rows dropped
    pub(crate) fn bp_destroy(&mut self, slot: u8) -> bool {
        let Some(p) = self.bp_mut() else { return false };
        let Some(k) = p.list.iter().position(|q| q.slot == slot) else { return false };
        let pc = p.list.remove(k);
        // (Box2D destroys a body's joints with it, tb2.c tb_body_destroy frees their handles)
        p.joints.retain(|j| j.a != slot && j.b != slot);
        let (h, sh) = (pc.h, pc.sh);
        self.sim.contacts.retain(|_, c| c.sa != sh && c.sb != sh);
        if sh >= 0 {
            if let Some(s) = self.sim.shapes.get_mut(sh as usize) {
                *s = None;
            }
        }
        self.sim.moving.retain(|&m| m != h);
        if let Some(pp) = self.sim.piece_pass.as_mut() {
            pp.bodies.retain(|&b| b != h);
        }
        unsafe { crate::tb2::destroy_body(self.sim.w, h) };
        self.sim.bodies[h as usize].active = false;
        true
    }
    /// every piece gone (a new run, the mode over)
    pub(crate) fn bp_clear(&mut self) {
        let slots: Vec<u8> = self.bp().map_or(vec![], |p| p.list.iter().map(|q| q.slot).collect());
        for s in slots {
            self.bp_destroy(s);
        }
    }
    /// before the step (room and page): each awake dynamic piece pulled by the map's gravity as a force (its own is off)
    pub(crate) fn bp_before(&mut self) {
        let Some(p) = self.bp() else { return };
        if p.list.is_empty() {
            return;
        }
        let g = super::gravity::map_gravity(&self.map_def);
        if g == 0.0 {
            return;
        }
        for q in &p.list {
            if q.stat {
                continue;
            }
            let m = KINDS[q.kind as usize % KINDS.len()].3;
            unsafe { crate::tb2::tb_body_apply_force_center(q.h, 0.0, (g * m) as f32, 0) };
        }
    }
    /// after the step (room and page): each dynamic piece's speed and spin clamped
    pub(crate) fn bp_after(&mut self) {
        let Some(p) = self.bp() else { return };
        let hs: Vec<i32> = p.list.iter().filter(|q| !q.stat).map(|q| q.h).collect();
        for h in hs {
            let b = self.sim.body(h);
            let (vx, vy, w) = (b.vx, b.vy, b.w);
            let sp = js_hypot(vx, vy);
            if sp > MAX_SPEED {
                self.sim.set_velocity(h, vx * MAX_SPEED / sp, vy * MAX_SPEED / sp);
            }
            if w.abs() > MAX_SPIN {
                self.sim.set_angular_velocity(h, MAX_SPIN * w.signum());
            }
        }
    }
    /// a piece set to exactly a record's numbers (the room as it sends one, the page as it hears one)
    pub(crate) fn bp_snap(&mut self, h: i32, q: &[i64; 6]) {
        let (x, y, a, vx, vy, w) = unquant(q);
        self.sim.set_transform(h, x, y, a);
        self.sim.set_velocity(h, vx, vy);
        self.sim.set_angular_velocity(h, w);
    }
    /// the room's pieces block for this tick (its mark, length and body), the records chosen and the bodies snapped to
    /// them; None when nothing goes out
    pub(crate) fn bp_wire(&mut self) -> Option<Vec<u8>> {
        let t = self.tick;
        let p = self.bp()?;
        if p.list.is_empty() {
            return None;
        }
        // (slot, priority: 0 jolt, 1 rest, 2 moving; then longest since sent, then slot)
        let mut cand: Vec<(u8, u8, u32, [i64; 6], bool)> = vec![];
        for q in &p.list {
            if q.stat {
                continue;
            }
            let awake = unsafe { crate::tb2::tb_body_is_awake(q.h) } != 0;
            let b = self.sim.body(q.h);
            let s = quant(b.px, b.py, b.angle, b.vx, b.vy, b.w);
            let fell = !awake && !q.asleep;
            if fell || (q.rest_again != 0 && q.rest_again <= t) {
                cand.push((q.slot, 1, q.sent_at, s, fell));
                continue;
            }
            if !awake || q.sent == Some(s) {
                continue;
            }
            let jolt = q.sent.map_or(true, |o| js_hypot((o[3] - s[3]) as f64 / Q_V, (o[4] - s[4]) as f64 / Q_V) >= JOLT);
            if jolt {
                cand.push((q.slot, 0, q.sent_at, s, false));
            } else if t >= q.sent_at + EVERY {
                cand.push((q.slot, 2, q.sent_at, s, false));
            }
        }
        // (woken pieces: asleep no more)
        for q in self.bp_mut().unwrap().list.iter_mut() {
            if !q.stat && q.asleep && unsafe { crate::tb2::tb_body_is_awake(q.h) } != 0 {
                q.asleep = false;
            }
        }
        if cand.is_empty() {
            return None;
        }
        cand.sort_by(|a, b| a.1.cmp(&b.1).then(a.2.cmp(&b.2)).then(a.0.cmp(&b.0)));
        cand.truncate(REC_MAX);
        let mut body = vec![cand.len() as u8];
        for (slot, pri, _, s, fell) in &cand {
            encode_rec(*slot, s, &mut body);
            let h = self.bp().unwrap().list.iter().find(|q| q.slot == *slot).unwrap().h;
            self.bp_snap(h, s);
            let (x, y, a, ..) = unquant(s);
            let q = self.bp_mut().unwrap().list.iter_mut().find(|q| q.slot == *slot).unwrap();
            q.sent = Some(*s);
            q.sent_at = t;
            if *pri == 1 {
                q.rest = (x, y, a);
                if *fell {
                    q.asleep = true;
                    q.rest_again = t + REST_AGAIN;
                } else {
                    q.rest_again = 0;
                }
            }
        }
        let mut out = vec![SNAP_PIECE_MARK, 0, 0];
        out[1..3].copy_from_slice(&(body.len() as u16).to_le_bytes());
        out.extend_from_slice(&body);
        Some(out)
    }
    /// the page's predictor hearing a block: each record set on its piece
    pub(crate) fn bp_take(&mut self, block: &[u8]) {
        for (slot, q) in decode_block(block) {
            let Some(h) = self.bp().and_then(|p| p.list.iter().find(|x| x.slot == slot)).map(|x| x.h) else { continue };
            self.bp_snap(h, &q);
        }
    }
    /// the outline of a piece as it stands
    pub(crate) fn bp_obb(&self, q: &Piece, pad: f64) -> Obb {
        let b = self.sim.body(q.h);
        Obb::of(q.kind, b.px, b.py, b.angle, pad)
    }
    /// a solid tile at cell (x, y) (outside the map: solid)
    pub(crate) fn bp_solid(&self, x: i64, y: i64) -> bool {
        if x < 0 || y < 0 || y >= self.h as i64 || x >= self.w as i64 {
            return true;
        }
        let c = self.grid.get(y as usize).and_then(|r| r.get(x as usize)).copied().unwrap_or('#');
        crate::mapgrid::is_solid(c) || matches!(c, '1' | '3' | '7' | '9')
    }
    /// the outline overlaps a solid tile
    pub(crate) fn bp_hits_wall(&self, o: &Obb) -> bool {
        let bb = o.aabb();
        for y in (bb[1].floor() as i64)..=(bb[3].floor() as i64) {
            for x in (bb[0].floor() as i64)..=(bb[2].floor() as i64) {
                if self.bp_solid(x, y) && o.overlaps_box([x as f64, y as f64, x as f64 + 1.0, y as f64 + 1.0]) {
                    return true;
                }
            }
        }
        false
    }
    /// solid ground within `reach` of a point (a Bolt's hold)
    pub(crate) fn bp_ground_near(&self, x: f64, y: f64, reach: f64) -> bool {
        for (dx, dy) in [(0.0, 0.0), (reach, 0.0), (-reach, 0.0), (0.0, reach), (0.0, -reach)] {
            if self.bp_solid((x + dx).floor() as i64, (y + dy).floor() as i64) {
                return true;
            }
        }
        false
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn quant_round_trip() {
        let q = quant(10.25, 3.5, 1.0, -2.0, 4.5, 0.75);
        let (x, y, a, vx, vy, w) = unquant(&q);
        assert_eq!((x, y, vx, vy, w), (10.25, 3.5, -2.0, 4.5, 0.75));
        assert!((a - 1.0).abs() < 1e-4);
        assert_eq!(quant(x, y, a, vx, vy, w), q);
        // (a negative angle wraps into the turn and back)
        let q2 = quant(0.0, 0.0, -0.5, 0.0, 0.0, 0.0);
        assert!((unquant(&q2).2 + 0.5).abs() < 1e-4);
        let mut b = vec![1u8];
        encode_rec(7, &q, &mut b);
        assert_eq!(b.len(), 1 + REC);
        assert_eq!(decode_block(&b), vec![(7, q)]);
    }
    #[test]
    fn outlines() {
        let o = Obb::of(1, 5.0, 5.0, 0.0, 0.0);
        assert!(o.overlaps_box([6.9, 5.0, 8.0, 6.0]));
        assert!(!o.overlaps_box([7.01, 5.0, 8.0, 6.0]));
        assert_eq!(o.dist(5.0, 5.1), 0.0);
        assert!((o.dist(5.0, 6.15) - 1.0).abs() < 1e-9);
        let t = Obb::of(1, 5.0, 5.0, std::f64::consts::FRAC_PI_2, 0.0);
        assert!(t.overlaps_box([4.9, 6.9, 5.1, 7.5]));
        assert!(!t.overlaps_box([5.2, 5.0, 6.0, 6.0]));
        assert!(o.overlaps(&t));
        assert!(!o.overlaps(&Obb::of(0, 5.0, 6.0, 0.0, 0.0)));
    }
}
