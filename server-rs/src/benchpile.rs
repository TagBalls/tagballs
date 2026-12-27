//! `tb-rooms bench-pile [runs]`: what Builder run's pieces cost the solver (builder.rs, the pile guard's weights). One
//! room's world on a closed gravity well, stepped alone (Sim::step: the solver at the room's substeps and its callbacks),
//! this thread's CPU clock over STEPS steps a sample. Four setups, round robin `runs` times (default 5), each sample's
//! cost less the empty world's:
//! - bodies: 40 awake pieces in the air apart from each other (no contacts, no joints): µs a step per awake body;
//! - welds: the same 40 in 20 welded pairs: µs per joint, less the bodies';
//! - pile: 40 small crates dropped in the well, sleep off, after they settle: µs per awake contact (the world's
//!   awake-contact count, tb_world_counters), less the bodies';
//! - full: 40 pieces, 39 welds in a chain hanging into a pile of crates (the Chaos-sized pile the design worries about):
//!   the guard's figure against the measured cost.
//! Prints each setup's medians and one JSON line with the weights. Never run while measuring anything else.
use crate::room::buildpieces::KINDS;
use crate::room::Room;

extern "C" {
    fn clock_gettime(id: i32, ts: *mut [i64; 2]) -> i32;
}
fn thread_cpu_us() -> f64 {
    let mut ts = [0i64; 2];
    let id = if cfg!(target_os = "macos") { 16 } else { 3 };
    unsafe { clock_gettime(id, &mut ts) };
    ts[0] as f64 * 1e6 + ts[1] as f64 / 1e3
}
const STEPS: u32 = 600;
const N: u8 = 40;

fn well() -> serde_json::Value {
    let mut t = vec!["#".repeat(16)];
    for _ in 1..39 {
        t.push(format!("#{}#", ".".repeat(14)));
    }
    t.push("#".repeat(16));
    serde_json::json!({ "id": "bench-pile", "name": "Pile", "mode": "mini", "mini": "builder", "gravity": 11, "tiles": t })
}
fn room() -> Room {
    let base: serde_json::Value = serde_json::from_str(include_str!("../tests/room-base.json")).unwrap();
    let mut b = base;
    b["players"] = serde_json::json!([]);
    b["fillTo"] = 0.into();
    let mut r = Room::from_map(&well(), &b, &[]).expect("map engine");
    r.mini_reset();
    r
}
/// one sample: steps the world (after `settle` steps not timed) and answers µs a step and the mean awake contacts and
/// awake pieces
fn sample(r: &mut Room, settle: u32, pull: bool) -> (f64, f64, f64) {
    let step = |r: &mut Room| {
        if pull {
            r.bp_before();
        }
        r.sim.step();
    };
    for _ in 0..settle {
        step(r);
    }
    let (mut c, mut a) = (0.0, 0.0);
    let mut cnt = [0i32; 4];
    let t0 = thread_cpu_us();
    for _ in 0..STEPS {
        step(r);
    }
    let us = (thread_cpu_us() - t0) / STEPS as f64;
    for _ in 0..30 {
        step(r);
        unsafe { crate::tb2::tb_world_counters(r.sim.w, cnt.as_mut_ptr()) };
        c += cnt[3] as f64;
        a += r.bp().map_or(0, |p| p.list.iter().filter(|q| unsafe { crate::tb2::tb_body_is_awake(q.h) } != 0).count()) as f64;
    }
    (us, c / 30.0, a / 30.0)
}
fn nosleep(r: &Room) {
    for q in &r.bp().unwrap().list {
        unsafe { crate::tb2::tb_body_set_sleep(q.h, 0) };
    }
}
fn setup(kind: usize) -> Room {
    let mut r = room();
    match kind {
        // (empty)
        0 => {}
        // (bodies: 40 short planks in the air, spinning slowly, gravity off: no contacts)
        1 | 2 => {
            // (3 tiles apart in a row of 4, rows 1 apart, clear of the walls: no contact at all)
            let at = |s: u8| (2.5 + (s % 4) as f64 * 3.0, 2.5 + (s / 4) as f64 * 1.0);
            for s in 0..N {
                let (x, y) = at(s);
                r.bp_make(s, 0, x, y, 0.0, false, 0);
            }
            nosleep(&r);
            if kind == 2 {
                for s in (0..N).step_by(2) {
                    let (x, y) = at(s);
                    r.bp_weld(s, s + 1, x + 1.5, y);
                }
            }
        }
        // (pile: 40 small crates dropped into the well)
        3 => {
            for s in 0..N {
                let (x, y) = (1.6 + (s % 10) as f64 * 1.3, 6.0 + (s / 10) as f64 * 1.3);
                r.bp_make(s, 2, x, y, 0.1 * (s % 7) as f64, false, 0);
            }
            nosleep(&r);
        }
        // (full: 20 crates in a pile, 20 short planks in a welded chain from a bolted anchor dropping onto them)
        _ => {
            for s in 0..20u8 {
                r.bp_make(s, 2, 1.6 + (s % 10) as f64 * 1.3, 30.0 + (s / 10) as f64 * 1.3, 0.0, false, 0);
            }
            r.bp_make(20, 0, 2.0, 10.0, 0.0, true, 0);
            for s in 21..N {
                r.bp_make(s, 0, 2.0 + (s - 20) as f64 * 1.9, 10.0, 0.0, false, 0);
                r.bp_weld(s - 1, s, 2.0 + ((s - 20) as f64 - 0.5) * 1.9, 10.0);
            }
            nosleep(&r);
        }
    }
    r
}

pub fn run(runs: usize) {
    let names = ["empty", "bodies", "welds", "pile", "full"];
    let mut us: Vec<Vec<f64>> = vec![vec![]; 5];
    let mut cs: Vec<Vec<f64>> = vec![vec![]; 5];
    let mut aw: Vec<Vec<f64>> = vec![vec![]; 5];
    let mut joints = [0usize; 5];
    for _ in 0..runs.max(1) {
        for k in 0..5 {
            let mut r = setup(k);
            joints[k] = r.bp().map_or(0, |p| p.joints.len());
            let (u, c, a) = sample(&mut r, if k >= 3 { 240 } else { 10 }, k >= 3);
            us[k].push(u);
            cs[k].push(c);
            aw[k].push(a);
        }
    }
    let med = |v: &Vec<f64>| {
        let mut s = v.clone();
        s.sort_by(|a, b| a.partial_cmp(b).unwrap());
        s[s.len() / 2]
    };
    for k in 0..5 {
        println!("{:7} {:8.2} µs a step  awake pieces {:5.1}  joints {:3}  awake contacts {:6.1}  (median of {})", names[k], med(&us[k]), med(&aw[k]), joints[k], med(&cs[k]), us[k].len());
    }
    let e = med(&us[0]);
    let c0 = med(&cs[0]);
    let a = (med(&us[1]) - e) / med(&aw[1]).max(1.0);
    let j = (med(&us[2]) - med(&us[1])) / joints[2].max(1) as f64;
    let c = (med(&us[3]) - e - a * med(&aw[3])) / (med(&cs[3]) - c0).max(1.0);
    let full = med(&us[4]) - e;
    let fig = crate::room::builder::load_of(med(&aw[4]) as usize, joints[4], (med(&cs[4]) - c0) as i32);
    let _ = KINDS;
    println!("{{\"runs\":{},\"steps\":{},\"us_body\":{:.3},\"us_joint\":{:.3},\"us_contact\":{:.3},\"full_us\":{:.1},\"full_figure\":{:.1},\"empty_us\":{:.2},\"arch\":\"{}\"}}", us[0].len(), STEPS, a, j, c, full, fig, e, std::env::consts::ARCH);
}
