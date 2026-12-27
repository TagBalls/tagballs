//! Party mini-games: Cannon wars (groupD.ts CannonWars, Siege; mini.rs is the frame). Each side's core is an end zone
//! inside a fort of glass panes (contraptions.rs glass: a hard hit shatters a pane for the round); cannons ('V',
//! cannon.rs) in front of each fort aim at the other. A ball on the other team's core scores for its team: a point to
//! it, the cap event and "<name> breaks in.", then everyone lines up (held still LINE_UP ticks) and the forts are whole
//! again. First to CANNON.win, else most at the buzzer (the room's score). A team game, experimental: private games and
//! Party only. Its bots play in the bot brain (the glass panes' state in the block's "x"; a bot in a cannon turns and
//! fires with cannon.rs cannon_bot_keys after the brain's keys).
use super::mini::Game;
use super::*;
use serde_json::json;

/// groupD.ts CANNON.win, LINE_UP
const WIN: u32 = 3;
const LINE_UP: u32 = 90;

#[derive(Clone, Debug, Default)]
pub struct Cannons {
    pub(crate) hold_until: u32,
}

#[cfg_attr(tb_units, tb_units::units)] impl Room {
    fn cannons_game(&mut self) -> &mut Cannons {
        match &mut self.mini.as_mut().unwrap().game {
            Game::Cannons(d) => d,
            _ => unreachable!(),
        }
    }
    /// setup(): the forts whole, no hold
    pub(crate) fn cw_setup(&mut self) {
        self.ct_home_all();
        let m = self.mini.as_mut().unwrap();
        m.game = Game::Cannons(Cannons { hold_until: 0 });
        m.data = Some(json!({ "hold": 0 }));
        m.hud = format!("First to {WIN}. Reach their core");
    }
    /// begin()
    pub(crate) fn cw_begin(&mut self) {
        self.ct_home_all();
    }
    /// hold(p): the line-up after a score
    pub(crate) fn cw_hold(&self) -> bool {
        matches!(self.mini.as_ref().map(|m| &m.game), Some(Game::Cannons(d)) if self.tick < d.hold_until)
    }
    /// onCore(p): its middle on the other team's end zone
    fn cw_on_core(&self, k: usize) -> bool {
        let (x, y) = self.mini_pos(k);
        let want = match self.players[k].team { 1 => 2, 2 => 1, t => t };
        let (cx, cy) = (x.floor() as i64, y.floor() as i64);
        let w = self.w as i64;
        if cx < 0 || cy < 0 || cx >= w {
            return false;
        }
        let cell = (cy * w + cx) as usize;
        self.by_cell.get(cell).map_or(false, |fs| fs.iter().any(|&fi| self.feats[fi].kind == FeatKind::Endzone && self.feats[fi].team == want))
    }
    /// step(): someone on the other core scores, everyone lines up, the forts whole again; first to WIN ends it
    pub(crate) fn cw_step(&mut self) {
        let t = self.tick;
        if t < self.cannons_game().hold_until {
            return;
        }
        for k in self.mini_live() {
            if !self.cw_on_core(k) {
                continue;
            }
            let (id, team, name) = (self.players[k].id, self.players[k].team, self.players[k].name.clone());
            self.mini_add(id, 1);
            self.players[k].ext.stats.captures += 1;
            // (hooks.points: the stats tracker, the score)
            self.st_scored(team, 1);
            if team == 1 || team == 2 {
                self.score[(team - 1) as usize] += 1;
            }
            self.events.push(Event::Cap { id, team });
            self.system(&format!("{name} breaks in."), None);
            // (lineUp: everyone back on a spawn, held still a moment)
            for q in self.mini_playing() {
                self.mode_respawn(q);
            }
            let hold = t + LINE_UP;
            self.cannons_game().hold_until = hold;
            self.ct_home_all();
            let m = self.mini.as_mut().unwrap();
            m.data = Some(json!({ "hold": hold }));
            m.hud = format!("{name} broke in · first to {WIN}");
            if self.score[0].max(self.score[1]) >= WIN {
                self.mini_end();
            }
            return;
        }
    }
}
