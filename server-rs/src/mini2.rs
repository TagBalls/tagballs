//! Party mini-games, part 2 (mini.rs is the frame): Musical chairs (groupA.ts MusicalChairs, an elimination game on
//! Parlor's buttons), Paint the floor (groupC.ts PaintFloor, Gallery) and Recall (groupC.ts MemoryTiles: the path,
//! held still while it shows, a drop off it pops). Their maps have bumper posts (bumpers.rs).
use super::mini::{jn, Game};
use super::*;
use serde_json::json;
use std::collections::BTreeMap;

/// groupA.ts sec(s): Math.round(s * TICK_RATE)
fn sec(s: f64) -> u32 {
    js_round(s * 60.0) as u32
}

// ---------- Musical chairs ----------

/// CHAIRS: music [3, 5] s, musicFew [7, 11] s (fewer than `two` left), find 3.4 s, gap 1.5 s, sit 0.62, off 0.95,
/// two 5, ringPad 2.2, ringMin 3.5
const CH_FIND: f64 = 3.4;
const CH_GAP: f64 = 1.5;
const CH_SIT: f64 = 0.62;
const CH_OFF: f64 = 0.95;
const CH_TWO: usize = 5;
const CH_RING_PAD: f64 = 2.2;
const CH_RING_MIN: f64 = 3.5;

/// ChairsData: the phase, its end, the chairs, the lit ones, who sits where (chair index: player, in key order), the
/// shrinking arena [cx, cy, r0, r1, t0, t1]
#[derive(Clone, Debug, Default)]
pub struct Chairs {
    phase: u8,
    until: u32,
    pads: Vec<(f64, f64)>,
    lit: Vec<usize>,
    own: BTreeMap<usize, u8>,
    ring: Option<[f64; 6]>,
}
const MUSIC: u8 = 0;
const STOP: u8 = 1;
const GAP: u8 = 2;

impl Chairs {
    /// data() written straight as text (statemsg.rs state_write)
    pub(crate) fn data_w(&self, out: &mut Vec<u8>) {
        use super::statemsg::{arr, num_keys, Jn, JsonWrite, Obj};
        let mut o = Obj::open(out);
        o.set("phase", ["music", "stop", "gap"][self.phase as usize]);
        o.set("until", &self.until);
        arr(o.key("pads"), &self.pads, |o, p| arr(o, [p.0, p.1], |o, x| Jn(x).json_write(o)));
        o.set("lit", &self.lit);
        num_keys(o.key("own"), self.own.iter().map(|(k, v)| (*k as u64, v)), |o, v| v.json_write(o));
        if let Some(r) = self.ring {
            arr(o.key("ring"), r, |o, x| Jn(x).json_write(o));
        }
        o.close();
    }
    /// the state's data
    pub(crate) fn data(&self) -> Value {
        let mut v = json!({
            "phase": (["music", "stop", "gap"][self.phase as usize]),
            "until": self.until,
            "pads": self.pads.iter().map(|p| json!([jn(p.0), jn(p.1)])).collect::<Vec<_>>(),
            "lit": self.lit,
            "own": self.own.iter().map(|(k, v)| (k.to_string(), json!(v))).collect::<serde_json::Map<String, Value>>(),
        });
        if let Some(r) = self.ring {
            v["ring"] = json!(r.iter().map(|&x| jn(x)).collect::<Vec<_>>());
        }
        v
    }
}
/// shared/minis/groupA.ts chairsRing: the arena's radius at a tick
fn chairs_ring(ring: Option<[f64; 6]>, tick: u32) -> f64 {
    let Some([_, _, r0, r1, t0, t1]) = ring else { return f64::INFINITY };
    let k = if t1 > t0 { ((tick as f64 - t0) / (t1 - t0)).min(1.0).max(0.0) } else { 1.0 };
    r0 + (r1 - r0) * k
}

// ---------- Paint the floor ----------

/// the painted floor: paintCells' tiles (index by cell), each tile's team, the tiles each team holds
#[derive(Clone, Debug, Default)]
pub struct Paint {
    cells: Vec<usize>,
    at: std::collections::HashMap<usize, usize>,
    paint: Vec<u8>,
    changed: bool,
    pub(crate) count: [u32; 2],
    /// 3 or 4 teams (fourteams.rs): tiles by team id
    pub(crate) counts: [u32; 5],
}
const B64: &[u8] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
/// shared/minis/groupC.ts packPaint: 2 bits a tile, base64
fn pack_paint(paint: &[u8]) -> String {
    let mut bytes = vec![0u8; paint.len().div_ceil(4)];
    for (i, &p) in paint.iter().enumerate() {
        bytes[i >> 2] |= (p & 3) << ((i & 3) * 2);
    }
    let mut out = String::new();
    let mut i = 0;
    while i < bytes.len() {
        let b = |k: usize| bytes.get(k).copied().unwrap_or(0) as u32;
        let n = (b(i) << 16) | (b(i + 1) << 8) | b(i + 2);
        out.push(B64[((n >> 18) & 63) as usize] as char);
        out.push(B64[((n >> 12) & 63) as usize] as char);
        out.push(if i + 1 < bytes.len() { B64[((n >> 6) & 63) as usize] as char } else { '=' });
        out.push(if i + 2 < bytes.len() { B64[(n & 63) as usize] as char } else { '=' });
        i += 3;
    }
    out
}

// ---------- Recall ----------

/// MEMORY: the path shows 3 s after the countdown, a ball drops 0.18 tiles into a wrong one, the round ends 12 s
/// after the first is across
const MEM_SHOW: u32 = 180;
const MEM_SLACK: f64 = 0.18;
const MEM_AFTER: u32 = 720;

#[derive(Clone, Debug, Default)]
pub struct Memory {
    /// the field (fieldOf: the field marks' box, else RECALL_FIELD)
    f: (i32, i32, i32, i32),
    path: Vec<i32>,
    path_list: Vec<i32>,
    holes: Vec<i32>,
    done: Vec<u8>,
    best: Vec<(u8, f64)>,
    /// the path tiles each player stood on (y * 1000 + x), in the Map's and each Set's order
    walked: Vec<(u8, Vec<i32>)>,
    pub(crate) show_until: u32,
    first_at: u32,
    /// (the bot brain) the tick each ball last dropped this round, in the Map's order (groupC.ts MemoryTiles.fell)
    fell: Vec<(u8, u32)>,
}

#[cfg_attr(tb_units, tb_units::units)] impl Room {
    fn chairs(&self) -> &Chairs {
        match &self.mini.as_ref().unwrap().game {
            Game::Chairs(c) => c,
            _ => unreachable!(),
        }
    }
    fn chairs_mut(&mut self) -> &mut Chairs {
        match &mut self.mini.as_mut().unwrap().game {
            Game::Chairs(c) => c,
            _ => unreachable!(),
        }
    }
    /// the chairs: the map's buttons, then its chair pads (Mode pieces)
    fn chairs_pads(&self) -> Vec<(f64, f64)> {
        let mut v: Vec<(f64, f64)> = self.feats.iter().filter(|f| f.kind == FeatKind::Button).map(|f| (f.cx, f.cy)).collect();
        v.extend(self.mini_marks("pad"));
        v
    }
    pub(crate) fn chairs_setup(&mut self) {
        let pads = self.chairs_pads();
        *self.chairs_mut() = Chairs { phase: MUSIC, until: 0, pads, ..Default::default() };
    }
    /// set(): a chairs set without pads takes the map's again
    fn chairs_fix_pads(&mut self) {
        if self.chairs().pads.is_empty() {
            let pads = self.chairs_pads();
            self.chairs_mut().pads = pads;
        }
    }
    /// begin(): the music, and the arena shrinking over the song to just hold the chairs the next stop needs
    pub(crate) fn chairs_begin(&mut self) {
        let left = self.mini_live().into_iter().filter(|&k| self.mini_in_round(self.players[k].id)).count();
        let (a, b) = if left < CH_TWO { (7.0, 11.0) } else { (3.0, 5.0) };
        let r = a + self.random() * (b - a);
        let until = self.tick + sec(r);
        let pads = if self.chairs().pads.is_empty() { self.chairs_pads() } else { self.chairs().pads.clone() };
        let n = if pads.is_empty() { 1.0 } else { pads.len() as f64 };
        let cx = pads.iter().fold(0.0, |t, p| t + p.0) / n;
        let cy = pads.iter().fold(0.0, |t, p| t + p.1) / n;
        let mut dists: Vec<f64> = pads.iter().map(|p| js_hypot(p.0 - cx, p.1 - cy)).collect();
        dists.sort_by(|x, y| x.partial_cmp(y).unwrap());
        let need = 1.max((pads.len() as i64).min(left as i64 - if left >= CH_TWO { 2 } else { 1 })) as usize;
        let full = dists.last().copied().unwrap_or(0.0) + CH_RING_PAD + 1.0;
        let ring = self.chairs().ring;
        let now = if ring.is_some() { chairs_ring(ring, self.tick) } else { full };
        let to = now.min(CH_RING_MIN.max(dists.get(need - 1).copied().unwrap_or(0.0) + CH_RING_PAD));
        let t = self.tick;
        let c = self.chairs_mut();
        c.phase = MUSIC;
        c.until = until;
        c.lit.clear();
        c.own.clear();
        c.ring = Some([cx, cy, now, to, t as f64, until as f64]);
        self.chairs_fix_pads();
    }
    pub(crate) fn chairs_step(&mut self) {
        let left: Vec<usize> = self.mini_live().into_iter().filter(|&k| self.mini_in_round(self.players[k].id)).collect();
        let t = self.tick;
        let (phase, until) = (self.chairs().phase, self.chairs().until);
        if phase == MUSIC && t >= until {
            // (only chairs inside the arena light up)
            let c = self.chairs();
            let r = chairs_ring(c.ring, t);
            let inside: Vec<usize> = (0..c.pads.len()).filter(|&i| c.ring.map_or(true, |g| js_hypot(c.pads[i].0 - g[0], c.pads[i].1 - g[1]) <= r - 0.3)).collect();
            let mut pool = if inside.is_empty() { (0..c.pads.len()).collect() } else { inside };
            let n = 1.max((pool.len() as i64).min(left.len() as i64 - if left.len() >= CH_TWO { 2 } else { 1 })) as usize;
            // (shuffle: Fisher-Yates from the end, the room's Math.random)
            let mut i = pool.len();
            while i > 1 {
                i -= 1;
                let j = (self.random() * (i + 1) as f64).floor() as usize;
                pool.swap(i, j);
            }
            pool.truncate(n);
            let c = self.chairs_mut();
            c.phase = STOP;
            c.until = t + sec(CH_FIND);
            c.lit = pool;
            c.own.clear();
            self.chairs_fix_pads();
        } else if phase == STOP {
            // (a sitter shoved off (or out) frees the chair; a ball on a lit, free chair takes it, one each)
            let mut own = self.chairs().own.clone();
            for (i, id) in self.chairs().own.clone() {
                let (x, y) = self.chairs().pads[i];
                let q = self.idx(id).filter(|&k| self.players[k].alive && self.players[k].h >= 0).map(|k| self.mini_pos(k));
                if q.map_or(true, |q| js_hypot(q.0 - x, q.1 - y) > CH_OFF) {
                    own.remove(&i);
                }
            }
            let mut owners: Vec<u8> = own.values().copied().collect();
            for &k in &left {
                let id = self.players[k].id;
                if owners.contains(&id) {
                    continue;
                }
                let (qx, qy) = self.mini_pos(k);
                for &i in &self.chairs().lit.clone() {
                    if own.contains_key(&i) {
                        continue;
                    }
                    let (x, y) = self.chairs().pads[i];
                    if js_hypot(qx - x, qy - y) < CH_SIT {
                        own.insert(i, id);
                        owners.push(id);
                        break;
                    }
                }
            }
            if own != self.chairs().own {
                self.chairs_mut().own = own;
                self.chairs_fix_pads();
            }
            if t >= self.chairs().until {
                let seated: Vec<u8> = self.chairs().own.values().copied().collect();
                let in_round: Vec<usize> = self.mini_playing().into_iter().filter(|&k| self.mini_in_round(self.players[k].id)).collect();
                // (nobody seated at all: nobody's out, the music again)
                let outs: Vec<usize> = if seated.is_empty() { vec![] } else { in_round.into_iter().filter(|&k| !seated.contains(&self.players[k].id)).collect() };
                let names: Vec<String> = outs.iter().map(|&k| self.players[k].name.clone()).collect();
                for &k in &outs {
                    let id = self.players[k].id;
                    self.mini_out_now(id);
                    if self.players[k].alive {
                        self.pop(k, None, "trap", None);
                    }
                }
                let text = if !names.is_empty() { format!("No chair: {}.", names.join(", ")) } else if !seated.is_empty() { "Everyone found a chair.".to_string() } else { "Nobody sat down. Again!".to_string() };
                self.system(&text, None);
                let c = self.chairs_mut();
                c.phase = GAP;
                c.until = t + sec(CH_GAP);
                self.chairs_fix_pads();
            }
        } else if phase == GAP && t >= until {
            self.chairs_begin();
        }
        if t % 15 == 0 {
            let c = self.chairs().clone();
            let secs = ((c.until as f64 - t as f64) / 60.0).ceil().max(0.0);
            let hud = match c.phase {
                MUSIC => format!("Music playing · {} left", left.len()),
                STOP => format!("Find a chair · {secs}"),
                _ => format!("{} left", left.len()),
            };
            let mine = (c.phase == STOP).then(|| {
                let seated: Vec<u8> = c.own.values().copied().collect();
                left.iter().map(|&k| self.players[k].id).filter(|id| seated.contains(id)).map(|id| (id, "You have a chair".to_string())).collect::<Vec<_>>()
            });
            let m = self.mini.as_mut().unwrap();
            m.hud = hud;
            m.mine = mine;
        }
    }

    // ---------- Paint the floor ----------

    pub(crate) fn paint_brain_x(&self) -> String {
        let p = &self.paint().paint;
        if self.team_list().len() > 2 {
            return format!("{{\"p\":\"{}\"}}", p.iter().map(|v| char::from(b'0' + (v & 7))).collect::<String>());
        }
        format!("{{\"p\":\"{}\"}}", pack_paint(p))
    }
    fn paint(&self) -> &Paint {
        match &self.mini.as_ref().unwrap().game {
            Game::Paint(p) => p,
            _ => unreachable!(),
        }
    }
    fn paint_mut(&mut self) -> &mut Paint {
        match &mut self.mini.as_mut().unwrap().game {
            Game::Paint(p) => p,
            _ => unreachable!(),
        }
    }
    /// setup(): paintCells (every tile but empty space, walls and corner pieces), all bare
    pub(crate) fn paint_setup(&mut self) {
        let rows: Vec<Vec<char>> = self.map_def["tiles"].as_array().map_or(vec![], |a| a.iter().map(|r| r.as_str().unwrap_or("").chars().collect()).collect());
        let w = rows.iter().map(|r| r.len()).max().unwrap_or(0);
        let mut cells = vec![];
        for (y, row) in rows.iter().enumerate() {
            for (x, &c) in row.iter().enumerate() {
                if c != ' ' && !super::mini::solid_char(Some(c)) && !matches!(c, '7' | '9' | '1' | '3') {
                    cells.push(y * w + x);
                }
            }
        }
        let at = cells.iter().enumerate().map(|(i, &c)| (c, i)).collect();
        let n = cells.len();
        *self.paint_mut() = Paint { cells, at, paint: vec![0; n], changed: true, count: [0, 0], counts: [0; 5] };
        self.paint_publish();
    }
    fn paint_publish(&mut self) {
        let teams = self.team_list();
        let p = self.paint();
        let n = if p.cells.is_empty() { 1.0 } else { p.cells.len() as f64 };
        let pct = |c: u32| js_round((c as f64 / n) * 100.0);
        if teams.len() > 2 {
            // (3 or 4 teams: a digit a tile, every team's share, green's and gold's tiles in score34: fourteams.rs)
            let data = json!({ "n": p.cells.len(), "g4": p.paint.iter().map(|v| char::from(b'0' + (v & 7))).collect::<String>() });
            let hud = teams.iter().map(|&t| format!("{} {}%", super::msgs::team_name(t), pct(p.counts[t as usize]))).collect::<Vec<_>>().join(" · ");
            let c = p.counts;
            self.score = [c[1], c[2]];
            self.score34 = [c[3], c[4]];
            self.paint_mut().changed = false;
            let m = self.mini.as_mut().unwrap();
            m.data = Some(data);
            m.hud = hud;
            return;
        }
        let data = json!({ "n": p.cells.len(), "g": pack_paint(&p.paint) });
        let hud = format!("Red {}% · Blue {}%", pct(p.count[0]), pct(p.count[1]));
        let count = p.count;
        self.score = count;
        self.paint_mut().changed = false;
        let m = self.mini.as_mut().unwrap();
        m.data = Some(data);
        m.hud = hud;
    }
    pub(crate) fn paint_step(&mut self) {
        if self.tick % 2 == 0 {
            let w = self.w as i64;
            for k in self.mini_live() {
                let team = self.players[k].team;
                if team == 0 || team as usize > self.n_teams() {
                    continue;
                }
                let (qx, qy) = self.mini_pos(k);
                let cell = qy.floor() as i64 * w + qx.floor() as i64;
                let Some(&i) = (cell >= 0).then(|| self.paint().at.get(&(cell as usize))).flatten() else { continue };
                if self.paint().paint[i] == team {
                    continue;
                }
                let id = self.players[k].id;
                let p = self.paint_mut();
                if p.paint[i] != 0 {
                    if p.paint[i] <= 2 {
                        p.count[(p.paint[i] - 1) as usize] -= 1;
                    }
                    p.counts[p.paint[i] as usize] -= 1;
                }
                p.paint[i] = team;
                if team <= 2 {
                    p.count[(team - 1) as usize] += 1;
                }
                p.counts[team as usize] += 1;
                p.changed = true;
                self.mini_add(id, 1);
            }
        }
        if self.paint().changed && self.tick % 15 == 0 {
            self.paint_publish();
        }
    }
    pub(crate) fn paint_time_up(&mut self) {
        self.paint_publish();
        let w = self.paint_winner();
        let line = if w != 0 { format!("{} painted more.", super::msgs::team_name(w)) } else { "A dead heat.".to_string() };
        self.system(&line, None);
    }

    /// winner(): the most tiles (winnerOfTeams with 3 or 4 teams: the one team with the most, 0 on a tie)
    pub(crate) fn paint_winner(&self) -> u8 {
        let teams = self.team_list();
        let p = self.paint();
        if teams.len() > 2 {
            let best = teams.iter().map(|&t| p.counts[t as usize]).max().unwrap_or(0);
            let top: Vec<u8> = teams.iter().copied().filter(|&t| p.counts[t as usize] == best).collect();
            return if top.len() == 1 { top[0] } else { 0 };
        }
        if p.count[0] > p.count[1] { 1 } else if p.count[1] > p.count[0] { 2 } else { 0 }
    }
    /// rank() with 3 or 4 teams (byTeams): the teams by tiles, best first, teams level together
    pub(crate) fn paint_rank4(&self, all: &[usize]) -> Vec<Vec<u8>> {
        let p = self.paint();
        let mut by: Vec<(u32, Vec<u8>)> = vec![];
        for t in self.team_list() {
            let ids: Vec<u8> = all.iter().filter(|&&k| self.players[k].team == t).map(|&k| self.players[k].id).collect();
            if ids.is_empty() {
                continue;
            }
            let c = p.counts[t as usize];
            match by.iter_mut().find(|e| e.0 == c) {
                Some(e) => e.1.extend(ids),
                None => by.push((c, ids)),
            }
        }
        by.sort_by(|a, b| b.0.cmp(&a.0));
        by.into_iter().map(|e| e.1).collect()
    }

    // ---------- Recall ----------

    /// (the bot brain, brainx.rs) groupC.ts MemoryTiles.botExtra: the tick each ball last dropped and the path,
    /// {"f":[[id, tick], ...],"p":[x, y, ...]}
    pub(crate) fn memory_brain_x(&self) -> String {
        let d = self.memory();
        let f: Vec<String> = d.fell.iter().map(|(id, t)| format!("[{},{}]", id, t)).collect();
        let p: Vec<String> = d.path_list.iter().map(|v| v.to_string()).collect();
        format!("{{\"f\":[{}],\"p\":[{}]}}", f.join(","), p.join(","))
    }
    fn memory(&self) -> &Memory {
        match &self.mini.as_ref().unwrap().game {
            Game::Memory(d) => d,
            _ => unreachable!(),
        }
    }
    fn memory_mut(&mut self) -> &mut Memory {
        match &mut self.mini.as_mut().unwrap().game {
            Game::Memory(d) => d,
            _ => unreachable!(),
        }
    }
    /// fieldOf(mapDef): the box round the field marks, else RECALL_FIELD
    fn memory_field(&self) -> (i32, i32, i32, i32) {
        let c = self.mini_marks("field");
        if c.len() < 2 {
            return (8, 2, 26, 14);
        }
        let (mut x0, mut x1, mut y0, mut y1) = (f64::INFINITY, f64::NEG_INFINITY, f64::INFINITY, f64::NEG_INFINITY);
        for &(x, y) in &c {
            x0 = x0.min(x);
            x1 = x1.max(x);
            y0 = y0.min(y);
            y1 = y1.max(y);
        }
        let (x0, x1, y0, y1) = (js_round(x0) as i32, js_round(x1) as i32, js_round(y0) as i32, js_round(y1) as i32);
        if x1 - x0 >= 2 && y1 - y0 >= 3 { (x0, y0, x1 - x0, y1 - y0) } else { (8, 2, 26, 14) }
    }
    pub(crate) fn memory_setup(&mut self) {
        let f = self.memory_field();
        *self.memory_mut() = Memory { f, ..Default::default() };
        self.memory_make_path();
        self.memory_publish();
    }
    /// makePath(): left to right, at each column a step or two up or down (never back), then right
    fn memory_make_path(&mut self) {
        let (x, y, w, h) = self.memory().f;
        let mut cy = y + 2 + (self.random() * (h - 4) as f64).floor() as i32;
        let mut list = vec![];
        let mut last = 0;
        for cx in x..x + w {
            list.push(cx);
            list.push(cy);
            if cx == x + w - 1 {
                break;
            }
            if self.random() < 0.55 {
                let l = if last != 0 { last } else { 1 };
                let mut dir = if self.random() < 0.5 { l } else { -l };
                if cy + dir < y + 1 || cy + dir > y + h - 2 {
                    dir = -dir;
                }
                let n = 1 + (self.random() * 3.0).floor() as i32;
                let mut k = 0;
                while k < n && cy + dir >= y + 1 && cy + dir <= y + h - 2 {
                    cy += dir;
                    list.push(cx);
                    list.push(cy);
                    k += 1;
                }
                last = dir;
            }
        }
        let d = self.memory_mut();
        d.path = list.chunks(2).map(|p| p[1] * 1000 + p[0]).collect();
        d.path_list = list;
    }
    fn memory_publish(&mut self) {
        let on = self.mini.as_ref().unwrap().on;
        let d = self.memory();
        let showing = !on || self.phase == PHASE_COUNTDOWN || self.tick < d.show_until;
        let mut v = json!({ "f": [d.f.0, d.f.1, d.f.2, d.f.3], "o": d.holes, "s": d.show_until, "done": d.done });
        if showing {
            v["p"] = json!(d.path_list);
        }
        if !d.walked.is_empty() {
            let g: serde_json::Map<String, Value> = d.walked.iter().filter(|w| !w.1.is_empty()).map(|(id, set)| (id.to_string(), json!(set.iter().flat_map(|&k| [k % 1000, k / 1000]).collect::<Vec<_>>()))).collect();
            v["g"] = Value::Object(g);
        }
        self.mini.as_mut().unwrap().data = Some(v);
    }
    /// countdown(): the path shows to the countdown's end and MEMORY.show after
    pub(crate) fn memory_countdown(&mut self) {
        let s = self.phase_ends.max(self.tick) + MEM_SHOW;
        self.memory_mut().show_until = s;
        self.mini.as_mut().unwrap().hud = "Watch the path".into();
        self.memory_publish();
    }
    pub(crate) fn memory_begin(&mut self) {
        let t = self.tick;
        if self.memory().show_until < t {
            self.memory_mut().show_until = t + MEM_SHOW;
        }
        self.memory_publish();
    }
    pub(crate) fn memory_step(&mut self) {
        let (x, y, w, h) = self.memory().f;
        let t = self.tick;
        if t == self.memory().show_until {
            self.mini.as_mut().unwrap().hud = "Cross".into();
            self.memory_publish();
        }
        if t < self.memory().show_until {
            return;
        }
        for k in self.mini_live() {
            let id = self.players[k].id;
            if self.memory().done.contains(&id) {
                continue;
            }
            let (qx, qy) = self.mini_pos(k);
            let d = self.memory_mut();
            match d.best.iter_mut().find(|b| b.0 == id) {
                Some(b) => b.1 = b.1.max(qx),
                None => d.best.push((id, 0f64.max(qx))),
            }
            if qx >= (x + w) as f64 + 0.6 {
                let d = self.memory_mut();
                d.done.push(id);
                if d.first_at == 0 {
                    d.first_at = t;
                }
                let n = d.done.len();
                let all = self.mini_playing().len();
                self.mini_add(id, 1.max(all as i64 + 1 - n as i64));
                let hud = if n == 1 { format!("{} made it", self.players[k].name) } else { format!("{n} across") };
                self.mini.as_mut().unwrap().hud = hud;
                self.events.push(Event::Mode { what: "finish", id, by: None, n: Some(n as i64) });
                self.memory_publish();
                continue;
            }
            // (memory-jump: a ball in the air, hopping with Jump on, is over no tile: the one it lands on counts)
            if self.flying(k) {
                continue;
            }
            let (tx, ty) = (qx.floor() as i32, qy.floor() as i32);
            if tx < x || ty < y || tx >= x + w || ty >= y + h {
                continue;
            }
            let key = ty * 1000 + tx;
            if self.memory().path.contains(&key) {
                // (a good tile stood on: theirs to see green from now on)
                let d = self.memory_mut();
                let set = match d.walked.iter().position(|w| w.0 == id) {
                    Some(p) => &mut d.walked[p].1,
                    None => {
                        d.walked.push((id, vec![]));
                        &mut d.walked.last_mut().unwrap().1
                    }
                };
                if !set.contains(&key) {
                    set.push(key);
                    self.memory_publish();
                }
                continue;
            }
            // (far enough into a wrong tile: away from every path tile by the slack)
            let mut gap = f64::INFINITY;
            for dy in -1..=1 {
                for dx in -1..=1 {
                    if !self.memory().path.contains(&((ty + dy) * 1000 + tx + dx)) {
                        continue;
                    }
                    let nx = ((tx + dx) as f64).max(qx.min((tx + dx + 1) as f64));
                    let ny = ((ty + dy) as f64).max(qy.min((ty + dy + 1) as f64));
                    gap = gap.min(js_hypot(qx - nx, qy - ny));
                }
            }
            if gap < MEM_SLACK {
                continue;
            }
            let d = self.memory_mut();
            if !d.holes.chunks(2).any(|p| p[0] == tx && p[1] == ty) {
                d.holes.push(tx);
                d.holes.push(ty);
            }
            let (id, t) = (self.players[k].id, self.tick);
            let d = self.memory_mut();
            if let Some(e) = d.fell.iter_mut().find(|e| e.0 == id) {
                e.1 = t;
            } else {
                d.fell.push((id, t));
            }
            self.pop(k, None, "fall", None);
            self.memory_publish();
        }
        let all = self.mini_playing().len();
        let d = self.memory();
        if all > 0 && (d.done.len() >= all || (d.first_at != 0 && t - d.first_at >= MEM_AFTER)) {
            self.mini_end();
        }
    }
    /// rank(): finish order, then how far each got
    pub(crate) fn memory_rank(&self, d: &Memory) -> Vec<Vec<u8>> {
        let all: Vec<u8> = self.mini_playing().into_iter().map(|k| self.players[k].id).collect();
        let mut groups: Vec<Vec<u8>> = d.done.iter().filter(|id| all.contains(id)).map(|&id| vec![id]).collect();
        let mut rest: Vec<u8> = all.iter().copied().filter(|id| !d.done.contains(id)).collect();
        let best = |id: u8| d.best.iter().find(|b| b.0 == id).map_or(0.0, |b| b.1);
        rest.sort_by(|a, b| best(*b).partial_cmp(&best(*a)).unwrap_or(std::cmp::Ordering::Equal));
        groups.extend(rest.into_iter().map(|id| vec![id]));
        groups
    }
}
#[cfg(tb_test_acts)] #[path = "../../room-wasm/src/test_room_modes/mini2.rs"] pub(crate) mod test_set;

#[cfg(test)]
mod memory_jump_tests {
    use super::*;
    use serde_json::json;
    /// memory-jump: with Jump on (MapDef.jump), a ball in the air over a wrong tile drops nothing and isn't dropped;
    /// the same ball on the ground there falls (the control)
    fn wrong_tile(z: f64) -> (usize, bool) {
        let rows: Vec<String> = (0..10).map(|y| if y == 0 || y == 9 { "#".repeat(16) } else { format!("#{}#", ".".repeat(14)) }).collect();
        let map = json!({ "id": "t-recall", "mode": "mini", "mini": "memory", "jump": true, "tiles": rows, "marks": [{ "k": "field", "x": 3, "y": 1 }, { "k": "field", "x": 13, "y": 8 }], "spawnZones": [{ "team": 1, "x": 1.5, "y": 4.5, "r": 1 }, { "team": 2, "x": 1.5, "y": 4.5, "r": 1 }] });
        let mut base: Value = serde_json::from_str(include_str!("../tests/room-base.json")).unwrap();
        base["players"] = json!([{ "name": "A", "team": 1 }]);
        base["fillTo"] = json!(1);
        let mut room = Room::from_map(&map, &base, &[1]).expect("map engine");
        room.phase = crate::room::PHASE_PLAYING;
        // (the ball in play first)
        for _ in 0..600 {
            if room.players[0].h >= 0 && room.players[0].alive {
                break;
            }
            room.step();
        }
        assert!(room.players[0].h >= 0, "no ball");
        assert!(room.jump_on());
        room.memory_setup();
        // (the path shown and gone; one tile of it only, far from the ball)
        let d = room.memory_mut();
        d.show_until = 0;
        d.path = vec![1 * 1000 + 12];
        let h = room.players[0].h;
        room.sim.set_transform(h, 7.5, 5.5, 0.0);
        room.sim.set_velocity(h, 0.0, 0.0);
        if z > 0.0 {
            let g = room.sim.ground.as_mut().unwrap();
            let mut a = g.air_of(h);
            a.z = z;
            a.vz = 1.0;
            a.up = true;
            g.air.insert(h, a);
        }
        room.memory_step();
        (room.memory().holes.len() / 2, room.players[0].alive)
    }
    #[test]
    fn a_jump_is_over_no_tile() {
        assert_eq!(wrong_tile(0.0), (1, false));
        assert_eq!(wrong_tile(0.4), (0, true));
    }
}
