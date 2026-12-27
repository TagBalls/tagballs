//! Builds the same physics as src/shared/b2/tb2.wasm, natively: Box2D v3.2.0 patched by native/box2d/patch-box2d.sh
//! (and onepoint.patch), plus native/box2d/tb2.c, with the flags native/box2d/build.sh gives Emscripten.
//! Differences, each so the native build gives the wasm's bits:
//! - SIMD: tb2.wasm runs Box2D's SSE2 path 4 wide (Emscripten maps it onto wasm SIMD). x86-64 builds the SSE2 path too,
//!   but Box2D picks its contact solver's width at run time (simd.c b2GetSIMDWidth: cpuid), so on an AVX2 CPU the
//!   native room runs the 8-wide AVX2 solver (contact_solver_w8.c, send-prof row n_simd = 8 on the boxes). The bits are
//!   the same: the graph colouring does not depend on the width (the width only cuts each colour's contacts into
//!   lanes), no two contacts in a colour share a moving body so the lanes are independent, and every lane op is one
//!   IEEE single op in both (add, sub, mul, div, min, max, compare, blend; Box2D writes its multiply-add as a mul and
//!   an add, the AVX2 pragma enables avx2 without fma, and -ffp-contract=off). Other targets (this Mac's arm64)
//!   build Box2D's scalar path with its min and max written as SSE's (`a < b ? a : b`), never NEON's vminq, whose
//!   answer for -0 and +0 differs.
//! - Float trig: tb2.c's cosf, sinf and atan2f come from musl's sources (csrc/musl, the libc Emscripten links), not the
//!   system's libm, whose last bits differ. The renaming is csrc/trig.h, forced into every file after the system's
//!   math.h (as -D flags on the command line the names broke glibc 2.44's math.h under gcc 15).
//! - -ffp-contract=off as in build.sh: no fused multiply-add.
//! BOX2D_SRC: a Box2D v3.2.0 checkout (default ../native/box2d/.cache/box2d, where build.sh clones it).
use std::path::{Path, PathBuf};
use std::process::Command;

fn main() {
    let build = std::env::var("TB_BUILD").ok().filter(|b| !b.is_empty()).or_else(|| {
        let o = Command::new("git").args(["rev-parse", "--short=8", "HEAD"]).output().ok()?;
        o.status.success().then(|| String::from_utf8_lossy(&o.stdout).trim().to_string())
    });
    println!("cargo:rustc-env=TB_BUILD={}", build.unwrap_or_else(|| "unknown".into()));
    println!("cargo:rerun-if-env-changed=TB_BUILD");
}

/// The C (Box2D patched, tb2.c, musl's float trig) compiled and linked into the crate being built. `here`: server-rs.
/// room-wasm/build.rs calls it for its native build, so tb-rooms and the room's native twin link the one C.
pub fn native_c(here: &Path) {
    // (the default since the switch, port M4: the room on the floor solver alone (cfg floor_only), so no engine is built
    // or linked unless the crate's feature `box2d` (tb-room's, for the tee) is on; room-wasm has no such feature, so its
    // native twin is the floor too. musl's float trig still is, the floor's math.rs calls it as tb2.c's trig did)
    if std::env::var_os("CARGO_FEATURE_BOX2D").is_none() {
        musl_trig(here);
        return;
    }
    let native = here.join("../native/box2d");
    let src = std::env::var("BOX2D_SRC").map(PathBuf::from).unwrap_or_else(|_| native.join(".cache/box2d"));
    if !src.join("src").is_dir() {
        let st = Command::new("git").args(["clone", "--depth", "1", "--branch", "v3.2.0", "https://github.com/erincatto/box2d.git"]).arg(&src).status().expect("git");
        assert!(st.success(), "could not clone Box2D v3.2.0 into {}", src.display());
    }
    let out = PathBuf::from(std::env::var("OUT_DIR").unwrap());
    let work = out.join("patched");
    let _ = std::fs::remove_dir_all(&work);
    std::fs::create_dir_all(&work).unwrap();
    for d in ["include", "src"] {
        let st = Command::new("cp").arg("-R").arg(src.join(d)).arg(&work).status().unwrap();
        assert!(st.success());
    }
    let st = Command::new("sh").arg(native.join("patch-box2d.sh")).arg(&work).status().unwrap();
    assert!(st.success(), "patch-box2d.sh failed");
    let x86 = std::env::var("CARGO_CFG_TARGET_ARCH").unwrap() == "x86_64";
    if !x86 {
        // the scalar path's min and max, as SSE's minps / maxps (and so as tb2.wasm's)
        let p = work.join("src/contact_solver_wide.inl");
        let s = std::fs::read_to_string(&p).unwrap();
        let mut n = 0;
        let mut t = s.clone();
        for c in ["x", "y", "z", "w"] {
            for (from, to) in [(format!("r.{c} = a.{c} <= b.{c} ? a.{c} : b.{c};"), format!("r.{c} = a.{c} < b.{c} ? a.{c} : b.{c};")), (format!("r.{c} = a.{c} >= b.{c} ? a.{c} : b.{c};"), format!("r.{c} = a.{c} > b.{c} ? a.{c} : b.{c};"))] {
                n += t.matches(&from).count();
                t = t.replace(&from, &to);
            }
        }
        assert_eq!(n, 8, "scalar min/max not found as expected in contact_solver_wide.inl");
        std::fs::write(&p, t).unwrap();
    }
    // (send-prof builds on x86_64 only: Box2D's own step profile reads the time stamp counter, so b2Profile's "ms" are
    // counter ticks / 1e6 for sim.rs prof_b2; every other build keeps patch-box2d.sh's clock-free timer)
    if x86 && std::env::var_os("CARGO_FEATURE_SEND_PROF").is_some() {
        let p = work.join("src/timer.c");
        let s = std::fs::read_to_string(&p).unwrap();
        let from = "Box2D reads it only for its own profile\n\treturn 0;";
        assert!(s.contains(from), "timer.c: patch-box2d.sh's clock-free b2GetTicks not found");
        let to = "Box2D reads it only for its own profile\n\tunsigned lo, hi;\n\t__asm__ volatile( \"rdtsc\" : \"=a\"( lo ), \"=d\"( hi ) );\n\treturn ( (uint64_t)hi << 32 ) | lo;";
        std::fs::write(&p, s.replace(from, to)).unwrap();
    }
    let srcs: Vec<PathBuf> = std::fs::read_dir(work.join("src")).unwrap().filter_map(|e| e.ok()).map(|e| e.path()).filter(|p| p.extension().map(|x| x == "c").unwrap_or(false)).collect();
    let mut b = cc::Build::new();
    b.files(&srcs)
        .file(native.join("tb2.c"))
        .include(work.join("include"))
        .include(work.join("src"))
        .include(here.join("csrc/shim"))
        .opt_level(3)
        .flag("-std=gnu17")
        .flag("-ffp-contract=off")
        .flag("-fno-builtin")
        .define("NDEBUG", None)
        .define("TB_SPEC_FAST", "32.0f")
        .define("B2_MAX_WORLDS", "512")
        .flag("-include")
        .flag(here.join("csrc/trig.h").to_str().unwrap())
        .warnings(false);
    // _GNU_SOURCE on Linux, from the command line: Box2D's timer.c defines it itself (for pthread_setname_np) at its first
    // line, but the -include of csrc/trig.h reads math.h before that line, and glibc's features.h fixes the feature set
    // at its first read, so gcc 15 (an undeclared function is an error) failed on timer.c. musl (the ship's Zig build)
    // reads _GNU_SOURCE in each header, so it built there; the define only adds declarations. Linux only, as timer.c's
    // own `#if defined( __linux__ )`.
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("linux") {
        b.define("_GNU_SOURCE", None);
    }
    if x86 {
        // (the SSE2 path's width; the contact solver still runs 8 wide on AVX2 CPUs, picked at run time: see the top)
        b.define("B2_SIMD_WIDTH", "4");
    } else {
        b.define("BOX2D_DISABLE_SIMD", None);
    }
    // (send-prof builds only: Box2D's profile of each step for the room's step timers, csrc/b2prof.c; nothing else changes)
    if std::env::var_os("CARGO_FEATURE_SEND_PROF").is_some() {
        b.file(here.join("csrc/b2prof.c"));
    }
    // (tee-floor builds only: tb2.c's tb_tee_body_state, Box2D's body state as stored for src/tb2tee.rs's compare)
    if std::env::var_os("CARGO_FEATURE_TEE_FLOOR").is_some() {
        b.define("TB_TEE_PEEK", None);
    }
    b.compile("tb2native");
    musl_trig(here);
}
/// musl's float trig (csrc/musl, the libc Emscripten links) as tb_musl_cosf, tb_musl_sinf, tb_musl_atan2f (csrc/trig.h)
fn musl_trig(here: &Path) {
    let mut m = cc::Build::new();
    let musl = here.join("csrc/musl");
    for f in ["sinf", "cosf", "atan2f", "atanf", "__sindf", "__cosdf", "__rem_pio2f", "__rem_pio2_large"] {
        m.file(musl.join(format!("{f}.c")));
    }
    m.include(&musl).opt_level(2).flag("-ffp-contract=off").flag("-fno-builtin").define("TB_MUSL_INTERNALS", None).flag("-include").flag(here.join("csrc/trig.h").to_str().unwrap()).warnings(false);
    m.compile("tbmusl");
}
