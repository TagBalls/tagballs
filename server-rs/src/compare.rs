//! `tb-rooms compare <trace> <game>`: tb-rooms' own room against the TypeScript room, tick by tick. The world is the
//! one the TypeScript room built (its setup calls replayed); from the first tick on, the Rust room plays the same
//! keys by itself and every snapshot body it builds is compared, byte for byte, with the one the TypeScript room sent.
use crate::{replay, room::{Event, Room}};
use std::time::Instant;

pub fn run(trace: &str, game: &str) {
    // (CLUTCH_OFF=1: a recording made before clutch time, played as it was then: clutch.rs OFF)
    if std::env::var("CLUTCH_OFF").is_ok() {
        crate::room::clutch::OFF.store(true, std::sync::atomic::Ordering::Relaxed);
    }
    // (WJ_OFF=1: a recording made before wall jump, played as it was then: walljump.rs OFF; the recorder's shapes.json
    // says so too when it recorded with wall jump switched off, wjOff)
    let js0: serde_json::Value = serde_json::from_str(&std::fs::read_to_string(format!("{game}.shapes.json")).expect("shapes")).unwrap();
    // (only the value 1 switches it: WJ_OFF=0 or an empty one leaves wall jump on)
    if std::env::var("WJ_OFF").as_deref() == Ok("1") || js0["wjOff"] == serde_json::Value::Bool(true) {
        crate::room::walljump::OFF.store(true, std::sync::atomic::Ordering::Relaxed);
    }
    // (WJ_OLD=1, or the recorder's wjOld: wall jump's first rule, no jumps back from a wall: walljump.rs OLD; WJ_OLD=0
    // or an empty one is the rule played now)
    if std::env::var("WJ_OLD").as_deref() == Ok("1") || js0["wjOld"] == serde_json::Value::Bool(true) {
        crate::room::walljump::OLD.store(true, std::sync::atomic::Ordering::Relaxed);
    }
    // (GRAV_FEEL=2: the gravity feel version 2 whatever the recording's phys says: gravfeel.rs FORCE, a control)
    crate::room::gravfeel::FORCE.store(std::env::var("GRAV_FEEL").ok().and_then(|v| v.parse().ok()).unwrap_or(0), std::sync::atomic::Ordering::Relaxed);
    // (THRUST_FEEL=1: Thrusters' first feel on gravity maps, as recorded before thrust-feel: thrustfeel.rs FORCE, a control)
    crate::room::thrustfeel::FORCE.store(std::env::var("THRUST_FEEL").ok().and_then(|v| v.parse().ok()).unwrap_or(0), std::sync::atomic::Ordering::Relaxed);
    drop(js0);
    let js: serde_json::Value = serde_json::from_str(&std::fs::read_to_string(format!("{game}.shapes.json")).expect("shapes")).unwrap();
    let mut room = if std::env::var("FROM_MAP").is_ok() {
        // (team0: where a ball asked to sit, when the host's start moved it: Infection's countdown, infect.rs)
        let teams: Vec<u8> = js["players"].as_array().unwrap().iter().map(|p| p["team0"].as_u64().or(p["team"].as_u64()).unwrap() as u8).collect();
        let r = Room::from_map(&js["map"], &js, &teams).expect("map engine");
        let (want, got) = (js["seed"].as_u64().unwrap() as u32, r.seed);
        say!("room from the map: {} balls, Math.random's state after the start {} (the TypeScript room's {})", r.players.len(), got, want);
        r
    } else {
        let w = replay::run(trace, true);
        Room::from_setup(w, &js, None).expect("map engine")
    };
    // (a private game's code, as World named it: the staff log names the room by it, staff.rs staff_ref)
    if js["isPrivate"] == true && room.custom.code.is_none() {
        room.custom.code = js["init"]["room"]["code"].as_str().map(String::from);
    }
    // the walls' edge data from the map, traced and built here, in place of the recorded room's
    if std::env::var("RUST_WALLS").is_ok() {
        let grid: Vec<Vec<char>> = js["map"]["tiles"].as_array().unwrap().iter().map(|r| r.as_str().unwrap().chars().collect()).collect();
        let loops = crate::mapgrid::trace_walls(&grid, grid[0].len() as i32, grid.len() as i32);
        let (_, edges) = crate::world::wall_calls(0.0, 0.0, &loops, js["phys"]["wallFriction"].as_f64().unwrap(), js["phys"]["wallRestitution"].as_f64().unwrap());
        let mut k = 0;
        for s in room.sim.shapes.iter_mut().flatten() {
            if s.kind == crate::sim::Kind::Wall && s.edge.is_some() {
                s.edge = Some(edges[k]);
                k += 1;
            }
        }
        assert_eq!(k, edges.len(), "the walls' shapes and the map's edges differ in number");
        say!("walls from the map, built here: {} edges", k);
    }
    let g = std::fs::read(game).expect("game");
    let mut o = 0usize;
    let rd32 = |g: &[u8], o: &mut usize| { let v = u32::from_le_bytes(g[*o..*o + 4].try_into().unwrap()); *o += 4; v };
    let (mut ticks, mut same, mut grabs, mut caps, mut pops, mut boosts, mut bombs, mut portals, mut pus) = (0u32, 0u32, 0u32, 0u32, 0u32, 0u32, 0u32, 0u32, 0u32);
    let mut gpus = 0u32;
    let mut first: Option<String> = None;
    // the init's feature states (Room.featStates, what a joiner's page starts from): the recording's init, taken as
    // the recording starts, against this room's own before its first step (a room from its map)
    if std::env::var("FROM_MAP").is_ok() && js["init"]["feats"].is_array() {
        let (want, got) = (&js["init"]["feats"], room.feats_json());
        if *want != got {
            let (w, g) = (want.as_array().unwrap(), got.as_array().unwrap());
            let k = w.iter().zip(g.iter()).position(|(a, b)| a != b).unwrap_or(w.len().min(g.len()));
            first = Some(format!("the init's feature states differ: {} entries, the TypeScript room's {}; entry {k}: rs {} ts {}", g.len(), w.len(), g.get(k).unwrap_or(&serde_json::Value::Null), w.get(k).unwrap_or(&serde_json::Value::Null)));
        }
    }
    // (SAVED recordings: World's saved rotation with published maps and maps under test, taken as the Rust room takes it
    // (rotations.rs); its rotation and test pool must be the TypeScript room's)
    let skip_log = js["skipLog"] == true;
    if let Some(sv) = js.get("saved").filter(|v| v.is_object()) {
        room.next.apply_saved(sv, true);
        let want_rot: Vec<String> = js["rotation"].as_array().map_or(vec![], |a| a.iter().filter_map(|x| x.as_str().map(String::from)).collect());
        let want_tests: Vec<String> = js["testPool"].as_array().map_or(vec![], |a| a.iter().filter_map(|x| x.as_str().map(String::from)).collect());
        say!("saved rotation: {} maps ({} published), {} under test", room.next.rotation.len(), room.next.published.len(), room.next.test_pool.len());
        if room.next.rotation != want_rot || room.next.test_pool != want_tests {
            first = Some(format!("the rotation from World's saved one differs: rs {:?} tests {:?}, ts {want_rot:?} tests {want_tests:?}", room.next.rotation, room.next.test_pool));
        }
    }
    // (the mars balls' start spots, when the recording wrote them: mars.rs marsSpot against the TypeScript room's)
    if let Some(want) = js["marsSpawn"].as_array() {
        let got: Vec<(f64, f64)> = room.mars.iter().map(|m| (m.x, m.y)).collect();
        let want: Vec<(f64, f64)> = want.iter().map(|v| (v["x"].as_f64().unwrap_or(f64::NAN), v["y"].as_f64().unwrap_or(f64::NAN))).collect();
        say!("mars balls: {} (start spots {:?})", got.len(), got);
        if got != want {
            first = Some(format!("the mars balls start at {got:?}, the TypeScript room's at {want:?}"));
        }
    }
    let mut events = 0u32;
    let mut spec_refused = 0u32;
    let mut brain_same = 0u32;
    // harness C (BRAIN_RS=1): the Rust brain answers the room's brain messages in process (the recorder's brain random),
    // its keys heard where the recording's are, and each compared with the recorded answer
    let mut rs_brain = crate::brain_rs::closed::Closed::from_env();
    let mut msgs = 0u32;
    let (mut states, mut states_same) = (0u32, 0u32);
    // (a Hangout room's info, sent again at a map change: its map and the maps on offer, hangrooms.rs)
    let (mut hinfos, mut hinfos_same) = (0u32, 0u32);
    let (mut sinfos, mut sinfos_same) = (0u32, 0u32);
    // (World's calls on a group's custom game, kind 5 {host}: each answer, then the room's info the TypeScript room sent
    // after one, its settings and map queue: grouplive.rs)
    let (mut hosts, mut hosts_same, mut ginfos, mut ginfos_same, mut group_calls) = (0u32, 0u32, 0u32, 0u32, false);
    // (wall jump: each room info the TypeScript room sent says what the Rust room plays, RoomInfo.wj, walljump.rs)
    let (mut wjinfos, mut wjinfos_same) = (0u32, 0u32);
    let (mut lists, mut lists_same) = (0u32, 0u32);
    let (mut boards, mut boards_same) = (0u32, 0u32);
    let (mut ends, mut ends_same) = (0u32, 0u32);
    let (mut records, mut records_same, mut personal, mut personal_same) = (0u32, 0u32, 0u32, 0u32);
    let (mut seats, mut seats_same) = (0u32, 0u32);
    // (trace-record.ts's clock at tick 0: T0)
    let t0 = serde_json::from_str::<serde_json::Value>(&std::fs::read_to_string(format!("{game}.shapes.json")).unwrap_or_default()).ok().and_then(|v| v["t0"].as_f64()).unwrap_or(1_794_830_400_000.0);
    let mut step_ns = 0u128;
    // (balls whose socket the room closed: the recording's page hears nothing more)
    let mut closed: Vec<u8> = vec![];
    // (recordings made before the recorder logged what each person's socket got (kind 7; they have no t0): what the
    // Rust room says to one person can't be checked there)
    let one_logged = serde_json::from_str::<serde_json::Value>(&std::fs::read_to_string(format!("{game}.shapes.json")).unwrap_or_default()).ok().map_or(false, |v| v["t0"].is_number());
    // (RANKED recordings log each person's `rated` (kind 7); older ones don't, so the Rust room's aren't checked there)
    let rated_log = serde_json::from_str::<serde_json::Value>(&std::fs::read_to_string(format!("{game}.shapes.json")).unwrap_or_default()).ok().map_or(false, |v| v["ratedLog"] == true);
    if !rated_log {
        room.no_rated = true;
    }
    // (KUDOS recordings: the room's thumbs and claps reach World, each write logged with its answer as kind 10; the
    // game's ref is the room's id and Date.now() at its new game, T0 at the start)
    room.kudos.on = js["kudos"] == true;
    room.kudos.room_id = js["roomId"].as_str().unwrap_or("").to_string();
    room.kudos.fun_game = t0;
    let (mut asks, mut asks_same) = (0u32, 0u32);
    // (CHALLENGE recordings, kind 14: each think's state and place, checked against the Rust room's, and its answer
    // played by the reaction rule; the load before the step that said it; the win's replay record by record)
    let (mut thinks, mut thinks_same) = (0u32, 0u32);
    let mut replay_note = String::new();
    // (VIEWS recordings, trace-record.ts: each tick's viewers (kind 12, when they change) and what each socket was not
    // sent of the room's events and snapshot balls (kind 11): checked against viewfilter.rs per viewer; older
    // recordings have neither)
    let mut viewers: Option<Vec<u8>> = None;
    let (mut views, mut views_same) = (0u32, 0u32);
    // (SNAPASK recordings, trace-record.ts: the people's open sockets (kind 13, when they change), each asking for
    // snapshots at the rate it needs; which got this tick's snapshot (kind 12) checked against snaprate.rs)
    let mut open: Option<Vec<u8>> = None;
    let mut rates: std::collections::HashMap<u8, crate::room::snaprate::RateWire> = Default::default();
    let every2 = js["snapAsk"] == "2";
    let (mut paced, mut paced_same) = (0u32, 0u32);
    // (the TypeScript room's scoreboard is written at the end of a tick and reaches the sockets with the next tick's
    // messages: room.ts statsOut)
    let mut stats_before = false;
    // (a recording from before the basic emote set, without `defaultEmotes`: its people's loadout was the old defaults)
    let old_emotes = js["defaultEmotes"].is_null();
    if old_emotes {
        for p in room.players.iter_mut() {
            p.ext.emotes = crate::room::msgs::OLD_DEFAULT_EMOTES.iter().map(|s| s.to_string()).collect();
        }
    }
    // (the staff's guest chat setting, GUESTCHAT recordings: chat.rs)
    if let Some(m) = js["guestChat"].as_str() {
        room.guard.mode = m.to_string();
    }
    // (the recording's people's staff roles, STAFFS recordings: staff.rs)
    for p in js["players"].as_array().into_iter().flatten() {
        if let Some(i) = p["id"].as_u64().and_then(|id| room.index_of(id as u8)) {
            staff_of(&mut room.players[i].ext, p);
        }
    }
    // (the recording's people's networks, for two on one: ranked.rs)
    for p in js["players"].as_array().into_iter().flatten() {
        if let (Some(id), Some(ip)) = (p["id"].as_u64(), p["ip"].as_str()) {
            if let Some(i) = room.index_of(id as u8) {
                room.set_net(i, ip, "");
                // (NETIP recordings: the join address too, votekick.rs voter_key)
                if let Some(a) = p["addr"].as_str() {
                    room.players[i].ext.rec.ip = a.to_string();
                }
            }
        }
    }
    // (the recording's first room info, init.room: wall jump as the Rust room plays it at the start, walljump.rs)
    // (WJ_NOINFO=1: not checked, so a control run with WJ_OFF shows where the play itself first differs)
    let wj_info = std::env::var("WJ_NOINFO").is_err();
    if wj_info && js["init"]["room"].is_object() {
        wjinfos += 1;
        if js["init"]["room"]["wj"].as_bool().unwrap_or(false) == room.wall_jump_now() {
            wjinfos_same += 1;
        } else if first.is_none() {
            first = Some(format!("start: the room info's wall jump differs: rs {} ts {}", room.wall_jump_now(), js["init"]["room"]["wj"]));
        }
    }
    while o < g.len() {
        let t = rd32(&g, &mut o);
        let n = g[o] as usize;
        o += 1;
        // (the people's keys, set once anyone joining this tick is in)
        let mut tick_keys = vec![];
        for _ in 0..n {
            let id = g[o];
            o += 1;
            let keys = rd32(&g, &mut o);
            tick_keys.push((id, keys));
        }
        let m = rd32(&g, &mut o) as usize;
        let mut want: Option<Vec<u8>> = None;
        let mut texts = vec![];
        // (the bot brain's messages this tick: 2 the roster, 3 a state, 4 the keys it answered with)
        let mut brain_in: Vec<(u8, Vec<u8>)> = vec![];
        for _ in 0..m {
            let k = g[o];
            o += 1;
            let l = rd32(&g, &mut o) as usize;
            if k == 1 {
                want = Some(g[o..o + l].to_vec());
            } else if k >= 2 {
                brain_in.push((k, g[o..o + l].to_vec()));
            } else {
                texts.push(String::from_utf8_lossy(&g[o..o + l]).to_string());
            }
            o += l;
        }
        // (the recording's clock as its messages read it: Date.now() before this tick's step)
        let now = t0 + (t.saturating_sub(1) as f64 * 1000.0) / 60.0;
        // (a person joining or leaving, or voting, before this tick, as the recording's room had them: kind 5, JSON)
        for m in brain_in.iter().filter(|m| m.0 == 5) {
            let v: serde_json::Value = serde_json::from_slice(&m.1).unwrap_or_default();
            if let Some(j) = v.get("join") {
                let team = j["team"].as_u64().map(|t| t as u8);
                room.now_ms = now;
                let name = j["name"].as_str().unwrap_or("");
                // (room.ts mayEnter: voted out a few minutes ago, votekick.rs; the recording logs a refusal as kind 5
                // {notIn: name, msg})
                let ts_out = brain_in.iter().filter(|m| m.0 == 5).filter_map(|m| serde_json::from_slice::<serde_json::Value>(&m.1).ok()).find(|v| v["notIn"].as_str() == Some(name)).map(|v| v["msg"].as_str().unwrap_or("").to_string());
                // (and a private game's password, the join's own: custom.rs; the recording's JOINPW)
                let rs_out = room.may_enter(j["userId"].as_i64(), "", now).or_else(|| room.custom_refuses(j["pw"].as_str().unwrap_or(""), false).map(String::from));
                if rs_out != ts_out && first.is_none() {
                    first = Some(format!("tick {t}: {name}'s way in: rs {rs_out:?}, the TypeScript room {ts_out:?}"));
                }
                if rs_out.is_some() {
                    continue;
                }
                // (a ranked game's way in: a released seat's token, Quick Play's pick; ranked.rs seatPlan)
                let got = room.join_seat(name, None, team, j["key"].as_str().map(String::from), j["cap"].as_bool() == Some(true), j["userId"].as_i64(), j["seat"].as_str(), j["matched"].as_bool() == Some(true));
                // (a new ball may have a closed one's id)
                if let Ok(id) = got {
                    closed.retain(|c| *c != id);
                }
                if let Some(i) = got.ok().and_then(|id| room.index_of(id)) {
                    if let Some(ip) = j["ip"].as_str() {
                        room.set_net(i, ip, "");
                    }
                    if let Some(a) = j["addr"].as_str() {
                        room.players[i].ext.rec.ip = a.to_string();
                    }
                    room.players[i].ext.rec.stats_off = j["statsOff"].as_bool() == Some(true);
                    room.players[i].ext.pet = j["pet"].as_str().filter(|x| *x != "none").map(String::from);
                    room.players[i].ext.mark = j["mark"].as_str().unwrap_or(crate::marks::FREE_MARK).to_string();
                    room.players[i].ext.mark_tint = j["markTint"].as_str().map(String::from);
                    room.players[i].ext.ratings = crate::room::ratings_of(&j["ratings"]);
                    // (chatGuard.ts setAccountFacts: when the account was made and its friends)
                    room.players[i].ext.created = j["created"].as_f64();
                    room.players[i].ext.friends = j["friends"].as_array().map_or(vec![], |a| a.iter().filter_map(|x| x.as_i64()).collect());
                    // (the group it came with, as net.rs tags it from World's group-seat: the recording's GROUPS)
                    if let Some(code) = j["group"]["code"].as_str() {
                        let open = j["group"]["open"]["name"].as_str().map(|n| (n.to_string(), code.to_string()));
                        room.group_tag(i, code, open);
                    }
                    staff_of(&mut room.players[i].ext, j);
                    if old_emotes {
                        room.players[i].ext.emotes = crate::room::msgs::OLD_DEFAULT_EMOTES.iter().map(|s| s.to_string()).collect();
                    }
                }
                // (the spectator limit: refused exactly when the TypeScript room refused it, spectators.rs)
                let ts_refused = brain_in.iter().filter(|m| m.0 == 5).any(|m| serde_json::from_slice::<serde_json::Value>(&m.1).ok().map_or(false, |v| v["refused"].as_str() == Some(name)));
                if (got == Err("spectators")) != ts_refused && first.is_none() {
                    first = Some(format!("tick {t}: {name}'s join: rs {got:?}, the TypeScript room {}", if ts_refused { "refused it" } else { "let it in" }));
                }
                if got == Err("spectators") {
                    spec_refused += 1;
                }
            } else if let Some(id) = v["leave"].as_u64() {
                if let Some(i) = room.players.iter().position(|p| p.id == id as u8) {
                    room.remove_player(i);
                }
            } else if let Some(b) = v["brain"].as_str() {
                // (the recording's brain channel not open from this tick, or open again: its keys so far still played)
                if let Some(link) = room.brain.as_mut() {
                    link.ready = b == "up";
                }
            } else if let Some(id) = v["drop"].as_u64() {
                // (a connection closed without a goodbye: a held seat, seathold.rs)
                if let Some(i) = room.index_of(id as u8) {
                    room.dropped(i);
                }
            } else if let Some(id) = v["back"].as_u64() {
                // (a connection as the same player again: Room.takeOver)
                if let Some(i) = room.index_of(id as u8) {
                    room.take_over(i);
                }
            } else if let Some(v) = v.get("vote") {
                // (a vote on the end screen: the 'vote' message)
                room.now_ms = now;
                room.on_message(v["id"].as_u64().unwrap_or(0) as u8, &serde_json::json!({ "t": "vote", "mapId": v["mapId"] }));
            } else if let Some(v) = v.get("msg") {
                // (a client's message: msgs.rs)
                room.now_ms = now;
                room.on_message(v["id"].as_u64().unwrap_or(0) as u8, &v["m"]);
            } else if let Some(h) = v.get("host") {
                // (World's call on a group's custom game: gameRoom.ts /__internal/group-*, grouplive.rs), its answer
                room.now_ms = now;
                group_calls = true;
                let got = room.host_call(h["path"].as_str().unwrap_or(""), &h["body"]).unwrap_or(serde_json::Value::Null);
                hosts += 1;
                if got == h["answer"] {
                    hosts_same += 1;
                } else if first.is_none() {
                    first = Some(format!("tick {t}: World's {} answered rs {got} ts {}", h["path"], h["answer"]));
                }
            }
        }
        for &(id, sent) in &tick_keys {
            // (the keys sent, with the input's aim above bit 16: trace-record.ts)
            let keys = sent & 0xffff;
            if let Some(i) = room.index_of(id) {
                room.players[i].pw.aim = sent >> 16;
                // (Room.queueInput: a change of keys is a sign of life, keysAt)
                if room.players[i].bot.is_none() {
                    room.heard_keys(i, keys);
                    // (a fresh press of Space played onto keys without it: Player.kickTap, at the step's tick, rally.rs)
                    if keys & 16 != 0 && room.players[i].keys & 16 == 0 {
                        room.rally_tap(id, room.tick + 1);
                    }
                }
                room.players[i].keys = keys;
            }
        }
        // (the brain's keys for a state the room sent before this tick: before the step)
        if let Some(link) = room.brain.as_mut() {
            for m in brain_in.iter().filter(|m| m.0 == 4 && m.1.len() >= 5 && u32::from_le_bytes(m.1[1..5].try_into().unwrap()) <= room.tick) {
                match rs_brain.as_mut() {
                    Some(c) => c.hear(link, &m.1, t, &mut first),
                    None => link.heard(&m.1),
                }
            }
        }
        // (the recording's clock during the step, for the featured mode's day: records.rs)
        room.rec.day_ms = t0 + (t as f64 * 1000.0) / 60.0;
        let t0 = Instant::now();
        room.step();
        step_ns += t0.elapsed().as_nanos();
        // (sockets the room closes are the server's: their line is what the page is told, and nothing reaches them after)
        let closing: Vec<(u8, String)> = room.closes.drain(..).map(|(pid, _, msg)| (pid, msg.to_string())).collect();
        for (pid, _) in &closing {
            closed.push(*pid);
        }
        // (SHOW_ROSTER=<tick>: the balls after that tick, to find a roster difference)
        if std::env::var("SHOW_ROSTER").ok().and_then(|v| v.parse::<u32>().ok()) == Some(t) {
            warn_line!("tick {t}: {}", room.players.iter().map(|p| format!("{}:{}:{}:{}", p.id, p.name, p.team, p.bot.as_deref().unwrap_or("null"))).collect::<Vec<_>>().join(" "));
        }
        ticks += 1;
        for e in room.tick_events() {
            match e {
                Event::Grab { .. } => grabs += 1,
                Event::Cap { .. } => caps += 1,
                Event::Pop { .. } => pops += 1,
                Event::Boost { .. } => boosts += 1,
                Event::Bomb { .. } => bombs += 1,
                Event::Portal { .. } => portals += 1,
                Event::Pu { .. } => pus += 1,
                Event::MineBomb { .. } => bombs += 1,
                Event::Blink { .. } | Event::Swapped { .. } | Event::SwapMiss { .. } | Event::BbBlast { .. } | Event::SwapPad { .. } => {}
                Event::PuEnd { .. } | Event::Blast { .. } | Event::Area { .. } | Event::Freeze { .. } | Event::Oil { .. } | Event::Sitter { .. } | Event::Hook { .. } | Event::Egg { .. } | Event::Kick { .. } | Event::Mode { .. } => {}
                Event::Gpu { .. } => gpus += 1,
                Event::SpawnAt { .. } | Event::Ret { .. } | Event::Spawn { .. } | Event::Kiss { .. } | Event::Feat { .. } | Event::Horn { .. } | Event::Spray { .. } | Event::Emote { .. } | Event::Petted { .. } | Event::Fetched { .. } | Event::EggToss { .. } | Event::Switch { .. } | Event::Spare { .. } | Event::SpareMiss { .. } | Event::Golden { .. } | Event::Fun { .. } | Event::Json(_) => {}
                Event::Unported(s) => {
                    if first.is_none() {
                        first = Some(format!("{s} (TypeScript's messages that tick: {})", texts.join(" ").chars().take(300).collect::<String>()));
                    }
                }
            }
        }
        // the bot brain's: the roster (as JSON) and the state (byte for byte) the room sent, then the brain's keys
        if let Some(link) = room.brain.as_mut() {
            let outs = std::mem::take(&mut link.out);
            let sent: Vec<&(u8, Vec<u8>)> = brain_in.iter().filter(|m| m.0 == 2 || m.0 == 3).collect();
            if let Some(c) = rs_brain.as_mut() {
                c.send(&outs);
            }
            if outs.len() != sent.len() && first.is_none() {
                first = Some(format!("tick {t}: the room sent the brain {} messages, the TypeScript room {}", outs.len(), sent.len()));
            }
            for (o, w) in outs.iter().zip(sent.iter()) {
                let same = match o {
                    crate::brain::Out::Text(s) => w.0 == 2 && serde_json::from_str::<serde_json::Value>(s).ok() == serde_json::from_slice::<serde_json::Value>(&w.1).ok(),
                    crate::brain::Out::Bin(b) => w.0 == 3 && *b == w.1,
                };
                if same {
                    brain_same += 1;
                } else if first.is_none() {
                    let mine = match o { crate::brain::Out::Text(s) => s.chars().take(200).collect::<String>(), crate::brain::Out::Bin(b) => hex(b) };
                    first = Some(format!("tick {t}: a brain message differs: rs {mine} ts {}", if w.0 == 2 { String::from_utf8_lossy(&w.1).chars().take(200).collect::<String>() } else { hex(&w.1) }));
                }
            }
            for m in brain_in.iter().filter(|m| m.0 == 4 && u32::from_le_bytes(m.1[1..5].try_into().unwrap()) >= room.tick) {
                match rs_brain.as_mut() {
                    Some(c) => c.hear(link, &m.1, t, &mut first),
                    None => link.heard(&m.1),
                }
            }
        }
        // the events the recording's messages carry that tick, each Rust one found among them as the TypeScript room
        // writes it: pops (who, by whom, what), feature states, bombs, flag returns
        let all = texts.join(" ");
        for e in room.tick_events() {
            let js = match e {
                Event::Pop { id, by: Some(b), cause } => format!("{{\"k\":\"pop\",\"id\":{id},\"by\":{b},\"cause\":\"{cause}\"}}"),
                Event::Pop { id, by: None, cause } => format!("{{\"k\":\"pop\",\"id\":{id},\"cause\":\"{cause}\"}}"),
                Event::Feat { i, s, u } if *u != 0 => format!("{{\"k\":\"feat\",\"i\":{i},\"s\":{s},\"u\":{u}}}"),
                Event::Feat { i, s, .. } => format!("{{\"k\":\"feat\",\"i\":{i},\"s\":{s}}}"),
                Event::Bomb { f, x, y } => format!("{{\"k\":\"bomb\",\"f\":{f},\"x\":{},\"y\":{}}}", crate::room::js_num(*x), crate::room::js_num(*y)),
                Event::Ret { flag, by: Some(b) } => format!("{{\"k\":\"ret\",\"flag\":{flag},\"by\":{b}}}"),
                Event::Ret { flag, by: None } => format!("{{\"k\":\"ret\",\"flag\":{flag}}}"),
                Event::Grab { id, flag } => format!("{{\"k\":\"grab\",\"id\":{id},\"flag\":{flag}}}"),
                Event::Cap { id, team } => format!("{{\"k\":\"cap\",\"id\":{id},\"team\":{team}}}"),
                Event::Pu { id, kind, rep } => crate::room::pu_json(*id, *kind, rep),
                Event::Area { kind, id, x, y, hit } => crate::room::area_json(kind, *id, *x, *y, hit),
                Event::Oil { id, x, y, until, tr, t } => crate::room::oil_json(*id, *x, *y, *until, *tr, *t),
                Event::Hook { id, x, y } => format!("{{\"k\":\"hook\",\"id\":{id},\"x\":{},\"y\":{}}}", crate::room::js_num(*x), crate::room::js_num(*y)),
                Event::Sitter { id, x, y } => format!("{{\"k\":\"sitter\",\"id\":{id},\"x\":{},\"y\":{}}}", crate::room::js_num(*x), crate::room::js_num(*y)),
                Event::Freeze { id, x, y } => format!("{{\"k\":\"freeze\",\"id\":{id},\"x\":{},\"y\":{}}}", crate::room::js_num(*x), crate::room::js_num(*y)),
                Event::PuEnd { id, kind } => format!("{{\"k\":\"puEnd\",\"id\":{id},\"kind\":\"{}\"}}", crate::room::POWERUPS[*kind]),
                Event::Blast { id, x, y } => format!("{{\"k\":\"blast\",\"id\":{id},\"x\":{},\"y\":{}}}", crate::room::js_num(*x), crate::room::js_num(*y)),
                Event::Portal { id, from, to, .. } => format!("{{\"k\":\"portal\",\"id\":{id},\"from\":{from},\"to\":{to}}}"),
                Event::Horn { .. } | Event::Spray { .. } | Event::Emote { .. } | Event::Petted { .. } | Event::Fetched { .. } | Event::EggToss { .. } | Event::Switch { .. } | Event::Spare { .. } | Event::SpareMiss { .. } | Event::Fun { .. } | Event::Egg { .. } | Event::Kick { .. } | Event::Mode { .. } | Event::Gpu { .. } => crate::room::event_json(e).unwrap(),
                Event::SpawnAt { why: Some(_), .. } => crate::room::event_json(e).unwrap(),
                // (a spot off the ground, a multi-layer map's: its layer, layers.rs)
                Event::SpawnAt { l, .. } if *l != 0 => crate::room::event_json(e).unwrap(),
                // (the extra powerups' events: powers.rs, moves.rs)
                Event::MineBomb { .. } | Event::Blink { .. } | Event::Swapped { .. } | Event::SwapMiss { .. } | Event::BbBlast { .. } | Event::SwapPad { .. } => crate::room::event_json(e).unwrap(),
                _ => continue,
            };
            events += 1;
            if !all.contains(&js) && first.is_none() && std::env::var("NO_EVENTS").is_err() {
                first = Some(format!("tick {t}: the event {js} isn't in the TypeScript room's messages ({})", all.chars().take(400).collect::<String>()));
            }
        }
        // the state, when the TypeScript room sent one this tick: the Rust room's the same (statemsg.rs)
        for x in texts.iter().filter(|x| x.starts_with("{\"t\":\"state\"")) {
            let want: serde_json::Value = serde_json::from_str::<serde_json::Value>(x).map(|v| v["state"].clone()).unwrap_or_default();
            let got = room.tick_state();
            states += 1;
            if got == want {
                states_same += 1;
            } else if first.is_none() && std::env::var("NO_STATE").is_err() {
                first = Some(format!("tick {t}: the state differs: rs {} ts {}", got, want));
            }
        }
        // the room's info, when the TypeScript room sent it to everyone in a Hangout room (its map vote changed the map):
        // the Rust room sent it this tick too, with the same map and maps on offer (hangrooms.rs)
        let dirty = std::mem::take(&mut room.admin.room_dirty);
        // (a sandbox's: the last room info the TypeScript room sent this tick, its sandbox view, map and settings, the
        // Rust room's as it now is, which sent one this tick too; sandbox.rs)
        if let Some(x) = texts.iter().filter(|x| x.starts_with("{\"t\":\"room\"")).last() {
            let want: serde_json::Value = serde_json::from_str::<serde_json::Value>(x).map(|v| v["room"].clone()).unwrap_or_default();
            if !want["sandbox"].is_null() || room.sandbox.is_some() {
                sinfos += 1;
                let got = room.sandbox_view().unwrap_or_default();
                let mine = room.custom_info(&serde_json::json!({}), "");
                let keys = ["listed", "capLimit", "mercy", "bots", "teamSize", "switching", "botLevel", "sandbox", "rules", "timeLimitMin", "mapId", "title"];
                let off: Vec<&str> = keys.iter().copied().filter(|k| mine["settings"][k] != want["settings"][k]).collect();
                if dirty && got == want["sandbox"] && room.map_def()["id"] == want["mapId"] && off.is_empty() {
                    sinfos_same += 1;
                } else if first.is_none() {
                    first = Some(format!("tick {t}: the sandbox's room info differs: rs sent {dirty}, sandbox {got} ts {}; map {} ts {}; settings {off:?}: rs {} ts {}", want["sandbox"], room.map_def()["id"], want["mapId"], mine["settings"], want["settings"]));
                }
            }
        }
        for x in texts.iter().filter(|x| x.starts_with("{\"t\":\"room\"") || x.starts_with("{\"t\":\"init\"")) {
            let want: serde_json::Value = serde_json::from_str::<serde_json::Value>(x).map(|v| v["room"].clone()).unwrap_or_default();
            if !want.is_object() || !wj_info {
                continue;
            }
            wjinfos += 1;
            if want["wj"].as_bool().unwrap_or(false) == room.wall_jump_now() {
                wjinfos_same += 1;
            } else if first.is_none() {
                first = Some(format!("tick {t}: the room info's wall jump differs: rs {} ts {}", room.wall_jump_now(), want["wj"]));
            }
        }
        for x in texts.iter().filter(|x| x.starts_with("{\"t\":\"room\"")) {
            let want: serde_json::Value = serde_json::from_str::<serde_json::Value>(x).map(|v| v["room"].clone()).unwrap_or_default();
            if want["hangMaps"].is_null() && room.hang_maps.is_none() {
                continue;
            }
            hinfos += 1;
            let got = room.hang_maps.as_ref().map_or(serde_json::Value::Null, |h| h.info());
            if dirty && got == want["hangMaps"] && room.map_def()["id"] == want["mapId"] {
                hinfos_same += 1;
            } else if first.is_none() {
                first = Some(format!("tick {t}: the Hangout room's info differs: rs sent {dirty}, map {} maps {got}; ts map {} maps {}", room.map_def()["id"], want["mapId"], want["hangMaps"]));
            }
        }
        // (a group's custom game: the room's info as the TypeScript room last sent it this tick, its settings and map
        // queue; grouplive.rs)
        if group_calls {
            for x in texts.iter().filter(|x| x.starts_with("{\"t\":\"room\"")).last() {
                let want: serde_json::Value = serde_json::from_str::<serde_json::Value>(x).map(|v| v["room"]["settings"].clone()).unwrap_or_default();
                let (got, want) = (room.group_view(None), room.group_view(Some(&want)));
                ginfos += 1;
                if got == want {
                    ginfos_same += 1;
                } else if first.is_none() {
                    first = Some(format!("tick {t}: the group game's settings differ: rs {got} ts {want}"));
                }
            }
        }
        // the end's result and the play of the game, when the TypeScript room sent them
        for (kind, out) in [("end", room.end_out.take()), ("potg", room.potg_out.take())] {
            let Some(x) = texts.iter().find(|x| x.starts_with(&format!("{{\"t\":\"{kind}\""))) else { continue };
            let want: serde_json::Value = serde_json::from_str(x).unwrap_or_default();
            let got: serde_json::Value = out.as_deref().and_then(|o| serde_json::from_str(o).ok()).unwrap_or_default();
            ends += 1;
            if got == want {
                ends_same += 1;
            } else if first.is_none() && std::env::var("NO_STATE").is_err() {
                let mut paths = vec![];
                value_diff("", &got, &want, &mut paths);
                first = Some(format!("tick {t}: the {kind} message differs at {}", paths.iter().take(6).cloned().collect::<Vec<_>>().join("; ")));
            }
        }
        // the scoreboard, when the TypeScript room sent one (stats.rs)
        for x in texts.iter().filter(|x| x.starts_with("{\"t\":\"stats\"")) {
            let want: serde_json::Value = serde_json::from_str::<serde_json::Value>(x).map(|v| v["s"].clone()).unwrap_or_default();
            let got = room.tick_stats();
            boards += 1;
            if got == want {
                boards_same += 1;
            } else if first.is_none() && std::env::var("NO_STATE").is_err() {
                first = Some(format!("tick {t}: the scoreboard differs: rs {} ts {}", got, want));
            }
        }
        // the players list, when the TypeScript room sent one (statemsg.rs)
        // (a sandbox's level change sends one at once, before its bots change: the tick's last one there, sandbox.rs)
        let pls: Vec<&String> = texts.iter().filter(|x| x.starts_with("{\"t\":\"players\"")).collect();
        let pls = if room.sandbox.is_some() { pls.last().into_iter().copied().collect() } else { pls };
        for x in pls {
            let want: serde_json::Value = serde_json::from_str::<serde_json::Value>(x).map(|v| v["players"].clone()).unwrap_or_default();
            let got = room.tick_players();
            lists += 1;
            if got == want {
                lists_same += 1;
            } else if first.is_none() && std::env::var("NO_STATE").is_err() {
                first = Some(format!("tick {t}: the players list differs: rs {} ts {}", got, want));
            }
        }
        // the game's record (kind 8, RECORD=1: the payload the TypeScript room sent World and the answer it was
        // given): the Rust room's the same (records.rs), then the same answer taken, each person's end checked below
        for m in brain_in.iter().filter(|m| m.0 == 8) {
            let v: serde_json::Value = serde_json::from_slice(&m.1).unwrap_or_default();
            records += 1;
            let got: serde_json::Value = room.rec.out.take().and_then(|(_, b)| serde_json::from_str(&b).ok()).unwrap_or_default();
            if got == v["payload"] {
                records_same += 1;
            } else if first.is_none() {
                let mut paths = vec![];
                value_diff("", &got, &v["payload"], &mut paths);
                first = Some(format!("tick {t}: the record differs at {}", paths.iter().take(6).cloned().collect::<Vec<_>>().join("; ")));
            }
            let n = room.rec.games;
            room.record_answer(n, &v["results"]);
        }
        room.rec.out = None;
        // the room's writes for World (kind 10, KUDOS recordings: thumbs and claps, with World's answer), both ways in
        // order; each answer then taken as the TypeScript room took it, after the tick
        let logged: Vec<serde_json::Value> = brain_in.iter().filter(|m| m.0 == 10).filter_map(|m| serde_json::from_slice(&m.1).ok()).collect();
        let mut mine: Vec<crate::room::kudos::WorldAsk> = std::mem::take(&mut room.kudos.asks);
        // (each passed skip's `test-skip`: only recordings that log it, SAVED ones, have it)
        if !skip_log {
            mine.retain(|a| a.path != "test-skip");
        }
        asks += logged.len().max(mine.len()) as u32;
        for (k, w) in logged.iter().enumerate() {
            match mine.get(k) {
                Some(a) if a.path == w["path"].as_str().unwrap_or("") && a.body == w["body"] => {
                    asks_same += 1;
                    let ans = &w["answer"];
                    room.world_answer(a.n, if ans.is_null() { None } else { Some(ans) });
                }
                other => {
                    if first.is_none() {
                        first = Some(format!("tick {t}: a write for World differs: rs {:?} ts {w}", other.map(|a| (a.path, a.body.to_string()))));
                    }
                }
            }
        }
        if mine.len() > logged.len() && first.is_none() {
            first = Some(format!("tick {t}: the Rust room wrote to World {:?}, which the TypeScript room didn't", mine[logged.len()..].iter().map(|a| (a.path, a.body.to_string())).collect::<Vec<_>>()));
        }
        // the released ranked seats offered to the waiting line (kind 9, RANKED recordings: host.ts onOpenSeat), both ways
        let offered: Vec<serde_json::Value> = std::mem::take(&mut room.ranked.open_seats);
        if rated_log {
            let logged: Vec<serde_json::Value> = brain_in.iter().filter(|m| m.0 == 9).filter_map(|m| serde_json::from_slice(&m.1).ok()).collect();
            seats += logged.len().max(offered.len()) as u32;
            if logged == offered {
                seats_same += logged.len() as u32;
            } else if first.is_none() {
                first = Some(format!("tick {t}: the open seats differ: rs {offered:?} ts {logged:?}"));
            }
        }
        // (each person's own end and `rated` (RANKED recordings), kind 7: the Rust room said it to them too)
        for (to, x) in brain_in.iter().filter(|m| m.0 == 7).filter_map(|m| serde_json::from_slice::<serde_json::Value>(&m.1).ok()).map(|v| (v["to"].as_u64().unwrap_or(0), serde_json::from_str::<serde_json::Value>(v["m"].as_str().unwrap_or("")).unwrap_or_default())).filter(|x| x.1["t"] == "end" || x.1["t"] == "rated") {
            personal += 1;
            let mine = room.out.iter().any(|(k, m)| *k == Some(to as u8) && serde_json::from_str::<serde_json::Value>(m).ok().as_ref() == Some(&x));
            if mine {
                personal_same += 1;
            } else if first.is_none() {
                let kind = x["t"].as_str().unwrap_or("").to_string();
                let near = room.out.iter().find(|(k, m)| *k == Some(to as u8) && serde_json::from_str::<serde_json::Value>(m).ok().map_or(false, |v| v["t"] == kind.as_str()));
                let mut paths = vec![];
                if let Some((_, m)) = near {
                    value_diff("", &serde_json::from_str(m).unwrap_or_default(), &x, &mut paths);
                }
                first = Some(format!("tick {t}: ball {to}'s own {kind} message isn't the Rust room's ({})", if paths.is_empty() { "none sent".to_string() } else { paths.iter().take(6).cloned().collect::<Vec<_>>().join("; ") }));
            }
        }
        // what the room said this tick (msgs.rs), each found as the TypeScript room said it: to everyone among the
        // tap's messages, to one person among what that person's socket got (kind 7)
        let said: Vec<serde_json::Value> = texts.iter().filter_map(|x| serde_json::from_str(x).ok()).collect();
        let got: Vec<(u64, serde_json::Value)> = brain_in.iter().filter(|m| m.0 == 7).filter_map(|m| serde_json::from_slice::<serde_json::Value>(&m.1).ok()).map(|v| (v["to"].as_u64().unwrap_or(0), serde_json::from_str(v["m"].as_str().unwrap_or("")).unwrap_or_default())).collect();
        let mut said_rs: Vec<serde_json::Value> = vec![];
        let mut told_rs: Vec<(u64, serde_json::Value)> = closing.iter().map(|(pid, msg)| (*pid as u64, serde_json::json!({ "t": "error", "msg": msg }))).collect();
        for (to, m) in std::mem::take(&mut room.out) {
            let v: serde_json::Value = serde_json::from_str(&m).unwrap();
            match to {
                None => said_rs.push(v.clone()),
                Some(id) => told_rs.push((id as u64, v.clone())),
            }
            let found = match to {
                None => said.contains(&v),
                Some(id) => !one_logged || closed.contains(&id) || got.iter().any(|(k, x)| *k == id as u64 && *x == v),
            };
            msgs += 1;
            if !found && first.is_none() {
                first = Some(format!("tick {t}: the room said {m} to {}, which the TypeScript room didn't", to.map_or("everyone".into(), |i| format!("ball {i}"))));
            }
        }
        // (the other way too: each of the TypeScript room's game lines to everyone said by the Rust room, and each game
        // line or error a person's socket got; ONE_WAY=1 checks only the Rust room's)
        if std::env::var("ONE_WAY").is_err() {
            // (the emotes, egg tosses, horns, sprays, Eggball's egg events and Rally's kicks and caps among the TypeScript room's
            // events, each one of the Rust room's; and the powerups' pickups and ends, bombs, blinks and swaps)
            let mine: Vec<serde_json::Value> = room.tick_events().iter().filter_map(crate::room::event_json).filter_map(|s| serde_json::from_str(&s).ok()).collect();
            for v in said.iter().filter(|v| v["t"] == "ev").flat_map(|v| v["ev"].as_array().cloned().unwrap_or_default()).filter(|e| e["k"] == "emote" || e["k"] == "petted" || e["k"] == "eggToss" || e["k"] == "horn" || e["k"] == "spray" || e["k"] == "egg" || e["k"] == "kick" || e["k"] == "mode" || e["k"] == "gpu" || e["k"] == "pu" || e["k"] == "puEnd" || e["k"] == "bomb" || e["k"] == "blink" || e["k"] == "swapped" || e["k"] == "swapMiss" || (e["k"] == "cap" && (room.rally.puck.is_some() || room.mini.is_some()))) {
                if !mine.contains(&v) && first.is_none() {
                    first = Some(format!("tick {t}: the TypeScript room's event {v} isn't the Rust room's"));
                }
            }
            for v in said.iter().filter(|v| v["t"] == "chat" && v["system"] == true) {
                if !said_rs.contains(v) {
                    warn_line!("MISSING tick {t}: {}", v["text"]);
                    if first.is_none() {
                        first = Some(format!("tick {t}: the TypeScript room said {v} to everyone, which the Rust room didn't"));
                    }
                }
            }
            // (and each chat line or error one person's socket got: said to them, or to everyone; a mode's own, Light
            // trails' points, too)
            // (not the setup's joins, which the recording logs at its first tick; bots' chat lines too, botchat.rs)
            for (to, v) in got.iter().filter(|x| t > 0 && ((x.1["t"] == "chat" && (x.1["system"] == true || x.1["bot"] == true)) || x.1["t"] == "error" || x.1["t"] == "thumb" || x.1["t"] == "clap" || x.1["t"] == "voice" || x.1["t"] == "rtc" || x.1["t"] == "yournet" || x.1["t"] == "mode" || x.1["t"] == "run" || x.1["t"] == "watching" || (x.1["t"] == "ev" && x.1["ev"][0]["k"] == "cp"))) {
                if !said_rs.contains(v) && !told_rs.iter().any(|(k, x)| k == to && x == v) {
                    warn_line!("MISSING tick {t} to {to}: {}", if v["t"] == "error" { &v["msg"] } else { &v["text"] });
                    if first.is_none() {
                        first = Some(format!("tick {t}: the TypeScript room said {v} to ball {to}, which the Rust room didn't"));
                    }
                }
            }
        }
        // (each viewer's own events and snapshot balls, room.ts broadcastTick's per-viewer part: what the TypeScript room
        // left out for that socket, the Rust room left out too, and nothing more)
        if let Some(v) = brain_in.iter().filter(|m| m.0 == 12).filter_map(|m| serde_json::from_slice::<serde_json::Value>(&m.1).ok()).last() {
            viewers = Some(v["v"].as_array().map_or(vec![], |a| a.iter().filter_map(|x| x.as_u64().map(|x| x as u8)).collect()));
        }
        // (a page asking for snapshots at its rate: whether it got this one, as the TypeScript room decided, snaprate.rs)
        if let Some(v) = brain_in.iter().filter(|m| m.0 == 13).filter_map(|m| serde_json::from_slice::<serde_json::Value>(&m.1).ok()).last() {
            let now: Vec<u8> = v["v"].as_array().map_or(vec![], |a| a.iter().filter_map(|x| x.as_u64().map(|x| x as u8)).collect());
            // (a socket new since the last list: its wire hello again, its clock from the start)
            rates.retain(|k, _| now.contains(k));
            open = Some(now);
        }
        if let (Some(os), Some(vs)) = (open.as_ref(), viewers.as_ref()) {
            let evs = said.iter().filter(|v| v["t"] == "ev").map(|v| v["ev"].as_array().map_or(0, |a| a.len())).sum::<usize>();
            let common = stats_before || texts.iter().any(|x| x.starts_with("{\"t\":\"state\"") || x.starts_with("{\"t\":\"players\""));
            for &pid in os {
                let w = rates.entry(pid).or_insert_with(|| crate::room::snaprate::RateWire::new(every2));
                let json = common || evs > room.withheld(pid).len();
                let rs = room.snap_now(pid, w, json);
                let ts = vs.contains(&pid);
                paced += 1;
                if rs == ts {
                    paced_same += 1;
                } else if first.is_none() {
                    first = Some(format!("tick {t}: ball {pid}'s socket {} this tick's snapshot on the TypeScript room, {} here", if ts { "got" } else { "skipped" }, if rs { "got it" } else { "skipped it" }));
                }
            }
        }
        stats_before = texts.iter().any(|x| x.starts_with("{\"t\":\"stats\""));
        if let Some(vs) = viewers.as_ref() {
            let logged: Vec<serde_json::Value> = brain_in.iter().filter(|m| m.0 == 11).filter_map(|m| serde_json::from_slice(&m.1).ok()).collect();
            let key = |e: &serde_json::Value| format!("{}:{}", e["k"].as_str().unwrap_or(""), e["id"].as_u64().map_or(String::new(), |i| i.to_string()));
            for &v in vs {
                let ts = logged.iter().find(|x| x["to"].as_u64() == Some(v as u64));
                let mut ts_ev: Vec<String> = ts.map_or(vec![], |x| x["ev"].as_array().map_or(vec![], |a| a.iter().filter_map(|k| k.as_str().map(String::from)).collect()));
                let ts_balls: Vec<u64> = ts.map_or(vec![], |x| x["balls"].as_array().map_or(vec![], |a| a.iter().filter_map(|b| b.as_u64()).collect()));
                let evs = room.tick_events();
                let mut rs_ev: Vec<String> = room.withheld(v).iter().filter_map(|&n| evs.get(n)).filter_map(crate::room::event_json).filter_map(|s| serde_json::from_str::<serde_json::Value>(&s).ok()).map(|e| key(&e)).collect();
                ts_ev.sort();
                rs_ev.sort();
                views += 1;
                // (and the balls: a cloaked enemy it can't see, cloak.rs)
                let mut ts_balls = ts_balls;
                ts_balls.sort();
                let rs_balls: Vec<u64> = room.hidden_balls(v).into_iter().map(|b| b as u64).collect();
                if ts_ev == rs_ev && ts_balls == rs_balls {
                    views_same += 1;
                } else if first.is_none() {
                    first = Some(format!("tick {t}: ball {v}'s socket was not sent events {ts_ev:?} and balls {ts_balls:?} on the TypeScript room, events {rs_ev:?} and balls {rs_balls:?} here"));
                }
            }
        }
        if let Some(w) = want {
            if w == room.body {
                same += 1;
            } else if first.is_none() {
                if std::env::var("DUMP").is_ok() {
                    warn_line!("ts {}\nrs {}", hex(&w), hex(&room.body));
                }
                let i = w.iter().zip(room.body.iter()).position(|(a, b)| a != b).unwrap_or(w.len().min(room.body.len()));
                first = Some(format!("tick {t} (room tick {}): body differs at byte {i} (ball {}, field byte {}), lengths {} vs {}; ts {} rs {}", room.tick, if i >= 11 { (i - 11) / 23 } else { 0 }, if i >= 11 { (i - 11) % 23 } else { i }, w.len(), room.body.len(), hex(&w[i.saturating_sub(4)..(i + 8).min(w.len())]), hex(&room.body[i.saturating_sub(4)..(i + 8).min(room.body.len())])));
            }
        }
        if first.is_some() && std::env::var("GO_ON").is_err() {
            break;
        }
    }
    say!("{game}: {ticks} ticks compared, {same} snapshot bodies identical, {grabs} grabs, {caps} caps, {pops} pops, {boosts} boosts, {bombs} bombs, {portals} portals, {pus} powerups, {events} events found in the recording, {msgs} messages found, {states_same} of {states} states identical, {lists_same} of {lists} player lists identical, {boards_same} of {boards} scoreboards identical, {ends_same} of {ends} end and potg messages identical, {records_same} of {records} records and {personal_same} of {personal} own ends and verdicts identical, {seats_same} of {seats} open seats identical, {asks_same} of {asks} world writes identical, {views_same} of {views} views identical, {paced_same} of {paced} paced snapshots identical,{} {brain_same} brain messages identical{}, {spec_refused} spectators refused ({} bot ticks without fresh keys), score {:?}{}; Rust room step {:.4} ms mean{}", if thinks > 0 { format!(" {thinks_same} of {thinks} champion thinks identical,{replay_note}") } else { String::new() }, rs_brain.as_ref().map_or(String::new(), |c| c.summary()), room.brain.as_ref().map_or(0, |l| l.fallback), room.score, format!("{}{}", if room.bumpers.kicks > 0 { format!(", {} bumper kicks", room.bumpers.kicks) } else { String::new() }, if room.hops > 0 { format!(", {} hops", room.hops) } else { String::new() }) + &if gpus > 0 { format!(", {gpus} gravity powerup moments") } else { String::new() } + &room.grav.as_ref().map_or(String::new(), |g| { let c = g.counts; format!(", gravity: {} jumps, {} air jumps, {} sticky wall jumps, {} ticks gripping, {} rebounds stopped, {} rises cut, {} ticks gliding, {} pounds", c[0], c[1], c[2], c[3], c[4], c[5], c[6], c[7]) }) + &room.pieces.as_ref().map_or(String::new(), |p| format!(", {} spring launches, {} fan ticks, {} gravity zone ticks, {} rail ticks, {} kicks, {} loop lane ticks, {} loop boosts", p.counts[0], p.counts[1], p.counts[2], p.rail_counts[0], p.rail_counts[1], p.loop_counts[0], p.loop_counts[1])) + &if room.runs.done > 0 { format!(", {} timed runs finished", room.runs.done) } else { String::new() } + &if hinfos > 0 { format!(", {hinfos_same} of {hinfos} Hangout room infos identical") } else { String::new() } + &if hosts > 0 { format!(", {hosts_same} of {hosts} World calls identical, {ginfos_same} of {ginfos} group game settings identical") } else { String::new() } + &if sinfos > 0 { format!(", {sinfos_same} of {sinfos} sandbox room infos identical") } else { String::new() } + &room.grav.as_ref().filter(|g| g.wj_counts.iter().any(|&c| c > 0)).map_or(String::new(), |g| { let c = g.wj_counts; format!(", wall jump: {} kicks, {} ticks hung, {} ticks sliding", c[0], c[1], c[2]) }) + &if wjinfos > 0 { format!(", {wjinfos_same} of {wjinfos} room infos say wall jump as played") } else { String::new() } + &room.layers.as_ref().map_or(String::new(), |l| { let c = l.counts; format!(", layers: {} ball-ticks off the ground, {} stairs up, {} stairs down, {} portal trips to another floor", c[0], c[1], c[2], c[3]) }), step_ns as f64 / 1e6 / ticks.max(1) as f64, first.map(|f| format!("; first difference: {f}")).unwrap_or_else(|| "; no difference".into()));
}
fn staff_of(e: &mut crate::room::msgs::PlayerExt, p: &serde_json::Value) {
    e.is_mod = p["mod"] == true;
    e.admin = p["admin"] == true;
    e.staff = e.is_mod || p["staffRole"] == true;
}
fn hex(b: &[u8]) -> String {
    b.iter().map(|x| format!("{x:02x}")).collect()
}

/// `tb-rooms wirecode <game> <out>`: each recorded body coded on the one before it (wire 4 when `field`), for
/// tools/wire-check.ts to compare with the TypeScript coder's bytes
/// `tb-rooms wirecode <game> <out> [mode]`: every recorded body coded as a socket's frame would be, for
/// tools/wire-check.ts. Modes: 2 (wire 2), 4 (wire 4, the default), 4a (the age flag), 5 (wire 5), 5a (wire 5 with the
/// age flag), 6 and 6a (wire 6), 7 and 7a (wire 7), 7s (wire 7, SIDE on the body before the base). Plain modes code each body on the one before (a socket that got every frame); the age modes on the body
/// 1 + (n % 30) frames back, as acked deltas build on a base a round trip old.
pub fn wirecode(game: &str, out: &str, mode: &str) {
    let m = crate::wire::Mode { field: mode != "2", age: mode.ends_with('a'), w5: mode.starts_with('5') || mode.starts_with('6') || mode.starts_with('7'), w6: mode.starts_with('6') || mode.starts_with('7'), w7: mode.starts_with('7') };
    let g = std::fs::read(game).expect("game");
    let mut o = 0usize;
    let rd32 = |g: &[u8], o: &mut usize| { let v = u32::from_le_bytes(g[*o..*o + 4].try_into().unwrap()); *o += 4; v };
    let mut hist: Vec<Vec<u8>> = vec![];
    let mut res = vec![];
    let mut coded = vec![];
    let mut s = crate::wire::Scratch::default();
    let mut n = 0usize;
    while o < g.len() {
        let _t = rd32(&g, &mut o);
        let np = g[o] as usize;
        o += 1 + np * 5;
        let k_n = rd32(&g, &mut o) as usize;
        for _ in 0..k_n {
            let k = g[o];
            o += 1;
            let l = rd32(&g, &mut o) as usize;
            if k == 1 {
                let body = g[o..o + l].to_vec();
                let lag = if m.age { 1 + n % 30 } else { 1 };
                let base = hist.len().checked_sub(lag).map(|i| hist[i].as_slice());
                let base2 = if mode == "7s" { hist.len().checked_sub(2).map(|i| hist[i].as_slice()) } else { None };
                crate::wire::code_body_side(base, base2, &body, m, &mut coded, &mut s);
                res.extend_from_slice(&(coded.len() as u32).to_le_bytes());
                res.extend_from_slice(&coded);
                hist.push(body);
                if hist.len() > 64 {
                    hist.remove(0);
                }
                n += 1;
            }
            o += l;
        }
    }
    std::fs::write(out, res).unwrap();
}

/// where two JSON values differ (paths and the two values), for a message's difference
fn value_diff(at: &str, a: &serde_json::Value, b: &serde_json::Value, out: &mut Vec<String>) {
    use serde_json::Value;
    match (a, b) {
        (Value::Object(x), Value::Object(y)) => {
            let mut keys: Vec<&String> = x.keys().chain(y.keys()).collect();
            keys.sort();
            keys.dedup();
            for k in keys {
                value_diff(&format!("{at}.{k}"), x.get(k).unwrap_or(&Value::Null), y.get(k).unwrap_or(&Value::Null), out);
            }
        }
        (Value::Array(x), Value::Array(y)) if x.len() == y.len() => {
            for (i, (p, q)) in x.iter().zip(y).enumerate() {
                value_diff(&format!("{at}[{i}]"), p, q, out);
            }
        }
        _ if a != b => out.push(format!("{at}: rs {} ts {}", a.to_string().chars().take(200).collect::<String>(), b.to_string().chars().take(200).collect::<String>())),
        _ => {}
    }
}

enum Rec {
    Frame(Vec<u8>),
    Msg(u64, serde_json::Value),
}
fn rec_text(r: &Rec) -> String {
    match r {
        Rec::Frame(b) => format!("frame {}", hex(b)),
        Rec::Msg(t, m) => format!("tick {t} {}", m.to_string().chars().take(if std::env::var("CHAMP_DUMP").is_ok() { 4000 } else { 300 }).collect::<String>()),
    }
}
/// leagueReplay.ts's record stream, record by record
fn replay_records(b: &[u8]) -> Vec<Rec> {
    let mut out = vec![];
    let mut o = 0usize;
    let var = |o: &mut usize| -> u64 {
        let (mut v, mut m) = (0u64, 1u64);
        while *o < b.len() {
            let x = b[*o];
            *o += 1;
            v += (x & 0x7f) as u64 * m;
            if x < 0x80 {
                break;
            }
            m *= 0x80;
        }
        v
    };
    while o < b.len() {
        let k = b[o];
        let at = o;
        o += 1;
        if k == 2 {
            let t = var(&mut o);
            let l = var(&mut o) as usize;
            let s = &b[o.min(b.len())..(o + l).min(b.len())];
            o += l;
            out.push(Rec::Msg(t, serde_json::from_slice(s).unwrap_or(serde_json::Value::Null)));
        } else if k == 1 {
            var(&mut o);
            let n = b.get(o).copied().unwrap_or(0) as usize;
            o += 1;
            for _ in 0..n {
                let flags = b.get(o + 1).copied().unwrap_or(0);
                o += 3;
                for _ in 0..if flags & 128 != 0 { 6 } else { 4 } {
                    var(&mut o);
                }
            }
            out.push(Rec::Frame(b[at..o.min(b.len())].to_vec()));
        } else {
            break;
        }
    }
    out
}
/// the replay's init without where the game ran (the room's id, code, region and runsOn): not a game field
fn where_aside(m: &serde_json::Value) -> serde_json::Value {
    let mut m = m.clone();
    if m["t"] == "init" {
        if let Some(r) = m["room"].as_object_mut() {
            for k in ["id", "code", "region", "runsOn"] {
                r.remove(k);
            }
        }
    }
    m
}
/// JSON values equal as JavaScript reads them: numbers by value, objects by key whatever the order
pub fn json_same(a: &serde_json::Value, b: &serde_json::Value) -> bool {
    use serde_json::Value as V;
    match (a, b) {
        (V::Number(x), V::Number(y)) => x.as_f64() == y.as_f64(),
        (V::Array(x), V::Array(y)) => x.len() == y.len() && x.iter().zip(y.iter()).all(|(p, q)| json_same(p, q)),
        (V::Object(x), V::Object(y)) => x.len() == y.len() && x.iter().all(|(k, v)| y.get(k).map_or(false, |w| json_same(v, w))),
        _ => a == b,
    }
}
fn b64_dec(s: &str) -> Vec<u8> {
    let val = |c: u8| -> Option<u32> {
        Some(match c {
            b'A'..=b'Z' => c - b'A',
            b'a'..=b'z' => c - b'a' + 26,
            b'0'..=b'9' => c - b'0' + 52,
            b'+' => 62,
            b'/' => 63,
            _ => return None,
        } as u32)
    };
    let mut out = vec![];
    let (mut acc, mut bits) = (0u32, 0u32);
    for &c in s.as_bytes() {
        let Some(v) = val(c) else { continue };
        acc = (acc << 6) | v;
        bits += 6;
        if bits >= 8 {
            bits -= 8;
            out.push((acc >> bits) as u8);
            acc &= (1 << bits) - 1;
        }
    }
    out
}

/// (`tb-rooms wire7check`) one recorded game's bodies, as `golden` plays them, coded in wire 6 and wire 7 and read back
/// (wire.rs decode_body): a WebSocket's chain (each body on the one before; W7 with SIDE on a gravity map) and an acked
/// socket's (the base 1 + (n % 30) bodies back, AGE, no SIDE)
#[derive(Default)]
pub struct W7Acc {
    hist: Vec<std::rc::Rc<Vec<u8>>>,
    prev2: Option<std::rc::Rc<Vec<u8>>>,
    s: crate::wire::Scratch,
    coded: Vec<u8>,
    side_map: bool,
    pub n: u64,
    pub diff6: u64,
    pub diff7: u64,
    pub diff_age: u64,
    pub sides: u64,
    pub bytes6: u64,
    pub bytes7: u64,
    pub ns6: u64,
    pub ns7: u64,
    dump: Option<Vec<u8>>,
    /// (--dump) the W7 chain's coded bodies, u32 length and bytes each: scripts/wire7-test.ts compares its own with them
    dump7: Vec<u8>,
}
thread_local! {
    pub static W7: std::cell::RefCell<Option<W7Acc>> = const { std::cell::RefCell::new(None) };
}
impl W7Acc {
    pub fn body(&mut self, body: &[u8], side_map: bool) {
        use crate::wire::{code_body_side, decode_body, Mode};
        self.side_map = side_map;
        let cur = std::rc::Rc::new(body.to_vec());
        let prev = self.hist.last().cloned();
        let (m6, m7) = (Mode { field: true, age: false, w5: true, w6: true, w7: false }, Mode { field: true, age: false, w5: true, w6: true, w7: true });
        let mut s = std::mem::take(&mut self.s);
        let mut c = std::mem::take(&mut self.coded);
        let t0 = std::time::Instant::now();
        code_body_side(prev.as_deref().map(|v| v.as_slice()), None, body, m6, &mut c, &mut s);
        self.ns6 += t0.elapsed().as_nanos() as u64;
        self.bytes6 += c.len() as u64;
        if decode_body(prev.as_deref().map(|v| v.as_slice()), None, &c, &mut s).as_deref() != Some(body) {
            self.diff6 += 1;
        }
        let p2 = if side_map { self.prev2.as_deref().map(|v| v.as_slice()) } else { None };
        let t0 = std::time::Instant::now();
        code_body_side(prev.as_deref().map(|v| v.as_slice()), p2, body, m7, &mut c, &mut s);
        self.ns7 += t0.elapsed().as_nanos() as u64;
        self.bytes7 += c.len() as u64;
        if c[0] & 32 != 0 && c[0] & 8 != 0 && c[3] & 1 != 0 {
            self.sides += 1;
        }
        if decode_body(prev.as_deref().map(|v| v.as_slice()), p2, &c, &mut s).as_deref() != Some(body) {
            self.diff7 += 1;
        }
        if self.dump.is_some() {
            self.dump7.extend_from_slice(&(c.len() as u32).to_le_bytes());
            self.dump7.extend_from_slice(&c);
        }
        self.prev2 = if c[0] & 1 != 0 { None } else { prev };
        // (acked: AGE on an older base)
        let lag = 1 + (self.n as usize % 30);
        let base = self.hist.len().checked_sub(lag).map(|i| self.hist[i].clone());
        code_body_side(base.as_deref().map(|v| v.as_slice()), None, body, Mode { age: true, ..m7 }, &mut c, &mut s);
        if decode_body(base.as_deref().map(|v| v.as_slice()), None, &c, &mut s).as_deref() != Some(body) {
            self.diff_age += 1;
        }
        if let Some(d) = self.dump.as_mut() {
            d.extend_from_slice(&(body.len() as u32).to_le_bytes());
            d.extend_from_slice(body);
        }
        self.s = s;
        self.coded = c;
        self.hist.push(cur);
        if self.hist.len() > 31 {
            self.hist.remove(0);
        }
        self.n += 1;
    }
}
/// `tb-rooms wire7check [--dump <dir>] <game.inp | x.bodies>...`: every body of each recorded game (or of a .bodies
/// file: a byte, 1 on a side-view map, then u32 length and body each), wire 6 and wire 7 read back to the same bytes
/// (W7Acc); one line a game, then the totals. `--dump`: each game's bodies to <dir>/<name>.bodies and its W7 chain's
/// coded bodies to <dir>/<name>.w7, for scripts/wire7-test.ts WIRE7_GAMES. Exit 1 on any difference.
pub fn wire7check(args: &[String]) {
    let (mut dump, mut inps) = (None, vec![]);
    let mut i = 0;
    while i < args.len() {
        if args[i] == "--dump" {
            dump = args.get(i + 1).cloned();
            i += 2;
        } else {
            inps.push(args[i].clone());
            i += 1;
        }
    }
    let mut tot = [0u64; 10];
    let mut bad = 0;
    for inp in &inps {
        W7.with(|w| *w.borrow_mut() = Some(W7Acc { dump: dump.as_ref().map(|_| vec![]), ..Default::default() }));
        if inp.ends_with(".bodies") {
            let g = std::fs::read(inp).expect("bodies");
            let mut o = 1;
            while o + 4 <= g.len() {
                let l = u32::from_le_bytes(g[o..o + 4].try_into().unwrap()) as usize;
                W7.with(|w| w.borrow_mut().as_mut().unwrap().body(&g[o + 4..o + 4 + l], g[0] == 1));
                o += 4 + l;
            }
        } else {
            let _ = crate::goldens::golden_of(inp, false);
        }
        let a = W7.with(|w| w.borrow_mut().take()).unwrap();
        let name = inp.trim_end_matches(".inp").trim_end_matches(".bodies").rsplit('/').take(2).collect::<Vec<_>>().into_iter().rev().collect::<Vec<_>>().join("__");
        if let (Some(dir), Some(d)) = (dump.as_ref(), a.dump.as_ref()) {
            let mut f = vec![a.side_map as u8];
            f.extend_from_slice(d);
            std::fs::write(format!("{dir}/{name}.bodies"), f).expect("dump");
            std::fs::write(format!("{dir}/{name}.w7"), &a.dump7).expect("dump");
        }
        let ok = a.diff6 == 0 && a.diff7 == 0 && a.diff_age == 0;
        bad += !ok as u32;
        println!("{} {name}: {} bodies{}, differences W6 {} W7 {} W7 acked {}; {} SIDE; coded {} -> {} B", if ok { "ok  " } else { "FAIL" }, a.n, if a.side_map { " (side view)" } else { "" }, a.diff6, a.diff7, a.diff_age, a.sides, a.bytes6, a.bytes7);
        for (k, v) in [a.n, a.diff6, a.diff7, a.diff_age, a.sides, a.bytes6, a.bytes7, a.ns6, a.ns7, a.side_map as u64].into_iter().enumerate() {
            tot[k] += v;
        }
    }
    println!("wire7check: {} games ({} side view), {} bodies, differences W6 {} W7 {} W7 acked {}, {} SIDE frames; coded bytes {} -> {} ({:+.1}%); coding {:.2} -> {:.2} us a body ({}, {}); {}", inps.len(), tot[9], tot[0], tot[1], tot[2], tot[3], tot[4], tot[5], tot[6], 100.0 * (tot[6] as f64 - tot[5] as f64) / tot[5].max(1) as f64, tot[7] as f64 / 1e3 / tot[0].max(1) as f64, tot[8] as f64 / 1e3 / tot[0].max(1) as f64, std::env::consts::ARCH, if cfg!(debug_assertions) { "debug" } else { "release" }, if bad == 0 { "all identical" } else { "DIFFERENCES" });
    if bad > 0 {
        std::process::exit(1);
    }
}
