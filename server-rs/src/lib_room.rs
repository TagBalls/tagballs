#[macro_use]
pub mod logq;
pub mod brain;
pub mod courses;
pub mod highlights;
pub mod cornerhit;
pub mod mapgrid;
pub mod marks;
pub mod maplimits;
pub mod mars;
pub mod objects;
pub mod cad;
pub mod clipper;
pub mod wallpieces;
pub mod drawn;
pub mod freeobjs;
pub mod strips;
pub mod jsmath;
pub mod bumpers;
pub mod panics;
pub mod pingsplit;
pub mod room;
pub mod setup;
pub mod sim;
pub mod sticky;
#[cfg(not(feature = "tee"))]
pub mod tb2;
/// (feature `tee`, never in a build that ships: every world twice and compared, src/tb2tee.rs)
#[cfg(feature = "tee")]
#[path = "tb2tee.rs"]
pub mod tb2;
/// (feature `tee-floor`, never in a build that ships: the floor solver, B of the tee, src/floor/)
#[cfg(any(feature = "tee-floor", floor_only))]
pub mod floor;
// (cfg floor_only, the default since the switch (port M4; crates/room/build.rs sets it unless feature `box2d`): `tb2` is
// the floor alone, no C engine; the tee, whose A is the C, takes `box2d`)
#[cfg(all(floor_only, feature = "tee"))]
compile_error!("floor_only and tee are exclusive: floor_only links no C engine, the tee's A is the C engine");
/// (feature `space`, off by default: the Space, Rapier 3D, src/space/; nothing in the room calls it yet)
#[cfg(feature = "space")]
pub mod space;
/// (feature `space`: the hand-over between the floor and the Space, src/engine/; only with the room rule on)
#[cfg(all(feature = "space", floor_only))]
pub mod engine;
pub mod ticket;
pub mod worldcalls;
pub mod guard;
pub mod wire;
/// a snapshot frame read back (the page's predictor, room-wasm)
pub mod snapdec;
pub mod world;
pub mod lossy;
// (a room's people with no socket: what net.rs and room-wasm share)
pub mod session;
pub mod keysahead;
pub mod tickrate;
pub mod expgate;
pub mod ticknum;
/// timers on a socket's share of a tick (the `send-prof` feature; empty without it)
pub mod sendprof;
/// where the room runs (custom.rs's room info): what a server says (net.rs re-exports it); the wasm crates have their
/// own `net` saying "browser"
pub mod net {
    pub fn runs_on() -> &'static str {
        static R: std::sync::OnceLock<&'static str> = std::sync::OnceLock::new();
        R.get_or_init(|| if std::env::var("TB_RUNS_ON").as_deref() == Ok("cloud") { "cloud" } else { "dedicated" })
    }
}
