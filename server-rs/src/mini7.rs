//! Party mini-games on the map's crates (contraptions.rs; mini.rs is the frame): Herding (groupC.ts Herding, Pasture)
//! and Curling (groupD.ts Curling, Sheet). Both are team games on the room's score, not For fun picks (experimental):
//! private games and Party only. Their bots play in the bot brain, which reads the crates as the room has them
//! (brainProps.ts propsOut: contraptions.rs ct_props_x, the block's "x").
//! - Herding: the crates are the flock; one whose middle is on a team's end zone tile is in that team's pen. Every 15
//!   ticks the pens are counted (the room's score, data {r, b}, the HUD); most penned at the buzzer wins. The flock
//!   goes back to the map's spots at the round's setup and its start (home: no setActive).
//! - Curling: each team's house is its target mark (else Sheet's), radius SHEET.r; every 15 ticks each team's stones
//!   in its house are the room's score; at the buzzer a tie on stones goes to the team with the nearer stone (a point
//!   to it). Every free prop back home, still and in play at the setup and the start (resetProps).
use super::mini::{jn, Game};
use super::*;
use serde_json::json;

/// shared/minis/groupD.ts SHEET (the houses and their radius)
const SHEET_HOUSE: [(f64, f64); 2] = [(7.0, 10.0), (37.0, 10.0)];
const SHEET_R: f64 = 3.2;

/// Herding: the pens' counts as last published
#[derive(Clone, Debug, Default)]
pub struct Herd {
    penned: [i64; 2],
}

#[cfg_attr(tb_units, tb_units::units)] impl Room {
    // ---------- shared ----------

    /// the crates by contraption index, with their body's place (crates(room): every crate with a body)
    fn crate_spots(&self) -> Vec<(usize, f64, f64)> {
        let Some(cw) = self.ct.as_ref() else { return vec![] };
        cw.list.iter().filter(|lv| lv.kind == "crate").map(|lv| {
            let b = self.sim.body(lv.body);
            (lv.i, b.px, b.py)
        }).collect()
    }
    /// the brain's "x" for these games: the crates (brainProps.ts propsOut)
    pub(crate) fn props_brain_x(&self) -> String {
        crate::room::runs::canon_json(&self.ct_props_x())
    }

    // ---------- Herding ----------

    fn herd(&self) -> &Herd {
        match &self.mini.as_ref().unwrap().game {
            Game::Herd(d) => d,
            _ => unreachable!(),
        }
    }
    /// home(): every crate back where the map puts it, still (its own spot and angle, not setActive)
    fn herd_home(&mut self) {
        let Some(cw) = self.ct.as_ref() else { return };
        let homes: Vec<(usize, f64, f64, f64)> = cw.list.iter().filter(|lv| lv.kind == "crate").map(|lv| (lv.i, lv.c.x, lv.c.y, (lv.c.angle * std::f64::consts::PI) / 180.0)).collect();
        for (i, x, y, a) in homes {
            self.ct_place(i, x, y, a);
            self.ct_speed(i, 0.0, 0.0, 0.0);
        }
    }
    /// setup()
    pub(crate) fn herd_setup(&mut self) {
        self.herd_home();
        let m = self.mini.as_mut().unwrap();
        m.game = Game::Herd(Herd::default());
        m.hud = "Push the crates into your pen".into();
    }
    /// begin()
    pub(crate) fn herd_begin(&mut self) {
        self.herd_home();
    }
    /// flock(): the crates now and whose pen each is in (the end zone under its middle; 0: none)
    fn herd_flock(&self) -> Vec<u8> {
        let w = self.w as i64;
        self.crate_spots().into_iter().map(|(_, x, y)| {
            let (cx, cy) = (x.floor() as i64, y.floor() as i64);
            let k = cy * w + cx;
            let cell = if cx < 0 || cy < 0 || cx >= w || k as usize >= self.by_cell.len() { &[][..] } else { &self.by_cell[k as usize][..] };
            cell.iter().map(|&fi| &self.feats[fi]).find(|f| f.kind == FeatKind::Endzone).map_or(0, |f| f.team)
        }).collect()
    }
    /// step(): every 15 ticks the pens counted
    pub(crate) fn herd_step(&mut self) {
        if self.tick % 15 != 0 {
            return;
        }
        let fl = self.herd_flock();
        let r = fl.iter().filter(|&&p| p == 1).count() as i64;
        let b = fl.iter().filter(|&&p| p == 2).count() as i64;
        let m = self.mini.as_ref().unwrap();
        let old = self.herd().penned;
        if r != old[0] || b != old[1] || m.data.is_none() {
            let m = self.mini.as_mut().unwrap();
            m.game = Game::Herd(Herd { penned: [r, b] });
            m.data = Some(json!({ "r": r, "b": b }));
            m.hud = format!("Red {r} · Blue {b} penned");
            self.score = [r as u32, b as u32];
        }
    }
    /// timeUp(): the last count, who penned more, the end
    pub(crate) fn herd_time_up(&mut self) {
        self.herd_step();
        let [r, b] = self.herd().penned;
        self.system(if r > b { "Red penned more." } else if b > r { "Blue penned more." } else { "Pens level." }, None);
        self.mini_end();
    }
    /// rank(): byTeam on the pens
    pub(crate) fn herd_rank(&self) -> Vec<Vec<u8>> {
        let [r, b] = self.herd().penned;
        self.by_team_counts(r, b)
    }
    /// winner(): winnerOf on the pens
    pub(crate) fn herd_winner(&self) -> u8 {
        let [r, b] = self.herd().penned;
        if r > b { 1 } else if b > r { 2 } else { 0 }
    }
    /// byTeam(playing, red, blue): the best team first, a tie all together
    fn by_team_counts(&self, red: i64, blue: i64) -> Vec<Vec<u8>> {
        let all = self.mini_playing();
        let r: Vec<u8> = all.iter().filter(|&&k| self.players[k].team == 1).map(|&k| self.players[k].id).collect();
        let b: Vec<u8> = all.iter().filter(|&&k| self.players[k].team == 2).map(|&k| self.players[k].id).collect();
        if red == blue {
            return [[r, b].concat()].into_iter().filter(|g| !g.is_empty()).collect();
        }
        (if red > blue { [r, b] } else { [b, r] }).into_iter().filter(|g| !g.is_empty()).collect()
    }

    // ---------- Curling ----------

    /// houses(): each team's target mark, else Sheet's
    fn curling_houses(&self) -> [(f64, f64); 2] {
        let mark = |team: u64| self.map_def["marks"].as_array().and_then(|a| a.iter().find(|m| m["k"].as_str() == Some("target") && m["team"].as_u64() == Some(team))).map(|m| (m["x"].as_f64().unwrap_or(0.0), m["y"].as_f64().unwrap_or(0.0)));
        [mark(1).unwrap_or(SHEET_HOUSE[0]), mark(2).unwrap_or(SHEET_HOUSE[1])]
    }
    /// setup(): every prop home, the houses in the data
    pub(crate) fn curling_setup(&mut self) {
        self.ct_home_all();
        let h = self.curling_houses();
        let m = self.mini.as_mut().unwrap();
        m.game = Game::Curling;
        m.data = Some(json!({ "houses": [[jn(h[0].0), jn(h[0].1)], [jn(h[1].0), jn(h[1].1)]], "r": jn(SHEET_R) }));
        m.hud = "Most stones in your house wins".into();
    }
    /// begin()
    pub(crate) fn curling_begin(&mut self) {
        self.ct_home_all();
    }
    /// count(team): its stones in its house, and the nearest one to its middle
    fn curling_count(&self, team: u8) -> (u32, f64) {
        let h = self.curling_houses()[if team == 1 { 0 } else { 1 }];
        let (mut n, mut near) = (0, f64::INFINITY);
        for (_, x, y) in self.crate_spots() {
            let d = js_hypot(x - h.0, y - h.1);
            near = near.min(d);
            if d < SHEET_R {
                n += 1;
            }
        }
        (n, near)
    }
    /// step(): every 15 ticks the score and the HUD
    pub(crate) fn curling_step(&mut self) {
        if self.tick % 15 != 0 {
            return;
        }
        let (r, b) = (self.curling_count(1).0, self.curling_count(2).0);
        if r != self.score[0] || b != self.score[1] {
            self.score = [r, b];
        }
        let hi = r.max(b);
        let hud = if r == b { format!("Level at {r}") } else { format!("{} ahead, {hi} {} to {}", if r > b { "Red" } else { "Blue" }, if hi == 1 { "stone" } else { "stones" }, r.min(b)) };
        self.mini.as_mut().unwrap().hud = hud;
    }
    /// timeUp(): the stones counted, a tie on stones to the nearer stone; then the end
    pub(crate) fn curling_time_up(&mut self) {
        let (r, b) = (self.curling_count(1), self.curling_count(2));
        self.score = [r.0, b.0];
        if r.0 == b.0 && r.1 != b.1 {
            self.score = if r.1 < b.1 { [r.0 + 1, b.0] } else { [r.0, b.0 + 1] };
        }
        self.mini_end();
    }
}
