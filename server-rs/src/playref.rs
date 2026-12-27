use crate::goldens::{self, Source, Tick};
use crate::record::{js_numbers, setup_def, Script};
use crate::room::Room;
use serde_json::{json, Value};
/// a play's numbers as the in-room reference counts them (scripts/lib/brainPlay.ts): bots only
#[derive(Default)]
struct RefStats {
    ticks: u64,
    pops: u64,
    crossings: u64,
    travel: f64,
    grabs: u64,
    /// Space pressed and held while the given powerup is held
    presses: u64,
    held: u64,
    /// rounds the host started again after one ended, and ticks spent on an end screen
    restarts: u32,
    ended: u64,
    last: Vec<(u8, f64, f64, bool, bool, bool)>,
    space: Vec<(u8, bool)>,
    /// the brain's CPU: nanoseconds in its calls and the states (the room's binary messages) it was given
    brain_ns: u128,
    states: u64,
}
struct RefWatch {
    inner: Script,
    st: RefStats,
    /// the tick the round was seen ended
    ended_at: Option<usize>,
    /// bots added after the first step
    bots: usize,
    /// the powerup given every bot every 10 s (the entry's `give`: an orb's, POWERUPS index)
    give: Option<usize>,
}
impl Source for RefWatch {
    fn tick(&mut self, n: usize, room: &mut Room) -> Option<Tick> {
        // (the reference's room: the host's start with nobody in it, one step, then the bots added, red's first, each
        // team in turn (brainPlay.ts playGame's room.addBot calls); its count starts with the next step)
        if n == 1 {
            for i in 0..self.bots {
                let name = room.bot_name();
                room.add_bot(if i % 2 == 1 { 2 } else { 1 }, &name);
            }
        }
        // (a round that ended (everyone caught, a race won): the host starts another after half a second, as the
        // reference's room did (brainPlay.ts playGame); without it the bots stood on the end screen for the rest)
        if room.phase == crate::room::PHASE_ENDED {
            self.st.ended += 1;
            match self.ended_at {
                None => self.ended_at = Some(n),
                Some(at) if n - at >= 30 => {
                    room.start_countdown();
                    self.st.restarts += 1;
                    self.ended_at = None;
                }
                _ => {}
            }
        } else {
            self.ended_at = None;
        }
        // (the powerup given every 10 s, 2 s into each ten, to every bot alive on a team: brainPlay.ts's givePowerup)
        if let Some(k) = self.give.filter(|_| n >= 1 && (n - 1) % 600 == 120) {
            for i in 0..room.players.len() {
                if room.players[i].bot.is_some() && room.players[i].alive && room.players[i].team != 0 {
                    room.give_powerup(i, k);
                }
            }
        }
        self.inner.tick(n, room)
    }
    fn keys(&mut self, n: usize, room: &Room, tk: &Tick) -> Vec<(u8, u32)> {
        if n == 0 {
            return self.inner.keys(n, room, tk);
        }
        self.st.ticks += 1;
        // (the map's middle as the reference's room reads it: parseMap's width)
        let mid = room.w as f64 / 2.0;
        for p in room.players.iter().filter(|p| p.bot.is_some() && p.team != 0) {
            let live = p.alive && p.h >= 0;
            let (x, y) = if live { let b = room.sim.body(p.h); (b.px, b.py) } else { (0.0, 0.0) };
            let side = x >= mid;
            let held = p.carrying >= 0;
            // (Space while the given powerup is held: ticks held down and presses)
            if let Some(k) = self.give {
                let sp = p.pu[k] > room.tick && p.keys & 16 != 0;
                let was = self.st.space.iter().position(|s| s.0 == p.id);
                let before = was.map_or(false, |w| self.st.space[w].1);
                self.st.held += sp as u64;
                self.st.presses += (sp && !before) as u64;
                match was {
                    Some(w) => self.st.space[w].1 = sp,
                    None => self.st.space.push((p.id, sp)),
                }
            }
            match self.st.last.iter_mut().find(|l| l.0 == p.id) {
                Some(l) => {
                    self.st.pops += (l.3 && !live) as u64;
                    self.st.grabs += (held && !l.5) as u64;
                    if live && l.3 {
                        let d = ((x - l.1).powi(2) + (y - l.2).powi(2)).sqrt();
                        if d < 3.0 {
                            self.st.travel += d;
                        }
                        self.st.crossings += (side != l.4) as u64;
                    }
                    if live {
                        (l.1, l.2, l.4) = (x, y, side);
                    }
                    (l.3, l.5) = (live, held);
                }
                None => self.st.last.push((p.id, x, y, live, side, held)),
            }
        }
        self.inner.keys(n, room, tk)
    }
    fn brain(&mut self, outs: &[crate::brain::Out]) -> Vec<Vec<u8>> {
        // (the brain's cost, timed around its calls only: output, no play change)
        self.st.states += outs.iter().filter(|o| matches!(o, crate::brain::Out::Bin(_))).count() as u64;
        let t = std::time::Instant::now();
        let a = self.inner.brain(outs);
        self.st.brain_ns += t.elapsed().as_nanos();
        a
    }
}

/// the five numbers a minute, in the reference's names, with the floor under which the reference has too little of one
/// to hold it (the TypeScript test's FLOOR)
const FLOOR: [(&str, f64); 5] = [("pops", 2.0), ("crossings", 2.0), ("travel", 50.0), ("presses", 1.0), ("grabs", 1.0)];
/// the band around the blessed Rust numbers: K standard errors of the difference of two means, plus a quarter of the
/// floor (a count of 0 or 1 a game has next to no spread)
const K: f64 = 4.5;

pub fn run(args: &[String]) {
    if args.is_empty() {
        warn_line!("usage: tb-rooms brain-play-ref <ref-maps.json> [name...]");
        std::process::exit(2);
    }
    let file: Value = serde_json::from_str(&std::fs::read_to_string(&args[0]).expect("reference")).expect("reference");
    let only: Vec<&str> = args[1..].iter().map(|s| s.as_str()).collect();
    let rs: Value = std::env::var("PLAY_RS").ok().map_or(Value::Null, |f| serde_json::from_str(&std::fs::read_to_string(&f).expect("PLAY_RS")).expect("PLAY_RS"));
    let bless = std::env::var("BLESS").as_deref() == Ok("1");
    let (mut checked, mut fails, mut skipped, mut gaps, mut refused) = (0, 0, 0, 0, 0);
    let (mut all_ns, mut all_states, mut all_ticks) = (0u128, 0u64, 0u64);
    let seeds_env: Option<Vec<u64>> = std::env::var("SEEDS").ok().map(|s| match s.split_once('-') {
        Some((a, b)) => (a.parse().unwrap_or(1)..=b.parse().unwrap_or(1)).collect(),
        None => s.split(',').filter_map(|x| x.parse().ok()).collect(),
    });
    let verbose = std::env::var("VERBOSE").as_deref() == Ok("1");
    for (name, r) in file.as_object().into_iter().flatten() {
        if !only.is_empty() && !only.contains(&name.as_str()) {
            continue;
        }
        let t0 = std::time::Instant::now();
        // (Boss fight's lava and Volleyball's rallies: their own scenarios and checks, playref_lv.rs)
        if let Some(kind) = r["kind"].as_str() {
            let checks = match kind {
                "lava" => crate::playref_lv::lava(r),
                "volley" => crate::playref_lv::volley(r),
                _ => vec![(format!("{name}: kind {kind}"), false, "not a kind this tool plays".to_string())],
            };
            for (what, ok, info) in checks {
                checked += 1;
                fails += (!ok) as u32;
                println!("{} {what} ({info})", if ok { "ok  " } else { "FAIL" });
            }
            continue;
        }
        let give = match r["give"].as_str() {
            Some(k) => match crate::room::POWERUPS.iter().position(|x| *x == k) {
                Some(i) => Some(i),
                None => {
                    skipped += 1;
                    println!("SKIP {name}: no powerup {k} in this room");
                    continue;
                }
            },
            None => None,
        };
        let def = &r["def"];
        let secs = r["secs"].as_u64().unwrap_or(60) as u32;
        let seeds: Vec<u64> = match &seeds_env {
            Some(s) => s.clone(),
            None => r["seeds"].as_array().into_iter().flatten().filter_map(|s| s.as_u64()).collect(),
        };
        // (each seed's numbers a minute, FLOOR's order)
        let mut per: Vec<[f64; 5]> = vec![];
        let mut why = String::new();
        let mut degraded: Option<String> = None;
        let (mut e_ns, mut e_states, mut e_ticks) = (0u128, 0u64, 0u64);
        for seed in &seeds {
            let mut env: Vec<(String, String)> = [("PEOPLE", "0"), ("TEAM", "3"), ("BOTS", "1"), ("BRAIN", "1"), ("LEVEL", "expert"), ("TIME", "30")].iter().map(|(k, v)| (k.to_string(), v.to_string())).collect();
            env.push(("SEED".into(), seed.to_string()));
            if r["rules"].as_object().is_some_and(|o| !o.is_empty()) {
                env.push(("RULES".into(), r["rules"].to_string()));
            }
            // (one step before the bots come, then the entry's length: the reference's count)
            let made = crate::panics::catch(|| setup_def(def.clone(), name, &env, secs * 60 + 1));
            let (mut js, mut script) = match made {
                Ok(Ok(x)) => x,
                Ok(Err(e)) => {
                    why = e;
                    continue;
                }
                Err(e) => {
                    why = format!("panicked ({})", e.msg);
                    continue;
                }
            };
            js_numbers(&mut js);
            // (nobody seated at the start: the bots join after it, as the reference's did)
            js["fillTo"] = json!(0);
            if let Some(a) = js["players"].as_array_mut() {
                a.retain(|p| !p["bot"].is_string());
            }
            // (as a server room's brain: a game the gate refuses is played degraded, net.rs; counted apart here)
            if let Some(b) = script.brain.as_mut() {
                b.degrade_on = true;
            }
            let mut w = RefWatch { inner: script, st: RefStats::default(), ended_at: None, bots: 6, give };
            if let Err(e) = crate::panics::catch(|| goldens::play_src(&mut w, &js, false).per.len()) {
                why = format!("panicked ({})", e.msg);
                continue;
            }
            if let Some(d) = w.inner.brain.as_ref().and_then(|b| b.degrade.as_ref()) {
                degraded.get_or_insert(d.0.clone());
            }
            (e_ns, e_states, e_ticks) = (e_ns + w.st.brain_ns, e_states + w.st.states, e_ticks + w.st.ticks);
            let m = (w.st.ticks as f64 / 3600.0).max(1e-9);
            per.push([w.st.pops as f64 / m, w.st.crossings as f64 / m, w.st.travel / m, w.st.presses as f64 / m, w.st.grabs as f64 / m]);
            if verbose {
                println!("  seed {seed}: pops {} crossings {} travel {:.0} presses {} held {} grabs {} ticks {} ended {} restarts {}", w.st.pops, w.st.crossings, w.st.travel, w.st.presses, w.st.held, w.st.grabs, w.st.ticks, w.st.ended, w.st.restarts);
            }
        }
        if per.is_empty() {
            checked += 1;
            fails += 1;
            println!("FAIL {name}: not played ({why})");
            continue;
        }
        let n = per.len() as f64;
        let mean: Vec<f64> = (0..5).map(|i| per.iter().map(|p| p[i]).sum::<f64>() / n).collect();
        let sd: Vec<f64> = (0..5).map(|i| if n > 1.0 { (per.iter().map(|p| (p[i] - mean[i]).powi(2)).sum::<f64>() / (n - 1.0)).sqrt() } else { 0.0 }).collect();
        if bless {
            let o: serde_json::Map<String, Value> = FLOOR.iter().enumerate().map(|(i, (k, _))| (k.to_string(), json!({ "mean": (mean[i] * 1e4).round() / 1e4, "sd": (sd[i] * 1e4).round() / 1e4 }))).collect();
            println!("BLESS {}", json!({ "name": name, "n": per.len(), "seeds": seeds, "perMin": o }));
        }
        // REF: half to twice the in-room bots' own
        let mut ok_ref = true;
        let mut out: Vec<String> = vec![];
        for (i, (k, floor)) in FLOOR.iter().enumerate() {
            let want = r["perMin"][*k].as_f64().unwrap_or(0.0);
            if want < *floor {
                continue;
            }
            let fine = mean[i] >= want * 0.5 && mean[i] <= want * 2.0 + floor;
            ok_ref &= fine;
            out.push(format!("{k} {:.1} against {want}{}", mean[i], if fine { "" } else { " OUT" }));
        }
        // RS: within K standard errors of this brain's blessed numbers
        let mut ok_rs = true;
        let mut out_rs: Vec<String> = vec![];
        let b = &rs["entries"][name.as_str()];
        if rs.is_object() {
            if !b.is_object() {
                ok_rs = false;
                out_rs.push("no blessed numbers".into());
            } else {
                let nb = b["n"].as_f64().unwrap_or(1.0);
                for (i, (k, floor)) in FLOOR.iter().enumerate() {
                    let (bm, bs) = (b["perMin"][*k]["mean"].as_f64().unwrap_or(0.0), b["perMin"][*k]["sd"].as_f64().unwrap_or(0.0));
                    let band = K * (bs * bs / nb + sd[i] * sd[i] / n).sqrt() + floor * 0.25;
                    if (mean[i] - bm).abs() > band {
                        ok_rs = false;
                        out_rs.push(format!("{k} {:.2} against blessed {bm:.2} +/- {band:.2} OUT", mean[i]));
                    }
                }
            }
        }
        (all_ns, all_states, all_ticks) = (all_ns + e_ns, all_states + e_states, all_ticks + e_ticks);
        let cost = format!("; brain {:.1} us a state, {:.1} us a room-tick", e_ns as f64 / 1e3 / e_states.max(1) as f64, e_ns as f64 / 1e3 / e_ticks.max(1) as f64);
        let rs_line = if !rs.is_object() { cost } else if ok_rs { format!("; rs ok{cost}") } else { format!("; rs: {}{cost}", out_rs.join(", ")) };
        let secs_took = t0.elapsed().as_secs_f64();
        // (a game the brain's gate refuses plays on the degrade, as in a room: named, held only to the blessed numbers)
        if let Some(d) = &degraded {
            refused += 1;
            if !ok_rs {
                checked += 1;
                fails += 1;
            }
            println!("{} {name}: the brain's gate refuses it, played degraded ({d}): {}{rs_line} [{secs_took:.0} s]", if ok_rs { "REFUSED" } else { "FAIL" }, out.join(", "));
            continue;
        }
        if r["gap"].is_string() && !ok_ref {
            gaps += 1;
            if !ok_rs {
                checked += 1;
                fails += 1;
            }
            println!("{} {name}: known: {} ({}){rs_line} [{secs_took:.0} s]", if ok_rs { "GAP " } else { "FAIL" }, r["gap"].as_str().unwrap_or(""), out.join(", "));
            continue;
        }
        checked += 1;
        let ok = ok_ref && ok_rs;
        fails += (!ok) as u32;
        println!("{} {name} ({} of {} seeds): {}{rs_line} [{secs_took:.0} s]", if ok { "ok  " } else { "FAIL" }, per.len(), seeds.len(), if out.is_empty() { "nothing above the floors".to_string() } else { out.join(", ") });
    }
    println!("PLAY-REF checked {checked} failed {fails} gaps {gaps} refused {refused} skipped {skipped} brainns {all_ns} states {all_states} ticks {all_ticks}");
    if fails > 0 {
        std::process::exit(1);
    }
}
