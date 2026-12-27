//! The Rust bot brain (server-rs/src/brain_rs, the code the Dedicated servers' rooms think with) compiled to
//! WebAssembly for the games that run in the player's browser (src/server/brainRsLocal.ts). The brain and the Rust room
//! it reaches for (Knockout's walls, Eggball's sight lines, the rules) are tb-rooms' own files, taken by path: build.rs
//! lists every module of server-rs/src/main.rs but the network's (net.rs, wt.rs, tlsproxy.rs), and `net`
//! below stands in for the one call the room makes into it. So this crate holds only the boundary.
//!
//! What it plays: capture the flag and neutral flag (brain_rs::world::plays, scope 1); with the feature "scope2" also
//! every scope 2 game the brain plays (world::plays_any: Knockout, Boostball, the mini-games proven so far). A roster for
//! a game outside that is refused at the boundary (brain_msg returns -1), so the World never thinks for one.
//! The C the room calls (Box2D and tb2.c) is linked in by scripts/brain-rs-wasm.mjs when built with ZIG; without it the
//! C calls are imports the page answers by stopping the instance (no scope 1 game makes one).
//!
//! The boundary is numbers and bytes: the page writes a message into the buffer brain_buf gives and calls brain_msg;
//! the keys come back at brain_out. A panic calls the import env.brain_panic with its message, then the instance stops
//! (panic = "abort": a trap); the page drops the instance and the room's own TypeScript bots play on.
#![allow(dead_code, unused, static_mut_refs)]

include!(concat!(env!("OUT_DIR"), "/mods.rs"));
pub mod net {
    /// where the room runs (custom.rs's room info): a page
    pub fn runs_on() -> &'static str {
        "browser"
    }
}

mod path_to;

use serde_json::Value;

#[link(wasm_import_module = "env")]
extern "C" {
    /// the page's: a panic's message (UTF-8) before the trap
    fn brain_panic(ptr: *const u8, len: usize);
}

struct Boundary {
    world: brain_rs::world::World,
    /// the last map and settings a roster carried (a roster carries the map only when it changes)
    def: Value,
    settings: Value,
}

static mut B: Option<Boundary> = None;
static mut BUF: Vec<u8> = Vec::new();
static mut OUT: Vec<u8> = Vec::new();

fn hook() {
    std::panic::set_hook(Box::new(|info| {
        let msg = info.to_string();
        unsafe { brain_panic(msg.as_ptr(), msg.len()) };
    }));
}

/// whether this build plays a roster's game: capture the flag and neutral flag as world::plays takes them; with
/// "scope2" also scope 2's proven games (world::plays_any)
fn plays(def: &Value, settings: &Value, levels: &[&str]) -> bool {
    #[cfg(not(feature = "scope2"))]
    return def.is_object() && brain_rs::world::plays(def, settings, levels);
    #[cfg(feature = "scope2")]
    return def.is_object() && brain_rs::world::plays_any(def, settings, levels);
}

/// a new brain for one room, its random seeded by the page
#[no_mangle]
pub extern "C" fn brain_new(seed: u32) {
    hook();
    unsafe {
        B = Some(Boundary { world: brain_rs::world::World::new(seed), def: Value::Null, settings: serde_json::json!({}) });
    }
}

/// room for an n-byte message; the page writes it there
#[no_mangle]
pub extern "C" fn brain_buf(n: usize) -> *mut u8 {
    unsafe {
        BUF.clear();
        BUF.resize(n, 0);
        BUF.as_mut_ptr()
    }
}

fn levels_of(m: &Value) -> Vec<&str> {
    m["balls"].as_array().into_iter().flatten().filter_map(|b| b["bot"].as_str()).collect()
}

/// the message in the buffer: a roster (text 1, JSON) or a state (text 0, botBrainWire.ts). Returns the length of
/// the keys at brain_out (0: no answer), or -1: a roster for a game this build doesn't play (not given to the brain)
#[no_mangle]
pub extern "C" fn brain_msg(text: u32) -> i32 {
    let b = unsafe { B.as_mut() }.expect("brain_new first");
    let d = unsafe { &BUF[..] };
    if text != 0 {
        let Ok(m) = serde_json::from_slice::<Value>(d) else { return 0 };
        if m["t"] == "roster" {
            if m["map"].is_object() {
                b.def = m["map"].clone();
                b.settings = if m["settings"].is_object() { m["settings"].clone() } else { serde_json::json!({}) };
            } else if m["settings"].is_object() {
                b.settings = m["settings"].clone();
            }
            if !plays(&b.def, &b.settings, &levels_of(&m)) {
                return -1;
            }
        }
        b.world.on_message(true, d);
        return 0;
    }
    match b.world.on_message(false, d) {
        Some(o) => {
            unsafe { OUT = o };
            unsafe { OUT.len() as i32 }
        }
        None => 0,
    }
}

/// where the last answer's bytes are
#[no_mangle]
pub extern "C" fn brain_out() -> *const u8 {
    unsafe { OUT.as_ptr() }
}

/// whether this build plays the game of the roster in the buffer (JSON: map, settings, balls with their bot levels):
/// 1 yes, 0 no. The page asks before it opens a room's brain, so the TypeScript bots play every other game.
#[no_mangle]
pub extern "C" fn brain_plays() -> u32 {
    hook();
    let d = unsafe { &BUF[..] };
    let Ok(m) = serde_json::from_slice::<Value>(d) else { return 0 };
    let settings = if m["settings"].is_object() { m["settings"].clone() } else { serde_json::json!({}) };
    plays(&m["map"], &settings, &levels_of(&m)) as u32
}

/// whether the brain plays the game of the roster in the buffer in any build (world::plays_any: scope 1 and scope 2's
/// proven games): 1 yes, 0 no (the page's books: a game a build with "scope2" would take)
#[no_mangle]
pub extern "C" fn brain_plays_any() -> u32 {
    hook();
    let d = unsafe { &BUF[..] };
    let Ok(m) = serde_json::from_slice::<Value>(d) else { return 0 };
    let settings = if m["settings"].is_object() { m["settings"].clone() } else { serde_json::json!({}) };
    (m["map"].is_object() && brain_rs::world::plays_any(&m["map"], &settings, &levels_of(&m))) as u32
}

/// what the brain's bots are after (a TypeScript room's bot playtest reads it, editor/botPlaytestCore.ts): JSON
/// [{id, route, defense}] at brain_out, its length
#[no_mangle]
pub extern "C" fn brain_peek() -> u32 {
    let v: Vec<Value> = unsafe { B.as_ref() }.map_or(vec![], |b| b.world.bots.iter().map(|(id, bot)| serde_json::json!({ "id": id, "route": bot.path_target, "defense": bot.role == brain_rs::bot::Role::Defense })).collect());
    unsafe {
        OUT = serde_json::to_vec(&v).unwrap();
        OUT.len() as u32
    }
}

/// (tests) panic on purpose, so the page's trap path can be checked
#[no_mangle]
pub extern "C" fn brain_test_panic() {
    hook();
    panic!("brain-wasm test panic");
}
