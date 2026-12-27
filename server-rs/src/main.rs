//! PROTOTYPE: TagBalls room server in Rust (one mode on one flat map). See server-rs/README.md.
#[macro_use]
extern crate tb_room;
#[allow(unused_imports)] use tb_room::logq;
mod bench;
#[allow(unused_imports)] use tb_room::brain;
#[allow(unused_imports)] use tb_room::courses;
mod brainnet;
#[allow(unused_imports)] use tb_brain::brain_rs;
#[allow(unused_imports)] use tb_room::highlights;
mod compare;
mod goldens;
// (Infection's hold to turn played by bots: a test only, MODES-PACK §11 Brief 2)
#[cfg(test)] #[path = "../../room-wasm/src/test_room_modes/infect.rs"] mod infect_scenario;
mod record;
/// (portal-sit's recorded games: room-13s)
#[cfg(test)] #[path = "portal_sit_rec.rs"] mod portal_sit_rec;
// (`tb-rooms ladder` and `brain-pipe`: brain build A against brain build B, cargo feature `ladder` only; tools/ladder)
#[cfg(feature = "ladder")] mod ladder;
mod playref;
mod playref_lv;
#[allow(unused_imports)] use tb_room::cornerhit;
#[allow(unused_imports)] use tb_room::mapgrid;
#[allow(unused_imports)] use tb_room::floor;
#[allow(unused_imports)] use tb_room::marks;
#[allow(unused_imports)] use tb_room::maplimits;
#[allow(unused_imports)] use tb_room::mars;
#[allow(unused_imports)] use tb_room::objects;
#[allow(unused_imports)] use tb_room::cad;
#[allow(unused_imports)] use tb_room::clipper;
#[allow(unused_imports)] use tb_room::wallpieces;
#[allow(unused_imports)] use tb_room::drawn;
#[allow(unused_imports)] use tb_room::freeobjs;
#[allow(unused_imports)] use tb_room::strips;
#[allow(unused_imports)] use tb_room::jsmath;
#[allow(unused_imports)] use tb_room::bumpers;
// (the room's feature names, /healthz `feats`: the one list the site's Feat type is generated from)
mod feats;
mod net;
mod tickdrive;
mod sendring;
#[allow(unused_imports)] use tb_room::panics;
#[allow(unused_imports)] use tb_room::pingsplit;
mod nettally;
mod replay;
#[allow(unused_imports)] use tb_room::room;
#[allow(unused_imports)] use tb_room::setup;
#[allow(unused_imports)] use tb_room::sim;
#[allow(unused_imports)] use tb_room::sticky;
#[allow(unused_imports)] use tb_room::tb2;
#[allow(unused_imports)] use tb_room::ticket;
#[allow(unused_imports)] use tb_room::worldcalls;
#[allow(unused_imports)] use tb_room::guard;
mod health;
mod totals;
mod boxinfo;
#[allow(unused_imports)] use tb_room::wire;
/// a snapshot frame read back (the page's predictor, room-wasm)
#[allow(unused_imports)] use tb_room::snapdec;
#[allow(unused_imports)] use tb_room::world;
#[allow(unused_imports)] use tb_room::lossy;
// (a room's people with no socket: what net.rs and room-wasm share)
#[allow(unused_imports)] use tb_room::session;
#[allow(unused_imports)] use tb_room::keysahead;
#[allow(unused_imports)] use tb_room::tickrate;
#[allow(unused_imports)] use tb_room::expgate;
#[allow(unused_imports)] use tb_room::ticknum;
// (send-prof's timers: session.rs calls them, so the wasm crates take this file too, where it is only the empty calls)
#[allow(unused_imports)] use tb_room::sendprof;
mod wt;
mod wtio;
// (game-tls, a build feature off by default: the room's own TLS listener for players, behind TB_TLS=1)
#[cfg(feature = "game-tls")]
mod gametls;
// (tls-gate: `tb-rooms gate`, the one public port in front of every room process's own TLS; and the rooms' side of it)
#[cfg(feature = "game-tls")]
mod gate;
mod tlsproxy;
#[cfg(feature = "heap-count")]
mod heapcount;
#[cfg(feature = "heap-count")]
#[global_allocator]
static HEAP: heapcount::Counting = heapcount::Counting;
#[cfg(all(feature = "mimalloc", not(feature = "heap-count"), not(feature = "send-prof")))]
#[global_allocator]
static MI: mimalloc::MiMalloc = mimalloc::MiMalloc;
// (the `send-prof` feature, measurement only: the same allocator, each allocation counted for the timers, sendprof.rs)
#[cfg(all(feature = "send-prof", not(feature = "heap-count")))]
struct ProfAlloc;
#[cfg(all(feature = "send-prof", not(feature = "heap-count")))]
unsafe impl std::alloc::GlobalAlloc for ProfAlloc {
    unsafe fn alloc(&self, l: std::alloc::Layout) -> *mut u8 {
        tb_room::sendprof::alloc_one();
        #[cfg(feature = "mimalloc")]
        return unsafe { mimalloc::MiMalloc.alloc(l) };
        #[cfg(not(feature = "mimalloc"))]
        return unsafe { std::alloc::System.alloc(l) };
    }
    unsafe fn dealloc(&self, p: *mut u8, l: std::alloc::Layout) {
        #[cfg(feature = "mimalloc")]
        return unsafe { mimalloc::MiMalloc.dealloc(p, l) };
        #[cfg(not(feature = "mimalloc"))]
        return unsafe { std::alloc::System.dealloc(p, l) };
    }
    unsafe fn realloc(&self, p: *mut u8, l: std::alloc::Layout, n: usize) -> *mut u8 {
        tb_room::sendprof::alloc_one();
        #[cfg(feature = "mimalloc")]
        return unsafe { mimalloc::MiMalloc.realloc(p, l, n) };
        #[cfg(not(feature = "mimalloc"))]
        return unsafe { std::alloc::System.realloc(p, l, n) };
    }
}
#[cfg(all(feature = "send-prof", not(feature = "heap-count")))]
#[global_allocator]
static PA: ProfAlloc = ProfAlloc;

fn main() {
    let args: Vec<String> = std::env::args().collect();
    match args.get(1).map(|s| s.as_str()) {
        Some("replay") => {
            // (a recording that needs a piece the floor engine lacks, an old engine snapshot restored, say, stops on
            // the floor build since the switch, port M4: the reason in plain words and exit 3, never a crash dump; the
            // compare build, --features box2d, still replays it)
            for p in &args[2..] {
                if let Err(e) = std::panic::catch_unwind(|| replay::run(p, false)) {
                    let why = e.downcast_ref::<String>().cloned().or_else(|| e.downcast_ref::<&str>().map(|s| s.to_string())).unwrap_or_default();
                    eprintln!("replay: {p} cannot be replayed on this build ({} engine): {why}", crate::tb2::ENGINE);
                    std::process::exit(3);
                }
            }
        }
        Some("compare") => compare::run(&args[2], &args[3]),
        Some("golden") => goldens::run(&args[2..]),
        Some("record") => record::run(&args[2..]),
        // (the base a room opens from, made with no TypeScript room: room/base.rs)
        Some("base") => room::base::run(&args[2..]),
        #[cfg(feature = "ladder")]
        Some("ladder") => ladder::run(&args[2..]),
        #[cfg(feature = "ladder")]
        Some("brain-pipe") => ladder::pipe(),
        #[cfg(feature = "ladder")]
        Some("ladder-scene") => ladder::scene::run(&args[2..]),
        #[cfg(feature = "ladder")]
        Some("map-climb") => ladder::map_climb(&args[2..]),
        Some("brain-diff") => brain_rs::diff::run(&args[2..]),
        // (harness B for the Rust brain's map kernels: brain_rs/map_check.rs)
        Some("brain-map") => brain_rs::map_check::run(&args[2..]),
        Some("brain-math") => brain_rs::diff::math(&args[2]),
        // (the route plan against the TypeScript's logged calls: brain_rs/route_check.rs)
        Some("brain-route") => brain_rs::route_check::run(&args[2..]),
        Some("brain-calls") => brain_rs::route_check::run_calls(&args[2..]),
        Some("brain-plays") => brain_rs::plays_check::run(&args[2..]),
        Some("brain-why") => brain_rs::why::run(&args[2..]),
        // (the degrade over the same cases: every refused cell planned, its copy made, a sample played; record.rs)
        Some("brain-degrade-check") => record::degrade_check(&args[2..]),
        // (the in-room bots' reference held by this room and its brain: record.rs)
        Some("brain-play-ref") => playref::run(&args[2..]),
        Some("brain-snipe") => brain_rs::snipe_check::run(&args[2..]),
        Some("brain-egg") => brain_rs::egg_check::run(&args[2..]),
        Some("brain-modes") => brain_rs::s2c_check::run(&args[2..]),
        Some("brain-knock") => brain_rs::knock_check::run(&args[2..]),
        Some("brain-bb") => brain_rs::bb_check::run(&args[2..]),
        Some("brain-m2") => brain_rs::m2_check::run(&args[2..]),
        Some("brain-m3") => brain_rs::m3_check::run(&args[2..]),
        Some("loops") => mapgrid::check(&args[2]),
        Some("vsort") => room::nextgame::sort_check(args[2].parse().expect("n"), args[3].parse().expect("seed")),
        Some("marsspot") => mars::check(&args[2]),
        Some("maplimits") => maplimits::check(&args[2]),
        Some("voicesig") => room::voice::check(&args[2]),
        Some("walls") => {
            let mut bad = 0;
            for pair in args[2..].chunks(2) {
                if !world::check(&pair[0], &pair[1]) {
                    bad += 1;
                }
            }
            if bad > 0 {
                std::process::exit(1);
            }
        }
        Some("bench-pile") => room::benchpile::run(args.get(2).and_then(|s| s.parse().ok()).unwrap_or(5)),
        Some("bench") => bench::run(args[2].parse().expect("seconds"), args[3].parse().expect("rooms"), &args[4], &args[5]),
        Some("serve") => {
            #[cfg(feature = "heap-count")]
            heapcount::start();
            tickdrive::serve(args[2].parse().expect("port"), &args[3], &args[4])
        }
        Some("tls-proxy") => tlsproxy::run(&args[2], &args[3]),
        #[cfg(feature = "game-tls")]
        Some("gate") => std::process::exit(gate::main()),
        Some("tickets") => ticket::check(&args[2]),
        Some("links") => room::chat::link_check(&args[2]),
        Some("wire7check") => compare::wire7check(&args[2..]),
        Some("wirecode") => compare::wirecode(&args[2], &args[3], args.get(4).map(|s| s.as_str()).unwrap_or("4")),
        _ => {
            warn_line!("usage: tb-rooms replay <trace.bin>... | compare <trace> <game> | golden inputs|make|check|bless ... | record <maps.json> <out> <manifest> [name...] | serve <port> <trace> <game.shapes.json> | bench <seconds> <rooms> <trace> <game.shapes.json> | wirecode <game> <out> [2|4|4a|5|5a] | tls-proxy <listen> <upstream> | relay | tickets <file> | links <file>");
            std::process::exit(2);
        }
    }
}
