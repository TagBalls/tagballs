//! `tb-rooms ladder-scene <maps.json> <scenes.json> <brain> [name...]` (cargo feature `ladder` only): fixed situations
//! for one brain build, the bots' answer to each, played on this binary's room. A brain is `self` or another build's
//! path (its `brain-pipe`), as in the ladder. A scene: a map, each team's balls at fixed spots (tile units) with a
//! speed, one ball given a flag (`carry`: the other team's in capture, the middle one in neutral flag), balls held in
//! place (`freeze`: an enemy standing on a button, known to every player); the brain drives every other ball for
//! `secs` seconds. Each scene is played SEEDS times (default 6, a fresh room and brain seed each); a line a scene:
//! caps, the carrier stopped (popped), the other team's pops and how (gate), ticks it had a ball on a button, the cap time.
//! Environment: SEEDS, LEVEL (expert), DELAY (0: keys heard n ticks late), VERBOSE=1 (a line a run).
use super::{keep, world, Brain, T0};
use crate::room::{Event, Room, PHASE_PLAYING};
use serde_json::{json, Value};

struct Fl {
    cx: f64,
    cy: f64,
}

struct Spot {
    team: u8,
    x: f64,
    y: f64,
    vx: f64,
    vy: f64,
    carry: bool,
    freeze: bool,
    watch: bool,
}

#[derive(Default)]
struct Run {
    cap_team: u8,
    cap_tick: u32,
    carrier_popped: Option<&'static str>,
    other_pops: u32,
    other_gate_pops: u32,
    carry_pops: u32,
    /// at the end: the flag's carrier's team (0 nobody)
    end_holder: u8,
    on_button: u32,
    /// the tick (from the scene's start) the carrier was popped
    stop_tick: u32,
    /// each watched ball: what it did (tagged the carrier, popped and how, reached a button, its closest approach)
    acts: Vec<String>,
    /// bots-bombs: the first watched ball's tick at `goal` (within 1.2 tiles), the watched balls' boost and bomb
    /// touches and pops, the carrier's distance from its stand at the end (alive and holding)
    goal_tick: Option<u32>,
    w_boost: u32,
    w_bomb: u32,
    w_pop: u32,
    c_left: Option<f64>,
}

fn spots(v: &Value, team: u8) -> Vec<Spot> {
    v.as_array().map_or(vec![], |a| {
        a.iter()
            .map(|b| Spot {
                team,
                x: b["x"].as_f64().expect("x"),
                y: b["y"].as_f64().expect("y"),
                vx: b["vx"].as_f64().unwrap_or(0.0),
                vy: b["vy"].as_f64().unwrap_or(0.0),
                carry: b["carry"].as_bool().unwrap_or(false),
                freeze: b["freeze"].as_bool().unwrap_or(false),
                watch: b["watch"].as_bool().unwrap_or(false),
            })
            .collect()
    })
}

fn place(room: &mut Room, i: usize, x: f64, y: f64, vx: f64, vy: f64) {
    let h = room.players[i].h;
    if h < 0 || !room.players[i].alive {
        return;
    }
    room.sim.set_transform(h, x, y, 0.0);
    room.sim.set_velocity(h, vx, vy);
    room.players[i].ppx = x;
    room.players[i].ppy = y;
}

/// the room's messages since the last pump to the brain, its answers queued `delay` ticks late
fn pump(room: &mut Room, brain: &mut Brain, due: &mut std::collections::VecDeque<(u32, Vec<u8>)>, n: u32, delay: u32, skip: Option<u8>) {
    let outs: Vec<(bool, Vec<u8>)> = match room.brain.as_mut() {
        Some(link) => {
            link.serve = true;
            std::mem::take(&mut link.out)
                .into_iter()
                .map(|m| match m {
                    crate::brain::Out::Text(s) => (true, s.into_bytes()),
                    crate::brain::Out::Bin(b) => (false, b),
                })
                .collect()
        }
        None => vec![],
    };
    if !outs.is_empty() {
        let ids: Vec<u8> = room.players.iter().filter(|p| p.bot.is_some() && Some(p.id) != skip).map(|p| p.id).collect();
        for a in brain.feed(&outs) {
            due.push_back((n + delay, keep(&a, &ids).0));
        }
    }
    if let Some(link) = room.brain.as_mut() {
        while due.front().is_some_and(|d| d.0 <= n) {
            link.heard(&due.pop_front().unwrap().1);
        }
    }
}

fn play(maps: &Value, sc: &Value, seed: u64, level: &str, delay: u32, brain: &mut Brain) -> Option<Run> {
    let mn = sc["map"].as_str().expect("map");
    // (a map file from the repo root, as a ladder entry's: tools/ladder/scenes/maps)
    let def: Value = if mn.ends_with(".json") { serde_json::from_str(&std::fs::read_to_string(mn).expect("scene map file")).expect("scene map json") } else { maps["maps"].get(mn).cloned().expect("no such map in maps.json") };
    let mut all = spots(&sc["red"], 1);
    all.extend(spots(&sc["blue"], 2));
    let size = all.iter().filter(|s| s.team == 1).count().max(all.iter().filter(|s| s.team == 2).count()) as u64;
    let settings = json!({ "teamSize": size, "timeLimitMin": 10, "capLimit": 0, "mercy": 0, "bots": true, "botLevel": level });
    let spec = json!({ "map": def.clone(), "isPrivate": true, "settings": settings, "name": "t", "id": "scene", "code": "x", "region": "", "seed": seed, "t0": T0 });
    let mut b = crate::room::base::game(&spec);
    if let Some(m) = b.as_object_mut() {
        m.remove("lobby");
    }
    b["fillTo"] = json!(size);
    crate::goldens::switches(&b);
    crate::room::botchat::golden_first_room();
    let mut room: Room = crate::goldens::open(&b);
    brain.reset(seed as u32 ^ 0x5bd1_e995);
    let mut due = std::collections::VecDeque::new();
    let mut n = 0u32;
    // (to the game, every bot on the field)
    while n < 3600 && !(room.phase == PHASE_PLAYING && room.players.iter().filter(|p| p.bot.is_some()).all(|p| p.alive && p.h >= 0) && room.players.iter().filter(|p| p.bot.is_some()).count() as u64 == size * 2) {
        pump(&mut room, brain, &mut due, n, delay, None);
        room.step();
        n += 1;
    }
    // (each spot its ball: the team's bots in order)
    let mut who: Vec<usize> = vec![];
    for t in [1u8, 2] {
        let mut mine = room.players.iter().enumerate().filter(|(_, p)| p.bot.is_some() && p.team == t).map(|(i, _)| i);
        for s in all.iter().filter(|s| s.team == t) {
            who.push(mine.next()?);
            let _ = s;
        }
    }
    // (no `carry` spot: nobody holds a flag; the first watched ball stands in as `carrier` for the closest-approach
    // column only, and no pop counts as the carrier's)
    let has_carry = all.iter().any(|s| s.carry);
    let ci = all.iter().position(|s| s.carry).or_else(|| all.iter().position(|s| s.watch))?;
    let carrier = who[ci];
    let ct = room.players[carrier].team;
    let mode_nf = room.flags.iter().any(|f| f.team == 0);
    let fl = room.flags.iter().find(|f| if mode_nf { f.team == 0 } else { f.team != ct && f.team != 0 }).map(|f| (f.cx, f.cy))?;
    let fl = Fl { cx: fl.0, cy: fl.1 };
    let home = room.flags.iter().find(|f| f.team == ct).map(|f| (f.cx, f.cy));
    // (the grab: the carrier on its flag, everyone else at their spots, until it holds it)
    for _ in 0..if has_carry { 10 } else { 0 } {
        for (k, s) in all.iter().enumerate() {
            if k == ci {
                place(&mut room, who[k], fl.cx, fl.cy, 0.0, 0.0);
            } else {
                place(&mut room, who[k], s.x, s.y, 0.0, 0.0);
            }
        }
        pump(&mut room, brain, &mut due, n, delay, None);
        room.step();
        n += 1;
        if room.players[carrier].carrying >= 0 {
            break;
        }
    }
    if has_carry && room.players[carrier].carrying < 0 {
        return None;
    }
    // (each seed past the first moves the free balls a little: up to a fifth of a tile, a tenth of their speed)
    let jit = |k: usize, c: u64| -> f64 {
        if seed == 1000 {
            return 0.0;
        }
        let h = (seed.wrapping_mul(0x9E37_79B9_7F4A_7C15) ^ ((k as u64) << 8 | c)).wrapping_mul(0xBF58_476D_1CE4_E5B9);
        ((h >> 11) as f64 / (1u64 << 53) as f64) * 2.0 - 1.0
    };
    for (k, s) in all.iter().enumerate() {
        if s.freeze {
            place(&mut room, who[k], s.x, s.y, 0.0, 0.0);
        } else {
            place(&mut room, who[k], s.x + 0.2 * jit(k, 1), s.y + 0.2 * jit(k, 2), s.vx * (1.0 + 0.1 * jit(k, 3)), s.vy * (1.0 + 0.1 * jit(k, 4)));
        }
    }
    room.players[carrier].shield_until = room.tick;
    // (`spent`: boosts and bombs at these tiles just used, back after their usual rest)
    for c in sc["spent"].as_array().map_or(&vec![], |a| a) {
        let (x, y) = (c[0].as_i64().unwrap() as i32, c[1].as_i64().unwrap() as i32);
        for i in 0..room.feats.len() {
            let f = &room.feats[i];
            if f.x == x && f.y == y && matches!(f.kind, crate::room::FeatKind::Bomb | crate::room::FeatKind::Boost) {
                let u = room.tick + if f.kind == crate::room::FeatKind::Bomb { room.phys.bomb_cooldown } else { room.phys.boost_cooldown };
                room.feats[i].s = 0;
                room.feats[i].u = u;
                room.events.push(Event::Feat { i, s: 0, u });
            }
        }
    }
    if std::env::var("VERBOSE").as_deref() == Ok("2") {
        let b = room.sim.body(room.players[carrier].h);
        println!("  cal: tick {} ids {:?} flag at {:.2},{:.2}; carrier body {:.2},{:.2} carrying {}", room.tick, who.iter().map(|&i| room.players[i].id).collect::<Vec<_>>(), fl.cx, fl.cy, b.px, b.py, room.players[carrier].carrying);
    }
    let mut held: Vec<bool> = all.iter().map(|s| s.freeze).collect();
    let buttons: Vec<(f64, f64)> = sc["buttons"].as_array().map_or(vec![], |a| a.iter().map(|b| (b[0].as_f64().unwrap() + 0.5, b[1].as_f64().unwrap() + 0.5)).collect());
    let reach = crate::brain_rs::consts::PHYS.ball_radius + crate::brain_rs::consts::PHYS.button_radius;
    let ids: Vec<u8> = who.iter().map(|&i| room.players[i].id).collect();
    let cid = if has_carry { room.players[carrier].id } else { 255 };
    let goal = sc["goal"].as_array().map(|g| (g[0].as_f64().unwrap(), g[1].as_f64().unwrap()));
    let mut bombs0: Vec<u32> = room.players.iter().map(|p| p.ext.stats.bombs).collect();
    let mut r = Run::default();
    let secs = sc["secs"].as_f64().unwrap_or(8.0);
    let end = n + (secs * 60.0) as u32;
    let s0 = room.score;
    let mut wmin: Vec<f64> = vec![f64::MAX; all.len()];
    let mut wbtn: Vec<bool> = vec![false; all.len()];
    let mut wpop: Vec<Option<String>> = vec![None; all.len()];
    let mut wtag = vec![false; all.len()];
    // (JUKE=n: the carrier is scripted as a person might play it: home down the map's shortest way, a sidestep and a
    // step away from the nearest chaser within n tiles)
    let juke: Option<f64> = std::env::var("JUKE").ok().and_then(|s| s.parse().ok());
    let jpm = crate::brain_rs::view::ParsedMap::parse(&def);
    let jfield = juke.and_then(|_| {
        let h = room.flags.iter().find(|f| f.team == ct)?;
        crate::brain_rs::map::BotData::new(&jpm).field_to(&jpm, h.cx, h.cy, None)
    });
    while n < end {
        for (k, s) in all.iter().enumerate() {
            if held[k] {
                place(&mut room, who[k], s.x, s.y, 0.0, 0.0);
            }
        }
        pump(&mut room, brain, &mut due, n, delay, juke.map(|_| cid));
        if let Some(jn) = juke {
            juke_keys(&mut room, carrier, ct, jn, &jpm, jfield.as_deref());
        }
        room.step();
        n += 1;
        for e in room.events.clone() {
            match e {
                Event::Cap { team, .. } => {
                    if r.cap_team == 0 {
                        r.cap_team = team;
                        r.cap_tick = n - (end - (secs * 60.0) as u32);
                    }
                }
                Event::Pop { id, cause, by } => {
                    if let Some(k) = ids.iter().position(|&x| x == id) {
                        held[k] = false;
                        if wpop[k].is_none() {
                            wpop[k] = Some(format!("popped ({cause}) at {:.1}s", (n + (secs * 60.0) as u32 - end) as f64 / 60.0));
                        }
                    }
                    if id == cid {
                        if let Some(k) = by.and_then(|b| ids.iter().position(|&x| x == b)) {
                            wtag[k] = true;
                        }
                    }
                    let team = room.players.iter().find(|p| p.id == id).map_or(0, |p| p.team);
                    if id == cid && r.carrier_popped.is_none() {
                        r.carrier_popped = Some(cause);
                        r.stop_tick = n + (secs * 60.0) as u32 - end;
                    }
                    if team != ct {
                        r.other_pops += 1;
                        if cause == "gate" {
                            r.other_gate_pops += 1;
                        }
                    } else {
                        r.carry_pops += 1;
                    }
                }
                _ => {}
            }
        }
        for e in &room.events {
            if let Event::Boost { id, .. } = e {
                if ids.iter().zip(all.iter()).any(|(&x, s)| x == *id && s.watch) {
                    r.w_boost += 1;
                }
            }
            if let Event::Pop { id, .. } = e {
                if ids.iter().zip(all.iter()).any(|(&x, s)| x == *id && s.watch) {
                    r.w_pop += 1;
                }
            }
        }
        for (k, s) in all.iter().enumerate() {
            let b = room.players[who[k]].ext.stats.bombs;
            if s.watch && b != bombs0[who[k]] {
                r.w_bomb += 1;
            }
        }
        bombs0 = room.players.iter().map(|p| p.ext.stats.bombs).collect();
        if let (Some(g), None) = (goal, r.goal_tick) {
            for (k, s) in all.iter().enumerate() {
                let p = &room.players[who[k]];
                if s.watch && p.alive && p.h >= 0 {
                    let b = room.sim.body(p.h);
                    if ((b.px - g.0).powi(2) + (b.py - g.1).powi(2)).sqrt() < 1.2 {
                        r.goal_tick = Some(n - (end - (secs * 60.0) as u32));
                    }
                }
            }
            if r.goal_tick.is_some() && sc["stop_at_goal"].as_bool().unwrap_or(true) {
                break;
            }
        }
        let cp = { let p = &room.players[carrier]; if p.alive && p.h >= 0 { let b = room.sim.body(p.h); Some((b.px, b.py)) } else { None } };
        for (k, s) in all.iter().enumerate() {
            let p = &room.players[who[k]];
            if !s.watch || !p.alive || p.h < 0 || wpop[k].is_some() {
                continue;
            }
            let b = room.sim.body(p.h);
            if let Some(c) = cp {
                wmin[k] = wmin[k].min(((b.px - c.0).powi(2) + (b.py - c.1).powi(2)).sqrt());
            }
            if buttons.iter().any(|q| ((b.px - q.0).powi(2) + (b.py - q.1).powi(2)).sqrt() < reach) {
                wbtn[k] = true;
            }
        }
        for p in room.players.iter().filter(|p| p.team != ct && p.alive && p.h >= 0) {
            let b = room.sim.body(p.h);
            if buttons.iter().any(|q| ((b.px - q.0).powi(2) + (b.py - q.1).powi(2)).sqrt() < reach) {
                r.on_button += 1;
                break;
            }
        }
        if r.cap_team != 0 || (r.carrier_popped.is_some() && sc["stop_on_pop"].as_bool().unwrap_or(true)) {
            break;
        }
    }
    if has_carry {
        let p = &room.players[carrier];
        if let (true, Some(h)) = (p.alive && p.h >= 0 && p.carrying >= 0, home) {
            let b = room.sim.body(p.h);
            r.c_left = Some(((b.px - h.0).powi(2) + (b.py - h.1).powi(2)).sqrt());
        }
    }
    r.end_holder = room.players.iter().find(|p| p.alive && p.carrying >= 0).map_or(0, |p| if p.team == ct { 1 } else { 2 });
    for (k, s) in all.iter().enumerate() {
        if !s.watch {
            continue;
        }
        let p = &room.players[who[k]];
        let at = if p.alive && p.h >= 0 { let b = room.sim.body(p.h); format!("{:.1},{:.1}", b.px, b.py) } else { "-".into() };
        r.acts.push(format!("{}{}{} closest {:.1} end {at}", if wtag[k] { "TAGGED carrier; " } else { "" }, wpop[k].as_deref().map_or(String::new(), |x| format!("{x}; ")), if wbtn[k] { "on button; " } else { "" }, wmin[k]));
    }
    if room.score != s0 && r.cap_team == 0 {
        r.cap_team = 9;
    }
    room.sim.free_world();
    Some(r)
}

/// JUKE: the scripted carrier's keys for this tick
fn juke_keys(room: &mut Room, carrier: usize, ct: u8, jn: f64, pm: &crate::brain_rs::view::ParsedMap, f: Option<&[f32]>) {
    let p = &room.players[carrier];
    let (Some(f), true) = (f, p.alive && p.h >= 0) else { return };
    let b = room.sim.body(p.h);
    let c = (b.px, b.py);
    let w = pm.w as usize;
    let unit = |x: f64, y: f64| {
        let l = (x * x + y * y).sqrt().max(1e-6);
        (x / l, y / l)
    };
    let way = crate::brain_rs::map::route_down(pm, f, c.0, c.1, 3);
    let mut d = match way.last() {
        Some(&k) => unit((k % w) as f64 + 0.5 - c.0, (k / w) as f64 + 0.5 - c.1),
        None => (0.0, 0.0),
    };
    let d2 = |a: &(f64, f64)| (a.0 - c.0).powi(2) + (a.1 - c.1).powi(2);
    let foe = room.players.iter().filter(|o| o.team != ct && o.team != 0 && o.alive && o.h >= 0).map(|o| {
        let q = room.sim.body(o.h);
        (q.px, q.py)
    }).min_by(|a, b| d2(a).total_cmp(&d2(b)));
    if let Some(q) = foe.filter(|q| d2(q).sqrt() < jn) {
        let away = unit(c.0 - q.0, c.1 - q.1);
        let mut perp = (-away.1, away.0);
        if perp.0 * d.0 + perp.1 * d.1 < 0.0 {
            perp = (-perp.0, -perp.1);
        }
        d = unit(d.0 * 0.6 + perp.0 * 1.2 + away.0 * 0.6, d.1 * 0.6 + perp.1 * 1.2 + away.1 * 0.6);
    }
    let k = (if d.0 > 0.38 { 8 } else if d.0 < -0.38 { 4 } else { 0 }) | (if d.1 > 0.38 { 2 } else if d.1 < -0.38 { 1 } else { 0 });
    let (id, t) = (p.id, room.tick);
    if let Some(link) = room.brain.as_mut() {
        link.force_keys(id, k, t);
    }
}

pub fn run(args: &[String]) {
    if let Ok(v) = std::env::var("BOT_BB") {
        eprintln!("BOT_BB {v}: switches {}", crate::brain_rs::flags::bb_set(&v));
    }
    if args.len() < 3 {
        eprintln!("usage: tb-rooms ladder-scene <maps.json> <scenes.json> <brain> [name...]");
        std::process::exit(2);
    }
    let maps: Value = serde_json::from_str(&std::fs::read_to_string(&args[0]).expect("maps.json")).expect("maps.json");
    let scenes: Value = serde_json::from_str(&std::fs::read_to_string(&args[1]).expect("scenes")).expect("scenes json");
    let only = &args[3..];
    let seeds: u64 = std::env::var("SEEDS").ok().and_then(|s| s.parse().ok()).unwrap_or(6);
    let delay: u32 = std::env::var("DELAY").ok().and_then(|s| s.parse().ok()).unwrap_or(0);
    let level = std::env::var("LEVEL").unwrap_or_else(|_| "expert".into());
    let verbose = std::env::var("VERBOSE").as_deref() == Ok("1");
    super::def_from_env();
    let mut brain = Brain::open(&args[2]);
    let _ = world;
    for sc in scenes.as_array().expect("a list of scenes") {
        let name = sc["name"].as_str().unwrap_or("?");
        if !only.is_empty() && !only.iter().any(|o| o == name) {
            continue;
        }
        let (mut caps, mut stopped, mut gate, mut pops, mut btn, mut ct, mut played, mut cpops) = (0u32, 0u32, 0u32, 0u32, 0u32, 0u64, 0u32, 0u32);
        let (mut by_tag, mut by_gate, mut held_c, mut held_o) = (0u32, 0u32, 0u32, 0u32);
        let (mut at_goal, mut goal_t, mut wb, mut wm, mut wp, mut cl, mut cln) = (0u32, 0u64, 0u32, 0u32, 0u32, 0.0f64, 0u32);
        let mut st = 0u64;
        for s in 0..seeds {
            let Some(r) = play(&maps, sc, 1000 + s * 7, &level, delay, &mut brain) else { continue };
            played += 1;
            if let Some(t) = r.goal_tick {
                at_goal += 1;
                goal_t += t as u64;
            }
            wb += r.w_boost;
            wm += r.w_bomb;
            wp += r.w_pop;
            if let Some(c) = r.c_left {
                cl += c;
                cln += 1;
            }
            // (bots-bombskill drill, bbs-drill.sh: one line a run)
            if std::env::var("RUNS").as_deref() == Ok("1") {
                println!("RUN\t{name}\t{s}\t{}\t{}\t{}\t{}", r.goal_tick.map_or(-1.0, |t| t as f64 / 60.0), r.w_bomb, r.w_pop, r.cap_team);
            }
            if verbose {
                println!("  {name} seed {s}: cap {} at {:.1}s carrier {:?} other pops {} (gate {}) button ticks {} | {}", r.cap_team, r.cap_tick as f64 / 60.0, r.carrier_popped, r.other_pops, r.other_gate_pops, r.on_button, r.acts.join(" / "));
            }
            if r.cap_team != 0 {
                caps += 1;
                ct += r.cap_tick as u64;
            }
            if r.carrier_popped.is_some() {
                stopped += 1;
                st += r.stop_tick as u64;
            }
            match r.carrier_popped {
                Some("tag") => by_tag += 1,
                Some("gate") => by_gate += 1,
                _ => {}
            }
            match r.end_holder {
                1 => held_c += 1,
                2 => held_o += 1,
                _ => {}
            }
            gate += r.other_gate_pops;
            pops += r.other_pops;
            cpops += r.carry_pops;
            if r.on_button > 0 {
                btn += 1;
            }
        }
        println!(
            "SCENE {name}: runs {played} caps {caps} stopped {stopped} (tag {by_tag}, gate {by_gate}) | other team pops {pops} (gate {gate}), runs with a ball on a button {btn} | carrier team pops {cpops} | flag at end: carrier team {held_c}, other team {held_o} | mean cap s {:.1} | mean stop s {:.1}",
            if caps > 0 { ct as f64 / caps as f64 / 60.0 } else { 0.0 },
            if stopped > 0 { st as f64 / stopped as f64 / 60.0 } else { 0.0 }
        );
        println!(
            "  BB {name}: at goal {at_goal}/{played} mean s {:.2} | watched boosts {wb} bombs {wm} pops {wp} | carrier holding at end {cln}, mean tiles from its stand {:.1}",
            if at_goal > 0 { goal_t as f64 / at_goal as f64 / 60.0 } else { 0.0 },
            if cln > 0 { cl / cln as f64 } else { 0.0 }
        );
    }
}
