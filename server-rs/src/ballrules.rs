//! shared/ballRules.ts: ball collisions and tagging, a custom game's rule and a map's own default (MapDef.collisions,
//! MapDef.tagging). Public games ignore a map's defaults and never get such a map (rotations.rs admit: customOnlyMap).
//! - collisions: on, off, teammates pass or enemies pass. A pair that passes has its contact disabled in the pre-solve
//!   (sim.rs `pass_mode` with each ball's team), so the touch still counts; the rally ball still hits balls.
//! - tagging off: a touch pops nobody (Room.touch returns after the height check, before every mode's rules).
//! The room sets the pre-solve's mode before each step (physics.ts setBallPass, room.ts tick), and spawning ignores
//! balls that would pass through (room.ts ballsOn).
use super::Room;
use serde_json::Value;

/// ballRules.ts CollideMode, by PICKED order: 'on', 'off', 'team', 'enemy'
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Collide {
    On,
    Off,
    Team,
    Enemy,
}

/// ballRules.ts modeCollide(rules, def): the mode's own default, between the map's own and on (mode-collide). Only the
/// modes and variants that pass through return one, so every other game is as before: Infection with hold to turn
/// (infect.rs, the rule infectHold), Lookalikes and Builder run (mini-games)
pub fn mode_collide(def: &Value, rules: &Value) -> Option<Collide> {
    match def["mode"].as_str() {
        Some("infect") if rules["infectHold"].as_f64().map_or(false, |v| v > 0.0) => Some(Collide::Off),
        Some("mini") if matches!(def["mini"].as_str(), Some("lookalike" | "builder")) => Some(Collide::Off),
        _ => None,
    }
}
/// the map's own collisions alone (customOnlyMap's: a mode's default doesn't make a map custom only)
fn map_collide(def: &Value) -> Option<Collide> {
    match def["collisions"].as_str() {
        Some("off") => Some(Collide::Off),
        Some("team") => Some(Collide::Team),
        Some("enemy") => Some(Collide::Enemy),
        _ => None,
    }
}
/// ballRules.ts collideMode(rules, def): the host's pick, else a Race map's Time trial, else the map's own, else the
/// mode's own (mode_collide), else on
pub fn collide_mode(rules: &Value, def: &Value, race_trial: bool) -> Collide {
    let v = rules["collide"].as_f64().unwrap_or(0.0);
    if v > 0.0 {
        // (PICKED: ['on', 'on', 'off', 'team', 'enemy'])
        return match v as i64 {
            2 => Collide::Off,
            3 => Collide::Team,
            4 => Collide::Enemy,
            _ => Collide::On,
        };
    }
    if race_trial {
        return Collide::Off;
    }
    map_collide(def).or_else(|| mode_collide(def, rules)).unwrap_or(Collide::On)
}
/// ballRules.ts taggingOn(rules, def)
pub fn tagging_on(rules: &Value, def: &Value) -> bool {
    match rules["tagging"].as_f64() {
        Some(v) if v == 1.0 => true,
        Some(v) if v == 2.0 => false,
        _ => def["tagging"] != Value::Bool(false),
    }
}
/// ballRules.ts ballsPass
pub fn balls_pass(mode: Collide, a: u8, b: u8) -> bool {
    match mode {
        Collide::Off => true,
        Collide::Team => a == b,
        Collide::Enemy => a != b,
        Collide::On => false,
    }
}
/// ballRules.ts customOnlyMap: a mini-game map (collisions or tagging off by default), map balls, abilities or Boost:
/// public games never play one
pub fn custom_only_map(def: &Value) -> bool {
    map_collide(def).map_or(false, |c| c != Collide::On)
        || !tagging_on(&Value::Null, def)
        || def["objects"].as_array().map_or(false, |a| a.iter().any(|o| o["kind"] == "ball"))
        || crate::objects::truthy(&def["abilities"])
        || def["boost"] == Value::Bool(true)
}

#[cfg_attr(tb_units, tb_units::units)] impl Room {
    /// room.ts get collideMode: a private game's, else on (a Race's Time trial as race.rs has it, and a gravity race,
    /// goal.rs: nobody bumps anybody); a public game takes the mode's own default too, with no host rules (mode_collide)
    pub(crate) fn collide_mode(&self) -> Collide {
        if self.is_private {
            collide_mode(&self.settings["rules"], self.map_def(), self.race_no_bump() || self.goal_race_room())
        } else if self.race_no_bump() {
            Collide::Off
        } else {
            mode_collide(self.map_def(), &Value::Null).unwrap_or(Collide::On)
        }
    }
    /// room.ts get taggingOn: a private game's, else on (never in a gravity race, goal.rs)
    pub(crate) fn tagging_on(&self) -> bool {
        !self.is_private || (tagging_on(&self.settings["rules"], self.map_def()) && !self.goal_race_room())
    }
    /// customGame's mini-game part: a private game whose collisions or tagging differ
    pub(crate) fn ball_rules_custom(&self) -> bool {
        self.is_private && (self.collide_mode() != Collide::On || !self.tagging_on())
    }
    /// physics.ts setBallPass before the step: the pre-solve's mode and each ball's team
    pub(crate) fn set_ball_pass(&mut self) {
        let m = self.collide_mode();
        self.sim.balls_pass = m == Collide::Off;
        self.sim.pass_mode = match m {
            Collide::Team => 2,
            Collide::Enemy => 3,
            _ => 0,
        };
        if self.sim.pass_mode != 0 {
            let mut teams = vec![0u8; 256];
            for p in &self.players {
                teams[p.id as usize] = p.team;
            }
            self.sim.ball_team = teams;
        }
    }
    /// does the ball of player i pass through player k's (room.ts ballsOn's skip)?
    pub(crate) fn passes(&self, i: usize, k: usize) -> bool {
        balls_pass(self.collide_mode(), self.players[i].team, self.players[k].team)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    #[test]
    fn modes() {
        let none = json!({});
        assert_eq!(collide_mode(&none, &json!({ "collisions": "team" }), false), Collide::Team);
        assert_eq!(collide_mode(&json!({ "collide": 1 }), &json!({ "collisions": "team" }), true), Collide::On);
        assert_eq!(collide_mode(&none, &json!({ "collisions": "team" }), true), Collide::Off);
        assert_eq!(collide_mode(&json!({ "collide": 4 }), &none, false), Collide::Enemy);
        assert!(!tagging_on(&none, &json!({ "tagging": false })));
        assert!(tagging_on(&json!({ "tagging": 1 }), &json!({ "tagging": false })));
        assert!(!tagging_on(&json!({ "tagging": 2 }), &none));
        assert!(balls_pass(Collide::Team, 1, 1) && !balls_pass(Collide::Team, 1, 2) && balls_pass(Collide::Enemy, 1, 2));
        assert!(custom_only_map(&json!({ "tagging": false })) && custom_only_map(&json!({ "objects": [{ "kind": "ball" }] })) && !custom_only_map(&json!({ "collisions": "on", "tagging": true })));
    }
    /// mode-collide: host pick, then the map's own, then the mode's, then on
    #[test]
    fn mode_default_order() {
        let none = json!({});
        let hold = json!({ "infectHold": 2 });
        let inf = json!({ "mode": "infect" });
        // (the mode's default with the rule on; none without it)
        assert_eq!(mode_collide(&inf, &hold), Some(Collide::Off));
        assert_eq!(mode_collide(&inf, &none), None);
        assert_eq!(mode_collide(&inf, &json!({ "infectHold": 0 })), None);
        assert_eq!(collide_mode(&hold, &inf, false), Collide::Off);
        assert_eq!(collide_mode(&none, &inf, false), Collide::On);
        // (the host's pick beats it)
        assert_eq!(collide_mode(&json!({ "infectHold": 2, "collide": 1 }), &inf, false), Collide::On);
        assert_eq!(collide_mode(&json!({ "infectHold": 2, "collide": 3 }), &inf, false), Collide::Team);
        // (the map's own beats it)
        assert_eq!(collide_mode(&hold, &json!({ "mode": "infect", "collisions": "enemy" }), false), Collide::Enemy);
        // (the mini-games that pass through)
        assert_eq!(mode_collide(&json!({ "mode": "mini", "mini": "lookalike" }), &none), Some(Collide::Off));
        assert_eq!(mode_collide(&json!({ "mode": "mini", "mini": "builder" }), &none), Some(Collide::Off));
        assert_eq!(collide_mode(&json!({ "collide": 1 }), &json!({ "mode": "mini", "mini": "builder" }), false), Collide::On);
        // (every existing mode and mini-game: none)
        for m in ["ctf", "nf", "race", "trails", "knock", "egg", "disc", "rally", "hang", "goal"] {
            assert_eq!(mode_collide(&json!({ "mode": m }), &hold), None, "{m}");
        }
        for g in ["boostball", "spleef", "keepaway", "freeze", "potato", "hoops", "volley", "heavyweights", "koth", "joust"] {
            assert_eq!(mode_collide(&json!({ "mode": "mini", "mini": g }), &hold), None, "{g}");
        }
        // (a mode's default doesn't make a map custom only)
        assert!(!custom_only_map(&json!({ "mode": "mini", "mini": "builder" })));
    }
}
