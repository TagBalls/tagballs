//! The 10,000-tick hash scene (invariant 5), outside `cfg(test)` so the wasm32 module runs the very same code
//! (room-wasm with its `space` feature: `space_scene_new`, `space_scene_step` below; room-wasm/tools/space-hash.mjs).
use super::*;

/// the open map of the scene (server-rs/maps)
pub const OPEN: &str = include_str!("../../maps/abgame-ctf.json");

pub struct Rng(pub u64);
impl Rng {
    pub fn f(&mut self) -> f32 {
        self.0 ^= self.0 >> 12;
        self.0 ^= self.0 << 25;
        self.0 ^= self.0 >> 27;
        (self.0.wrapping_mul(0x2545_F491_4F6C_DD1D) >> 40) as f32 / (1u64 << 24) as f32
    }
    pub fn r(&mut self, a: f32, b: f32) -> f32 {
        a + (b - a) * self.f()
    }
}

/// 8 balls dropped and thrown, 20 boxes, on the open map; the balls thrown again at 2,000, 5,000 and 8,000
pub fn scene() -> (Space, Vec<RigidBodyHandle>) {
    let m: serde_json::Value = serde_json::from_str(OPEN).unwrap();
    let grid = grid_of(&m);
    let (mut s, _) = Space::from_map(&m);
    let mut rng = Rng(0x9E37_79B9_7F4A_7C15);
    let open: Vec<(usize, usize)> = grid.iter().enumerate().flat_map(|(y, r)| r.iter().enumerate().filter(|&(_, &c)| c == '.').map(move |(x, _)| (x, y))).collect();
    let mut balls = vec![];
    for i in 0..8 {
        let (x, y) = open[(i * 37 + 11) % open.len()];
        let v = if i % 2 == 0 { [0.0, 0.0, 0.0] } else { [rng.r(-8.0, 8.0), rng.r(-8.0, 8.0), rng.r(0.0, 4.0)] };
        balls.push(s.add_ball([x as f32 + 0.5, y as f32 + 0.5, rng.r(1.0, 4.0)], v));
    }
    for i in 0..20 {
        let (x, y) = open[(i * 53 + 5) % open.len()];
        s.add_box([x as f32 + 0.5, y as f32 + 0.5, rng.r(0.5, 3.0)], 0.3);
    }
    (s, balls)
}

pub fn rethrow(s: &mut Space, balls: &[RigidBodyHandle]) {
    if matches!(s.tick, 2000 | 5000 | 8000) {
        let k = s.tick as f32 / 1000.0;
        for (i, &h) in balls.iter().enumerate() {
            let a = i as f32;
            s.w.bodies[h].set_linvel(Vector::new(6.0 - a * 1.5, k - a, 5.0), true);
        }
    }
}

/// one tick of the scene: the rethrow, the step, the hash
pub fn tick(s: &mut Space, balls: &[RigidBodyHandle]) -> u64 {
    rethrow(s, balls);
    s.step();
    s.hash()
}

/// the module's side (wasm32 only; one scene per instance, the page and Node are one thread)
#[cfg(target_arch = "wasm32")]
mod wasm {
    use super::*;
    use std::sync::Mutex;
    static SCENE: Mutex<Option<(Space, Vec<RigidBodyHandle>)>> = Mutex::new(None);

    #[no_mangle]
    pub extern "C" fn space_scene_new() {
        // (room-wasm's panic hook, lib.rs hook: a panic's message to the page's room_panic)
        crate::hook();
        *SCENE.lock().unwrap() = Some(scene());
    }

    /// one tick; returns its hash (an i64 to JavaScript, read as unsigned)
    #[no_mangle]
    pub extern "C" fn space_scene_step() -> u64 {
        let mut g = SCENE.lock().unwrap();
        let (s, b) = g.as_mut().expect("space_scene_new first");
        tick(s, b)
    }

    /// the ring (U4): a save of the scene into a ring of RING snapshots, oldest out; returns the ring's length
    static SAVES: Mutex<Vec<Snapshot>> = Mutex::new(Vec::new());
    #[no_mangle]
    pub extern "C" fn space_scene_save() -> u32 {
        let g = SCENE.lock().unwrap();
        let (s, _) = g.as_ref().expect("space_scene_new first");
        let mut r = SAVES.lock().unwrap();
        if r.len() == super::super::RING {
            r.remove(0);
        }
        r.push(s.save());
        r.len() as u32
    }

    static BODY: Mutex<[f32; 13]> = Mutex::new([0.0; 13]);

    /// one body's 13 floats (position, rotation x y z w, velocity, spin) at the scene's current tick: a pointer to them
    /// in the module's memory, 0 past the last body
    #[no_mangle]
    pub extern "C" fn space_scene_body(i: u32) -> *const f32 {
        let g = SCENE.lock().unwrap();
        let (s, _) = g.as_ref().expect("space_scene_new first");
        let Some((_, rb)) = s.w.bodies.iter().nth(i as usize) else { return std::ptr::null() };
        let (t, q, v, a) = (rb.translation(), rb.rotation().to_array(), rb.linvel(), rb.angvel());
        let mut out = BODY.lock().unwrap();
        *out = [t.x, t.y, t.z, q[0], q[1], q[2], q[3], v.x, v.y, v.z, a.x, a.y, a.z];
        out.as_ptr()
    }
}
