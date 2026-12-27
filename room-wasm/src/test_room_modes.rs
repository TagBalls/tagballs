use crate::room::*;
use serde_json::{json, Value};

pub fn act(bd: &mut crate::Boundary, v: &Value) -> Option<Value> {
    let room = &mut bd.room;
    let ball = |room: &Room, k: &str| v[k].as_u64().filter(|&id| id < 256).and_then(|id| room.index_of(id as u8));
    let no = |why: &str| Some(json!({ "ok": false, "why": why }));
    let yes = || Some(json!({ "ok": true }));
    match v["a"].as_str()? {
        // ---- mini-games (mini.rs) ----
        // (`room.mode` on a TypeScript room: its points, outs, HUD, data, rank(), winner(), speedScale(p), hold(p), and
        // the game's own state, `mode.d` and the rest, as the Debug of Mini)
        "mini" => {
            let Some(m) = room.mini.as_ref() else { return no("no mini-game") };
            let mut speed = serde_json::Map::new();
            let mut hold = serde_json::Map::new();
            let mut in_round = serde_json::Map::new();
            for (i, p) in room.players.iter().enumerate() {
                if p.alive && p.h >= 0 {
                    if let Some(s) = room.mini_speed_scale(i) {
                        speed.insert(p.id.to_string(), json!(s));
                    }
                }
                hold.insert(p.id.to_string(), json!(room.mini_hold(i)));
                in_round.insert(p.id.to_string(), json!(room.mini_in_round(p.id)));
            }
            Some(json!({
                "ok": true,
                "id": m.id(),
                "on": m.on,
                "teams": m.teams,
                "pts": m.pts_list().iter().map(|(id, n)| (id.to_string(), json!(n))).collect::<serde_json::Map<String, Value>>(),
                "out": m.outs,
                "hud": m.hud,
                "mine": m.mine.as_ref().map(|v| v.iter().map(|(id, s)| (id.to_string(), json!(s))).collect::<serde_json::Map<String, Value>>()),
                "data": m.data,
                "state": room.mini_state(),
                "rank": room.mini_rank(),
                "winner": room.mini_winner(),
                "speed": speed,
                "hold": hold,
                "inRound": in_round,
                "debug": format!("{:?}", m),
            }))
        }
        // (a TypeScript test's write of the game: `pts` {id: n} (pts.set), `game` {field: value} by the TypeScript
        // names for the games that have writes (Hot potato, Red light, Musical chairs, Survival waves, Simon says,
        // Joust's and Gun game's born, Dodgeball's hp and safe, Boostball's lastTouch, holdUntil and kickoff, Volleyball's wait, serve and pause, Bowling's sheet and place(lane), Dungeon's and Boss fight's foes, heroes, lives,
        // cleared, loot and shots, Heavyweights' rise))
        "miniSet" => {
            if room.mini.is_none() {
                return no("no mini-game");
            }
            if let Some(o) = v["pts"].as_object() {
                for (id, n) in o {
                    let (Ok(id), Some(n)) = (id.parse::<u8>(), n.as_i64()) else { return no("pts: {id: n}") };
                    room.mini.as_mut().unwrap().set_pts(id, n);
                }
            }
            let g = &v["game"];
            if !g.is_null() {
                let r = dodge_set(room, g).or_else(|| mini2::test_set::set(room, g)).or_else(|| mini3::test_set::set(room, g)).or_else(|| mini4::test_set::set(room, g)).or_else(|| mini5::test_set::set(room, g)).or_else(|| mini8::test_set::set(room, g)).or_else(|| boostball::test_set::set(room, g)).or_else(|| volley::test_set::set(room, g)).or_else(|| dungeon::test_set::set(room, g)).or_else(|| hw::test_set::set(room, g));
                match r {
                    None => return no("no writes for this game"),
                    Some(false) => return no("a field's value isn't one the game has"),
                    Some(true) => {}
                }
            }
            yes()
        }
        // (Room.touch(a, b): two balls meet, the room's own touch rules (a mini-game's, the egg's, tags))
        "touch" => {
            let (Some(i), Some(k)) = (ball(room, "p"), ball(room, "q")) else { return no("no such ball") };
            let (a, b) = (room.players[i].id, room.players[k].id);
            room.touch(a, b);
            yes()
        }
        // ---- Party (party.rs) ----
        "party" => Some(party::test_party::read(room)),
        // (World's answer to the party's pool ask, partyMaps.ts: {maps: [{id, game}]}; null: none)
        "partyPool" => {
            room.party.pool_answer(if v["pool"].is_null() { None } else { Some(&v["pool"]) });
            yes()
        }
        "partySet" => {
            party::test_party::set(room, v);
            yes()
        }
        // ---- the big ball: Rally's (rally.rs), Hockey's puck (hockey.rs), Boostball's (boostball.rs); PUCK_ID ----
        // (TS-OFF 4b, lead: each player's Rally kick clocks, Player.kickAt / kickTap / kickChg)
        "rallyKicks" => Some(json!({ "ok": true, "kicks": rally::test_set::kicks(&room.rally) })),
        "puck" => {
            let Some((h, kind)) = puck(room) else { return no("no big ball") };
            let b = room.sim.body(h);
            let toucher = (kind == "rally").then(|| rally::test_set::toucher(&room.rally));
            // (its mass as Box2D has it; its radius as made; Boostball's height: z, vz, sf, bbAirOf)
            let mut m = [0f32; 4];
            unsafe { crate::tb2::tb_body_mass(h, m.as_mut_ptr()) };
            let radius = match kind {
                "rally" => Some(rally::test_set::radius_now(&room.rally)),
                "boostball" => Some(boostball::test_set::radius()),
                _ => None,
            };
            let air = match room.mini.as_ref().map(|m| &m.game) {
                Some(mini::Game::Bb(d)) => Some(d.air),
                _ => None,
            };
            Some(json!({ "ok": true, "id": if kind == "volley" { egg::EGG_ID } else { rally::PUCK_ID }, "kind": kind, "x": b.px, "y": b.py, "vx": b.vx, "vy": b.vy, "w": b.w, "angle": b.angle, "active": b.active, "toucher": toucher, "mass": m[0], "radius": radius, "z": air.map(|a| a.0), "vz": air.map(|a| a.1), "sf": air.map(|a| a.2) }))
        }
        // (puck.setTransform and setLinearVelocity)
        "puckPlace" => {
            let Some((h, _)) = puck(room) else { return no("no big ball") };
            let (x, y) = (v["x"].as_f64()?, v["y"].as_f64()?);
            room.sim.set_transform(h, x, y, 0.0);
            room.sim.set_velocity(h, v["vx"].as_f64().unwrap_or(0.0), v["vy"].as_f64().unwrap_or(0.0));
            room.sim.set_angular_velocity(h, 0.0);
            // (`air: {z, vz}`: Boostball's ball at that height and climb, bbAirOf)
            if !v["air"].is_null() {
                let Some(mini::Game::Bb(d)) = room.mini.as_mut().map(|m| &mut m.game) else { return no("no ball in the air here (Boostball's)") };
                if let Some(z) = v["air"]["z"].as_f64() {
                    d.air.0 = z;
                }
                if let Some(vz) = v["air"]["vz"].as_f64() {
                    d.air.1 = vz;
                }
            }
            yes()
        }
        // ---- the map's props: crates, glass, pins, stones (contraptions.rs CtWorld.list) ----
        "props" => {
            let Some(cw) = room.ct.as_ref() else { return Some(json!({ "ok": true, "props": [] })) };
            let t = room.tick as f64;
            let pose = |h: i32| {
                let b = room.sim.body(h);
                json!({ "x": b.px, "y": b.py, "angle": b.angle, "vx": b.vx, "vy": b.vy, "w": b.w, "active": b.active })
            };
            let list: Vec<Value> = cw.list.iter().enumerate().map(|(k, l)| {
                let b = (l.body >= 0).then(|| room.sim.body(l.body));
                // (its sync slot, the props block's j: the first slot of this prop, a launcher's cannonballs after it)
                let slot = cw.slots.iter().position(|s| s.li == k);
                let motor = matches!(l.fam, contraptions::ctread::Fam::Motor).then(|| cw.motor_deg(k, t, 0));
                let drop = matches!(l.fam, contraptions::ctread::Fam::Drop).then(|| json!({ "phase": l.drop.0, "at": l.drop.1 }));
                let shots: Vec<Value> = l.shots.iter().zip(&l.shot_at).map(|(&h, &at)| { let mut v = pose(h); v["at"] = json!(at); v }).collect();
                let planks: Vec<Value> = l.planks.iter().map(|&h| pose(h)).collect();
                json!({ "k": k, "i": l.i, "kind": l.kind, "fam": format!("{:?}", l.fam), "slot": slot, "body": l.body, "x": b.map(|b| b.px), "y": b.map(|b| b.py), "angle": b.map(|b| b.angle), "vx": b.map(|b| b.vx), "vy": b.map(|b| b.vy), "w": b.map(|b| b.w), "active": b.map(|b| b.active), "hx": l.hx, "hy": l.hy, "ha": l.ha, "l": l.l, "until": l.until, "on": l.on, "mass": l.mass, "deg": motor, "drop": drop, "shots": shots, "planks": planks })
            }).collect();
            Some(json!({ "ok": true, "props": list }))
        }
        // (a prop's body.setTransform / setLinearVelocity, by its place k in the list)
        "propPlace" => {
            let k = v["k"].as_u64()? as usize;
            let Some(h) = room.ct.as_ref().and_then(|cw| cw.list.get(k)).map(|l| l.body).filter(|&h| h >= 0) else { return no("no such prop") };
            room.sim.set_transform(h, v["x"].as_f64()?, v["y"].as_f64()?, v["angle"].as_f64().unwrap_or(0.0));
            room.sim.set_velocity(h, v["vx"].as_f64().unwrap_or(0.0), v["vy"].as_f64().unwrap_or(0.0));
            room.sim.set_angular_velocity(h, 0.0);
            yes()
        }
        // (a prop's `until` (glass broken till then; -1 broken for good) and body.setActive, as a TypeScript test set them;
        // and its body's pose and speeds, each only if given: x, y (setTransform, with angle or its own), angle alone,
        // vx, vy (setLinearVelocity, a missing one kept), w (setAngularVelocity))
        "propSet" => {
            let k = v["k"].as_u64()? as usize;
            let Some(l) = room.ct.as_mut().and_then(|cw| cw.list.get_mut(k)) else { return no("no such prop") };
            if let Some(u) = v["until"].as_i64() {
                l.until = u;
            }
            let h = l.body;
            let pose = ["x", "y", "angle", "vx", "vy", "w"].iter().any(|f| v[*f].is_number());
            if pose && h < 0 {
                return no("this prop has no body");
            }
            if let (Some(on), true) = (v["active"].as_bool(), h >= 0) {
                room.sim.set_active(h, on);
            }
            if h >= 0 {
                let b = room.sim.body(h);
                let (px, py, pa, pvx, pvy) = (b.px, b.py, b.angle, b.vx, b.vy);
                if v["x"].is_number() || v["y"].is_number() || v["angle"].is_number() {
                    room.sim.set_transform(h, v["x"].as_f64().unwrap_or(px), v["y"].as_f64().unwrap_or(py), v["angle"].as_f64().unwrap_or(pa));
                }
                if v["vx"].is_number() || v["vy"].is_number() {
                    room.sim.set_velocity(h, v["vx"].as_f64().unwrap_or(pvx), v["vy"].as_f64().unwrap_or(pvy));
                }
                if let Some(w) = v["w"].as_f64() {
                    room.sim.set_angular_velocity(h, w);
                }
            }
            yes()
        }
        // ---- a ball's item (items.rs ItemSt: items.ts itemOf / setItem) ----
        "item" => {
            let Some(i) = ball(room, "id") else { return no("no such ball") };
            let s = &room.players[i].pw.item;
            Some(json!({ "ok": true, "k": s.k, "n": s.n, "m": s.m, "key": s.key, "cd": s.cd }))
        }
        "setItem" => {
            let Some(i) = ball(room, "id") else { return no("no such ball") };
            let s = &mut room.players[i].pw.item;
            for (f, x) in [("k", &mut s.k), ("n", &mut s.n), ("m", &mut s.m), ("cd", &mut s.cd)] {
                if let Some(n) = v[f].as_u64() {
                    *x = n as u32;
                }
            }
            if let Some(b) = v["key"].as_bool() {
                s.key = b;
            }
            yes()
        }
        // ---- the egg (egg.rs; EGG_ID in snapshots) ----
        "egg" => {
            let Some(e) = room.eggs.egg.as_ref() else { return no("no egg") };
            let b = (e.h >= 0).then(|| room.sim.body(e.h));
            Some(json!({ "ok": true, "id": egg::EGG_ID, "state": room.egg_state(), "x": b.map(|b| b.px), "y": b.map(|b| b.py), "vx": b.map(|b| b.vx), "vy": b.map(|b| b.vy), "active": b.map(|b| b.active) }))
        }
        // (room.egg.body.setTransform / setLinearVelocity)
        "eggPlace" => {
            let Some(h) = room.eggs.egg.as_ref().map(|e| e.h).filter(|&h| h >= 0) else { return no("no egg") };
            room.sim.set_transform(h, v["x"].as_f64()?, v["y"].as_f64()?, 0.0);
            room.sim.set_velocity(h, v["vx"].as_f64().unwrap_or(0.0), v["vy"].as_f64().unwrap_or(0.0));
            room.sim.set_angular_velocity(h, 0.0);
            yes()
        }
        // (room.egg.give(p, how): the room's own give)
        "giveEgg" => {
            let Some(i) = ball(room, "id") else { return no("no such ball") };
            let by = v["by"].as_u64().map(|x| x as u8);
            Some(json!({ "ok": egg::test_set::give(room, i, v["how"].as_str().unwrap_or("catch"), by) }))
        }
        // ---- reads of other mode state ----
        // (a ball's checkpoints, cps.rs: its own list (Player.checkpoints) and the two teams' lists (MapDef.checkpoints
        // 'team'), as the room holds them)
        "checkpoints" => {
            let Some(i) = ball(room, "id") else { return no("no such ball") };
            Some(json!({ "ok": true, "own": room.players[i].gj.cps, "teams": room.cps.lists }))
        }
        // (the mines down, moves.rs: Room.mines)
        "mines" => Some(json!({
            "ok": true,
            "mines": room.pz.mines.iter().map(|m| json!({ "n": m.n, "id": m.id, "team": m.team, "x": m.x, "y": m.y, "arm": m.arm, "die": m.die, "l": m.l })).collect::<Vec<_>>(),
        })),
        // (the orbs: each powerup feature's state, what clients and bots are told of it (Room.featWire: a Mystery game's
        // orb that's up is PU_HIDDEN), so orbKind is the kind told or null; the room's puKinds and whether it's Mystery)
        "orbs" => Some(json!({
            "ok": true,
            "mystery": room.pz.mystery,
            "puKinds": room.pu_kinds.iter().map(|&k| POWERUPS[k]).collect::<Vec<_>>(),
            "orbs": room.feats.iter().enumerate().filter(|(_, f)| matches!(f.kind, FeatKind::Powerup)).map(|(i, f)| {
                let w = room.feat_wire(i, f.s);
                json!({ "i": i, "s": f.s, "u": f.u, "wire": w, "kind": (w >= 1 && (w as usize) <= POWERUPS.len()).then(|| POWERUPS[w as usize - 1]), "gives": (f.s >= 1).then(|| POWERUPS[room.orb_gives(i)]) })
            }).collect::<Vec<_>>(),
        })),
        // (Light trails, trails.rs: its state as the room tells it, and the whole Trails by its Debug: each ball's points
        // (x, y as f32, t, brk), still, round, start ...; trailsSet: points, the round's start)
        "trails" => {
            let Some(t) = room.trails.as_ref() else { return no("no Light trails game") };
            Some(json!({ "ok": true, "state": room.trails_state(), "debug": format!("{:?}", t) }))
        }
        "trailsSet" => Some(json!({ "ok": trails::test_set::set(room, v) })),
        // (Volleyball's ball, volley.rs: body.setTransform / setLinearVelocity; its own fields by miniSet)
        "volleyPlace" => {
            let Some(h) = (match room.mini.as_ref().map(|m| &m.game) {
                Some(mini::Game::Volley(d)) if d.h >= 0 => Some(d.h),
                _ => None,
            }) else { return no("no Volleyball ball") };
            room.sim.set_transform(h, v["x"].as_f64()?, v["y"].as_f64()?, 0.0);
            room.sim.set_velocity(h, v["vx"].as_f64().unwrap_or(0.0), v["vy"].as_f64().unwrap_or(0.0));
            room.sim.set_angular_velocity(h, 0.0);
            yes()
        }
        // (the egg's state a TypeScript test wrote: room.egg.state.thrower / thrownAt)
        "eggSet" => {
            let Some(e) = room.eggs.egg.as_mut() else { return no("no egg") };
            if let Some(x) = v["thrower"].as_u64() {
                e.st.thrower = x as u8;
            }
            if let Some(x) = v["thrownAt"].as_i64() {
                e.st.thrown_at = x;
            }
            yes()
        }
        // (World's call on a group's custom game, gameRoom.ts /__internal/group-*: group-map, group-queue,
        // group-settings, group-cohosts, playtest-map; its answer, null: refused)
        "groupCall" => {
            let ans = room.host_call(v["what"].as_str()?, &v["body"]);
            // (and the settings a group's calls change with the map queue, as info()'s settings show them: group_view)
            Some(json!({ "ok": ans.is_some(), "answer": ans, "view": room.group_view(None) }))
        }
        // ---- more modes' and room kinds' state (part 3) ----
        // (Knockout, knock.rs: its state as the room tells it, the winner, the whole Knock by its Debug)
        "knock" => {
            let Some(k) = room.knock.as_ref() else { return no("no Knockout game") };
            Some(json!({ "ok": true, "state": room.knock_state(), "winner": room.knock_winner(), "debug": format!("{:?}", k) }))
        }
        // (`mode.wins[id] = n`, the round)
        "knockSet" => Some(json!({ "ok": knock::test_set::set(room, v) })),
        // (mode.timeUp(): the room's own)
        "knockTimeUp" => Some(json!({ "ok": room.knock_time_up() })),
        // (the For fun card, nextgame.rs: drawn at all, this vote's card, a fun game on, the vote's options, rankedRoom)
        "fun" => Some(json!({ "ok": true, "funOn": room.next.fun_on, "funVote": room.next.fun_vote, "funPlaying": room.next.fun_playing, "options": room.next.options, "rankedRoom": room.next.ranked_room })),
        // (a TypeScript test's writes: voteOptions, funVote, funPlaying; funOn)
        "funSet" => {
            if let Some(a) = v["options"].as_array() {
                room.next.options = a.iter().filter_map(|x| x.as_str().map(String::from)).collect();
            }
            if let Some(f) = v["funVote"].as_str() {
                room.next.fun_vote = f.to_string();
            }
            if let Some(b) = v["funPlaying"].as_bool() {
                room.next.fun_playing = b;
            }
            if let Some(b) = v["funOn"].as_bool() {
                room.next.fun_on = b;
            }
            yes()
        }
        // (the map script's keeper: the VM's clock, dead, globals; errors, rows, messages, view)
        "script" => Some(scriptroom::test_set::read(room)),
        // (room.sbTrack.recordOf(id), mid-game)
        "showboat" => {
            let Some(i) = ball(room, "id") else { return no("no such ball") };
            Some(records::test_set::showboat(room, room.players[i].id))
        }
        // (Room.applyAsHost(settings): a group's settings for its private game)
        "applyAsHost" => {
            room.apply_as_host(&v["settings"]);
            yes()
        }
        // (SandboxRoom.start: the room becomes a sandbox)
        "sandboxStart" => {
            room.sandbox_start();
            yes()
        }
        "sandbox" => {
            let Some(s) = room.sandbox.as_ref() else { return no("not a sandbox") };
            let safe: Vec<u8> = (0..room.players.len()).filter(|&i| room.sandbox_safe(i)).map(|i| room.players[i].id).collect();
            Some(json!({ "ok": true, "view": room.sandbox_view(), "safe": safe, "debug": format!("{:?}", s) }))
        }
        // (Eggball's goal for a scorer, the room's own: points and the win check; addPoint has no scorer-free path in
        // the Rust room)
        "eggGoal" => {
            let Some(i) = ball(room, "id") else { return no("no such ball") };
            Some(json!({ "ok": egg::test_set::goal(room, i, v["points"].as_u64().unwrap_or(1) as u32) }))
        }
        "staffSettings" => {
            let Some(i) = ball(room, "id") else { return no("no such ball") };
            room.staff_settings(i, &v["settings"]);
            yes()
        }
        // ---- Dungeon and Boss fight (dungeon.rs) ----
        // (`room.mode` as dungeon-test read it: foes with their bodies (ids FOE_ID0 200 and up), heroes, shots, loot,
        // waves, rocks, the lava and its top now, cur, cleared, lives, phase, the end, spawnAt by ball)
        "dungeon" => Some(dungeon::test_set::read(room)),
        // (the mode's own hurt(p, n, safe, cause), hitFoe(f, n, by, push, knock), giveXp(p, h, n), enter(i), by `do`)
        "dgAct" => Some(dungeon::test_set::act(room, v)),
        // ---- Heavyweights (hw.rs) ----
        // (mode.newRound(hold): the mode's own; hold HW.hold when not given)
        "hwNewRound" => Some(json!({ "ok": hw::test_set::new_round(room, v["hold"].as_u64().map(|h| h as u32)) })),
        // ---- the map's mars balls (mars.rs: room.mars, MARS_ID0 252 up) and Reach the goal (goal.rs) ----
        // (each mars ball's body: place, speed, spin, mass as Box2D has it, its circle's radius; where it starts)
        "mars" => Some(json!({
            "ok": true,
            "mars": room.mars.iter().enumerate().map(|(k, m)| {
                let b = room.sim.body(m.h);
                let mut ms = [0f32; 4];
                unsafe { crate::tb2::tb_body_mass(m.h, ms.as_mut_ptr()) };
                let radius = room.sim.shapes.iter().flatten().find(|s| s.body == m.h).map(|s| s.radius);
                json!({ "k": k, "id": crate::mars::MARS_ID0 as usize + k, "x": b.px, "y": b.py, "vx": b.vx, "vy": b.vy, "w": b.w, "active": b.active, "mass": ms[0], "radius": radius, "start": [m.x, m.y] })
            }).collect::<Vec<_>>(),
        })),
        // (room.mars[k].setTransform / setLinearVelocity)
        "marsPlace" => {
            let k = v["k"].as_u64()? as usize;
            let Some(h) = room.mars.get(k).map(|m| m.h) else { return no("no such mars ball") };
            room.sim.set_transform(h, v["x"].as_f64()?, v["y"].as_f64()?, 0.0);
            room.sim.set_velocity(h, v["vx"].as_f64().unwrap_or(0.0), v["vy"].as_f64().unwrap_or(0.0));
            yes()
        }
        // (`room.mode` of a Reach the goal game: state(), result(), winner(), the whole Goal by its Debug)
        "goal" => {
            let Some(g) = room.goal.as_ref() else { return no("no Reach the goal game") };
            Some(json!({ "ok": true, "state": room.goal_state(), "result": room.goal_result(), "winner": room.goal_winner(), "debug": format!("{:?}", g) }))
        }
        _ => None,
    }
}

/// Dodgeball's lives and safe ticks by ball (`mode.hp.set(id, n)`; dodge.rs has them pub(crate), so no hook)
fn dodge_set(room: &mut Room, v: &Value) -> Option<bool> {
    let Some(mini::Game::Dodge(d)) = room.mini.as_mut().map(|m| &mut m.game) else { return None };
    for (k, key) in [(0, "hp"), (1, "safe")] {
        let Some(o) = v[key].as_object() else { continue };
        for (id, n) in o {
            let (Ok(id), Some(n)) = (id.parse::<u8>(), n.as_u64()) else { return Some(false) };
            mini::set(if k == 0 { &mut d.hp } else { &mut d.safe }, id, n as u32);
        }
    }
    Some(true)
}

/// the big ball on the field: Rally's, Hockey's puck, Boostball's, Volleyball's (EGG_ID in snapshots)
fn puck(room: &Room) -> Option<(i32, &'static str)> {
    if let Some(p) = room.rally.puck.as_ref() {
        return Some((p.h, "rally"));
    }
    if let Some(h) = room.hockey_puck() {
        return Some((h, "hockey"));
    }
    match room.mini.as_ref().map(|m| &m.game) {
        Some(mini::Game::Bb(d)) if d.h >= 0 => Some((d.h, "boostball")),
        Some(mini::Game::Volley(d)) if d.h >= 0 => Some((d.h, "volley")),
        _ => None,
    }
}
