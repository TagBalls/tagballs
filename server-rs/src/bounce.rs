//! A custom game's Bounciness rule (rules.ts 'bounce', physFor: the walls' and the balls' restitution scaled, at most
//! 1; rubber walls and the other materials keep theirs) and physics.ts retuneWorld at setRules: every fixture of a body
//! of kind wall, lip or ball takes the walls' restitution, every contact mixes its restitution again (the larger of its
//! two shapes'), and the world's own numbers (the pre-solve's ball-on-ball bounce, the ground's step walls) are the new
//! ones. A new map's world is built with them (Room.changeMap: createWorld(def, this.phys)); a sitter's block is made
//! with PHYS's (sitter.ts) and takes the rules' at the next setRules, as there.
use super::*;

/// physFor's restitutions for these rules from the base's (Classic) ones: the walls' and the balls'
pub fn restitution_for(r: &Value, ph: &Value) -> (f64, f64) {
    let base = |k: &str| ph[k].as_f64().unwrap_or(0.0);
    // (physFor returns the set itself when no slider moved: the same numbers, b being 1)
    let b = rules::value(r, "bounce") / 100.0;
    ((base("wallRestitution") * b).min(1.0), (base("ballRestitution") * b).min(1.0))
}

#[cfg_attr(tb_units, tb_units::units)] impl Room {
    /// the base's phys with this game's restitutions, for a new map's world (Room::build reads them)
    pub(crate) fn bounce_base(&self, base: &mut Value) {
        if !self.is_private {
            return;
        }
        let (w, b) = restitution_for(&self.settings["rules"], &base["phys"]);
        base["phys"]["wallRestitution"] = serde_json::json!(w);
        base["phys"]["ballRestitution"] = serde_json::json!(b);
    }
    /// retuneWorld's restitutions (rules_retune has set phys.wall_restitution and ball_restitution)
    pub(crate) fn bounce_retune(&mut self) {
        let (w, b) = (self.phys.wall_restitution, self.phys.ball_restitution);
        self.sim.ball_restitution = b;
        if let Some(g) = self.sim.ground.as_mut() {
            g.wall_rest = w;
        }
        let list = self.sim.retune.clone();
        for (i, s) in self.sim.shapes.iter_h_mut() {
            let Some(s) = s.as_mut() else { continue };
            if s.kind == crate::sim::Kind::Ball || list.contains(&(i as i32)) {
                s.restitution = w;
            }
        }
        let shapes = &self.sim.shapes;
        let r = |s: i32| shapes.get(s as usize).and_then(|x| x.as_ref()).map_or(0.0, |x| x.restitution);
        for c in self.sim.contacts.values_mut() {
            c.restitution = r(c.sa).max(r(c.sb));
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn restitution_as_phys_for() {
        let ph = serde_json::json!({ "wallRestitution": 0.2, "ballRestitution": 0.2 });
        assert_eq!(restitution_for(&serde_json::json!({}), &ph), (0.2, 0.2));
        assert_eq!(restitution_for(&serde_json::json!({ "bounce": 150 }), &ph), (0.2 * 1.5, 0.2 * 1.5));
        assert_eq!(restitution_for(&serde_json::json!({ "bounce": 400 }), &ph), (0.8, 0.8));
        assert_eq!(restitution_for(&serde_json::json!({ "bounce": 0 }), &ph), (0.0, 0.0));
        let src = std::fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/../src/shared/rules.ts")).unwrap();
        assert!(src.contains("    wallRestitution: Math.min(1, P.wallRestitution * b),\n    ballRestitution: Math.min(1, P.ballRestitution * b),"));
    }
}
