//! Party mini-games: King of the hill (core.ts KingOfTheHill, Summit; mini.rs is the frame). A ring KOTH.r tiles across
//! on the map's hill zones in the order placed (else the middle and the four quarters' middles, the open floor nearest
//! each), moving to the next every 20 s; each second everyone in it scores a point, two when alone in it; the HUD says
//! who holds it and who leads. Everyone for themselves, ranked on points. Not a For fun pick (experimental): private
//! games and Party only.
//! No bots: Node's room thinks for its bots itself (the game's botTarget), so it's people only here.
use super::mini::Game;
use super::*;
use serde_json::json;

/// core.ts KOTH
const R: f64 = 2.6;
const MOVE: u32 = 20 * 60;

/// KothData: the ring's middle, its size, when it moves, which spot
#[derive(Clone, Debug, Default)]
pub struct Koth {
    x: f64,
    y: f64,
    next: u32,
    i: usize,
}

#[cfg_attr(tb_units, tb_units::units)] impl Room {
    fn koth(&self) -> Koth {
        match &self.mini.as_ref().unwrap().game {
            Game::Koth(d) => d.clone(),
            _ => unreachable!(),
        }
    }
    /// this.data = this.d
    fn koth_set(&mut self, d: Koth) {
        let m = self.mini.as_mut().unwrap();
        m.data = Some(json!({ "x": super::mini::jn(d.x), "y": super::mini::jn(d.y), "r": super::mini::jn(R), "next": d.next, "i": d.i }));
        m.game = Game::Koth(d);
    }
    /// spots(): the hill zones, else the open floor nearest the middle and the four quarters' middles
    fn koth_spots(&self) -> Vec<(f64, f64)> {
        let hills = self.mini_marks("hill");
        if !hills.is_empty() {
            return hills;
        }
        let open = self.mini_open_floor();
        [(0.5, 0.5), (0.27, 0.3), (0.73, 0.7), (0.73, 0.3), (0.27, 0.7)].iter().map(|&(fx, fy)| {
            let t = (self.w as f64 * fx, self.h as f64 * fy);
            let (mut best, mut bd) = (open.first().copied().unwrap_or(t), f64::INFINITY);
            for &o in &open {
                let d = js_hypot(o.0 - t.0, o.1 - t.1);
                if d < bd {
                    bd = d;
                    best = o;
                }
            }
            best
        }).collect()
    }
    /// setup(): the ring on the first spot
    pub(crate) fn koth_setup(&mut self) {
        let (x, y) = self.koth_spots()[0];
        self.koth_set(Koth { x, y, next: 0, i: 0 });
        self.mini.as_mut().unwrap().hud = "Get in the ring".into();
    }
    /// begin(): it moves 20 s from now
    pub(crate) fn koth_begin(&mut self) {
        let d = Koth { next: self.tick + MOVE, ..self.koth() };
        self.koth_set(d);
    }
    /// step(): the ring moves on; each second the points and the HUD
    pub(crate) fn koth_step(&mut self) {
        let d = self.koth();
        if self.tick >= d.next {
            let sp = self.koth_spots();
            let i = (d.i + 1) % sp.len();
            let t = self.tick;
            self.koth_set(Koth { x: sp[i].0, y: sp[i].1, next: t + MOVE, i });
        }
        if self.tick % 60 != 0 {
            return;
        }
        let d = self.koth();
        let ins: Vec<usize> = self.mini_live().into_iter().filter(|&k| {
            let (x, y) = self.mini_pos(k);
            js_hypot(x - d.x, y - d.y) < R
        }).collect();
        let n = if ins.len() == 1 { 2 } else { 1 };
        for &k in &ins {
            let id = self.players[k].id;
            self.mini_add(id, n);
        }
        // (the top of the points, the first in the Map's order on a tie)
        let m = self.mini.as_ref().unwrap();
        let mut top: Option<(u8, i64)> = None;
        for &(id, v) in m.pts_list() {
            if top.map_or(true, |t| v > t.1) {
                top = Some((id, v));
            }
        }
        let mut hud = match ins.len() {
            1 => format!("{} holds the hill", self.players[ins[0]].name),
            0 => "The ring is empty".to_string(),
            n => format!("{n} in the ring"),
        };
        if let Some((id, v)) = top {
            if let Some(k) = self.idx(id) {
                hud += &format!(" · {} leads {v}", self.players[k].name);
            }
        }
        self.mini.as_mut().unwrap().hud = hud;
    }
}
