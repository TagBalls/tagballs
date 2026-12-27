//! Bumper posts ('O' tiles; shared/physics.ts createWorld and kicks): each is a static body at its tile's middle with
//! a circle of bumperRadius (friction 0.1, restitution 0.5, CAT_LIP), made in the map's order right after the walls'
//! empty bodies. After each step (after iceAfter, before powerTicks) every post kicks each dynamic body touching it
//! straight out from its middle: a ball moving out slower than bumperKick (times the post's own kick: a tile's 1, a free
//! bumper's params.k after every tile's post: freeobjs.rs) gets the difference along the line, keeping its speed along
//! the post; a rest of bumperCooldown ticks per body between kicks (a replay of the same tick kicks again). The posts'
//! contacts are the facade's, newest first
//! (sim.rs Contact.made), touching and enabled. Nobody is ever in the air here (no hops), so none passes over a post.
//! A spawn keeps clear of a post (Room.spawnClear: room.rs spawn_clear).
use crate::room::Room;
use serde_json::Value;

/// physics.ts CAT_LIP: the posts' filter category
const CAT_LIP: i32 = 16;

#[derive(Clone, Debug, Default)]
pub struct Bumpers {
    /// each post: its shape's handle, its middle, its body's handle
    pub posts: Vec<(i32, f64, f64, i32)>,
    /// each post's own kick, a multiple of bumperKick (a free bumper's params.k, freeobjs.rs; a tile's 1)
    pub ks: Vec<f64>,
    /// the white holes' cores, made in the same loop (holes.rs): shape, middle, body
    pub cores: Vec<(i32, f64, f64, i32)>,
    /// PHYS.bumperRadius, bumperKick, bumperCooldown
    pub radius: f64,
    kick: f64,
    cooldown: u32,
    /// the tick each body (by handle) last got a kick
    kicked: Vec<(i32, u32)>,
    /// kicks so far (compare's line)
    pub kicks: u32,
}

impl Bumpers {
    /// no posts yet, the game's bumper settings
    pub(crate) fn of(ph: &Value) -> Bumpers {
        let radius = ph["bumperRadius"].as_f64().unwrap_or(0.3);
        Bumpers { radius, kick: ph["bumperKick"].as_f64().unwrap_or(13.0), cooldown: ph["bumperCooldown"].as_u64().unwrap_or(15) as u32, ..Default::default() }
    }
    /// the post on tile (x, y): its own static body at the tile's middle (createWorld's feature loop, in the map's
    /// feature order: bwalls.rs builds button walls in the same loop)
    pub(crate) fn add(&mut self, w: i32, x: usize, y: usize, shapes: &mut Vec<Value>) {
        self.add_at(w, x as f64 + 0.5, y as f64 + 0.5, 1.0, shapes);
    }
    /// MapDef.bumperKick: each tile post's own kick (map.ts presetAt, snapped to BUMPER_KICKS), the tile posts being the
    /// first ones, in the map's order
    pub(crate) fn tile_kicks(&mut self, map: &Value, grid: &[Vec<char>]) {
        const BUMPER_KICKS: [f64; 4] = [0.6, 1.0, 1.4, 1.8];
        let mut n = 0;
        for (y, row) in grid.iter().enumerate() {
            for (x, &c) in row.iter().enumerate() {
                if c != 'O' {
                    continue;
                }
                if let Some(v) = map["bumperKick"][format!("{x},{y}")].as_f64().filter(|v| v.is_finite()) {
                    if let Some(k) = self.ks.get_mut(n) {
                        *k = crate::objects::snap_preset(&BUMPER_KICKS, v);
                    }
                }
                n += 1;
            }
        }
    }
    /// a white hole's core at (cx, cy), in the posts' loop (holes.rs)
    pub(crate) fn add_core(&mut self, w: i32, cx: f64, cy: f64, ph: &Value, shapes: &mut Vec<Value>) {
        let (sh, h) = crate::room::holes::core(w, cx, cy, ph, shapes);
        self.cores.push((sh, cx, cy, h));
    }
    /// a post at (cx, cy) with its own kick k (a free bumper's: freeobjs.rs)
    pub(crate) fn add_at(&mut self, w: i32, cx: f64, cy: f64, k: f64, shapes: &mut Vec<Value>) {
        let radius = self.radius;
        let (h, sh) = unsafe {
            let h = crate::tb2::tb_body_create(w, 0, cx as f32, cy as f32, 0.0, 0.0, 0.0, 1.0, 1);
            crate::tb2::tb_def(0.0, 0.1, 0.5, CAT_LIP, 65535, 0, 0);
            (h, crate::tb2::tb_shape_circle(h, 0.0, 0.0, radius as f32))
        };
        shapes.push(serde_json::json!({ "h": sh, "body": h, "type": "static", "bullet": false, "kind": "bumper", "id": null, "friction": 0.1, "restitution": 0.5, "sensor": false, "fast": false, "round": true, "shape": "circle", "radius": radius, "edge": null }));
        self.posts.push((sh, cx, cy, h));
        self.ks.push(k);
    }
}

impl Bumpers {
    /// (the page's predictor, predict_back.rs) each body's last kick by tick, and that memory put back
    pub(crate) fn kicked_now(&self) -> &[(i32, u32)] {
        &self.kicked
    }
    pub(crate) fn put_kicked(&mut self, m: Vec<(i32, u32)>) {
        self.kicked = m;
    }
    /// the posts' places in the world's books (Sim::from_setup learns a static body's place only from a step's read;
    /// the corner fix's sweep reads it, sim.rs corner_pair)
    pub(crate) fn place(&self, sim: &mut crate::sim::Sim) {
        for &(_, x, y, h) in self.posts.iter().chain(self.cores.iter()) {
            let b = &mut sim.bodies[h as usize];
            b.px = x;
            b.py = y;
        }
    }
}

#[cfg_attr(tb_units, tb_units::units)] impl Room {
    /// physics.ts kicks, after the step
    pub(crate) fn bumper_kicks(&mut self) {
        if self.bumpers.posts.is_empty() {
            return;
        }
        let t = self.tick;
        let posts = self.bumpers.posts.clone();
        let (kick, cool) = (self.bumpers.kick, self.bumpers.cooldown);
        for (pi, (sh, cx, cy, _)) in posts.into_iter().enumerate() {
            // (P.bumperKick * ex.bumperK[pi])
            let kick = kick * self.bumpers.ks.get(pi).copied().unwrap_or(1.0);
            // (the post's contacts, newest first: Body.getContactList)
            let mut list: Vec<(u64, i32)> = self.sim.contacts.values().filter(|c| c.touching && c.enabled && (c.sa == sh || c.sb == sh)).map(|c| (c.made, if c.sa == sh { c.sb } else { c.sa })).collect();
            list.sort_by(|a, b| b.0.cmp(&a.0));
            for (_, o) in list {
                let Some(info) = self.sim.shapes.get(o as usize).and_then(|s| s.as_ref()) else { continue };
                let h = info.body;
                // (a dynamic body on the floor: one in the air passes over, physics.ts airborne)
                // (and Boostball's big ball, always of CAT_AIR, boostball.ts BB_PUCK: never kicked; rust-minimaps)
                if !self.sim.body(h).dynamic || self.sim.ground.as_ref().map_or(false, |g| g.air_of(h).up) || h == self.sim.bb_puck {
                    continue;
                }
                if let Some(&(_, last)) = self.bumpers.kicked.iter().find(|k| k.0 == h) {
                    if t > last && t - last < cool {
                        continue;
                    }
                }
                let b = self.sim.body(h);
                let (dx, dy) = (b.px - cx, b.py - cy);
                let d = crate::room::js_hypot(dx, dy);
                let d = if d == 0.0 { 1.0 } else { d };
                let (nx, ny) = (dx / d, dy / d);
                let (vx, vy) = (b.vx, b.vy);
                let out = vx * nx + vy * ny;
                if out < kick {
                    self.sim.set_velocity(h, vx + nx * (kick - out), vy + ny * (kick - out));
                    self.bumpers.kicks += 1;
                }
                match self.bumpers.kicked.iter_mut().find(|k| k.0 == h) {
                    Some(k) => k.1 = t,
                    None => self.bumpers.kicked.push((h, t)),
                }
            }
        }
    }
}
