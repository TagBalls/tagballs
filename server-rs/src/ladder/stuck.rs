use crate::room::{FeatKind, Room, PHASE_OVERTIME, PHASE_PLAYING};
use serde_json::{json, Value};

pub const STILL_R: f64 = 1.0;
pub const STILL_MIN: u32 = 180;
const GUARD_R: f64 = 4.0;
const PORTAL_R: f64 = 1.5;
const STAND_R: f64 = 2.0;
const STAND_T: u32 = 60;
const MATE_R: f64 = 1.6;
const LOITER_R: f64 = 10.0;
const PING: u32 = 180;

pub const CAUSES: [&str; 10] = ["portal", "pingpong", "standoff", "mate", "carrier", "loiter", "other", "guard", "button", "cwait"];
/// the first EXCUSED causes are stuck; the rest are excused
pub const STUCK_N: usize = 7;
const C_PORTAL: usize = 0;
const C_PING: usize = 1;
const C_STAND: usize = 2;
const C_MATE: usize = 3;
const C_CARRIER: usize = 4;
const C_LOITER: usize = 5;
const C_OTHER: usize = 6;
const C_GUARD: usize = 7;
const C_BUTTON: usize = 8;
const C_CWAIT: usize = 9;

/// one side's numbers: ticks still by cause, bot ticks live, portal ping-pong trips, runs counted
#[derive(Default, Clone, Copy)]
pub struct StuckSide {
    pub ticks: [u32; 10],
    pub live: u32,
    pub ping: u32,
    pub runs: u32,
}
impl StuckSide {
    pub fn json(&self) -> Value {
        json!({ "t": self.ticks, "live": self.live, "ping": self.ping, "runs": self.runs })
    }
    pub fn of(v: &Value) -> StuckSide {
        let mut s = StuckSide::default();
        for i in 0..10 {
            s.ticks[i] = v["t"][i].as_u64().unwrap_or(0) as u32;
        }
        s.live = v["live"].as_u64().unwrap_or(0) as u32;
        s.ping = v["ping"].as_u64().unwrap_or(0) as u32;
        s.runs = v["runs"].as_u64().unwrap_or(0) as u32;
        s
    }
    pub fn add(&mut self, o: &StuckSide) {
        for i in 0..10 {
            self.ticks[i] += o.ticks[i];
        }
        self.live += o.live;
        self.ping += o.ping;
        self.runs += o.runs;
    }
    /// stuck seconds per bot-minute (all stuck causes, or one)
    pub fn rate(&self, c: Option<usize>) -> f64 {
        let t: u32 = match c {
            Some(i) => self.ticks[i],
            None => self.ticks[..STUCK_N].iter().sum(),
        };
        if self.live == 0 { 0.0 } else { t as f64 / 60.0 / (self.live as f64 / 3600.0) }
    }
}

#[derive(Clone, Copy, Default)]
struct Run {
    on: bool,
    ax: f64,
    ay: f64,
    n0: u32,
    cause: Option<usize>,
    /// the last portal trip: (portal it came out of, tick)
    out_of: Option<(usize, u32)>,
    ping_at: Option<u32>,
    /// (STUCK_LOG) what side a's own brain had this bot doing when the run was classified: job, slot, route end
    note: Option<(&'static str, i32, f64, f64)>,
}

pub struct StuckWatch {
    runs: Vec<Run>,
    spots: Vec<(f64, f64)>,
    pub sides: [StuckSide; 2],
    /// STUCK_LOG=<file>: a JSON line per counted run (diagnostics; ladder builds only)
    log: Option<std::fs::File>,
    pub entry: String,
}
impl StuckWatch {
    pub fn new(room: &Room) -> StuckWatch {
        let mut spots = vec![];
        for f in room.feats.iter().filter(|f| f.kind == FeatKind::Portal) {
            spots.push((f.cx, f.cy));
            if let Some(t) = f.to {
                spots.push((t.0 + 0.5, t.1 + 0.5));
            }
            for e in &f.exits {
                spots.push((e.to.0 + 0.5, e.to.1 + 0.5));
            }
        }
        let log = std::env::var("STUCK_LOG").ok().and_then(|f| std::fs::OpenOptions::new().create(true).append(true).open(f).ok());
        StuckWatch { runs: vec![], spots, sides: [StuckSide::default(); 2], log, entry: String::new() }
    }
    fn close(&mut self, i: usize, k: Option<usize>, n: u32, room: &Room) {
        let r = self.runs[i];
        if let (true, Some(c), Some(k)) = (r.on, r.cause, k) {
            self.sides[k].ticks[c] += n - r.n0;
            self.sides[k].runs += 1;
            if let Some(f) = self.log.as_mut() {
                use std::io::Write;
                let p = &room.players[i];
                let (job, slot, ex, ey) = r.note.unwrap_or(("", -1, -1.0, -1.0));
                let l = json!({ "e": self.entry, "side": k, "id": p.id, "n0": r.n0, "len": n - r.n0, "cause": CAUSES[c], "x": (r.ax * 10.0).round() / 10.0, "y": (r.ay * 10.0).round() / 10.0,
                    "carry": p.carrying >= 0, "job": job, "slot": slot, "to": [ex, ey] });
                // (one write a line: shards appending to one file never split a line)
                let _ = f.write_all(format!("{l}\n").as_bytes());
            }
        }
        self.runs[i].on = false;
        self.runs[i].cause = None;
    }
    pub fn tick(&mut self, room: &Room, n: u32, a_team: u8, own: Option<&crate::brain_rs::world::World>) {
        if self.runs.len() != room.players.len() {
            self.runs = vec![Run::default(); room.players.len()];
        }
        let side = |t: u8| if t == a_team { Some(0usize) } else if t == 3 - a_team { Some(1) } else { None };
        // (portal trips: a portal taken back within PING ticks of coming out of it)
        for e in &room.events {
            if let crate::room::Event::Portal { id, from, to, .. } = e {
                let Some(i) = room.players.iter().position(|p| p.id == *id) else { continue };
                let r = &mut self.runs[i];
                if r.out_of.is_some_and(|(o, t0)| o == *from && n - t0 <= PING) {
                    r.ping_at = Some(n);
                    if let (Some(k), true) = (side(room.players[i].team), room.players[i].bot.is_some()) {
                        self.sides[k].ping += 1;
                    }
                }
                r.out_of = (*to >= 0).then_some((*to as usize, n));
            }
        }
        let live = room.phase == PHASE_PLAYING || room.phase == PHASE_OVERTIME;
        let pos: Vec<Option<(f64, f64)>> = room.players.iter().map(|p| (p.alive && p.h >= 0).then(|| { let b = room.sim.body(p.h); (b.px, b.py) })).collect();
        for i in 0..room.players.len() {
            let p = &room.players[i];
            let k = side(p.team);
            let (Some(q), true, true) = (pos[i], live, p.bot.is_some()) else {
                self.close(i, k, n, room);
                continue;
            };
            if let Some(k) = k {
                self.sides[k].live += 1;
            }
            let r = self.runs[i];
            if !r.on || (q.0 - r.ax).hypot(q.1 - r.ay) > STILL_R {
                self.close(i, k, n, room);
                self.runs[i] = Run { on: true, ax: q.0, ay: q.1, n0: n, ..self.runs[i] };
                continue;
            }
            if r.cause.is_none() && n - r.n0 >= STILL_MIN {
                let c = self.cause(room, &pos, i, q, n);
                self.runs[i].cause = Some(c);
                if self.log.is_some() {
                    self.runs[i].note = own.and_then(|w| w.bots.iter().find(|b| b.0 == p.id)).map(|(_, b)| {
                        let (job, slot) = b.job.map_or(("none", -1), |j| (crate::brain_rs::team::job_name(j.job), j.slot));
                        let to = w_end(own.unwrap(), b);
                        (job, slot, to.0, to.1)
                    });
                }
            }
        }
    }
    fn cause(&self, room: &Room, pos: &[Option<(f64, f64)>], i: usize, q: (f64, f64), n: u32) -> usize {
        let p = &room.players[i];
        let d = |a: (f64, f64), b: (f64, f64)| (a.0 - b.0).hypot(a.1 - b.1);
        let home = |team: u8| room.flags.iter().find(|f| f.team == team);
        let flag_out = |team: u8| home(team).is_some_and(|f| room.carrier.iter().any(|c| c.0 == f.fi));
        let own = home(p.team);
        if p.carrying < 0 && !flag_out(p.team) && own.is_some_and(|f| d(q, (f.cx, f.cy)) <= GUARD_R) {
            return C_GUARD;
        }
        let on_button = room.feats.iter().any(|f| f.kind == FeatKind::Button && q.0.floor() as i32 == f.x && q.1.floor() as i32 == f.y);
        if on_button {
            return C_BUTTON;
        }
        if p.carrying >= 0 && flag_out(p.team) {
            return C_CWAIT;
        }
        if self.runs[i].ping_at.is_some_and(|t| n - t <= STILL_MIN + PING) {
            return C_PING;
        }
        if self.spots.iter().any(|&s| d(q, s) <= PORTAL_R) {
            return C_PORTAL;
        }
        for (j, o) in room.players.iter().enumerate() {
            let Some(oq) = pos[j] else { continue };
            if j != i && o.team != p.team && d(q, oq) <= STAND_R && self.runs[j].on && n - self.runs[j].n0 >= STAND_T {
                return C_STAND;
            }
        }
        if room.players.iter().enumerate().any(|(j, o)| j != i && o.team == p.team && pos[j].is_some_and(|oq| d(q, oq) <= MATE_R)) {
            return C_MATE;
        }
        if p.carrying >= 0 {
            return C_CARRIER;
        }
        let enemy = room.flags.iter().find(|f| f.team != 0 && f.team != p.team);
        if enemy.is_some_and(|f| d(q, (f.cx, f.cy)) <= LOITER_R) {
            return C_LOITER;
        }
        C_OTHER
    }
}

/// the end of a bot's route (cell centre), else (-1, -1)
fn w_end(w: &crate::brain_rs::world::World, b: &crate::brain_rs::bot::Bot) -> (f64, f64) {
    match (b.path.last(), w.room.as_ref()) {
        (Some(&c), Some(r)) if c >= 0 => {
            let cw = r.map.w as i32;
            let c = c % (cw * r.map.h as i32).max(1);
            ((c % cw) as f64 + 0.5, (c / cw) as f64 + 0.5)
        }
        _ => (-1.0, -1.0),
    }
}

/// the stuck rows for the ladder's table
pub fn rows(games: &[Value]) {
    let (mut a, mut b) = (StuckSide::default(), StuckSide::default());
    for g in games {
        a.add(&StuckSide::of(&g["ka"]));
        b.add(&StuckSide::of(&g["kb"]));
    }
    let n = games.len().max(1) as f64;
    println!("{:<30} {:>10} {:>10}", "S: stuck s per bot-minute", format!("{:.2}", a.rate(None)), format!("{:.2}", b.rate(None)));
    for c in 0..10 {
        let tag = if c < STUCK_N { "S:" } else { "S: excused" };
        println!("{:<30} {:>10} {:>10}", format!("{tag} {}", CAUSES[c]), format!("{:.3}", a.rate(Some(c))), format!("{:.3}", b.rate(Some(c))));
    }
    println!("{:<30} {:>10} {:>10}", "S: portal ping-pongs per game", format!("{:.2}", a.ping as f64 / n), format!("{:.2}", b.ping as f64 / n));
    println!("{:<30} {:>10} {:>10}", "S: stuck runs per game", format!("{:.2}", a.runs as f64 / n), format!("{:.2}", b.runs as f64 / n));
}

/// per entry: both sides' stuck s per bot-minute, the worst first
pub fn per_entry(games: &[Value]) {
    let mut keys: Vec<String> = vec![];
    for g in games {
        let k = g["entry"].as_str().unwrap_or("").to_string();
        if !keys.contains(&k) {
            keys.push(k);
        }
    }
    let mut rows: Vec<(f64, String)> = keys.iter().map(|k| {
        let (mut a, mut b) = (StuckSide::default(), StuckSide::default());
        for g in games.iter().filter(|g| g["entry"].as_str() == Some(k)) {
            a.add(&StuckSide::of(&g["ka"]));
            b.add(&StuckSide::of(&g["kb"]));
        }
        let mut ab = a;
        ab.add(&b);
        let top = (0..STUCK_N).max_by(|&x, &y| ab.ticks[x].cmp(&ab.ticks[y])).unwrap_or(0);
        (ab.rate(None), format!("  {k:<28} a {:>5.2} b {:>5.2}  top {} {:.2}", a.rate(None), b.rate(None), CAUSES[top], ab.rate(Some(top))))
    }).collect();
    rows.sort_by(|x, y| y.0.partial_cmp(&x.0).unwrap());
    println!("\nstuck per entry (s per bot-minute, side a, side b, top cause both sides):");
    for (_, l) in rows {
        println!("{l}");
    }
}
