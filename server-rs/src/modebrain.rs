//! The modes' bots in the bot brain (src/server/modeBrain.ts): a room whose mode the brain plays sends, after each
//! state, the mode's block when it changed since the last one sent: u8 2, u32 length, then the JSON
//! {"s":<the mode's state as in the players' state message, null when none>,"x":<what its bots read besides, null>}.
//! The brain puts it back into its copy of the mode, so the mode's own bot code (TypeScript) thinks for this room's
//! bots. Such a mode is no longer people only: bots fill its seats, stand in for a leaver, a host may turn them on, and the
//! brain's channel stays open (eggbrain.rs no_bots_here: room.rs balance_bots and brain_tick, seathold.rs drive_for;
//! a custom game's bots: custom.rs, staff.rs, peopleonly.rs).
use super::*;
use serde_json::Value;

/// modeBrain.ts BRAIN_MODES that tb-rooms plays (the mini-game's id, else the map's mode); the first four send nothing
/// besides their state ("x" null: Mini.brainExtra and Infection.brainExtra are null for them); Knockout's x is knock.rs's
const MODES: [&str; 6] = ["keepaway", "freeze", "potato", "infect", "knock", "knockout"];
/// (and mode-brain-b's: brainx.rs)
fn brain_mode_named(name: &str) -> bool {
    MODES.contains(&name) || crate::room::brainx::MODES_B.contains(&name)
}

/// modeBrain.ts GRAV_BLOCK_MODES: the map modes whose block rides with the gravity block on a side-view gravity map
/// (gravbrain.rs GRAV_MODES; not a mini-game: gravbrain.rs GRAV_MINIS)
pub const GRAV_BLOCK_MODES: [&str; 4] = ["infect", "trails", "knock", "race"];
/// modeBrain.ts GRAV_BLOCK_MINIS: the mini-games on a gravity map whose block rides with the gravity block (Boss fight:
/// Dungeon's own bot code, its side-view branch, on the block's foes, dungeon.rs; gravbrain.rs grav_block_mini)
pub const GRAV_BLOCK_MINIS: [&str; 1] = ["bossfight"];

/// modeBrain.ts modeBrainPlays from the map alone (also the custom games' gate, peopleonly.rs): one of MODES on a flat
/// map of one layer (item pads or not: the item block rides beside it, as a Node room's does since rust-gaps-12), or
/// one of GRAV_BLOCK_MODES (a map mode) or GRAV_BLOCK_MINIS (a mini-game) on a gravity map of one layer;
/// abilities too, the brain adding the bots' ability keys and aims (abilities.rs ab_brain, brain.rs aim_for)
pub fn brain_mode_map(m: &Value) -> bool {
    // (modeBrain.ts modeName: a Reach the goal map is 'goal', goal.rs goal_on)
    let name = if crate::room::goal::goal_on(m) { "goal" } else if m["mode"].as_str() == Some("mini") { m["mini"].as_str().unwrap_or("") } else { m["mode"].as_str().unwrap_or("") };
    let gravity = m["gravity"].as_f64().map_or(false, |g| g != 0.0) || m["gravity"].as_bool() == Some(true);
    let mini = m["mode"].as_str() == Some("mini");
    let grav_ok = !gravity || (!mini && GRAV_BLOCK_MODES.contains(&name));
    let layers = m["layers"].as_array().map_or(false, |l| !l.is_empty());
    // (a top-down multi-layer map's too: each ball's floor rides the state, the mode's bots floor-blind where the mode
    // is; modeBrain.ts with BRAIN_LAYERS_ON; layers.rs keeps the modes not played on floors out; gravity and layers only
    // Boss fight's block, with the gravity block: custom-layer-grav-boss)
    let grav_block = gravity && mini && GRAV_BLOCK_MINIS.contains(&name);
    ((brain_mode_named(name) && grav_ok) || grav_block) && !(layers && gravity && !grav_block)
}

#[cfg_attr(tb_units, tb_units::units)] impl Room {
    /// modeBrain.ts modeBrainPlays: the brain plays this room's mode (its map; abilities as well: the brain adds the
    /// bots' ability keys and aims, and the block carries the ability state)
    pub(crate) fn brain_mode_ok(&self) -> bool {
        brain_mode_map(&self.map_def)
    }
    /// modeBrain.ts modeBlockSends: the mode's block goes to the brain (brain_mode_ok), and Volleyball's too on its map of
    /// one layer (volleyBlock, brain-volley: the ball, Volley.botExtra, volley.rs), and Heavyweights' (brain-hw); only the block and what rides with a
    /// mode's (the action bit, the ability state in it): every gate that reads brain_mode_ok is unchanged
    pub(crate) fn brain_mode_sends(&self) -> bool {
        // (and Heavyweights', brain-hw: its round, who is in it and who is out, hw.rs hw_brain_x)
        self.brain_mode_ok() || (self.map_def["mode"].as_str() == Some("mini") && matches!(self.map_def["mini"].as_str(), Some("volley") | Some("sandvolley") | Some("watervolley") | Some("heavyweights")) && !self.map_def["layers"].as_array().is_some_and(|l| !l.is_empty()))
    }
    /// the roster's level for a bot (bot.ts botLevelOf: a Party mini-game plays its bots at Elite at most, minis/index.ts
    /// miniBotLevel with MINI_BOT_MAX, no game setting its own botMax; then the policy's cap, botcaps.rs)
    pub(crate) fn brain_bot_level(&self, own: &str) -> String {
        let own = if self.map_def["mode"].as_str() == Some("mini") { crate::room::botcaps::cap_level(own, Some("elite")) } else { own };
        self.shown_bot_level(own)
    }
    /// Room.aloneBots: a Party mini-game for everyone for themselves, filling with bots (a custom game with bots on, or a
    /// public room filling seats), one person playing: only the game's own few bots (MiniDef.alone, else
    /// MINI_ALONE_BOTS 2), each to the side with the fewest balls (the person's side on a tie). None: the usual fill.
    /// (Among the games whose bots the brain plays: Keep-away and Hot potato are for everyone, Freeze tag has teams)
    pub(crate) fn mini_alone_bots(&self) -> Option<[usize; 2]> {
        // (every game for everyone for themselves, MiniDef.teams false, as room.ts aloneBots asks no more: Dungeon and Boss
        // fight too, which filled every seat here; a room whose bots can't play here has none anyway, balance_bots
        // no_bots_here; rust-minimaps)
        if self.map_def["mode"].as_str() != Some("mini") || !self.map_def["mini"].as_str().map_or(false, |g| super::mini::plays(g) && !super::mini::teams(g)) {
            return None;
        }
        let fills = if self.is_private { self.private_bots } else { !(self.duel.line && !self.duel.ofm) && !self.seats.human_only && !self.next.bots_off };
        if !fills {
            return None;
        }
        let people: Vec<u8> = self.players.iter().filter(|p| p.bot.is_none() && !p.spare && p.team != 0).map(|p| p.team).collect();
        if people.len() != 1 {
            return None;
        }
        let order = if people[0] == 1 { [1usize, 2] } else { [2, 1] };
        let mut balls = [0usize; 2];
        balls[people[0] as usize - 1] = 1;
        let mut out = [0usize; 2];
        for _ in 0..2 {
            let t = if balls[order[1] - 1] < balls[order[0] - 1] { order[1] } else { order[0] };
            balls[t - 1] += 1;
            out[t - 1] += 1;
        }
        Some(out)
    }
    /// modeBrain.ts modeBlockJson: the mode's state as the state message carries it, written as canonJson writes it
    /// (runs.rs canon: keys sorted; serde_json keeps them in the order written since preserve_order), nothing besides,
    /// and once the game is over the tick the field stops
    pub(crate) fn brain_mode_json(&self) -> String {
        let s = self.infect_state().or_else(|| self.trails_state()).or_else(|| self.knock_state()).or_else(|| self.mini_state()).or_else(|| self.race_state()).or_else(|| self.goal_state()).map_or_else(|| "null".to_string(), |v| crate::room::runs::canon_json(&v));
        let h = if self.phase == PHASE_ENDED { format!(",\"h\":{}", self.end_hold_at) } else { String::new() };
        let x = self.brain_x().unwrap_or_else(|| "null".to_string());
        // (abilities: every live ball's ability state and the arrows in flight, abilities.rs ab_brain)
        let a = self.ab_brain().unwrap_or_default();
        format!("{{\"s\":{},\"x\":{}{}{}}}", s, x, h, a)
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn a_mode_block_is_written_sorted() {
        // (modeBrain.ts canonJson: keys in sort order whatever order they were written in, "10" before "2", numbers as
        // JavaScript writes them; serde_json keeps the written order since preserve_order)
        let v = serde_json::json!({ "k": "mini", "id": "gold", "pts": { "2": 3, "10": 1 }, "data": { "c": [1.5, 2.0, 1e-7], "b": [3, 4] } });
        assert_eq!(crate::room::runs::canon_json(&v), r#"{"data":{"b":[3,4],"c":[1.5,2,1e-7]},"id":"gold","k":"mini","pts":{"10":1,"2":3}}"#);
    }
    #[test]
    fn a_mode_block_is_tagged_and_sized() {
        let mut l = crate::brain::Link::new();
        l.out.push(crate::brain::Out::Bin(vec![1, 2, 3]));
        l.mode_block("{\"s\":null,\"x\":null}".to_string());
        let crate::brain::Out::Bin(b) = &l.out[0] else { panic!() };
        assert_eq!(&b[..3], &[1, 2, 3]);
        assert_eq!(b[3], 2);
        assert_eq!(u32::from_le_bytes(b[4..8].try_into().unwrap()), 19);
        assert_eq!(&b[8..], b"{\"s\":null,\"x\":null}");
        // (the same again: nothing; after a reset: again)
        l.out = vec![crate::brain::Out::Bin(vec![1])];
        l.mode_block("{\"s\":null,\"x\":null}".to_string());
        let crate::brain::Out::Bin(b) = &l.out[0] else { panic!() };
        assert_eq!(b.len(), 1);
        l.reset();
        l.out = vec![crate::brain::Out::Bin(vec![1])];
        l.mode_block("{\"s\":null,\"x\":null}".to_string());
        let crate::brain::Out::Bin(b) = &l.out[0] else { panic!() };
        assert_eq!(b.len(), 1 + 5 + 19);
    }
}
