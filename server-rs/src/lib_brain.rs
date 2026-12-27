//! tb-brain: the Rust bot brain (src/brain_rs), on tb-room. Every tb-room module is re-exported at this root, so
//! brain_rs's `crate::room`, `crate::tb2`, ... paths read as before (server-rs/tools/crate-split.py).
#[macro_use]
extern crate tb_room;
#[allow(unused_imports)]
pub use tb_room::{logq, brain, courses, highlights, cornerhit, mapgrid, marks, maplimits, mars, objects, cad, clipper, wallpieces, drawn, freeobjs, strips, jsmath, bumpers, panics, pingsplit, room, setup, sim, sticky, tb2, ticket, worldcalls, guard, wire, snapdec, world, lossy, session};
pub mod brain_rs;
