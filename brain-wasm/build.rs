use std::path::PathBuf;

fn main() {
    println!("cargo:rerun-if-changed=build.rs");
    // (#[cfg_attr(tb_units, tb_units::units)] on the room's impl blocks: never on here, the module is the code as written)
    println!("cargo:rustc-check-cfg=cfg(tb_units)");
    // (cfg floor_only, src/tb2.rs: the room on the floor solver alone, since the switch, port M4, as tb-room and the
    // page's room module; Box2D's archive stays on scripts/brain-rs-wasm.mjs's line and the linker takes only the trig)
    println!("cargo:rustc-check-cfg=cfg(floor_only)");
    println!("cargo:rustc-cfg=floor_only");
    let here = PathBuf::from(std::env::var("CARGO_MANIFEST_DIR").unwrap());
    let src = here.join("../server-rs/src").canonicalize().expect("server-rs/src");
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
    std::fs::write(PathBuf::from(std::env::var("OUT_DIR").unwrap()).join("mods.rs"), out).unwrap();
}
