//! The modes' own rules read live, as the Node room's modes read `room.settings.rules` each time (race.ts, infection.ts,
//! trails.ts, eggball.ts discStallTicks): a host's change in the lobby or in play reaches the mode at once. tb-rooms'
//! modes keep the values they read at the build, so Room::set_rules hands them the new rules (rules.rs): the Race's
//! style, laps, team race and records rule, Infection's slow zombies, Light trails' trail life and rounds to win,
//! Frisbee's stall time. (Boostball's Ram pops, bbDemo, are read every tick already: room.rs.)
use super::Room;

#[cfg_attr(tb_units, tb_units::units)] impl Room {
    /// Room.setRules for the modes: each one's rules from the private game's rules now
    pub(crate) fn mode_rules_live(&mut self) {
        let base = serde_json::json!({ "isPrivate": self.is_private, "settings": { "rules": self.settings["rules"].clone() } });
        let map = self.map_def.clone();
        if let Some(m) = self.race.as_mut() {
            m.live_rules(&map, &base);
        }
        if let Some(m) = self.infect.as_mut() {
            m.live_rules(&map, &base);
        }
        if self.trails.is_some() {
            let grid = self.grid_on(0).to_vec();
            self.trails.as_mut().unwrap().live_rules(&map, &grid, &base);
        }
        let stall = if self.is_private { self.settings["rules"]["discStall"].as_f64() } else { None };
        if let Some(e) = self.eggs.egg.as_mut() {
            e.live_stall(super::js_round(stall.unwrap_or(3.0) * 60.0) as i64);
        }
    }
}
