//! `tb-rooms replay <trace.bin>`: runs a recorded room's physics calls (tools/trace-record.ts) on the native build
//! and checks every answer, callback and body read back against the wasm's, bit for bit. Prints the first difference.
use crate::tb2::{self, Hooks};
use std::time::Instant;

struct R<'a> {
    b: &'a [u8],
    o: usize,
}
impl<'a> R<'a> {
    fn u8(&mut self) -> u8 {
        let v = self.b[self.o];
        self.o += 1;
        v
    }
    fn u32(&mut self) -> u32 {
        let v = u32::from_le_bytes(self.b[self.o..self.o + 4].try_into().unwrap());
        self.o += 4;
        v
    }
    fn i32(&mut self) -> i32 {
        self.u32() as i32
    }
    fn f32(&mut self) -> f32 {
        f32::from_bits(self.u32())
    }
    fn f64(&mut self) -> f64 {
        let v = f64::from_le_bytes(self.b[self.o..self.o + 8].try_into().unwrap());
        self.o += 8;
        v
    }
    fn blob(&mut self) -> &'a [u8] {
        let n = self.u32() as usize;
        let s = &self.b[self.o..self.o + n];
        self.o += n;
        s
    }
}

struct Rep<'a> {
    r: R<'a>,
    tick: u32,
    call: u64,
    diffs: u64,
    first: Option<String>,
    cbs: u64,
}
impl<'a> Rep<'a> {
    fn diff(&mut self, what: String) {
        self.diffs += 1;
        if self.first.is_none() {
            self.first = Some(format!("tick {} call {}: {}", self.tick, self.call, what));
        }
    }
}
fn bits_eq(a: f32, b: f32) -> bool {
    a.to_bits() == b.to_bits()
}

impl<'a> Hooks for Rep<'a> {
    fn presolve(&mut self, w: i32, a: i32, b: i32) -> i32 {
        self.cbs += 1;
        let k = self.r.u8();
        if k != 2 {
            self.diff(format!("presolve({w},{a},{b}) where the trace has event {k}"));
            panic!("{}", self.first.clone().unwrap());
        }
        let (tw, ta, tb_) = (self.r.i32(), self.r.i32(), self.r.i32());
        let n = self.r.u8() as usize;
        let s = tb2::scratch();
        if (tw, ta, tb_) != (w, a, b) {
            self.diff(format!("presolve pair ({w},{a},{b}) vs wasm ({tw},{ta},{tb_})"));
        }
        for i in 0..3 + 3 * n {
            let v = self.r.f32();
            if !bits_eq(v, s[i]) {
                self.diff(format!("presolve({a},{b}) manifold[{i}] {} vs wasm {}", s[i], v));
            }
        }
        let ret = self.r.i32();
        s[9] = self.r.f32();
        s[10] = self.r.f32();
        s[11] = self.r.f32();
        // (PS_NORMAL: the normal, point and separation the pre-solve hands tb2.c)
        if ret & 128 != 0 {
            for i in 12..=16 {
                s[i] = self.r.f32();
            }
        }
        if std::env::var("SHOW_PS").ok().and_then(|v| v.parse::<u32>().ok()) == Some(self.tick) {
            warn_line!("ps {a} {b} n {n} ret {ret} s9-11 {} {} {} s12-16 {:?}", s[9], s[10], s[11], if ret & 128 != 0 { s[12..17].to_vec() } else { vec![] });
        }
        ret
    }
    fn precont(&mut self, w: i32, a: i32, b: i32, px: f32, py: f32, nx: f32, ny: f32) -> bool {
        self.cbs += 1;
        let k = self.r.u8();
        assert_eq!(k, 3, "tick {}: precont where the trace has event {k}", self.tick);
        let t = (self.r.i32(), self.r.i32(), self.r.i32());
        let v = [self.r.f32(), self.r.f32(), self.r.f32(), self.r.f32()];
        if t != (w, a, b) || !bits_eq(v[0], px) || !bits_eq(v[1], py) || !bits_eq(v[2], nx) || !bits_eq(v[3], ny) {
            self.diff(format!("precont ({w},{a},{b},{px},{py},{nx},{ny}) vs wasm {:?} {:?}", t, v));
        }
        self.r.u8() != 0
    }
    fn ray(&mut self, s: i32, px: f32, py: f32, nx: f32, ny: f32, fr: f32) -> f32 {
        self.cbs += 1;
        let k = self.r.u8();
        assert_eq!(k, 4, "tick {}: ray where the trace has event {k}", self.tick);
        let ts = self.r.i32();
        let v = [self.r.f32(), self.r.f32(), self.r.f32(), self.r.f32(), self.r.f32()];
        let got = [px, py, nx, ny, fr];
        if ts != s || v.iter().zip(got.iter()).any(|(a, b)| !bits_eq(*a, *b)) {
            self.diff(format!("ray ({s},{got:?}) vs wasm ({ts},{v:?})"));
        }
        self.r.f32()
    }
    fn query(&mut self, s: i32) -> bool {
        self.cbs += 1;
        let k = self.r.u8();
        assert_eq!(k, 5, "tick {}: query where the trace has event {k}", self.tick);
        let ts = self.r.i32();
        if ts != s {
            self.diff(format!("query shape {s} vs wasm {ts}"));
        }
        self.r.u8() != 0
    }
}

fn arg_f(a: &[f64], i: usize) -> f32 {
    a[i] as f32
}
fn arg_i(a: &[f64], i: usize) -> i32 {
    a[i] as i64 as i32
}

/// setup_only: stop at the first tick (the world a room built before its first tick, for tb-rooms' own room); returns
/// the first world the trace made
pub fn run(path: &str, setup_only: bool) -> i32 {
    let data: &'static [u8] = Box::leak(std::fs::read(path).expect("trace").into_boxed_slice());
    let mut rep = Rep { r: R { b: data, o: 0 }, tick: 0, call: 0, diffs: 0, first: None, cbs: 0 };
    assert_eq!(rep.r.u32(), 0x54423254, "not a tb2 trace");
    let n = rep.r.u32() as usize;
    let mut names = Vec::with_capacity(n);
    for _ in 0..n {
        let l = rep.r.u8() as usize;
        names.push(String::from_utf8(rep.r.b[rep.r.o..rep.r.o + l].to_vec()).unwrap());
        rep.r.o += l;
    }
    let rp: *mut Rep = &mut rep;
    tb2::set_hooks(rp as *mut dyn Hooks);
    let mut first_world = -1i32;
    let show: Option<u32> = std::env::var("SHOW_TICK").ok().and_then(|v| v.parse().ok());
    let show_setup = std::env::var("SHOW_SETUP").is_ok();
    let mut counts = std::collections::BTreeMap::new();
    let t0 = Instant::now();
    let mut step_ns = 0u128;
    let mut steps = 0u64;
    let mut out_f = vec![0f32; 1 << 16];
    let mut out_b = vec![0u8; 1 << 20];
    let mut ints = vec![0i32; 1 << 14];
    let mut flts = vec![0f32; 1 << 16];
    unsafe {
        let rep = &mut *rp;
        while rep.r.o < rep.r.b.len() {
            let k = rep.r.u8();
            if k == 6 {
                if setup_only {
                    return first_world;
                }
                rep.tick = rep.r.u32();
                continue;
            }
            assert_eq!(k, 1, "at tick {}: event {k} outside a call", rep.tick);
            rep.call += 1;
            let name = names[rep.r.u8() as usize].as_str();
            let na = rep.r.u8() as usize;
            let a: Vec<f64> = (0..na).map(|_| rep.r.f64()).collect();
            let (fa, ia) = (|i| arg_f(&a, i), |i| arg_i(&a, i));
            if show == Some(rep.tick) || (show_setup && rep.tick == 0 && steps == 0) {
                warn_line!("{name}{a:?}");
            }
            *counts.entry(if steps == 0 { format!("setup {name}") } else { name.to_string() }).or_insert(0u64) += 1;
            // inputs from memory
            let mut inb: &[u8] = &[];
            if matches!(name, "tb_world_step_read" | "tb_read_bodies" | "tb_shape_polygon" | "tb_world_restore" | "tb_body_warm_load") {
                inb = rep.r.blob();
            }
            let as_i = |b: &[u8], v: &mut Vec<i32>| { v.clear(); v.extend(b.chunks(4).map(|c| i32::from_le_bytes(c.try_into().unwrap()))); };
            let as_f = |b: &[u8], v: &mut Vec<f32>| { v.clear(); v.extend(b.chunks(4).map(|c| f32::from_le_bytes(c.try_into().unwrap()))); };
            let mut ret = 0f64;
            let mut outs: Option<(&[u8], usize)> = None; // (expected after ret), element size
            match name {
                "tb_set_length_units" => tb2::tb_set_length_units(fa(0)),
                "tb_world_create" => {
                    ret = tb2::tb_world_create(fa(0), fa(1), fa(2), fa(3), fa(4), fa(5), fa(6), ia(7), ia(8)) as f64;
                    if first_world < 0 {
                        first_world = ret as i32;
                    }
                }
                "tb_world_destroy" => tb2::tb_world_destroy(ia(0)),
                "tb_world_set_flags" => tb2::tb_world_set_flags(ia(0), ia(1)),
                "tb_world_set_rigid_damping" => tb2::tb_world_set_rigid_damping(ia(0), fa(1)),
                "tb_world_step" => {
                    tb2::tb_world_step(ia(0), fa(1), ia(2));
                    tb2::rethrow();
                }
                "tb_world_step_read" => {
                    as_i(inb, &mut ints);
                    let t = Instant::now();
                    tb2::tb_world_step_read(ia(0), fa(1), ia(2), ints.as_ptr(), ia(4), out_f.as_mut_ptr());
                    tb2::rethrow();
                    step_ns += t.elapsed().as_nanos();
                    steps += 1;
                    outs = Some((&[], 4));
                }
                "tb_read_bodies" => {
                    as_i(inb, &mut ints);
                    tb2::tb_read_bodies(ints.as_ptr(), ia(1), out_f.as_mut_ptr());
                    outs = Some((&[], 4));
                }
                "tb_world_set_gravity" => tb2::tb_world_set_gravity(ia(0), fa(1), fa(2)),
                "tb_world_tuning" => tb2::tb_world_tuning(ia(0), fa(1), fa(2), fa(3)),
                "tb_world_restitution_threshold" => tb2::tb_world_restitution_threshold(ia(0), fa(1)),
                "tb_world_warm_starting" => tb2::tb_world_warm_starting(ia(0), ia(1)),
                "tb_world_counters" => {
                    tb2::tb_world_counters(ia(0), out_f.as_mut_ptr() as *mut i32);
                    outs = Some((&[], 4));
                }
                "tb_body_create" => ret = tb2::tb_body_create(ia(0), ia(1), fa(2), fa(3), fa(4), fa(5), fa(6), fa(7), ia(8)) as f64,
                "tb_body_destroy" => tb2::tb_body_destroy(ia(0)),
                "tb_body_read" => {
                    tb2::tb_body_read(ia(0), out_f.as_mut_ptr());
                    outs = Some((&[], 4));
                }
                "tb_body_set_transform" => tb2::tb_body_set_transform(ia(0), fa(1), fa(2), fa(3)),
                "tb_body_set_velocity" => tb2::tb_body_set_velocity(ia(0), fa(1), fa(2)),
                "tb_body_set_angular_velocity" => tb2::tb_body_set_angular_velocity(ia(0), fa(1)),
                "tb_body_apply_impulse" => tb2::tb_body_apply_impulse(ia(0), fa(1), fa(2), fa(3), fa(4), ia(5)),
                "tb_body_apply_force" => tb2::tb_body_apply_force(ia(0), fa(1), fa(2), fa(3), fa(4), ia(5)),
                "tb_body_apply_force_center" => tb2::tb_body_apply_force_center(ia(0), fa(1), fa(2), ia(3)),
                "tb_body_apply_torque" => tb2::tb_body_apply_torque(ia(0), fa(1), ia(2)),
                "tb_body_apply_angular_impulse" => tb2::tb_body_apply_angular_impulse(ia(0), fa(1), ia(2)),
                "tb_body_set_damping" => tb2::tb_body_set_damping(ia(0), fa(1), fa(2)),
                "tb_body_set_gravity_scale" => tb2::tb_body_set_gravity_scale(ia(0), fa(1)),
                "tb_body_set_type" => tb2::tb_body_set_type(ia(0), ia(1)),
                "tb_body_enable" => tb2::tb_body_enable(ia(0), ia(1)),
                "tb_body_set_awake" => tb2::tb_body_set_awake(ia(0), ia(1)),
                "tb_body_is_awake" => ret = tb2::tb_body_is_awake(ia(0)) as f64,
                "tb_body_set_sleep_threshold" => tb2::tb_body_set_sleep_threshold(ia(0), fa(1)),
                "tb_body_set_rest_rule" => tb2::tb_body_set_rest_rule(ia(0), ia(1)),
                "tb_body_set_bullet" => tb2::tb_body_set_bullet(ia(0), ia(1)),
                "tb_body_set_sleep" => tb2::tb_body_set_sleep(ia(0), ia(1)),
                "tb_body_set_recycling" => tb2::tb_body_set_recycling(ia(0), ia(1)),
                "tb_body_set_fixed_rotation" => tb2::tb_body_set_fixed_rotation(ia(0), ia(1)),
                "tb_body_mass" => {
                    tb2::tb_body_mass(ia(0), out_f.as_mut_ptr());
                    outs = Some((&[], 4));
                }
                "tb_body_set_mass" => tb2::tb_body_set_mass(ia(0), fa(1), fa(2), fa(3), fa(4)),
                "tb_body_reset_mass" => tb2::tb_body_reset_mass(ia(0)),
                "tb_body_contacts" => {
                    ret = tb2::tb_body_contacts(ia(0), out_f.as_mut_ptr(), ia(2)) as f64;
                    outs = Some((&[], 4));
                }
                "tb_body_warm_save" => {
                    ret = tb2::tb_body_warm_save(ia(0), out_f.as_mut_ptr(), ia(2)) as f64;
                    outs = Some((&[], 4));
                }
                "tb_body_warm_load" => {
                    as_f(inb, &mut flts);
                    tb2::tb_body_warm_load(ia(0), flts.as_ptr(), ia(2));
                }
                "tb_def" => tb2::tb_def(fa(0), fa(1), fa(2), ia(3), ia(4), ia(5), ia(6)),
                "tb_shape_circle" => ret = tb2::tb_shape_circle(ia(0), fa(1), fa(2), fa(3)) as f64,
                "tb_shape_capsule" => ret = tb2::tb_shape_capsule(ia(0), fa(1), fa(2), fa(3), fa(4), fa(5)) as f64,
                "tb_shape_segment" => ret = tb2::tb_shape_segment(ia(0), fa(1), fa(2), fa(3), fa(4)) as f64,
                "tb_shape_polygon" => {
                    as_f(inb, &mut flts);
                    ret = tb2::tb_shape_polygon(ia(0), flts.as_ptr(), ia(2), fa(3)) as f64;
                }
                "tb_shape_destroy" => tb2::tb_shape_destroy(ia(0), ia(1)),
                "tb_shape_set_material" => tb2::tb_shape_set_material(ia(0), fa(1), fa(2)),
                "tb_shape_set_filter" => tb2::tb_shape_set_filter(ia(0), ia(1), ia(2), ia(3)),
                "tb_shape_set_density" => tb2::tb_shape_set_density(ia(0), fa(1), ia(2)),
                "tb_shape_set_presolve" => tb2::tb_shape_set_presolve(ia(0), ia(1)),
                "tb_shape_set_fast" => tb2::tb_shape_set_fast(ia(0), ia(1)),
                "tb_shape_set_tangent_speed" => tb2::tb_shape_set_tangent_speed(ia(0), fa(1)),
                "tb_world_raycast" => {
                    tb2::tb_world_raycast(ia(0), fa(1), fa(2), fa(3), fa(4), ia(5), ia(6));
                    tb2::rethrow();
                }
                "tb_world_query" => {
                    tb2::tb_world_query(ia(0), fa(1), fa(2), fa(3), fa(4), ia(5), ia(6));
                    tb2::rethrow();
                }
                "tb_joint_revolute" => ret = tb2::tb_joint_revolute(ia(0), ia(1), fa(2), fa(3), fa(4), fa(5), fa(6), ia(7), fa(8), fa(9), ia(10), fa(11), fa(12), ia(13)) as f64,
                "tb_joint_prismatic" => ret = tb2::tb_joint_prismatic(ia(0), ia(1), fa(2), fa(3), fa(4), fa(5), fa(6), fa(7), ia(8), fa(9), fa(10), ia(11), fa(12), fa(13), ia(14)) as f64,
                "tb_joint_weld" => ret = tb2::tb_joint_weld(ia(0), ia(1), fa(2), fa(3), fa(4), fa(5), fa(6), ia(7)) as f64,
                "tb_joint_destroy" => tb2::tb_joint_destroy(ia(0)),
                "tb_revolute_angle" => ret = tb2::tb_revolute_angle(ia(0)) as f64,
                "tb_revolute_motor" => tb2::tb_revolute_motor(ia(0), ia(1), fa(2), fa(3)),
                "tb_revolute_limits" => tb2::tb_revolute_limits(ia(0), ia(1), fa(2), fa(3)),
                "tb_prismatic_translation" => ret = tb2::tb_prismatic_translation(ia(0)) as f64,
                "tb_prismatic_motor" => tb2::tb_prismatic_motor(ia(0), ia(1), fa(2), fa(3)),
                "tb_world_snapshot" => {
                    ret = tb2::tb_world_snapshot(ia(0), out_b.as_mut_ptr(), ia(2)) as f64;
                    outs = Some((&[], 1));
                }
                "tb_world_restore" => ret = tb2::tb_world_restore(ia(0), inb.as_ptr(), ia(2)) as f64,
                other => panic!("trace calls {other}, which replay doesn't know"),
            }
            let want = rep.r.f64();
            // (a float result went through f32 in wasm; compare as the wasm's number)
            let same = if want.is_nan() { ret.is_nan() } else { (ret as f32).to_bits() == (want as f32).to_bits() || ret == want };
            if !same {
                rep.diff(format!("{name}{a:?} returned {ret} vs wasm {want}"));
            }
            if let Some((_, sz)) = outs {
                let exp = rep.r.blob();
                let got: &[u8] = if sz == 1 { &out_b[..exp.len()] } else { std::slice::from_raw_parts(out_f.as_ptr() as *const u8, exp.len()) };
                if got != exp {
                    let i = got.iter().zip(exp.iter()).position(|(x, y)| x != y).unwrap();
                    let fi = i / 4;
                    let g = f32::from_le_bytes(got[fi * 4..fi * 4 + 4].try_into().unwrap());
                    let e = f32::from_le_bytes(exp[fi * 4..fi * 4 + 4].try_into().unwrap());
                    rep.diff(format!("{name}{a:?} out[{fi}] {g} vs wasm {e}"));
                }
            }
        }
        let secs = t0.elapsed().as_secs_f64();
        say!(
            "{path}: {} ticks, {} calls, {} callbacks, {} steps; {} differences{}; {:.3} s, steps {:.4} ms each",
            rep.tick + 1,
            rep.call,
            rep.cbs,
            steps,
            rep.diffs,
            rep.first.as_ref().map(|s| format!(", first: {s}")).unwrap_or_default(),
            secs,
            step_ns as f64 / 1e6 / steps.max(1) as f64
        );
        if std::env::var("COUNTS").is_ok() {
            for (k, v) in &counts {
                warn_line!("  {v:8} {k}");
            }
        }
        if rep.diffs > 0 {
            std::process::exit(1);
        }
        first_world
    }
}
