//! Cannons ('V', shared/pieces.ts) on a side-view gravity map or a top-down one (Cannon wars' Siege): a ball whose path this tick comes within cannonIn of a
//! free cannon's middle is taken in after the step (piecesAfter: by id, a cannon the ball just left resting cannonRest
//! ticks; its gravity off, held at the middle). Inside (cannonTick, in place of applyInput): Left and Right turn the
//! barrel as long as held (slow for the first ticks), Up and Down raise and lower its tip and stop there (keys held as
//! it rolled in count once let go: CANNON_SPIN_LIVE); the action key charges, and letting go fires at cannonMin to
//! cannonMax by the charge (or the cannon fires on its own after cannonMaxIn ticks: CANNON_STAY_LIVE). A ball in a
//! cannon touches nothing (the pre-solve, ballsMeet), nothing on the floor reaches it, and it can't be tagged. A bot in
//! one turns the barrel the way it's heading and fires after a charge (cannonBotKeys). The state rides in the snapshot's
//! piece block (cannon, aim, charge, ticks inside, rest and its cannon) and, past what a byte holds or while turning,
//! the cannon block (SNAP_CANNON_MARK). A pop puts the ball out of its cannon (resetPower).
//! cannon-keep: a cannon keeps the aim it was last fired at (Cannon.aim, its first aim at the start) for the rest of the
//! game, for everyone: the next ball in starts there; a new game (reset_game) puts every cannon back on its first aim.
//! The kept aims ride in the snapshot's cannon aim block (SNAP_CANNON_AIM_MARK: (n, aim) for each cannon off its first
//! aim), so a page draws an empty barrel at its kept aim and its predictor takes a ball in at it.
use super::*;
use crate::sim::{KEY_DOWN, KEY_LEFT, KEY_RIGHT, KEY_UP};

/// pieces.ts PIECE
const CANNON_IN: f64 = 0.6;
const CANNON_MIN: f64 = 9.0;
const CANNON_MAX: f64 = 25.0;
const CANNON_CHARGE: i64 = 48;
const CANNON_MAX_IN: i64 = 600;
const CANNON_REST: i64 = 60;
const AIM_STEPS: i64 = 240;
const AIM_SPIN: i64 = 3;
const AIM_RAMP: i64 = 6;
/// pieces.ts CANNON_BOT
const BOT_CHARGE: i64 = 20;
const BOT_WAIT: i64 = 60;
const MOVE_KEYS: u32 = KEY_UP | KEY_DOWN | KEY_LEFT | KEY_RIGHT;
const KEY_ACTION: u32 = 16;
/// protocol.ts SNAP_CANNON_MARK
pub const SNAP_CANNON_MARK: u8 = 0xb6;
/// protocol.ts SNAP_CANNON_AIM_MARK (cannon-keep): (cannon n u8, kept aim u8) for each cannon whose kept aim is not its
/// first; none while every cannon is on its first aim
pub const SNAP_CANNON_AIM_MARK: u8 = 0xb2;

/// pieces.ts CannonPiece: its number (1 up), its middle, its first aim
#[derive(Clone, Debug)]
pub struct Cannon {
    pub n: u32,
    pub cx: f64,
    pub cy: f64,
    pub aim0: i64,
    /// the aim it was last fired at this game (cannon-keep), its first aim until then
    pub aim: i64,
    /// its layer (CannonPiece.fl: a multi-layer map's, the ground 0)
    pub fl: u8,
}

/// pieces.ts PieceState's cannon part (on the ball's power: a pop clears it)
#[derive(Clone, Debug, Default)]
pub struct CanState {
    pub can: u32,
    pub aim: i64,
    pub chg: i64,
    pub cin: i64,
    pub rest: i64,
    pub from: u32,
    pub cturn: i64,
    pub ck0: u32,
}

/// piecesOfLayer's cannons: each 'V' tile in reading order, its first aim the tile's dir (eighths of a turn from →,
/// clockwise; 6, up, by default)
pub fn cannons_of(map: &Value, grid: &[Vec<char>]) -> Vec<Cannon> {
    let mut out = vec![];
    for (y, row) in grid.iter().enumerate() {
        for (x, &c) in row.iter().enumerate() {
            if c != 'V' {
                continue;
            }
            let d = map["pieceOpts"][format!("{x},{y}")]["dir"].as_i64().unwrap_or(6);
            let aim0 = (d * AIM_STEPS / 8) % AIM_STEPS;
            out.push(Cannon { n: out.len() as u32 + 1, cx: x as f64 + 0.5, cy: y as f64 + 0.5, aim0, aim: aim0, fl: 0 });
        }
    }
    out
}
/// piecesOf's free cannons (objects.ts, kind cannon) after the tiles': each at its exact point, its first aim its angle
/// in aim steps (Math.round(angle / 360 * aimSteps) % aimSteps), on its layer (rust-gaps-8)
pub fn obj_cannons(out: &mut Vec<Cannon>, ix: Option<&crate::objects::ObjIndex>) {
    let Some(ix) = ix else { return };
    for &ci in &ix.cannon {
        let r = &ix.list[ci];
        let aim0 = (crate::room::js_round(r.o.angle / 360.0 * AIM_STEPS as f64) as i64) % AIM_STEPS;
        out.push(Cannon { n: out.len() as u32 + 1, cx: r.x, cy: r.y, aim0, aim: aim0, fl: r.l.max(0) as u8 });
    }
}
/// piecesBase on a multi-layer map: every layer's cannons (its own tiles and pieceOpts, layers.rs layer_def), each
/// tagged with its layer, numbered across them all
pub fn cannons_of_layers(defs: &[Value], grids: &[Vec<Vec<char>>]) -> Vec<Cannon> {
    let mut out: Vec<Cannon> = vec![];
    for (l, (d, g)) in defs.iter().zip(grids).enumerate() {
        for mut c in cannons_of(d, g) {
            c.n = out.len() as u32 + 1;
            c.fl = l as u8;
            out.push(c);
        }
    }
    out
}

/// pieces.ts aimVec: the barrel's way for an aim step (Math.cos and Math.sin of its angle, as JavaScript gives them)
fn aim_vec(aim: i64) -> (f64, f64) {
    let i = ((aim % AIM_STEPS) + AIM_STEPS) % AIM_STEPS;
    let a = (i as f64 / AIM_STEPS as f64) * std::f64::consts::PI * 2.0;
    (crate::jsmath::cos(a), crate::jsmath::sin(a))
}
/// pieces.ts cannonStep: the turn this tick after `held` ticks of turning
fn step_of(held: i64) -> i64 {
    AIM_SPIN.min(1 + held.div_euclid(AIM_RAMP))
}
/// pieces.ts aimDiff: from a to b the short way round
fn aim_diff(a: i64, b: i64) -> i64 {
    let n = AIM_STEPS;
    ((((b - a) % n) + n + n / 2) % n) - n / 2
}
/// pieces.ts keysAim: the aim step the keys point at (8 ways), -1 with no way held
fn keys_aim(keys: u32) -> i64 {
    let dx = (keys & KEY_RIGHT != 0) as i64 - (keys & KEY_LEFT != 0) as i64;
    let dy = (keys & KEY_DOWN != 0) as i64 - (keys & KEY_UP != 0) as i64;
    if dx == 0 && dy == 0 {
        return -1;
    }
    let e = [[5, 6, 7], [4, -1, 0], [3, 2, 1]][(dy + 1) as usize][(dx + 1) as usize];
    e * AIM_STEPS / 8
}
fn sgn(v: i64) -> i64 {
    v.signum()
}
/// pieces.ts spinAim (CANNON_SPIN_LIVE)
fn spin_aim(s: &mut CanState, keys: u32) {
    s.ck0 &= keys;
    let k = keys & !s.ck0;
    let ux = (k & KEY_RIGHT != 0) as i64 - (k & KEY_LEFT != 0) as i64;
    let uy = (k & KEY_DOWN != 0) as i64 - (k & KEY_UP != 0) as i64;
    let (n, top) = (AIM_STEPS, 2 * AIM_RAMP);
    if ux != 0 {
        let held = if sgn(s.cturn) == ux { s.cturn.abs() } else { 0 };
        s.aim = (s.aim + ux * step_of(held) + n) % n;
        s.cturn = ux * (held + 1).min(top);
    } else if uy != 0 {
        let held = s.cturn.abs();
        let step = step_of(held);
        let mut d = aim_diff(s.aim, if uy < 0 { n * 3 / 4 } else { n / 4 });
        if d == -n / 2 {
            d = if s.aim < n / 2 { -uy * (n / 2) } else { uy * (n / 2) };
        }
        s.aim = (s.aim + d.clamp(-step, step) + n) % n;
        s.cturn = if d.abs() > step { (held + 1).min(top) } else { 0 };
    } else {
        s.cturn = 0;
    }
}
/// pieces.ts shotSpeed
fn shot_speed(chg: i64) -> f64 {
    CANNON_MIN + ((CANNON_MAX - CANNON_MIN) * chg.min(CANNON_CHARGE) as f64) / CANNON_CHARGE as f64
}
/// pieces.ts cannonBotKeys (CANNON_SPIN_LIVE): a bot in a cannon turns the barrel the way its keys head and fires once
/// charged and aimed (or after a second whatever)
pub(crate) fn cannon_bot_keys(keys: u32, s: &CanState) -> u32 {
    let want = keys_aim(keys);
    let d = if want < 0 { 0 } else { aim_diff(s.aim, want) };
    let aimed = d.abs() <= AIM_SPIN;
    let turn = if aimed || s.ck0 != 0 { 0 } else if d > 0 { KEY_RIGHT } else { KEY_LEFT };
    let fire = s.chg >= BOT_CHARGE && (aimed || s.cin >= BOT_WAIT);
    (keys & !(MOVE_KEYS | KEY_ACTION)) | turn | if fire { 0 } else { KEY_ACTION }
}

#[cfg_attr(tb_units, tb_units::units)] impl Room {
    /// a player's ball is in a cannon
    pub(crate) fn in_cannon(&self, i: usize) -> bool {
        self.players[i].pw.cn.can != 0
    }
    fn cannon_n(&self, n: u32) -> Option<Cannon> {
        if n == 0 {
            return None;
        }
        self.cannons.get(n as usize - 1).cloned()
    }
    /// B3Body.setGravityScale
    fn set_gravity_scale(&mut self, h: i32, g: f64) {
        unsafe { crate::tb2::tb_body_set_gravity_scale(h, g as f32) };
    }
    /// pieces.ts hold: at the cannon's middle, still
    fn cannon_hold(&mut self, h: i32, c: &Cannon) {
        let a = self.sim.body(h).angle;
        self.sim.set_transform(h, c.cx, c.cy, a);
        self.sim.set_velocity(h, 0.0, 0.0);
        self.sim.set_angular_velocity(h, 0.0);
    }
    /// applyInput in a cannon (cannonTick, in place of moving): aim, charge, and fire on letting go of the action key or
    /// at the time limit; no jump carries on. False: the ball isn't in a cannon here
    pub(crate) fn cannon_input(&mut self, i: usize, keys: u32, stunned: bool) -> bool {
        let Some(c) = self.cannon_n(self.players[i].pw.cn.can) else { return false };
        let h = self.players[i].h;
        self.sim.pit_pass.retain(|&b| b != h);
        let k = if stunned { 0 } else { keys };
        let act = k & KEY_ACTION != 0;
        let was = self.players[i].action;
        let s = &mut self.players[i].pw.cn;
        spin_aim(s, k);
        s.cin += 1;
        if act {
            s.chg = (s.chg + 1).min(CANNON_CHARGE);
        }
        if (!act && was && s.chg > 0) || s.cin >= CANNON_MAX_IN {
            let (ux, uy) = aim_vec(s.aim);
            let sp = shot_speed(s.chg);
            // (cannon-keep: the cannon keeps this aim for the next ball in)
            let kept = s.aim;
            s.from = s.can;
            s.can = 0;
            s.rest = CANNON_REST;
            s.chg = 0;
            s.cin = 0;
            s.cturn = 0;
            s.ck0 = 0;
            self.set_gravity_scale(h, 1.0);
            let a = self.sim.body(h).angle;
            self.sim.set_transform(h, c.cx, c.cy, a);
            self.sim.set_velocity(h, ux * sp, uy * sp);
            self.sim.canned.retain(|&b| b != h);
            if let Some(k) = self.cannons.get_mut(c.n as usize - 1) {
                k.aim = kept;
            }
        } else {
            self.cannon_hold(h, &c);
        }
        let p = &mut self.players[i];
        p.action = keys & KEY_ACTION != 0;
        p.gj.jump.rising = false;
        p.gj.jump.up = keys & KEY_UP != 0;
        true
    }
    /// piecesBefore's note of where each live ball is before the step
    pub(crate) fn cannons_before(&mut self) {
        if self.cannons.is_empty() {
            return;
        }
        if self.pred.is_some() {
            self.pred_can_before();
        }
        let pre: Vec<(i32, f64, f64)> = self.players.iter().filter(|p| p.alive && p.h >= 0 && self.sim.body(p.h).active).map(|p| (p.h, self.sim.body(p.h).px, self.sim.body(p.h).py)).collect();
        self.cannon_pre = pre;
    }
    /// piecesAfter: cannon rests count down, and a ball whose path this tick came within cannonIn of a free cannon's
    /// middle is taken in (by id)
    pub(crate) fn cannons_after(&mut self) {
        if self.cannons.is_empty() {
            return;
        }
        let cannons = self.cannons.clone();
        let pre = self.cannon_pre.clone();
        let mut busy: Vec<u32> = vec![];
        let mut balls: Vec<(u8, usize)> = vec![];
        for k in 0..self.players.len() {
            let p = &self.players[k];
            if !p.alive || p.h < 0 || !self.sim.body(p.h).active {
                continue;
            }
            let s = &mut self.players[k].pw.cn;
            if s.rest > 0 {
                s.rest -= 1;
                if s.rest > 0 {
                    busy.push(s.from);
                }
            }
            if s.can != 0 {
                busy.push(s.can);
            } else {
                balls.push((self.players[k].id, k));
            }
        }
        balls.sort_by_key(|b| b.0);
        for (_, k) in balls {
            // (physics.ts airborne, the air's collision group: in an arena with a ceiling a ball off the floor stays out
            // of it, so a cannon takes in one riding the walls too, as on the Node room)
            if self.airborne(k) {
                continue;
            }
            let h = self.players[k].h;
            let (qx, qy) = (self.sim.body(h).px, self.sim.body(h).py);
            let (p0x, p0y) = pre.iter().find(|e| e.0 == h).map_or((qx, qy), |e| (e.1, e.2));
            let fl = self.floor_of(k);
            for c in &cannons {
                // (a cannon on the ball's floor only: piecesAfter's `c.fl !== floorOf(s.layer)`)
                if busy.contains(&c.n) || c.fl != fl {
                    continue;
                }
                let (ex, ey) = (qx - p0x, qy - p0y);
                let l = ex * ex + ey * ey;
                let t = if l > 1e-9 { f64::max(0.0, f64::min(1.0, ((c.cx - p0x) * ex + (c.cy - p0y) * ey) / l)) } else { 1.0 };
                let (dx, dy) = (p0x + ex * t - c.cx, p0y + ey * t - c.cy);
                if dx * dx + dy * dy >= CANNON_IN * CANNON_IN {
                    continue;
                }
                let s = &mut self.players[k].pw.cn;
                s.can = c.n;
                // (cannon-keep: where it was last fired)
                s.aim = c.aim;
                s.chg = 0;
                s.cin = 0;
                s.cturn = 0;
                s.ck0 = MOVE_KEYS;
                self.set_gravity_scale(h, 0.0);
                self.cannon_hold(h, c);
                self.sim.canned.push(h);
                busy.push(c.n);
                break;
            }
        }
    }
    /// a new game (reset_game): every cannon back on its first aim (cannon-keep)
    pub(crate) fn cannons_reset(&mut self) {
        for c in &mut self.cannons {
            c.aim = c.aim0;
        }
    }
    /// the snapshot's cannon aim block (SNAP_CANNON_AIM_MARK, cannon-keep) rows: (n, kept aim) for each cannon off its
    /// first aim, none when all are on theirs
    pub(crate) fn cannon_aim_block(&self) -> Option<Vec<u8>> {
        let mut b = vec![];
        for c in &self.cannons {
            if c.aim != c.aim0 && c.n <= 255 {
                b.push(c.n as u8);
                b.push(c.aim.clamp(0, 255) as u8);
            }
        }
        (!b.is_empty()).then_some(b)
    }
    /// resetPower's "out of any cannon": the ball's gravity back
    pub(crate) fn cannon_out(&mut self, i: usize) {
        let h = self.players[i].h;
        if h >= 0 && self.sim.canned.contains(&h) {
            self.sim.canned.retain(|&b| b != h);
            self.set_gravity_scale(h, 1.0);
        }
    }
    /// room.ts broadcastTick's piece fields for a ball (live, with a layer, a cannon or a rest): (can, aim, chg, cin,
    /// rest, from) as the piece block's bytes, else none
    pub(crate) fn cannon_wire(&self, i: usize, layer: u8) -> Option<[u8; 6]> {
        let p = &self.players[i];
        let s = &p.pw.cn;
        if !p.alive || !(layer != 0 || s.can != 0 || s.rest != 0) {
            return None;
        }
        let u8c = |v: i64| v.clamp(0, 255) as u8;
        Some([u8c(s.can as i64), u8c(s.aim), u8c(s.chg), u8c(s.cin), u8c(s.rest), u8c(s.from as i64)])
    }
    /// the snapshot's cannon block (protocol.ts SNAP_CANNON_MARK) rows: a ball with piece fields and a turn ramp, keys
    /// held since rolling in, or more than 255 ticks inside (inc and lys: the snapshot's balls and their layers)
    pub(crate) fn cannon_block(&self, inc: &[usize], lys: &[u8]) -> Option<Vec<u8>> {
        if self.cannons.is_empty() {
            return None;
        }
        let mut b = vec![];
        for (k, &pi) in inc.iter().enumerate() {
            let p = &self.players[pi];
            let s = &p.pw.cn;
            if self.cannon_wire(pi, lys[k]).is_none() || !(s.cturn != 0 || s.ck0 != 0 || s.cin > 255) {
                continue;
            }
            b.push(p.id);
            b.extend_from_slice(&(s.cin.clamp(0, 65535) as u16).to_le_bytes());
            b.push(s.cturn.clamp(-127, 127) as i8 as u8);
            b.push((s.ck0 & 0xff) as u8);
        }
        (!b.is_empty()).then_some(b)
    }
}

#[cfg(test)]
mod tests {
    use super::super::{base, Room, PHASE_PLAYING};
    use super::*;
    use serde_json::{json, Value};

    /// a top-down box with two cannons ('V' at 6,4 aimed right, dir 0; 'V' at 14,4 aimed up, the default) and one ball
    fn lab() -> (Room, usize) {
        let mut rows = vec!["#".repeat(22)];
        for y in 1..9 {
            let mut r: Vec<char> = format!("#{}#", ".".repeat(20)).chars().collect();
            if y == 4 {
                r[6] = 'V';
                r[14] = 'V';
            }
            if y == 7 {
                r[2] = 'r';
                r[19] = 'b';
            }
            rows.push(r.into_iter().collect());
        }
        rows.push("#".repeat(22));
        let map = json!({ "id": "can-lab", "name": "Cannon lab", "author": "test", "mode": "ctf", "tiles": rows, "pieceOpts": { "6,4": { "dir": 0 } } });
        let mut b: Value = base::game(&json!({ "map": map, "isPrivate": true, "settings": { "bots": false } }));
        b["players"] = json!([{ "name": "A", "team": 1 }]);
        let mut room = Room::from_map(&map, &b, &[1]).expect("map engine");
        room.is_private = true;
        room.start_countdown();
        room.phase_ends = room.tick + 1;
        for _ in 0..3000 {
            if room.phase == PHASE_PLAYING {
                break;
            }
            room.step();
        }
        room.step();
        let i = room.players.iter().position(|p| p.name == "A").unwrap();
        (room, i)
    }
    fn steps(room: &mut Room, i: usize, keys: u32, n: usize) {
        for _ in 0..n {
            room.players[i].keys = keys;
            room.step();
        }
    }
    /// the ball rolled into cannon `n` from just left of it; its aim once in
    fn roll_in(room: &mut Room, i: usize, n: u32) -> i64 {
        let c = room.cannons[n as usize - 1].clone();
        let h = room.players[i].h;
        room.sim.set_transform(h, c.cx - 0.9, c.cy, 0.0);
        room.sim.set_velocity(h, 3.0, 0.0);
        for _ in 0..60 {
            room.players[i].keys = 0;
            room.step();
            if room.players[i].pw.cn.can == n {
                return room.players[i].pw.cn.aim;
            }
        }
        panic!("never taken into cannon {n}");
    }
    /// in cannon `n`: Right held `turn` ticks, then the action key charged 10 ticks and let go; the aim it fired at; then
    /// out of its rest
    fn turn_and_fire(room: &mut Room, i: usize, n: u32, turn: usize) -> i64 {
        steps(room, i, 0, 2);
        steps(room, i, KEY_RIGHT, turn);
        steps(room, i, KEY_ACTION, 10);
        let aim = room.players[i].pw.cn.aim;
        steps(room, i, 0, 1);
        assert_eq!(room.players[i].pw.cn.can, 0, "fired out of cannon {n}");
        steps(room, i, 0, CANNON_REST as usize + 2);
        aim
    }
    fn aim_block(room: &mut Room) -> Option<Vec<u8>> {
        room.snapshot_body();
        let s = crate::snapdec::decode(&room.body).expect("snapshot decodes");
        s.tags.iter().find(|t| t.0 == SNAP_CANNON_AIM_MARK).map(|t| room.body[t.1..t.1 + t.2].to_vec())
    }

    /// cannon-keep: the next ball in starts at the aim the cannon was last fired at (before: its first aim every time),
    /// the other cannon untouched; the snapshot's cannon aim block names each cannon off its first aim; a bot in it turns
    /// from the kept aim; a new game puts every cannon back on its first aim and the block goes
    #[test]
    fn cannon_keeps_its_aim() {
        let (mut room, i) = lab();
        let (a1, a2) = (room.cannons[0].aim0, room.cannons[1].aim0);
        assert_eq!((a1, a2), (0, 180));
        assert_eq!(aim_block(&mut room), None, "no block while every cannon is on its first aim");
        assert_eq!(roll_in(&mut room, i, 1), a1, "first use: its first aim");
        let fired = turn_and_fire(&mut room, i, 1, 12);
        assert!(fired != a1, "turned before firing: {fired}");
        assert_eq!(room.cannons[0].aim, fired);
        assert_eq!(room.cannons[1].aim, a2, "the other cannon keeps its own");
        assert_eq!(aim_block(&mut room), Some(vec![1, fired as u8]));
        assert_eq!(roll_in(&mut room, i, 1), fired, "second use: where it was last fired");
        // (a bot in it reads that aim: keys pointing right (aim 0) turn it back the short way from the kept aim, once
        // the keys held as it rolled in are let go)
        steps(&mut room, i, 0, 1);
        let k = cannon_bot_keys(KEY_RIGHT, &room.players[i].pw.cn);
        assert_eq!(k & (KEY_LEFT | KEY_RIGHT), if aim_diff(fired, 0) > 0 { KEY_RIGHT } else { KEY_LEFT });
        let fired2 = turn_and_fire(&mut room, i, 1, 6);
        assert_eq!(room.cannons[0].aim, fired2);
        assert_eq!(roll_in(&mut room, i, 2), a2, "cannon 2's first use: its own first aim");
        turn_and_fire(&mut room, i, 2, 0);
        assert_eq!(room.cannons[1].aim, a2, "fired without turning: still its first aim");
        room.reset_game();
        assert_eq!((room.cannons[0].aim, room.cannons[1].aim), (a1, a2), "a new game: first aims");
        assert_eq!(aim_block(&mut room), None);
        assert_eq!(roll_in(&mut room, i, 1), a1);
    }
}
