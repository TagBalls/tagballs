use crate::goldens::{self, Source, Tick};
use crate::record::{js_numbers, setup_def, Script};
use crate::room::Room;
use serde_json::{json, Value};

/// lavaPlay.ts LavaStats, the counts the test sums
#[derive(Default)]
struct LavaStats {
    lava_deaths: u64,
    burn: u64,
    lava_live: u64,
    up_first: u64,
    up_n: u64,
    up_late: u64,
    up_late_n: u64,
}
/// volleyPlay.ts VolleyStats, the counts the test sums
#[derive(Default)]
struct VolleyStats {
    hits: u64,
    rallies: u64,
    ticks: u64,
}

#[derive(Default)]
struct VolleyTimes {
    /// the ball's speed and its sideways speed just after each hit
    hit_v: Vec<f64>,
    hit_vx: Vec<f64>,
    /// each flight (a hit to the next hit or the point): its ticks, whether it crossed the net, the ticks to the net
    flights: Vec<(u32, bool, u32)>,
    /// each rally (the serve's hit to the point): its ticks and touches
    rallies: Vec<(u32, u32)>,
    /// each point to the ball hung again, and hung to the serve's hit
    pause: Vec<u32>,
    hang: Vec<u32>,
    /// each game: its ticks on (the countdown out), the countdown's ticks, its score
    games: Vec<(u32, u32, [u32; 2])>,
    /// the players' fastest sideways and up speeds
    run: f64,
    up: f64,
    // (the state between ticks)
    flight: Option<(u32, f64, Option<u32>)>,
    rally: Option<(u32, u32)>,
    point_at: Option<u32>,
    hung_at: Option<u32>,
    on_at: Option<u32>,
    cd_at: Option<u32>,
    cd: u32,
    was_on: bool,
    was_wait: bool,
    /// serves that served themselves
    auto: u32,
}

impl VolleyTimes {
    fn count(&mut self, room: &Room, hits: &[u8], scored: bool) {
        let t = room.tick;
        let (on, probe) = room.volley_probe();
        let on = on && (room.phase == crate::room::PHASE_PLAYING || room.phase == crate::room::PHASE_OVERTIME);
        if room.phase == crate::room::PHASE_COUNTDOWN && self.cd_at.is_none() {
            self.cd_at = Some(t);
        }
        if on && !self.was_on {
            self.on_at = Some(t);
            self.cd = self.cd_at.map_or(0, |c| t - c);
            self.cd_at = None;
        }
        if !on && self.was_on {
            if let Some(a) = self.on_at.take() {
                self.games.push((t - a, self.cd, room.score));
            }
            // (the game's last point)
            if let (true, Some((a, n))) = (scored, self.rally) {
                self.rallies.push((t - a, n));
            }
            (self.flight, self.rally, self.point_at, self.hung_at) = (None, None, None, None);
        }
        self.was_on = on;
        if !on {
            self.was_wait = true;
            return;
        }
        for i in 0..room.players.len() {
            let p = &room.players[i];
            if p.bot.is_some() && p.alive && p.h >= 0 {
                let b = room.sim.body(p.h);
                self.run = self.run.max(b.vx.abs());
                self.up = self.up.max(-b.vy);
            }
        }
        let Some((wait, pause, net, snap)) = probe else { return };
        let tick_flight = |f: &mut Option<(u32, f64, Option<u32>)>| {
            if let (Some((_, x0, cross)), Some((x, ..))) = (f.as_mut(), snap) {
                if cross.is_none() && (*x0 - net).signum() != (x - net).signum() {
                    *cross = Some(t);
                }
            }
        };
        tick_flight(&mut self.flight);
        let end_flight = |s: &mut VolleyTimes| {
            if let Some((a, _, c)) = s.flight.take() {
                s.flights.push((t - a, c.is_some(), c.map_or(0, |c| c - a)));
            }
        };
        if scored {
            end_flight(self);
            if let Some((a, n)) = self.rally.take() {
                self.rallies.push((t - a, n));
            }
            self.point_at = Some(t);
        }
        if on && wait && pause == 0 && snap.is_some() && self.hung_at.is_none() {
            if let Some(p) = self.point_at.take() {
                self.pause.push(t - p);
            }
            self.hung_at = Some(t);
        }
        // (a serve that served itself: the rally on, no touch)
        if self.was_wait && !wait && hits.is_empty() {
            if let Some(h) = self.hung_at.take() {
                self.hang.push(t - h);
                self.rally = Some((t, 0));
                self.auto += 1;
                if let Some((x, ..)) = snap {
                    self.flight = Some((t, x, None));
                }
            }
        }
        self.was_wait = wait;
        if !hits.is_empty() {
            end_flight(self);
            if let Some((x, _, vx, vy)) = snap {
                self.hit_v.push(vx.hypot(vy));
                self.hit_vx.push(vx.abs());
                self.flight = Some((t, x, None));
            }
            if let Some(h) = self.hung_at.take() {
                self.hang.push(t - h);
                self.rally = Some((t, 0));
            }
            if let Some(r) = self.rally.as_mut() {
                r.1 += 1;
            }
        }
    }
    fn merge(&mut self, o: VolleyTimes) {
        self.hit_v.extend(o.hit_v);
        self.hit_vx.extend(o.hit_vx);
        self.flights.extend(o.flights);
        self.rallies.extend(o.rallies);
        self.pause.extend(o.pause);
        self.hang.extend(o.hang);
        self.games.extend(o.games);
        self.run = self.run.max(o.run);
        self.auto += o.auto;
        self.up = self.up.max(o.up);
    }
    fn report(&self, label: &str) {
        let s = |v: &[f64]| -> String {
            if v.is_empty() {
                return "-".into();
            }
            let mut w = v.to_vec();
            w.sort_by(|a, b| a.partial_cmp(b).unwrap());
            format!("mean {:.2} med {:.2} p90 {:.2} n {}", w.iter().sum::<f64>() / w.len() as f64, w[w.len() / 2], w[(w.len() * 9) / 10], w.len())
        };
        let sec = |v: Vec<u32>| s(&v.iter().map(|&x| x as f64 / 60.0).collect::<Vec<_>>());
        println!("VSTATS {label} hit speed (tiles/s): {}", s(&self.hit_v));
        println!("VSTATS {label} hit sideways speed: {}", s(&self.hit_vx));
        println!("VSTATS {label} flight s (hit to next hit or point): {}", sec(self.flights.iter().map(|f| f.0).collect()));
        let over: Vec<u32> = self.flights.iter().filter(|f| f.1).map(|f| f.2).collect();
        println!("VSTATS {label} hit to over the net s ({} of {} flights cross): {}", over.len(), self.flights.len(), sec(over.clone()));
        println!("VSTATS {label} rally s (serve hit to point): {}", sec(self.rallies.iter().map(|r| r.0).collect()));
        println!("VSTATS {label} touches a rally: {}", s(&self.rallies.iter().map(|r| r.1 as f64).collect::<Vec<_>>()));
        println!("VSTATS {label} point to ball hung s: {}", sec(self.pause.clone()));
        println!("VSTATS {label} ball hung to serve s ({} served themselves): {}", self.auto, sec(self.hang.clone()));
        let pm = self.rallies.len() as f64 / (self.games.iter().map(|g| g.0).sum::<u32>().max(1) as f64 / 3600.0);
        println!("VSTATS {label} points a minute of play: {pm:.2}");
        let won = self.games.iter().filter(|g| g.2[0].max(g.2[1]) >= 5).count();
        println!("VSTATS {label} game s (on, countdown out): {}; countdown s {}; {} of {} reached 5; scores {:?}", sec(self.games.iter().map(|g| g.0).collect()), sec(self.games.iter().map(|g| g.1).collect()), won, self.games.len(), self.games.iter().map(|g| g.2).collect::<Vec<_>>());
        println!("VSTATS {label} players: fastest sideways {:.2}, fastest up {:.2} tiles/s", self.run, self.up);
    }
}

/// one part's play: the TypeScript loop's turns (`total`), its bots, its edits and its counts
struct Part {
    inner: Script,
    lava: bool,
    total: usize,
    /// bots added after the first step, and each one's team
    teams: Vec<u8>,
    old: bool,
    /// mode blocks the control changed
    stripped: u64,
    // (lava) Stoneback's most, the lava as the last count saw it, its start's tick, each bot's last (live, in it)
    mx: f64,
    lava_was: bool,
    lava_at: Option<u32>,
    prev: Vec<(u8, Option<bool>)>,
    lv: LavaStats,
    // (volley) the turn the round was seen ended, the score as last counted
    ended_at: Option<usize>,
    score: [u32; 2],
    vb: VolleyStats,
    /// VOLLEY_STATS=1: the game's times
    vt: Option<VolleyTimes>,
}

impl Part {
    /// the count after a turn's step (lavaPlay.ts, volleyPlay.ts: after room.step())
    fn count(&mut self, room: &Room) {
        if !self.lava {
            self.vb.ticks += 1;
            let s = room.score;
            let mut scored = false;
            for k in 0..2 {
                if s[k] > self.score[k] {
                    self.vb.rallies += 1;
                    scored = true;
                }
            }
            self.score = s;
            if let Some(vt) = self.vt.as_mut() {
                vt.count(room, &room.volley_hit_now(), scored);
            }
            for id in room.volley_hit_now() {
                if room.index_of(id).is_some_and(|i| room.players[i].bot.is_some()) {
                    self.vb.hits += 1;
                }
            }
            return;
        }
        let Some((_, _, top, lava_y)) = room.dg_lava_probe() else { return };
        let lava = top.is_finite();
        let bots: Vec<usize> = (0..room.players.len()).filter(|&i| room.players[i].bot.is_some() && room.players[i].team != 0).collect();
        let live = |i: usize| room.players[i].alive && room.players[i].h >= 0;
        let y_of = |i: usize| room.sim.body(room.players[i].h).py;
        // (up high: on something over the lava's final line, as it starts and at its full height 5 s in)
        let up = |i: usize| y_of(i) + 0.19 < lava_y;
        if lava && !self.lava_was {
            self.lava_at = Some(room.tick);
            for &i in bots.iter().filter(|&&i| live(i)) {
                self.lv.up_n += 1;
                self.lv.up_first += up(i) as u64;
            }
        }
        if lava && self.lava_at.is_some_and(|at| room.tick == at + 5 * 60) {
            for &i in bots.iter().filter(|&&i| live(i)) {
                self.lv.up_late_n += 1;
                self.lv.up_late += up(i) as u64;
            }
        }
        for &i in &bots {
            let id = room.players[i].id;
            let pv = self.prev.iter().find(|p| p.0 == id).and_then(|p| p.1);
            let now = if live(i) { Some(y_of(i) + 0.19 > top) } else { None };
            if let (Some(was_in), None) = (pv, now) {
                self.lv.lava_deaths += was_in as u64;
            }
            if let Some(inl) = now.filter(|_| lava) {
                self.lv.lava_live += 1;
                self.lv.burn += inl as u64;
            }
            match self.prev.iter_mut().find(|p| p.0 == id) {
                Some(p) => p.1 = now,
                None => self.prev.push((id, now)),
            }
        }
        self.lava_was = lava;
    }
    /// a turn's edits before its step: the bots after the first step; lava: dungeon-test's scenario (the boss held a
    /// little over a third for 6 s, phase 2 close, then kept alive through 20 s of lava, the lives topped up); volley:
    /// the round started again half a second after it ends, as the host does
    fn edits(&mut self, t: usize, room: &mut Room) {
        if t == 0 {
            for &team in &self.teams {
                let name = room.bot_name();
                room.add_bot(team, &name);
            }
        }
        if self.lava {
            const HOLD: usize = 6 * 60;
            let Some((b, _, _, _)) = room.dg_lava_probe() else { return };
            if let Some((_, m)) = b.filter(|_| self.mx == 0.0) {
                self.mx = m;
            }
            let mx = self.mx;
            let hp = b.map(|(hp, _)| {
                if t == 0 {
                    (mx * 0.38).floor()
                } else if t < HOLD {
                    hp.max((mx * 0.34).floor())
                } else if t == HOLD {
                    (mx * 0.32).floor()
                } else {
                    hp.max((mx * 0.12).floor())
                }
            });
            room.dg_lava_force(hp, 99);
            return;
        }
        if room.phase == crate::room::PHASE_ENDED {
            match self.ended_at {
                None => self.ended_at = Some(t),
                Some(at) if t - at >= 30 => {
                    room.start_countdown();
                    self.ended_at = None;
                    self.score = [0, 0];
                }
                _ => {}
            }
        }
    }
}

impl Source for Part {
    fn tick(&mut self, n: usize, room: &mut Room) -> Option<Tick> {
        if n >= 2 && n <= self.total + 1 {
            self.count(room);
        }
        if n >= 1 && n <= self.total {
            self.edits(n - 1, room);
        }
        self.inner.tick(n, room)
    }
    fn keys(&mut self, n: usize, room: &Room, tk: &Tick) -> Vec<(u8, u32)> {
        self.inner.keys(n, room, tk)
    }
    fn brain(&mut self, outs: &[crate::brain::Out]) -> Vec<Vec<u8>> {
        if !self.old {
            return self.inner.brain(outs);
        }
        let lava = self.lava;
        let mut n = 0;
        let outs: Vec<crate::brain::Out> = outs.iter().map(|o| match o {
            crate::brain::Out::Bin(b) => crate::brain::Out::Bin(old_block(b, lava).inspect(|_| n += 1).unwrap_or_else(|| b.clone())),
            crate::brain::Out::Text(s) => crate::brain::Out::Text(s.clone()),
        }).collect();
        self.stripped += n;
        self.inner.brain(&outs)
    }
}

/// OLD=1: a state with the mode block as from a room before the fix: Boss fight's without its "x"."g" (lavaPlay.ts old:
/// botExtra without "g"), Volleyball's left out (volleyPlay.ts old: the brain's Volley takes no block); None: no block
fn old_block(b: &[u8], lava: bool) -> Option<Vec<u8>> {
    let j = crate::brain_rs::s2_modes::blocks(b).mode?;
    // (the block's JSON lies in the state: its kind and length are the 5 bytes before it)
    let at = j.as_ptr() as usize - b.as_ptr() as usize;
    let mut out = b[..at - 5].to_vec();
    if lava {
        let mut v: Value = serde_json::from_str(j).ok()?;
        v["x"].as_object_mut()?.remove("g")?;
        let s = crate::room::runs::canon_json(&v);
        out.push(2);
        out.extend_from_slice(&(s.len() as u32).to_le_bytes());
        out.extend_from_slice(s.as_bytes());
    }
    out.extend_from_slice(&b[at + j.len()..]);
    Some(out)
}

/// one play of a part: the room from its map as playref.rs opens an entry's (bots only, nobody seated at the start),
/// `turns` of the TypeScript loop; the part's counts, whether the brain's gate refused it, and the blocks OLD changed
fn play(def: &Value, name: &str, lava: bool, team: u32, level: &str, seed: u64, teams: Vec<u8>, turns: usize) -> Result<(Part, bool), String> {
    let env: Vec<(String, String)> = [("PEOPLE", "0".to_string()), ("TEAM", team.to_string()), ("BOTS", "1".into()), ("BRAIN", "1".into()), ("LEVEL", level.into()), ("TIME", "30".into()), ("SEED", seed.to_string())].into_iter().map(|(k, v)| (k.to_string(), v)).collect();
    // (the first step, the turns, and one more step so the last turn's count is seen)
    let (mut js, script) = match crate::panics::catch(|| setup_def(def.clone(), name, &env, turns as u32 + 2)) {
        Ok(r) => r?,
        Err(e) => return Err(format!("panicked ({})", e.msg)),
    };
    js_numbers(&mut js);
    js["fillTo"] = json!(0);
    if let Some(a) = js["players"].as_array_mut() {
        a.retain(|p| !p["bot"].is_string());
    }
    let mut w = Part { inner: script, lava, total: turns, teams, old: std::env::var("OLD").as_deref() == Ok("1"), stripped: 0, mx: 0.0, lava_was: false, lava_at: None, prev: vec![], lv: LavaStats::default(), ended_at: None, score: [0, 0], vb: VolleyStats::default(), vt: (std::env::var("VOLLEY_STATS").as_deref() == Ok("1")).then(VolleyTimes::default) };
    if let Err(e) = crate::panics::catch(|| goldens::play_src(&mut w, &js, false).per.len()) {
        return Err(format!("panicked ({})", e.msg));
    }
    let refused = w.inner.brain.as_ref().is_some_and(|b| !b.ok);
    Ok((w, refused))
}

fn pc(x: f64) -> String {
    format!("{:.1}%", 100.0 * x)
}

/// the file's `lava` part with its map (`def`): the brain's bots out of the lava as the room's own were. lavaGame with
/// force, brain, Expert, 3 bots (red, red, blue: the lib's i % 3 === 2), teamSize 4; the test's seeds 2000 + 11 r
pub(crate) fn lava(r: &Value) -> Vec<(String, bool, String)> {
    let t0 = std::time::Instant::now();
    let runs = r["runs"].as_u64().unwrap_or(20);
    let mut t = LavaStats::default();
    let (mut refused, mut stripped) = (0, 0);
    for k in 0..runs {
        let (w, no) = match play(&r["def"], "mini-bossfight", true, 4, "expert", 2000 + k * 11, vec![1, 1, 2], 6 * 60 + 20 * 60) {
            Ok(x) => x,
            Err(e) => return vec![("bossfight-lava".into(), false, format!("not played: {e}"))],
        };
        refused += no as u32;
        stripped += w.stripped;
        let a = &w.lv;
        if std::env::var("VERBOSE").as_deref() == Ok("1") {
            println!("  lava run {k}: deaths {} burn {} live {} up {}/{} late {}/{} at {:?}", a.lava_deaths, a.burn, a.lava_live, a.up_first, a.up_n, a.up_late, a.up_late_n, w.lava_at);
        }
        (t.lava_deaths, t.burn, t.lava_live) = (t.lava_deaths + a.lava_deaths, t.burn + a.burn, t.lava_live + a.lava_live);
        (t.up_first, t.up_n, t.up_late, t.up_late_n) = (t.up_first + a.up_first, t.up_n + a.up_n, t.up_late + a.up_late, t.up_late_n + a.up_late_n);
    }
    let want = |k: &str| r[k].as_f64().unwrap_or(0.0);
    let js = crate::room::js_num;
    let deaths = t.lava_deaths as f64 / runs as f64;
    let in_lava = t.burn as f64 / t.lava_live.max(1) as f64;
    let up_first = t.up_first as f64 / t.up_n.max(1) as f64;
    let up_late = t.up_late as f64 / t.up_late_n.max(1) as f64;
    println!("  bossfight-lava: {runs} runs in {:.1} s{}{}", t0.elapsed().as_secs_f64(), if refused > 0 { format!(", the brain's gate refused {refused}") } else { String::new() }, if stripped > 0 { format!(", OLD: {stripped} blocks without \"g\"") } else { String::new() });
    vec![
        (format!("bossfight-lava (mini-bossfight): lava deaths a run as the room's own ({runs} runs)"), refused == 0 && deaths <= want("lavaDeaths") + 0.5, format!("{deaths:.2} against {}", js(want("lavaDeaths")))),
        ("bossfight-lava: time in the lava as the room's own".into(), refused == 0 && in_lava <= want("inLava") * 2.0 + 0.03, format!("{} against {}", pc(in_lava), pc(want("inLava")))),
        ("bossfight-lava: up high as the lava starts".into(), refused == 0 && up_first >= want("upFirst") - 0.2, format!("{} against {}", pc(up_first), pc(want("upFirst")))),
        ("bossfight-lava: up high at its full height".into(), refused == 0 && up_late >= want("upLate") - 0.2, format!("{} against {}", pc(up_late), pc(want("upLate")))),
    ]
}

/// the file's `volley` part with its map (`def`): hits a minute and hits a rally as the room's own. volleyGame with way
/// 'brain', Elite, 3 v 3 (each team in turn), `minutes` a game; the test's seeds 4000 + 17 g
pub(crate) fn volley(r: &Value) -> Vec<(String, bool, String)> {
    let t0 = std::time::Instant::now();
    let games = r["games"].as_u64().unwrap_or(20);
    let minutes = r["minutes"].as_u64().unwrap_or(3) as usize;
    let (mut hits, mut rallies, mut ticks) = (0u64, 0u64, 0u64);
    let (mut refused, mut stripped) = (0, 0);
    // (VOLLEY_STATS=1: the times; `map` and `size` (a side) as given, else Beach Court 3 v 3)
    let map = r["map"].as_str().unwrap_or("mini-volley");
    let size = r["size"].as_u64().unwrap_or(3) as u32;
    let mut all = VolleyTimes::default();
    for g in 0..games {
        let (mut w, no) = match play(&r["def"], map, false, size, "elite", 4000 + g * 17, (0..size * 2).map(|i| 1 + (i % 2) as u8).collect(), minutes * 3600) {
            Ok(x) => x,
            Err(e) => return vec![("volley-rallies".into(), false, format!("not played: {e}"))],
        };
        refused += no as u32;
        stripped += w.stripped;
        if std::env::var("VERBOSE").as_deref() == Ok("1") {
            println!("  volley game {g}: hits {} rallies {} ticks {}", w.vb.hits, w.vb.rallies, w.vb.ticks);
        }
        (hits, rallies, ticks) = (hits + w.vb.hits, rallies + w.vb.rallies, ticks + w.vb.ticks);
        if let Some(v) = w.vt.take() {
            all.merge(v);
        }
    }
    if std::env::var("VOLLEY_STATS").as_deref() == Ok("1") {
        all.report(&format!("{map} {size}v{size} {games}x{minutes}min"));
    }
    let want = |k: &str| r[k].as_f64().unwrap_or(0.0);
    let js = crate::room::js_num;
    let m = ticks as f64 / 3600.0;
    let per_min = hits as f64 / m;
    let per_rally = hits as f64 / rallies.max(1) as f64;
    println!("  volley-rallies: {games} games in {:.1} s{}{}", t0.elapsed().as_secs_f64(), if refused > 0 { format!(", the brain's gate refused {refused}") } else { String::new() }, if stripped > 0 { format!(", OLD: {stripped} blocks left out") } else { String::new() });
    vec![
        (format!("volley-rallies (mini-volley): bot hits a minute as the room's own ({games} games)"), refused == 0 && per_min >= want("hits") * 2.0 / 3.0, format!("{per_min:.2} against {}", js(want("hits")))),
        ("volley-rallies: hits a rally as the room's own".into(), refused == 0 && per_rally >= want("perRally") * 2.0 / 3.0, format!("{per_rally:.2} against {} ({:.2} rallies a minute against {})", js(want("perRally")), rallies as f64 / m, js(want("rallies")))),
    ]
}
