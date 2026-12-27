//! Harness C (closed loop): `BRAIN_RS=1 tb-rooms compare <trace> <game>` runs the Rust room on the recording with the
//! Rust brain answering its brain messages in process (the recorder's brain random, one stream for the whole game, as
//! trace-record.ts gives its in-process brain): each roster and state the room sends goes into brain_rs::World, and
//! where the recording's room heard its brain's keys, the Rust room hears the Rust brain's for the same state instead.
//! The room must stay identical to the recording (snapshots, brain messages) to the end, and each Rust answer is
//! compared with the recorded one. Also the Rust brain's cost: ms per state.
use std::time::Instant;

use super::rng::{Rng, REC_SEED};
use super::world::World;
use crate::brain::{Link, Out};

pub struct Closed {
    world: World,
    /// the Rust brain's answers not heard yet: (state tick, bytes)
    answers: Vec<(u32, Vec<u8>)>,
    same: u64,
    total: u64,
    missing: u64,
    bots_differ: u64,
    states: u64,
    ns: u128,
    /// room messages the Rust brain was given ahead (the first answer is heard before the room's first sends are
    /// compared): skipped when send() sees them
    ahead: usize,
}

impl Closed {
    /// on with BRAIN_RS=1
    pub fn from_env() -> Option<Closed> {
        if std::env::var("BRAIN_RS").as_deref() != Ok("1") {
            return None;
        }
        Some(Closed::new())
    }
    /// (golden.rs's closed play: the same loop without the environment's switch)
    pub fn new() -> Closed {
        let mut world = World::new(REC_SEED);
        world.rng = Rng::new(REC_SEED);
        Closed { world, answers: vec![], same: 0, total: 0, missing: 0, bots_differ: 0, states: 0, ns: 0, ahead: 0 }
    }
    /// what the room sent its brain this tick, into the Rust brain (its answers kept for when the room hears them)
    pub fn send(&mut self, outs: &[Out]) {
        let skip = self.ahead.min(outs.len());
        self.ahead -= skip;
        self.feed(&outs[skip..]);
    }
    fn feed(&mut self, outs: &[Out]) {
        for o in outs {
            match o {
                Out::Text(s) => {
                    self.world.on_message(true, s.as_bytes());
                }
                Out::Bin(b) => {
                    let t0 = Instant::now();
                    let a = self.world.on_message(false, b);
                    self.ns += t0.elapsed().as_nanos();
                    self.states += 1;
                    if let Some(a) = a {
                        let tick = u32::from_le_bytes(a[1..5].try_into().unwrap());
                        self.answers.push((tick, a));
                    }
                }
            }
        }
    }
    /// the room hears its brain's keys where the recording's room heard `recorded`: the Rust brain's for that state
    pub fn hear(&mut self, link: &mut Link, recorded: &[u8], t: u32, first: &mut Option<String>) {
        if recorded.len() < 5 {
            return;
        }
        let tick = u32::from_le_bytes(recorded[1..5].try_into().unwrap());
        self.total += 1;
        // (an answer for a state the room has queued but send() hasn't passed on yet: give the Rust brain those now)
        if !self.answers.iter().any(|a| a.0 == tick) && link.out.len() > self.ahead {
            let pending: Vec<Out> = link.out[self.ahead..].iter().map(|o| match o {
                Out::Text(s) => Out::Text(s.clone()),
                Out::Bin(b) => Out::Bin(b.clone()),
            }).collect();
            self.ahead = link.out.len();
            self.feed(&pending);
        }
        let Some(i) = self.answers.iter().position(|a| a.0 == tick) else {
            // (no Rust answer for that state: the recorded keys, counted)
            self.missing += 1;
            link.heard(recorded);
            return;
        };
        let (_, a) = self.answers.remove(i);
        self.answers.retain(|x| x.0 > tick);
        if a.as_slice() == recorded {
            self.same += 1;
        } else {
            let bd = super::diff::bot_diffs(Some(&a), Some(recorded));
            self.bots_differ += bd.len() as u64;
            if first.is_none() {
                let who: Vec<String> = bd.iter().map(|(id, r, w)| format!("bot {id} rs {r} recorded {w}")).collect();
                *first = Some(format!("tick {t}: the Rust brain's keys for state {tick} differ: {}", who.join(", ")));
            }
        }
        link.heard(&a);
    }
    pub fn summary(&self) -> String {
        let ms = if self.states > 0 { self.ns as f64 / 1e6 / self.states as f64 } else { 0.0 };
        format!(" (brain-rs: {} of {} answers identical, {} bot answers differ, {} without a Rust answer, {} states at {ms:.4} ms a state)", self.same, self.total, self.bots_differ, self.missing, self.states)
    }
}
