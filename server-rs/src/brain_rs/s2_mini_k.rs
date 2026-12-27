//! Mini-games, group K, in the Rust brain (M3): Knockout as one round (src/server/minis/groupK.ts KnockMini), statement
//! for statement, on S2-B's port of the kit (s2_knock.rs: server/knockKit.ts, which drops balls into the void, takes the
//! crumbling edge away and drives the bots, abilities included). The mode's block (modeBrain.ts kind 2) is
//! {"s": MiniState {k, id, hud, mine, pts, out, data: {creep}}, "x": {"e": the edge's rings gone, "c": the creep's start},
//! "h": the end hold, "a": each ball's AbState, "w": the arrows in flight}.
use serde_json::Value;

use super::bot::Skill;
use super::rng::Rng;
use super::s2_knock::Knock;
use super::s2_m3::{cov, live, MiniBase};
use super::world::{Phase, Room};

/// shared/knock.ts KNOCK.creepAt (ticks)
const CREEP_AT: i64 = 35 * 60;

/// KnockMini of the brain's copy: the mini's base and its kit
pub struct KnockMini {
    pub base: MiniBase,
    kit: Knock,
}

impl KnockMini {
    /// the mode as the copy's Room makes it (KnockMini, a fresh KnockKit on the map)
    pub fn new(room: &Room) -> KnockMini {
        KnockMini { base: MiniBase::default(), kit: Knock::new(room) }
    }

    /// KnockMini.setup: kit.reset, kit.newRound() (its resetHazards), no data
    fn setup(&mut self, room: &mut Room) {
        self.kit.mini_reset();
        self.kit.mini_new_round(room, 0);
    }

    /// the state's feature changes (the mirror keeps the whole list: world.rs's parse has no hazards pack)
    pub fn feats(&mut self, feats: &[(usize, i32, i64)]) {
        self.kit.mini_feats(feats);
    }

    /// modeFromState: Mini.brainIn(s, x) (base, brainRound, setup, fromData, extraIn), then the abilities, the arrows and
    /// the end hold
    /// no mode block heard: each ball's ability state from kinds 10 and 11 (s2_knock.rs Knock::power_abs)
    pub fn power_abs(&mut self, room: &Room, a: Option<&[u8]>, rows: &[super::s2_modes::PowerRow]) {
        self.kit.power_abs(room, a, rows);
    }

    pub fn brain_in(&mut self, room: &mut Room, b: &Value) {
        let m = &b["s"];
        let r = self.base.brain_in(room.phase, m);
        if r.fresh {
            // (brainRound: kit.reset)
            self.kit.mini_reset();
        }
        if r.setup {
            self.setup(room);
        }
        // (fromData: kit.creep = d?.creep ?? 0; kit.seeVel)
        let creep = m["data"]["creep"].as_f64().map_or(0, |c| c as i64);
        self.kit.mini_from_data(room, creep);
        // (extraIn: kit.brainSync(e.e ?? 0, e.c ?? 0))
        let x = &b["x"];
        if !x.is_null() {
            let e = x["e"].as_f64().map_or(0, |v| v as i64);
            let c = x["c"].as_f64().map_or(0, |v| v as i64);
            self.kit.mini_brain_sync(e, c);
        }
        self.kit.mini_block_rest(room, b);
    }

    /// Mini.start (brainStart) at the countdown's end: prepare, on, then KnockMini.begin: kit.newRound(tick + creepAt)
    pub fn start(&mut self, room: &mut Room) {
        if self.base.start() {
            self.setup(room);
        }
        let creep = room.tick + CREEP_AT;
        self.kit.mini_new_round(room, creep);
    }

    /// syncAbilities: the game's abilities this state
    pub fn sync(&mut self, room: &Room) {
        self.kit.sync(room);
    }

    /// Mini.joined's outNow (the copy pops it through world.rs when it is alive)
    pub fn joined(&mut self, id: u8) {
        if !self.base.outs.contains(&(id as i64)) {
            self.base.outs.push(id as i64);
        }
    }

    /// KnockMini.botKeys(me) (groupK.ts:61): None is undefined (no body, or out of the round: decide goes on)
    pub fn bot_keys(&mut self, room: &Room, rng: &mut Rng, me: usize, sk: &Skill) -> Option<i64> {
        let p = &room.players[me];
        if p.body.is_none() || !self.base.in_round(p.id) {
            cov(6);
            return None;
        }
        if room.phase == Phase::Countdown || !self.base.on {
            cov(7);
            return Some(0);
        }
        let foes: Vec<usize> = live(room).filter(|&o| o != me && self.base.in_round(room.players[o].id)).collect();
        Some(self.kit.mini_keys(room, rng, me, &foes, Some(sk)))
    }

    /// the aim Player.aim holds for this ball after its think (0 none; only with the game's abilities on)
    pub fn aim_of(&self, _room: &Room, id: u8) -> u32 {
        if self.kit.cfg.is_some() {
            self.kit.aim_of(id)
        } else {
            0
        }
    }
}
