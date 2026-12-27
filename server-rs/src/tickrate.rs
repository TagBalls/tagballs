use crate::room::Room;
use crate::ticknum::Tick;
use serde_json::Value;

/// the rates a test room may run (60: off)
pub const RATES: [u32; 4] = [60, 120, 180, 240];
/// the sub-step snapshot (tick u32, sub-step u8 of n u8, then each ball the viewer is sent: id, x, y, vx, vy as f32),
/// only to a page that said `tt` in a room whose snapshot rate is its tick rate
pub const BIN_SUB_SNAP: u8 = 0x27;
/// a sub-step snapshot's head and each ball's record
pub const SUB_HEAD: usize = 7;
pub const SUB_BALL: usize = 17;
/// the solver's sub-steps in one 60 Hz step today (base.rs OPT `substeps`)
pub const SOLVER_60: i32 = 4;

/// What the switch asked for, from World's setup: `tickRate` a number (120, 180, 240) or an object
/// {rate, solver: "same" | "full", snaps: 60 | rate}
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Ask {
    /// sub-steps a 60 Hz tick: 2, 3 or 4
    pub n: u32,
    /// "same" solver work (default): each sub-step runs ceil(4 / n) solver sub-steps, so a tick's solver work stays
    /// about today's; "full": 4 a sub-step (n times the solver's work, stiffer contacts)
    pub full: bool,
    /// snapshots at the tick rate (a sub-step snapshot after each sub-step but the last) or at 60 (none between)
    pub snaps_sub: bool,
}

/// the switch's value from World's setup: None for no switch (absent, 60) and Err for a value that is not allowed
pub fn parse(v: &Value) -> Result<Option<Ask>, String> {
    let (rate, solver, snaps) = match v {
        Value::Null => return Ok(None),
        Value::Number(_) => (v.as_u64(), None, None),
        Value::Object(o) => (o.get("rate").and_then(|r| r.as_u64()), o.get("solver"), o.get("snaps")),
        _ => (None, None, None),
    };
    // (compared as u64: `as u32` let 4294967416 pass as 120)
    let Some(rate) = rate.filter(|r| RATES.iter().any(|&x| x as u64 == *r)) else {
        return Err(refusal());
    };
    if rate == 60 {
        return Ok(None);
    }
    let n = rate as u32 / 60;
    let full = match solver.and_then(|s| s.as_str()) {
        None | Some("same") => false,
        Some("full") => true,
        _ => return Err("Solver is same or full.".into()),
    };
    let snaps_sub = match snaps.map(|s| s.as_u64()) {
        None => n == 2,
        Some(Some(60)) => false,
        Some(Some(s)) if s == rate => true,
        _ => return Err(format!("Snapshot rate is 60 or {rate}.")),
    };
    Ok(Some(Ask { n, full, snaps_sub }))
}

/// the close for a page in a test room that did not say `tt` (its inputs count 60 a second)
pub const OLD_PAGE: &str = "This test room needs the newest page. Reload.";
/// a page in a test room whose wire hello did not say `tt`: closed with OLD_PAGE (net.rs sub_step), as its inputs count
/// 60 a second. Never in a room without the switch
pub fn old_page(room: &Room, v: &crate::session::View) -> bool {
    subs(room) > 1 && v.wire >= 2 && !v.tt
}
/// the grace a page has to say `tt` once in a test room: 45 ticks (0.75 s) at every rate. Its first hello goes before it
/// knows the room (the room's rate comes in its init, custom.rs tickSubs), so it says `tt` in a second hello a round
/// trip after the init (client.ts ttJoin)
pub const TT_GRACE: Tick = Tick::from_wire(45);
pub fn old_page_due(room: &Room, v: &mut crate::session::View) -> bool {
    if !old_page(room, v) {
        v.tt_wait = Tick::ZERO;
        return false;
    }
    v.tt_wait += Tick::ONE;
    v.tt_wait > TT_GRACE
}
/// the plain line for a gravity map in a test room (made on one, or one picked later)
pub const GRAVITY: &str = "Gravity maps play at 60 ticks.";
/// the most test rooms with the switch one process plays at once. The cost
/// table (cost_table, box 2 x86_64, unchecked by a reviewer) read 13 to 16 us a tick at 240 'same' against 7.3 at 60:
/// 16 such rooms are about 15 ms of a second, 1.5% of a core, more with 'full'. One more is made at 60 (from_setup)
pub const ROOMS_MOST: usize = 16;
/// the plain line for a room past ROOMS_MOST (logged; the room plays at 60, so the page shows no test label)
pub const BUSY: &str = "This server has its most tick rate test rooms.";
/// a room World's setup asked a tick rate of that plays at 60 (`line`: BUSY or GRAVITY): each joiner is told so in its
/// chat, as the rooms list's row still says the rate. net.rs join_ws
pub fn refused(room: &mut Room, line: &str) {
    room.custom.rate_line = Some(format!("This game plays at 60 ticks. {line}"));
}
/// net.rs, a player joined: the line of a refused room, to them alone (sent after their init, with the room's out)
pub fn joined(room: &mut Room, pid: u8) {
    if let Some(l) = room.custom.rate_line.clone() {
        room.tell(pid, &l);
    }
}
/// test rooms with the switch alive in this process: one a Sub with an ask (set_world), less one as it goes (Drop)
static LIVE: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(0);
/// how many test rooms with the switch this process holds now
pub fn live() -> usize {
    LIVE.load(std::sync::atomic::Ordering::Relaxed)
}
pub fn closed(room: &mut Room) {
    if let Some(r) = room.custom.rate.as_mut() {
        r.live = None;
    }
}
/// how many more test rooms with the switch this process takes (the site reads it from health and refuses a create at 0)
pub fn free() -> usize {
    ROOMS_MOST.saturating_sub(live())
}
/// the plain line for a rate that is not allowed
pub fn refusal() -> String {
    "Tick rate is 60, 120, 180 or 240.".into()
}

/// solver sub-steps for one of n sub-steps: "same" work ceil(4 / n), "full" 4
pub fn solver_steps(n: u32, full: bool) -> i32 {
    if full || n <= 1 {
        SOLVER_60
    } else {
        (SOLVER_60 + n as i32 - 1) / n as i32
    }
}

/// The room's sub-step state (CustomRoom.rate)
#[derive(Default, Debug)]
pub struct Sub {
    pub ask: Option<Ask>,
    /// sub-steps done this tick (1 after step_inner's first; n once the tick is whole)
    pub done: u32,
    /// what step_move's afters need, held from the first sub-step to the last
    pub mid: Option<MoveMid>,
    /// each ball's input as the first sub-step applied it, applied again on its newest keys before each later one
    pub ins: Vec<SubIn>,
    /// sub-steps run and sub-step snapshots made (bytes before framing), for the cost numbers
    pub subs: u64,
    /// play_inputs ran since the last sub-step (session.rs): the next sub-step has its own input number
    pub fed: bool,
    /// sub-steps run with no play_inputs before them, not yet made up (Room::step's owed ones, a map change's,
    /// before_new_world): the next play_inputs plays their numbers first, so a seat's numbers stay on the sub-steps
    ///. net.rs feeds every sub-step, so live this stays 0 but for a map change
    pub unfed: u32,
    /// all such sub-steps since the room was made (the kept test reads 0 on net.rs's path)
    pub unfed_all: u64,
    /// input numbers played (one a play_inputs call that is not held, plus the ones it made up): equals sub-steps run
    /// less unfed. A held call plays none and leaves the next sub-step unfed
    pub played: u64,
    pub snap_bytes: u64,
    /// (counted for ROOMS_MOST while it is here)
    pub live: Option<Live>,
}
/// one room with the switch, for ROOMS_MOST: counted as set_world makes it, one fewer as it goes (its room goes, or its
/// Sub is replaced)
#[derive(Debug)]
pub struct Live(());
impl Live {
    fn new() -> Live {
        LIVE.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
        Live(())
    }
}
impl Drop for Live {
    fn drop(&mut self) {
        LIVE.fetch_sub(1, std::sync::atomic::Ordering::Relaxed);
    }
}

/// step_move's locals its afters read (room.rs step_move_pre, step_move_post)
#[derive(Debug)]
pub struct MoveMid {
    pub order: Vec<usize>,
    pub held: Vec<(i32, f64, f64, f64)>,
}

/// one ball's apply_input call in the first sub-step: everything but its keys is held for the tick's later sub-steps
#[derive(Clone, Copy, Debug)]
pub struct SubIn {
    pub i: usize,
    pub h: i32,
    /// the keys apply_input was given (after stuns, abilities and the like) and the ball's own keys then
    pub k: u32,
    pub keys: u32,
    pub accel: f64,
    pub max: f64,
    pub damping: f64,
    pub ang: f64,
    pub bleed: f64,
    pub ice: Option<(f64, f64)>,
    pub surge: f64,
    pub brake: bool,
    pub rad: f64,
}

/// sub-steps a tick: 1 in every room but a test room made with the switch
pub fn subs(room: &Room) -> u32 {
    room.sim.sub_n
}

/// the switch's live value (None: off)
pub fn ask(room: &Room) -> Option<Ask> {
    room.custom.rate.as_ref().and_then(|r| r.ask)
}

pub fn from_setup(room: &mut Room, cfg: &Value) -> Result<Option<Ask>, String> {
    let Some(a) = parse(&cfg["tickRate"])? else { return Ok(None) };
    if crate::objects::truthy(&cfg["hangout"]) || cfg["place"].is_object() || cfg["playtest"].is_string() || !crate::keysahead::room_ok(room) {
        return Ok(None);
    }
    // (a gravity map's movement (gravity.rs grav_input: jumps, their timers in ticks) is not split into sub-steps:
    // refused, the room plays at 60; such a room admits no gravity map later, custom.rs custom_admit)
    if room.grav.is_some() {
        return Err(GRAVITY.into());
    }
    if live() >= ROOMS_MOST {
        return Err(BUSY.into());
    }
    set_world(room, a);
    Ok(Some(a))
}

/// the world's step for `a`: dt 1/(60 n) and its solver sub-steps
pub fn set_world(room: &mut Room, a: Ask) {
    room.custom.rate = Some(Box::new(Sub { ask: Some(a), live: Some(Live::new()), ..Default::default() }));
    new_world(room);
}

/// nextgame.rs change_map, before the old world goes: a tick's owed sub-steps are finished on it (a map picked between
/// sub-steps), so no sub-step runs with the old world's handles
pub fn before_new_world(room: &mut Room) {
    while owed(room).is_some() {
        room.step_sub();
    }
}

/// nextgame.rs change_map, after the new map's world is in: it steps as the room's ask says (a new world is made at 60)
pub fn new_world(room: &mut Room) {
    if let Some(a) = ask(room) {
        room.sim.sub_n = a.n;
        room.sim.opt.dt = 1.0 / (60.0 * a.n as f64);
        room.sim.opt.substeps = solver_steps(a.n, a.full);
    }
}

/// room.rs step_inner: the tick's first sub-step is done
pub fn first_done(room: &mut Room, mid: MoveMid) {
    let n = room.sim.sub_n;
    let r = room.custom.rate.get_or_insert_with(Default::default);
    // (the rule: a tick's sub-steps begin only at a boundary, the last tick whole)
    debug_assert!((r.done == 0 || r.done >= n) && r.mid.is_none(), "a tick begun mid-tick: done {} of {n}", r.done);
    r.done = 1;
    r.mid = Some(mid);
    r.subs += 1;
    r.ran_one();
}

impl Sub {
    /// a sub-step ran: one played_inputs used, or one more to make up (unfed)
    fn ran_one(&mut self) {
        if !std::mem::take(&mut self.fed) {
            self.unfed = self.unfed.saturating_add(1);
            self.unfed_all += 1;
        }
    }
}

/// Room::step, a tick of a test room that ran no sub-step (step_inner returned before the move: the game over's still
/// field): the tick is still n sub-steps of the room's clock, so n input numbers are due as at any tick (the page numbers
/// on); the head's was played before it, the rest are made up at the next play_inputs. Before, such a tick played one
/// number for n of the page's, and every still tick left the seat n - 1 numbers further behind
pub fn no_sub_steps(room: &mut Room) {
    let n = room.sim.sub_n;
    let Some(r) = room.custom.rate.as_mut().filter(|_| n > 1) else { return };
    for _ in 0..n {
        r.ran_one();
    }
}

/// session.rs play_inputs, in a room of n sub-steps: the sub-steps that ran with no play_inputs before them (their
/// numbers are played now, first; none taken while the step is held), and the next sub-step is fed
pub fn feed(room: &mut Room, take: bool) -> u32 {
    let Some(r) = room.custom.rate.as_mut() else { return 0 };
    // (a held step plays no number at 60 either: what is owed waits for the step that plays. Nor is the next sub-step
    // fed: `fed` counts numbers played, not calls, so a sub-step run after a held call is made up later (R4 blocker 1))
    if !take {
        return 0;
    }
    r.fed = true;
    let missed = std::mem::take(&mut r.unfed);
    r.played += missed as u64 + 1;
    missed
}

/// The rule of a test room's tick: between the sub-steps of a tick the room does only
/// physics and input. Any other event waits for the tick's boundary, where a rate-60 room takes it (between one tick's
/// last sub-step and the next tick's inputs). True while a tick's sub-steps are under way; never at n = 1
pub fn mid_tick(room: &Room) -> bool {
    owed(room).is_some()
}

/// room.rs step_move_pre: a ball's input as the first sub-step applied it
pub fn note_input(room: &mut Room, s: SubIn) {
    // (empty at a tick's start: the last tick's went with its last sub-step, Room::step finishes any owed first)
    room.custom.rate.get_or_insert_with(Default::default).ins.push(s);
}

/// a sub-step is owed this tick (net.rs: the loop wakes for it at tick start + done / n of a tick)
pub fn owed(room: &Room) -> Option<u32> {
    let r = room.custom.rate.as_ref()?;
    (r.mid.is_some() && r.done < room.sim.sub_n).then_some(r.done)
}

impl Room {
    /// a test room's next sub-step (net.rs, after play_inputs for it): each ball moves on its newest keys (its plain
    /// movement only: the first sub-step's accel, cap, damping and the rest), the world steps 1/(60 n) keeping the
    /// tick's touches; after the last, step_move's afters and the tick's rules (step_tail). True when the tick is
    /// whole. Nothing in a room without the switch or with no sub-step owed (a paused or held tick).
    pub fn step_sub(&mut self) -> bool {
        if owed(self).is_none() {
            return false;
        }
        self.in_step = true;
        let Some(mid) = self.sub_world() else {
            self.in_step = false;
            return false;
        };
        self.step_move_post(mid);
        self.step_tail();
        self.in_step = false;
        true
    }
    /// step_sub's movement (the server's and the page's predictor's, predict.rs, the same code): each ball on its newest
    /// arrows, the world's sub-step; after the tick's last sub-step the first sub-step's notes for step_move_post
    /// (Some), else None. Nothing owed: None
    pub(crate) fn sub_world(&mut self) -> Option<MoveMid> {
        let k = owed(self)?;
        let ins = self.custom.rate.as_ref().map(|r| r.ins.clone()).unwrap_or_default();
        for s in ins {
            let Some(p) = self.players.get(s.i).filter(|p| p.h == s.h && p.alive) else { continue };
            // (the arrows' bits as the first sub-step had them unless it changed them (a stun, an ability's hold):
            // then they stay)
            let k = if s.k & 15 == s.keys & 15 { (s.k & !15) | (p.keys & 15) } else { s.k };
            crate::sim::apply_input(&mut self.sim, s.h, k, s.accel, s.max, s.damping, s.ang, s.bleed, s.ice, s.surge, s.brake, s.rad);
        }
        self.sim.keep_touches = true;
        self.sim.step();
        self.sim.keep_touches = false;
        let n = self.sim.sub_n;
        let r = self.custom.rate.as_mut().unwrap();
        r.done = k + 1;
        r.subs += 1;
        r.ran_one();
        if r.done < n {
            return None;
        }
        r.ins.clear();
        r.mid.take()
    }
}

/// The sub-step snapshot for `viewer` after sub-step `k` (1 to n - 1) of the room's tick: every ball its snapshot
/// shows (keysahead's rule: in the snapshot, not hidden from it), position and speed as f32. None when the room sends
/// none (no switch, or its snapshot rate is 60)
pub fn sub_snap(room: &Room, viewer: u8, k: u32) -> Option<Vec<u8>> {
    let a = ask(room)?;
    if !a.snaps_sub || k == 0 || k >= a.n {
        return None;
    }
    let hidden = room.hidden_balls(viewer);
    let balls: Vec<usize> = (0..room.players.len()).filter(|&i| room.in_snapshot(i) && !hidden.contains(&room.players[i].id)).collect();
    let mut b = Vec::with_capacity(SUB_HEAD + SUB_BALL * balls.len());
    b.push(BIN_SUB_SNAP);
    b.extend_from_slice(&room.tick.to_le_bytes());
    b.push(((k as u8) << 4) | a.n as u8);
    b.push(balls.len() as u8);
    for i in balls {
        let p = &room.players[i];
        let s = &room.sim.bodies[p.h as usize];
        b.push(p.id);
        for v in [s.px, s.py, s.vx, s.vy] {
            b.extend_from_slice(&(v as f32).to_le_bytes());
        }
    }
    Some(b)
}

/// a sub-step snapshot read back: (tick, k, n, [(id, x, y, vx, vy)]); None for a short or bad frame
pub fn decode(m: &[u8]) -> Option<(u32, u32, u32, Vec<(u8, [f32; 4])>)> {
    if m.len() < SUB_HEAD || m[0] != BIN_SUB_SNAP {
        return None;
    }
    let t = u32::from_le_bytes(m[1..5].try_into().ok()?);
    let (k, n) = ((m[5] >> 4) as u32, (m[5] & 15) as u32);
    let c = m[6] as usize;
    if m.len() != SUB_HEAD + c * SUB_BALL || k == 0 || k >= n {
        return None;
    }
    let mut out = vec![];
    for j in 0..c {
        let o = SUB_HEAD + j * SUB_BALL;
        let f = |q: usize| f32::from_le_bytes(m[o + 1 + 4 * q..o + 5 + 4 * q].try_into().unwrap());
        out.push((m[o], [f(0), f(1), f(2), f(3)]));
    }
    Some((t, k, n, out))
}

#[cfg(test)]
#[path = "tickrate_tests.rs"]
mod tests;

