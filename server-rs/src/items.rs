//! Item pads (shared/items.ts, server/itemRoom.ts): free objects of kind 'item' that give a ball an item with a few
//! uses (params.it, params.n: 1 to 9, 0 unlimited; params.re: seconds to come back, 0 always there). Each fresh press of
//! the Item key (KEY_ITEM) spends a use: Dash and Blink by the powerups' own moves (without their charges), Bomb (the
//! Rolling Bomb's push on every other ball near) and Mine (the Mine powerup's mine). One item at a time: a pad of the
//! kind held reloads it, another kind swaps it; a pop loses it. Pickups after the air step, balls in id order. The
//! state carries the pads (`itemPads`: the tick each is back) and who holds what (`items`); the snapshot's item block
//! (0xBC: id, item, uses, uses at pickup, key held and rest) goes out in every tick of a game with pads, cut per viewer
//! for Cloak. A custom game's rule `items` switches the map's pads off. Hover (a lift off the floor on a top-down map,
//! again in the air below ITEM.hoverMax; a burst up on a gravity map; nothing in an arena with a ceiling) and Tilt (the
//! floor's tilt the way the ball faces, tiltsw.rs) play on any map (rotations.rs PLAYED_FLAT), a multi-layer map's on
//! its layers since custom-layer-items (layers.rs). A ball in a cannon uses nothing.
use super::{Event, Room};
use serde_json::{json, Value};

pub const KEY_ITEM: u32 = 1024;
/// bomb-reach-5: the Bomb item's reach in tiles (constants.ts ITEM_BOMB_RADIUS), the Rolling Bomb's before it went to
/// 5 tiles (phys.blastRadius, constants.ts ROLLING_BOMB_RADIUS); the push at the ball is the Rolling Bomb's
/// (phys.blastImpulse), falling in a straight line to nothing here
pub const ITEM_BOMB_RADIUS: f64 = 4.25;
/// items.ts ITEM_KINDS: a kind's wire code is 1 + its index
const KINDS: [&str; 6] = ["dash", "blink", "hover", "bomb", "mine", "tilt"];
/// the kinds played on any map (rotations.rs, layers.rs): Hover and Tilt too (rust-pads-1; on a multi-layer map since
/// custom-layer-items)
pub const PLAYED_FLAT: [&str; 6] = ["dash", "blink", "hover", "bomb", "mine", "tilt"];
/// items.ts ITEM
const USES: u32 = 3;
const MAX_USES: u32 = 9;
const BACK: u32 = 10;
const MAX_BACK: u32 = 30;
const REACH: f64 = 0.75;
const REST: u32 = 12;
const UNLIMITED: u32 = 255;
/// items.ts ITEM.hoverLift (tiles/s), hoverMax (tiles), hoverUp (tiles/s, a gravity map's)
const HOVER_LIFT: f64 = 8.0;
const HOVER_MAX: f64 = 1.2;
const HOVER_UP: f64 = 10.0;
/// items.ts SNAP_ITEM_MARK
pub const SNAP_ITEM_MARK: u8 = 0xbc;

/// items.ts ItemPad: where, the item's code, the uses it gives, ticks to come back
#[derive(Clone, Debug)]
pub struct ItemPad {
    pub x: f64,
    pub y: f64,
    pub k: u32,
    pub n: u32,
    pub re: u32,
    /// its layer (a multi-layer map's: only a ball on that floor takes it, layers.rs)
    pub l: u8,
}
/// items.ts ItemState: the item's code (0 none), uses left, uses it came with, the Item key held last tick, the rest
#[derive(Clone, Debug, Default, PartialEq)]
pub struct ItemSt {
    pub k: u32,
    pub n: u32,
    pub m: u32,
    pub key: bool,
    pub cd: u32,
}
/// itemRoom.ts ItemKeeper: the map's pads, the tick each is back (0 up), the objects they were read from
#[derive(Clone, Debug, Default)]
pub struct ItemRoom {
    pub pads: Vec<ItemPad>,
    pub back: Vec<u32>,
    objs: Value,
    synced: bool,
    at: u32,
}

/// items.ts padSettings: a pad object's item, uses and seconds back (the defaults where unset or out of range)
fn settings(p: &Value) -> (Option<usize>, u32, u32) {
    let int = |v: &Value, max: u32, d: u32| v.as_f64().filter(|x| x.fract() == 0.0 && *x >= 0.0 && *x <= max as f64).map_or(d, |x| x as u32);
    let it = p["it"].as_str().and_then(|k| KINDS.iter().position(|x| *x == k));
    (it, int(&p["n"], MAX_USES, USES), int(&p["re"], MAX_BACK, BACK))
}
/// a top-down map with a Hover pad: the room keeps every ball's height (air.rs's flat Ground, as Jump does) so a
/// hover flies as air.ts stepAir flies it with no ground under it
pub fn hover_map(def: &Value) -> bool {
    crate::room::gravity::map_gravity(def) <= 0.0 && pads_of(def).iter().any(|p| KINDS[p.k as usize - 1] == "hover")
}
/// items.ts itemPadsOf: the map's pads in object order (cleaned as objects.ts readObjects does), none without an item
pub fn pads_of(def: &Value) -> Vec<ItemPad> {
    let Some(list) = def["objects"].as_array() else { return vec![] };
    let (w, h) = crate::objects::map_size(def);
    let layers = def["layers"].as_array().map_or(0, |l| l.len() as i64);
    let mut out = vec![];
    for (n, raw) in list.iter().enumerate() {
        if n >= crate::objects::OBJ_MAX {
            break;
        }
        let Some(o) = crate::objects::clean_object(raw, w, h, layers) else { continue };
        if o.kind != "item" {
            continue;
        }
        let (it, uses, re) = settings(&Value::Object(o.params.clone()));
        let Some(it) = it else { continue };
        out.push(ItemPad { x: o.x, y: o.y, k: it as u32 + 1, n: if uses == 0 { UNLIMITED } else { uses }, re: (re as f64 * 60.0).round() as u32, l: o.layer as u8 });
    }
    out
}
#[cfg_attr(tb_units, tb_units::units)] impl Room {
    fn items_sync(&mut self) {
        // (the map read again at most once a tick: a new map or an edit, compared with what it was read from)
        if self.pz.items.synced && (self.pz.items.at == self.tick || self.pz.items.objs == self.map_def["objects"]) {
            self.pz.items.at = self.tick;
            return;
        }
        self.pz.items.at = self.tick;
        let r = &mut self.pz.items;
        r.synced = true;
        r.objs = self.map_def["objects"].clone();
        r.pads = pads_of(&self.map_def);
        r.back = vec![0; r.pads.len()];
    }
    /// ItemKeeper.on: the map has pads and the host hasn't switched them off (rule `items`, on by default)
    pub(crate) fn items_on(&mut self) -> bool {
        self.items_sync();
        !self.pz.items.pads.is_empty() && (!self.is_private || super::rules::on(&self.settings["rules"], "items"))
    }
    /// the same without reading the map again (the state and the snapshot, after the tick's sync)
    fn items_live(&self) -> bool {
        self.pz.items.synced && !self.pz.items.pads.is_empty() && (!self.is_private || super::rules::on(&self.settings["rules"], "items"))
    }
    /// items.ts clearItem: no item; the Item key held now isn't a fresh press
    fn item_clear(&mut self, i: usize) {
        let key = self.players[i].keys & KEY_ITEM != 0;
        self.players[i].pw.item = ItemSt { key, ..Default::default() };
    }
    /// ItemKeeper.reset: a new game, every pad up, nobody holding anything
    pub(crate) fn items_reset(&mut self) {
        self.items_sync();
        self.pz.items.back.iter_mut().for_each(|b| *b = 0);
        for i in 0..self.players.len() {
            if self.players[i].h >= 0 {
                self.item_clear(i);
            }
        }
    }
    /// ItemKeeper.popped and spawned: the item is lost
    pub(crate) fn items_lose(&mut self, i: usize) {
        if self.players[i].h >= 0 {
            self.item_clear(i);
        }
    }
    /// ItemKeeper.step with items.ts itemStep, before a live ball's input: the rest counts down, and a fresh press with
    /// uses left does the item and spends a use (Bomb and Mine finished here: Room.itemUsed)
    pub(crate) fn items_step(&mut self, i: usize) {
        // (a predictor's: the page's own itemStep runs your Item key's turn before its step, others' wait for the
        // server, as client.ts stepAll: predict_side.rs)
        if self.players[i].h < 0 || self.pred.is_some() || !self.items_on() {
            return;
        }
        let keys = self.players[i].keys;
        let live = self.phase != super::PHASE_COUNTDOWN;
        let h = self.players[i].h;
        let s = &mut self.players[i].pw.item;
        let down = keys & KEY_ITEM != 0;
        let fresh = down && !s.key;
        s.key = down;
        if s.cd > 0 {
            s.cd -= 1;
        }
        if !fresh || s.k == 0 || s.n == 0 || s.cd > 0 || !live || !self.sim.bodies[h as usize].active {
            return;
        }
        // (nor in a cannon, pw.can: cannon.rs)
        if self.players[i].frozen > 0 || self.players[i].stun > 0 || self.in_cannon(i) {
            return;
        }
        let kind = KINDS[self.players[i].pw.item.k as usize - 1];
        let went = match kind {
            "dash" => {
                let had = self.players[i].dash;
                self.players[i].dash = 1;
                self.dash(i, keys);
                let went = self.players[i].dash == 0;
                self.players[i].dash = had;
                went
            }
            "blink" => {
                let had = self.players[i].pw.blink;
                self.players[i].pw.blink = 1;
                self.blink(i, keys);
                let went = self.players[i].pw.blink == 0;
                self.players[i].pw.blink = had;
                went
            }
            "mine" => !self.flying(i),
            "hover" => self.item_hover(i),
            _ => true,
        };
        if !went {
            return;
        }
        let s = &mut self.players[i].pw.item;
        if s.n != UNLIMITED {
            s.n -= 1;
        }
        if s.n == 0 {
            s.k = 0;
            s.m = 0;
        }
        s.cd = REST;
        // (Room.itemUsed: a Bomb pushes every other ball near as a Rolling Bomb does, out to its own ITEM_BOMB_RADIUS; a
        // Mine drops where the ball is)
        let (x, y) = { let b = self.sim.body(h); (b.px, b.py) };
        let (id, team) = (self.players[i].id, self.players[i].team);
        if kind == "bomb" {
            self.events.push(Event::Blast { id, x, y });
            let (r, k) = (ITEM_BOMB_RADIUS, self.phys.blast_impulse);
            // (on the ball's floor: layers.rs)
            self.blast_on(self.floor_of(i) as i32);
            self.launch = super::launchjump::Launch::Blast;
            self.explode_but(x, y, r, k, Some(i));
            self.launch = super::launchjump::Launch::None;
            self.blast_on(-1);
        } else if kind == "mine" {
            self.pz.mine_n += 1;
            let t = self.tick;
            let l = self.floor_of(i);
            self.pz.mines.push(super::moves::Mine { n: self.pz.mine_n, id, team, x, y, arm: t + super::moves::MINE_ARM, die: t + super::moves::MINE_LIFE, l });
        } else if kind == "tilt" {
            // (Room.itemUsed: the floor tilts the way the ball faces, tiltsw.rs)
            self.tilt_sw_item(i, keys);
        }
    }
    /// items.ts hover: off the floor at ITEM.hoverLift plus the climb it had (air.ts groundVz), a step of it high, in
    /// the air's group with its drag; already up, at least the lift again while below ITEM.hoverMax; on a gravity map up
    /// at ITEM.hoverUp at least; in an arena with a ceiling nothing (its own flight, shell.rs)
    fn item_hover(&mut self, i: usize) -> bool {
        let (h, shape) = (self.players[i].h, self.players[i].shape);
        let (qx, qy, vx, vy) = { let b = self.sim.body(h); (b.px, b.py, b.vx, b.vy) };
        if self.grav.is_some() {
            if vy > -HOVER_UP {
                self.sim.set_velocity(h, vx, -HOVER_UP);
            }
            return true;
        }
        if self.sim.shell.is_some() {
            return false;
        }
        let fl = self.players[i].pw.fl.floor;
        let (parts, ang) = (self.sim.ball_shapes(h, shape), self.ball_ang_damping(h));
        let Some(g) = self.sim.ground.as_mut() else { return false };
        let mut a = g.air_of(h);
        if a.z > 0.0 {
            if a.z >= HOVER_MAX {
                return false;
            }
            a.vz = if a.vz > HOVER_LIFT { a.vz } else { HOVER_LIFT };
            g.air.insert(h, a);
            return true;
        }
        let gvz = if g.real() { let s = g.slope_l(fl, qx, qy); s.hx * vx + s.hy * vy } else { 0.0 };
        g.air.insert(h, super::air::Air { z: HOVER_LIFT * crate::sim::DT, vz: HOVER_LIFT + gvz, up: true, sf: a.sf });
        let ad = g.air_damping;
        unsafe {
            for &s in &parts {
                crate::tb2::tb_shape_set_filter(s, super::air::CAT_AIR, super::air::CAT_WALL_AIR, 0);
            }
            crate::tb2::tb_body_set_damping(h, ad as f32, ang as f32);
        }
        self.sim.bodies[h as usize].damping = ad;
        true
    }
    /// ItemKeeper.afterAir (items.ts itemPads), after the air step: each pad up is taken by the first ball in id order on
    /// the ground within reach, unless it holds that item with as many uses
    pub(crate) fn items_pads(&mut self) {
        if !self.items_on() {
            return;
        }
        let tick = self.tick;
        let mut balls: Vec<usize> = (0..self.players.len()).filter(|&k| self.players[k].alive && self.players[k].h >= 0 && !self.players[k].spare).collect();
        balls.sort_by_key(|&k| self.players[k].id);
        for pi in 0..self.pz.items.pads.len() {
            if self.pz.items.back[pi] > tick {
                continue;
            }
            let pd = self.pz.items.pads[pi].clone();
            for &k in &balls {
                let h = self.players[k].h;
                if self.flying(k) || !self.sim.bodies[h as usize].active || self.floor_of(k) != pd.l {
                    continue;
                }
                let b = self.sim.body(h);
                let (dx, dy) = (b.px - pd.x, b.py - pd.y);
                if dx * dx + dy * dy > REACH * REACH {
                    continue;
                }
                let s = &mut self.players[k].pw.item;
                if s.k == pd.k && (s.n == UNLIMITED || s.n >= pd.n) {
                    continue;
                }
                s.k = pd.k;
                s.n = pd.n;
                s.m = pd.n;
                if pd.re > 0 {
                    self.pz.items.back[pi] = tick + pd.re;
                }
                break;
            }
        }
    }
    /// itemBrain.ts itemsBlockJson: the item block for the bot brain, each ball with a body holding an item ([id, code], in
    /// the room's order) and the pads (the tick each is back), its keys sorted; None in a game without item pads
    pub(crate) fn items_brain_json(&mut self) -> Option<String> {
        if !self.items_on() {
            return None;
        }
        let held: Vec<Value> = self.players.iter().filter(|p| p.h >= 0 && p.pw.item.k != 0).map(|p| json!([p.id, p.pw.item.k])).collect();
        Some(super::runs::canon_json(&json!({ "i": held, "p": self.pz.items.back })))
    }
    /// GameState.itemPads and items (ItemKeeper.wire, held): the tick each pad is back, and [id, item, uses, ...] of
    /// each ball holding one
    /// items_json written straight as text: "itemPads", and "items" when a ball holds one (statemsg.rs state_write)
    pub(crate) fn items_w(&self, s: &mut super::statemsg::Obj) {
        use super::statemsg::JsonWrite;
        if !self.items_live() {
            return;
        }
        s.set("itemPads", &self.pz.items.back);
        let holds = |p: &&super::Player| p.h >= 0 && p.pw.item.k != 0;
        if self.players.iter().any(|p| holds(&p)) {
            super::statemsg::arr(s.key("items"), self.players.iter().filter(holds).flat_map(|p| [p.id as u32, p.pw.item.k, p.pw.item.n.min(255)]), |o, x| x.json_write(o));
        }
    }
    #[cfg(any(test, feature = "send-check"))]
    pub(crate) fn items_json(&self) -> Option<(Value, Option<Value>)> {
        if !self.items_live() {
            return None;
        }
        let held: Vec<u32> = self.players.iter().filter(|p| p.h >= 0 && p.pw.item.k != 0).flat_map(|p| [p.id as u32, p.pw.item.k, p.pw.item.n.min(255)]).collect();
        Some((json!(self.pz.items.back), (!held.is_empty()).then(|| json!(held))))
    }
    /// the snapshot's item block's body (ItemKeeper.tag): each ball with an item, the key down or a rest running; an
    /// empty body still makes a block in a game with pads (None: no pads)
    pub(crate) fn items_block(&self) -> Option<Vec<u8>> {
        if !self.items_live() {
            return None;
        }
        let mut out = vec![];
        for p in self.players.iter().filter(|p| p.h >= 0) {
            let s = &p.pw.item;
            if s.k == 0 && !s.key && s.cd == 0 {
                continue;
            }
            out.extend_from_slice(&[p.id, s.k as u8, s.n.min(255) as u8, s.m.min(255) as u8, (if s.key { 128 } else { 0 }) | s.cd.min(127) as u8]);
        }
        Some(out)
    }
}
