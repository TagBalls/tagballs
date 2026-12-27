//! Party mini-games, group G (server/minis/groupG.ts ArrowsMini; mini.rs is the frame): Arrows (Longbow: hit points),
//! Death arrows (Quiver: one hit pops) and Ledge arrows (Ledges, side view: hits knock you back, falling off is out).
//! The map gives everyone the Arrows ability (MapDef.abilities: abilities.rs, arrows.rs), so the shots, flights, hits
//! and pops are the abilities' own; the game keeps who is out (an elimination game), the HUD's count of who is left
//! and, on a side-view map, the fall: ARROW_DROP tiles under the lowest ledge pops you, credited to the last arrow
//! that hit you within 4 s. Bots: through the bot brain on the top-down maps (modebrain.rs: nothing besides the
//! state, the abilities' "a" and "w"); Ledge arrows is a gravity map, people only as the brain plays none.
use super::mini::Game;
use super::*;

/// groupG.ts ARROW_DROP: how far under the lowest ledge a ball is out
const ARROW_DROP: f64 = 3.0;
/// a fall this soon after an arrow's hit is the shooter's (ticks)
const FALL_CREDIT: u32 = 240;

#[derive(Clone, Debug)]
pub struct Arrows {
    /// side view: who last hit each ball with an arrow, and when (a Map kept for the game, not the round)
    hit_by: Vec<(u8, u8, u32)>,
    /// side view: the line under the lowest ledge (worked out once; -1 not yet)
    drop_y: f64,
}
impl Default for Arrows {
    fn default() -> Self {
        Arrows { hit_by: vec![], drop_y: -1.0 }
    }
}

#[cfg_attr(tb_units, tb_units::units)] impl Room {
    fn arrows_mini(&mut self) -> &mut Arrows {
        match &mut self.mini.as_mut().unwrap().game {
            Game::Arrows(a) => a,
            _ => unreachable!(),
        }
    }
    /// setup()
    pub(crate) fn arrows_setup(&mut self) {
        self.mini.as_mut().unwrap().hud = "Last ball standing".into();
    }
    /// step(): the fall on a side-view map; every 15 ticks the HUD's count
    pub(crate) fn arrows_step(&mut self) {
        if self.grav.is_some() {
            self.arrows_fall_off();
        }
        if self.tick % 15 != 0 {
            return;
        }
        let left = self.mini_playing().into_iter().filter(|&k| self.mini_in_round(self.players[k].id)).count();
        self.mini.as_mut().unwrap().hud = format!("{left} left");
    }
    /// fallOff()
    fn arrows_fall_off(&mut self) {
        if self.arrows_mini().drop_y < 0.0 {
            let mut low = 0usize;
            for (y, row) in self.grid.iter().enumerate().take(self.h.max(0) as usize) {
                if row.iter().any(|&c| c == '#') {
                    low = y;
                }
            }
            let h = self.h as f64;
            self.arrows_mini().drop_y = (h - 0.6).min(low as f64 + 1.0 + ARROW_DROP);
        }
        let hits: Vec<(u8, u8, u32)> = self.pz.abw.arrows.iter().filter_map(|a| a.hit.map(|(at, v)| (v, a.id, at))).collect();
        {
            let d = self.arrows_mini();
            for (v, by, at) in hits {
                match d.hit_by.iter_mut().find(|e| e.0 == v) {
                    Some(e) => {
                        if e.2 < at {
                            e.1 = by;
                            e.2 = at;
                        }
                    }
                    None => d.hit_by.push((v, by, at)),
                }
            }
        }
        let drop_y = self.arrows_mini().drop_y;
        let (w, h) = (self.w as f64, self.h as f64);
        for k in self.mini_live() {
            let id = self.players[k].id;
            if !self.mini_in_round(id) {
                continue;
            }
            let (qx, qy) = self.mini_pos(k);
            if qy < drop_y {
                continue;
            }
            let t = self.tick;
            let d = self.arrows_mini();
            let hit = d.hit_by.iter().find(|e| e.0 == id).copied();
            d.hit_by.retain(|e| e.0 != id);
            let by = hit.filter(|e| (t as i64 - e.2 as i64) < FALL_CREDIT as i64).and_then(|e| self.idx(e.1)).filter(|&b| b != k);
            self.pop(k, by, "fall", Some((qx.min(w).max(0.0), qy.min(h))));
        }
    }
}
