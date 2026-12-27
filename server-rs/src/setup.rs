//! A room's world for the server (`tb-rooms serve`): the TypeScript room's setup calls (the trace's part before its
//! first tick: the map's walls, the balls at their spawns) run again for every new room, each handle translated to the
//! new world's. PROTOTYPE: the map compile (physics.ts createWorld's tracing of walls into chains) stays in TypeScript;
//! a real server would port it or load its output per map, as here.
use crate::tb2::{self, Hooks};
use std::collections::HashMap;

pub struct Call {
    name: String,
    a: Vec<f64>,
    inb: Vec<u8>,
    ret: f64,
    /// the pre-solve answers given during the call (flags, friction, restitution, tangent speed)
    answers: Vec<(i32, [f32; 3])>,
}

pub struct Setup {
    pub calls: Vec<Call>,
}

pub struct Remap {
    pub world: i32,
    pub world_old: i32,
    pub bodies: HashMap<i32, i32>,
    pub shapes: HashMap<i32, i32>,
}

struct Answers {
    list: Vec<(i32, [f32; 3])>,
    at: usize,
}
impl Hooks for Answers {
    fn presolve(&mut self, _w: i32, _a: i32, _b: i32) -> i32 {
        let (r, f) = self.list.get(self.at).copied().unwrap_or((tb2::PS_ENABLE, [0.0; 3]));
        self.at += 1;
        let s = tb2::scratch();
        s[9] = f[0];
        s[10] = f[1];
        s[11] = f[2];
        r
    }
    fn precont(&mut self, _w: i32, _a: i32, _b: i32, _px: f32, _py: f32, _nx: f32, _ny: f32) -> bool {
        true
    }
    fn ray(&mut self, _s: i32, _px: f32, _py: f32, _nx: f32, _ny: f32, _fr: f32) -> f32 {
        -1.0
    }
    fn query(&mut self, _s: i32) -> bool {
        false
    }
}

impl Setup {
    /// the recorded setup calls' names and arguments
    pub fn calls_named(&self) -> Vec<(String, Vec<f64>)> {
        self.calls.iter().map(|c| (c.name.clone(), c.a.clone())).collect()
    }
    /// the setup part of a trace (tools/trace-record.ts)
    pub fn read(path: &str) -> Setup {
        let b = std::fs::read(path).expect("trace");
        let mut o = 0usize;
        let u8_ = |o: &mut usize| { let v = b[*o]; *o += 1; v };
        let u32_ = |o: &mut usize| { let v = u32::from_le_bytes(b[*o..*o + 4].try_into().unwrap()); *o += 4; v };
        let f64_ = |o: &mut usize| { let v = f64::from_le_bytes(b[*o..*o + 8].try_into().unwrap()); *o += 8; v };
        assert_eq!(u32_(&mut o), 0x54423254);
        let n = u32_(&mut o) as usize;
        let mut names = vec![];
        for _ in 0..n {
            let l = u8_(&mut o) as usize;
            names.push(String::from_utf8(b[o..o + l].to_vec()).unwrap());
            o += l;
        }
        let ins = ["tb_world_step_read", "tb_read_bodies", "tb_shape_polygon", "tb_world_restore", "tb_body_warm_load"];
        let outs = ["tb_world_step_read", "tb_read_bodies", "tb_body_read", "tb_body_mass", "tb_body_contacts", "tb_world_counters", "tb_world_snapshot", "tb_body_warm_save"];
        let mut calls: Vec<Call> = vec![];
        loop {
            let k = u8_(&mut o);
            if k == 6 {
                break;
            }
            assert_eq!(k, 1, "setup: event {k} outside a call");
            let name = names[u8_(&mut o) as usize].clone();
            let na = u8_(&mut o) as usize;
            let a: Vec<f64> = (0..na).map(|_| f64_(&mut o)).collect();
            let mut inb = vec![];
            if ins.contains(&name.as_str()) {
                let l = u32_(&mut o) as usize;
                inb = b[o..o + l].to_vec();
                o += l;
            }
            // callbacks during the call, then its result
            let mut answers = vec![];
            loop {
                match b[o] {
                    2 => {
                        o += 1 + 12;
                        let cnt = u8_(&mut o) as usize;
                        o += 4 * (3 + 3 * cnt);
                        let r = u32_(&mut o) as i32;
                        let f = [f32::from_bits(u32_(&mut o)), f32::from_bits(u32_(&mut o)), f32::from_bits(u32_(&mut o))];
                        answers.push((r, f));
                    }
                    3 => o += 1 + 12 + 16 + 1,
                    4 => o += 1 + 4 + 20 + 4,
                    5 => o += 1 + 4 + 1,
                    _ => break,
                }
            }
            let ret = f64_(&mut o);
            if outs.contains(&name.as_str()) {
                let l = u32_(&mut o) as usize;
                o += l;
            }
            calls.push(Call { name, a, inb, ret, answers });
        }
        Setup { calls }
    }

    /// a new world, as the TypeScript room's setup made it
    pub fn build(&self) -> Remap {
        let mut m = Remap { world: -1, world_old: -1, bodies: HashMap::new(), shapes: HashMap::new() };
        let mut out = vec![0f32; 4096];
        for c in &self.calls {
            let f = |i: usize| c.a[i] as f32;
            let i = |i: usize| c.a[i] as i64 as i32;
            let w = |m: &Remap, _i: usize| m.world;
            let b = |m: &Remap, k: usize| *m.bodies.get(&(c.a[k] as i32)).unwrap_or_else(|| panic!("body {} in {}", c.a[k], c.name));
            let s = |m: &Remap, k: usize| *m.shapes.get(&(c.a[k] as i32)).unwrap_or_else(|| panic!("shape {} in {}", c.a[k], c.name));
            unsafe {
                match c.name.as_str() {
                    "tb_set_length_units" => tb2::tb_set_length_units(f(0)),
                    "tb_world_create" => {
                        m.world = tb2::tb_world_create(f(0), f(1), f(2), f(3), f(4), f(5), f(6), i(7), i(8));
                        m.world_old = c.ret as i32;
                    }
                    "tb_world_set_flags" => tb2::tb_world_set_flags(w(&m, 0), i(1)),
                    "tb_world_set_rigid_damping" => tb2::tb_world_set_rigid_damping(w(&m, 0), f(1)),
                    "tb_body_create" => {
                        let h = tb2::tb_body_create(w(&m, 0), i(1), f(2), f(3), f(4), f(5), f(6), f(7), i(8));
                        m.bodies.insert(c.ret as i32, h);
                    }
                    "tb_def" => tb2::tb_def(f(0), f(1), f(2), i(3), i(4), i(5), i(6)),
                    "tb_shape_circle" => { let h = tb2::tb_shape_circle(b(&m, 0), f(1), f(2), f(3)); m.shapes.insert(c.ret as i32, h); }
                    "tb_shape_capsule" => { let h = tb2::tb_shape_capsule(b(&m, 0), f(1), f(2), f(3), f(4), f(5)); m.shapes.insert(c.ret as i32, h); }
                    "tb_shape_segment" => { let h = tb2::tb_shape_segment(b(&m, 0), f(1), f(2), f(3), f(4)); m.shapes.insert(c.ret as i32, h); }
                    "tb_shape_polygon" => {
                        let pts: Vec<f32> = c.inb.chunks(4).map(|x| f32::from_le_bytes(x.try_into().unwrap())).collect();
                        let h = tb2::tb_shape_polygon(b(&m, 0), pts.as_ptr(), i(2), f(3));
                        m.shapes.insert(c.ret as i32, h);
                    }
                    "tb_shape_set_fast" => tb2::tb_shape_set_fast(s(&m, 0), i(1)),
                    "tb_shape_set_presolve" => tb2::tb_shape_set_presolve(s(&m, 0), i(1)),
                    "tb_shape_set_filter" => tb2::tb_shape_set_filter(s(&m, 0), i(1), i(2), i(3)),
                    "tb_shape_set_material" => tb2::tb_shape_set_material(s(&m, 0), f(1), f(2)),
                    "tb_body_set_damping" => tb2::tb_body_set_damping(b(&m, 0), f(1), f(2)),
                    "tb_body_set_mass" => tb2::tb_body_set_mass(b(&m, 0), f(1), f(2), f(3), f(4)),
                    "tb_body_set_transform" => tb2::tb_body_set_transform(b(&m, 0), f(1), f(2), f(3)),
                    "tb_body_set_velocity" => tb2::tb_body_set_velocity(b(&m, 0), f(1), f(2)),
                    "tb_body_set_angular_velocity" => tb2::tb_body_set_angular_velocity(b(&m, 0), f(1)),
                    "tb_body_set_bullet" => tb2::tb_body_set_bullet(b(&m, 0), i(1)),
                    "tb_body_set_fixed_rotation" => tb2::tb_body_set_fixed_rotation(b(&m, 0), i(1)),
                    "tb_body_set_sleep" => tb2::tb_body_set_sleep(b(&m, 0), i(1)),
                    "tb_body_enable" => tb2::tb_body_enable(b(&m, 0), i(1)),
                    "tb_body_mass" | "tb_body_read" | "tb_world_counters" => {}
                    "tb_world_step_read" | "tb_read_bodies" => {
                        let hs: Vec<i32> = c.inb.chunks(4).map(|x| *m.bodies.get(&i32::from_le_bytes(x.try_into().unwrap())).unwrap()).collect();
                        if c.name == "tb_world_step_read" {
                            let mut ans = Answers { list: c.answers.clone(), at: 0 };
                            let p: *mut Answers = &mut ans;
                            tb2::set_hooks(p as *mut dyn Hooks);
                            tb2::tb_world_step_read(m.world, f(1), i(2), hs.as_ptr(), hs.len() as i32, out.as_mut_ptr());
                            tb2::rethrow();
                        } else {
                            tb2::tb_read_bodies(hs.as_ptr(), hs.len() as i32, out.as_mut_ptr());
                        }
                    }
                    other => panic!("setup calls {other}, which the server's setup doesn't know"),
                }
            }
        }
        m
    }
}

