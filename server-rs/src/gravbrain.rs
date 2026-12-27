//! Bots on side-view gravity maps in the bot brain (src/server/gravBrain.ts): with each state, every live ball's
//! gravity block, as its bots read it and the brain's copy (never stepped, no contacts) can't work out: u8 4, u8 n, then
//! per ball u8 id, u8 flags (1 grounded, 2 a wall on its left, 4 on its right, 8 the air jump still there, 16 up held
//! last tick, 32 still rising from a jump), u8 Triple Jump's air jumps left, u16 the jump's cooldown. Capture the flag
//! and neutral flag on one layer: their bots think there, so such a game is not people only (eggbrain.rs no_bots_here).
use super::*;
use serde_json::Value;

/// gravBrain.ts gravBrainPlays from the map: a gravity map of capture the flag or neutral flag on one layer, not a Reach
/// the goal map (its bots are its mode's: goal.rs)
/// (and a layered one tb-rooms plays, layers.rs: each ball's floor on the state, the brain's copy on its floors as on a
/// top-down layered map; a Node room thinks for those bots itself unless layers are on for the brain, gravBrain.ts:
/// custom-layer-gravity)
pub fn grav_brain_map(m: &Value) -> bool {
    let layers = m["layers"].as_array().map_or(false, |l| !l.is_empty());
    super::gravity::map_gravity(m) > 0.0 && matches!(m["mode"].as_str(), Some("ctf") | Some("nf")) && (!layers || super::layers::playable(m)) && !super::goal::goal_on(m)
}

pub fn grav_goal_bots(m: &Value) -> bool {
    let layers = m["layers"].as_array().map_or(false, |l| !l.is_empty());
    super::gravity::map_gravity(m) > 0.0 && super::goal::goal_on(m) && (!layers || super::layers::playable(m))
}

pub const GRAV_MINIS: [&str; 6] = ["hoops", "volley", "heavyweights", "ledgearrows", "sandvolley", "watervolley"];
pub fn grav_mini_bots(m: &Value) -> bool {
    let layers = m["layers"].as_array().map_or(false, |l| !l.is_empty());
    super::gravity::map_gravity(m) > 0.0 && m["mode"].as_str() == Some("mini") && m["mini"].as_str().map_or(false, |g| GRAV_MINIS.contains(&g)) && (!layers || super::layers::playable(m))
}

pub const GRAV_MODES: [&str; 8] = ["infect", "trails", "knock", "race", "egg", "disc", "rally", "hang"];
pub fn grav_mode_bots(m: &Value) -> bool {
    let layers = m["layers"].as_array().map_or(false, |l| !l.is_empty());
    super::gravity::map_gravity(m) > 0.0 && m["mode"].as_str().map_or(false, |g| GRAV_MODES.contains(&g)) && (!layers || super::layers::playable(m)) && !super::goal::goal_on(m)
}

pub fn flat_grav_mini(m: &Value) -> bool {
    let layers = m["layers"].as_array().map_or(false, |l| !l.is_empty());
    super::gravity::map_gravity(m) == 0.0 && m["mode"].as_str() == Some("mini") && m["mini"].as_str().map_or(false, |g| GRAV_MINIS.contains(&g)) && (!layers || super::layers::playable(m))
}

/// a Boss fight map (modebrain.rs GRAV_BLOCK_MINIS) on a gravity map of one layer: its bots from the brain with the gravity
/// block and its mode block (the foes, the rooms cleared, the heroes' health, Dungeon's extra, dungeon.rs)
/// (custom-layer-grav-boss: and with layers tb-rooms plays, layers.rs, each ball's floor on the state; a Node room with
/// BRAIN_LAYERS_ON too, gravBrain.ts)
pub fn grav_block_mini(m: &Value) -> bool {
    let layers = m["layers"].as_array().map_or(false, |l| !l.is_empty());
    super::gravity::map_gravity(m) > 0.0 && m["mode"].as_str() == Some("mini") && m["mini"].as_str().map_or(false, |g| crate::room::modebrain::GRAV_BLOCK_MINIS.contains(&g)) && (!layers || super::layers::playable(m))
}

#[cfg_attr(tb_units, tb_units::units)] impl Room {
    /// the brain plays this room's gravity bots (a flag map's; a goal map's, GRAV_MINIS' and GRAV_MODES' as well as it can)
    pub(crate) fn brain_grav_ok(&self) -> bool {
        self.grav.is_some() && (grav_brain_map(&self.map_def) || grav_goal_bots(&self.map_def) || grav_mini_bots(&self.map_def) || grav_mode_bots(&self.map_def) || grav_block_mini(&self.map_def))
    }
    /// gravBrain.ts encodeGrav: the block for this tick's state (every live ball on a team, in the players' order)
    pub(crate) fn grav_block(&self) -> Vec<u8> {
        let live: Vec<&Player> = self.players.iter().filter(|p| p.team != 0 && p.alive && p.h >= 0).collect();
        let mut b = vec![4u8, live.len() as u8];
        for p in live {
            let w = self.wall_side_of(p.h);
            let j = &p.gj.jump;
            let flags = if self.is_grounded(p.h, 1.0) { 1 } else { 0 } | if w < 0.0 { 2 } else { 0 } | if w > 0.0 { 4 } else { 0 } | if j.air { 8 } else { 0 } | if j.up { 16 } else { 0 } | if j.rising { 32 } else { 0 };
            b.push(p.id);
            b.push(flags);
            b.push(j.tri.clamp(0, 255) as u8);
            b.extend_from_slice(&(j.cooldown.clamp(0, 65535) as u16).to_le_bytes());
        }
        b
    }
}
