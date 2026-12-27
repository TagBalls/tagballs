use std::path::PathBuf;

#[allow(dead_code)]
#[path = "../server-rs/build.rs"]
mod tb_rooms_build;

fn main() {
    println!("cargo:rerun-if-changed=build.rs");
    // (#[cfg_attr(tb_units, tb_units::units)] on the room's impl blocks: never on here, the module is the code as written)
    println!("cargo:rustc-check-cfg=cfg(tb_units)");
    // (cfg tb2_guard_or_dbg, src/tb2.rs: the lock on the physics in builds with debug assertions, as before
    // tb2-guard-01's `cfg(debug_assertions)`; never in the module's release build, which is one thread)
    println!("cargo:rustc-check-cfg=cfg(tb2_guard_or_dbg)");
    // (cfg floor_only, src/tb2.rs: the room on the floor solver alone, no Box2D in the module; since the switch, port M4,
    // always, the page's module and its native twin have no other engine)
    println!("cargo:rustc-check-cfg=cfg(floor_only)");
    println!("cargo:rustc-cfg=floor_only");
    if std::env::var_os("CARGO_CFG_DEBUG_ASSERTIONS").is_some() {
        println!("cargo:rustc-cfg=tb2_guard_or_dbg");
    }
    let here = PathBuf::from(std::env::var("CARGO_MANIFEST_DIR").unwrap());
    let server = here.join("../server-rs").canonicalize().expect("server-rs");
    let src = server.join("src");
    let main = std::fs::read_to_string(src.join("main.rs")).expect("main.rs");
    println!("cargo:rerun-if-changed={}", src.join("main.rs").display());
    let mut out = String::new();
    for line in main.lines() {
        // (`use tb_room::x;` / `use tb_brain::x;`: a module of the server's other crates, server-rs/tools/crate-split.py)
        let line = line.strip_prefix("#[allow(unused_imports)] ").unwrap_or(line);
        let Some(name) = line.strip_prefix("mod ").or_else(|| line.strip_prefix("use tb_room::")).or_else(|| line.strip_prefix("use tb_brain::")).and_then(|l| l.strip_suffix(';')) else { continue };
        // (gametls: the room's own TLS listener, sockets and rustls; its `mod` line in main.rs is behind a feature this
        // crate does not have, and this reader takes the line without its cfg)
        if ["net", "tickdrive", "wt", "wtio", "tlsproxy", "heapcount", "relay", "gametls", "gate"].contains(&name) {
            continue;
        }
        let dir = src.join(name).join("mod.rs");
        let file = if dir.is_file() { dir } else { src.join(format!("{name}.rs")) };
        if name == "logq" {
            out.push_str("#[macro_use]\n");
        }
        out.push_str(&format!("#[path = {:?}]\npub mod {name};\n", file.display().to_string()));
    }
    // (the Space: in tb-room's lib_room.rs, not main.rs's list; only with this crate's `space` feature, off by default,
    // so mods.rs and the module are unchanged without it)
    if std::env::var_os("CARGO_FEATURE_SPACE").is_some() {
        out.push_str(&format!("#[path = {:?}]\npub mod space;\n", src.join("space").join("mod.rs").display().to_string()));
        // (the hand-over between the floor and the Space: the predictor's room runs the server's Jump 3D, handover-01)
        out.push_str(&format!("#[path = {:?}]\npub mod engine;\n", src.join("engine").join("mod.rs").display().to_string()));
    }
    std::fs::write(PathBuf::from(std::env::var("OUT_DIR").unwrap()).join("mods.rs"), out).unwrap();
    // (the features a Dedicated room names in /healthz, feats.rs FEATS, which this module plays too: the page's gate asks
    // them as the site asks a server's (src/server/rsRoom.ts); copied from feats.rs, the one list, which net.rs reads)
    let list = std::fs::read_to_string(src.join("feats.rs")).expect("feats.rs");
    let body = list.split_once("pub const FEATS: &[&str] = &[").and_then(|(_, r)| r.split_once("];")).map(|(b, _)| b).expect("feats.rs FEATS");
    // (replay-keep is a server's alone: the room in a page keeps no replays, net.rs replaykeep.rs; keys-ahead too: a
    // server's sockets, net.rs keysahead.rs)
    let names: Vec<String> = body.split('"').skip(1).step_by(2).filter(|n| *n != "replay-keep" && *n != "keys-ahead" && *n != "tick-trial").map(|n| format!("{n:?}")).collect();
    std::fs::write(PathBuf::from(std::env::var("OUT_DIR").unwrap()).join("feats.rs"), format!("pub const FEATS: &[&str] = &[{}];\n", names.join(", "))).unwrap();
    println!("cargo:rerun-if-changed={}", src.join("feats.rs").display());
    // (boxinfo.rs BUILD: where the room was built from; a page's room says "browser")
    println!("cargo:rustc-env=TB_BUILD={}", std::env::var("TB_BUILD").ok().filter(|b| !b.is_empty()).unwrap_or_else(|| "browser".into()));
    println!("cargo:rerun-if-env-changed=TB_BUILD");
    if std::env::var("CARGO_CFG_TARGET_ARCH").as_deref() != Ok("wasm32") {
        tb_rooms_build::native_c(&server);
        println!("cargo:rerun-if-changed={}", server.join("build.rs").display());
        println!("cargo:rerun-if-changed={}", server.join("csrc").display());
        println!("cargo:rerun-if-changed={}", here.join("../native/box2d").display());
    }
}
