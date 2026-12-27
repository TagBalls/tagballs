//! Test acts on the Rust room: what a test does to a room between
//! steps where a TypeScript room's test called the room's own methods or set its fields: a powerup given, a bot's keys
//! set, a ball placed, popped or back on the field, a flag sent home, a feature's state, a team, the phase; and what it
//! reads that room_peek and room_save don't carry (a ball's timers, the features with their kinds, the flags, the
//! tick's events). Each act calls the room's own method for it (give_powerup_for, pop, set_feat, respawn_now, set_team,
//! start_countdown), never a copy of a rule.
//!
//! Only in the test build of the module: `node scripts/room-wasm.mjs ensure-test` builds src/server/room_rs_test.wasm
//! with `--cfg tb_test_acts`, which declares this file (the last lines of server-rs/src/room.rs) and the driven bot's
//! line in the bots' keys (room.rs, the brain's keys). tb-rooms and the shipped module (room_rs.wasm) never set that
//! cfg, so neither has a byte of it.
//!
//! The call: `room_test()`, JSON `{a, ...}` in the buffer (room_buf), the answer's JSON at room_out (its length; 0 a bad
//! call). Balls by id. Every answer has `ok`.
use super::*;
use serde_json::{json, Value};

#[path = "test_room_modes.rs"]
mod modes;

static mut TAP: Option<Vec<Value>> = None;
/// (room-wasm lib.rs brain_send, at the end of the line that takes the step's messages) a tap keeps them
pub fn tap(outs: &[crate::brain::Out]) {
    let Some(t) = (unsafe { TAP.as_mut() }) else { return };
    for o in outs {
        t.push(match o {
            crate::brain::Out::Text(s) => serde_json::from_str::<Value>(s).unwrap_or_else(|_| Value::String(s.clone())),
            crate::brain::Out::Bin(b) => json!({ "bin": b64_encode(b) }),
        });
    }
}

static mut SPARED: Option<bool> = None;
/// (idle.rs afk_spared, its first statement in the test build) the test's answer in place of the room's
pub fn spared() -> Option<bool> {
    unsafe { SPARED }
}

/// the bots a test drives: (id, keys) in place of the brain's
static mut DRIVE: Vec<(u8, u32, Option<u32>)> = Vec::new();
/// a control's planted change (TB_TEST_PLANT, scripts/lib/testRoom.ts): a rule site edited for a control build reads
/// `planted(n)`, so one build carries every plant and each test run switches on one; 0 none. No rule reads it in this
/// file or in any committed source: a plant is an uncommitted edit, its diff kept with the control's record.
static mut PLANT: u32 = 0;
/// what the room would have sent World since the last read (room-wasm room_step drops it: World isn't in a page), kept
/// for a test that switched World on (set world): each ask `{n, path, body}`, a record's write `{rec, body}`
static mut WORLD: Vec<Value> = Vec::new();

/// (room-wasm room_step, before it drops what was meant for World) a test with World on keeps it
pub fn world_keep(room: &Room) {
    if !room.kudos.on {
        return;
    }
    let w = unsafe { &mut WORLD };
    for a in &room.kudos.asks {
        w.push(json!({ "n": a.n, "path": a.path, "body": a.body }));
    }
    if let Some((n, body)) = &room.rec.out {
        w.push(json!({ "rec": n, "body": serde_json::from_str::<Value>(body).unwrap_or_else(|_| Value::String(body.clone())) }));
    }
}
pub fn planted(n: u32) -> bool {
    unsafe { PLANT == n && n != 0 }
}

/// (room.rs, the bots' keys from the brain) a driven bot's keys are the test's; a held end screen keeps them 0
pub fn drive(p: &mut Player, held: bool) {
    if held {
        return;
    }
    if let Some(&(_, k, _)) = unsafe { DRIVE.iter().find(|d| d.0 == p.id) } {
        p.keys = k;
    }
}
pub fn drive_aim(p: &mut Player) {
    if let Some(&(_, _, Some(a))) = unsafe { DRIVE.iter().find(|d| d.0 == p.id) } {
        p.pw.aim = a;
    }
}

/// (v4) a bot's mind in this instance's brain, as a TypeScript test read a Bot: its job (botTeam.ts Assignment: job,
/// slot, the button it holds, the enemy it marks), its role, the cell its route heads for, where it waits; null fields
/// when the brain has no such bot (the page's channel, or not out yet)
fn bot(bd: &mut crate::Boundary, v: &Value) -> Option<Value> {
    let id = v["id"].as_u64().filter(|&id| id < 256)? as u8;
    bd.room.index_of(id).filter(|&i| bd.room.players[i].bot.is_some())?;
    let Some((_, b)) = bd.brain.as_ref().and_then(|w| w.bots.iter().find(|(x, _)| *x == id)) else {
        return Some(json!({ "ok": false, "why": "not in this instance's brain" }));
    };
    let job = b.job.map(|a| json!({ "job": format!("{:?}", a.job).to_lowercase(), "slot": a.slot, "btn": a.btn, "mark": a.mark }));
    Some(json!({
        "ok": true,
        "job": job.as_ref().map(|j| j["job"].clone()),
        "slot": job.as_ref().map(|j| j["slot"].clone()),
        "btn": job.as_ref().map(|j| j["btn"].clone()),
        "mark": job.as_ref().map(|j| j["mark"].clone()),
        "role": format!("{:?}", b.role).to_lowercase(),
        "route": b.path_target,
        "path": b.path,
        "pathLen": b.path.len(),
        "clear": b.clear,
        "jukeAt": b.juke_at,
        "pressed": b.pressed,
        "sack": b.sack,
        "waitAt": b.wait_at.map(|w| [w.x, w.y]),
        "holdBtn": b.hold_btn,
    }))
}

fn bot_reset(bd: &mut crate::Boundary, v: &Value) -> Option<Value> {
    let id = v["id"].as_u64().filter(|&id| id < 256)? as u8;
    let w = bd.brain.as_mut()?;
    let (_, b) = w.bots.iter_mut().find(|(x, _)| *x == id)?;
    *b = crate::brain_rs::bot::Bot::new(b.level);
    let info = b.pub_info();
    w.books.w2.note(id, info);
    Some(json!({ "ok": true }))
}

fn brain_fresh(bd: &mut crate::Boundary) -> Option<Value> {
    bd.brain.as_ref()?;
    bd.brain = Some(crate::brain_rs::world::World::new(bd.brain_seed));
    if let Some(l) = bd.room.brain.as_mut() {
        l.reset();
    }
    Some(json!({ "ok": true }))
}

fn seat(bd: &mut crate::Boundary, v: &Value) -> Option<Value> {
    let id = v["id"].as_u64().filter(|&id| id < 256)? as u8;
    let s = bd.seats.iter().find(|s| s.pid == id)?;
    Some(json!({
        "ok": true,
        "queueLen": s.queue.len(),
        "queue": s.queue.iter().map(|q| [q.0.wire(), q.1]).collect::<Vec<_>>(),
        "nextSeq": s.next_seq.wire(),
        "lastHeard": s.last_heard.wire(),
        "ack": s.ack.wire(),
        "ranSeq": s.ran_seq.wire(),
        "late": s.late,
        "starved": s.starved,
        "keys": s.keys,
    }))
}

/// bytes to standard base64
fn b64_encode(d: &[u8]) -> String {
    const A: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut s = String::with_capacity(d.len().div_ceil(3) * 4);
    for c in d.chunks(3) {
        let n = (c[0] as u32) << 16 | (*c.get(1).unwrap_or(&0) as u32) << 8 | *c.get(2).unwrap_or(&0) as u32;
        for k in 0..4 {
            if k <= c.len() {
                s.push(A[(n >> (18 - 6 * k) & 63) as usize] as char);
            } else {
                s.push('=');
            }
        }
    }
    s
}

/// standard base64 (A-Z a-z 0-9 + /, = padding) to bytes; None on anything else
fn b64_decode(s: &str) -> Option<Vec<u8>> {
    let val = |c: u8| -> Option<u32> {
        Some(match c {
            b'A'..=b'Z' => (c - b'A') as u32,
            b'a'..=b'z' => (c - b'a' + 26) as u32,
            b'0'..=b'9' => (c - b'0' + 52) as u32,
            b'+' => 62,
            b'/' => 63,
            _ => return None,
        })
    };
    let b = s.trim_end_matches('=').as_bytes();
    let mut out = Vec::with_capacity(b.len() * 3 / 4);
    for ch in b.chunks(4) {
        let mut n = 0u32;
        for (k, &c) in ch.iter().enumerate() {
            n |= val(c)? << (18 - 6 * k);
        }
        out.push((n >> 16) as u8);
        if ch.len() > 2 {
            out.push((n >> 8) as u8);
        }
        if ch.len() > 3 {
            out.push(n as u8);
        }
    }
    Some(out)
}

/// a pop's cause as the room names them (room.rs pop's callers)
const CAUSES: [&str; 9] = ["tag", "spike", "fall", "trap", "laser", "gate", "blast", "time", "self"];

#[no_mangle]
pub extern "C" fn room_test() -> u32 {
    let Ok(v) = serde_json::from_slice::<Value>(crate::buf()) else { return 0 };
    if v["a"] == "plant" {
        let Some(n) = v["n"].as_u64() else { return 0 };
        unsafe { PLANT = n as u32 };
        return crate::out(serde_json::to_vec(&json!({ "ok": true })).unwrap());
    }
    let bd = crate::b();
    let ans = match v["a"].as_str() {
        Some("bot") => bot(bd, &v),
        Some("seat") => seat(bd, &v),
        Some("botReset") => bot_reset(bd, &v),
        Some("brainFresh") => brain_fresh(bd),
        Some("tap") => {
            unsafe { TAP = if v["on"].as_bool() == Some(true) { Some(vec![]) } else { None } };
            Some(json!({ "ok": true }))
        }
        Some("brainTap") => Some(json!({ "ok": true, "out": unsafe { TAP.as_mut().map(std::mem::take).unwrap_or_default() } })),
        _ => act(&mut bd.room, &v).or_else(|| modes::act(bd, &v)).or_else(|| page_act(bd, &v)),
    };
    let Some(ans) = ans else { return 0 };
    if v["a"] == "team" {
        bd.sent.players_dirty = true;
    }
    crate::act_seen(bd);
    crate::out(serde_json::to_vec(&ans).unwrap())
}

fn act(room: &mut Room, v: &Value) -> Option<Value> {
    let ball = |room: &Room| v["id"].as_u64().filter(|&id| id < 256).and_then(|id| room.index_of(id as u8));
    let no = || Some(json!({ "ok": false }));
    let yes = || Some(json!({ "ok": true }));
    match v["a"].as_str()? {
        // (the serve loop's steps over `n` of its ticks, net.rs: the loop steps a room only when Room::steps_due gives
        // one, so a sandbox at ½× or ¼× steps about 30 or 15 times a second; it uses up the owed steps as the loop
        // does, and steps nothing itself)
        "stepsDue" => {
            let n = v["n"].as_u64().unwrap_or(60).min(100_000);
            let steps = (0..n).filter(|_| room.steps_due() > 0).count();
            Some(json!({ "ok": true, "steps": steps }))
        }
        // (Room.givePowerup(p, kind, ticks?): a kind the room plays, to a ball on the field)
        "give" => {
            let Some(i) = ball(room) else { return no() };
            let Some(kind) = v["kind"].as_str().and_then(|s| POWERUPS.iter().position(|x| *x == s)) else { return no() };
            if !(rotations::PLAYED_PU.contains(&POWERUPS[kind]) || (gravity::PU_TRIPLE..=gravity::PU_JET).contains(&kind)) {
                return Some(json!({ "ok": false, "why": "not played on the Rust room" }));
            }
            if !room.players[i].alive || room.players[i].h < 0 {
                return no();
            }
            let ticks = v["ticks"].as_u64().map(|t| t as u32);
            room.give_powerup_for(i, kind, ticks);
            yes()
        }
        // (a TypeScript bot's think replaced: its keys are these from the next step, null: the brain's again)
        "drive" => {
            let Some(i) = ball(room).filter(|&i| room.players[i].bot.is_some()) else { return no() };
            let id = room.players[i].id;
            let d = unsafe { &mut DRIVE };
            d.retain(|x| x.0 != id);
            if let Some(k) = v["keys"].as_u64() {
                d.push((id, k as u32 & 0xffff, v["aim"].as_u64().map(|a| a as u32)));
            }
            yes()
        }
        // (body.setTransform and setLinearVelocity: any ball on the field at (x, y), at a speed (tiles a second))
        "place" => {
            let Some(i) = ball(room).filter(|&i| room.players[i].alive && room.players[i].h >= 0) else { return no() };
            let (x, y) = (v["x"].as_f64().unwrap_or(f64::NAN), v["y"].as_f64().unwrap_or(f64::NAN));
            if !x.is_finite() || !y.is_finite() {
                return no();
            }
            let (vx, vy) = (v["vx"].as_f64().unwrap_or(0.0), v["vy"].as_f64().unwrap_or(0.0));
            // (v4: `air: {z: 0}` lands it first, as the room lands a ball: its collision group, drag and height, Room::land;
            // only a landing: a test that wants a ball up gives it a hop or a ramp)
            if !v["air"].is_null() && (v["air"]["z"].as_f64().unwrap_or(0.0) != 0.0 || v["air"]["vz"].as_f64().unwrap_or(0.0) != 0.0) {
            } else if !v["air"].is_null() {
                if room.sim.ground.is_none() {
                    return no();
                }
                if room.airborne(i) {
                    room.land(i);
                } else {
                    let h = room.players[i].h;
                    room.air_land(h);
                }
                if let Some(sf) = v["air"]["sf"].as_u64() {
                    let h = room.players[i].h;
                    if let Some(a) = room.sim.ground.as_mut().and_then(|g| g.air.get_mut(&h)) {
                        a.sf = sf as u8;
                    }
                }
            }
            if let Some(l) = v["floor"].as_u64() {
                room.set_floor(i, l as u8);
            }
            let h = room.players[i].h;
            room.sim.set_transform(h, x, y, v["angle"].as_f64().unwrap_or(0.0));
            room.sim.set_velocity(h, vx, vy);
            room.sim.set_angular_velocity(h, v["angVel"].as_f64().unwrap_or(0.0));
            let p = &mut room.players[i];
            (p.ppx, p.ppy, p.pvx, p.pvy) = (x, y, vx, vy);
            let z = v["air"]["z"].as_f64().unwrap_or(0.0);
            let vz = v["air"]["vz"].as_f64().unwrap_or(0.0);
            if !v["air"].is_null() && (z != 0.0 || vz != 0.0) && !air::test_air::lift(room, i, z, vz, v["air"]["sf"].as_u64().map(|s| s as u8)) {
                return no();
            }
            yes()
        }
        // (Room.pop(p, cause, by?): popped where it is)
        "pop" => {
            let Some(i) = ball(room) else { return no() };
            let by = v["by"].as_u64().filter(|&id| id < 256).and_then(|id| room.index_of(id as u8));
            let cause = v["cause"].as_str().and_then(|c| CAUSES.iter().find(|x| **x == c).copied()).unwrap_or("spike");
            let was = room.players[i].alive;
            room.pop(i, by, cause, None);
            Some(json!({ "ok": was && !room.players[i].alive }))
        }
        // (Room.respawnNow: back on the field now, a flag it had home)
        "respawn" => {
            let Some(i) = ball(room) else { return no() };
            room.respawn_now(i);
            yes()
        }
        // (a flag home: its carrier no longer has it, as respawnNow and a pop with no taker send it)
        "home" => {
            let fl = v["flag"].as_i64()? as i32;
            let Some(i) = room.players.iter().position(|p| p.carrying == fl && fl >= 0) else { return no() };
            room.players[i].carrying = -1;
            room.carrier.retain(|c| c.0 != fl);
            room.events.push(Event::Ret { flag: fl, by: None });
            yes()
        }
        // (Room.setFeat(i, s, u): a feature's state, its event to everyone)
        "feat" => {
            let i = v["i"].as_u64()? as usize;
            if i >= room.feats.len() {
                return no();
            }
            room.set_feat(i, v["s"].as_u64()? as u32, v["u"].as_u64().unwrap_or(0) as u32);
            yes()
        }
        // (Room.setTeam(p, team, force))
        "team" => {
            let Some(i) = ball(room) else { return no() };
            let t = v["team"].as_u64()? as u8;
            room.set_team(i, t, v["force"].as_bool() != Some(false));
            Some(json!({ "ok": room.players.get(i).map_or(false, |p| p.team == t) }))
        }
        // (portal-route reset-only exits: a tag, infect.rs mode_team, moves a LIVE ball to `team` and keeps it, as Infection's
        // and freeze tag's tags do)
        "tag" => {
            let Some(i) = ball(room) else { return no() };
            let t = v["team"].as_u64()? as u8;
            room.mode_team(i, t);
            yes()
        }
        // (portal-route Player tests: a seat-filling bot joins `team`, a ball leaves, a person takes a bot's ball
        // (Room.addBot, removePlayer, joinplace.rs take_bot_ball); "addBot", not "bot": room_test's "bot" reads a
        // bot's mind and wins the match first; a seat refused is `ok: false`, not a refusal that closes the room)
        "addBot" => {
            let t = v["team"].as_u64()? as u8;
            let Some(id) = room.add_bot(t, v["name"].as_str().unwrap_or("Bot")) else { return no() };
            Some(json!({ "ok": true, "id": id }))
        }
        "leave" => {
            let Some(i) = ball(room) else { return no() };
            room.remove_player(i);
            yes()
        }
        "take" => {
            let (pid, bot) = (v["id"].as_u64()? as u8, v["bot"].as_u64()? as u8);
            if room.index_of(pid).is_none() || room.index_of(bot).is_none() {
                return no();
            }
            room.take_bot_ball(pid, bot);
            Some(json!({ "ok": room.index_of(bot).is_none() }))
        }
        // (a test's own write of the phase, as `(room as any).phase = ...; phaseEnds = ...` on a TypeScript room)
        "phase" => {
            room.phase = match v["phase"].as_str()? {
                "countdown" => PHASE_COUNTDOWN,
                "playing" => PHASE_PLAYING,
                "overtime" => PHASE_OVERTIME,
                "ended" => PHASE_ENDED,
                "warmup" => PHASE_WARMUP,
                _ => return None,
            };
            if let Some(e) = v["ends"].as_u64() {
                room.phase_ends = e as u32;
            }
            yes()
        }
        // (Room.startCountdown: the next game's countdown)
        "countdown" => {
            room.start_countdown();
            yes()
        }
        // (a control: the planted change n on, 0 off)
        "plant" => {
            unsafe { PLANT = v["n"].as_u64()? as u32 };
            yes()
        }
        // (a test's own write of the room's state, as a TypeScript room's test set the field: bots off by vote,
        // Room.botMode 'backfill')
        "set" => {
            let at = |room: &Room| v["id"].as_u64().filter(|&id| id < 256).and_then(|id| room.index_of(id as u8));
            match v["k"].as_str()? {
                "botsOff" => room.next.bots_off = v["v"].as_bool()?,
                // (host.ts onThumb and onClap set: the room's writes reach World; read them with world)
                "world" => room.kudos.on = v["v"].as_bool()?,
                // (Room.runs on: a public line's run timing, runs.rs)
                "runs" => room.runs.on = v["v"].as_bool()?,
                "score" => room.score = [v["v"][0].as_u64()? as u32, v["v"][1].as_u64()? as u32],
                // (Room.testPool: maps under test, from the catalog, not in the rotation)
                "testPool" => room.next.test_pool = v["v"].as_array()?.iter().filter_map(|x| x.as_str().map(String::from)).collect(),
                // (a ball's own fields a TypeScript room's test wrote: Player.lastActive, afkWarned, a bot's level)
                "lastActive" => {
                    let i = at(room)?;
                    room.players[i].ext.last_active = v["v"].as_u64()? as u32;
                }
                "afkWarned" => {
                    let i = at(room)?;
                    room.players[i].ext.afk_warned = v["v"].as_bool()?;
                }
                // (v4: boost.ts setBoost(body, n): a ball's Boost meter, 0..FULL)
                "boost" => {
                    let i = at(room)?;
                    room.players[i].pw.boost = (v["v"].as_u64()? as u32).min(boost::FULL);
                }
                "guestChat" => {
                    let m = v["v"].as_str()?;
                    if !matches!(m, "full" | "quick" | "none") {
                        return no();
                    }
                    room.guard.mode = m.to_string();
                }
                "abGm" => {
                    let i = at(room)?;
                    room.players[i].pw.ab.as_mut()?.gm = v["v"].as_u64()? as u32;
                }
                "stun" => {
                    let i = at(room)?;
                    room.players[i].stun = v["v"].as_u64()? as u32;
                }
                "lock" => {
                    let i = at(room)?;
                    room.players[i].hz.lock = v["v"].as_u64()? as u32;
                }
                "hook" => {
                    let i = at(room)?;
                    let h = &v["v"];
                    room.players[i].hook = if h.is_null() { None } else { Some((h["x"].as_f64()?, h["y"].as_f64()?, h["len"].as_f64()?, h["until"].as_u64()? as u32)) };
                }
                "oily" => {
                    let i = at(room)?;
                    room.players[i].oily = v["v"].as_u64()? as u32;
                }
                "droppedAt" => {
                    let i = at(room)?;
                    room.players[i].ext.dropped_at = v["v"].as_u64().map(|t| t as u32);
                }
                "gameStartTick" => room.next.game_start = v["v"].as_u64()? as u32,
                "shieldUntil" => {
                    let i = at(room)?;
                    room.players[i].shield_until = v["v"].as_u64()? as u32;
                }
                "buddy" => {
                    let i = at(room).filter(|&i| room.players[i].bot.is_some())?;
                    room.players[i].tm.buddy = v["v"].as_bool()?;
                }
                // (v4: a gravity map's jump state a TypeScript test wrote: jump.air, before a grip)
                "jumpAir" => {
                    let i = at(room)?;
                    room.players[i].gj.jump.air = v["v"].as_bool()?;
                }
                "botLevel" => {
                    let i = at(room).filter(|&i| room.players[i].bot.is_some())?;
                    room.players[i].bot = Some(v["v"].as_str()?.to_string());
                }
                _ => return None,
            }
            yes()
        }
        // (World's answer to ask n, null: none, as a failed post: Room.worldAnswer)
        "answer" => {
            let n = v["n"].as_u64()? as u32;
            room.world_answer(n, if v["ans"].is_null() { None } else { Some(&v["ans"]) });
            yes()
        }
        // (Room.changeMap: the next map now, by its id in the line's catalog or a built-in)
        "changeMap" => {
            let id = v["id"].as_str()?.to_string();
            room.change_map(&id);
            Some(json!({ "ok": room.map_id() == id }))
        }
        // (v4: Room.grab(p, flag): a ball takes flag feature `flag` now, as the room's touch does; refused if it carries
        // one or someone else has it)
        "grab" => {
            let Some(i) = ball(room).filter(|&i| room.players[i].alive && room.players[i].carrying < 0) else { return no() };
            let fi = v["flag"].as_u64()? as usize;
            if !room.feats.get(fi).map_or(false, |f| matches!(f.kind, FeatKind::Flag)) || room.carrier.iter().any(|c| c.0 == fi as i32) {
                return no();
            }
            room.grab(i, fi);
            Some(json!({ "ok": room.players[i].carrying == fi as i32 }))
        }
        "recordAnswer" => {
            room.record_answer(v["n"].as_u64()? as u32, &v["results"]);
            yes()
        }
        "update" => {
            room.set_update(&v["answer"]);
            yes()
        }
        "hangout" => {
            room.make_hangout();
            yes()
        }
        "hangFrom" => {
            room.make_hang_from(&v["cfg"]);
            yes()
        }
        "place2" => {
            room.make_place(&v["cfg"]);
            yes()
        }
        "who" => Some(json!({ "ok": true, "who": room.who_json() })),
        "report" => Some(json!({ "ok": true, "report": room.report_json("t", "test", 0, "test", v["queue"].as_str().unwrap_or(""), 0.0) })),
        "oil" => Some(json!({ "ok": true, "oil": room.oil.iter().map(|(c, o)| json!({ "x": c % room.w as i64, "y": c / room.w as i64, "until": o.0, "id": o.1, "tr": o.2, "team": o.3 })).collect::<Vec<_>>() })),
        "saved" => {
            let saved = v["saved"].clone();
            room.next.take_maps(&saved);
            room.next.apply_saved(&saved, v["open"].as_bool() != Some(false));
            yes()
        }
        "resetGame" => {
            room.reset_game();
            yes()
        }
        "abCfg" => Some(json!({ "ok": true, "cfg": room.pz.ab.as_ref().map(|c| format!("{:?}", c)) })),
        "tilt" => Some(json!({ "ok": true, "tilt": format!("{:?}", room.pz.tilt) })),
        "arrows" => Some(json!({ "ok": true, "arrows": format!("{:?}", room.pz.abw) })),
        "customCode" => {
            room.custom.code = Some(v["code"].as_str()?.to_string());
            let def = room.map_def.clone();
            Some(json!({ "ok": room.custom_admit(&def).is_ok() }))
        }
        "rated" => Some(json!({ "ok": true, "customGame": room.custom_game(), "ratedQueue": room.rated_queue() })),
        "canSee" => {
            let (Some(a), Some(b)) = (v["a2"].as_u64().and_then(|id| room.index_of(id as u8)), v["b"].as_u64().and_then(|id| room.index_of(id as u8))) else { return no() };
            Some(json!({ "ok": true, "see": room.can_see(a, b) }))
        }
        "voteKick" => Some(json!({ "ok": true, "vote": room.vk_view() })),
        "spared" => {
            unsafe { SPARED = v["v"].as_bool() };
            yes()
        }
        // (Room.unstack: the balls a ball overlaps pushed clear)
        "unstack" => {
            let Some(i) = ball(room).filter(|&i| room.players[i].alive && room.players[i].h >= 0) else { return no() };
            room.unstack(i);
            yes()
        }
        // reads
        "ball" => {
            let i = ball(room)?;
            let mut b = room.checkpoint(0.0)["balls"][i].clone();
            let p = &room.players[i];
            let at = (p.alive && p.h >= 0).then(|| room.sim.body(p.h)).map(|s| (s.px, s.py, s.vx, s.vy));
            for (k, x) in [
                ("ok", json!(true)),
                ("id", json!(p.id)),
                ("x", json!(at.map(|a| a.0))),
                ("y", json!(at.map(|a| a.1))),
                ("vx", json!(at.map(|a| a.2))),
                ("vy", json!(at.map(|a| a.3))),
                ("l", json!(if p.h >= 0 { room.floor_of(i) } else { 0 })),
                ("keys", json!(p.keys)),
                ("aim", json!(p.pw.aim)),
                ("spare", json!(p.spare)),
                ("waiting", json!(p.waiting)),
                ("joined", json!(p.joined)),
                ("shieldUntil", json!(p.shield_until)),
                ("portalLock", json!(p.portal_lock)),
                ("stun", json!(p.stun)),
                ("slow", json!(p.slow)),
                ("frozen", json!(p.frozen)),
                ("dash", json!(p.dash)),
                ("oil", json!(p.oil)),
                ("sit", json!(p.sit)),
                ("grapple", json!(p.grapple)),
                ("swapSafe", json!(p.swap_safe)),
                ("gatePass", json!(p.gate_pass)),
                ("lastActive", json!(p.ext.last_active)),
                ("afkWarned", json!(p.ext.afk_warned)),
                ("droppedAt", json!(p.ext.dropped_at)),
                ("hold", json!(p.ext.hold.wire())),
                ("holdWant", json!(p.ext.hold_want.map(|t| t.wire()))),
                ("saveAttempt", json!(p.ext.rec.save_attempt)),
                ("level", json!(p.bot)),
                ("driven", json!(unsafe { DRIVE.iter().any(|d| d.0 == p.id) })),
                // (v4: air.ts Air on a map with a ground: z over the ground, vz its climb, up in the air's group, sf on an
                // arena's shell; null on a map without one. boost.ts the Boost meter m (0..FULL) and whether Boost is on)
                ("air", json!(room.sim.ground.as_ref().filter(|_| p.h >= 0).map(|g| { let a = g.air_of(p.h); json!({ "z": a.z, "vz": a.vz, "up": a.up, "sf": a.sf }) }))),
                ("boost", json!({ "m": p.pw.boost, "on": room.boost_on(), "full": boost::FULL })),
                // (v4: where its body is even while popped: a pop leaves the body where it popped until the respawn)
                ("body", json!((p.h >= 0).then(|| room.sim.body(p.h)).map(|s| [s.px, s.py]))),
                // (v4: the powers' and pieces' per-ball state a TypeScript test read off a Player or its body: what the
                // action key does (BallPower.act), the key held, Blink's charges, the body's mass and spin, Oil's
                // oiliness, the Grapple's hook (x, y, rope, lets go at), a shock floor's rearm (BallPower.lock), a
                // gravity map's jet, pound and powerup wire, the jump's grip and air)
                ("act", json!(p.pw.act)),
                ("action", json!(p.action)),
                ("blink", json!(p.pw.blink)),
                ("mass", json!(p.mass)),
                ("angVel", json!((p.h >= 0).then(|| room.sim.body(p.h).w))),
                ("oily", json!(p.oily)),
                ("hook", json!(p.hook.map(|h| json!({ "x": h.0, "y": h.1, "len": h.2, "until": h.3 })))),
                ("lock", json!(p.hz.lock)),
                ("jet", json!(p.gj.jet)),
                ("pounding", json!(p.gj.pounding)),
                ("gp", json!(p.gj.gp)),
                ("anchor", json!(p.gj.anchor)),
                ("angle", json!((p.h >= 0).then(|| room.sim.body(p.h).angle))),
                ("ab", json!(p.pw.ab.as_ref().map(|a| format!("{:?}", a)))),
                ("nextSpawn", json!(p.next_spawn.map(|a| [a.0, a.1]))),
                ("radius", json!(room.radius_of(i))),
                ("cannon", json!({ "can": p.pw.cn.can, "aim": p.pw.cn.aim, "chg": p.pw.cn.chg, "cin": p.pw.cn.cin, "rest": p.pw.cn.rest, "from": p.pw.cn.from })),
                ("buddy", json!(p.tm.buddy)),
                ("jump", json!({ "gripping": p.gj.jump.gripping, "air": p.gj.jump.air, "up": p.gj.jump.up, "rising": p.gj.jump.rising })),
            ] {
                b[k] = x;
            }
            Some(b)
        }
        // (what the room meant for World since the last read, for a test that switched it on)
        "world" => Some(json!({ "ok": true, "asks": std::mem::take(unsafe { &mut WORLD }) })),
        // (every ball's powerups' end ticks at once, by id: a cheap read for a test that looks every tick)
        "pus" => Some(json!({
            "ok": true,
            "balls": room.players.iter().map(|p| json!([p.id, p.alive, POWERUPS.iter().enumerate().filter(|(k, _)| p.pu[*k] > 0).map(|(k, n)| json!([n, p.pu[k]])).collect::<Vec<_>>()])).collect::<Vec<_>>(),
        })),
        "feats" => Some(json!({
            "ok": true,
            "feats": room.feats.iter().enumerate().map(|(i, f)| json!({ "i": i, "kind": format!("{:?}", f.kind), "team": f.team, "x": f.x, "y": f.y, "s": f.s, "u": f.u, "targets": f.targets, "layer": f.layer })).collect::<Vec<_>>(),
        })),
        "flags" => Some(json!({
            "ok": true,
            "flags": room.feats.iter().enumerate().filter(|(_, f)| matches!(f.kind, FeatKind::Flag)).map(|(i, f)| {
                let by = room.carrier.iter().find(|c| c.0 == i as i32).map(|c| c.1);
                json!({ "i": i, "team": f.team, "x": f.cx, "y": f.cy, "carrier": by })
            }).collect::<Vec<_>>(),
        })),
        "events" => Some(json!({ "ok": true, "events": room.tick_events().iter().filter_map(event_json).map(|s| serde_json::from_str::<Value>(&s).unwrap_or(Value::Null)).collect::<Vec<_>>() })),
        _ => None,
    }
}

// ---- H15a: the page's e2es (scripts/*-e2e.mjs through src/client/game/devRsTest.ts), TS-OFF 4b ----
// What a browser test wrote or read on a TypeScript room that no act above has. Each calls the room's own method or
// writes the one field the TypeScript test wrote. Two are test-only holds on live behaviour, off unless a test turns
// them on, through one cfg'd statement at the start of the method they hold (line-neutral: the shipped module and
// tb-rooms have no byte of them): voteFixed (nextgame.rs draw_vote_options) and botsHeld (room.rs balance_bots).

/// (voteFixed) the vote's draw replaced by these choices, as a TypeScript test's `room.drawVoteOptions = () => {...}`
static mut VOTE_FIXED: Option<(Vec<String>, String)> = None;
/// (nextgame.rs draw_vote_options, its first statement in the test build) the test's choices and For fun card, if set
pub fn vote_fixed() -> Option<(Vec<String>, String)> {
    unsafe { VOTE_FIXED.clone() }
}
/// (botsHeld) the room's bot balancing held, as a TypeScript test's `room.balanceBots = () => {}`
static mut BOTS_HELD: bool = false;
/// (room.rs balance_bots, its first statement in the test build) true: the room balances no bots
pub fn bots_held() -> bool {
    unsafe { BOTS_HELD }
}

fn page_act(bd: &mut crate::Boundary, v: &Value) -> Option<Value> {
    let room = &mut bd.room;
    let ball = |room: &Room| v["id"].as_u64().filter(|&id| id < 256).and_then(|id| room.index_of(id as u8));
    let no = || Some(json!({ "ok": false }));
    let yes = || Some(json!({ "ok": true }));
    match v["a"].as_str()? {
        // (`room.highlights.top`: the play of the game's top moments so far, each its score and ticks)
        "highlights" => Some(json!({ "ok": true, "top": room.highlights.top.iter().map(|t| json!({ "score": t.score, "at": t.at, "first": t.first, "last": t.last })).collect::<Vec<_>>() })),
        // (`room.rotation = [...]` on a public room: the line's rotation, each map in its catalog as a line's base has
        // it (base.rs: the map, its powerups from its own base, its queue); `catalog`: maps known but not in rotation)
        "rotation" => {
            let mut ids = vec![];
            for (k, list) in [("maps", true), ("catalog", false)] {
                for d in v[k].as_array().map_or(&[][..], |a| a.as_slice()) {
                    let id = d["id"].as_str()?.to_string();
                    let b = base::game(&json!({ "map": d, "isPrivate": false }));
                    let mode = base::queue_of(d).as_str().unwrap_or("ctf").to_string();
                    room.next.catalog.insert(id.clone(), nextgame::MapEntry { map: std::rc::Rc::new(d.clone()), pu_kinds: b["puKinds"].clone(), mode });
                    if list {
                        ids.push(id);
                    }
                }
            }
            room.next.rotation = ids;
            yes()
        }
        // (test-only hold) `room.drawVoteOptions = () => { voteOptions = [...]; funVote = f }`: every draw from now gives
        // these choices (null: the room's own draw again)
        "voteFixed" => {
            let o = v["options"].as_array().map(|a| (a.iter().filter_map(|x| x.as_str().map(String::from)).collect(), v["fun"].as_str().unwrap_or("").to_string()));
            unsafe { VOTE_FIXED = o };
            yes()
        }
        // (test-only hold) `room.balanceBots = () => {}` (false: the room's own balancing again)
        "botsHeld" => {
            unsafe { BOTS_HELD = v["on"].as_bool()? };
            yes()
        }
        // (`room.setCosmetics(p, {...})` and the players list sent: the looks a ball shows, as an account's cosmetics
        // are read on a join, session.rs apply_user)
        "look" => {
            let i = ball(room)?;
            let c = &v["cosmetics"];
            // (one DerefMut for the whole cell, msgs.rs ExtCell: it marks the players list stale once, and the seven
            // field borrows below are then disjoint)
            let e: &mut msgs::PlayerExt = &mut room.players[i].ext;
            for (k, slot) in [("skin", &mut e.skin), ("celeb", &mut e.celeb), ("trail", &mut e.trail), ("pop", &mut e.pop), ("spawn", &mut e.spawn), ("splat", &mut e.splat), ("horn", &mut e.horn)] {
                if let Some(x) = c[k].as_str() {
                    *slot = x.to_string();
                }
            }
            if let Some(p) = c["pet"].as_str() {
                e.pet = (p != "none").then(|| p.to_string());
            }
            bd.sent.players_dirty = true;
            yes()
        }
        // (`room.events.push({ k: 'spray', id, x, y, mark })`: a ground tag sprayed, told with the step's events)
        "spray" => {
            let i = ball(room)?;
            let id = room.players[i].id;
            let (x, y) = (v["x"].as_f64()?, v["y"].as_f64()?);
            room.events.push(Event::Spray { id, x, y, mark: v["mark"].as_str().unwrap_or("check").to_string(), tint: v["tint"].as_str().map(String::from) });
            yes()
        }
        // (`room.setRules(rules)`, or `settings.rules = ...` and the room's info sent: room.ts setRules)
        "rules" => {
            let r = v["rules"].as_object()?.clone();
            room.set_rules(r);
            room.admin.room_dirty = true;
            yes()
        }
        // (`p.pu[kind] = end`: a powerup's end tick written, no event, as a TypeScript test's write)
        "puEnd" => {
            let i = ball(room)?;
            let Some(k) = v["kind"].as_str().and_then(|s| POWERUPS.iter().position(|x| *x == s)) else { return no() };
            room.players[i].pu[k] = v["end"].as_u64()? as u32;
            yes()
        }
        // (`p.bot = null`: the ball a person from now, its vote counted as one; the brain lets it go with the roster)
        "unbot" => {
            let i = ball(room)?;
            room.players[i].bot = None;
            bd.sent.players_dirty = true;
            yes()
        }
        // (`Object.assign(p.stats, {...})`: a ball's game stats written, by the names the room's stats JSON has)
        "stats" => {
            let i = ball(room)?;
            let w = &v["stats"];
            let s = &mut room.players[i].ext.stats;
            for (k, f) in [("captures", &mut s.captures), ("grabs", &mut s.grabs), ("tags", &mut s.tags), ("pops", &mut s.pops), ("returns", &mut s.returns), ("holdTicks", &mut s.hold_ticks), ("preventTicks", &mut s.prevent_ticks), ("drops", &mut s.drops), ("powerups", &mut s.powerups), ("playTicks", &mut s.play_ticks), ("assists", &mut s.assists), ("blocks", &mut s.blocks), ("supportTicks", &mut s.support_ticks), ("goodHandoffs", &mut s.good_handoffs), ("handoffs", &mut s.handoffs), ("flaccids", &mut s.flaccids), ("kept", &mut s.kept), ("bombs", &mut s.bombs), ("banks", &mut s.banks)] {
                if let Some(n) = w[k].as_u64() {
                    *f = n.min(u32::MAX as u64) as u32;
                }
            }
            yes()
        }
        // (`room.settings.capLimit = n`: the caps that win this game now, as a TypeScript test's write (a public
        // Practice room plays to no cap limit, 0, so no cap wins it otherwise), told with the room's info)
        "capLimit" => {
            room.cap_limit = v["v"].as_u64()? as u32;
            room.sync_limits();
            room.admin.room_dirty = true;
            yes()
        }
        // (`p.otPops = n`: the pops this overtime that set a ball's wait back, room.ts respawnWait's count)
        "otPops" => {
            let i = ball(room)?;
            room.players[i].ot_pops = v["v"].as_u64()? as u32;
            yes()
        }
        // (`room.capture(p)`: the flag it carries scored now, the room's own capture)
        "capture" => {
            let i = ball(room)?;
            if room.players[i].carrying < 0 {
                return no();
            }
            room.capture(i);
            yes()
        }
        // (`for (k of Object.keys(p.pu)) p.pu[k] = 0; p.puAt = {}`: every powerup's end and pickup tick written 0, no event)
        "puClear" => {
            let i = ball(room)?;
            let p = &mut room.players[i];
            p.pu.iter_mut().for_each(|t| *t = 0);
            p.pu_at.iter_mut().for_each(|t| *t = 0);
            yes()
        }
        "petLvs" => {
            let i = ball(room)?;
            room.players[i].ext.rec.pet_lvs = v["lvs"].as_object().map_or(vec![], |m| m.iter().filter_map(|(k, l)| l.as_f64().map(|l| (k.clone(), l))).collect());
            bd.sent.players_dirty = true;
            yes()
        }
        "petHappy" => {
            let i = ball(room)?;
            room.players[i].ext.rec.pet_happy = v["pets"].as_array().map_or(vec![], |a| a.iter().filter_map(|x| x.as_str().map(String::from)).collect());
            bd.sent.players_dirty = true;
            yes()
        }
        // (`room.playerInfos()`: the players list as the room builds it now, not the last one told)
        "playerInfos" => Some(json!({ "ok": true, "players": room.players_json() })),
        "petNames" => {
            let i = ball(room)?;
            room.players[i].ext.pet_names = v["names"].is_object().then(|| v["names"].clone());
            bd.sent.players_dirty = true;
            yes()
        }
        // (`p.spawnChoice`: the spawn a popped ball picked (Choose your spawn), its feature index, null none)
        "spawnChoice" => {
            let i = ball(room)?;
            Some(json!({ "ok": true, "spawnChoice": room.players[i].spawn_choice }))
        }
        // (a ball's `kickAt` in Rally, Hockey and Pitch: the tick its kick last went off, null none)
        "kickAt" => {
            let i = ball(room)?;
            Some(json!({ "ok": true, "kickAt": room.rally.kick_at(room.players[i].id) }))
        }
        _ => None,
    }
}
