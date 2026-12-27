#![allow(dead_code)]
#[path = "tb2.rs"]
mod real;
pub use real::*;
#[cfg(not(feature = "tee-floor"))]
use real as bk;
#[cfg(feature = "tee-floor")]
use crate::floor as bk;
/// `tee-floor`: B is another engine. Its handles come from its own tables (they may equal A's numbers), it has no
/// Box2D snapshot bytes to compare (the summary says "bytes compare: not applicable (floor)"; the body fields are the
/// compare), a resync copies A's body reads into it, and the calls it does not implement yet are listed in the
/// summary ("floor: unimplemented <call> xN") and make it not clean.
const FLOOR: bool = cfg!(feature = "tee-floor");

use std::cell::RefCell;
use std::os::raw::{c_float as f, c_int as i};

const NF: usize = 39;
const FIELDS: [&str; NF] = [
    "body.x", "body.y", "body.angle", "body.vx", "body.vy", "body.w",
    "contact.count", "contact.shapes", "contact.normal", "contact.points", "contact.anchor", "contact.separation",
    "contact.totalNormalImpulse", "contact.id", "contact.normalImpulse", "contact.tangentImpulse",
    "presolve.pair", "presolve.input", "presolve.count", "precont.pair", "precont.input",
    "world.counters", "world.bytes", "create.handle", "call.return", "resync.failed",
    "ray.hit", "ray.body", "ray.point", "ray.normal", "ray.fraction", "query.set", "query.order", "world.unmapped",
    "body.state", "tree.nodes", "shape.boxes", "tree.shadow", "contact.graph",
];
const F_UNMAPPED: usize = 33;
/// `tee-floor`: a body's state as stored (floor/peek.rs words: rotation as cosine and sine, centres, deltas, mass, flags)
const F_STATE: usize = 34;
/// `tee-floor`: the broad phase (broad_phase_compare): a differing tree, a differing shape's boxes, a broken floor copy
const F_TREE: usize = 35;
const F_SHAPE_BOX: usize = 36;
const F_SHADOW: usize = 37;
/// `tee-floor`: the constraint graph (graph_compare): a contact's set, colour or local index, or a colour's body set
const F_GRAPH: usize = 38;
const F_RAY_HIT: usize = 26;
const F_RAY_BODY: usize = 27;
const F_RAY_POINT: usize = 28;
const F_RAY_NORMAL: usize = 29;
const F_RAY_FR: usize = 30;
const F_Q_SET: usize = 31;
const F_Q_ORDER: usize = 32;
const F_CC: usize = 6;
const F_PS_PAIR: usize = 16;
const F_PS_IN: usize = 17;
const F_PS_N: usize = 18;
const F_PC_PAIR: usize = 19;
const F_PC_IN: usize = 20;
const F_CNT: usize = 21;
const F_BYTES: usize = 22;
const F_CREATE: usize = 23;
const F_RET: usize = 24;
const F_RESYNC: usize = 25;

#[derive(Clone, Copy)]
struct Nudge {
    step: u64,
    body: i32,
    field: u8,
    pre: bool,
}

/// one hook call of A's step: (kind 0 pre-solve, 1 pre-contact), world, shapes, input bits, the answer, scratch[9..17] after
#[derive(Clone, Copy, Default)]
struct Rec {
    kind: u8,
    w: i32,
    a: i32,
    b: i32,
    inp: [u32; 9],
    ret: i32,
    out: [f32; 8],
}

#[derive(Default)]
struct Tee {
    wb: Vec<i32>,
    wrev: Vec<i32>,
    steps: Vec<u64>,
    worlds_seen: u64,
    bb: Vec<i32>,
    bworld: Vec<i32>,
    sb: Vec<i32>,
    sbody: Vec<i32>,
    srev: Vec<i32>,
    jb: Vec<i32>,
    /// A's joint handle -> A's world (joint_made: its body A's)
    jworld: Vec<i32>,
    /// per field of FIELDS (NF of them, sized at the first call: an array this long has no Default)
    counts: Vec<u64>,
    diff_ticks: u64,
    resyncs: u64,
    printed: u64,
    print_cap: u64,
    bytes_on: bool,
    nudges: Vec<Nudge>,
    nudged: u64,
    stat_steps: u64,
    stat_bodies: u64,
    stat_contacts: u64,
    stat_hooks: u64,
    stat_bytes: u64,
    recs: Vec<Rec>,
    cur: usize,
    tick_first: Option<String>,
    tick_fields: u64,
    snap_a: Vec<u8>,
    snap_b: Vec<u8>,
    inited: bool,
    /// compares where a MEMORY span differed, per span in image order (world.maxCapacity, then each tree's nodeCapacity)
    masked_steps: Vec<u64>,
    /// the same by MEMORY field name
    masked_by_name: Vec<(&'static str, u64)>,
    /// A's worlds alive (B made or not), by A's handle; live_worlds is its length
    live: Vec<i32>,
    live_worlds: usize,
    /// a world was made on this thread: its summary must print before the process ends
    used: bool,
    /// the end-of-thread or end-of-process summary printed
    ended: bool,
    /// snapshot compares made without the mask (image not parsed: other layout, or a section it does not know)
    unmasked: u64,
    /// compares made with the snapshot byte compare off (only the module's tests can): the summary is then no zero
    bytes_off: u64,
    /// ray casts and overlap queries run on both worlds and compared
    stat_queries: u64,
    /// `tee-floor`: broad-phase compares made and the time they took (ns), A's peek buffer kept between steps
    bp_compares: u64,
    bp_ns: u64,
    bp_buf: Vec<u32>,
    ov_steps: u64,
    ov_contacts: u64,
    /// `tee-floor`: joints whose whole stored state (JN words) was compared, once per joint per compare (a step, and
    /// again after a resync, as bodies-compared); a joint only one side has is a difference, not counted here
    stat_joints: u64,
    /// tb_body_is_awake calls answered by both sides and compared (call.return)
    stat_awake_reads: u64,
    /// tb_counts calls answered by both sides and compared (call.return, each of the 11 numbers); and those not
    /// compared because another thread of this process made a world too (A's tables are the process's, the floor's
    /// this thread's: the compare holds only where one thread made every world)
    stat_counts: u64,
    stat_counts_shared: u64,
    /// `tee-floor`: B's own scratch buffer after B's step against A's after A's step, the 64 floats, once a step
    stat_scratch: u64,
    /// tb_body_warm_load calls made on both sides (the step after compares their effect)
    stat_warm_loads: u64,
    /// hook calls made by a body call outside a step (tb_body_set_transform on a sleeping body: its touching contacts
    /// re-solved, each with a pre-solve call), A's recorded and B's replayed; and the first such call, printed once
    stat_call_hooks: u64,
    /// the first step with a difference: (A's world, its step)
    first_diff: Option<(i32, u64)>,
    /// the first step a body field differed (it may come after a step whose first printed field was another)
    first_body: Option<String>,
}

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
enum Class {
    State,
    Memory,
}

/// one MEMORY field: its name in the walk, where it is in the image, and the engine lines (Box2D v3.2.0, src/) that show
/// nothing but allocation or the memory report reads it
struct MemField {
    name: &'static str,
    at: &'static str,
    why: &'static str,
}

/// The MEMORY class, every field of it. Everything else in the image is STATE.
const MEMORY: [MemField; 3] = [
    MemField {
        name: "world.maxCapacity",
        at: "image bytes 80..104, the world config's b2Capacity (snapshot.c 464, 490): 6 i32 high-water marks (static and dynamic shapes, static and dynamic bodies, contacts, arenaByteCount)",
        why: "each step writes max(itself, a count) (physics_world.c 924-935) and max(itself, the stack allocator's high-water mark, which the image does not carry) (1011); read only by b2World_GetMaxCapacity (2048), which tb2.c never calls; b2CreateWorld reads def->capacity (186), not this",
    },
    MemField {
        name: "tree.nodeCapacity",
        at: "4 bytes at each broad-phase tree header + 4 (3 trees, one per body type; snapshot.c 325, 589)",
        why: "restore writes min(capacity, 2*nodeEnd) (snapshot.c 378, 'just an allocation hint'); dynamic_tree.c reads it only to grow the node arrays (36-47), to free them (113-116) and in an assert (788)",
    },
    MemField {
        name: "struct padding",
        at: "the bytes of each array element no member covers (PAD: b2Body 101..104, b2Shape 92..96 and 279, b2Joint 67..72, b2Visitor 6..8; from clang -Wpadded and gdb ptype /o on box 1, tee-run/pad.py; a union counts whole, an array of structs counts whole)",
        why: "padding is no field: the arrays are copied whole (b2SerPodArray, snapshot.c 189-202) with whatever the buffer held there; e.g. sensor.c 115 b2Array_Emplace sets only shapeId and generation, so a visitor's last 2 bytes are the buffer's old bytes (seen: review R2 p20d, A 0xff, B 0x00); no code reads them (sensor.c 122 compares shapeId and generation)",
    },
];

/// the padding of each array's element (byte, length), by array name; every other array has none (tee-run/pad.py)
const PAD: [(&str, &[(usize, usize)]); 6] = [
    ("bodies", &[(101, 3)]),
    ("shapes", &[(92, 4), (279, 1)]),
    ("joints", &[(67, 5)]),
    ("sensor.hits", &[(6, 2)]),
    ("sensor.overlaps1", &[(6, 2)]),
    ("sensor.overlaps2", &[(6, 2)]),
];
const PAD_NAME: &str = "struct padding";

/// one run of image bytes: offset, length, the field's name, its element size (0: scalars or a header), its class
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
struct Span {
    off: usize,
    len: usize,
    name: &'static str,
    elem: usize,
    /// bytes before the first element (4: a POD array's count)
    head: usize,
    class: Class,
    /// MEMORY bytes in each element of a STATE array (PAD)
    pad: &'static [(usize, usize)],
}
impl Span {
    /// the class of image byte i (inside this span)
    fn class_at(&self, i: usize) -> Class {
        if self.class == Class::State && !self.pad.is_empty() && i >= self.off + self.head {
            let k = (i - self.off - self.head) % self.elem;
            if self.pad.iter().any(|&(a, n)| k >= a && k < a + n) {
                return Class::Memory;
            }
        }
        self.class
    }
    /// its MEMORY bytes
    fn memory_bytes(&self) -> usize {
        match self.class {
            Class::Memory => self.len,
            Class::State if self.elem > 0 => (self.len - self.head) / self.elem * self.pad.iter().map(|p| p.1).sum::<usize>(),
            Class::State => 0,
        }
    }
    /// does any MEMORY byte of it differ between images a and b
    fn memory_differs(&self, a: &[u8], b: &[u8]) -> bool {
        match self.class {
            Class::Memory => a[self.off..self.off + self.len] != b[self.off..self.off + self.len],
            Class::State => {
                let n = if self.elem > 0 && !self.pad.is_empty() { (self.len - self.head) / self.elem } else { 0 };
                (0..n).any(|e| {
                    let base = self.off + self.head + e * self.elem;
                    self.pad.iter().any(|&(p, l)| a[base + p..base + p + l] != b[base + p..base + p + l])
                })
            }
        }
    }
}
/// the class of image byte i, spans sorted by offset
fn class_of(spans: &[Span], i: usize) -> Class {
    let k = spans.partition_point(|x| x.off + x.len <= i);
    spans.get(k).map_or(Class::State, |x| x.class_at(i))
}

const NODE_CAP_MASK: &str = "tree.nodeCapacity";
const SNAP_LAYOUT: u32 = 0x8ed8d0ce;
/// trees in the image: b2_bodyTypeCount (snapshot.c 589); the image does not carry the number
const TREES: usize = 3;

struct Walk<'a> {
    s: &'a [u8],
    o: usize,
    out: Vec<Span>,
}
impl Walk<'_> {
    fn rd(&self, o: usize) -> Option<i64> {
        self.s.get(o..o + 4).map(|b| i32::from_le_bytes(b.try_into().unwrap()) as i64)
    }
    /// the next len bytes as one span (None past the image's end)
    fn take(&mut self, name: &'static str, len: usize, elem: usize, class: Class) -> Option<()> {
        if self.o.checked_add(len)? > self.s.len() {
            return None;
        }
        if len > 0 {
            self.out.push(Span { off: self.o, len, name, elem, head: 0, class, pad: &[] });
        }
        self.o += len;
        Some(())
    }
    fn st(&mut self, name: &'static str, len: usize) -> Option<()> {
        self.take(name, len, 0, Class::State)
    }
    /// n elements of sz bytes, STATE (n read as i32 by the caller; negative or past the image: None)
    fn arr(&mut self, name: &'static str, n: i64, sz: usize) -> Option<()> {
        if n < 0 || n as usize > self.s.len() / sz {
            return None;
        }
        self.take(name, n as usize * sz, sz, Class::State)
    }
    /// a POD array (snapshot.c b2SerPodArray, b2SerSimArray): its count then count elements of sz bytes, one STATE span
    fn pod(&mut self, name: &'static str, sz: usize) -> Option<()> {
        let c = self.rd(self.o)?;
        if c < 0 || c as usize > self.s.len() / sz {
            return None;
        }
        self.take(name, 4 + c as usize * sz, sz, Class::State)?;
        if let Some(l) = self.out.last_mut().filter(|l| l.name == name) {
            l.head = 4;
            l.pad = PAD.iter().find(|p| p.0 == name).map_or(&[], |p| p.1);
        }
        Some(())
    }
    fn count(&mut self, name: &'static str) -> Option<usize> {
        let c = self.rd(self.o)?;
        if !(0..=1 << 24).contains(&c) {
            return None;
        }
        self.st(name, 4)?;
        Some(c as usize)
    }
}

/// every byte of snapshot s in image order, as spans of one class each (snapshot.c b2SerializeWorld 499-601, Box2D v3.2.0,
/// LP64, header layout hash 0x8ed8d0ce), or None (other layout, or not walked to its exact end: then compared whole)
fn snap_spans(s: &[u8]) -> Option<Vec<Span>> {
    let mut w = Walk { s, o: 0, out: Vec::new() };
    if w.rd(8)? as u32 != SNAP_LAYOUT {
        return None;
    }
    w.st("header (magic, version, layoutHash, flags)", 16)?;
    w.st("world.config (gravity .. endEventArrayIndex)", 64)?;
    w.take("world.maxCapacity", 24, 0, Class::Memory)?;
    w.st("world.flags", 1)?;
    for (n, f) in [
        ("pool.body.nextIndex", "pool.body.free"),
        ("pool.shape.nextIndex", "pool.shape.free"),
        ("pool.chain.nextIndex", "pool.chain.free"),
        ("pool.contact.nextIndex", "pool.contact.free"),
        ("pool.joint.nextIndex", "pool.joint.free"),
        ("pool.island.nextIndex", "pool.island.free"),
        ("pool.solverSet.nextIndex", "pool.solverSet.free"),
    ] {
        w.st(n, 4)?;
        w.pod(f, 4)?;
    }
    for _ in 0..w.count("solverSets.count")? {
        w.st("solverSet.setIndex", 4)?;
        for (n, sz) in [("solverSet.bodySims", 96), ("solverSet.bodyStates", 32), ("solverSet.jointSims", 252), ("solverSet.contactSims", 200), ("solverSet.islandSims", 4)] {
            w.pod(n, sz)?;
        }
    }
    for (n, sz) in [("bodies", 104), ("shapes", 280), ("fatAABBs", 16), ("contacts", 64), ("joints", 72)] {
        w.pod(n, sz)?;
    }
    for _ in 0..w.count("chains.count")? {
        let (id, segs) = (w.rd(w.o)?, w.rd(w.o + 12)?);
        w.st("chain (id, bodyId, nextChainId, segmentCount, generation)", 18)?;
        if id != -1 {
            w.arr("chain.shapeIndices", segs, 4)?;
        }
    }
    for _ in 0..w.count("sensors.count")? {
        w.st("sensor.shapeId", 4)?;
        for n in ["sensor.hits", "sensor.overlaps1", "sensor.overlaps2"] {
            w.pod(n, 8)?;
        }
    }
    for _ in 0..w.count("islands.count")? {
        w.st("island (setIndex, localIndex, islandId, constraintRemoveCount)", 16)?;
        for (n, sz) in [("island.bodies", 4), ("island.contacts", 12), ("island.joints", 12)] {
            w.pod(n, sz)?;
        }
    }
    for _ in 0..TREES {
        let (ne, pc) = (w.rd(w.o)?, w.rd(w.o + 16)?);
        w.st("tree.nodeEnd", 4)?;
        w.take(NODE_CAP_MASK, 4, 0, Class::Memory)?;
        w.st("tree (pairFreeList, proxyCount, proxyCapacity, proxyFreeList, dfsOrdered)", 20)?;
        w.arr("tree.nodes", ne, 32)?;
        w.arr("tree.parents", ne, 4)?;
        w.arr("tree.proxies", pc, 24)?;
    }
    let hcap = w.rd(w.o)?;
    w.st("pairSet (capacity, count)", 8)?;
    w.arr("pairSet.items", hcap, 8)?;
    for c in 0..24 {
        if c != 23 {
            let bc = w.rd(w.o)?;
            w.st("color.bodySet.blockCount", 4)?;
            w.arr("color.bodySet.bits", bc, 8)?;
        }
        w.pod("color.contactSims", 200)?;
        w.pod("color.jointSims", 252)?;
    }
    (w.o == s.len()).then_some(w.out)
}

/// byte offsets of every tree's nodeCapacity word in snapshot s (image order), or None
fn node_cap_offsets(s: &[u8]) -> Option<Vec<usize>> {
    snap_spans(s).map(|v| v.iter().filter(|x| x.name == NODE_CAP_MASK).map(|x| x.off).collect())
}

/// the MEMORY spans of s, or None
fn memory_spans(s: &[u8]) -> Option<Vec<Span>> {
    snap_spans(s).map(|v| v.into_iter().filter(|x| x.class == Class::Memory).collect())
}

/// where byte off of the image is: the field, and for an array the element and the byte in it
fn place(spans: &[Span], off: usize) -> String {
    let Some(sp) = spans.iter().find(|x| off >= x.off && off < x.off + x.len) else {
        return "(image not walked)".to_string();
    };
    if sp.elem > 0 && off >= sp.off + sp.head {
        let k = off - sp.off - sp.head;
        format!("in {} element {} byte {}", sp.name, k / sp.elem, k % sp.elem)
    } else {
        format!("in {} byte {}", sp.name, off - sp.off)
    }
}

thread_local! {
    static TEE: RefCell<Tee> = RefCell::new(Tee::default());
}

fn tee<R>(f: impl FnOnce(&mut Tee) -> R) -> R {
    TEE.with(|t| {
        let mut t = t.borrow_mut();
        if !t.inited {
            t.inited = true;
            t.print_cap = std::env::var("TB_TEE_PRINT").ok().and_then(|s| s.parse().ok()).unwrap_or(50);
            t.bytes_on = !FLOOR;
            t.counts = vec![0; NF];
            t.nudges = parse_nudges(&std::env::var("TB_TEE_NUDGE").unwrap_or_default());
        }
        f(&mut t)
    })
}

fn parse_nudges(s: &str) -> Vec<Nudge> {
    let mut v = Vec::new();
    for part in s.split(',').filter(|p| !p.is_empty()) {
        let x: Vec<&str> = part.split(':').collect();
        let (Some(step), Some(body)) = (x.first().and_then(|s| s.parse().ok()), x.get(1).and_then(|s| s.parse().ok())) else {
            panic!("TB_TEE_NUDGE: {part}: want <step>:<body>[:vx|vy|w][:pre]");
        };
        let field = match x.get(2).copied() {
            None | Some("vx") | Some("pre") => 3,
            Some("vy") => 4,
            Some("w") => 5,
            Some(o) => panic!("TB_TEE_NUDGE: field {o}: want vx, vy or w"),
        };
        v.push(Nudge { step, body, field, pre: x.contains(&"pre") });
    }
    v
}

fn get(v: &[i32], k: i32) -> i32 {
    if k < 0 {
        return -1;
    }
    v.get(k as usize).copied().unwrap_or(-1)
}
fn put(v: &mut Vec<i32>, k: i32, val: i32) {
    if k < 0 {
        return;
    }
    let k = k as usize;
    if v.len() <= k {
        v.resize(k + 1, -1);
    }
    v[k] = val;
}
fn wb(w: i) -> i {
    tee(|t| get(&t.wb, w))
}
fn bb(h: i) -> i {
    tee(|t| get(&t.bb, h))
}
fn sb(h: i) -> i {
    tee(|t| get(&t.sb, h))
}
/// tests (`tee-floor`): B's handle of A's body h, to plant a difference in B only (floor/fix_tests.rs)
#[cfg(all(test, feature = "tee-floor"))]
pub fn tee_b_body(h: i) -> i {
    bb(h)
}
/// tests (`tee-floor`): B's handle of A's joint h (floor/joint_tests.rs)
#[cfg(all(test, feature = "tee-floor"))]
pub fn tee_b_joint(h: i) -> i {
    jb(h)
}
/// B's world for A's world w (tests)
pub fn tee_b_world(w: i) -> i {
    wb(w)
}
fn jb(h: i) -> i {
    tee(|t| get(&t.jb, h))
}

impl Tee {
    /// one differing field: counted; the tick's first is kept to print
    fn diff(&mut self, field: usize, what: &str, a: u32, b: u32) {
        self.counts[field] += 1;
        self.tick_fields += 1;
        if self.tick_first.is_none() {
            self.tick_first = Some(format!(
                "{what} field {} A=0x{a:08x} ({}) B=0x{b:08x} ({})",
                FIELDS[field],
                f32::from_bits(a),
                f32::from_bits(b)
            ));
        }
    }
    fn diff_i(&mut self, field: usize, what: &str, a: i32, b: i32) {
        if a != b {
            self.diff(field, what, a as u32, b as u32);
        }
    }
    fn diff_f(&mut self, field: usize, what: &str, a: f32, b: f32) {
        if a.to_bits() != b.to_bits() {
            self.diff(field, what, a.to_bits(), b.to_bits());
        }
    }
}

/// a call whose two answers must agree (a create's handle presence, a restore's answer): differences counted at once
fn check_ret(field: usize, what: &str, a: i32, b: i32) {
    tee(|t| {
        if a != b {
            t.diff(field, what, a as u32, b as u32);
            flush_tick(t, -1, 0);
        }
    });
}

fn flush_tick(t: &mut Tee, w: i, step: u64) -> bool {
    let Some(first) = t.tick_first.take() else {
        return false;
    };
    t.diff_ticks += 1;
    if t.first_diff.is_none() {
        t.first_diff = Some((w, step));
    }
    if t.printed < t.print_cap {
        t.printed += 1;
        println!("TEE diff world {w} step {step} {first} (fields differing this step {})", t.tick_fields);
    }
    t.tick_fields = 0;
    true
}

// ------------------------------------------------------------------ the hooks: A records, B replays

struct Record {
    inner: Option<*mut dyn Hooks>,
}
fn inner(h: Option<*mut dyn Hooks>) -> &'static mut dyn Hooks {
    unsafe { &mut *h.expect("tb2 hooks not set") }
}
fn scratch_in() -> [u32; 9] {
    let s = scratch();
    std::array::from_fn(|k| s[k].to_bits())
}
/// B's scratch: the floor's own under `tee-floor` (M4 surface item 3), else Box2D's (the same buffer as A's)
fn b_scratch() -> &'static mut [f32] {
    #[cfg(feature = "tee-floor")]
    return crate::floor::scratch();
    #[cfg(not(feature = "tee-floor"))]
    return scratch();
}
fn b_scratch_in() -> [u32; 9] {
    let s = b_scratch();
    std::array::from_fn(|k| s[k].to_bits())
}
impl Hooks for Record {
    fn presolve(&mut self, w: i32, a: i32, b: i32) -> i32 {
        let inp = scratch_in();
        let ret = inner(self.inner).presolve(w, a, b);
        let s = scratch();
        let out: [f32; 8] = std::array::from_fn(|k| s[9 + k]);
        tee(|t| t.recs.push(Rec { kind: 0, w, a, b, inp, ret, out }));
        ret
    }
    fn precont(&mut self, w: i32, a: i32, b: i32, px: f32, py: f32, nx: f32, ny: f32) -> bool {
        let ret = inner(self.inner).precont(w, a, b, px, py, nx, ny);
        let mut inp = [0u32; 9];
        inp[..4].copy_from_slice(&[px.to_bits(), py.to_bits(), nx.to_bits(), ny.to_bits()]);
        tee(|t| t.recs.push(Rec { kind: 1, w, a, b, inp, ret: ret as i32, out: [0.0; 8] }));
        ret
    }
    fn ray(&mut self, s: i32, px: f32, py: f32, nx: f32, ny: f32, fr: f32) -> f32 {
        inner(self.inner).ray(s, px, py, nx, ny, fr)
    }
    fn query(&mut self, s: i32) -> bool {
        inner(self.inner).query(s)
    }
}

/// B's hooks during a resync: every contact enabled, nothing overridden, the room not asked
struct Quiet;
impl Hooks for Quiet {
    fn presolve(&mut self, _: i32, _: i32, _: i32) -> i32 {
        PS_ENABLE
    }
    fn precont(&mut self, _: i32, _: i32, _: i32, _: f32, _: f32, _: f32, _: f32) -> bool {
        true
    }
    fn ray(&mut self, _: i32, _: f32, _: f32, _: f32, _: f32, _: f32) -> f32 {
        panic!("tee: a ray cast inside a resync")
    }
    fn query(&mut self, _: i32) -> bool {
        panic!("tee: a query inside a resync")
    }
}

struct Replay;
impl Replay {
    /// B's call (handles mapped back to A's) against A's next recorded call: the recorded answer when the pair matches,
    /// else the first unused record of that pair, else the plain default (B has already diverged: resync follows)
    fn take(kind: u8, w: i32, a: i32, b: i32, inp: [u32; 9]) -> Option<Rec> {
        tee(|t| {
            let (wa, aa, ba) = (get(&t.wrev, w), get(&t.srev, a), get(&t.srev, b));
            let (f_pair, f_in, nm) = if kind == 0 { (F_PS_PAIR, F_PS_IN, "presolve") } else { (F_PC_PAIR, F_PC_IN, "precont") };
            let i = t.cur;
            t.cur += 1;
            t.stat_hooks += 1;
            let r = t.recs.get(i).copied();
            match r {
                Some(r) if r.kind == kind && r.w == wa && r.a == aa && r.b == ba => {
                    for k in 0..9 {
                        if r.inp[k] != inp[k] {
                            let what = format!("{nm} call {i} shapes {aa},{ba} scratch[{k}]");
                            t.diff(f_in, &what, r.inp[k], inp[k]);
                        }
                    }
                    Some(r)
                }
                Some(r) => {
                    let what = format!("{nm} call {i}: A kind {} shapes {},{}; B kind {kind} shapes {aa},{ba}", r.kind, r.a, r.b);
                    t.diff(f_pair, &what, ((r.a as u32) << 16) ^ r.b as u32, ((aa as u32) << 16) ^ ba as u32);
                    t.recs.iter().find(|q| q.kind == kind && q.w == wa && q.a == aa && q.b == ba).copied()
                }
                None => {
                    let what = format!("{nm} call {i} shapes {aa},{ba}: A made {} calls", t.recs.len());
                    t.diff(F_PS_N, &what, t.recs.len() as u32, (i + 1) as u32);
                    None
                }
            }
        })
    }
}
impl Hooks for Replay {
    fn presolve(&mut self, w: i32, a: i32, b: i32) -> i32 {
        match Replay::take(0, w, a, b, b_scratch_in()) {
            Some(r) => {
                b_scratch()[9..17].copy_from_slice(&r.out);
                r.ret
            }
            None => PS_ENABLE,
        }
    }
    fn precont(&mut self, w: i32, a: i32, b: i32, px: f32, py: f32, nx: f32, ny: f32) -> bool {
        let mut inp = [0u32; 9];
        inp[..4].copy_from_slice(&[px.to_bits(), py.to_bits(), nx.to_bits(), ny.to_bits()]);
        Replay::take(1, w, a, b, inp).map_or(true, |r| r.ret != 0)
    }
    fn ray(&mut self, _: i32, _: f32, _: f32, _: f32, _: f32, _: f32) -> f32 {
        panic!("tee: a ray cast inside B's step")
    }
    fn query(&mut self, _: i32) -> bool {
        panic!("tee: a query inside B's step")
    }
}

// ------------------------------------------------------------------ step, compare, resync

/// A's step (the room's hooks, recorded), then B's (A's answers replayed, scratch as A's step found it), then compare
unsafe fn step2(w: i, dt: f, substeps: i, read: Option<(*const i, i, *mut f)>) {
    let w2 = wb(w);
    let room = hooks_now();
    let s0: [f32; 64] = scratch()[..64].try_into().unwrap();
    let step = tee(|t| {
        t.recs.clear();
        t.cur = 0;
        let k = w as usize;
        if t.steps.len() <= k {
            t.steps.resize(k + 1, 0);
        }
        t.steps[k] += 1;
        t.stat_steps += 1;
        t.steps[k]
    });
    let mut rec = Record { inner: room };
    hooks_put(Some(&mut rec as *mut Record as *mut dyn Hooks));
    match read {
        Some((hs, n, out)) => real::tb_world_step_read(w, dt, substeps, hs, n, out),
        None => real::tb_world_step(w, dt, substeps),
    }
    hooks_put(room);
    let s1: [f32; 64] = scratch()[..64].try_into().unwrap();
    if w2 < 0 {
        // (a world with no B: nothing to compare, an error)
        tee(|t| {
            t.stat_steps -= 1;
            t.diff(F_UNMAPPED, &format!("world {w} has no B"), 1, 0);
            flush_tick(t, w, step);
        });
        return;
    }
    let nudges: Vec<Nudge> = tee(|t| t.nudges.iter().copied().filter(|n| n.step == step && get(&t.bworld, n.body) == w).collect());
    for n in nudges.iter().filter(|n| n.pre) {
        nudge(n);
    }
    b_scratch()[..64].copy_from_slice(&s0);
    let mut rep = Replay;
    hooks_put(Some(&mut rep as *mut Replay as *mut dyn Hooks));
    bk::tb_world_step(w2, dt, substeps);
    hooks_put(room);
    tee(|t| {
        if t.cur < t.recs.len() {
            let (n, m) = (t.recs.len(), t.cur);
            // (A's first call B did not make: kind, shapes, A's answer and normal, so a count difference names its pair)
            let r = t.recs[m];
            let what = format!("hook calls: B made {m} of A's {n}; A's next: kind {} shapes {},{} answer {} normal {},{} points {}", r.kind, r.a, r.b, r.ret, f32::from_bits(r.inp[0]), f32::from_bits(r.inp[1]), f32::from_bits(r.inp[2]));
            t.diff(F_PS_N, &what, n as u32, m as u32);
        }
    });
    // B's scratch after B's step against A's after A's (M4 surface item 3: under `tee-floor` the floor's own buffer;
    // the 64 floats, a difference under presolve.input)
    let sb1: [f32; 64] = b_scratch()[..64].try_into().unwrap();
    tee(|t| {
        t.stat_scratch += 1;
        for k in 0..64 {
            if sb1[k].to_bits() != s1[k].to_bits() {
                t.diff(F_PS_IN, &format!("scratch[{k}] after the step"), s1[k].to_bits(), sb1[k].to_bits());
            }
        }
    });
    // (scratch as A's step left it: B's last pre-solve input differs only when the calls differed, counted there)
    scratch()[..64].copy_from_slice(&s1);
    for n in nudges.iter().filter(|n| !n.pre) {
        nudge(n);
    }
    compare(w, w2, step);
}

unsafe fn nudge(n: &Nudge) {
    let h2 = bb(n.body);
    let mut o = [0.0f32; 6];
    bk::tb_body_read(h2, o.as_mut_ptr());
    let k = n.field as usize;
    let was = o[k].to_bits();
    o[k] = f32::from_bits(was + 1);
    if k == 5 {
        bk::tb_body_set_angular_velocity(h2, o[5]);
    } else {
        bk::tb_body_set_velocity(h2, o[3], o[4]);
    }
    // (read back: Box2D ignores a velocity on a static body or one asleep; such a nudge is said and not counted)
    let mut r = [0.0f32; 6];
    bk::tb_body_read(h2, r.as_mut_ptr());
    let took = r[k].to_bits() == was + 1;
    println!(
        "TEE nudge step {} body {} field {} B 0x{was:08x} -> 0x{:08x}{}{}",
        n.step,
        n.body,
        FIELDS[k],
        r[k].to_bits(),
        if n.pre { " (before B's step)" } else { " (after B's step)" },
        if took { "" } else { " did not take (static or asleep)" }
    );
    if took {
        tee(|t| t.nudged += 1);
    }
}

const CAP: usize = 256;

/// every field of world w (A) against w2 (B); the tick's first difference printed; then resync, checked
unsafe fn compare(w: i, w2: i, step: u64) {
    compare_fields(w, w2, step);
    // (once a step, before any resync: the resync sets bodies only, a broad-phase difference stays and is counted again
    // at the next step)
    broad_phase_compare(w, w2);
    let differed = tee(|t| flush_tick(t, w, step));
    if differed {
        resync(w, w2);
        tee(|t| t.resyncs += 1);
        compare_fields(w, w2, step);
        if let Ok(dir) = std::env::var("TB_TEE_DUMP") {
            tee(|t| {
                let k = t.resyncs - 1;
                if k < 3 {
                    let _ = std::fs::write(format!("{dir}/r{k}-a2.bin"), &t.snap_a);
                    let _ = std::fs::write(format!("{dir}/r{k}-b2.bin"), &t.snap_b);
                }
            });
        }
        tee(|t| {
            if t.tick_first.is_some() {
                let first = t.tick_first.take().unwrap();
                t.tick_fields = 0;
                t.counts[F_RESYNC] += 1;
                println!("TEE resync failed world {w} step {step}: still {first}");
            }
        });
    }
}

unsafe fn compare_fields(w: i, w2: i, step: u64) {
    let _ = step;
    let bodies: Vec<(i32, i32)> = tee(|t| {
        (0..t.bb.len() as i32).filter(|&h| get(&t.bworld, h) == w && get(&t.bb, h) >= 0).map(|h| (h, get(&t.bb, h))).collect()
    });
    let (mut ra, mut rb) = ([0.0f32; 6], [0.0f32; 6]);
    let mut ca = vec![0.0f32; CAP * 13];
    let mut cb = vec![0.0f32; CAP * 13];
    let mut wa = vec![0.0f32; CAP * 9];
    let mut wbuf = vec![0.0f32; CAP * 9];
    // (tee-floor: every joint's stored state, raw bits, under its field name)
    let jstate = joint_state_pairs(w);
    tee(|t| {
        for (j, name, a, b) in &jstate {
            if a != b {
                t.diff(F_STATE, &format!("joint {j} state {name}"), *a, *b);
                if t.first_body.is_none() {
                    t.first_body = Some(format!("world {w} step {step} joint {j} field joint.state.{name} A=0x{a:08x} B=0x{b:08x}"));
                }
            }
        }
    });
    for &(h, h2) in &bodies {
        real::tb_body_read(h, ra.as_mut_ptr());
        bk::tb_body_read(h2, rb.as_mut_ptr());
        let na = real::tb_body_contacts(h, ca.as_mut_ptr(), CAP as i);
        let nb = bk::tb_body_contacts(h2, cb.as_mut_ptr(), CAP as i);
        let ma = real::tb_body_warm_save(h, wa.as_mut_ptr(), CAP as i);
        let mb = bk::tb_body_warm_save(h2, wbuf.as_mut_ptr(), CAP as i);
        let state = body_state_pair(h, h2);
        tee(|t| {
            t.stat_bodies += 1;
            // (tee-floor: every stored field a later step reads, raw bits; empty under plain tee, whose byte compare
            // holds the whole world)
            for (name, a, b) in &state {
                if a != b {
                    t.diff(F_STATE, &format!("body {h} state {name}"), *a, *b);
                    if t.first_body.is_none() {
                        t.first_body = Some(format!("world {w} step {step} body {h} field body.state.{name} A=0x{a:08x} B=0x{b:08x}"));
                    }
                }
            }
            for k in 0..6 {
                t.diff_f(k, &format!("body {h}"), ra[k], rb[k]);
                if t.first_body.is_none() && ra[k].to_bits() != rb[k].to_bits() {
                    t.first_body = Some(format!("world {w} step {step} body {h} field {} A=0x{:08x} B=0x{:08x}", FIELDS[k], ra[k].to_bits(), rb[k].to_bits()));
                }
            }
            t.diff_i(F_CC, &format!("body {h} contacts"), na, nb);
            t.diff_i(F_CC, &format!("body {h} warm records"), ma, mb);
            for c in 0..(na.min(nb) as usize) {
                t.stat_contacts += 1;
                let (a, b) = (&ca[c * 13..c * 13 + 13], &cb[c * 13..c * 13 + 13]);
                let what = format!("body {h} contact {c} shapes {},{}", a[0], a[1]);
                // (B's shape handles mapped back to A's)
                let bs = |x: f32| get(&t.srev, x as i32) as f32;
                let (b0, b1) = (bs(b[0]), bs(b[1]));
                t.diff_f(7, &what, a[0], b0);
                t.diff_f(7, &what, a[1], b1);
                t.diff_f(8, &what, a[2], b[2]);
                t.diff_f(8, &what, a[3], b[3]);
                t.diff_f(9, &what, a[4], b[4]);
                for k in 0..2 {
                    t.diff_f(10, &format!("{what} point {k}"), a[5 + k * 4], b[5 + k * 4]);
                    t.diff_f(10, &format!("{what} point {k}"), a[6 + k * 4], b[6 + k * 4]);
                    t.diff_f(11, &format!("{what} point {k}"), a[7 + k * 4], b[7 + k * 4]);
                    t.diff_f(12, &format!("{what} point {k}"), a[8 + k * 4], b[8 + k * 4]);
                }
            }
            for c in 0..(ma.min(mb) as usize) {
                let (a, b) = (&wa[c * 9..c * 9 + 9], &wbuf[c * 9..c * 9 + 9]);
                let what = format!("body {h} contact {c} shapes {},{}", a[0], a[1]);
                t.diff_f(9, &what, a[2], b[2]);
                for k in 0..2 {
                    t.diff_f(13, &format!("{what} point {k}"), a[3 + k * 3], b[3 + k * 3]);
                    t.diff_f(14, &format!("{what} point {k}"), a[4 + k * 3], b[4 + k * 3]);
                    t.diff_f(15, &format!("{what} point {k}"), a[5 + k * 3], b[5 + k * 3]);
                }
            }
        });
    }
    let (mut ka, mut kb) = ([0 as i; 4], [0 as i; 4]);
    real::tb_world_counters(w, ka.as_mut_ptr());
    bk::tb_world_counters(w2, kb.as_mut_ptr());
    let bytes_on = tee(|t| {
        for k in 0..4 {
            t.diff_i(F_CNT, &format!("world counters[{k}]"), ka[k], kb[k]);
        }
        if !t.bytes_on && !FLOOR {
            t.bytes_off += 1;
        }
        t.bytes_on
    });
    if bytes_on {
        let (mut sa, mut sbb) = tee(|t| (std::mem::take(&mut t.snap_a), std::mem::take(&mut t.snap_b)));
        snap(w, &mut sa);
        snap(w2, &mut sbb);
        tee(|t| {
            t.stat_bytes += sa.len() as u64;
            if sa.len() != sbb.len() {
                t.diff_i(F_BYTES, "world snapshot length", sa.len() as i32, sbb.len() as i32);
            } else {
                // (the mask: every MEMORY span, where both images walk to the same spans; else the whole image)
                let spans = match (snap_spans(&sa), snap_spans(&sbb)) {
                    (Some(x), Some(y)) if x == y => Some(x),
                    _ => {
                        t.unmasked += 1;
                        None
                    }
                };
                let all: &[Span] = spans.as_deref().unwrap_or(&[]);
                let mem: Vec<&Span> = all.iter().filter(|x| x.class == Class::Memory || !x.pad.is_empty()).collect();
                if t.masked_steps.len() < mem.len() {
                    t.masked_steps.resize(mem.len(), 0);
                }
                for (k, m) in mem.iter().enumerate() {
                    if m.memory_differs(&sa, &sbb) {
                        t.masked_steps[k] += 1;
                        let name = if m.class == Class::Memory { m.name } else { PAD_NAME };
                        match t.masked_by_name.iter_mut().find(|(n, _)| *n == name) {
                            Some(e) => e.1 += 1,
                            None => t.masked_by_name.push((name, 1)),
                        }
                    }
                }
                let masked = |i: usize| spans.is_some() && class_of(all, i) == Class::Memory;
                if let Some(off) = sa.iter().zip(&sbb).enumerate().position(|(i, (x, y))| x != y && !masked(i)) {
                    let n = sa.iter().zip(&sbb).filter(|(x, y)| x != y).count();
                    let o4 = off & !3;
                    let rd = |v: &[u8]| u32::from_le_bytes(v[o4..o4 + 4].try_into().unwrap());
                    let at = spans.as_deref().map_or("(image not walked: compared whole)".to_string(), |v| place(v, off));
                    t.diff(F_BYTES, &format!("world snapshot byte {off} of {} {at} ({n} bytes differ, MEMORY included; word at {o4})", sa.len()), rd(&sa), rd(&sbb));
                }
            }
            t.snap_a = sa;
            t.snap_b = sbb;
        });
    }
}

/// tree peek word names (tb2.c tb_tee_tree_peek): the header's 5, then 7 a node
const TREE_HEAD: [&str; 5] = ["nodeEnd", "proxyCount", "pairFreeList", "proxyFreeList", "dfsOrdered"];
const TREE_NODE: [&str; 7] = ["flagIndex", "height", "lower.x", "lower.y", "upper.x", "upper.y", "parent"];
const SHAPE_WORDS: [&str; 12] = ["id", "proxyKey", "aabb.lx", "aabb.ly", "aabb.ux", "aabb.uy", "fat.lx", "fat.ly", "fat.ux", "fat.uy", "categoryBits", "leafNode"];

/// `tee-floor`: the first difference between A's (a) and B's (b) graph words (tb_tee_graph_peek's layout), named: the
/// live contact count, a contact's id, setIndex, colorIndex or localIndex, or a colour's body set (its count, or the
/// first differing body id)
#[cfg(feature = "tee-floor")]
fn graph_difference(w: i, a: &[u32], b: &[u32]) -> Option<(usize, String, u32, u32)> {
    if a == b {
        return None;
    }
    const CW: [&str; 4] = ["id", "setIndex", "colorIndex", "localIndex"];
    let at = |v: &[u32], k: usize| v.get(k).copied().unwrap_or(u32::MAX);
    if at(a, 0) != at(b, 0) {
        return Some((F_GRAPH, format!("world {w} live contacts"), at(a, 0), at(b, 0)));
    }
    let nc = a[0] as usize;
    for k in 1..1 + 4 * nc {
        if at(a, k) != at(b, k) {
            let r = (k - 1) / 4;
            return Some((F_GRAPH, format!("world {w} contact {} {}", at(a, 1 + 4 * r), CW[(k - 1) % 4]), at(a, k), at(b, k)));
        }
    }
    let (mut ia, mut ib) = (1 + 4 * nc, 1 + 4 * nc);
    for col in 0.. {
        let (ma, mb) = (at(a, ia), at(b, ib));
        if ma != mb {
            return Some((F_GRAPH, format!("world {w} colour {col} bodySet count"), ma, mb));
        }
        if ma == u32::MAX {
            break;
        }
        for j in 1..=ma as usize {
            if at(a, ia + j) != at(b, ib + j) {
                return Some((F_GRAPH, format!("world {w} colour {col} bodySet body"), at(a, ia + j), at(b, ib + j)));
            }
        }
        ia += 1 + ma as usize;
        ib += 1 + mb as usize;
    }
    Some((F_GRAPH, format!("world {w} graph words (A {} B {})", a.len(), b.len()), 0, 1))
}

/// `tee-floor`: world w's broad phase against B's (w2), after every step: the three proxy trees node for node (tb2.c
/// tb_tee_tree_peek, floor/tree.rs peek: counts, free lists, dfs order, then per node flagIndex with the leaf and moved
/// marks, height (a leaf's shape index), the box's raw bits, parent), every live shape's stored aabb, fat box and
/// proxy category bits by shape id (tb_tee_shapes_peek, tree.rs shapes_peek), and the floor's own copies of each leaf
/// (tree.rs shadow_fault: fat box and moved mark, which its pair finding reads). One count per differing tree (its
/// first differing word named), per differing shape, per step with a broken copy. Plain tee: nothing (its byte compare
/// holds the trees).
unsafe fn broad_phase_compare(w: i, w2: i) {
    #[cfg(feature = "tee-floor")]
    {
        let t0 = std::time::Instant::now();
        let (bt, bs, shadow) = crate::floor::broad_phase_peek(w2);
        let mut buf = tee(|t| std::mem::take(&mut t.bp_buf));
        if buf.len() < 1 << 12 {
            buf.resize(1 << 12, 0);
        }
        let mut found: Vec<(usize, String, u32, u32)> = Vec::new();
        for k in 0..3usize {
            let mut n = tb_tee_tree_peek(w, k as i, buf.as_mut_ptr(), buf.len() as i);
            while n <= 0 {
                let l = buf.len() * 2;
                buf.resize(l, 0);
                n = tb_tee_tree_peek(w, k as i, buf.as_mut_ptr(), buf.len() as i);
            }
            let (a, b) = (&buf[..n as usize], &bt[k]);
            if a != b.as_slice() {
                let i = a.iter().zip(b).position(|(x, y)| x != y).unwrap_or(a.len().min(b.len()));
                let name = if i < 5 { TREE_HEAD[i].to_string() } else { format!("node {} {}", (i - 5) / 7, TREE_NODE[(i - 5) % 7]) };
                let (x, y) = (a.get(i).copied().unwrap_or(u32::MAX), b.get(i).copied().unwrap_or(u32::MAX));
                found.push((F_TREE, format!("world {w} tree {k} {name} (words A {} B {})", a.len(), b.len()), x, y));
            }
        }
        let mut n = tb_tee_shapes_peek(w, buf.as_mut_ptr(), buf.len() as i);
        while n < 0 {
            let l = buf.len() * 2;
            buf.resize(l, 0);
            n = tb_tee_shapes_peek(w, buf.as_mut_ptr(), buf.len() as i);
        }
        let a = &buf[..n as usize];
        if a.len() != bs.len() {
            found.push((F_SHAPE_BOX, format!("world {w} live shapes"), (a.len() / 12) as u32, (bs.len() / 12) as u32));
        }
        for (ra, rb) in a.chunks(12).zip(bs.chunks(12)) {
            if let Some(i) = ra.iter().zip(rb).position(|(x, y)| x != y) {
                found.push((F_SHAPE_BOX, format!("world {w} shape {} {}", ra[0], SHAPE_WORDS[i]), ra[i], rb[i]));
            }
        }
        if let Some(f) = shadow {
            found.push((F_SHADOW, format!("world {w} floor copy {f}"), 0, 1));
        }
        let bg = crate::floor::graph_peek(w2);
        let mut n = tb_tee_graph_peek(w, buf.as_mut_ptr(), buf.len() as i);
        while n < 0 {
            let l = buf.len() * 2;
            buf.resize(l, 0);
            n = tb_tee_graph_peek(w, buf.as_mut_ptr(), buf.len() as i);
        }
        // (A's colour sets hold tb2 handles: mapped to B's, each set sorted, as the floor's BTreeSets of its handles)
        let ag = tee(|t| {
            let a = &buf[..n as usize];
            let nc = a.first().copied().unwrap_or(0) as usize;
            let mut g = a[..(1 + 4 * nc).min(a.len())].to_vec();
            let mut k = g.len();
            while k < a.len() {
                let m = a[k] as usize;
                let end = (k + 1 + m).min(a.len());
                let mut set: Vec<u32> = a[k + 1..end].iter().map(|&h| t.bb.get(h as i32 as usize).map_or(u32::MAX, |&x| x as u32)).collect();
                set.sort_unstable();
                g.push(m as u32);
                g.extend(set);
                k = end;
            }
            g
        });
        if let Some(d) = graph_difference(w, &ag, &bg) {
            found.push(d);
        }
        // (A's contacts in the overflow colour after this step: colorIndex B2_OVERFLOW_INDEX, 23)
        let a = &buf[..n as usize];
        let nc = a.first().copied().unwrap_or(0) as usize;
        let ov = (0..nc).filter(|r| a.get(1 + 4 * r + 2) == Some(&(crate::floor::OVERFLOW_COLOR as u32))).count() as u64;
        let ns = t0.elapsed().as_nanos() as u64;
        tee(|t| {
            for (field, what, a, b) in &found {
                t.diff(*field, what, *a, *b);
            }
            t.bp_compares += 1;
            t.bp_ns += ns;
            if ov > 0 {
                t.ov_steps += 1;
                t.ov_contacts += ov;
            }
            t.bp_buf = buf;
        });
    }
    #[cfg(not(feature = "tee-floor"))]
    let _ = (w, w2);
}

#[cfg(feature = "tee-floor")]
extern "C" {
    /// tb2.c (TB_TEE_PEEK): A's proxy tree t of world w, tree.rs peek's layout; the word count, 0 past cap
    fn tb_tee_tree_peek(w: i, t: i, out: *mut u32, cap: i) -> i;
    /// tb2.c (TB_TEE_PEEK): A's shapes' boxes of world w, tree.rs shapes_peek's layout; the word count, -1 past cap
    fn tb_tee_shapes_peek(w: i, out: *mut u32, cap: i) -> i;
    /// tb2.c (TB_TEE_PEEK): A's constraint graph of world w, floor/contact.rs graph_peek's layout; the word count, -1
    /// past cap
    fn tb_tee_graph_peek(w: i, out: *mut u32, cap: i) -> i;
    /// tb2.c (TB_TEE_PEEK, tee-floor builds only): A's body state as stored, floor/peek.rs's layout; the word count
    fn tb_tee_body_state(h: i, out: *mut u32) -> i;
    /// tb2.c (TB_TEE_PEEK): A's joint state as stored, floor/joint.rs peek's layout; the word count (0: no joint)
    fn tb_tee_joint_state(h: i, out: *mut u32) -> i;
}

/// `tee-floor`: world w's joints (A's handles in order), A's and B's stored joint state word by word: (joint, name, A,
/// B); a joint one side has and the other not reads as a difference ("words"). Plain tee: nothing.
unsafe fn joint_state_pairs(w: i) -> Vec<(i32, &'static str, u32, u32)> {
    #[cfg(feature = "tee-floor")]
    {
        use crate::floor::joint::{JN, JNAMES};
        let js: Vec<(i32, i32)> = tee(|t| (0..t.jworld.len() as i32).filter(|&j| get(&t.jworld, j) == w).map(|j| (j, get(&t.jb, j))).collect());
        let mut out = Vec::new();
        for (j, j2) in js {
            let mut a = [0u32; JN];
            let n = tb_tee_joint_state(j, a.as_mut_ptr());
            let b = if j2 >= 0 { crate::floor::joint_state(j2) } else { None };
            if n == 0 && b.is_none() {
                continue;
            }
            if n != JN as i || b.is_none() {
                out.push((j, "words", n as u32, b.map_or(0, |_| JN as u32)));
                continue;
            }
            let b = b.unwrap();
            tee(|t| t.stat_joints += 1);
            for k in 0..JN {
                out.push((j, JNAMES[k], a[k], b[k]));
            }
        }
        return out;
    }
    #[cfg(not(feature = "tee-floor"))]
    {
        let _ = w;
        Vec::new()
    }
}

/// `tee-floor`: A's and B's stored body state, word by word, (name, A, B); a missing word or body reads as a
/// difference (`words`). Plain tee: nothing.
unsafe fn body_state_pair(h: i, h2: i) -> Vec<(&'static str, u32, u32)> {
    #[cfg(feature = "tee-floor")]
    {
        use crate::floor::peek;
        let mut a = [0u32; peek::N];
        let n = tb_tee_body_state(h, a.as_mut_ptr());
        let b = peek::body_state(h2);
        let mut out: Vec<(&'static str, u32, u32)> = Vec::with_capacity(peek::N + 1);
        if n != peek::N as i || b.is_none() {
            out.push(("words", n as u32, b.map_or(0, |_| peek::N as u32)));
        }
        let b = b.unwrap_or([0; peek::N]);
        for k in 0..peek::N {
            out.push((peek::NAMES[k], a[k], b[k]));
        }
        return out;
    }
    #[cfg(not(feature = "tee-floor"))]
    {
        let _ = (h, h2);
        Vec::new()
    }
}

unsafe fn snap(w: i, buf: &mut Vec<u8>) {
    let n = real::tb_world_snapshot(w, std::ptr::null_mut(), 0);
    buf.resize(n.max(0) as usize, 0);
    let m = real::tb_world_snapshot(w, buf.as_mut_ptr(), n);
    buf.truncate(m.max(0) as usize);
}

/// A's state into B: A's snapshot restored into B (tb2.c writes B's own handles back into its user data)
unsafe fn resync(w: i, w2: i) {
    if FLOOR {
        resync_floor(w);
        return;
    }
    let mut buf = Vec::new();
    snap(w, &mut buf);
    let ok = real::tb_world_restore(w2, buf.as_ptr(), buf.len() as i);
    if let Ok(dir) = std::env::var("TB_TEE_DUMP") {
        let mut b0 = Vec::new();
        snap(w2, &mut b0);
        let k = tee(|t| t.resyncs);
        if k < 3 {
            let _ = std::fs::write(format!("{dir}/r{k}-a.bin"), &buf);
            let _ = std::fs::write(format!("{dir}/r{k}-b.bin"), &b0);
        }
    }
    if ok == 0 {
        println!("TEE resync world {w}: B refused A's snapshot");
        tee(|t| t.counts[F_RESYNC] += 1);
    }
}

/// the counts so far, one line: `TEE summary worlds .. steps .. diffs .. resyncs .. | field=count ...` (fields with 0 left out)
pub fn tee_report() -> String {
    tee(|t| report(t, ""))
}

/// a summary with no difference, no error and the byte compare on
fn clean(t: &Tee) -> bool {
    t.counts.iter().sum::<u64>() == 0 && t.bytes_off == 0 && floor_unimplemented().is_empty()
}

/// `tee-floor`: the floor's calls not implemented yet, by name (empty under plain `tee`)
fn floor_unimplemented() -> Vec<(&'static str, u64)> {
    #[cfg(feature = "tee-floor")]
    return crate::floor::unimplemented_counts();
    #[cfg(not(feature = "tee-floor"))]
    Vec::new()
}

/// `tee-floor` resync: every body of world w, A's read (x, y, angle, vx, vy, w) set into B with the floor's own calls
/// (the rotation goes through the angle, so it may come back an ulp off A's: then the check after says so)
unsafe fn resync_floor(w: i) {
    let bodies: Vec<(i32, i32)> = tee(|t| {
        (0..t.bb.len() as i32).filter(|&h| get(&t.bworld, h) == w && get(&t.bb, h) >= 0).map(|h| (h, get(&t.bb, h))).collect()
    });
    let (mut r, mut r2) = ([0.0f32; 6], [0.0f32; 6]);
    // (a sleeping body set here re-solves its touching contacts with pre-solve calls: they get Quiet's answer, never
    // the room's, which answered A already; a difference came first)
    let room = hooks_now();
    let mut q = Quiet;
    hooks_put(Some(&mut q as *mut Quiet as *mut dyn Hooks));
    for (h, h2) in bodies {
        real::tb_body_read(h, r.as_mut_ptr());
        bk::tb_body_read(h2, r2.as_mut_ptr());
        // (a body B reads the same as A is left alone: setting it again through the angle could move its rotation)
        if r.map(f32::to_bits) == r2.map(f32::to_bits) {
            continue;
        }
        bk::tb_body_set_transform(h2, r[0], r[1], r[2]);
        bk::tb_body_set_velocity(h2, r[3], r[4]);
        bk::tb_body_set_angular_velocity(h2, r[5]);
    }
    hooks_put(room);
    println!("TEE resync world {w} (floor): A's body reads set into B");
}

/// the first step with a difference so far, as (A's world, step)
pub fn tee_first_diff() -> Option<(i32, u64)> {
    tee(|t| t.first_diff)
}

fn report(t: &Tee, at: &str) -> String {
    let total: u64 = t.counts.iter().sum();
    let mut s = format!(
        "TEE summary{at} worlds {} live-worlds {} steps {} bodies-compared {} contacts-compared {} hook-calls-replayed {} snapshot-bytes-compared {} nudges {} differing-fields {} differing-steps {} resyncs {} queries-compared {} MEMORY differing in compares, by field {:?} unmasked-compares {} broad-phase-compares {} broad-phase-ns-per-compare {} a-width {} overflow-steps {} overflow-constraints {} joints-compared {} awake-reads-compared {} counts-compared {} counts-shared {} scratch-compared {} warm-loads {} call-hooks-replayed {} |",
        t.worlds_seen, t.live.len(), t.stat_steps, t.stat_bodies, t.stat_contacts, t.stat_hooks, t.stat_bytes, t.nudged, total, t.diff_ticks, t.resyncs,
        t.stat_queries, t.masked_by_name, t.unmasked, t.bp_compares, t.bp_ns / t.bp_compares.max(1),
        unsafe { b2GetSIMDWidth() },
        t.ov_steps,
        t.ov_contacts,
        t.stat_joints,
        t.stat_awake_reads,
        t.stat_counts,
        t.stat_counts_shared,
        t.stat_scratch,
        t.stat_warm_loads,
        t.stat_call_hooks
    );
    for (k, n) in t.counts.iter().enumerate() {
        if *n > 0 {
            s += &format!(" {}={n}", FIELDS[k]);
        }
    }
    if let (true, Some(fb)) = (FLOOR, &t.first_body) {
        s += &format!(" first body difference: {fb};");
    }
    if t.stat_counts_shared > 0 {
        s += &format!(" counts compares skipped {} (another thread made a world; run alone to compare);", t.stat_counts_shared);
    }
    let unimpl = floor_unimplemented();
    for (name, n) in &unimpl {
        s += &format!(" floor: unimplemented {name} x{n};");
    }
    #[cfg(feature = "tee-floor")]
    for (name, n) in crate::floor::note_counts() {
        s += &format!(" floor: note {name} x{n};");
    }
    #[cfg(feature = "tee-floor")]
    {
        let (sw, st, tc, im, pc) = crate::floor::ccd_counts();
        s += &format!(" floor: continuous swept-bodies {sw} steps {st} toi-calls {tc} impacts {im} precont-calls {pc};");
    }
    #[cfg(feature = "tee-floor")]
    for (name, fw, fs) in crate::floor::unimplemented_first() {
        s += &format!(" floor: first {name} at B world {fw} step {fs};");
    }
    if FLOOR {
        s += " bytes compare: not applicable (floor)";
    }
    if t.bytes_off > 0 {
        s += &format!(" bytes compare off: NOT a zero ({} compares without it)", t.bytes_off);
    } else if total == 0 && unimpl.is_empty() {
        s += " none";
    }
    s
}

// ------------------------------------------------------------------ the summary at the end, on every path

use std::sync::atomic::{AtomicBool, AtomicU64, Ordering::SeqCst};
/// tee threads that made a world, and those whose end summary printed; any end summary not clean
static TEE_USED: AtomicU64 = AtomicU64::new(0);
static TEE_ENDED: AtomicU64 = AtomicU64::new(0);
static TEE_BAD: AtomicBool = AtomicBool::new(false);

/// the end summary of this thread's tee, once
fn end_summary(t: &mut Tee) {
    if t.used && !t.ended {
        t.ended = true;
        println!("{}", report(t, " at exit"));
        if !clean(t) {
            TEE_BAD.store(true, SeqCst);
        }
        TEE_ENDED.fetch_add(1, SeqCst);
    }
}

/// a thread's tee goes away at the thread's end (on Linux also the main thread's, inside `exit`, before atexit's hooks)
impl Drop for Tee {
    fn drop(&mut self) {
        end_summary(self);
    }
}

/// the first world on a thread: its summary is owed; the process hook is set once
fn mark_used(t: &mut Tee) {
    if !t.used {
        t.used = true;
        t.ended = false;
        TEE_USED.fetch_add(1, SeqCst);
        #[cfg(all(not(test), unix))]
        {
            static HOOK: std::sync::Once = std::sync::Once::new();
            HOOK.call_once(|| unsafe {
                atexit(at_exit);
            });
        }
    }
}

#[cfg(all(not(test), unix))]
extern "C" {
    fn atexit(cb: extern "C" fn()) -> i;
    fn _exit(code: i) -> !;
    fn fflush(f: *mut std::ffi::c_void) -> i;
}

/// at process end (main's return, `process::exit`, a panic's unwind out of main): this thread's summary if not printed
/// yet; then a summary still owed (a tee thread alive) exits 98, a summary not clean exits 97
#[cfg(all(not(test), unix))]
extern "C" fn at_exit() {
    let _ = TEE.try_with(|t| {
        if let Ok(mut t) = t.try_borrow_mut() {
            end_summary(&mut t);
        }
    });
    let (used, ended) = (TEE_USED.load(SeqCst), TEE_ENDED.load(SeqCst));
    let code = if used > ended {
        println!("TEE no summary from {} of {used} tee threads (still running at exit): NOT a zero, exit 98", used - ended);
        98
    } else if TEE_BAD.load(SeqCst) {
        println!("TEE summary counts differences or errors: exit 97");
        97
    } else {
        return;
    };
    use std::io::Write;
    let _ = std::io::stdout().flush();
    let _ = std::io::stderr().flush();
    unsafe {
        fflush(std::ptr::null_mut());
        _exit(code);
    }
}

// ------------------------------------------------------------------ the calls, by tb2.rs's names

extern "C" {
    /// simd.c 99: the contact solver width every world made after it takes (physics_world.c 281); 8 falls back to 4
    /// on a CPU without AVX2
    fn b2SetSIMDWidth(width: i);
    /// simd.c 86: the width worlds are made with (the summary's a-width)
    fn b2GetSIMDWidth() -> i;
}
fn a_width_once() {
    static ONCE: std::sync::Once = std::sync::Once::new();
    ONCE.call_once(|| {
        if let Some(w) = std::env::var("TB_TEE_A_WIDTH").ok().and_then(|s| s.parse::<i>().ok()) {
            assert!(w == 4 || w == 8, "TB_TEE_A_WIDTH: 4 or 8");
            unsafe { b2SetSIMDWidth(w) };
            eprintln!("TEE A width set to {w}");
        }
    });
}

pub unsafe fn tb_world_create(gx: f, gy: f, hertz: f, damping: f, push_max: f, rest_threshold: f, max_speed: f, sleep: i, continuous: i) -> i {
    a_width_once();
    let w = real::tb_world_create(gx, gy, hertz, damping, push_max, rest_threshold, max_speed, sleep, continuous);
    let w2 = bk::tb_world_create(gx, gy, hertz, damping, push_max, rest_threshold, max_speed, sleep, continuous);
    assert!(FLOOR || w < 0 || w2 != w, "tee: A and B are one world");
    if w >= 0 && w2 < 0 {
        check_ret(F_CREATE, "world create (B not made)", 1, 0);
    }
    if w < 0 && w2 >= 0 {
        bk::tb_world_destroy(w2);
        check_ret(F_CREATE, "world create (A not made)", 0, 1);
    }
    tee(|t| {
        if w >= 0 {
            mark_used(t);
            put(&mut t.wb, w, w2);
            put(&mut t.wrev, w2, w);
            t.live.push(w);
            t.live_worlds = t.live.len();
            t.worlds_seen += 1;
            let k = w as usize;
            if t.steps.len() <= k {
                t.steps.resize(k + 1, 0);
            }
            t.steps[k] = 0;
        }
    });
    w
}
pub unsafe fn tb_world_destroy(w: i) {
    let w2 = wb(w);
    real::tb_world_destroy(w);
    if w2 >= 0 {
        bk::tb_world_destroy(w2);
    }
    let last = tee(|t| {
        for h in 0..t.bworld.len() {
            if t.bworld[h] == w {
                t.bworld[h] = -1;
                put(&mut t.bb, h as i32, -1);
            }
        }
        put(&mut t.wb, w, -1);
        put(&mut t.wrev, w2, -1);
        let was = t.live.len();
        t.live.retain(|&x| x != w);
        t.live_worlds = t.live.len();
        was > t.live.len() && t.live.is_empty()
    });
    if last {
        println!("{}", tee_report());
    }
}
macro_rules! both_w {
    ($($name:ident($($a:ident: $t:ty),*);)*) => {$(
        pub unsafe fn $name(w: i, $($a: $t),*) {
            real::$name(w, $($a),*);
            let w2 = wb(w);
            if w2 >= 0 { bk::$name(w2, $($a),*); }
        }
    )*};
}
both_w! {
    tb_world_set_flags(flags: i);
    tb_world_set_rigid_damping(zeta: f);
    tb_world_set_gravity(gx: f, gy: f);
    tb_world_tuning(hertz: f, damping: f, push_max: f);
    tb_world_restitution_threshold(v: f);
    tb_world_warm_starting(on: i);
}
/// `tee-floor`: the shape def and the length units are C globals both A's engine and the floor read: set in both
#[cfg(feature = "tee-floor")]
pub unsafe fn tb_def(density: f, friction: f, restitution: f, cat: i, mask: i, group: i, flags: i) {
    real::tb_def(density, friction, restitution, cat, mask, group, flags);
    bk::tb_def(density, friction, restitution, cat, mask, group, flags);
}
#[cfg(feature = "tee-floor")]
pub unsafe fn tb_set_length_units(u: f) {
    real::tb_set_length_units(u);
    bk::tb_set_length_units(u);
}
pub unsafe fn tb_world_step(w: i, dt: f, substeps: i) {
    step2(w, dt, substeps, None)
}
pub unsafe fn tb_world_step_read(w: i, dt: f, substeps: i, hs: *const i, n: i, out: *mut f) {
    step2(w, dt, substeps, Some((hs, n, out)))
}
pub unsafe fn tb_world_restore(w: i, buf: *const u8, n: i) -> i {
    let r = real::tb_world_restore(w, buf, n);
    let w2 = wb(w);
    if w2 >= 0 {
        let r2 = bk::tb_world_restore(w2, buf, n);
        check_ret(F_RET, &format!("world {w} restore"), r, r2);
    }
    r
}

// ------------------------------------------------------------------ ray casts and overlap queries on both worlds

/// one ray or query callback: shape (A's handle; B's mapped back), point, normal (ray), fraction bits, the answer given
#[derive(Clone, Copy, Default, PartialEq)]
struct QCall {
    s: i32,
    v: [u32; 5],
    ret: u32,
}
thread_local! {
    static QA: RefCell<Vec<QCall>> = const { RefCell::new(Vec::new()) };
    static QB: RefCell<Vec<QCall>> = const { RefCell::new(Vec::new()) };
}
/// A's cast or query: the room's hooks answer, each call recorded
struct QRecord {
    inner: Option<*mut dyn Hooks>,
}
impl Hooks for QRecord {
    fn presolve(&mut self, w: i32, a: i32, b: i32) -> i32 {
        inner(self.inner).presolve(w, a, b)
    }
    fn precont(&mut self, w: i32, a: i32, b: i32, px: f32, py: f32, nx: f32, ny: f32) -> bool {
        inner(self.inner).precont(w, a, b, px, py, nx, ny)
    }
    fn ray(&mut self, s: i32, px: f32, py: f32, nx: f32, ny: f32, fr: f32) -> f32 {
        let r = inner(self.inner).ray(s, px, py, nx, ny, fr);
        QA.with(|q| q.borrow_mut().push(QCall { s, v: [px, py, nx, ny, fr].map(f32::to_bits), ret: r.to_bits() }));
        r
    }
    fn query(&mut self, s: i32) -> bool {
        let r = inner(self.inner).query(s);
        QA.with(|q| q.borrow_mut().push(QCall { s, v: [0; 5], ret: r as u32 }));
        r
    }
}
/// B's cast or query: call k gets A's answer to call k (none: go on), each call recorded with A's shape handle
struct QReplay;
impl QReplay {
    fn answer(c: QCall) -> Option<u32> {
        let k = QB.with(|q| {
            let mut q = q.borrow_mut();
            q.push(c);
            q.len() - 1
        });
        QA.with(|q| q.borrow().get(k).map(|a| a.ret))
    }
}
impl Hooks for QReplay {
    fn presolve(&mut self, _: i32, _: i32, _: i32) -> i32 {
        panic!("tee: a pre-solve inside B's query")
    }
    fn precont(&mut self, _: i32, _: i32, _: i32, _: f32, _: f32, _: f32, _: f32) -> bool {
        panic!("tee: a pre-contact inside B's query")
    }
    fn ray(&mut self, s: i32, px: f32, py: f32, nx: f32, ny: f32, fr: f32) -> f32 {
        let s = tee(|t| get(&t.srev, s));
        QReplay::answer(QCall { s, v: [px, py, nx, ny, fr].map(f32::to_bits), ret: 0 }).map_or(fr, f32::from_bits)
    }
    fn query(&mut self, s: i32) -> bool {
        let s = tee(|t| get(&t.srev, s));
        QReplay::answer(QCall { s, v: [0; 5], ret: 0 }).map_or(true, |r| r != 0)
    }
}
/// runs `a` (A, the room's hooks, recorded), then `b` (B, A's answers), then compares the two call lists
unsafe fn query2(w: i, ray: bool, a: impl FnOnce(i), b: impl FnOnce(i)) {
    QA.with(|q| q.borrow_mut().clear());
    QB.with(|q| q.borrow_mut().clear());
    let room = hooks_now();
    let mut rec = QRecord { inner: room };
    hooks_put(Some(&mut rec as *mut QRecord as *mut dyn Hooks));
    a(w);
    hooks_put(room);
    let w2 = wb(w);
    if w2 < 0 {
        return;
    }
    let mut rep = QReplay;
    hooks_put(Some(&mut rep as *mut QReplay as *mut dyn Hooks));
    b(w2);
    hooks_put(room);
    let (qa, qb) = (QA.with(|q| q.take()), QB.with(|q| q.take()));
    tee(|t| {
        t.stat_queries += 1;
        let step = t.steps.get(w as usize).copied().unwrap_or(0);
        let nm = if ray { "ray cast" } else { "overlap query" };
        let body = |t: &Tee, s: i32| get(&t.sbody, s);
        if ray {
            if qa.is_empty() != qb.is_empty() || qa.len() != qb.len() {
                t.diff(F_RAY_HIT, &format!("{nm}: calls A {} B {}", qa.len(), qb.len()), qa.len() as u32, qb.len() as u32);
            }
            for (k, (x, y)) in qa.iter().zip(&qb).enumerate() {
                let what = format!("{nm} call {k} shape {} body {}", x.s, body(t, x.s));
                let (bx, by) = (body(t, x.s), body(t, y.s));
                if x.s != y.s || bx != by {
                    t.diff(F_RAY_BODY, &format!("{what} (B shape {} body {by})", y.s), x.s as u32, y.s as u32);
                }
                for (f, r) in [(F_RAY_POINT, 0..2), (F_RAY_NORMAL, 2..4), (F_RAY_FR, 4..5)] {
                    for j in r {
                        if x.v[j] != y.v[j] {
                            t.diff(f, &format!("{what} word {j}"), x.v[j], y.v[j]);
                        }
                    }
                }
            }
        } else {
            let (sa, sbv): (Vec<i32>, Vec<i32>) = (qa.iter().map(|c| c.s).collect(), qb.iter().map(|c| c.s).collect());
            let (mut ua, mut ub) = (sa.clone(), sbv.clone());
            ua.sort_unstable();
            ub.sort_unstable();
            if ua != ub {
                let what = format!("{nm}: shapes A {sa:?} B {sbv:?}");
                t.diff(F_Q_SET, &what, sa.len() as u32, sbv.len() as u32);
            } else if sa != sbv {
                t.diff(F_Q_ORDER, &format!("{nm}: order A {sa:?} B {sbv:?}"), sa.len() as u32, sbv.len() as u32);
            }
        }
        flush_tick(t, w, step);
    });
}
pub unsafe fn tb_world_raycast(w: i, x: f, y: f, dx: f, dy: f, cat: i, mask: i) {
    query2(w, true, |w| real::tb_world_raycast(w, x, y, dx, dy, cat, mask), |w2| bk::tb_world_raycast(w2, x, y, dx, dy, cat, mask))
}
pub unsafe fn tb_world_query(w: i, x0: f, y0: f, x1: f, y1: f, cat: i, mask: i) {
    query2(w, false, |w| real::tb_world_query(w, x0, y0, x1, y1, cat, mask), |w2| bk::tb_world_query(w2, x0, y0, x1, y1, cat, mask))
}

pub unsafe fn tb_body_create(w: i, ty: i, x: f, y: f, angle: f, lin: f, ang: f, gs: f, flags: i) -> i {
    let h = real::tb_body_create(w, ty, x, y, angle, lin, ang, gs, flags);
    let w2 = wb(w);
    if w2 < 0 {
        return h;
    }
    let h2 = bk::tb_body_create(w2, ty, x, y, angle, lin, ang, gs, flags);
    check_ret(F_CREATE, &format!("world {w} body create"), (h >= 0) as i32, (h2 >= 0) as i32);
    if h >= 0 {
        assert!(FLOOR || h2 != h, "tee: A and B share a body handle");
        tee(|t| {
            put(&mut t.bb, h, h2);
            put(&mut t.bworld, h, w);
        });
    }
    h
}
fn forget_body(h: i) {
    tee(|t| {
        put(&mut t.bb, h, -1);
        put(&mut t.bworld, h, -1);
        for s in 0..t.sbody.len() {
            if t.sbody[s] == h {
                t.sbody[s] = -1;
                put(&mut t.sb, s as i32, -1);
            }
        }
    });
}
pub unsafe fn tb_body_destroy(h: i) {
    let h2 = bb(h);
    real::tb_body_destroy(h);
    if h2 >= 0 {
        bk::tb_body_destroy(h2);
    }
    forget_body(h);
}
pub unsafe fn destroy_body(w: i, h: i) -> bool {
    if h < 0 {
        return false;
    }
    let ok = unsafe { real::tb_body_world(h) } == w;
    debug_assert!(ok, "tb2: body {h} destroyed by world {w}, not its own");
    if ok {
        unsafe { tb_body_destroy(h) };
    }
    ok
}
/// tb2.rs destroy_shape, with the tee's destroy
pub unsafe fn destroy_shape(w: i, h: i, update_mass: i) -> bool {
    if h < 0 {
        return false;
    }
    let ok = unsafe { real::tb_shape_world(h) } == w;
    debug_assert!(ok, "tb2: shape {h} destroyed by world {w}, not its own");
    if ok {
        unsafe { tb_shape_destroy(h, update_mass) };
    }
    ok
}
pub unsafe fn tb_body_is_awake(h: i) -> i {
    let a = real::tb_body_is_awake(h);
    let h2 = bb(h);
    if h2 >= 0 {
        let b = bk::tb_body_is_awake(h2);
        tee(|t| t.stat_awake_reads += 1);
        check_ret(F_RET, &format!("body {h} is_awake"), a, b);
    }
    a
}
/// M4 surface item 2: tb2.c tb_counts (A's, the room reads it) and, under `tee-floor`, the floor's from its own
/// handle tables, each of the 11 numbers compared under call.return, when this thread is the only one in the process
/// that made a world (else counted as counts-shared: A's tables then hold other threads' handles)
pub fn raw_counts() -> [i; 11] {
    let mut a = [0 as i; 11];
    unsafe { real::tb_counts(a.as_mut_ptr()) };
    let mut b = [0 as i; 11];
    unsafe { bk::tb_counts(b.as_mut_ptr()) };
    let alone = tee(|t| t.used) && TEE_USED.load(SeqCst) == 1;
    if !alone {
        tee(|t| t.stat_counts_shared += 1);
        return a;
    }
    tee(|t| t.stat_counts += 1);
    const NAMES: [&str; 11] = ["worlds", "bodies in use", "bodies length", "bodies capacity", "shapes in use", "shapes length", "shapes capacity", "joints in use", "joints length", "joints capacity", "per-body capacity"];
    for k in 0..11 {
        check_ret(F_RET, &format!("counts {}", NAMES[k]), a[k], b[k]);
    }
    a
}
/// tb2.rs counts, from the compared raw_counts
pub fn counts() -> serde_json::Value {
    let c = raw_counts();
    serde_json::json!({ "worlds": c[0], "bodies": [c[1], c[2], c[3]], "shapes": [c[4], c[5], c[6]], "joints": [c[7], c[8], c[9]] })
}
/// a body call outside a step, through the hooks as a step goes: tb_body_set_transform on a sleeping
/// body re-solves its touching contacts (tb2.c 1056 tbRefreshSleeping; the floor's island::refresh_sleeping), each
/// with a pre-solve call. A's calls go to the room, recorded; B's get A's answers through B's own scratch (Replay)
/// and are compared (pair, input, count), then B's scratch against A's. Before, B's calls went to the room live: the
/// room answered twice, and from item 3 on (B's own scratch) it read A's last manifold from tb2.c's buffer while the
/// floor read the overrides from its own (the two layers-cannon games, M4 item 3)
unsafe fn both_hooked(name: &str, h: i, a: impl FnOnce(), b: impl FnOnce(i)) {
    let room = hooks_now();
    // (a step's list is the tee's own; this call is never inside a step, but keep it whole)
    let (recs, cur) = tee(|t| (std::mem::take(&mut t.recs), std::mem::replace(&mut t.cur, 0)));
    let s0: [f32; 64] = scratch()[..64].try_into().unwrap();
    let mut rec = Record { inner: room };
    hooks_put(Some(&mut rec as *mut Record as *mut dyn Hooks));
    a();
    hooks_put(room);
    let s1: [f32; 64] = scratch()[..64].try_into().unwrap();
    let h2 = bb(h);
    let n = tee(|t| t.recs.len());
    if h2 >= 0 {
        if n > 0 {
            b_scratch()[..64].copy_from_slice(&s0);
        }
        let mut rep = Replay;
        hooks_put(Some(&mut rep as *mut Replay as *mut dyn Hooks));
        b(h2);
        hooks_put(room);
        let sb1: [f32; 64] = b_scratch()[..64].try_into().unwrap();
        tee(|t| {
            if t.cur > 0 || n > 0 {
                let w = get(&t.bworld, h);
                let step = t.steps.get(w.max(0) as usize).copied().unwrap_or(0);
                if t.stat_call_hooks == 0 {
                    println!("TEE call hooks: {name} body {h} world {w} step {step}: A {n} calls, B {}", t.cur);
                }
                t.stat_call_hooks += n as u64;
                if t.cur < n {
                    let r = t.recs[t.cur];
                    let what = format!("{name} body {h} hook calls: B made {} of A's {n}; A's next: kind {} shapes {},{}", t.cur, r.kind, r.a, r.b);
                    t.diff(F_PS_N, &what, n as u32, t.cur as u32);
                }
                for k in 0..64 {
                    if sb1[k].to_bits() != s1[k].to_bits() {
                        t.diff(F_PS_IN, &format!("{name} body {h} scratch[{k}] after the call"), s1[k].to_bits(), sb1[k].to_bits());
                    }
                }
                flush_tick(t, w, step);
            }
        });
        // (tb2.c's buffer as A's call left it: plain tee's B wrote the same one)
        scratch()[..64].copy_from_slice(&s1);
    }
    tee(|t| {
        t.recs = recs;
        t.cur = cur;
    });
}
macro_rules! both_b {
    ($($name:ident($($a:ident: $t:ty),*);)*) => {$(
        pub unsafe fn $name(h: i, $($a: $t),*) {
            both_hooked(stringify!($name), h, || real::$name(h, $($a),*), |h2| bk::$name(h2, $($a),*));
        }
    )*};
}
both_b! {
    tb_body_set_transform(x: f, y: f, angle: f);
    tb_body_set_velocity(vx: f, vy: f);
    tb_body_set_angular_velocity(w: f);
    tb_body_apply_impulse(ix: f, iy: f, px: f, py: f, wake: i);
    tb_body_apply_force(fx: f, fy: f, px: f, py: f, wake: i);
    tb_body_apply_force_center(fx: f, fy: f, wake: i);
    tb_body_apply_torque(t: f, wake: i);
    tb_body_apply_angular_impulse(t: f, wake: i);
    tb_body_set_damping(lin: f, ang: f);
    tb_body_set_gravity_scale(g: f);
    tb_body_set_type(ty: i);
    tb_body_enable(on: i);
    tb_body_set_awake(on: i);
    tb_body_set_sleep_threshold(v: f);
    tb_body_set_rest_rule(on: i);
    tb_body_set_bullet(on: i);
    tb_body_set_sleep(on: i);
    tb_body_set_recycling(on: i);
    tb_body_set_fixed_rotation(on: i);
    tb_body_set_mass(mass: f, cx: f, cy: f, inertia: f);
    tb_body_reset_mass();
}
/// A's records (A's shape handles) into A; the same with B's shape handles into B
pub unsafe fn tb_body_warm_load(h: i, recs: *const f, n: i) {
    real::tb_body_warm_load(h, recs, n);
    let h2 = bb(h);
    if h2 < 0 {
        return;
    }
    tee(|t| t.stat_warm_loads += 1);
    if n <= 0 {
        // (no records: every contact of the body starts cold, on both sides)
        bk::tb_body_warm_load(h2, std::ptr::null(), 0);
        return;
    }
    let mut r2 = std::slice::from_raw_parts(recs, n as usize * 9).to_vec();
    for k in 0..n as usize {
        r2[k * 9] = sb(r2[k * 9] as i32) as f32;
        r2[k * 9 + 1] = sb(r2[k * 9 + 1] as i32) as f32;
    }
    bk::tb_body_warm_load(h2, r2.as_ptr(), n);
}

fn shape_made(b: i, s: i, s2: i) -> i {
    let b2 = bb(b);
    if b2 < 0 {
        return s;
    }
    check_ret(F_CREATE, &format!("body {b} shape create"), (s >= 0) as i32, (s2 >= 0) as i32);
    if s >= 0 && s2 >= 0 {
        assert!(FLOOR || s2 != s, "tee: A and B share a shape handle");
        tee(|t| {
            put(&mut t.sb, s, s2);
            put(&mut t.sbody, s, b);
            put(&mut t.srev, s2, s);
        });
    }
    s
}
macro_rules! shape_mk {
    ($($name:ident($($a:ident: $t:ty),*);)*) => {$(
        pub unsafe fn $name(b: i, $($a: $t),*) -> i {
            let s = real::$name(b, $($a),*);
            let b2 = bb(b);
            let s2 = if b2 >= 0 { bk::$name(b2, $($a),*) } else { -1 };
            shape_made(b, s, s2)
        }
    )*};
}
shape_mk! {
    tb_shape_circle(cx: f, cy: f, r: f);
    tb_shape_capsule(x1: f, y1: f, x2: f, y2: f, r: f);
    tb_shape_segment(x1: f, y1: f, x2: f, y2: f);
    tb_shape_polygon(pts: *const f, n: i, radius: f);
}
pub unsafe fn tb_shape_destroy(h: i, update_mass: i) {
    let h2 = sb(h);
    real::tb_shape_destroy(h, update_mass);
    if h2 >= 0 {
        bk::tb_shape_destroy(h2, update_mass);
    }
    tee(|t| {
        put(&mut t.sb, h, -1);
        put(&mut t.sbody, h, -1);
    });
}
macro_rules! both_s {
    ($($name:ident($($a:ident: $t:ty),*);)*) => {$(
        pub unsafe fn $name(h: i, $($a: $t),*) {
            real::$name(h, $($a),*);
            let h2 = sb(h);
            if h2 >= 0 { bk::$name(h2, $($a),*); }
        }
    )*};
}
both_s! {
    tb_shape_set_material(friction: f, restitution: f);
    tb_shape_set_filter(cat: i, mask: i, group: i);
    tb_shape_set_density(d: f, update_mass: i);
    tb_shape_set_presolve(on: i);
    tb_shape_set_fast(on: i);
    tb_shape_set_tangent_speed(s: f);
}

fn joint_made(a: i, j: i, j2: i) -> i {
    if bb(a) < 0 {
        return j;
    }
    check_ret(F_CREATE, &format!("body {a} joint create"), (j >= 0) as i32, (j2 >= 0) as i32);
    if j >= 0 {
        tee(|t| {
            put(&mut t.jb, j, j2);
            let w = get(&t.bworld, a);
            put(&mut t.jworld, j, w);
        });
    }
    j
}
pub unsafe fn tb_joint_revolute(a: i, b: i, ax: f, ay: f, bx: f, by: f, ref_angle: f, limit: i, lo: f, hi: f, motor: i, speed: f, max_torque: f, collide: i) -> i {
    let j = real::tb_joint_revolute(a, b, ax, ay, bx, by, ref_angle, limit, lo, hi, motor, speed, max_torque, collide);
    let j2 = if bb(a) >= 0 { bk::tb_joint_revolute(bb(a), bb(b), ax, ay, bx, by, ref_angle, limit, lo, hi, motor, speed, max_torque, collide) } else { -1 };
    joint_made(a, j, j2)
}
pub unsafe fn tb_joint_prismatic(a: i, b: i, ax: f, ay: f, bx: f, by: f, axis_angle: f, ref_angle: f, limit: i, lo: f, hi: f, motor: i, speed: f, max_force: f, collide: i) -> i {
    let j = real::tb_joint_prismatic(a, b, ax, ay, bx, by, axis_angle, ref_angle, limit, lo, hi, motor, speed, max_force, collide);
    let j2 = if bb(a) >= 0 { bk::tb_joint_prismatic(bb(a), bb(b), ax, ay, bx, by, axis_angle, ref_angle, limit, lo, hi, motor, speed, max_force, collide) } else { -1 };
    joint_made(a, j, j2)
}
pub unsafe fn tb_joint_weld(a: i, b: i, ax: f, ay: f, bx: f, by: f, ref_angle: f, collide: i) -> i {
    let j = real::tb_joint_weld(a, b, ax, ay, bx, by, ref_angle, collide);
    let j2 = if bb(a) >= 0 { bk::tb_joint_weld(bb(a), bb(b), ax, ay, bx, by, ref_angle, collide) } else { -1 };
    joint_made(a, j, j2)
}
macro_rules! both_j {
    ($($name:ident($($a:ident: $t:ty),*);)*) => {$(
        pub unsafe fn $name(h: i, $($a: $t),*) {
            real::$name(h, $($a),*);
            let h2 = jb(h);
            if h2 >= 0 { bk::$name(h2, $($a),*); }
        }
    )*};
}
both_j! {
    tb_joint_destroy();
    tb_revolute_motor(on: i, speed: f, max_torque: f);
    tb_revolute_limits(on: i, lo: f, hi: f);
    tb_prismatic_motor(on: i, speed: f, max_force: f);
}

// (plain `tee` only: these tests plant into B through Box2D's own calls and read B's Box2D image, so under `tee-floor`,
// where B is the floor, they would test the wrong engine; their floor equivalents are in floor/fix_tests.rs)
#[cfg(all(test, not(feature = "tee-floor")))]
#[path = "tb2tee_tests.rs"]
mod tests;
