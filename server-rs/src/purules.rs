//! The orbs' rules a custom game or a map changes (room.ts setRules, resendOrbs, puRollIn, rerollOrbs; shared/
//! puMystery.ts, puEnterLive.ts, puRotate.ts):
//! - Powerup pickup (rules.ts puPickup: 0 Roll in, 1 Over it): Room.puRollIn follows the rules at every setRules.
//! - Mystery powerups (puMystery: the host's pick, else the map's): turned on or off at a setRules, every orb that's up
//!   goes out again (resendOrbs: coming on, its kind picked again first, since clients may have seen the old one).
//! - Rotating orbs (MapDef.puRotate: an orb's kind steps through its list every `rot` ticks, a pure function of the tick:
//!   rotKind; what it gives at a grab). Nothing more goes on the wire.
//! - Unclaimed orbs change (MapDef.puReroll: one shown a full powerup respawn time untaken turns into another kind,
//!   checked every 15 ticks; not rotating orbs, nor in a Mystery game).
//! Bots: the brain's copy of the room has the map and the rules (its own rotKind and puMystery), as the Node room's.
use super::*;

/// the room's: when each orb last appeared or changed (Room.puShown), by its feature (a map, not a list searched per
/// orb: a reroll pass over thousands of orbs was quadratic, big-maps)
#[derive(Clone, Debug, Default)]
pub struct PuRules {
    pub shown: std::collections::HashMap<usize, u32>,
}

/// puRotate.ts rotStep and rotKind: what a rotating orb (its turn every `rot` ticks, its index, its picks) gives at
/// `tick` from the kinds the game allows
pub fn rot_kind(rot: u32, i: usize, pick: &[usize], allowed: &[usize], tick: u32) -> Option<usize> {
    if rot == 0 {
        return None;
    }
    let own: Vec<usize> = pick.iter().copied().filter(|k| allowed.contains(k)).collect();
    let list = if own.is_empty() { allowed.to_vec() } else { own };
    if list.is_empty() {
        return None;
    }
    let t = tick as u64 + ((i as u64 * 7919) % rot as u64);
    let step = t / rot as u64;
    Some(list[(step % list.len() as u64) as usize])
}

#[cfg_attr(tb_units, tb_units::units)] impl Room {
    /// Room.puMystery for a map (a private game's: the host's rule, 1 Shown, 2 Mystery; else the map's own)
    pub(crate) fn mystery_for(&self, map: &Value) -> bool {
        self.is_private
            && match rules::value(&self.settings["rules"], "puMystery") as i64 {
                1 => false,
                2 => true,
                _ => map["puMystery"].as_bool() == Some(true),
            }
    }
    /// setRules' part for the orbs: pickup, Mystery and its resend (after every empty orb picked its next one)
    pub(crate) fn pu_rules_set(&mut self, was_mystery: bool) {
        // (puRollIn: PU_ENTER.on, the base's, and not a custom game's Over it)
        self.pu_roll_in = self.next.base["puRollIn"].as_bool().unwrap_or(true) && !(self.is_private && rules::value(&self.settings["rules"], "puPickup") != 0.0);
        self.pz.mystery = self.mystery_for(&self.map_def);
        if self.pz.mystery != was_mystery {
            self.resend_orbs();
        }
    }
    /// Room.resendOrbs: every orb that's up goes out again as clients may now see it (Mystery coming on: its kind
    /// picked again first)
    fn resend_orbs(&mut self) {
        for i in 0..self.feats.len() {
            if self.feats[i].kind != FeatKind::Powerup || self.feats[i].s == 0 {
                continue;
            }
            if self.pz.mystery {
                let k = self.pick_powerup(i);
                self.feats[i].s = 1 + k as u32;
            }
            let (s, u) = (self.feat_wire(i, self.feats[i].s), self.feats[i].u);
            self.events.push(Event::Feat { i, s, u });
        }
    }
    /// what orb fi gives when taken now: a rotating orb what it shows (rotKind), else its kind
    pub(crate) fn orb_gives(&self, fi: usize) -> usize {
        let f = &self.feats[fi];
        rot_kind(f.rot, fi, &f.pick, &self.pu_kinds, self.tick).unwrap_or((f.s - 1) as usize)
    }
    /// the tick orb fi appeared (puShown.set)
    pub(crate) fn pu_shown_at(&mut self, fi: usize, t: u32) {
        self.pr.shown.insert(fi, t);
    }
    /// Room.rerollOrbs: on a map that turns it on, not in a Mystery game, each plain orb that's up and has been shown a
    /// full powerup respawn time turns into another kind (picked as a respawn would, up to 6 more tries for another)
    pub(crate) fn reroll_orbs(&mut self, t: u32) {
        if self.map_def["puReroll"].as_bool() != Some(true) || self.pz.mystery {
            return;
        }
        let every = self.phys.powerup_respawn;
        for i in 0..self.feats.len() {
            let f = &self.feats[i];
            if f.kind != FeatKind::Powerup || f.s == 0 || f.u != 0 || f.rot != 0 {
                continue;
            }
            let at = self.pr.shown.get(&i).copied();
            let Some(at) = at.filter(|&a| a <= t) else {
                self.pu_shown_at(i, t);
                continue;
            };
            if t - at < every {
                continue;
            }
            let s = self.feats[i].s;
            let mut kind = self.pick_powerup(i);
            let mut n = 0;
            while n < 6 && 1 + kind as u32 == s {
                kind = self.pick_powerup(i);
                n += 1;
            }
            self.pu_shown_at(i, t);
            if 1 + kind as u32 != s {
                self.set_feat(i, 1 + kind as u32, 0);
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    /// the rust-rules work's maps open as custom games (the whole map check): rotating orbs, unclaimed orbs changing,
    /// Mystery orbs, sling and tethers (top-down and gravity), Jump, course timed runs, mode pieces, the map's own rules
    #[test]
    fn rule_maps_open_as_custom_games() {
        for f in ["rot-ctf", "rot-nf", "reroll-ctf", "mystery-ctf", "pp-ctf", "sling-ctf", "grav-sling", "tether-ctf", "grav-tether", "jump-ctf", "jump-nf", "timed-ctf", "timed-nf", "marks-ctf", "game-ctf", "game-ctf-p", "game-nf"] {
            let def: Value = serde_json::from_str(&std::fs::read_to_string(format!("{}/maps/{f}.json", env!("CARGO_MANIFEST_DIR"))).unwrap()).unwrap();
            assert_eq!(super::super::custom::map_problem(&def), None, "{f}");
        }
    }
    /// rotKind as puRotate.ts has it: an orb's start offset by its index, its own picks first
    #[test]
    fn rot_kind_steps() {
        // (rot 300: orb 0 starts at step 0; orb 1 is 7919 % 300 = 119 ticks ahead)
        assert_eq!(rot_kind(300, 0, &[], &[0, 1, 2], 0), Some(0));
        assert_eq!(rot_kind(300, 0, &[], &[0, 1, 2], 299), Some(0));
        assert_eq!(rot_kind(300, 0, &[], &[0, 1, 2], 300), Some(1));
        assert_eq!(rot_kind(300, 1, &[], &[0, 1, 2], 180), Some(0));
        assert_eq!(rot_kind(300, 1, &[], &[0, 1, 2], 181), Some(1));
        assert_eq!(rot_kind(300, 0, &[2, 9], &[0, 1, 2], 300), Some(2));
        assert_eq!(rot_kind(0, 0, &[], &[0, 1, 2], 300), None);
        let src = std::fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/../src/shared/puRotate.ts")).unwrap();
        assert!(src.contains("  const t = Math.max(0, tick) + ((f.i * 7919) % rot);"));
    }
}
