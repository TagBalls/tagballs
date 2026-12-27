//! tb-room's build: the C (Box2D v3.2.0 patched, tb2.c, musl's float trig) by server-rs/build.rs's native_c, linked
//! into every binary that takes this crate (tb-rooms and the tests). server-rs/build.rs keeps only TB_BUILD.
use std::path::PathBuf;

#[allow(dead_code)]
#[path = "../../build.rs"]
mod tb_rooms_build;

fn main() {
    // (server-rs itself, as the same string server-rs/build.rs had: the C's paths are the ones it compiled before)
    let crate_dir = PathBuf::from(std::env::var("CARGO_MANIFEST_DIR").unwrap());
    let server = crate_dir.parent().and_then(|p| p.parent()).expect("server-rs").to_path_buf();
    tb_rooms_build::native_c(&server);
    let native = server.join("../native/box2d");
    println!("cargo:rerun-if-changed={}", native.join("tb2.c").display());
    println!("cargo:rerun-if-changed={}", native.join("patch-box2d.sh").display());
    println!("cargo:rerun-if-changed={}", server.join("csrc").display());
    println!("cargo:rerun-if-changed={}", server.join("build.rs").display());
    units();
    // cfg tb2_guard_or_dbg (src/tb2.rs mod guard): the one-thread lock on the physics, in every build with debug
    // assertions (as `cfg(debug_assertions)` had it) and with the `tb2-guard` feature, which tb-rooms', tb-brain's and
    // rl-env's [dev-dependencies] turn on, so their release test builds have it; a server's release build never does.
    // (tb2-guard-01, box: a server's release binary keeps every section's bytes, code, data and debug tables; only the
    // build id and some ThinLTO local symbol names (`.llvm.<hash>`, which hash tb2.rs's text) differ.)
    println!("cargo:rustc-check-cfg=cfg(tb2_guard_or_dbg)");
    // cfg floor_only (src/tb2.rs): the room on the floor solver alone, the default since the switch (port M4); only the
    // feature `box2d` (the tee's, the compare tool's tests) builds and links today's engine instead
    println!("cargo:rustc-check-cfg=cfg(floor_only)");
    if std::env::var_os("CARGO_FEATURE_BOX2D").is_none() {
        println!("cargo:rustc-cfg=floor_only");
    }
    if std::env::var_os("CARGO_FEATURE_TB2_GUARD").is_some() || std::env::var_os("CARGO_CFG_DEBUG_ASSERTIONS").is_some() {
        println!("cargo:rustc-cfg=tb2_guard_or_dbg");
    }
}

/// cfg tb_units (crates/units, tools/room-units.py): each game mode's `impl Room` methods compiled in the mode's own
/// codegen unit, so a mode edit rebuilds in seconds. On in the fast profile (cargo's profile folder, the one above
/// build/), off in release and every other (dev too: `cargo check` and rust-analyzer see the code as written), so
/// the shipped binary is the code as written.
/// TB_UNITS=1 or 0 overrides (a measurement of the other shape).
fn units() {
    println!("cargo:rustc-check-cfg=cfg(tb_units)");
    println!("cargo:rerun-if-env-changed=TB_UNITS");
    let out = PathBuf::from(std::env::var("OUT_DIR").unwrap());
    // (OUT_DIR is <target>/[<triple>/]<profile>/build/tb-room-<hash>/out)
    let profile = out.ancestors().nth(3).and_then(|p| p.file_name()).and_then(|n| n.to_str()).unwrap_or("").to_string();
    let on = match std::env::var("TB_UNITS").as_deref() {
        Ok("1") => true,
        Ok("0") => false,
        _ => profile == "fast",
    };
    if on {
        println!("cargo:rustc-cfg=tb_units");
    }
}
