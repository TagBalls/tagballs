use crate::room::{self, Player, Room};
use crate::sim::{Body, Contact};

/// floats per warm-start record (tb2.c TB_WARM: shape A, shape B, count, then id, normal and tangent impulse twice)
const WARM: usize = 9;

struct Saved {
    tick: u32,
    score: [u32; 2],
    feats: Vec<(u32, u32)>,
    carrier: Vec<(i32, u8)>,
    cps: room::cps::TeamCps,
    /// the player, its loadout and messages' state left out (the room's own kept, as runSolver.ts's PLAYER_KEYS)
    player: Player,
    body: Body,
    canned: bool,
    /// the ball's contacts, newest first (B3Body.contactList's order), each with its warm start (count and 2 points)
    contacts: Vec<(Contact, Option<[f32; 7]>)>,
}

static mut STORE: Vec<Saved> = Vec::new();
/// the scripted ball's id
static mut SCRIPT: u8 = 0;
static mut WARM_BUF: [f32; 64 * WARM] = [0.0; 64 * WARM];

fn room() -> &'static mut Room {
    &mut crate::b().room
}
fn me(room: &Room) -> Option<usize> {
    room.index_of(unsafe { SCRIPT })
}
fn on_body(room: &Room, s: i32, h: i32) -> bool {
    room.sim.shapes.get(s as usize).and_then(|x| x.as_ref()).map_or(false, |x| x.body == h)
}

#[no_mangle]
pub extern "C" fn room_sv_bot(team: u32) -> i32 {
    let room = room();
    // (runSolver.ts makeRoom: setRules({}), every empty orb picking its next powerup again (the room's random), then
    // timeBots before addBot, so its spawn starts a run)
    room.set_rules(serde_json::Map::new());
    room.runs.time_bots = true;
    let name = room.bot_name();
    let Some(id) = room.add_bot(team as u8, &name) else { return 0 };
    // (its keys are the page's: think() returns them; no brain link asks for any)
    room.brain = None;
    unsafe { SCRIPT = id };
    id as i32
}

#[no_mangle]
pub extern "C" fn room_sv_step(keys: u32) -> u32 {
    let room = room();
    if let Some(i) = me(room) {
        room.players[i].keys = keys & 0xffff;
    }
    room.runs.finished = None;
    room.step();
    // (World isn't here, as room_step: what would go to it dropped, custom maps answered none, nothing sent)
    room.rec.out = None;
    room.kudos.asks.clear();
    room.ranked.open_seats.clear();
    room.golden_asks.clear();
    room.custom.m.noshow.clear();
    room.party.ask = false;
    for (n, _, _) in room.custom_asks() {
        room.custom_map_answer(n, None);
    }
    room.closes.clear();
    room.out.clear();
    room.end_out = None;
    room.potg_out = None;
    room.tick
}

#[no_mangle]
pub extern "C" fn room_sv_ball() -> u32 {
    let room = room();
    let mut v = [0f64; 10];
    if let Some(i) = me(room) {
        let p = &room.players[i];
        v[0] = p.alive as u32 as f64;
        if p.h >= 0 {
            let b = room.sim.body(p.h);
            v[1] = b.px;
            v[2] = b.py;
            v[3] = b.vx;
            v[4] = b.vy;
        }
        v[5] = p.carrying as f64;
        v[6] = p.gj.jump.air as u32 as f64;
    }
    v[7] = (room.score[0] + room.score[1]) as f64;
    v[8] = room.tick as f64;
    v[9] = room.runs.finished.as_ref().filter(|f| f.0 == unsafe { SCRIPT }).map_or(0.0, |f| f.1 as f64);
    let o = crate::out_buf();
    for x in v {
        o.extend_from_slice(&x.to_le_bytes());
    }
    o.len() as u32
}

#[no_mangle]
pub extern "C" fn room_sv_ghost() -> u32 {
    let g = room().runs.finished.as_ref().map_or(String::new(), |f| f.2.clone());
    crate::out(g.into_bytes())
}

#[no_mangle]
pub extern "C" fn room_sv_clear() {
    unsafe { STORE = Vec::new() };
}
#[no_mangle]
pub extern "C" fn room_sv_count() -> u32 {
    unsafe { STORE.len() as u32 }
}
/// the rule set the room plays: RoomInfo's gf (session.rs room_info: the gravity feel where it changes the map), 0 where
/// the room says none. What the solver's time was found under
#[no_mangle]
pub extern "C" fn room_sv_gf() -> u32 {
    crate::session::room_info("solve", room(), "", None)["gf"].as_u64().map_or(0, |g| g as u32)
}

#[no_mangle]
pub extern "C" fn room_sv_save() -> i32 {
    let room = room();
    let Some(i) = me(room) else { return -1 };
    let h = room.players[i].h;
    if h < 0 {
        return -1;
    }
    // (the player without its loadout and messages' state: swapped out while it is copied)
    let ext = std::mem::take(&mut room.players[i].ext);
    let player = room.players[i].clone();
    room.players[i].ext = ext;
    let body = room.sim.body(h).clone();
    let mut contacts: Vec<(Contact, Option<[f32; 7]>)> = vec![];
    if body.active {
        let mut cs: Vec<&Contact> = room.sim.contacts.values().filter(|c| on_body(room, c.sa, h) || on_body(room, c.sb, h)).collect();
        cs.sort_by(|a, b| b.made.cmp(&a.made));
        // (Box2D's warm start of each, by its two shapes: B3World.saveContacts)
        let n = unsafe { crate::tb2::tb_body_warm_save(h, WARM_BUF.as_mut_ptr(), 64) }.max(0) as usize;
        let w = unsafe { &WARM_BUF[..n * WARM] };
        for c in cs {
            let warm = w.chunks(WARM).find(|r| r[0] as i32 == c.sa && r[1] as i32 == c.sb).map(|r| {
                let mut x = [0f32; 7];
                x.copy_from_slice(&r[2..WARM]);
                x
            });
            contacts.push((c.clone(), warm));
        }
    } else {
        let cs: Vec<&Contact> = room.sim.contacts.values().filter(|c| on_body(room, c.sa, h) || on_body(room, c.sb, h)).collect();
        let mut cs: Vec<Contact> = cs.into_iter().cloned().collect();
        cs.sort_by(|a, b| b.made.cmp(&a.made));
        contacts = cs.into_iter().map(|c| (c, None)).collect();
    }
    let s = Saved {
        tick: room.tick,
        score: room.score,
        feats: room.feats.iter().map(|f| (f.s, f.u)).collect(),
        carrier: room.carrier.clone(),
        cps: room.cps.clone(),
        player,
        body,
        canned: room.sim.canned.contains(&h),
        contacts,
    };
    unsafe {
        STORE.push(s);
        STORE.len() as i32 - 1
    }
}

#[no_mangle]
pub extern "C" fn room_sv_load(ix: u32) -> u32 {
    let room = room();
    let Some(i) = me(room) else { return 0 };
    let Some(s) = (unsafe { STORE.get(ix as usize) }) else { return 0 };
    room.tick = s.tick;
    room.score = s.score;
    for (f, &(st, u)) in room.feats.iter_mut().zip(&s.feats) {
        f.s = st;
        f.u = u;
    }
    room.carrier = s.carrier.clone();
    room.cps = s.cps.clone();
    // (the player's fields, its own loadout and messages kept)
    let ext = std::mem::take(&mut room.players[i].ext);
    room.players[i] = s.player.clone();
    room.players[i].ext = ext;
    let h = room.players[i].h;
    if h < 0 {
        return 1;
    }
    let b = &s.body;
    // (runSolver.ts restore's calls, in its order: transform, speed, spin, gravity, damping, on the field, awake,
    // contacts)
    room.sim.set_transform(h, b.px, b.py, b.angle);
    room.sim.set_velocity(h, b.vx, b.vy);
    room.sim.set_angular_velocity(h, b.w);
    if room.sim.canned.contains(&h) != s.canned {
        unsafe { crate::tb2::tb_body_set_gravity_scale(h, if s.canned { 0.0 } else { 1.0 }) };
        if s.canned {
            room.sim.canned.push(h);
        } else {
            room.sim.canned.retain(|&x| x != h);
        }
    }
    let ang = room.ball_ang_damping(h);
    unsafe { crate::tb2::tb_body_set_damping(h, b.damping as f32, ang as f32) };
    room.sim.bodies[h as usize].damping = b.damping;
    room.sim.set_active(h, b.active);
    unsafe { crate::tb2::tb_body_set_awake(h, 1) };
    if b.active {
        // (B3World.loadContacts: the ball's contacts gone without an end, then each made again, oldest first, so the
        // order is as it was; then Box2D's warm start for them)
        let shapes = &room.sim.shapes;
        room.sim.contacts.retain(|_, c| ![c.sa, c.sb].iter().any(|&x| shapes.get(x as usize).and_then(|y| y.as_ref()).map_or(false, |y| y.body == h)));
        let mut warm: Vec<f32> = vec![];
        for (c, w) in s.contacts.iter().rev() {
            if room.sim.shapes.get(c.sa as usize).and_then(|x| x.as_ref()).is_none() || room.sim.shapes.get(c.sb as usize).and_then(|x| x.as_ref()).is_none() {
                continue;
            }
            let made = room.sim.next_made();
            let stamp = room.sim.stamp;
            let key = c.sa as i64 * 1048576 + c.sb as i64;
            room.sim.contacts.insert(key, Contact { made, seen: stamp, ghost: false, ow: None, ..c.clone() });
            if let Some(w) = w {
                warm.push(c.sa as f32);
                warm.push(c.sb as f32);
                warm.extend_from_slice(w);
            }
        }
        let n = (warm.len() / WARM).min(64);
        unsafe { crate::tb2::tb_body_warm_load(h, warm.as_ptr(), n as i32) };
    }
    1
}
