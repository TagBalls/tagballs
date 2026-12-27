//! (test build only, `--cfg tb_test_acts`: declared by one cfg'd line at the end of server-rs/src/dungeon.rs, so it
//! sees Dungeon's and Boss fight's own fields) what a TypeScript test read and wrote on `room.mode` (dungeon-test):
//! the foes (their bodies too), the heroes, loot, shots, the lava; the writes a test made (`h.hp = 40`,
//! `f.body.setTransform`, `md.loot.push(...)`), and the mode's own hurt, hitFoe, giveXp and enter:
//! room-wasm/src/test_room_modes.rs dungeon, miniSet and dgAct. No rule here: fields set, or the mode's own function run.
use super::*;
use serde_json::{json, Value};

fn dg_of(room: &Room) -> Option<&Dungeon> {
    match &room.mini.as_ref()?.game {
        Game::Dungeon(d) => Some(d),
        _ => None,
    }
}

/// the game's own state as a TypeScript test read it (TypeScript names; a foe's kind by its key, its body's place)
pub(crate) fn read(room: &Room) -> Value {
    let Some(d) = dg_of(room) else { return json!({ "ok": false, "why": "no Dungeon game" }) };
    let t = room.tick;
    let foes: Vec<Value> = d.foes.iter().filter(|f| !f.gone).map(|f| {
        let b = room.sim.body(f.h);
        json!({ "id": f.id, "k": FOES[f.k].k, "name": FOES[f.k].name, "boss": FOES[f.k].boss, "hp": f.hp, "mx": f.mx, "s": f.s, "s0": f.s0, "su": f.su, "a": f.a, "stag": f.stag, "next": f.next, "home": f.home, "keys": f.keys, "side": f.side, "fl": f.fl, "r": FOES[f.k].r, "x": b.px, "y": b.py, "vx": b.vx, "vy": b.vy, "w": b.w, "active": room.sim.bodies[f.h as usize].active })
    }).collect();
    let heroes: serde_json::Map<String, Value> = d.heroes.iter().map(|(id, h)| {
        (id.to_string(), json!({ "hp": h.hp, "mx": h.mx, "lv": h.lv, "xp": h.xp, "nx": h.nx, "g": h.g, "k": h.k, "d": h.d, "dmg": h.dmg, "spd": h.spd, "sh": h.sh, "inv": h.inv, "cd": h.cd }))
    }).collect();
    // (spawnAt(p): where each ball would come back now)
    let spawn: serde_json::Map<String, Value> = (0..room.players.len()).filter_map(|i| room.dg_spawn_at(i).map(|(x, y)| (room.players[i].id.to_string(), json!([x, y])))).collect();
    json!({
        "ok": true,
        "foes": foes,
        "heroes": heroes,
        "shots": d.shots.iter().map(|s| s.json()).collect::<Vec<_>>(),
        "loot": d.loot.iter().map(|l| json!({ "n": l.n, "k": l.k, "x": l.x, "y": l.y, "v": l.v, "at": l.at })).collect::<Vec<_>>(),
        "waves": d.waves.iter().map(|w| json!({ "n": w.n, "x": w.x, "y": w.y, "dir": w.dir, "at": w.at, "sp": w.sp, "max": w.max })).collect::<Vec<_>>(),
        "rocks": d.rocks.iter().map(|r| json!({ "n": r.n, "x": r.x, "y0": r.y0, "y1": r.y1, "at": r.at })).collect::<Vec<_>>(),
        // (lavaTop(md.lava, tick) now: null with no lava)
        "lava": d.lava.as_ref().map(|l| json!({ "y0": l.y0, "y1": l.y1, "at": l.at, "dur": l.dur, "top": lava_top(Some(l), t) })),
        "cur": d.cur,
        "rooms": d.lay.as_ref().map_or(0, |l| l.rooms.len()),
        "cleared": d.cleared,
        "lives": d.lives,
        "allDown": d.all_down,
        "phase": d.phase,
        "bossId": d.boss_id,
        "end": d.end_info.as_ref().map(|e| json!({ "won": e.won, "ticks": e.ticks, "kills": e.kills, "gold": e.gold, "deaths": e.deaths, "room": e.room })),
        "spawnAt": spawn,
    })
}

/// the fields named (TypeScript names), on Dungeon or Boss fight; None: it is not this file's game. foes {id: {x, y,
/// vx, vy, hp, stag, s, su, next}} (x, y: f.body.setTransform(Vec2(x, y), 0); vx, vy: setLinearVelocity), heroes {id:
/// {hp, inv, xp, sh}}, lives, cleared {i: bool}, loot [{n, k, x, y, at, v}] and shots [{n, x, y, dx, dy, at, sp, max,
/// by}] pushed
pub(crate) fn set(room: &mut Room, v: &Value) -> Option<bool> {
    dg_of(room)?;
    if let Some(o) = v["foes"].as_object() {
        for (id, f) in o {
            let Ok(id) = id.parse::<u8>() else { return Some(false) };
            let Some(fi) = room.dg().foes.iter().position(|x| x.id == id && !x.gone) else { return Some(false) };
            let h = room.dg().foes[fi].h;
            if let (Some(x), Some(y)) = (f["x"].as_f64(), f["y"].as_f64()) {
                room.sim.set_transform(h, x, y, 0.0);
            }
            if f["vx"].is_number() || f["vy"].is_number() {
                let b = room.sim.body(h);
                let (vx, vy) = (f["vx"].as_f64().unwrap_or(b.vx), f["vy"].as_f64().unwrap_or(b.vy));
                room.sim.set_velocity(h, vx, vy);
            }
            let u = |k: &str| f[k].as_f64().map(|x| x.max(0.0).min(u32::MAX as f64) as u32);
            let fo = &mut room.dg_mut().foes[fi];
            if let Some(x) = f["hp"].as_f64() {
                fo.hp = x;
            }
            if let Some(x) = u("stag") {
                fo.stag = x;
            }
            if let Some(x) = f["s"].as_u64() {
                fo.s = x as u8;
            }
            if let Some(x) = u("su") {
                fo.su = x;
            }
            if let Some(x) = u("next") {
                fo.next = x;
            }
        }
    }
    if let Some(o) = v["heroes"].as_object() {
        for (id, f) in o {
            let Ok(id) = id.parse::<u8>() else { return Some(false) };
            let Some(h) = room.dg_hero_mut(id) else { return Some(false) };
            if let Some(x) = f["hp"].as_f64() {
                h.hp = x;
            }
            if let Some(x) = f["inv"].as_f64() {
                h.inv = x.max(0.0).min(u32::MAX as f64) as u32;
            }
            if let Some(x) = f["xp"].as_f64() {
                h.xp = x;
            }
            if let Some(x) = f["sh"].as_f64() {
                h.sh = x;
            }
        }
    }
    if let Some(x) = v["lives"].as_i64() {
        room.dg_mut().lives = x;
    }
    if let Some(o) = v["cleared"].as_object() {
        for (i, b) in o {
            let (Ok(i), Some(b)) = (i.parse::<usize>(), b.as_bool()) else { return Some(false) };
            let d = room.dg_mut();
            if i >= d.cleared.len() {
                return Some(false);
            }
            d.cleared[i] = b;
        }
    }
    if let Some(a) = v["loot"].as_array() {
        for l in a {
            let k = match l["k"].as_str() {
                Some("gold") => "gold",
                Some("heal") => "heal",
                Some("dmg") => "dmg",
                Some("spd") => "spd",
                Some("shield") => "shield",
                _ => return Some(false),
            };
            let (Some(n), Some(x), Some(y)) = (l["n"].as_u64(), l["x"].as_f64(), l["y"].as_f64()) else { return Some(false) };
            let at = l["at"].as_u64().map_or(room.tick, |t| t as u32);
            room.dg_mut().loot.push(Loot { n: n as u32, k, x, y, v: l["v"].as_f64(), at });
        }
    }
    if let Some(a) = v["shots"].as_array() {
        for s in a {
            let f = |k: &str| s[k].as_f64();
            let (Some(n), Some(x), Some(y), Some(dx), Some(dy), Some(sp), Some(max)) = (s["n"].as_u64(), f("x"), f("y"), f("dx"), f("dy"), f("sp"), f("max")) else { return Some(false) };
            let at = s["at"].as_u64().map_or(room.tick, |t| t as u32);
            room.dg_mut().shots.push(Shot { n: n as u32, x, y, dx, dy, at, sp, max, by: s["by"].as_u64().unwrap_or(0) as u8 });
        }
    }
    Some(true)
}

/// the mode's own functions (dungeon.ts): hurt(p, n, safe = DG.hero.safe, cause = 'tag'), hitFoe(f, n, by, push,
/// knock = DG.strike.knock), giveXp(p, h, n), enter(i)
pub(crate) fn act(room: &mut Room, v: &Value) -> Value {
    let no = |why: &str| json!({ "ok": false, "why": why });
    if dg_of(room).is_none() {
        return no("no Dungeon game");
    }
    let ball = |room: &Room, k: &str| v[k].as_u64().filter(|&id| id < 256).and_then(|id| room.index_of(id as u8));
    match v["do"].as_str().unwrap_or("") {
        "hurt" => {
            let Some(k) = ball(room, "id") else { return no("no such ball") };
            let cause = match v["cause"].as_str().unwrap_or("tag") {
                "tag" => "tag",
                "spike" => "spike",
                "saw" => "saw",
                _ => return no("cause: tag, spike or saw"),
            };
            let safe = v["safe"].as_u64().map_or(HERO_SAFE, |s| s as u32);
            room.dg_hurt(k, v["n"].as_f64().unwrap_or(0.0), safe, cause);
        }
        "hitFoe" => {
            let Some(id) = v["foe"].as_u64() else { return no("foe: its id") };
            let Some(fi) = room.dg().foes.iter().position(|f| f.id as u64 == id && !f.gone) else { return no("no such foe") };
            let by = ball(room, "by");
            let push = v["push"].as_array().and_then(|a| Some((a.first()?.as_f64()?, a.get(1)?.as_f64()?)));
            room.dg_hit_foe(fi, v["n"].as_f64().unwrap_or(0.0), by, push, v["knock"].as_f64().unwrap_or(STRIKE_KNOCK));
        }
        "giveXp" => {
            let Some(k) = ball(room, "id") else { return no("no such ball") };
            if room.dg_hero(room.players[k].id).is_none() {
                return no("not a hero");
            }
            room.dg_give_xp(k, v["n"].as_f64().unwrap_or(0.0));
        }
        "enter" => {
            let Some(i) = v["i"].as_u64().map(|i| i as usize) else { return no("i: a room") };
            if room.dg().lay.as_ref().map_or(true, |l| i >= l.rooms.len()) {
                return no("no such room");
            }
            room.dg_enter(i);
        }
        _ => return no("do: hurt, hitFoe, giveXp or enter"),
    }
    json!({ "ok": true })
}
