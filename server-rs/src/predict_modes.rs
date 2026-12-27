//! The game kinds the page's predictor plays past public capture the flag and neutral flag (room-wasm-9g; predict.rs is
//! the predictor itself): custom games and the modes. Nothing a server plays reads this file (Room.pred is None there).
//!
//! The modes' movement rules in the input (room.rs step_move: a ball holding still, coasting, its top speed's share and
//! the mode's last word on its velocity) are asked of the room's mode state on a server. A predictor's room has no mode
//! state of its own (no rounds start in it: no touches, timers or messages run there), so the page gives the answers
//! its own mode code gives (game/rustPredictModes.ts: client/game/modes' ClientMode hold, coast, speedScale and whether
//! drive is on, from the game state the page has), each ball each step, and the room's own hooks (trails_hold,
//! knock_hold, mini_hold, bowl_coast, infect_speed_scale and mini_speed_scale, trails_drive) take them. What drive does
//! with the velocity is the room's own code (trails.rs keep_moving, shared/trailsFix.ts in both rooms).
use super::*;

/// pred_keys' bits for the mode's answers this step: the ball holds still (ClientMode.hold)
pub const PRED_HOLD: u32 = 8;
/// its keys don't steer (ClientMode.coast, where the ball is before the input)
pub const PRED_COAST: u32 = 16;
/// the mode's last word on the velocity is on (Light trails' keepMoving: TrailsClient.driveOn)
pub const PRED_DRIVE: u32 = 32;
/// the ball's abilities fire anew (a rope cast, an arrow shot): your own ball only, as client.ts stepAll's abFire
pub const PRED_FIRE: u32 = 64;
const MODE_BITS: u32 = PRED_HOLD | PRED_COAST | PRED_DRIVE | PRED_FIRE;
/// an arrow's number the page has as negative (its own shot, abilities.ts shoot's `predicted`), as the room keeps it
const NEG: u32 = 0x8000_0000;
/// an AbState as numbers (pred_ab, pred_abs): id, has one (1/0), k, a rope (1/0) and its x, y, len, hv, th, tw, fuel,
/// thr, chg, cd, dmg and heal (-1: not set yet), gm, gl, gf
pub const AB: usize = 19;
/// an arrow as numbers (pred_arrows): n (negative: the page's own shot), id, team, x, y, vx, vy, g, at, end, ex, ey, l,
/// k, the tick it hit (-1: none) and the ball it hit
pub const ARROW: usize = 16;

/// the page's mode answers for the next step, by ball id
pub struct PredModes {
    bits: [u8; 256],
    /// the top speed's share (ClientMode.speedScale), NaN where the mode says none
    scale: [f64; 256],
    /// the arrows before the step (step_before) with the page's count of its own shots
    arrows_was: Option<(u32, Vec<super::arrows::Arrow>)>,
}

impl Default for PredModes {
    fn default() -> Self {
        PredModes { bits: [0; 256], scale: [f64::NAN; 256], arrows_was: None }
    }
}

/// the mini-games it plays (game/rustPredictModes.ts MINIS): those whose rules in the input are the mode's answers
/// alone, each proven on its map (scripts/rs-pred-kinds.ts); the others keep the TypeScript predictor: Dungeon (its foes'
/// own bodies, client minis syncBody and ownHazards), Boostball (Boost and the big ball's air), Bowling, Curling, Herd and
/// Siege (props), Spleef, Hot potato, Red light, Skate rink and Survival (ramps and air), Simon (belts), and the
/// gravity ones; Hockey's puck is a big ball the page makes (predict_egg.rs, room-wasm-9e)
pub const MINIS: &[&str] = &["keepaway", "koth", "knockout", "dodge", "memory", "freeze", "gold", "joust", "jugg", "gungame", "chairs", "arrows", "deatharrows", "paint", "tilt", "wisp", "hockey"];

/// what the game needs that the predictor doesn't play yet, past what predict.rs unfit refuses (None: it plays it).
/// The modes it plays: capture the flag and neutral flag (with Reach the goal and hold-time wins on flag maps),
/// Knockout, Infection, Light trails, Race and the mini-games in MINIS, and Eggball, Frisbee and Rally (predict_egg.rs:
/// the egg's answers from the page, the big ball made as the page makes it). A game's abilities (a custom game's rule or the
/// map's own: Grapple, Heavy, Thrusters and arrows on every ball) are played both ways: each ball's AbState and the
/// world's arrows as the page has them before a step (pred_ab, pred_arrows), back after it (pred_abs, pred_arrows_out);
/// only your own ball casts a rope or shoots (PRED_FIRE, as client.ts's abFire), its shots the page's own (negative
/// numbers), and the arrows' pops are the room's alone (room.rs: not in a predictor's step).
/// `on` (tsoff-6): the kinds the page switched on past these (the base's `predKinds`, shared/rustSimLive.ts RP_KINDS:
/// a mode by its name, a mini-game as "mini:<id>"), each on once rs-pred-test proves it; nothing here is played for
/// such a kind but what the page's mode code answers (hold, coast, top speed, drive: PredModes), so a kind whose rules
/// in the input are more than those shows as frames that differ in its proof and stays off.
pub(crate) fn unfit(r: &Room, on: &[String]) -> Option<&'static str> {
    let mode = r.map_def["mode"].as_str().unwrap_or("ctf");
    if !matches!(mode, "ctf" | "nf" | "knock" | "infect" | "trails" | "race" | "mini" | "egg" | "disc" | "rally") && !on.iter().any(|k| k == mode) {
        return Some("mode");
    }
    let mini = r.map_def["mini"].as_str().unwrap_or("");
    if mode == "mini" && !MINIS.contains(&mini) && !on.iter().any(|k| k.strip_prefix("mini:") == Some(mini)) {
        return Some("mini-game");
    }
    None
}

/// the predictor's room opened: the game's abilities as the room syncs them each tick (abilities.rs sync_abilities;
/// a rules change mid-map drops the page to the TypeScript predictor, client.ts)
pub(crate) fn open(r: &mut Room) {
    r.sync_abilities();
}

impl super::predict::Pred {
    /// a ball's top speed share for the next step as the page's mode gives it (NaN: none)
    pub fn scale(&mut self, id: u8, s: f64) {
        self.room.pred.as_mut().unwrap().modes.scale[id as usize] = s;
    }
}

impl super::predict::Pred {
    /// a ball's aim for the next step (the input's aim code: yours as the page sends it, 0 for everyone else; read by
    /// the abilities only)
    pub fn aim(&mut self, id: u8, aim: u32) {
        if let Some(p) = self.room.players.iter_mut().find(|p| p.id == id) {
            p.pw.aim = aim;
        }
    }
    /// a ball's abilities' state as the page has it (`AB` numbers: abilities.ts AbState); its fixture made to match when
    /// Heavy came on or off (applyAbBlock's fitBall)
    pub fn ab(&mut self, v: &[f64]) {
        let r = &mut self.room;
        let Some(i) = r.players.iter().position(|p| p.id == v[0] as u8) else { return };
        let was = r.players[i].pw.ab.as_ref().map_or(false, |s| s.hv);
        r.players[i].pw.ab = (v[1] != 0.0).then(|| super::abilities::AbState {
            k: v[2] as u32,
            hook: (v[3] != 0.0).then_some((v[4], v[5], v[6])),
            hv: v[7] != 0.0,
            th: v[8],
            tw: v[9],
            fuel: v[10],
            thr: v[11] as u32,
            chg: v[12] as u32,
            cd: v[13] as u32,
            dmg: v[14].max(0.0) as u32,
            heal: v[15].max(0.0) as u32,
            gm: v[16] as u32,
            gl: v[17] as u32,
            gf: v[18] as u32,
            hit: v[14] >= 0.0,
        });
        if r.players[i].pw.ab.as_ref().map_or(false, |s| s.hv) != was {
            r.fit_ball(i);
        }
    }
    /// every ball's abilities' state after the last step (`AB` numbers each)
    pub fn abs(&self) -> Vec<f64> {
        let mut o = Vec::with_capacity(self.room.players.len() * AB);
        for p in &self.room.players {
            match p.pw.ab.as_ref() {
                None => {
                    o.push(p.id as f64);
                    o.extend_from_slice(&[0.0; AB - 1]);
                }
                Some(s) => {
                    let (hk, hx, hy, hl) = s.hook.map_or((0.0, 0.0, 0.0, 0.0), |(x, y, l)| (1.0, x, y, l));
                    let (dmg, heal) = if s.hit { (s.dmg as f64, s.heal as f64) } else { (-1.0, -1.0) };
                    o.extend_from_slice(&[p.id as f64, 1.0, s.k as f64, hk, hx, hy, hl, s.hv as u8 as f64, s.th, s.tw, s.fuel, s.thr as f64, s.chg as f64, s.cd as f64, dmg, heal, s.gm as f64, s.gl as f64, s.gf as f64]);
                }
            }
        }
        o
    }
    /// the page's world's arrows (abilities.ts setArrows, its own shots kept) and its count of its own shots: the count,
    /// then `ARROW` numbers each
    pub fn arrows(&mut self, v: &[f64]) {
        let w = &mut self.room.pz.abw;
        w.n = v[0] as u32;
        w.arrows = v[1..].chunks_exact(ARROW).map(|a| super::arrows::Arrow {
            n: if a[0] < 0.0 { NEG | (-a[0]) as u32 } else { a[0] as u32 },
            id: a[1] as u8,
            team: a[2] as u8,
            x: a[3],
            y: a[4],
            vx: a[5],
            vy: a[6],
            g: a[7],
            at: a[8] as u32,
            end: a[9] as u32,
            ex: a[10],
            ey: a[11],
            l: a[12] as u8,
            k: a[13],
            hit: (a[14] >= 0.0).then_some((a[14] as u32, a[15] as u8)),
        }).collect();
    }
    /// the arrows after the last step when the step changed them (a shot, a hit, one gone), else nothing: the count of
    /// the page's own shots, then `ARROW` numbers each; the step's new shots are the page's own (negative)
    pub fn arrows_out(&mut self) -> Vec<f64> {
        let Some(was) = self.room.pred.as_mut().unwrap().modes.arrows_was.take() else { return vec![] };
        let w = &mut self.room.pz.abw;
        let same = was.1.len() == w.arrows.len() && was.1.iter().zip(&w.arrows).all(|(a, b)| a.n == b.n && a.id == b.id && a.at == b.at && a.hit == b.hit);
        if same && was.0 == w.n {
            return vec![];
        }
        // (the shots the step made: none of them was there before)
        for a in &mut w.arrows {
            if a.n & NEG == 0 && !was.1.iter().any(|b| b.n == a.n && b.id == a.id && b.at == a.at) {
                a.n |= NEG;
            }
        }
        let mut o = Vec::with_capacity(1 + w.arrows.len() * ARROW);
        o.push(w.n as f64);
        for a in &w.arrows {
            let n = if a.n & NEG != 0 { -((a.n & !NEG) as f64) } else { a.n as f64 };
            let (ht, hv) = a.hit.map_or((-1.0, 0.0), |(t, v)| (t as f64, v as f64));
            o.extend_from_slice(&[n, a.id as f64, a.team as f64, a.x, a.y, a.vx, a.vy, a.g, a.at as f64, a.end as f64, a.ex, a.ey, a.l as f64, a.k, ht, hv]);
        }
        o
    }
}

/// before a predictor's step: the arrows as they were (for arrows_out), when the game has abilities
pub(crate) fn step_before(r: &mut Room) {
    if r.pz.ab.is_some() {
        let was = (r.pz.abw.n, r.pz.abw.arrows.clone());
        r.pred.as_mut().unwrap().modes.arrows_was = Some(was);
    }
}

/// pred_keys' bits for a ball: the mode's answers kept for the room's hooks
pub(crate) fn keys(r: &mut Room, id: u8, bits: u32) {
    if let Some(pr) = r.pred.as_mut() {
        pr.modes.bits[id as usize] = (bits & MODE_BITS) as u8;
    }
}

#[cfg_attr(tb_units, tb_units::units)] impl Room {
    /// a predictor's room: the page's answer for this ball (one of the bits above); None on a server
    pub(crate) fn pred_mode(&self, i: usize, bit: u32) -> Option<bool> {
        let pr = self.pred.as_ref()?;
        Some(pr.modes.bits[self.players[i].id as usize] as u32 & bit != 0)
    }
    /// a predictor's room: the page's top speed share for this ball (Some(None): none); None on a server
    pub(crate) fn pred_mode_scale(&self, i: usize) -> Option<Option<f64>> {
        let pr = self.pred.as_ref()?;
        let s = pr.modes.scale[self.players[i].id as usize];
        Some((!s.is_nan()).then_some(s))
    }
}
