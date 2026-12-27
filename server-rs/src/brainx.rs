//! The bot brain's extras for the mini-games mode-brain-b proved (src/server/modeBrain.ts brainExtra, each game's
//! botExtra in src/server/minis): what a game's bots read besides its state, as the block's "x", written as the
//! TypeScript room writes it (canonJson: keys sorted, numbers as JavaScript writes them), so the block is the same
//! text byte for byte (scripts/mode-brain-same-test.ts proves the TypeScript side; BRAIN=1 recordings this one).
//! Musical chairs, Red light and the arrows games (their abilities ride as "a" and "w") send nothing besides their state.
use super::mini::Game;
use super::*;

/// the brain's games of mode-brain-b that tb-rooms plays (modebrain.rs MODES has them too)
/// (rust-gaps-12: and Boss fight on its map with the gravity taken off, Dungeon's top-down think as on a Node room, where
/// modeBrain.ts BRAIN_MODES takes it; on its gravity map the gravity block carries it, modebrain.rs GRAV_BLOCK_MINIS)
pub(crate) const MODES_B: [&str; 29] = ["dungeon", "bossfight", "goal", "simon", "gold", "chairs", "paint", "memory", "redlight", "spleef", "hockey", "dodge", "wisp", "race", "trails", "koth", "survival", "jugg", "joust", "gungame", "tilt", "arrows", "deatharrows", "boostball", "skate", "herd", "curling", "bowling", "cannons"];


#[cfg_attr(tb_units, tb_units::units)] impl Room {
    /// the block's "x" for this room's mini-game: Some(JSON) when it sends something, None for null
    pub(crate) fn brain_x(&self) -> Option<String> {
        if self.trails.is_some() {
            return self.trails_brain_x();
        }
        // (Knockout, the mode and the mini-game: knock.rs)
        if self.knock.is_some() {
            return self.knock_brain_x();
        }
        if self.goal.is_some() {
            return self.goal_brain_x();
        }
        match &self.mini.as_ref()?.game {
            Game::Gold(_) => Some(self.gold_brain_x()),
            Game::Paint(_) => Some(self.paint_brain_x()),
            Game::Memory(_) => Some(self.memory_brain_x()),
            Game::Spleef(_) => Some(self.spleef_brain_x()),
            Game::Hockey(_) => Some(self.hockey_brain_x()),
            Game::Dodge(_) => Some(self.dodge_brain_x()),
            Game::Wisp(_) => Some(self.wisp_brain_x()),
            Game::Joust(_) => Some(self.joust_brain_x()),
            Game::Gun(_) => Some(self.gun_brain_x()),
            Game::Simon(_) => Some(self.simon_brain_x()),
            Game::Knockout(_) => Some(self.knockout_brain_x()),
            Game::Bb(_) => Some(self.bb_brain_x()),
            Game::Herd(_) | Game::Curling | Game::Cannons(_) => Some(self.props_brain_x()),
            Game::Bowl(_) => Some(self.bowl_brain_x()),
            Game::Dungeon(_) => Some(self.dg_brain_x()),
            Game::Volley(_) => Some(self.volley_brain_x()),
            Game::Hw(_) => Some(self.hw_brain_x()),
            _ => None,
        }
    }
    /// after the mode's afterStep: what a game's bots read of its bodies as that left them (Hockey's puck)
    pub(crate) fn brain_after_step(&mut self) {
        if matches!(self.mini.as_ref().map(|m| &m.game), Some(Game::Hockey(_))) {
            self.hockey_see();
        }
    }
    /// The keys' kind 3 the brain answered with (BrainLink.heard modeTakeOut): each one heard within BRAIN.stale ticks
    /// of its state (taken on the tick after it was heard, so: by its tick + 1 + STALE; a server room's KEEP, brain.rs
    /// Link::window) goes to the mode (brainTake);
    /// others' are dropped
    pub(crate) fn brain_mode_take(&mut self) {
        let t = self.tick;
        let Some(link) = self.brain.as_mut() else { return };
        if link.mode_outs.is_empty() {
            return;
        }
        let win = link.window();
        let outs = std::mem::take(&mut link.mode_outs);
        for (from, json) in outs {
            if t > from + 1 + win {
                continue;
            }
            let Ok(v) = serde_json::from_str::<serde_json::Value>(&json) else { continue };
            if matches!(self.mini.as_ref().map(|m| &m.game), Some(Game::Dodge(_))) {
                self.dodge_brain_take(&v);
            }
        }
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn numbers_as_javascript_writes_them() {
        // (a power of two's shortest digits: the nearer of two is the double below it; V8, node 22)
        let n = crate::room::js_num;
        assert_eq!(n(2f64.powi(-24)), "5.960464477539063e-8");
        assert_eq!(n(-(2f64.powi(-24))), "-5.960464477539063e-8");
        assert_eq!(n(2f64.powi(-25)), "2.9802322387695312e-8");
        assert_eq!(n(11.469436645507812), "11.469436645507812");
        // (and a table from node: JSNUM=<file of "<f64 bits hex> <String(v)>" lines>)
        if let Ok(f) = std::env::var("JSNUM") {
            let mut bad = vec![];
            for l in std::fs::read_to_string(f).unwrap().lines() {
                let (h, want) = l.split_once(' ').unwrap();
                let b: Vec<u8> = (0..8).map(|i| u8::from_str_radix(&h[i * 2..i * 2 + 2], 16).unwrap()).collect();
                let v = f64::from_le_bytes(b.try_into().unwrap());
                if n(v) != want {
                    bad.push(format!("{} {}", n(v), want));
                }
            }
            assert!(bad.is_empty(), "{:?}", &bad[..bad.len().min(5)]);
        }
    }
}
