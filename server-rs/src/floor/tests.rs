// Tests of the floor solver (ours); the code under test is ported from Box2D v3.2.0, MIT License, Copyright (c) 2022
// Erin Catto (floor/LICENSE-box2d.txt).
//! M1a's proof through the tee (feature `tee-floor`: A Box2D, B the floor, compared bit for bit after every step):
//! a contact-free scene of 40 balls with seeded forces, impulses, damping and velocities every tick, edge values
//! included, reads 0 differing fields at every one of 10,000 steps; two planted faults are reported at the first step
//! they change a value; and no forbidden float call is in floor/.

use crate::tb2;

pub(super) struct Rng(pub u64);
impl Rng {
    pub(super) fn next(&mut self) -> u64 {
        // xorshift64*
        let mut x = self.0;
        x ^= x >> 12;
        x ^= x << 25;
        x ^= x >> 27;
        self.0 = x;
        x.wrapping_mul(0x2545_f491_4f6c_dd1d)
    }
    pub(super) fn unit(&mut self) -> f32 {
        (self.next() >> 40) as f32 / (1u64 << 24) as f32
    }
    pub(super) fn range(&mut self, lo: f32, hi: f32) -> f32 {
        lo + (hi - lo) * self.unit()
    }
    pub(super) fn below(&mut self, n: u64) -> u64 {
        self.next() % n
    }
}

/// values at the edges: zeros of both signs, denormals, the smallest normal, large ones (kept where no sum reaches
/// infinity: an infinite velocity times the cap's 0 ratio would be a NaN, whose payload is not part of the bar)
const EDGE: [f32; 10] = [0.0, -0.0, 1.0e-40, -1.0e-40, f32::MIN_POSITIVE, 1.0e30, -1.0e30, 1.0e-30, 7.0e12, -3.5e9];
const DAMP: [f32; 7] = [0.0, -0.0, 1.0e-40, f32::MIN_POSITIVE, 0.5, 5.0, 1.0e30];

fn value(r: &mut Rng, scale: f32) -> f32 {
    if r.below(5) == 0 { EDGE[r.below(EDGE.len() as u64) as usize] } else { r.range(-scale, scale) }
}

/// one world as the room makes it (room.rs 5384-5394: length units 2.5, flags 7, rigid damping) or a plain one
/// (flags 0, Box2D's own damping and gravity per sub-step); 40 balls whose shapes collide with nothing (mask 0), a
/// shapeless kinematic body and a shapeless static one
unsafe fn scene(flags: i32, gravity: (f32, f32)) -> (i32, Vec<i32>, i32, i32) {
    tb2::tb_set_length_units(2.5);
    let w = tb2::tb_world_create(gravity.0, gravity.1, 30.0, 10.0, 7.5, 2.5, 120.0, 1, 1);
    assert!(w >= 0);
    tb2::tb_world_set_flags(w, flags);
    tb2::tb_world_set_rigid_damping(w, 1.0);
    tb2::tb_world_set_gravity(w, gravity.0, gravity.1);
    let mut r = Rng(0x9e37_79b9_7f4a_7c15);
    let mut balls = Vec::new();
    for k in 0..40 {
        let (x, y) = ((k % 8) as f32 * 3.0, (k / 8) as f32 * 3.0);
        // (flags: 0 plain; 4 a fixed rotation for every fifth ball)
        let bf = if k % 5 == 4 { 4 } else { 0 };
        let h = tb2::tb_body_create(w, 2, x, y, r.range(-3.0, 3.0), r.range(0.0, 2.0), r.range(0.0, 2.0), 1.0, bf);
        assert!(h >= 0);
        tb2::tb_def(r.range(0.5, 2.0), 0.5, 0.2, 1, 0, 0, 0);
        let rad = r.range(0.2, 0.6);
        assert!(tb2::tb_shape_circle(h, if k % 3 == 0 { 0.1 } else { 0.0 }, 0.0, rad) >= 0);
        if k % 7 == 0 {
            // (a second shape, off centre: the mass sums in list order and the centre moves)
            assert!(tb2::tb_shape_capsule(h, -0.3, 0.2, 0.4, 0.25, 0.15) >= 0);
        }
        balls.push(h);
    }
    let kin = tb2::tb_body_create(w, 1, -5.0, -5.0, 0.3, 0.0, 0.0, 1.0, 0);
    let stat = tb2::tb_body_create(w, 0, -9.0, -9.0, 0.0, 0.0, 0.0, 1.0, 0);
    (w, balls, kin, stat)
}

/// one tick of seeded calls on the scene's bodies, then the step
unsafe fn tick(r: &mut Rng, w: i32, balls: &[i32], kin: i32, stat: i32) {
    for &h in balls {
        match r.below(12) {
            0 => tb2::tb_body_apply_force(h, value(r, 400.0), value(r, 400.0), r.range(-30.0, 30.0), r.range(-30.0, 30.0), 1),
            1 => tb2::tb_body_apply_force_center(h, value(r, 400.0), value(r, 400.0), 1),
            2 => tb2::tb_body_apply_impulse(h, value(r, 20.0), value(r, 20.0), r.range(-30.0, 30.0), r.range(-30.0, 30.0), 1),
            3 => tb2::tb_body_apply_torque(h, value(r, 300.0), 1),
            4 => tb2::tb_body_apply_angular_impulse(h, value(r, 5.0), 1),
            5 => tb2::tb_body_set_damping(h, DAMP[r.below(7) as usize], DAMP[r.below(7) as usize]),
            6 => tb2::tb_body_set_velocity(h, value(r, 30.0), value(r, 30.0)),
            7 => tb2::tb_body_set_angular_velocity(h, value(r, 20.0)),
            8 => tb2::tb_body_set_gravity_scale(h, r.range(-2.0, 2.0)),
            9 if r.below(20) == 0 => tb2::tb_body_set_transform(h, r.range(-50.0, 50.0), r.range(-50.0, 50.0), value(r, 7.0)),
            10 => {
                tb2::tb_body_apply_force(h, value(r, 50.0), value(r, 50.0), r.range(-3.0, 3.0), r.range(-3.0, 3.0), 0);
                tb2::tb_body_apply_torque(h, value(r, 50.0), 0);
            }
            _ => {}
        }
    }
    if r.below(10) == 0 {
        tb2::tb_body_set_velocity(kin, value(r, 10.0), value(r, 10.0));
        tb2::tb_body_set_angular_velocity(kin, value(r, 3.0));
    }
    if r.below(50) == 0 {
        tb2::tb_body_set_velocity(stat, 1.0, 1.0);
    }
    tb2::tb_world_step(w, 1.0 / 60.0, 4);
}

/// (a) 10,000 steps in each of two worlds (the room's flags and a plain one with gravity): 0 differing fields at every
/// step, nothing unimplemented, and the bodies compared every step
#[test]
fn contact_free_scene_bit_identical() {
    unsafe {
        let (w1, b1, k1, s1) = scene(7, (0.0, 0.0));
        let (w2, b2, k2, s2) = scene(0, (0.3, -9.5));
        let mut r = Rng(0x5eed_0f_f100_2026);
        for step in 1..=10_000u32 {
            tick(&mut r, w1, &b1, k1, s1);
            tick(&mut r, w2, &b2, k2, s2);
            assert_eq!(tb2::tee_first_diff(), None, "a difference by step {step}: {}", tb2::tee_report());
        }
        let rep = tb2::tee_report();
        println!("{rep}");
        assert!(rep.contains("steps 20000 bodies-compared 840000 "), "{rep}");
        assert!(rep.contains("differing-fields 0 differing-steps 0 resyncs 0"), "{rep}");
        assert!(rep.contains("bytes compare: not applicable (floor)"), "{rep}");
        assert!(!rep.contains("unimplemented"), "{rep}");
        assert!(rep.ends_with(" none"), "{rep}");
        // (the balls moved and turned: a scene that stood still would prove nothing)
        let mut o = [0.0f32; 6];
        tb2::tb_body_read(b1[1], o.as_mut_ptr());
        assert!(o[0] != 3.0 && o[2] != 0.0, "{o:?}");
        tb2::tb_world_destroy(w1);
        tb2::tb_world_destroy(w2);
    }
}

/// (b) a planted fault in the floor's integrator: the tee reports it at the first step the fault changed a value
fn planted(k: u32) -> (u64, (i32, u64)) {
    unsafe {
        let (w, b, kin, stat) = scene(7, (0.0, 0.0));
        super::plant_fault(k);
        let mut r = Rng(0x0dd_ba11 + k as u64);
        let mut got = None;
        for _ in 0..3000 {
            tick(&mut r, w, &b, kin, stat);
            if let Some(d) = tb2::tee_first_diff() {
                got = Some(d);
                break;
            }
        }
        let first = super::fault_first_step();
        super::plant_fault(0);
        println!("fault {k}: floor changed a value first at step {first}; tee first difference {got:?}; {}", tb2::tee_report());
        tb2::tb_world_destroy(w);
        (first, got.expect("the tee saw no difference"))
    }
}
#[test]
fn planted_fault_grouping_is_reported_at_its_first_step() {
    let (first, (_w, step)) = planted(1);
    assert!(first > 0);
    assert_eq!(step, first);
}
#[test]
fn planted_fault_rotation_cap_is_reported_at_its_first_step() {
    let (first, (_w, step)) = planted(2);
    assert!(first > 0);
    assert_eq!(step, first);
}
#[test]
fn planted_fault_colour_body_set_is_caught_by_the_graph_compare() {
    // (a ball set down against static walls: dynamic-static pairs, which fault 17 colours with the wall's id too)
    let (_first, (_w, step)) = planted_contact(17);
    let r = tb2::tee_report();
    assert!(step > 0 && r.contains("contact.graph="), "{r}");
    assert!(!r.contains("body.x=") && !r.contains("body.state="), "fault 17 moved bits, so it does not test the graph alone: {r}");
}

pub(super) fn forbidden_calls(src: &str) -> Vec<String> {
    const NAMES: [&str; 38] = [
        "min", "max", "clamp", "abs", "mul_add", "sin", "cos", "tan", "sin_cos", "asin", "acos", "atan", "atan2", "hypot", "sinh",
        "cosh", "tanh", "asinh", "acosh", "atanh", "exp", "exp2", "exp_m1", "ln", "ln_1p", "log", "log2", "log10", "powf",
        "powi", "cbrt", "to_degrees", "to_radians", "rem_euclid", "div_euclid", "abs_sub", "fma", "fmaf",
    ];
    // blank comments and literals (newlines kept, so line numbers hold)
    let b = src.as_bytes();
    let mut c = b.to_vec();
    let n = b.len();
    let blank = |c: &mut Vec<u8>, a: usize, e: usize| {
        for x in c.iter_mut().take(e.min(n)).skip(a) {
            if *x != b'\n' {
                *x = b' ';
            }
        }
    };
    let ident = |x: u8| x.is_ascii_alphanumeric() || x == b'_';
    let mut i = 0;
    while i < n {
        if b[i..].starts_with(b"//") {
            let e = b[i..].iter().position(|&x| x == b'\n').map_or(n, |k| i + k);
            blank(&mut c, i, e);
            i = e;
        } else if b[i..].starts_with(b"/*") {
            let (mut d, mut j) = (0, i);
            while j < n {
                if b[j..].starts_with(b"/*") {
                    d += 1;
                    j += 2;
                } else if b[j..].starts_with(b"*/") {
                    d -= 1;
                    j += 2;
                } else {
                    j += 1;
                }
                if d == 0 {
                    break;
                }
            }
            blank(&mut c, i, j);
            i = j;
        } else if b[i] == b'r' && (i == 0 || !ident(b[i - 1]) || (b[i - 1] == b'b' && (i < 2 || !ident(b[i - 2])))) && {
            let h = b[i + 1..].iter().take_while(|&&x| x == b'#').count();
            b.get(i + 1 + h) == Some(&b'"')
        } {
            let h = b[i + 1..].iter().take_while(|&&x| x == b'#').count();
            let mut end = vec![b'"'];
            end.extend(std::iter::repeat(b'#').take(h));
            let s = i + 2 + h;
            let e = (s..n).find(|&k| b[k..].starts_with(&end)).map_or(n, |k| k + end.len());
            blank(&mut c, i, e);
            i = e;
        } else if b[i] == b'"' {
            let mut j = i + 1;
            while j < n && b[j] != b'"' {
                j += if b[j] == b'\\' { 2 } else { 1 };
            }
            blank(&mut c, i, j + 1);
            i = j + 1;
        } else if b[i] == b'\'' {
            if b.get(i + 1) == Some(&b'\\') {
                let e = (i + 3..n).find(|&k| b[k] == b'\'').map_or(n, |k| k + 1);
                blank(&mut c, i, e);
                i = e;
            } else if b.get(i + 2) == Some(&b'\'') {
                blank(&mut c, i, i + 3);
                i += 3;
            } else {
                i += 1; // a lifetime
            }
        } else {
            i += 1;
        }
    }
    // a raw identifier's `r#` is no part of the name (`x.r#abs()` is `x.abs()`): blanked, so the `.` before it counts
    for k in 0..n.saturating_sub(2) {
        if c[k] == b'r' && c[k + 1] == b'#' && (k == 0 || !ident(c[k - 1])) && (c[k + 2].is_ascii_alphabetic() || c[k + 2] == b'_') {
            c[k] = b' ';
            c[k + 1] = b' ';
        }
    }
    let code = String::from_utf8_lossy(&c).into_owned();
    let lines: Vec<&str> = src.lines().collect();
    let mut out = Vec::new();
    let hit = |out: &mut Vec<String>, s: usize| {
        let ln = code[..s].matches('\n').count();
        out.push(format!("line {}: {}", ln + 1, lines.get(ln).map_or("", |l| l.trim())));
    };
    let mut i = 0;
    while i < n {
        // a method or path pasted from a macro's variable (`$v.$m()`, `f32::$m(x)`): the name is not in the text
        if c[i] == b'$' && {
            let before = code[..i].trim_end();
            before.ends_with('.') || before.ends_with("::")
        } {
            hit(&mut out, i);
            i += 1;
            continue;
        }
        if !(c[i].is_ascii_alphabetic() || c[i] == b'_') || (i > 0 && ident(c[i - 1])) {
            i += 1;
            continue;
        }
        let s = i;
        while i < n && ident(c[i]) {
            i += 1;
        }
        let word = &code[s..i];
        let before = code[..s].trim_end();
        let path = before.ends_with('.') || before.ends_with("::");
        let ordered = ["sort", "select_nth_unstable", "max_by", "min_by"].iter().any(|p| word.starts_with(p)) || word == "total_cmp";
        if ["HashMap", "HashSet", "RandomState", "libm", "intrinsics"].contains(&word) || ((NAMES.contains(&word) || ordered) && path) {
            hit(&mut out, s);
        }
    }
    out
}

/// invariant 6: no such call in any file of floor/ that is not a test file; a new file must join the list (the
/// directory is read and compared), so none goes unscanned
#[test]
fn no_forbidden_float_calls() {
    let scanned = [
        ("ccd.rs", include_str!("ccd.rs")),
        ("contact.rs", include_str!("contact.rs")),
        ("island.rs", include_str!("island.rs")),
        ("manifold_poly.rs", include_str!("manifold_poly.rs")),
        ("math.rs", include_str!("math.rs")),
        ("mod.rs", include_str!("mod.rs")),
        ("overflow.rs", include_str!("overflow.rs")),
        ("joint.rs", include_str!("joint.rs")),
        ("prismatic.rs", include_str!("prismatic.rs")),
        ("peek.rs", include_str!("peek.rs")),
        ("polygon.rs", include_str!("polygon.rs")),
        ("ray.rs", include_str!("ray.rs")),
        ("snap.rs", include_str!("snap.rs")),
        ("solve.rs", include_str!("solve.rs")),
        ("solve2.rs", include_str!("solve2.rs")),
        ("step.rs", include_str!("step.rs")),
        ("tree.rs", include_str!("tree.rs")),
        ("toi.rs", include_str!("toi.rs")),
    ];
    // (compiled only under cfg(test), mod.rs)
    let test_files = ["fix_tests.rs", "island_tests.rs", "joint_tests.rs", "m4_tests.rs", "m4_review_tests.rs", "overflow_tests.rs", "m2_probes.rs", "poly_tests.rs", "ray_tests.rs", "snap_tests.rs", "stop_tests.rs", "tests.rs", "toi_tests.rs", "weld_tests.rs"];
    let dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../src/floor");
    let mut on_disk: Vec<String> = std::fs::read_dir(&dir)
        .unwrap_or_else(|e| panic!("{}: {e}", dir.display()))
        .filter_map(|e| e.ok()?.file_name().into_string().ok())
        .filter(|n| n.ends_with(".rs"))
        .collect();
    on_disk.sort();
    let mut listed: Vec<String> = scanned.iter().map(|x| x.0).chain(test_files).map(String::from).collect();
    listed.sort();
    assert_eq!(on_disk, listed, "a file in floor/ is neither scanned nor a test file");
    for (name, src) in scanned {
        let hits = forbidden_calls(src);
        assert!(hits.is_empty(), "floor/{name}: {hits:?}");
    }
    assert!(forbidden_calls("let m = if a < b { a } else { b }; let n = min_f(a, b); let r = x.sqrt();").is_empty(), "allowed example");
    assert!(forbidden_calls("// x.abs() f32::mul_add\n/* y.min(z) /* nested */ v.map(f32::abs) */\nlet s = \"x.abs()\"; let t = r#\"f32::sin\"#; let l: &'a f32 = &q; let c = '.';").is_empty(), "comments, strings, chars and lifetimes are not code");
    assert_eq!(forbidden_calls("let a = f32::abs(x);").len(), 1, "forbidden example");
}

#[test]
fn float_scan_catches_the_five_dodges() {
    let dodges = [
        ("a path used as a value", "let v = w.map(f32::abs);"),
        ("a method bound to a name", "let f = f32::mul_add; let y = f(a, b, c);"),
        ("a // inside a string", "let s = \"//\"; let y = x.abs();"),
        ("the call split over lines", "let y = x.\n    abs();"),
        ("calls once off the list: powf", "let y = x.powf(2.0);"),
        ("calls once off the list: exp", "let y = x.exp();"),
        ("calls once off the list: sinh", "let y = f32::sinh(x);"),
        ("calls once off the list: libm fmaf", "let y = libm::fmaf(a, b, c);"),
        ("calls once off the list: libm sinf", "use libm::sinf; let y = sinf(x);"),
        ("a turbofish path", "let y = <f32>::max(a, b);"),
        ("a sort as a value", "let f = <[f32]>::sort_by;"),
        ("a raw identifier", "let y = x.r#abs();"),
        ("a method name pasted by a macro", "macro_rules! call { ($v:expr, $m:ident) => { $v.$m() }; } let z = call!(x, abs);"),
        ("a path pasted by a macro", "macro_rules! call { ($v:expr, $m:ident) => { f32::$m($v) }; } let z = call!(x, abs);"),
        ("a max by total order (signed zero ranks differ from b2MaxFloat)", "let m = v.into_iter().max_by(f32::total_cmp);"),
        ("a min by a key", "let m = v.iter().min_by_key(|x| x.0);"),
        ("a HashSet (iteration order per process)", "let s: std::collections::HashSet<i32> = HashSet::new();"),
        ("a partial sort not named sort*", "v.select_nth_unstable_by(1, f32::total_cmp);"),
    ];
    for (what, src) in dodges {
        assert!(!forbidden_calls(src).is_empty(), "{what}: not caught: {src}");
    }
}

pub(super) const DUEL_MAP: &[&str] = &[
    "                                   ",
    "                                   ",
    "           3###########1           ",
    "         3#7.\u00b1\u00b1........9#1         ",
    "        37..\u00b1............91        ",
    "      3#7..\u00b1..............9#1      ",
    "     37...\u00b1\u00b1................91     ",
    "     #...o\u00b1.....))))B........#     ",
    "    37....\u00b1....)).))).....@..91    ",
    "   37....\u00b1\u00b1....)3#1)).........91   ",
    "   #.....\u00b1\u00b1....)# #))..........#   ",
    "  37..%........)9#7))..........91  ",
    "  #.......#.....))))............#  ",
    "  #.......#1..........*.........#  ",
    "  #.......9#1...................#  ",
    "  #..x.....9##1.....o.......o...#  ",
    "  #.........9#7.................#  ",
    "  #...........\u00b1\u00b1ggg\u00b1\u00b1...........#  ",
    "  #.................3#1.........#  ",
    "  #...o.......o.....9##1.....x..#  ",
    "  #...................9#1.......#  ",
    "  #.........*..........9#.......#  ",
    "  #............((((.....#.......#  ",
    "  91..........((3#1(........%..37  ",
    "   #..........((# #(....\u00b1\u00b1.....#   ",
    "   91.........((9#7(....\u00b1\u00b1....37   ",
    "    91..@.....(((.((....\u00b1....37    ",
    "     #........R((((.....\u00b1o...#     ",
    "     91................\u00b1\u00b1...37     ",
    "      9#1..............\u00b1..3#7      ",
    "        91............\u00b1..37        ",
    "         9#1........\u00b1\u00b1.3#7         ",
    "           9###########7           ",
    "                                   ",
    "                                   ",
];
/// arrows-ctf's tiles as its frozen game's setup has them
pub(super) const ARROWS_MAP: &[&str] = &[
    "####################################",
    "#r....%.....%......%.....%......b.b#",
    "#..%......*.....%.....*.......%....#",
    "#R...o.......##..%.##.......o....B.#",
    "#..%....%....#...%..#....%....%....#",
    "#r....=......%..o...%......=.....b.#",
    "#...%....%......##......%....%.....#",
    "#.......*....%........%....*.......#",
    "#r..%......%....%..%....%......%.b.#",
    "#....%..o.....%......%.....o..%....#",
    "#..%.....%..*....%%....*..%.....%..#",
    "#r...%......%..........%......%..b.#",
    "#.......%.......%..%.......%.......#",
    "#..%..o....%..##....##..%....o..%..#",
    "#r....%..*.........%.....*....%..b.#",
    "####################################",
];

// ------------------------------------------------------------------ M1b: one ball against walls (contacts)

/// a world as the room makes it for these two games (room.rs 5384-5394 with their options: hertz 60, damping ratio
/// 40, push 7.5, restitution threshold 2.5, max speed 300, sleep on, continuous off, flags 7, wall damping ratio 1)
pub(super) unsafe fn room_world() -> i32 {
    tb2::tb_set_length_units(2.5);
    let w = tb2::tb_world_create(0.0, 0.0, 60.0, 40.0, 7.5, 2.5, 300.0, 1, 0);
    assert!(w >= 0);
    tb2::tb_world_set_flags(w, 7);
    tb2::tb_world_set_rigid_damping(w, 1.0);
    w
}
/// the ball as the room makes it (radius 0.475, friction 0.5, restitution 0.2, damping 0.504, a fast shape)
pub(super) unsafe fn ball(w: i32, x: f32, y: f32) -> i32 {
    let h = tb2::tb_body_create(w, 2, x, y, 0.0, 0.504_201_7, 0.504_201_7, 1.0, 0);
    assert!(h >= 0);
    tb2::tb_def(1.0, 0.5, 0.2, 1, -1, 0, 0);
    let s = tb2::tb_shape_circle(h, 0.0, 0.0, 0.475);
    assert!(s >= 0);
    tb2::tb_shape_set_fast(s, 1);
    h
}
/// a map's walls as the room builds them (room.rs 5395-5430: traced loops, a capsule of the skin per edge); answers
/// the ball's start: the first open cell whose 3 x 3 neighbourhood is open
pub(super) unsafe fn map_walls(w: i32, tiles: &[&str]) -> (f32, f32) {
    let grid: Vec<Vec<char>> = tiles.iter().map(|r| r.chars().collect()).collect();
    let (gw, gh) = (grid[0].len() as i32, grid.len() as i32);
    let loops: Vec<Vec<(f64, f64)>> = crate::mapgrid::trace_walls(&grid, gw, gh).into_iter().map(|lp| lp.into_iter().map(|p| (p.0 as f64, p.1 as f64)).collect()).collect();
    let (calls, _) = crate::world::wall_calls_f(w as f64, 0.0, &loops, 0.5, 0.2);
    let mut body = -1;
    let mut made = 0;
    for c in &calls {
        let a = &c.a;
        match c.name {
            "tb_body_create" => body = tb2::tb_body_create(w, 0, 0.0, 0.0, 0.0, 0.0, 0.0, 1.0, 1),
            "tb_def" => tb2::tb_def(a[0] as f32, a[1] as f32, a[2] as f32, a[3] as i32, a[4] as i32, a[5] as i32, a[6] as i32),
            "tb_shape_capsule" => {
                if tb2::tb_shape_capsule(body, a[1] as f32, a[2] as f32, a[3] as f32, a[4] as f32, a[5] as f32) >= 0 {
                    made += 1;
                }
            }
            n => panic!("wall call {n}"),
        }
    }
    assert!(made > 20, "walls made {made}");
    for y in 1..gh - 1 {
        for x in 1..gw - 1 {
            if (-1..=1).all(|dy| (-1..=1).all(|dx| grid[(y + dy) as usize][(x + dx) as usize] == '.')) {
                return (x as f32 + 0.5, y as f32 + 0.5);
            }
        }
    }
    panic!("no open cell")
}
/// a walled box 12 x 8 (three capsule sides of the skin, one segment side) with a block in it of four capsules (four
/// convex corners where two capsules meet) and a segment wedge
unsafe fn box_walls(w: i32, r: f32) -> i32 {
    let b = tb2::tb_body_create(w, 0, 0.0, 0.0, 0.0, 0.0, 0.0, 1.0, 1);
    tb2::tb_def(1.0, 0.5, 0.2, 1, -1, 0, 0);
    for (x1, y1, x2, y2) in [(0.0, 0.0, 12.0, 0.0), (12.0, 0.0, 12.0, 8.0), (0.0, 8.0, 0.0, 0.0), (5.0, 3.0, 7.0, 3.0), (7.0, 3.0, 7.0, 5.0), (7.0, 5.0, 5.0, 5.0), (5.0, 5.0, 5.0, 3.0)] {
        assert!(tb2::tb_shape_capsule(b, x1, y1, x2, y2, r) >= 0);
    }
    assert!(tb2::tb_shape_segment(b, 12.0, 8.0, 0.0, 8.0) >= 0);
    assert!(tb2::tb_shape_segment(b, 9.0, 6.5, 10.0, 7.5) >= 0);
    assert!(tb2::tb_shape_segment(b, 10.0, 7.5, 11.0, 6.5) >= 0);
    b
}
/// one tick of seeded calls on the ball: forces most ticks, now and then an impulse, a new velocity (some fast enough
/// for a hit above the restitution threshold) or a spin
unsafe fn ball_tick(r: &mut Rng, w: i32, h: i32) {
    match r.below(16) {
        0..=7 => tb2::tb_body_apply_force_center(h, r.range(-40.0, 40.0), r.range(-40.0, 40.0), 1),
        8 => tb2::tb_body_apply_force(h, r.range(-40.0, 40.0), r.range(-40.0, 40.0), r.range(-30.0, 30.0), r.range(-30.0, 30.0), 1),
        9 => tb2::tb_body_apply_impulse(h, r.range(-3.0, 3.0), r.range(-3.0, 3.0), r.range(-30.0, 30.0), r.range(-30.0, 30.0), 1),
        10 if r.below(8) == 0 => tb2::tb_body_set_velocity(h, r.range(-14.0, 14.0), r.range(-14.0, 14.0)),
        11 if r.below(8) == 0 => tb2::tb_body_set_angular_velocity(h, r.range(-20.0, 20.0)),
        _ => {}
    }
    tb2::tb_world_step(w, 1.0 / 60.0, 4);
}
fn no_diff(what: &str, step: u32) {
    assert_eq!(tb2::tee_first_diff(), None, "{what}: a difference by step {step}: {}", tb2::tee_report());
}
/// the tee's counters for the run so far: (contacts compared, the report)
fn contacts_compared() -> (u64, String) {
    let rep = tb2::tee_report();
    let n = rep.split("contacts-compared ").nth(1).and_then(|s| s.split(' ').next()).and_then(|s| s.parse().ok()).unwrap_or(0);
    (n, rep)
}
fn touching(h: i32) -> usize {
    let mut out = [0.0f32; 13 * 16];
    unsafe { tb2::tb_body_contacts(h, out.as_mut_ptr(), 16) as usize }
}

/// (a) the walled box: scripted cases first (head-on below and above the restitution threshold, a graze, 1,000 ticks
/// at rest against a wall, squeezed into a corner, a convex corner of the block), then seeded forces to 20,000 steps:
/// 0 differing fields every step, contacts included
#[test]
fn ball_in_walled_box_bit_identical() {
    unsafe {
        let w = room_world();
        box_walls(w, 0.01);
        let h = ball(w, 3.0, 4.0);
        let mut step = 0u32;
        let mut run = |n: u32, what: &str, f: &mut dyn FnMut()| {
            for _ in 0..n {
                f();
                tb2::tb_world_step(w, 1.0 / 60.0, 4);
                step += 1;
                no_diff(what, step);
            }
        };
        let mut hits = Vec::new();
        // head-on into the left wall below the threshold (1.5 < 2.5), then above it (12)
        for (what, v) in [("head-on slow", -1.5f32), ("head-on fast", -12.0)] {
            tb2::tb_body_set_transform(h, 1.5, 4.0, 0.0);
            tb2::tb_body_set_velocity(h, v, 0.0);
            tb2::tb_body_set_angular_velocity(h, 0.0);
            let mut t = 0;
            run(90, what, &mut || t = t.max(touching(h)));
            hits.push((what, t));
        }
        // a graze: along the floor just inside the speculative margin
        tb2::tb_body_set_transform(h, 1.0, 0.475 + 0.01 + 0.02, 0.0);
        tb2::tb_body_set_velocity(h, 6.0, 0.0);
        let mut t = 0;
        run(60, "graze", &mut || t = t.max(touching(h)));
        hits.push(("graze", t));
        // at rest on the floor, pressed down, 1,000 ticks
        tb2::tb_body_set_transform(h, 2.0, 0.6, 0.0);
        tb2::tb_body_set_velocity(h, 0.0, 0.0);
        let mut t = 0;
        run(1000, "at rest", &mut || {
            tb2::tb_body_apply_force_center(h, 0.0, -20.0, 1);
            t = t.max(touching(h));
        });
        hits.push(("at rest", t));
        // squeezed into the bottom right corner (capsule meets capsule)
        let mut t = 0;
        run(500, "corner squeeze", &mut || {
            tb2::tb_body_apply_force_center(h, 60.0, -60.0, 1);
            t = t.max(touching(h));
        });
        hits.push(("corner squeeze", t));
        // the block's convex corner at (5, 3), head on along the diagonal, then the wedge's apex from below
        for (what, x, y, vx, vy) in [("convex corner", 3.5f32, 1.5f32, 4.0f32, 4.0f32), ("wedge apex", 10.0, 5.0, 0.0, 5.0)] {
            tb2::tb_body_set_transform(h, x, y, 0.0);
            tb2::tb_body_set_velocity(h, vx, vy);
            let mut t = 0;
            run(90, what, &mut || t = t.max(touching(h)));
            hits.push((what, t));
        }
        println!("box cases, most touching contacts: {hits:?}");
        for (what, t) in &hits {
            assert!(*t > 0, "{what}: the ball touched nothing");
        }
        assert!(hits.iter().any(|(w, t)| *w == "corner squeeze" && *t >= 2), "{hits:?}");
        let mut r = Rng(0x5eed_b0c5_2026);
        tb2::tb_body_set_transform(h, 3.0, 4.0, 0.0);
        while step < 20_000 {
            ball_tick(&mut r, w, h);
            step += 1;
            no_diff("box random", step);
        }
        let (n, rep) = contacts_compared();
        println!("{rep}");
        assert!(n > 1000, "{rep}");
        assert!(rep.contains("differing-fields 0 differing-steps 0 resyncs 0"), "{rep}");
        assert!(!rep.contains("unimplemented"), "{rep}");
        tb2::tb_world_destroy(w);
    }
}
fn ball_in_map(name: &str, tiles: &[&str], seed: u64) {
    unsafe {
        let w = room_world();
        let (x, y) = map_walls(w, tiles);
        let h = ball(w, x, y);
        let mut r = Rng(seed);
        let mut touched = 0;
        for step in 1..=20_000u32 {
            ball_tick(&mut r, w, h);
            no_diff(name, step);
            touched += (touching(h) > 0) as u32;
        }
        let (n, rep) = contacts_compared();
        println!("{name}: ticks touching a wall {touched}; {rep}");
        assert!(touched > 500, "{name}: {touched}");
        assert!(n > 1000, "{rep}");
        assert!(!rep.contains("unimplemented"), "{rep}");
        tb2::tb_world_destroy(w);
    }
}
/// (a) the duel's map (Blast Off) and a second frozen game's (arrows-ctf), 20,000 steps each
#[test]
fn ball_in_duel_map_bit_identical() {
    ball_in_map("duel map", DUEL_MAP, 0x0d0e_1a11);
}
#[test]
fn ball_in_arrows_map_bit_identical() {
    ball_in_map("arrows map", ARROWS_MAP, 0xa770_5c7f);
}

/// (b) the planted contact faults (3: the manifold's separation without the speculative distance, 4: new pairs
/// created in the reverse of the sorted key order) are reported at the first step they change a value
fn planted_contact(k: u32) -> (u64, (i32, u64)) {
    unsafe {
        let w = room_world();
        // (walls of radius 0.1: with the room's skin of 0.01 and the ball's 0.475, fault 3's grouping gives the same
        // bits for every distance from 0.3 to 1, so a skin wall could not show it)
        box_walls(w, 0.1);
        let h = ball(w, 3.0, 4.0);
        tb2::tb_world_step(w, 1.0 / 60.0, 4);
        super::plant_fault(k);
        let mut r = Rng(0xfa17 + k as u64);
        let mut got = None;
        for _ in 0..3000 {
            // (set down in the bottom left corner, touching or nearly touching both walls: from far away the first
            // time, so both pairs are made and touch in the same step, and pair order shows at once)
            tb2::tb_body_set_transform(h, r.range(0.3, 0.9), r.range(0.3, 0.9), 0.0);
            tb2::tb_body_set_velocity(h, r.range(-1.0, 1.0), r.range(-1.0, 1.0));
            tb2::tb_world_step(w, 1.0 / 60.0, 4);
            if let Some(d) = tb2::tee_first_diff() {
                got = Some(d);
                break;
            }
        }
        let first = super::fault_first_step();
        super::plant_fault(0);
        println!("fault {k}: floor changed a value first at step {first}; tee first difference {got:?}; {}", tb2::tee_report());
        tb2::tb_world_destroy(w);
        (first, got.expect("the tee saw no difference"))
    }
}
#[test]
fn planted_fault_manifold_is_reported_at_its_first_step() {
    let (first, (_w, step)) = planted_contact(3);
    assert!(first > 0);
    assert_eq!(step, first);
}
#[test]
fn planted_fault_pair_order_is_reported_at_its_first_step() {
    let (first, (_w, step)) = planted_contact(4);
    assert!(first > 0);
    assert_eq!(step, first);
}

/// item 6: the floor's pair set against the engine's tree in a crowded scene: 200 static shapes (capsules and
/// segments, overlapping each other, some fat boxes never refreshed) and 1 ball that crosses them; the tee compares
/// every contact (pairs, order, manifold, impulses) each step
#[test]
fn crowded_pairs_match_the_tree() {
    unsafe {
        let w = room_world();
        let b = tb2::tb_body_create(w, 0, 0.0, 0.0, 0.0, 0.0, 0.0, 1.0, 1);
        tb2::tb_def(1.0, 0.5, 0.2, 1, -1, 0, 0);
        let mut r = Rng(0xc0de_2002);
        let mut shapes = Vec::new();
        for k in 0..200 {
            let (x, y) = (r.range(0.0, 20.0), r.range(0.0, 20.0));
            let (dx, dy) = (r.range(-1.5, 1.5), r.range(-1.5, 1.5));
            let s = if k % 3 == 0 { tb2::tb_shape_segment(b, x, y, x + dx + 0.1, y + dy) } else { tb2::tb_shape_capsule(b, x, y, x + dx + 0.1, y + dy, r.range(0.01, 0.3)) };
            assert!(s >= 0);
            shapes.push(s);
        }
        let h = ball(w, 10.0, 10.0);
        let mut most = 0;
        for step in 1..=5_000u32 {
            ball_tick(&mut r, w, h);
            // (pulled back to the middle when it strays; now and then a wall shape is made or removed mid-run)
            let mut o = [0.0f32; 6];
            tb2::tb_body_read(h, o.as_mut_ptr());
            if !(0.0..=20.0).contains(&o[0]) || !(0.0..=20.0).contains(&o[1]) {
                tb2::tb_body_set_transform(h, 10.0, 10.0, 0.0);
            }
            if step % 250 == 0 {
                let s = shapes.remove(r.below(shapes.len() as u64) as usize);
                tb2::tb_shape_destroy(s, 0);
                let (x, y) = (o[0] + 0.3, o[1]);
                let s = tb2::tb_shape_capsule(b, x, y - 1.0, x, y + 1.0, 0.05);
                shapes.push(s);
            }
            no_diff("crowded", step);
            most = most.max(touching(h));
        }
        let (n, rep) = contacts_compared();
        println!("crowded: most touching at once {most}; {rep}");
        assert!(most >= 3, "{most}");
        assert!(n > 1000, "{rep}");
        assert!(!rep.contains("unimplemented"), "{rep}");
        tb2::tb_world_destroy(w);
    }
}

// ------------------------------------------------------------------ M1c: balls against balls

/// the room's pre-solve hook stands in as a gate: from the pair and the manifold it was given (scratch 0-8), it
/// disables some contacts (a gate, a team), overrides friction, restitution or tangent speed, marks some rigid, some
/// cold, some keep their speculative points; under the tee, A's calls are recorded and B's replayed and compared
struct Gate;
impl tb2::Hooks for Gate {
    fn presolve(&mut self, _w: i32, a: i32, b: i32) -> i32 {
        let s = tb2::scratch();
        let k = (s[5].to_bits() ^ s[3].to_bits() ^ (a as u32).wrapping_mul(0x9e37_79b9) ^ b as u32) % 11;
        match k {
            0 => 0,
            1 => {
                s[9] = 0.05;
                tb2::PS_ENABLE | tb2::PS_FRICTION
            }
            2 => {
                s[10] = 0.95;
                tb2::PS_ENABLE | tb2::PS_RESTITUTION
            }
            3 => tb2::PS_ENABLE | tb2::PS_RIGID,
            4 => tb2::PS_ENABLE | tb2::PS_NO_WARM,
            5 => {
                s[11] = 0.5;
                tb2::PS_ENABLE | tb2::PS_TANGENT
            }
            6 => tb2::PS_ENABLE | tb2::PS_KEEP_SPEC,
            _ => tb2::PS_ENABLE,
        }
    }
    fn precont(&mut self, _: i32, _: i32, _: i32, _: f32, _: f32, _: f32, _: f32) -> bool {
        true
    }
    fn ray(&mut self, _: i32, _: f32, _: f32, _: f32, _: f32, fr: f32) -> f32 {
        fr
    }
    fn query(&mut self, _: i32) -> bool {
        true
    }
}
fn gate_on() {
    tb2::set_hooks(Box::leak(Box::new(Gate)) as *mut Gate as *mut dyn tb2::Hooks);
}

/// a round body's make: radius, density, friction, restitution, linear and angular damping, category
#[derive(Clone, Copy, Debug)]
struct Kind(&'static str, f64, f64, f64, f64, f32, f32, i32);
/// the player's ball (constants.ts ballRadius 0.475, ballFriction 0.5, ballRestitution 0.2, sameDamping(0.5);
/// room.rs 5145-5163: density 1, category 2), the rally puck (constants.ts puckRadius 0.975, puckDensity 2,
/// puckFriction 0.5, puckRestitution 0.6, puckDamping sameDamping(0.5); rally.rs 105-120: category 8) and the boost
/// ball (boostball.rs 26-30: radius 1.35, density 0.12, restitution 0.7, damping 0.22; category 0xC; friction the
/// map's puckFriction 0.5)
const PLAYER: Kind = Kind("player", 0.475, 1.0, 0.5, 0.2, 0.504_201_7, 0.504_201_7, 2);
const PUCK: Kind = Kind("puck", 0.975, 2.0, 0.5, 0.6, 0.504_201_7, 0.504_201_7, 8);
const BOOST: Kind = Kind("boost ball", 1.35, 0.12, 0.5, 0.7, 0.22, 0.504_201_7, 0xC);

/// a round body made as the room makes it (room.rs 5150-5163, rally.rs 110-120, boostball.rs 171-180: Planck's empty
/// mass, the circle's def with pre-solve on (flags 18), a fast shape, then the mass and inertia set)
unsafe fn round(w: i32, k: Kind, x: f32, y: f32) -> i32 {
    round_flags(w, k, x, y, 18)
}
/// (the planted fault tests make theirs without pre-solve, flags 16: the fault's shadow step runs the step twice,
/// and a hook called twice would be a difference of its own)
unsafe fn round_flags(w: i32, k: Kind, x: f32, y: f32, flags: i32) -> i32 {
    let r = k.1;
    let mass = k.2 * std::f64::consts::PI * r * r;
    let inertia = mass * (0.5 * r * r + 0.0);
    let h = tb2::tb_body_create(w, 2, x, y, 0.0, k.5, k.6, 1.0, 0);
    assert!(h >= 0);
    tb2::tb_body_set_mass(h, 1.0, 0.0, 0.0, 0.0);
    tb2::tb_def(k.2 as f32, k.3 as f32, k.4 as f32, k.7, 65535, 0, flags);
    let s = tb2::tb_shape_circle(h, 0.0, 0.0, r as f32);
    assert!(s >= 0);
    tb2::tb_shape_set_fast(s, 1);
    tb2::tb_body_set_mass(h, mass as f32, 0.0, 0.0, inertia as f32);
    h
}
/// a pen 16 x 12 of skin capsules (one side a segment); its corners are the pockets
unsafe fn pen(w: i32) {
    let b = tb2::tb_body_create(w, 0, 0.0, 0.0, 0.0, 0.0, 0.0, 1.0, 1);
    tb2::tb_def(1.0, 0.5, 0.2, 1, -1, 0, 0);
    for (x1, y1, x2, y2) in [(0.0, 0.0, 16.0, 0.0), (16.0, 0.0, 16.0, 12.0), (0.0, 12.0, 0.0, 0.0)] {
        assert!(tb2::tb_shape_capsule(b, x1, y1, x2, y2, 0.01) >= 0);
    }
    assert!(tb2::tb_shape_segment(b, 16.0, 12.0, 0.0, 12.0) >= 0);
}
fn pos(h: i32) -> (f32, f32) {
    let mut o = [0.0f32; 6];
    unsafe { tb2::tb_body_read(h, o.as_mut_ptr()) };
    (o[0], o[1])
}
fn near(a: (i32, Kind), b: (i32, Kind)) -> bool {
    let (p, q) = (pos(a.0), pos(b.0));
    let d = ((p.0 - q.0) as f64).hypot((p.1 - q.1) as f64);
    d <= a.1 .1 + b.1 .1 + 0.02
}
/// seeded calls on several bodies, then the step
unsafe fn many_tick(r: &mut Rng, w: i32, hs: &[i32], pull: Option<(f32, f32)>) {
    for &h in hs {
        match r.below(16) {
            0..=8 => {
                let (fx, fy) = match pull {
                    Some((x, y)) => {
                        let p = pos(h);
                        (8.0 * (x - p.0) + r.range(-20.0, 20.0), 8.0 * (y - p.1) + r.range(-20.0, 20.0))
                    }
                    None => (r.range(-40.0, 40.0), r.range(-40.0, 40.0)),
                };
                tb2::tb_body_apply_force_center(h, fx, fy, 1)
            }
            9 => tb2::tb_body_apply_force(h, r.range(-40.0, 40.0), r.range(-40.0, 40.0), r.range(-30.0, 30.0), r.range(-30.0, 30.0), 1),
            10 => tb2::tb_body_apply_impulse(h, r.range(-3.0, 3.0), r.range(-3.0, 3.0), r.range(-30.0, 30.0), r.range(-30.0, 30.0), 1),
            11 if r.below(8) == 0 => tb2::tb_body_set_velocity(h, r.range(-14.0, 14.0), r.range(-14.0, 14.0)),
            12 if r.below(8) == 0 => tb2::tb_body_set_angular_velocity(h, r.range(-20.0, 20.0)),
            _ => {}
        }
    }
    tb2::tb_world_step(w, 1.0 / 60.0, 4);
}
fn summary_clean(what: &str) -> String {
    let (n, rep) = contacts_compared();
    println!("{what}: {rep}");
    assert!(n > 1000, "{what}: {rep}");
    assert!(rep.contains("differing-fields 0 differing-steps 0 resyncs 0"), "{what}: {rep}");
    assert!(!rep.contains("unimplemented"), "{what}: {rep}");
    rep
}

/// (a) two bodies in a pen pushed at each other: eight directions head-on below (1) and above (12) the restitution
/// threshold, glancing, one at rest; exactly at the threshold (the closing speed 2.5 and an ulp either side) and a
/// velocity component of -0; one hitting a wall and the other in the same tick; then seeded forces to 20,000 steps
unsafe fn two_bodies(ka: Kind, kb: Kind, seed: u64) {
    gate_on();
    let w = room_world();
    pen(w);
    let (a, b) = (round(w, ka, 4.0, 6.0), round(w, kb, 12.0, 6.0));
    let (ra, rb) = (ka.1 as f32, kb.1 as f32);
    let mut step = 0u32;
    let mut met = Vec::new();
    let run = |n: u32, what: String, step: &mut u32| {
        let mut hit = false;
        for _ in 0..n {
            tb2::tb_world_step(w, 1.0 / 60.0, 4);
            *step += 1;
            no_diff(&what, *step);
            hit |= near((a, ka), (b, kb));
        }
        hit
    };
    let place = |pa: (f32, f32), va: (f32, f32), pb: (f32, f32), vb: (f32, f32)| {
        tb2::tb_body_set_transform(a, pa.0, pa.1, 0.0);
        tb2::tb_body_set_transform(b, pb.0, pb.1, 0.0);
        tb2::tb_body_set_velocity(a, va.0, va.1);
        tb2::tb_body_set_velocity(b, vb.0, vb.1);
        tb2::tb_body_set_angular_velocity(a, 0.0);
        tb2::tb_body_set_angular_velocity(b, 0.0);
    };
    let c = (8.0f32, 6.0f32);
    for k in 0..8 {
        let ang = k as f32 * std::f32::consts::FRAC_PI_4;
        let (ux, uy) = (ang.cos(), ang.sin());
        for (style, speed) in [("head-on slow", 1.0f32), ("head-on fast", 12.0), ("glancing", 6.0), ("one at rest", 9.0)] {
            let off = if style == "glancing" { 0.6 * (ra + rb) } else { 0.0 };
            let gap = 0.4;
            let pa = (c.0 - ux * (ra + gap) - uy * off, c.1 - uy * (ra + gap) + ux * off);
            let pb = (c.0 + ux * (rb + gap), c.1 + uy * (rb + gap));
            let vb = if style == "one at rest" { (0.0, 0.0) } else { (-ux * speed, -uy * speed) };
            place(pa, (ux * speed, uy * speed), pb, vb);
            let what = format!("{} vs {} dir {k} {style}", ka.0, kb.0);
            let hit = run(45, what.clone(), &mut step);
            met.push((what, hit));
        }
    }
    // exactly at the threshold: overlapping along x at a distance that is a power of two (so the normal is exactly
    // (1, 0)), closing at 2.5 after the step's damping (b2_tbIntegrate runs before the solver reads the velocities):
    // the start speed is searched ulp by ulp from 1.25 (1 + h d) until a restitution block meets -2.5 exactly
    let d = if ra + rb > 1.0 { 1.0f32 } else { 0.5 };
    let at = || super::solve::AT_THRESHOLD.load(std::sync::atomic::Ordering::Relaxed);
    let base = 1.25f32 * (1.0 + (1.0 / 60.0) * ka.5);
    let vb0 = 1.25f32 * (1.0 + (1.0 / 60.0) * kb.5);
    let mut exact = None;
    for t in 0..400i32 {
        let ulps = if t % 2 == 0 { t / 2 } else { -(t + 1) / 2 };
        let v = f32::from_bits((base.to_bits() as i32 + ulps) as u32);
        let before = at();
        place((c.0 - d * 0.5, c.1), (v, 0.0), (c.0 + d * 0.5, c.1), (-vb0, 0.0));
        let what = format!("{} vs {} at the threshold, start {v:e}", ka.0, kb.0);
        let hit = run(3, what.clone(), &mut step);
        if at() > before {
            exact = Some(v);
            met.push((what, hit));
            break;
        }
    }
    // (then an ulp either side of it, and well below and above)
    let v0 = exact.unwrap_or(base);
    for v in [f32::from_bits(v0.to_bits() - 1), f32::from_bits(v0.to_bits() + 1), 0.5 * v0, 2.0 * v0] {
        place((c.0 - d * 0.5, c.1), (v, 0.0), (c.0 + d * 0.5, c.1), (-vb0 * (v / v0), 0.0));
        let what = format!("{} vs {} near the threshold, start {v:e}", ka.0, kb.0);
        let hit = run(30, what.clone(), &mut step);
        met.push((what, hit));
    }
    println!("{} vs {}: exactly at the threshold with start speed {exact:?}", ka.0, kb.0);
    assert!(exact.is_some(), "the threshold was never met exactly");
    // a velocity component of -0: head-on along y with x exactly -0 and +0
    place((c.0, c.1 - ra - 0.3), (-0.0, 5.0), (c.0, c.1 + rb + 0.3), (0.0, -5.0));
    let hit = run(40, "negative zero".into(), &mut step);
    met.push(("negative zero".into(), hit));
    // a wall and the other body in the same tick: a against the left wall, b right behind it, both moving left
    place((ra + 0.01 + 0.02, c.1), (-6.0, 0.0), (ra + 0.01 + 0.02 + ra + rb + 0.02, c.1), (-9.0, 0.0));
    let hit = run(40, "wall and body in one tick".into(), &mut step);
    met.push(("wall and body in one tick".into(), hit));
    let missed: Vec<_> = met.iter().filter(|m| !m.1).map(|m| m.0.clone()).collect();
    println!("{} vs {}: {} cases, missed {missed:?}; at-threshold points {}", ka.0, kb.0, met.len(), super::solve::AT_THRESHOLD.load(std::sync::atomic::Ordering::Relaxed));
    assert!(missed.is_empty(), "{missed:?}");
    let mut r = Rng(seed);
    place((5.0, 6.0), (0.0, 0.0), (11.0, 6.0), (0.0, 0.0));
    let mut touched = 0;
    while step < 20_000 {
        // (pulled toward each other now and then, so they meet often)
        // (each pulled toward the other two periods in three, so they meet and stay together often)
        if (step / 300) % 3 != 0 {
            let (p, q) = (pos(a), pos(b));
            tb2::tb_body_apply_force_center(a, 6.0 * (q.0 - p.0), 6.0 * (q.1 - p.1), 1);
            tb2::tb_body_apply_force_center(b, 6.0 * (p.0 - q.0), 6.0 * (p.1 - q.1), 1);
        }
        many_tick(&mut r, w, &[a, b], None);
        step += 1;
        no_diff("random", step);
        touched += near((a, ka), (b, kb)) as u32;
    }
    println!("{} vs {}: ticks touching each other {touched}", ka.0, kb.0);
    assert!(touched > 500, "{touched}");
    summary_clean(&format!("{} vs {}", ka.0, kb.0));
    tb2::tb_world_destroy(w);
}
#[test]
fn two_players_bit_identical() {
    unsafe { two_bodies(PLAYER, PLAYER, 0x2b0a_115a) }
}
#[test]
fn player_and_puck_bit_identical() {
    unsafe { two_bodies(PLAYER, PUCK, 0x2b0a_115b) }
}
#[test]
fn player_and_boost_ball_bit_identical() {
    unsafe { two_bodies(BOOST, PLAYER, 0x2b0a_115c) }
}

/// (a) chains through shared bodies: n players in a line on the floor of the pen and in a tight cluster pressed into
/// its bottom left pocket, then seeded forces pulling them to the pocket, 20,000 steps
unsafe fn chain(n: usize, cluster: bool, seed: u64) {
    gate_on();
    let w = room_world();
    pen(w);
    let r0 = PLAYER.1 as f32;
    let hs: Vec<i32> = (0..n)
        .map(|i| {
            let (x, y) = if cluster { (r0 + 0.02 + (i % 2) as f32 * 0.9, r0 + 0.02 + (i / 2) as f32 * 0.9) } else { (r0 + 0.02 + i as f32 * 0.96, r0 + 0.02) };
            round(w, PLAYER, x, y)
        })
        .collect();
    let pocket = (0.0f32, 0.0f32);
    let mut r = Rng(seed);
    let mut most = 0;
    for step in 1..=20_000u32 {
        // (the first 2,000 ticks all pressed into the pocket, then pulled there half the time)
        let pull = if step <= 2000 || (step / 400) % 2 == 0 { Some(pocket) } else { None };
        many_tick(&mut r, w, &hs, pull);
        no_diff(if cluster { "cluster" } else { "line" }, step);
        let pairs = (0..n).flat_map(|i| (i + 1..n).map(move |j| (i, j))).filter(|&(i, j)| near((hs[i], PLAYER), (hs[j], PLAYER))).count();
        most = most.max(pairs);
    }
    println!("{n} players {}: most ball pairs touching at once {most}", if cluster { "cluster" } else { "line" });
    assert!(most >= n - 1, "{most}");
    summary_clean(&format!("{n} players"));
    tb2::tb_world_destroy(w);
}
#[test]
fn three_in_a_line_bit_identical() {
    unsafe { chain(3, false, 0x3333) }
}
#[test]
fn four_in_a_line_bit_identical() {
    unsafe { chain(4, false, 0x4444) }
}
#[test]
fn four_in_a_pocket_bit_identical() {
    unsafe { chain(4, true, 0x4c4c) }
}

/// (a) 8 players on the duel's map (Blast Off) with seeded forces, pulled to its middle now and then, 20,000 steps
#[test]
fn eight_players_on_the_duel_map_bit_identical() {
    unsafe {
        gate_on();
        let w = room_world();
        let _ = map_walls(w, DUEL_MAP);
        let grid: Vec<Vec<char>> = DUEL_MAP.iter().map(|r| r.chars().collect()).collect();
        let (gw, gh) = (grid[0].len(), grid.len());
        let mut spots: Vec<(f32, f32)> = Vec::new();
        for y in 1..gh - 1 {
            for x in 1..gw - 1 {
                let open = (0..3).all(|dy| (0..3).all(|dx| grid[y + dy - 1][x + dx - 1] == '.'));
                let p = (x as f32 + 0.5, y as f32 + 0.5);
                if open && spots.iter().all(|q| (q.0 - p.0).abs() + (q.1 - p.1).abs() >= 2.0) && spots.len() < 8 {
                    spots.push(p);
                }
            }
        }
        assert_eq!(spots.len(), 8);
        let hs: Vec<i32> = spots.iter().map(|p| round(w, PLAYER, p.0, p.1)).collect();
        let mid = (gw as f32 * 0.5, gh as f32 * 0.5);
        let mut r = Rng(0x8888_d0e1);
        let mut touched = 0;
        for step in 1..=20_000u32 {
            let pull = if (step / 500) % 2 == 0 { Some(mid) } else { None };
            many_tick(&mut r, w, &hs, pull);
            no_diff("8 players", step);
            touched += (0..8).flat_map(|i| (i + 1..8).map(move |j| (i, j))).any(|(i, j)| near((hs[i], PLAYER), (hs[j], PLAYER))) as u32;
        }
        println!("8 players on the duel map: ticks with two touching {touched}");
        assert!(touched > 500, "{touched}");
        summary_clean("8 players");
        tb2::tb_world_destroy(w);
    }
}

/// (b) planted faults 5 (the circle-circle manifold's radii summed first) and 6 (every dynamic pair in colour 0):
/// players set down touching or nearly in a line on the floor, each tick anew, until the tee sees a difference
fn planted_balls(k: u32, n: usize) -> (u64, (i32, u64)) {
    unsafe {
        gate_on();
        let w = room_world();
        pen(w);
        let hs: Vec<i32> = (0..n).map(|i| round_flags(w, PLAYER, 2.0 + i as f32, 3.0, 16)).collect();
        tb2::tb_world_step(w, 1.0 / 60.0, 4);
        super::plant_fault(k);
        let mut r = Rng(0xba11 + k as u64);
        let mut got = None;
        for _ in 0..3000 {
            let mut x = 3.0;
            for &h in &hs {
                tb2::tb_body_set_transform(h, x, 3.0 + r.range(-0.3, 0.3), 0.0);
                tb2::tb_body_set_velocity(h, r.range(-2.0, 2.0), r.range(-2.0, 2.0));
                x += r.range(0.8, 1.0);
            }
            tb2::tb_world_step(w, 1.0 / 60.0, 4);
            if let Some(d) = tb2::tee_first_diff() {
                got = Some(d);
                break;
            }
        }
        let first = super::fault_first_step();
        super::plant_fault(0);
        println!("fault {k}: floor changed a value first at step {first}; tee first difference {got:?}; {}", tb2::tee_report());
        tb2::tb_world_destroy(w);
        (first, got.expect("the tee saw no difference"))
    }
}
#[test]
fn planted_fault_circle_manifold_is_reported_at_its_first_step() {
    let (first, (_w, step)) = planted_balls(5, 2);
    assert!(first > 0);
    assert_eq!(step, first);
}
#[test]
fn planted_fault_colour_is_reported_at_its_first_step() {
    let (first, (_w, step)) = planted_balls(6, 4);
    assert!(step > 0 && (first == 0 || step <= first), "reported at {step}, bits first changed at {first}");
    assert!(tb2::tee_report().contains("contact.graph="), "{}", tb2::tee_report());
}
