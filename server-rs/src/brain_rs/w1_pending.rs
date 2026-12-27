#![allow(unused_variables)]

pub const READY: bool = true;

pub use super::powers::{power_keys, power_target};
pub use super::team::team_job;

const NOT_YET: &str = "brain_rs: a stand-in ran (w1_pending.rs): decide's callee has not landed";

/// W3 bot_targets.rs yieldsOrb and offCapSpot (clearlane), where decide's plays call them
pub use super::bot_targets::{off_cap_spot, yields_orb};
