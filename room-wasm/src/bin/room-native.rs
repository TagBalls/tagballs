//! The boundary's native twin: `room-native <calls> [<wasm digests>]` plays a call log written by tools/replay.mjs
//! (every boundary call the page's driver made on the module, with its arguments and answers) on this crate built
//! natively (the same lib.rs, tb-rooms' files, the C by server-rs/build.rs), and writes each tick's digest the driver
//! writes: sha1 of the snapshot body, 0xff, the tick's messages, 0xff, the brain's messages (viewer 0). With the wasm's
//! digests it says the first tick that differs; it exits 1 on any difference. Also the step's time per tick. A
//! connection's take (W2) is a line of its own: `take <conn> <sha1 of its frames>`.
use room_wasm::*;
use std::time::Instant;

struct R<'a> {
    b: &'a [u8],
    o: usize,
}
impl<'a> R<'a> {
    fn u8(&mut self) -> u8 {
        self.o += 1;
        self.b[self.o - 1]
    }
    fn u32(&mut self) -> u32 {
        self.o += 4;
        u32::from_le_bytes(self.b[self.o - 4..self.o].try_into().unwrap())
    }
    fn f64(&mut self) -> f64 {
        self.o += 8;
        f64::from_le_bytes(self.b[self.o - 8..self.o].try_into().unwrap())
    }
    fn bytes(&mut self) -> &'a [u8] {
        let n = self.u32() as usize;
        self.o += n;
        &self.b[self.o - n..self.o]
    }
}
fn put(d: &[u8]) {
    let p = room_buf(d.len());
    unsafe { std::ptr::copy_nonoverlapping(d.as_ptr(), p, d.len()) };
}
fn got(n: u32) -> Vec<u8> {
    unsafe { std::slice::from_raw_parts(room_out(), n as usize).to_vec() }
}

fn main() {
    let args: Vec<String> = std::env::args().collect();
    let calls = std::fs::read(&args[1]).expect("calls");
    let want: Option<Vec<String>> = args.get(2).map(|p| std::fs::read_to_string(p).expect("digests").lines().map(String::from).collect());
    let mut r = R { b: &calls, o: 0 };
    let mut digests: Vec<String> = vec![];
    let mut answers_differ = 0u32;
    let mut step_ns = 0u128;
    while r.o < r.b.len() {
        match r.u8() {
            1 => {
                let (seed, bots) = (r.u32(), r.u32());
                put(r.bytes());
                let a = room_open(seed, bots);
                assert_eq!(a, 0, "room_open refused the call log's room");
            }
            2 => room_now(r.f64()),
            14 => room_day(r.f64()),
            3 => {
                put(r.bytes());
                let w = r.u32() as i32;
                if room_join() != w {
                    answers_differ += 1;
                }
            }
            4 => {
                let team = r.u32();
                put(r.bytes());
                let w = r.u32() as i32;
                if room_add_bot(team) != w {
                    answers_differ += 1;
                }
            }
            5 => {
                let id = r.u32();
                room_leave(id);
            }
            6 => room_drop(r.u32()),
            7 => room_back(r.u32()),
            8 => {
                let (id, sent) = (r.u32(), r.u32());
                room_keys(id, sent);
            }
            9 => {
                let id = r.u32();
                put(r.bytes());
                room_msg(id);
            }
            10 => room_brain_ready(r.u32()),
            11 => {
                put(r.bytes());
                room_brain_heard();
            }
            12 => {
                let t0 = Instant::now();
                let tick = room_step();
                step_ns += t0.elapsed().as_nanos();
                let mut h = sha1_smol::Sha1::new();
                h.update(&got(room_snap(0)));
                h.update(&[0xff]);
                h.update(&got(room_msgs(0)));
                h.update(&[0xff]);
                h.update(&got(room_brain_out()));
                digests.push(format!("{tick} {}", h.digest()));
            }
            13 => room_close(),
            // (W2: a page's connection as a socket carries it: connect, a frame in, its frames taken (each take's sha1 a
            // line of the digests), gone)
            15 => {
                put(r.bytes());
                let w = r.u32() as i32;
                if room_connect() != w {
                    answers_differ += 1;
                }
            }
            16 => {
                let (c, op) = (r.u32(), r.u32());
                put(r.bytes());
                room_in(c, op);
            }
            17 => {
                let c = r.u32();
                let mut h = sha1_smol::Sha1::new();
                h.update(&got(room_take(c)));
                digests.push(format!("take {c} {}", h.digest()));
            }
            18 => room_disconnect(r.u32()),
            k => panic!("call log: unknown call {k} at byte {}", r.o - 1),
        }
    }
    let steps = digests.iter().filter(|d| !d.starts_with("take ")).count();
    let ms = step_ns as f64 / 1e6 / steps.max(1) as f64;
    let mut bad = answers_differ > 0;
    let verdict = match &want {
        Some(w) => {
            let first = digests.iter().zip(w.iter()).position(|(a, b)| a != b);
            if first.is_some() || w.len() != digests.len() {
                bad = true;
            }
            match first {
                Some(k) => format!("first difference at step {k} ({} here, {} in the wasm)", digests[k], w[k]),
                None if w.len() != digests.len() => format!("{} steps here, {} in the wasm", digests.len(), w.len()),
                None => format!("{} of {} steps identical", digests.len(), w.len()),
            }
        }
        None => String::new(),
    };
    println!("{}: {} steps, {verdict}, {answers_differ} answers differ; native step {ms:.4} ms a tick", args[1], digests.len());
    if want.is_none() {
        for d in &digests {
            println!("{d}");
        }
    }
    std::process::exit(bad as i32);
}
