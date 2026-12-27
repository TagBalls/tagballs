//! Party mini-games, the experimental ones on players and tiles alone (mini.rs is the frame; not For fun picks, so
//! private games and Party only): Joust (groupB.ts: a ball hit from behind, faster than it goes, pops; a spawn shield),
//! Survival waves (groupA.ts: strikes from the room's Math.random land in waves, an elimination game), Simon says
//! (groupA.ts: commands on the floors, walls and standing still, with and without "Simon says"; an elimination game)
//! and Tilt maze (groupF.ts: the floor's push on a beat, physics.ts tiltPush; first home wins, the rest by steps left).
//! No bots: Node's room thinks for their bots itself, so they're people only here.
use super::mini::{get, jn, set, Game};
use super::*;
use serde_json::json;

/// groupA.ts sec(s)
fn sec(s: f64) -> u32 {
    js_round(s * 60.0) as u32
}

// ---------- Joust ----------

/// groupB.ts JOUST
const JOUST_PUSH: f64 = 0.8;
const JOUST_CLOSING: f64 = 1.2;
const JOUST_HEAD_ON: f64 = 0.5;
const JOUST_SAFE: i64 = 90;

/// {"born":[[id, tick], ...]} (Joust's and Gun game's brain extra)
pub(crate) fn born_x(born: &[(u8, u32)]) -> String {
    let b: Vec<String> = born.iter().map(|(id, t)| format!("[{},{}]", id, t)).collect();
    format!("{{\"born\":[{}]}}", b.join(","))
}

/// Joust's own: when each ball came on, and whether it was alive last tick (Maps, in their order)
#[derive(Clone, Debug, Default)]
pub struct Joust {
    born: Vec<(u8, u32)>,
    was_alive: Vec<(u8, bool)>,
}

// ---------- Survival waves ----------

/// groupA.ts SURVIVAL: first 2.5 s, every 5.5 s, warn 1.5 to 0.9 s, keep 0.35 s
const SV_FIRST: u32 = 150;
const SV_EVERY: u32 = 330;
const SV_KEEP: u32 = 21;

/// a strike: a circle (x, y, r) or a bar (axis, at, half width, gap from, gap to); the tick it lands and showed
#[derive(Clone, Debug)]
pub struct Hit {
    c: Option<[f64; 3]>,
    b: Option<[f64; 5]>,
    at: u32,
    from: u32,
}
#[derive(Clone, Debug, Default)]
pub struct Survival {
    wave: u32,
    hits: Vec<Hit>,
    next_wave: u32,
}

// ---------- Simon says ----------

/// groupA.ts SIMON: say [3.8, 2.8] s, pause 1.6 s, react 1.3 s, still 1.2, trick 0.3, wall 0.3
const SIMON_PAUSE: u32 = 96;
const SIMON_REACT: u32 = 78;
const SIMON_STILL: f64 = 1.2;
const SIMON_TRICK: f64 = 0.3;
const SIMON_WALL: f64 = 0.3;
/// the four floors
const ZONES: [(char, &str); 4] = [('i', "the ice"), ('§', "the sand"), ('?', "the water"), ('u', "the mud")];

#[derive(Clone, Debug, PartialEq)]
enum Cmd {
    Zone(char, &'static str),
    Still,
    Wall,
}
impl Cmd {
    fn kind(&self) -> &'static str {
        match self {
            Cmd::Zone(..) => "zone",
            Cmd::Still => "still",
            Cmd::Wall => "wall",
        }
    }
}
#[derive(Clone, Debug)]
pub struct Simon {
    text: String,
    until: u32,
    say: bool,
    n: u32,
    cmd: Cmd,
    simon: bool,
    from: u32,
    moved: Vec<u8>,
    last_kinds: Vec<&'static str>,
}
impl Default for Simon {
    fn default() -> Self {
        Simon { text: String::new(), until: 0, say: false, n: 0, cmd: Cmd::Still, simon: true, from: 0, moved: vec![], last_kinds: vec![] }
    }
}

// ---------- Tilt maze ----------

/// shared/minis/tilt.ts TILT
const TILT_ACCEL: f64 = 2.6;
const TILT_EVERY: f64 = 5.0;
const TILT_WARN: u32 = 72;

#[derive(Clone, Debug, Default)]
pub struct Tilt {
    home: Vec<u8>,
    first_at: u32,
}
/// tiltAt: the way the floor tilts at this tick, the next way, and the tick it turns
pub(crate) fn tilt_at(def: &Value, tick: u32) -> Option<(char, (f64, f64), char, u32)> {
    let t = def.get("tilt").filter(|t| t.is_object())?;
    let order: Vec<char> = t["order"].as_str().filter(|s| !s.is_empty()).unwrap_or("dlur").chars().collect();
    let every = t["every"].as_f64().filter(|v| *v != 0.0 && !v.is_nan()).unwrap_or(TILT_EVERY);
    let span = js_round(every * 60.0).max(1.0) as u32;
    let n = (tick / span) as usize;
    let (way, next) = (order[n % order.len()], order[(n + 1) % order.len()]);
    let dir = match way {
        'u' => (0.0, -1.0),
        'l' => (-1.0, 0.0),
        'r' => (1.0, 0.0),
        _ => (0.0, 1.0),
    };
    Some((way, dir, next, (n as u32 + 1) * span))
}
fn tilt_word(c: char) -> &'static str {
    match c {
        'd' => "down",
        'u' => "up",
        'l' => "left",
        'r' => "right",
        _ => "",
    }
}

#[cfg_attr(tb_units, tb_units::units)] impl Room {
    // ---------- Joust ----------
    /// (the bot brain, brainx.rs) groupB.ts Joust.botExtra: when each ball came back, {"born":[[id, tick], ...]} in
    /// the Map's order
    pub(crate) fn joust_brain_x(&self) -> String {
        let Some(Game::Joust(d)) = self.mini.as_ref().map(|m| &m.game) else { return "null".into() };
        born_x(&d.born)
    }
    fn joust(&mut self) -> &mut Joust {
        match &mut self.mini.as_mut().unwrap().game {
            Game::Joust(d) => d,
            _ => unreachable!(),
        }
    }
    fn joust_safe(&self, id: u8) -> bool {
        let Game::Joust(d) = &self.mini.as_ref().unwrap().game else { unreachable!() };
        get(&d.born, id).map_or(false, |b| (self.tick as i64) - (b as i64) < JOUST_SAFE)
    }
    pub(crate) fn joust_setup(&mut self) {
        *self.joust() = Joust::default();
        self.mini.as_mut().unwrap().hud = "Hit them from behind".into();
    }
    pub(crate) fn joust_begin(&mut self) {
        let t = self.tick;
        for k in self.mini_playing() {
            let id = self.players[k].id;
            set(&mut self.joust().born, id, t);
        }
    }
    /// hitsFromBehind(at, to): along the line between them (positions before the step), `at` comes on hard enough and
    /// `to` isn't coming at it head-on
    fn joust_hits(&self, a: usize, b: usize) -> bool {
        let (pa, pb) = (&self.players[a], &self.players[b]);
        let (dx, dy) = (pb.ppx - pa.ppx, pb.ppy - pa.ppy);
        let l = js_hypot(dx, dy);
        let l = if l == 0.0 || l.is_nan() { 1.0 } else { l };
        let (nx, ny) = (dx / l, dy / l);
        let (va, vt) = (pa.pvx * nx + pa.pvy * ny, pb.pvx * nx + pb.pvy * ny);
        if va <= JOUST_PUSH || vt < -JOUST_HEAD_ON {
            return false;
        }
        va - vt > JOUST_CLOSING
    }
    pub(crate) fn joust_touch(&mut self, a: usize, b: usize) {
        let (w, l) = if self.joust_hits(a, b) { (a, b) } else if self.joust_hits(b, a) { (b, a) } else { return };
        if self.joust_safe(self.players[l].id) {
            return;
        }
        self.pop(l, Some(w), "tag", None);
        let id = self.players[w].id;
        self.mini_add(id, 1);
    }
    pub(crate) fn joust_step(&mut self) {
        let t = self.tick;
        for k in self.mini_playing() {
            let (id, alive) = (self.players[k].id, self.players[k].alive);
            let was = self.joust().was_alive.iter().find(|x| x.0 == id).map_or(false, |x| x.1);
            if alive && !was {
                set(&mut self.joust().born, id, t);
            }
            let wa = &mut self.joust().was_alive;
            match wa.iter_mut().find(|x| x.0 == id) {
                Some(x) => x.1 = alive,
                None => wa.push((id, alive)),
            }
        }
        if t % 30 != 0 {
            return;
        }
        let m = self.mini.as_ref().unwrap();
        let mut top: Option<(u8, i64)> = None;
        for &(id, v) in m.pts_list() {
            if top.map_or(true, |x| v > x.1) {
                top = Some((id, v));
            }
        }
        let hud = match top.and_then(|(id, v)| self.idx(id).map(|k| (k, v))) {
            Some((k, v)) => format!("{} leads with {v}", self.players[k].name),
            None => "Hit them from behind".into(),
        };
        let safe: Vec<u8> = self.mini_playing().into_iter().map(|k| self.players[k].id).filter(|&id| self.joust_safe(id)).collect();
        let m = self.mini.as_mut().unwrap();
        m.hud = hud;
        m.data = Some(json!({ "safe": safe }));
    }

    // ---------- Survival waves ----------
    fn survival(&mut self) -> &mut Survival {
        match &mut self.mini.as_mut().unwrap().game {
            Game::Survival(d) => d,
            _ => unreachable!(),
        }
    }
    fn survival_publish(&mut self) {
        let d = self.survival().clone();
        let hits: Vec<Value> = d.hits.iter().map(|h| {
            let mut v = match (&h.c, &h.b) {
                (Some(c), _) => json!({ "c": c.iter().map(|&x| jn(x)).collect::<Vec<Value>>() }),
                (_, Some(b)) => json!({ "b": b.iter().map(|&x| jn(x)).collect::<Vec<Value>>() }),
                _ => json!({}),
            };
            v["at"] = json!(h.at);
            v["from"] = json!(h.from);
            v
        }).collect();
        self.mini.as_mut().unwrap().data = Some(json!({ "wave": d.wave, "hits": hits }));
    }
    pub(crate) fn survival_setup(&mut self) {
        *self.survival() = Survival::default();
        self.survival_publish();
    }
    pub(crate) fn survival_begin(&mut self) {
        let t = self.tick;
        self.survival().next_wave = t + SV_FIRST;
    }
    fn pick_index(&mut self, n: usize) -> usize {
        (self.random() * n as f64).floor() as usize
    }
    /// wave(): circles (half at someone, where they're going), every third wave a bar with a gap
    fn survival_wave(&mut self) {
        let n = self.survival().wave + 1;
        let warn = sec((1.5 - n as f64 * 0.06).max(0.9));
        let at = self.tick + warn;
        let (w, h) = (self.w as f64, self.h as f64);
        let open = self.mini_open_floor();
        let targets: Vec<usize> = self.mini_live().into_iter().filter(|&k| self.mini_in_round(self.players[k].id)).collect();
        let circles = (2 + n).min(12);
        let mut hits = vec![];
        let mut i = 0;
        while i < circles && !open.is_empty() {
            let tgt = if i % 2 == 0 && !targets.is_empty() {
                let k = targets[self.pick_index(targets.len())];
                let b = self.sim.body(self.players[k].h);
                (b.px + b.vx * 0.6, b.py + b.vy * 0.6)
            } else {
                open[self.pick_index(open.len())]
            };
            let r = (1.5 + n as f64 * 0.06 + self.random() * 0.5).min(2.6);
            hits.push(Hit { c: Some([tgt.0.min(w - 1.5).max(1.5), tgt.1.min(h - 1.5).max(1.5), js_round(r * 100.0) / 100.0]), b: None, at, from: self.tick });
            i += 1;
        }
        if n % 3 == 0 {
            let axis = if self.random() < 0.5 { 0.0 } else { 1.0 };
            let (span, across) = if axis == 0.0 { (w, h) } else { (h, w) };
            let pos = js_round(3.0 + self.random() * (across - 3.0 - 3.0)) + 0.5;
            let g0 = js_round(2.0 + self.random() * (span - 6.0 - 2.0));
            hits.push(Hit { c: None, b: Some([axis, pos, 0.9, g0, g0 + 3.0]), at: at + sec(0.4), from: self.tick });
        }
        let d = self.survival();
        d.wave = n;
        d.hits.extend(hits);
        self.survival_publish();
    }
    fn survival_inside(&self, h: &Hit, x: f64, y: f64) -> bool {
        let r = self.ball_radius * 0.6;
        if let Some(c) = h.c {
            return js_hypot(x - c[0], y - c[1]) < c[2] + r;
        }
        if let Some([axis, at, half, g0, g1]) = h.b {
            let (along, across) = if axis == 0.0 { (x, y) } else { (y, x) };
            return (across - at).abs() < half + r && !(along > g0 && along < g1);
        }
        false
    }
    pub(crate) fn survival_step(&mut self) {
        let t = self.tick;
        if t >= self.survival().next_wave {
            self.survival_wave();
            let wave = self.survival().wave;
            self.survival().next_wave = t + sec(3.2).max(SV_EVERY.saturating_sub(wave * sec(0.1)));
        }
        let hits = self.survival().hits.clone();
        for h in hits.iter().filter(|h| h.at == t) {
            for k in self.mini_live() {
                if !self.mini_in_round(self.players[k].id) {
                    continue;
                }
                let (x, y) = self.mini_pos(k);
                if self.survival_inside(h, x, y) {
                    self.pop(k, None, "laser", None);
                }
            }
        }
        let keep: Vec<Hit> = hits.iter().filter(|h| t < h.at + SV_KEEP).cloned().collect();
        if keep.len() != hits.len() {
            self.survival().hits = keep;
            self.survival_publish();
        }
        if t % 15 == 0 {
            let left = self.mini_playing().into_iter().filter(|&k| self.mini_in_round(self.players[k].id)).count();
            let wave = self.survival().wave;
            self.mini.as_mut().unwrap().hud = if wave > 0 { format!("Wave {wave} · {left} left") } else { format!("Get ready · {left} in") };
        }
    }

    // ---------- Simon says ----------
    /// (the bot brain, brainx.rs) groupA.ts SimonSays.botExtra: the command, whether Simon said it, when it was said,
    /// {"c":{"c":tile,"k":"zone","name":...} or {"k":"still"} or {"k":"wall"},"f":from,"s":simon}
    pub(crate) fn simon_brain_x(&self) -> String {
        let Some(Game::Simon(d)) = self.mini.as_ref().map(|m| &m.game) else { return "null".into() };
        let c = match &d.cmd {
            Cmd::Zone(ch, name) => json!({ "k": "zone", "c": ch.to_string(), "name": name }),
            Cmd::Still => json!({ "k": "still" }),
            Cmd::Wall => json!({ "k": "wall" }),
        };
        super::runs::canon_json(&json!({ "c": c, "s": d.simon, "f": d.from }))
    }
    fn simon(&mut self) -> &mut Simon {
        match &mut self.mini.as_mut().unwrap().game {
            Game::Simon(d) => d,
            _ => unreachable!(),
        }
    }
    fn simon_publish(&mut self) {
        let d = self.simon().clone();
        self.mini.as_mut().unwrap().data = Some(json!({ "text": d.text, "until": d.until, "phase": if d.say { "say" } else { "pause" }, "n": d.n }));
    }
    pub(crate) fn simon_setup(&mut self) {
        // (groupA.ts setup resets the line, its clock and the kinds so far; the command, whether Simon said it, when and
        // who moved stay as they were till next() draws again: the bot brain's extra carries them, simon_brain_x)
        let d = self.simon();
        let (cmd, simon, from, moved) = (d.cmd.clone(), d.simon, d.from, std::mem::take(&mut d.moved));
        *d = Simon { cmd, simon, from, moved, ..Simon::default() };
        self.simon_publish();
    }
    pub(crate) fn simon_begin(&mut self) {
        let t = self.tick;
        let d = self.simon();
        d.say = false;
        d.until = t + sec(1.0);
        self.simon_publish();
    }
    /// next(): a new command, mostly floors, then walls, now and then a stand still, never one kind three times running
    fn simon_next(&mut self) {
        let zs: Vec<(char, &'static str)> = ZONES.iter().copied().filter(|z| self.grid.iter().any(|r| r.contains(&z.0))).collect();
        let cmd = loop {
            let roll = self.random();
            let cmd = if roll < 0.6 && !zs.is_empty() {
                let z = zs[self.pick_index(zs.len())];
                Cmd::Zone(z.0, z.1)
            } else if roll < 0.86 {
                Cmd::Wall
            } else {
                Cmd::Still
            };
            let lk = &self.simon().last_kinds;
            if !(lk.len() >= 2 && lk.iter().all(|&k| k == cmd.kind())) {
                break cmd;
            }
        };
        let simon = cmd == Cmd::Still || self.random() > SIMON_TRICK;
        let say = match &cmd {
            Cmd::Zone(_, name) => format!("go to {name}"),
            Cmd::Wall => "touch a wall".into(),
            Cmd::Still => "stand still".into(),
        };
        let text = if simon { format!("Simon says: {say}") } else { format!("{}{}!", say[..1].to_uppercase(), &say[1..]) };
        let t = self.tick;
        let d = self.simon();
        let n = d.n + 1;
        let len = sec((3.8 - n as f64 * 0.08).max(2.8));
        d.last_kinds.push(cmd.kind());
        if d.last_kinds.len() > 2 {
            d.last_kinds.remove(0);
        }
        d.cmd = cmd;
        d.simon = simon;
        d.from = t;
        d.moved.clear();
        d.text = text;
        d.until = t + len;
        d.say = true;
        d.n = n;
        self.simon_publish();
    }
    fn simon_by_wall(&self, k: usize) -> bool {
        let (qx, qy) = self.mini_pos(k);
        let r = self.ball_radius + SIMON_WALL;
        for y in (qy - r).floor() as i64..=(qy + r).floor() as i64 {
            for x in (qx - r).floor() as i64..=(qx + r).floor() as i64 {
                let Some(&c) = (if x < 0 || y < 0 { None } else { self.grid.get(y as usize).and_then(|row| row.get(x as usize)) }) else { continue };
                if !(super::mini::solid_char(Some(c)) || matches!(c, '7' | '9' | '1' | '3')) {
                    continue;
                }
                let (nx, ny) = ((x as f64).max(qx.min(x as f64 + 1.0)), (y as f64).max(qy.min(y as f64 + 1.0)));
                if js_hypot(qx - nx, qy - ny) < r {
                    return true;
                }
            }
        }
        false
    }
    fn simon_did(&self, k: usize, d: &Simon) -> bool {
        match d.cmd {
            Cmd::Zone(c, _) => {
                let (x, y) = self.mini_pos(k);
                if x < 0.0 || y < 0.0 {
                    return false;
                }
                self.grid.get(y.floor() as usize).and_then(|r| r.get(x.floor() as usize)) == Some(&c)
            }
            Cmd::Wall => self.simon_by_wall(k),
            Cmd::Still => !d.moved.contains(&self.players[k].id),
        }
    }
    pub(crate) fn simon_step(&mut self) {
        let t = self.tick;
        let d = self.simon().clone();
        if !d.say {
            if t >= d.until {
                self.simon_next();
            }
        } else {
            if d.cmd == Cmd::Still && t - d.from >= SIMON_REACT {
                for k in self.mini_live() {
                    let b = self.sim.body(self.players[k].h);
                    if js_hypot(b.vx, b.vy) > SIMON_STILL {
                        let id = self.players[k].id;
                        let m = &mut self.simon().moved;
                        if !m.contains(&id) {
                            m.push(id);
                        }
                    }
                }
            }
            if t >= d.until {
                let d = self.simon().clone();
                let left: Vec<usize> = self.mini_live().into_iter().filter(|&k| self.mini_in_round(self.players[k].id)).collect();
                let wrong: Vec<usize> = left.iter().copied().filter(|&k| self.simon_did(k, &d) != d.simon).collect();
                let outed = !wrong.is_empty() && wrong.len() < left.len();
                if outed {
                    for &k in &wrong {
                        let id = self.players[k].id;
                        self.mini_out_now(id);
                        self.pop(k, None, "trap", None);
                    }
                    let names: Vec<String> = wrong.iter().map(|&k| self.players[k].name.clone()).collect();
                    self.system(&format!("Out: {}.", names.join(", ")), None);
                } else if !wrong.is_empty() {
                    self.system("Everyone got that wrong. Nobody’s out.", None);
                }
                let text = if outed { format!("{} out", wrong.len()) } else if d.simon { "Everyone did it".into() } else { "Nobody fell for it".into() };
                let s = self.simon();
                s.say = false;
                s.until = t + SIMON_PAUSE;
                s.text = text;
                self.simon_publish();
            }
        }
        if t % 10 == 0 {
            let left = self.mini_playing().into_iter().filter(|&k| self.mini_in_round(self.players[k].id)).count();
            let d = self.simon().clone();
            let secs = ((d.until as f64 - t as f64) / 60.0).ceil().max(0.0) + 0.0;
            self.mini.as_mut().unwrap().hud = if d.say { format!("{} · {secs}", d.text) } else if !d.text.is_empty() { format!("{} · {left} left", d.text) } else { format!("{left} left") };
        }
    }

    // ---------- Tilt maze ----------
    fn tilt(&mut self) -> &mut Tilt {
        match &mut self.mini.as_mut().unwrap().game {
            Game::Tilt(d) => d,
            _ => unreachable!(),
        }
    }
    fn tilt_ref(&self) -> &Tilt {
        match &self.mini.as_ref().unwrap().game {
            Game::Tilt(d) => d,
            _ => unreachable!(),
        }
    }
    /// physics.ts tiltPush, in stepWorld after the belts and bands: every ball on the floor (active, not in the air,
    /// not frozen) gains TILT.accel the way the floor tilts (a map with `tilt`)
    pub(crate) fn tilt_push(&mut self) {
        let Some((_, (dx, dy), _, _)) = tilt_at(&self.map_def, self.tick) else { return };
        let a = TILT_ACCEL * (1.0 / 60.0);
        for k in 0..self.players.len() {
            let h = self.players[k].h;
            // (nor a ball in a cannon, p.can: cannon.rs; physics.ts airborne, the air's collision group: in an arena with a
            // ceiling a ball riding the walls is never in it and tilts too, as on the Node room)
            if h < 0 || !self.sim.body(h).active || self.airborne(k) || self.players[k].frozen > 0 || self.in_cannon(k) {
                continue;
            }
            let (vx, vy) = (self.sim.body(h).vx, self.sim.body(h).vy);
            self.sim.set_velocity(h, vx + dx * a, vy + dy * a);
        }
    }
    pub(crate) fn tilt_setup(&mut self) {
        let d = self.tilt();
        d.home.clear();
        d.first_at = 0;
        self.mini.as_mut().unwrap().hud.clear();
    }
    /// distGrid(): steps to the goal from every tile ('#' walls only), from the end zones in the features' order
    fn tilt_dist(&self) -> Vec<i32> {
        let (w, h) = (self.w, self.h);
        let mut d = vec![-1i32; (w * h) as usize];
        let mut q: Vec<i32> = vec![];
        for f in &self.feats {
            if f.kind == FeatKind::Endzone {
                let k = f.y as i32 * w + f.x as i32;
                d[k as usize] = 0;
                q.push(k);
            }
        }
        let mut i = 0;
        while i < q.len() {
            let k = q[i];
            let (x, y) = (k % w, k / w);
            for (ddx, ddy) in [(1, 0), (-1, 0), (0, 1), (0, -1)] {
                let (nx, ny) = (x + ddx, y + ddy);
                if nx < 0 || ny < 0 || nx >= w || ny >= h {
                    continue;
                }
                let nk = (ny * w + nx) as usize;
                if d[nk] >= 0 || self.grid[ny as usize].get(nx as usize) == Some(&'#') {
                    continue;
                }
                d[nk] = d[k as usize] + 1;
                q.push(nk as i32);
            }
            i += 1;
        }
        d
    }
    fn tilt_steps_left(&self, k: usize, dist: &[i32]) -> f64 {
        if self.players[k].h < 0 {
            return 1e9;
        }
        let (x, y) = self.mini_pos(k);
        let v = dist.get((y.floor() as i32 * self.w + x.floor() as i32) as usize).copied().unwrap_or(-1);
        if v < 0 { 1e9 } else { v as f64 }
    }
    fn tilt_at_goal(&self, k: usize) -> bool {
        let (x, y) = self.mini_pos(k);
        let cell = y.floor() as i64 * self.w as i64 + x.floor() as i64;
        cell >= 0 && self.by_cell.get(cell as usize).map_or(false, |c| c.iter().any(|&i| self.feats[i].kind == FeatKind::Endzone))
    }
    pub(crate) fn tilt_step(&mut self) {
        let t = self.tick;
        for k in self.mini_live() {
            let id = self.players[k].id;
            if self.tilt_ref().home.contains(&id) || !self.tilt_at_goal(k) {
                continue;
            }
            let d = self.tilt();
            d.home.push(id);
            let n = d.home.len();
            if n == 1 {
                d.first_at = t;
            }
            let m = self.mini.as_mut().unwrap();
            let pts = (4 - n as i64).max(1);
            m.set_pts(id, pts);
            self.events.push(Event::Mode { what: "finish", id, by: None, n: Some(n as i64) });
            let name = self.players[k].name.clone();
            self.system(&format!("{name} is home{}.", if n == 1 { " first" } else { "" }), None);
            self.pop(k, None, "leave", None);
        }
        let all = self.mini_playing();
        let d = self.tilt_ref().clone();
        if !all.is_empty() && all.iter().all(|&k| d.home.contains(&self.players[k].id)) {
            return self.mini_end();
        }
        if d.first_at != 0 && t - d.first_at >= 25 * 60 {
            return self.mini_end();
        }
        if t % 15 == 0 {
            let tl = tilt_at(&self.map_def, t);
            let soon = match tl {
                Some((_, _, next, turns)) if turns - t <= TILT_WARN => format!(" · {} next", tilt_word(next)),
                _ => String::new(),
            };
            let mut hud = format!("Tilting {}{soon}", tl.map_or("", |x| tilt_word(x.0)));
            if !d.home.is_empty() {
                hud += &format!(" · {} home", d.home.len());
            }
            if d.first_at != 0 {
                hud += &format!(" · {} s left", (25 - ((t - d.first_at) / 60) as i64).max(0));
            }
            let mine: Vec<(u8, String)> = d.home.iter().enumerate().map(|(i, &id)| (id, format!("You're home: {}{}", i + 1, ["st", "nd", "rd"].get(i).copied().unwrap_or("th")))).collect();
            let m = self.mini.as_mut().unwrap();
            m.hud = hud;
            m.mine = Some(mine);
        }
    }
    /// mayRespawn(p): home for the round
    pub(crate) fn tilt_may_respawn(&self, id: u8) -> bool {
        !self.tilt_ref().home.contains(&id)
    }
    /// rank(): home in order, then the rest by steps still to go (equal steps tie)
    pub(crate) fn tilt_rank(&self) -> Vec<Vec<u8>> {
        let dist = self.tilt_dist();
        let home = self.tilt_ref().home.clone();
        let mut rest: Vec<(f64, u8)> = self.mini_playing().into_iter().filter(|&k| !home.contains(&self.players[k].id)).map(|k| (self.tilt_steps_left(k, &dist), self.players[k].id)).collect();
        rest.sort_by(|a, b| a.0.partial_cmp(&b.0).unwrap_or(std::cmp::Ordering::Equal));
        let mut groups: Vec<Vec<u8>> = home.iter().map(|&id| vec![id]).collect();
        let mut prev = -1.0;
        for (l, id) in rest {
            if l == prev {
                groups.last_mut().unwrap().push(id);
            } else {
                groups.push(vec![id]);
            }
            prev = l;
        }
        groups
    }
}

// ---------- Basketball ----------
// (groupF.ts Hoops: the room's Eggball in its 'hoop' variant plays the ball, catches, throws, steals and baskets:
// egg.rs; this keeps the HUD line, the ranking and the result)
#[cfg_attr(tb_units, tb_units::units)] impl Room {
    pub(crate) fn hoops_setup(&mut self) {
        self.mini.as_mut().unwrap().hud = "Tip-off".into();
    }
    pub(crate) fn hoops_step(&mut self) {
        if self.tick % 15 != 0 {
            return;
        }
        let [r, b] = self.score;
        let what = match self.eggs.egg.as_ref().map(|e| (e.st.phase, e.st.holder)) {
            Some((super::egg::Phase::Goal, _)) => "Basket".to_string(),
            Some((super::egg::Phase::Kickoff, _)) => "Inbound".to_string(),
            Some((_, h)) if h != 0 && self.idx(h).is_some() => format!("{} has the ball", self.players[self.idx(h).unwrap()].name),
            _ => "Loose ball".to_string(),
        };
        self.mini.as_mut().unwrap().hud = format!("{what} · Red {r} · Blue {b}");
    }
    pub(crate) fn hoops_winner(&self) -> u8 {
        let [r, b] = self.score;
        if r > b { 1 } else if b > r { 2 } else { 0 }
    }
    /// rank(): the winning team first; a tie, everyone together
    pub(crate) fn hoops_rank(&self) -> Vec<Vec<u8>> {
        let all = self.mini_playing();
        let w = self.hoops_winner();
        if w == 0 {
            return vec![all.iter().map(|&k| self.players[k].id).collect()];
        }
        [all.iter().filter(|&&k| self.players[k].team == w).map(|&k| self.players[k].id).collect::<Vec<u8>>(), all.iter().filter(|&&k| self.players[k].team != w).map(|&k| self.players[k].id).collect()].into_iter().filter(|g| !g.is_empty()).collect()
    }
    /// result(): rows of id and place only (second place after the whole first group)
    pub(crate) fn hoops_result(&self) -> Value {
        let id = self.mini.as_ref().map_or(String::new(), |m| m.id().to_string());
        let rank = self.hoops_rank();
        let first = rank.first().map_or(0, |g| g.len());
        let rows: Vec<Value> = rank.iter().enumerate().flat_map(|(i, g)| g.iter().map(move |&id| json!({ "id": id, "place": if i > 0 { 1 + first } else { 1 } }))).collect();
        json!({ "k": "mini", "id": id, "teams": true, "rows": rows })
    }
}
#[cfg(tb_test_acts)] #[path = "../../room-wasm/src/test_room_modes/mini4.rs"] pub(crate) mod test_set;
