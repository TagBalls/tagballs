//! Item pads in the brain (S2-B): itemBrain.ts itemsFromState (the items block, kind 5: {"i": [[id, item code], ...],
//! "p": the tick each pad is back}) and botItems.ts itemBotKeys, the bots' item keys after their think, as BrainWorld adds
//! them (`itemsJson !== null && room.items.on(room)`, the countdown's end read as the room's bots read it).
//! The pads are the Rust room's reading of the map (items.rs pads_of: items.ts itemPadsOf, object order).
use serde_json::Value;

use super::bot::Ctx;
use super::bot_plays_w1::blast_mate_cost_out;
use super::consts::{ITEM_BOMB_RADIUS, KEY_DOWN, KEY_ITEM, KEY_LEFT, KEY_RIGHT, KEY_UP, TICK_RATE};
use super::jsnum::{floor, hypot};
use super::world::{Level, Phase, Room};
use crate::room::items::{pads_of, ItemPad};

/// items.ts ITEM.rest
const REST: i64 = 12;
/// items.ts ITEM_KINDS (a code is 1 + the index)
const KINDS: [&str; 6] = ["dash", "blink", "hover", "bomb", "mine", "tilt"];
const MOVE: i64 = KEY_UP | KEY_DOWN | KEY_LEFT | KEY_RIGHT;
/// botItems.ts SAFE: tiles a straight run to a pad may cross
const SAFE: [char; 17] = ['.', ' ', 'r', 'b', 'i', 'u', '?', '§', 'c', '6', '4', '8', '2', 'f', 'y', 'l', 'a'];

/// botItems.ts BotItemState (per player)
#[derive(Clone, Debug)]
struct ItemSt {
    press_at: i64,
    pad: Option<(i64, i64)>,
    since: i64,
    /// pads given up on until a tick ("x,y" keys: insertion order)
    skip: Vec<((i64, i64), i64)>,
}

/// the copy's ItemKeeper and each ball's item (itemOf(body).k), and the bots' item memories
#[derive(Default)]
pub struct Items {
    pads: Vec<ItemPad>,
    back: Vec<f64>,
    synced: bool,
    held: Vec<(u8, i64)>,
    memo: Vec<(u8, ItemSt)>,
    /// the block last heard (BrainWorld.itemsJson)
    pub json: Option<String>,
}

impl Items {
    fn sync(&mut self, room: &Room) {
        if !self.synced {
            self.synced = true;
            self.pads = pads_of(&room.map.def);
            self.back = vec![0.0; self.pads.len()];
        }
    }
    /// ItemKeeper.on: the map has pads and the host hasn't switched them off (the copy is private: its rules)
    pub fn on(&mut self, room: &Room) -> bool {
        self.sync(room);
        !self.pads.is_empty() && crate::room::rules::on(&room.rules, "items")
    }
    /// itemsFromState: each ball's item and the pads as the room has them
    pub fn items_in(&mut self, room: &Room) {
        let Some(json) = self.json.as_deref() else { return };
        let Ok(v) = serde_json::from_str::<Value>(json) else { return };
        let mut held: Vec<(u8, i64)> = vec![];
        for r in v["i"].as_array().into_iter().flatten() {
            let (Some(id), k) = (r[0].as_u64(), r[1].as_f64().unwrap_or(0.0) as i64) else { continue };
            match held.iter_mut().find(|e| e.0 == id as u8) {
                Some(e) => e.1 = k,
                None => held.push((id as u8, k)),
            }
        }
        // (every ball with a body: its item, 0 none)
        self.held = room.players.iter().filter(|p| p.body.is_some()).map(|p| (p.id, held.iter().find(|e| e.0 == p.id).map_or(0, |e| e.1))).collect();
        self.sync(room);
        if let Some(b) = v["p"].as_array() {
            if b.len() == self.back.len() {
                self.back = b.iter().map(|x| x.as_f64().unwrap_or(f64::NAN)).collect();
            }
        }
    }
    /// botItems.ts memo is a WeakMap by the Player object: a ball that goes from the copy (a leave, a seat changing hands)
    /// is a new Player when it comes back, with no memory
    pub fn forget(&mut self, id: u8) {
        self.memo.retain(|e| e.0 != id);
    }
    fn held_of(&self, id: u8) -> i64 {
        self.held.iter().find(|e| e.0 == id).map_or(0, |e| e.1)
    }

    /// botItems.ts itemBotKeys (itemBotDecide): the bot's item keys on top of its keys. `lv`: botLevelOf (the bot's
    /// level: the copy has no policy or easing); `ph`: the phase as the bots read it
    pub fn bot_keys(&mut self, cx: &mut Ctx, me: usize, keys: i64, lv: Level, ph: Phase) -> i64 {
        let room = cx.room;
        let mut out = keys & !KEY_ITEM;
        let p = &room.players[me];
        let Some(b) = p.body.as_ref() else { return out };
        if !p.alive || p.team == 0 || p.spare {
            return out;
        }
        if lv == Level::Trainee {
            return out;
        }
        let id = p.id;
        if !self.memo.iter().any(|e| e.0 == id) {
            self.memo.push((id, ItemSt { press_at: -999, pad: None, since: 0, skip: vec![] }));
        }
        let t = room.tick;
        let (qx, qy, vx, vy) = (b.x, b.y, b.vx, b.vy);
        let carrying = p.carrying >= 0;
        let (mut foe, mut fd, mut cd): (Option<usize>, f64, f64) = (None, f64::INFINITY, f64::INFINITY);
        let mut fcarrier = false;
        for (oi, o) in room.players.iter().enumerate() {
            let Some(ob) = o.body.as_ref() else { continue };
            if oi == me || !o.alive || o.team == 0 || o.team == p.team || o.spare || !room.can_see(me, oi) {
                continue;
            }
            let d = hypot(ob.x - qx, ob.y - qy);
            if d < fd {
                fd = d;
                foe = Some(oi);
            }
            if o.carrying >= 0 && d < cd {
                cd = d;
                fcarrier = true;
            }
        }
        let code = self.held_of(id);
        let kind = if code >= 1 { KINDS.get(code as usize - 1).copied() } else { None };
        if let (Some(kind), true) = (kind, ph != Phase::Countdown) {
            let behind = foe.map_or(false, |f| {
                let ob = room.players[f].body.as_ref().unwrap();
                (ob.x - qx) * vx + (ob.y - qy) * vy < 0.0
            });
            let foe_carrying = foe.map_or(false, |f| room.players[f].carrying >= 0);
            let mut want = match kind {
                "bomb" => foe.is_some() && fd < ITEM_BOMB_RADIUS * 0.55 && (carrying || foe_carrying || fd < 1.4) && blast_mate_cost_out(cx, me, qx, qy, ITEM_BOMB_RADIUS) == 0.0,
                "mine" => carrying && foe.is_some() && fd < 5.0 && behind,
                "dash" => (carrying && foe.is_some() && fd < 3.5) || (fcarrier && cd > 1.5 && cd < 5.0),
                "blink" => carrying && foe.is_some() && fd < 2.5,
                "hover" => carrying && foe.is_some() && fd < 1.8,
                _ => false,
            };
            if want && lv == Level::Rookie && cx.rng.random() < 0.85 {
                want = false;
            }
            let st = &mut self.memo.iter_mut().find(|e| e.0 == id).unwrap().1;
            if want && t - st.press_at > REST + 2 {
                out |= KEY_ITEM;
                st.press_at = t;
            }
            return out;
        }
        if room.map.gravity != 0.0 || carrying || cd < 8.0 || ph == Phase::Countdown {
            return out;
        }
        let fl = b.floor;
        let on = self.on(room);
        let st = &mut self.memo.iter_mut().find(|e| e.0 == id).unwrap().1;
        let (mut best, mut bd): (Option<(f64, f64, (i64, i64))>, f64) = (None, 6.0);
        if on {
            for (i, pd) in self.pads.iter().enumerate() {
                if !(self.back.get(i).copied().unwrap_or(0.0) <= t as f64) || pd.l != fl {
                    continue;
                }
                let key = (pd.x as i64, pd.y as i64);
                let key = if pd.x == key.0 as f64 && pd.y == key.1 as f64 { key } else { (pd.x.to_bits() as i64, pd.y.to_bits() as i64) };
                if st.skip.iter().find(|s| s.0 == key).map_or(0, |s| s.1) > t {
                    continue;
                }
                let d = hypot(pd.x - qx, pd.y - qy);
                if d < bd && clear_line(room, qx, qy, pd.x, pd.y) {
                    bd = d;
                    best = Some((pd.x, pd.y, key));
                }
            }
        }
        let Some((bx, by, key)) = best else {
            st.pad = None;
            return out;
        };
        if st.pad != Some(key) {
            st.pad = Some(key);
            st.since = t;
        }
        if (t - st.since) as f64 > 1.5 * TICK_RATE as f64 {
            match st.skip.iter_mut().find(|s| s.0 == key) {
                Some(s) => s.1 = t + 10 * TICK_RATE,
                None => st.skip.push((key, t + 10 * TICK_RATE)),
            }
            st.pad = None;
            return out;
        }
        let (dx, dy) = (bx - qx, by - qy);
        out &= !MOVE;
        if dx > 0.15 {
            out |= KEY_RIGHT;
        } else if dx < -0.15 {
            out |= KEY_LEFT;
        }
        if dy > 0.15 {
            out |= KEY_DOWN;
        } else if dy < -0.15 {
            out |= KEY_UP;
        }
        out
    }
}

/// botItems.ts clearLine: a straight run there crosses only floor (the ball's width either side)
fn clear_line(room: &Room, x0: f64, y0: f64, x1: f64, y1: f64) -> bool {
    let m = &room.map;
    let n = (hypot(x1 - x0, y1 - y0) / 0.25).ceil();
    let mut i = 0.0;
    while i <= n {
        let (x, y) = (x0 + ((x1 - x0) * i) / n, y0 + ((y1 - y0) * i) / n);
        for (ox, oy) in [(0.0, 0.0), (0.4, 0.0), (-0.4, 0.0), (0.0, 0.4), (0.0, -0.4)] {
            let (cx, cy) = (floor(x + ox), floor(y + oy));
            // (a pad right under the ball: n is 0 and the point NaN, which indexes nothing in JavaScript; `as usize` would
            // make it 0, the map's corner)
            let c = if !(cx >= 0.0) || !(cy >= 0.0) { None } else { m.grid.get(cy as usize).and_then(|r| r.get(cx as usize)).copied() };
            match c {
                Some(c) if SAFE.contains(&c) => {}
                _ => return false,
            }
        }
        i += 1.0;
    }
    true
}
