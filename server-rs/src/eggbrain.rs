//! Eggball's bots through the bot brain (src/server/eggBrain.ts, the wire's Eggball part). A Node room thinks for its
//! Eggball bots itself (bot.ts steering by eggBot.ts, and the holder's pass in eggball.ts beforeStep through
//! eggBotThrow); tb-rooms has no bot code, so each state it sends the brain ends with the egg (egg_wire), and the brain
//! runs the same eggBot.ts on its copy of the room: the bots' keys come back as on a flag map, and with them the holder
//! bot's pass, which the room plays as eggball.ts beforeStep plays eggBotThrow's answer (egg_brain_pass). Frisbee too:
//! the brain runs discBot.ts on the disc as it runs eggBot.ts on the egg, the disc's stall and side after the egg
//! (DISC_KIND); Basketball's ball too (hoopBot.ts), its block last on the state there (after the gravity block, as a
//! recorder's room adds it).
use super::egg::Phase;
use super::Room;
use crate::brain::EGG_BYTES;

/// eggBrain.ts EGG_KIND, DISC_KIND
const EGG_KIND: u8 = 1;
const DISC_KIND: u8 = 7;

#[cfg_attr(tb_units, tb_units::units)] impl Room {
    /// eggBrain.ts eggBrainPlays: an Eggball egg, a Frisbee disc or Basketball's ball, whose bots the brain plays
    pub(crate) fn egg_brain_plays(&self) -> bool {
        self.eggs.egg.is_some()
    }

    /// a game nothing here can think for bots in (the modes of rally.rs people_only, but not Eggball, Frisbee or Rally,
    /// whose bots the brain plays, nor a mode the brain plays, modebrain.rs, nor a gravity map's, gravbrain.rs, a Reach
    /// the goal one's too): no seat-filling bots, no stand-ins, the brain's channel shut, a host's bots refused
    pub(crate) fn no_bots_here(&self) -> bool {
        (self.people_only() && !self.egg_brain_plays() && !self.brain_mode_ok() && !self.brain_grav_ok() && !self.rally_brain_ok() && !crate::room::gravbrain::flat_grav_mini(&self.map_def)) || (self.goal.is_some() && !self.brain_mode_ok() && !self.brain_grav_ok())
    }

    /// eggBrain.ts encodeEgg: the egg block on the end of this tick's state (t, the state's tick), None without an
    /// Eggball egg or a Frisbee disc. The egg's body is sent on the field or not (a kickoff's egg is read where it was
    /// taken off). A disc's ends with its stall and side (eggBrain.ts DISC_KIND: u8 7, i32 stall - tick or i32::MAX
    /// for none, u8 side or 0)
    pub(crate) fn egg_wire(&self, t: u32) -> Option<Vec<u8>> {
        if !self.egg_brain_plays() {
            return None;
        }
        let e = self.eggs.egg.as_ref()?;
        let st = &e.st;
        let b = self.sim.body(e.h);
        let rel = |at: i64| ((at - t as i64).clamp(-2_000_000_000, 2_000_000_000) as i32).to_le_bytes();
        let mut o = [0u8; EGG_BYTES];
        o[0] = EGG_KIND;
        o[1] = match st.phase {
            Phase::Play => 0,
            Phase::Goal => 1,
            Phase::Kickoff => 2,
        };
        o[2] = st.holder;
        o[3] = st.thrower;
        o[4..8].copy_from_slice(&rel(st.thrown_at));
        o[8..12].copy_from_slice(&rel(st.until));
        o[12] = st.kick;
        // (bit 2: the second half, the sides switched: the brain's map scores the other way, brain_rs/s2.rs)
        o[13] = b.active as u8 | if st.half == 2 { 2 } else { 0 };
        for (k, v) in [b.px, b.py, b.vx, b.vy].into_iter().enumerate() {
            o[14 + k * 4..18 + k * 4].copy_from_slice(&(v as f32).to_le_bytes());
        }
        let mut out = o.to_vec();
        if e.disc {
            out.push(DISC_KIND);
            out.extend_from_slice(&st.stall.map_or(i32::MAX.to_le_bytes(), |s| rel(s)));
            out.push(st.side.unwrap_or(0));
        }
        Some(out)
    }

    /// swapBalls: the egg's holder and thrower are the ball's, so a stand-in taking over a ball holds what it held
    pub(crate) fn egg_swap(&mut self, a: u8, b: u8) {
        let Some(e) = self.eggs.egg.as_mut() else { return };
        let other = |id: u8| if id == a { b } else if id == b { a } else { id };
        e.st.holder = other(e.st.holder);
        e.st.thrower = other(e.st.thrower);
    }

    /// The brain's pass for the holder bot (eggBrain.ts eggBotPass, decided on the state of tick `from` for tick
    /// from + 1, as the room's beforeStep decides eggBotThrow's), asked for as that tick's throw: into the throws asked
    /// for (a Map's set: in its place if the bot has one, else last), where egg_before_step plays it with the rest.
    /// Played at most once, only while that bot still holds the egg in play, alive and on a team, from tick from + 1;
    /// one whose keys came later than STALE ticks after that is dropped, as its keys would be (a server room's: KEEP,
    /// brain.rs Link::window).
    pub(crate) fn egg_brain_pass(&mut self) {
        let t = self.tick;
        let Some(link) = self.brain.as_mut() else { return };
        if link.passes.is_empty() {
            return;
        }
        let win = link.window();
        let mut passes = std::mem::take(&mut link.passes);
        passes.retain(|p| t <= p.2 + 1 + win);
        let (holder, play) = self.eggs.egg.as_ref().map_or((0, false), |e| (e.st.holder, e.st.phase == Phase::Play));
        let mut keep = vec![];
        for (id, d, from) in passes {
            if t < from + 1 {
                keep.push((id, d, from));
                continue;
            }
            let ok = play && id == holder && self.idx(id).map_or(false, |i| {
                let p = &self.players[i];
                p.bot.is_some() && p.alive && p.team != 0
            });
            if !ok {
                keep.push((id, d, from));
                continue;
            }
            let e = self.eggs.egg.as_mut().unwrap();
            match e.wants.iter_mut().find(|w| w.0 == id) {
                Some(w) => {
                    w.1 = d;
                    w.2 = crate::ticknum::Num::ZERO;
                }
                None => e.wants.push((id, d, crate::ticknum::Num::ZERO)),
            }
        }
        if let Some(link) = self.brain.as_mut() {
            keep.extend(std::mem::take(&mut link.passes));
            link.passes = keep;
        }
    }
}
