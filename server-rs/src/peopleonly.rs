use serde_json::Value;

/// the map modes tb-rooms plays people only, as custom games (custom.rs map_problem's other modes)
/// (not Hangout since custom-hang-bots: its bots from the brain, standing about as a Node room's do, hang.rs; on a
/// gravity map of one layer with the gravity block, gravbrain.rs GRAV_MODES; with crates too, props_bots)
pub const PEOPLE_ONLY_MODES: [&str; 6] = ["egg", "disc", "rally", "infect", "trails", "race"];

/// a map of a mode tb-rooms plays people only (a mini-game map too; and a side-view gravity map), unless the bot brain
/// plays it (modebrain.rs: Keep-away, Freeze tag, Hot potato and Infection on a plain map; gravbrain.rs: capture the
/// flag and neutral flag on a gravity map: their bots think there); and a Reach the goal map the brain doesn't play (brainx.rs:
/// its goal on a flat map of one layer it does; on a gravity map of one layer its bots come with the gravity block,
/// playing badly, gravbrain.rs grav_goal_bots)
pub fn people_only_map(def: &Value) -> bool {
    if super::contraptions::has_props(def) && !crate::room::modebrain::brain_mode_map(def) && !props_bots(def) {
        return true;
    }
    // (Eggball: its bots through the brain with the egg on the state, eggbrain.rs, as a public Eggball room's; Frisbee's
    // and Rally's too)
    if egg_bots(def) {
        return false;
    }
    // (Builder run: its bots play in the room, builder.rs)
    if def["mode"].as_str() == Some("mini") && def["mini"].as_str() == Some("builder") && super::gravity::map_gravity(def) > 0.0 {
        return false;
    }
    ((def["mode"].as_str().map_or(false, |m| PEOPLE_ONLY_MODES.contains(&m) || m == "mini") || super::gravity::map_gravity(def) > 0.0) && !crate::room::modebrain::brain_mode_map(def) && !crate::room::gravbrain::grav_brain_map(def) && !crate::room::gravbrain::grav_goal_bots(def) && !crate::room::gravbrain::grav_mini_bots(def) && !crate::room::gravbrain::grav_mode_bots(def) && !crate::room::gravbrain::flat_grav_mini(def)) || (super::goal::goal_on(def) && !crate::room::modebrain::brain_mode_map(def) && !crate::room::gravbrain::grav_goal_bots(def))
}

/// a top-down capture the flag or neutral flag map with crates or movable blocks: bots from the brain (above); and an
/// Eggball, Frisbee or Rally map's (egg_bots), the brain's copy keeping the props where the map puts them as on a flag map;
/// and a Hangout map's, top-down or gravity of one layer (hang_bots)
/// (rust-gaps-5: and a gravity capture the flag, neutral flag or Reach the goal map of one layer, its bots from the brain
/// with the gravity block and the crates' block, as a Node room's with the brain, propsBrain.ts)
pub fn props_bots(def: &Value) -> bool {
    (matches!(def["mode"].as_str(), Some("ctf") | Some("nf")) && super::gravity::map_gravity(def) == 0.0) || egg_bots(def) || hang_bots(def) || crate::room::gravbrain::grav_brain_map(def) || crate::room::gravbrain::grav_goal_bots(def) || grav_mini_props(def) || crate::room::gravbrain::grav_mode_bots(def)
}
fn grav_mini_props(def: &Value) -> bool {
    crate::room::gravbrain::grav_mini_bots(def) || crate::room::gravbrain::flat_grav_mini(def)
}

pub fn hang_bots(def: &Value) -> bool {
    def["mode"].as_str() == Some("hang") && (super::gravity::map_gravity(def) == 0.0 || crate::room::gravbrain::grav_mode_bots(def))
}

/// an Eggball, Frisbee or Rally map (an Eggball egg or a disc, not Basketball's ball, egg.rs create; Rally's big ball),
/// crates too (props_bots), on the ground or a gravity map of one layer (with the gravity block, gravbrain.rs
/// GRAV_MODES): its bots from the brain (eggbrain.rs egg_brain_plays, rally.rs rally_brain_ok)
pub fn egg_bots(def: &Value) -> bool {
    matches!(def["mode"].as_str(), Some("egg") | Some("disc") | Some("rally")) && (super::gravity::map_gravity(def) == 0.0 || crate::room::gravbrain::grav_mode_bots(def))
}

#[cfg_attr(tb_units, tb_units::units)] impl super::Room {
    /// propsBrain.ts propsBrainPlays: a map with props (a capture the flag, neutral flag, Eggball, Frisbee or Rally map's
    /// crates, a mode's the brain plays) whose mode's block doesn't carry them (a mini-game's the brain plays does,
    /// mini7.rs): the crates' block goes with the state, so the brain's copy moves them where the room has them
    pub(crate) fn props_brain_ok(&self) -> bool {
        super::contraptions::has_props(&self.map_def) && self.ct.is_some() && !(self.map_def["mode"].as_str() == Some("mini") && self.brain_mode_ok())
    }
}

/// bots on in a private game once it moves to this map: the map's own game decides when it has one (custom.rs
/// take_map_game: bots unless it says false), else the game keeps its own
pub fn bots_on_after(def: &Value, now: bool) -> bool {
    if def["game"].is_object() {
        def["game"]["bots"] != Value::Bool(false)
    } else {
        now
    }
}

/// a custom game moving to (or opening on) this map would play people only with bots asked for
pub fn bots_need_backup(def: &Value, bots_now: bool) -> bool {
    people_only_map(def) && bots_on_after(def, bots_now)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    /// (tsoff-7, custom-lgrav-bots) the 13 test maps the site's gate census found people only with bots asked: a gravity
    /// mini-game on a side-view map of layers, crates on a side-view map of layers in another mode, a gravity mini-game off
    /// its gravity on a map of layers, a side-view Reach the goal map of layers: bots seated, from the brain
    #[test]
    fn lgrav_bots_seated() {
        for f in ["lmini-heavy", "lmini-hoops", "lmini-ledges", "lmini-volley", "gct-lgrav-infect", "gct-lgrav-knock", "gct-lgrav-race", "lflat-hoops", "lflat-ledges", "lflat-volley", "lggoal-coins", "lggoal-ctf", "lggoal-first"] {
            let p = format!("{}/maps/{f}.json", env!("CARGO_MANIFEST_DIR"));
            let def: Value = serde_json::from_str(&std::fs::read_to_string(&p).unwrap()).unwrap();
            assert!(crate::room::layers::playable(&def), "{f}: layers it plays");
            assert!(!people_only_map(&def), "{f}");
            assert!(!bots_need_backup(&def, true), "{f}");
        }
    }
    #[test]
    fn people_only_bots() {
        // (a new custom game has bots on: an Eggball map without its own game, or whose game leaves bots on, can't open)
        // (Light trails on a gravity map of two layers without its own game, or whose game leaves bots on, can't open;
        // Eggball's, Frisbee's and Rally's bots are the brain's)
        assert!(bots_need_backup(&json!({ "mode": "trails", "gravity": 10, "layers": [{}] }), true));
        assert!(bots_need_backup(&json!({ "mode": "trails", "gravity": 10, "layers": [{}], "game": { "timeLimitMin": 3 } }), false));
        assert!(!bots_need_backup(&json!({ "mode": "trails", "gravity": 10, "layers": [{}], "game": { "bots": false } }), true));
        // (the modes a gravity map plays besides the flags: their bots from the brain with the gravity block,
        // gravbrain.rs GRAV_MODES)
        for m in ["infect", "trails", "knock", "race", "egg", "disc", "rally"] {
            assert!(!bots_need_backup(&json!({ "mode": m, "gravity": 10 }), true), "{}", m);
        }
        assert!(!bots_need_backup(&json!({ "mode": "egg" }), true));
        assert!(!bots_need_backup(&json!({ "mode": "disc" }), true));
        assert!(!bots_need_backup(&json!({ "mode": "rally" }), true));
        // (crates: a flag map's bots from the brain; another mode's people only)
        assert!(!bots_need_backup(&json!({ "mode": "ctf", "contraptions": [{}] }), true));
        assert!(!bots_need_backup(&json!({ "mode": "nf", "objects": [{ "kind": "anvil" }] }), true));
        // (an Eggball, Frisbee or Rally map's too, egg_bots, and a mode's the brain plays; on a gravity map of two layers:
        // people only)
        assert!(!bots_need_backup(&json!({ "mode": "egg", "contraptions": [{}] }), true));
        assert!(!bots_need_backup(&json!({ "mode": "disc", "objects": [{ "kind": "anvil" }] }), true));
        assert!(!bots_need_backup(&json!({ "mode": "rally", "contraptions": [{}] }), true));
        assert!(!bots_need_backup(&json!({ "mode": "infect", "contraptions": [{}] }), true));
        assert!(!bots_need_backup(&json!({ "mode": "race", "contraptions": [{}] }), true));
        assert!(bots_need_backup(&json!({ "mode": "infect", "contraptions": [{}], "gravity": 10, "layers": [{}] }), true));
        assert!(!bots_need_backup(&json!({ "mode": "infect" }), false));
        assert!(!bots_need_backup(&json!({ "mode": "ctf" }), true));
        // (the gravity mini-games: their bots from the brain with the gravity block, gravbrain.rs GRAV_MINIS)
        assert!(!bots_need_backup(&json!({ "mode": "mini", "mini": "volley", "gravity": 11 }), true));
        // (Boss fight's with its mode block too, modebrain.rs GRAV_BLOCK_MINIS; a mini-game on a gravity map of two layers:
        // people only)
        assert!(!bots_need_backup(&json!({ "mode": "mini", "mini": "bossfight", "gravity": 11 }), true));
        // (custom-layer-grav-boss: Boss fight on a side-view map of two layers it plays, from the brain too; a layered map it
        // doesn't play stays people only)
        assert!(!bots_need_backup(&json!({ "mode": "mini", "mini": "bossfight", "gravity": 11, "tiles": ["###", "#r#", "###"], "layers": [{ "kind": "floor", "tiles": ["###", "#.#", "###"] }] }), true));
        assert!(bots_need_backup(&json!({ "mode": "mini", "mini": "volley", "gravity": 11, "layers": [{}] }), true));
        // (the bot brain plays these: bots on is fine, modebrain.rs, brainx.rs)
        assert!(!bots_need_backup(&json!({ "mode": "mini", "mini": "freeze" }), true));
        assert!(!bots_need_backup(&json!({ "mode": "mini", "mini": "spleef" }), true));
        assert!(!bots_need_backup(&json!({ "mode": "infect" }), true));
        assert!(!bots_need_backup(&json!({ "mode": "infect", "gravity": 1 }), true));
        // (abilities too: the brain adds the bots' ability keys and aims, abilities.rs)
        assert!(!bots_need_backup(&json!({ "mode": "infect", "abilities": { "set": "heavy" } }), true));
        // (a gravity flag map: the brain plays its bots, gravbrain.rs; Infection on a gravity map too, GRAV_MODES; on a
        // gravity map of two layers: people only)
        assert!(!bots_need_backup(&json!({ "mode": "ctf", "gravity": 10 }), true));
        assert!(!bots_need_backup(&json!({ "mode": "infect", "gravity": 10 }), true));
        assert!(bots_need_backup(&json!({ "mode": "infect", "gravity": 10, "layers": [{}] }), true));
        assert!(!bots_need_backup(&json!({ "mode": "infect", "gravity": 10, "layers": [{}], "game": { "bots": false } }), true));
        // (Reach the goal: the brain plays it on a flat map, brainx.rs; on a gravity one its bots come too, playing as
        // flag bots, gravbrain.rs grav_goal_bots)
        assert!(!bots_need_backup(&json!({ "mode": "ctf", "goal": {} }), true));
        assert!(!bots_need_backup(&json!({ "mode": "ctf", "goal": {}, "gravity": 10 }), true));
        // (Hangout: its bots from the brain, top-down, with crates, on a gravity map of one layer; on a gravity map of two
        // layers: people only)
        assert!(!bots_need_backup(&json!({ "mode": "hang" }), true));
        assert!(!bots_need_backup(&json!({ "mode": "hang", "contraptions": [{}] }), true));
        assert!(!bots_need_backup(&json!({ "mode": "hang", "gravity": 11 }), true));
        assert!(!bots_need_backup(&json!({ "mode": "hang", "gravity": 11, "contraptions": [{}] }), true));
        assert!(!bots_need_backup(&json!({ "mode": "hang", "layers": [{}] }), true));
        assert!(bots_need_backup(&json!({ "mode": "hang", "gravity": 11, "layers": [{}] }), true));
        assert!(!bots_need_backup(&json!({ "mode": "hang", "gravity": 11, "layers": [{}], "game": { "bots": false } }), true));
        // (rust-gaps-5: crates on a gravity flag or Reach the goal map of one layer, and a gravity mini-game's map with its
        // gravity taken off: bots from the brain; on two layers still people only)
        assert!(!bots_need_backup(&json!({ "mode": "ctf", "gravity": 11, "contraptions": [{}] }), true));
        assert!(!bots_need_backup(&json!({ "mode": "nf", "gravity": 11, "objects": [{ "kind": "anvil" }] }), true));
        assert!(!bots_need_backup(&json!({ "mode": "ctf", "gravity": 11, "goal": {}, "contraptions": [{}] }), true));
        assert!(bots_need_backup(&json!({ "mode": "ctf", "gravity": 11, "contraptions": [{}], "layers": [{}] }), true));
        // (rust-gaps-12: Boss fight flattened too, Dungeon's top-down think in the brain, brainx.rs MODES_B)
        assert!(!bots_need_backup(&json!({ "mode": "mini", "mini": "bossfight" }), true));
        for g in ["hoops", "volley", "heavyweights", "ledgearrows"] {
            assert!(!bots_need_backup(&json!({ "mode": "mini", "mini": g }), true), "{g}");
            assert!(bots_need_backup(&json!({ "mode": "mini", "mini": g, "layers": [{}] }), true), "{g}");
        }
    }
}
