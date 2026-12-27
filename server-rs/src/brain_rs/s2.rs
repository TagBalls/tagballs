use super::bot::{Books, Bot, Ctx, Target};
use super::rng::Rng;
use super::s2_boostball::{is_bb, Bb};
use super::w3shared::truthy;
use super::world::{Phase, Room};
use serde_json::Value;

/// what plays() refuses that scope 2 plays (world.rs: plays(..) || plays2(..)): Knockout's main mode on one floor (S2-B,
/// s2b.rs), its bots of the levels decide has (the countdown runs decide)
pub fn plays2(def: &Value, settings: &Value, levels: &[&str]) -> bool {
    (super::s2b::plays(def) && levels.iter().all(|l| super::world::level_ok(l))) || bb_plays(def, settings, levels) || super::s2_m2::plays(def, settings, levels) || super::s2_mini::plays(def, settings, levels) || super::s2_m3::plays(def, settings, levels) || c_plays(def, settings, levels) || super::s2_mini_core::spleef_plays(def, settings, levels)
}

/// S2-C's modes (s2_modes.rs, s2_trails.rs, s2_rally.rs, s2_disc.rs) and Eggball (s2_egg.rs): s2_modes.rs c_plays
fn c_plays(def: &Value, settings: &Value, levels: &[&str]) -> bool {
    super::s2_modes::c_plays(def, settings, levels)
}

/// S2-C's modes and Eggball: the room's mode for this map (makeMode), the Rally ball, room.egg
fn c_map(def: &Value) -> bool {
    super::s2_modes::goal_on(def) || matches!(def["mode"].as_str(), Some("infect" | "race" | "trails" | "hang" | "rally" | "disc" | "egg"))
}

/// host rules a Boostball game may carry: its bots read only the state and the mode's block (groupH.ts BotBrain: the
/// balls, the big ball, the meters and heights, the pads; its constants, never room.phys or the rules), steer outright
/// and press Jump and Boost themselves (botHops: hopKeys and boostKeys leave their keys), so a rule that changes the
/// room's play changes nothing the copy's bots read but what the state brings; setRules's own draws are world.rs's
/// set_rules_draws. The abilities' rules go through syncAbilities (s2_abil.rs). Not: the mystery orbs (orbKind and
/// resendOrbs' draws), spares (syncSpares), item pads, lives, more teams, free for all, and the rest unproven
const BB_RULES_OK: [&str; 33] = [
    "bbDemo", "selfPop", "puFirst", "puRespawn", "respawn", "physics", "accel", "topSpeed", "bounce", "boostPower", "superBoost", "boostRespawn", "bombRespawn", "puLength",
    "jump", "jumpHeight", "boost", "wallJump", "airTags", "collide", "tagging", "kiss", "overtime", "otRespawn",
    "abilities", "abRope", "abReel", "abFuel", "abDeadly", "abArrowFx", "abHp", "minimap", "chatBubbles",
];

const BB_RULES_2: [&str; 20] = [
    "boxy", "clutch", "eventMsgs", "respawnTimers", "flagMarks", "holdWin", "lives", "otJuke", "puPreview", "shape", "shuffle", "spawnPick", "tether",
    "items", "puMystery", "puPickup", "ffa", "guard", "sling", "spares",
];

/// Boostball (S2-A, s2_boostball.rs): its bots steer outright (botKeys), so the map's own pieces (a ceiling, terrain,
/// Jump, Boost, pads) reach them only through the mode block; the map's abilities after each think (abBotKeys, the
/// block's "a"); not on a gravity or multi-layer map, with item pads, or with host rules other than Ram pops (rules.ts
/// bbDemo, the room's own); bots of every level (an Expert plays Elite in a mini-game)
fn bb_plays(def: &Value, settings: &Value, levels: &[&str]) -> bool {
    if !is_bb(def) {
        return false;
    }
    if def["gravity"].as_f64().unwrap_or(0.0) != 0.0 || ["items"].iter().any(|k| truthy(&def[*k])) {
        return false;
    }
    // (and the powerups allowed, Extra powerups: the Sandbox's rules, brain-rules-minis; no orb on a Boostball map but
    // what the state brings, and pickPowerup's draws are world.rs set_rules_draws)
    if settings["rules"].as_object().is_some_and(|r| r.keys().any(|k| !BB_RULES_OK.contains(&k.as_str()) && !BB_RULES_2.contains(&k.as_str()) && k != "extraPu" && !k.starts_with("pu_"))) {
        return false;
    }
    levels.iter().all(|l| super::world::level_ok(l))
}

/// a state's blocks after the base and the flag lock (kinds 1, 2, 7, 8 and the rest, raw, as the room sent them: Room.blocks),
/// read once a state before any bot thinks (world.rs), with the state's own tick, phase, phase end and feature states
#[allow(clippy::too_many_arguments)]
pub fn on_state(books: &mut Books, room: &mut Room, tick: u32, phase: Phase, phase_ends: i64, feats: &[(usize, i32, i64)], rng: &mut Rng) {
    // (S2-B: Knockout's block, the item pads, the abilities, the countdown's end, the held rule)
    let blocks = std::mem::take(&mut room.blocks);
    super::s2b::state_in(&mut books.s2b, room, &blocks, tick, phase, phase_ends, feats, rng);
    // (S2-A: Boostball's block, the countdown's end, the held rule)
    books.s2.held = false;
    if is_bb(&room.map.def) {
        let bb = books.s2.bb.get_or_insert_with(|| Bb::new(&room.map));
        bb.on_state(room, super::s2_boostball::mode_json_in(&blocks), &blocks);
        books.s2.held = bb.held(phase, phase_ends, room.tick);
    }
    // (M2: Dodgeball, Wisp, Arrows, Death arrows, Tilt maze: the mini's block, the countdown's end, the held rule)
    if super::s2_m2::mini_of(&room.map.def).is_some() {
        if books.s2.m2.is_none() {
            books.s2.m2 = super::s2_m2::M2::new(room);
        }
        if let Some(g) = books.s2.m2.as_mut() {
            books.s2.held = g.on_state(room, super::s2_boostball::mode_json_in(&blocks), &blocks, tick, phase, phase_ends, rng);
        }
    }
    // (M1: the mini-games of s2_mini.rs: the block, the countdown's end, the held rule)
    super::s2_mini::on_state(&mut books.s2.mini, room, &blocks, phase, phase_ends, rng);
    // (M3: Knockout as a mini, Heavyweights, Skate rink)
    super::s2_m3::state_in(&mut books.s2.m3, room, &blocks, tick, phase, phase_ends, feats, rng);
    // (S2-A: Eggball's and Frisbee's egg as the state has it: eggFromState, room.egg's holder and phase)
    books.s2.egg_now = false;
    if room.egg.is_some() {
        // (Eggball's second half: the sides switched, s2_egg.rs egg_sides)
        if let Some(e) = super::s2_modes::blocks_tail(&blocks).egg {
            super::s2_egg::egg_sides(room, e);
        }
        if let Some(w) = super::s2_modes::blocks_tail(&blocks).egg.and_then(|e| super::s2_egg::egg_at(e, tick as i64)) {
            room.egg = Some((w.holder, w.phase));
            books.egg.egg = Some(w);
            books.s2.egg_now = true;
        }
    }
    // (S2-C: the mode's block into the copy's mode, the Rally ball, the disc, the countdown's end, the held rule)
    if c_map(&room.map.def) {
        let md = books.s2.c.get_or_insert_with(|| super::s2_modes::Modes::new(&room.map, &room.settings));
        let h = super::s2_modes::on_state(md, room, &super::s2_modes::blocks_tail(&blocks));
        books.s2.held |= h;
        // (Light trails' start: the balls not alive come back now, in the room's order)
        if let super::s2_modes::Kind::Trails(m) = &mut md.kind {
            for id in std::mem::take(&mut m.respawn) {
                if let Some(i) = room.pidx(id) {
                    room.respawn(i, rng);
                }
            }
        }
    }
    // (G1: a gravity map's block, s2_grav.rs: each ball's ground, walls and jump)
    if room.map.gravity != 0.0 {
        super::s2_grav::state_in(&mut books.s2.grav, room, super::s2_modes::blocks_tail(&blocks).grav);
    }
    // (a map's props, propsBrain.ts: the block last heard and its touching list; the motors, s2_mini_props.rs)
    super::s2_mini_props::flag_state_in(&mut books.s2.props, room, &blocks);
    room.blocks = blocks;
}

/// BrainWorld's `held`: a mode's game whose field holds still this state (its bots don't think)
pub fn held(books: &Books) -> bool {
    books.s2b.held || books.s2.held || super::s2_mini::held(&books.s2.mini) || books.s2.m3.held
}

/// what BrainWorld adds after a live bot's think: a flag game's ability keys (abBotKeys), the item keys (itemBotKeys)
pub fn after_think(bot: &Bot, cx: &mut Ctx, me: usize, keys: i64) -> i64 {
    let mut k = keys;
    // (Boostball's and Skate rink's abilities (abBotKeys) before the item keys, as BrainWorld adds them; botLevelOf's
    // mini cap on the level)
    let mini_lv = if bot.level == super::world::Level::Expert { super::world::Level::Elite } else { bot.level };
    if let Some(mut bb) = cx.books.s2.bb.take() {
        if bb.abil.cfg.is_some() {
            k = bb.abil.bot_keys(cx, me, k, mini_lv);
        }
        cx.books.s2.bb = Some(bb);
    }
    if cx.books.s2.m3.abil.cfg.is_some() {
        let mut m3 = std::mem::take(&mut cx.books.s2.m3);
        k = super::s2_m3::after_think(&mut m3, cx, me, k, mini_lv);
        cx.books.s2.m3 = m3;
    }
    let mut b = std::mem::take(&mut cx.books.s2b);
    k = super::s2b::after_think(&mut b, cx, me, k, bot.level);
    cx.books.s2b = b;
    // (M2: the Arrows games' abilities, botLevelOf's mini cap on the level)
    if let Some(mut g) = cx.books.s2.m2.take() {
        let lv = if bot.level == super::world::Level::Expert { super::world::Level::Elite } else { bot.level };
        k = g.after_think(cx, me, k, lv);
        cx.books.s2.m2 = Some(g);
    }
    k
}

/// the aim a live bot holds after its think (Player.aim: the keys' tail), 0 none
pub fn aim_after(books: &Books, room: &Room, i: usize) -> u32 {
    // (M2's own: the Arrows games; Dodgeball, Wisp and Tilt maze aim with s2b.rs's abilities, below)
    if let Some(a) = books.s2.m2.as_ref().map(|g| g.aim_of(room.players[i].id)).filter(|a| *a != 0) {
        return a;
    }
    if let Some(a) = super::s2_m3::aim_after(&books.s2.m3, room, i) {
        return a;
    }
    if let Some(bb) = books.s2.bb.as_ref() {
        return if bb.abil.cfg.is_some() { bb.abil.aim_of(room.players[i].id) } else { 0 };
    }
    super::s2b::aim_after(&books.s2b, room, i)
}

/// room.mode?.spawnAt (Room.pickSpawn): where the mode puts this ball, None for the room's own pick
pub fn spawn_at(room: &Room, i: usize, rng: &mut Rng) -> Option<(f64, f64)> {
    super::s2_mini::room_spawn_at(room, i).or_else(|| super::s2b::spawn_at(room, i, rng))
}

/// room.mode?.joined (Room.addPlayer): true when the copy pops this new ball (a leave)
pub fn joined(books: &Books, room: &Room, i: usize) -> bool {
    super::s2b::joined(&books.s2b, room, i) || books.s2.m2.as_ref().is_some_and(|g| g.joined(room, i)) || super::s2_mini::joined(&books.s2.mini, room, i) || super::s2_m3::joined(&books.s2.m3, room, i) || c_joined(books, room, i)
}

/// what Room.addPlayer's spawn (mode.spawned) and mode.joined keep in the copy's own mode, before joined's pop: Reach
/// the goal's run for the newcomer, an elimination mini-game's outs (M2's Dodgeball and the Arrows games). Where the
/// room sends no block of the mode (a side-view map, modeBrain.ts modeBrainPlays) the copy's is all there is (tsoff-7)
pub fn joined_own(books: &mut Books, room: &Room, i: usize) {
    if let Some(super::s2_modes::Kind::Goal(m)) = books.s2.c.as_mut().map(|md| &mut md.kind) {
        m.spawned(room, i);
    }
    if let Some(g) = books.s2.m2.as_mut() {
        g.joined_out(room, i);
    }
}

/// S2-C's modes' joined that pop: Light trails sits a newcomer out mid-round (trails.ts joined). The copy's mode is
/// made with its room, before the first state the mirror is (an empty round then)
fn c_joined(books: &Books, room: &Room, i: usize) -> bool {
    let def = &room.map.def;
    if super::s2_modes::goal_on(def) || def["mode"].as_str() != Some("trails") {
        return false;
    }
    let in_round = match books.s2.c.as_ref().map(|md| &md.kind) {
        Some(super::s2_modes::Kind::Trails(m)) => Some(m.in_round.as_slice()),
        _ => None,
    };
    super::s2_trails::TrailsM::joined(in_round, room, i)
}

/// room.mode?.joined's team move (Room.addPlayer): Infection puts a newcomer in a game that is on with the zombies
/// (modes/infection.ts joined: the copy is no free play, so always the zombies), hooks.team (the team, the body's)
pub fn join_team(books: &Books, room: &mut Room, i: usize) {
    let Some(md) = books.s2.c.as_ref() else { return };
    let super::s2_modes::Kind::Infect(m) = &md.kind else { return };
    if !m.on || matches!(room.phase, Phase::Warmup | Phase::Ended) || room.players[i].team == 0 {
        return;
    }
    // (INFECT.zombie: TEAM_RED)
    let p = &mut room.players[i];
    p.team = 1;
    if let Some(b) = p.body.as_mut() {
        b.pw.team = 1;
    }
}

/// Math.random draws a mode's constructor makes in `new Room` (after the salt, before the orbs' first picks)
pub fn ctor_draws(def: &Value) -> usize {
    super::s2_m2::ctor_draws(def)
}

/// room.mode?.brainOut?.() after every bot's keys (BrainWorld): the mode's own output for the keys' tail, as its JSON
/// object's fields without the braces (M2: Dodgeball's throws, "t"), None for nothing
pub fn brain_out(books: &mut Books, room: &Room, data: &mut super::map::BotData, rng: &mut Rng, bots: &[(u8, Bot)]) -> Option<String> {
    let g = books.s2.m2.take()?;
    let out = {
        let mut cx = Ctx { room, data, books: &mut *books, rng, bots, bots_after: &[] };
        g.brain_out(&mut cx)
    };
    books.s2.m2 = Some(g);
    out
}

/// Room.removePlayer's mode.left (a ball on a team leaving the copy; a ball made again with its id goes first)
pub fn left(books: &Books, room: &Room, i: usize) {
    super::s2_m3::left(&books.s2.m3, room, i);
}

/// botBrainWire.ts encodeKeys with the modes' output on the tail (the aims: {"aim":[[id, code], ...]})
pub fn encode(tick: u32, keys: &[(u8, u32)], aims: &[(u8, u32)]) -> Vec<u8> {
    super::s2_knock::encode_with_aims(tick, keys, aims)
}

/// encode with the mode's brainOut (`out`: its JSON fields, s2::brain_out) before the aims: BrainWorld's
/// `aims.length ? { ...mo, aim: aims } : mo`, JSON.stringify's key order
pub fn encode_out(tick: u32, keys: &[(u8, u32)], passes: &[(u8, (f64, f64))], aims: &[(u8, u32)], out: Option<&str>) -> Vec<u8> {
    if passes.is_empty() && out.is_none() {
        return encode(tick, keys, aims);
    }
    let mut buf = super::world::encode_keys(tick, keys);
    let rows: Vec<String> = aims.iter().map(|(id, a)| format!("[{id},{a}]")).collect();
    let json = match out {
        Some(o) if aims.is_empty() => Some(format!("{{{o}}}")),
        Some(o) => Some(format!("{{{o},\"aim\":[{}]}}", rows.join(","))),
        None if aims.is_empty() => None,
        None => Some(format!("{{\"aim\":[{}]}}", rows.join(","))),
    };
    // (eggBrain.ts encodePasses: their count, then each holder's id and pass; written whenever a mode block follows)
    buf.push(passes.len() as u8);
    for &(id, (x, y)) in passes {
        buf.push(id);
        buf.extend_from_slice(&x.to_le_bytes());
        buf.extend_from_slice(&y.to_le_bytes());
    }
    if let Some(json) = json {
        buf.push(3);
        buf.extend_from_slice(&(json.len() as u32).to_le_bytes());
        buf.extend_from_slice(json.as_bytes());
    }
    buf
}

/// room.mode?.botKeys?.(me): the mode steers this bot outright (decide returns them as its keys)
pub fn mode_keys(bot: &mut Bot, cx: &mut Ctx, me: usize) -> Option<i64> {
    // (M1: the mini-games of s2_mini.rs)
    if let Some(r) = super::s2_mini::mode_keys(bot, cx, me) {
        return r;
    }
    // (S2-C: Light trails)
    if let Some(mut md) = cx.books.s2.c.take() {
        let r = match &mut md.kind {
            super::s2_modes::Kind::Trails(t) => Some(t.bot_keys(cx, me)),
            _ => None,
        };
        cx.books.s2.c = Some(md);
        if let Some(k) = r {
            return k;
        }
    }
    // (S2-A: Boostball)
    if let Some(bb) = cx.books.s2.bb.as_mut() {
        let sk = *bot.skill(cx.room);
        let rng = &mut *cx.rng;
        return bb.bot_keys(cx.room, me, &sk, &mut || rng.random());
    }
    let sk = *bot.skill(cx.room);
    // (M3: Knockout as a mini, Heavyweights, Skate rink)
    let ground = cx.books.s2.grav.of(cx.room.players[me].id).g;
    if let Some(k) = super::s2_m3::mode_keys(&mut cx.books.s2.m3, cx.room, cx.rng, me, &sk, ground) {
        return k;
    }
    // (S2-B: Knockout)
    super::s2b::knock_keys(&mut cx.books.s2b, cx.room, cx.rng, me, &sk)
}

/// room.mode?.botTarget?.(me): None is undefined (no mode aim: decide's own targets), Some(None) is null (hold still),
/// Some(Some(t)) the mode's target
pub fn mode_aim(bot: &mut Bot, cx: &mut Ctx, me: usize) -> Option<Option<Target>> {
    // (M1: the mini-games of s2_mini.rs)
    if let Some(r) = super::s2_mini::mode_aim(bot, cx, me) {
        return r;
    }
    // (S2-C: Infection, Race, Reach the goal)
    if let Some(mut md) = cx.books.s2.c.take() {
        let r = super::s2_modes::mode_aim(cx, &mut md, me);
        cx.books.s2.c = Some(md);
        if r.is_some() {
            return r;
        }
    }
    // (M3: Dungeon and Boss fight, s2_mini_dg.rs botTarget)
    if let Some(r) = super::s2_m3::mode_aim(&cx.books.s2.m3, cx.room, me) {
        return Some(r.map(|(x, y, d)| super::m2_pending::target(cx, x, y, d)));
    }
    // (M2: Dodgeball, Wisp, Arrows, Death arrows, Tilt maze)
    let mut g = cx.books.s2.m2.take()?;
    let r = g.mode_aim(cx, me);
    cx.books.s2.m2 = Some(g);
    r
}

/// think's last step, botKick.ts kickKeys: Hockey's kick (M1, s2_mini.rs); every other game's keys as they are (Rally
/// is S2-C's s2_rally.rs kick_keys, for when the Rust brain plays Rally)
pub fn kick_keys(cx: &mut Ctx, me: usize, keys: i64) -> i64 {
    // (S2-C: Rally's kicks of the big ball, botKick.ts kickKeys)
    if cx.room.map.def["mode"] == "rally" {
        let Some(md) = cx.books.s2.c.take() else { return keys };
        let k = super::s2_rally::kick_keys(cx, &md, me, keys);
        cx.books.s2.c = Some(md);
        return k;
    }
    super::s2_mini::kick_keys(cx, me, keys)
}

/// pickTarget's mode lines (bot.ts:2735): Eggball's eggTarget, Frisbee's discTarget, Rally's ball (with room.puck); None
/// where pickTarget goes on as for a flag map
pub fn pick_mode(bot: &Bot, cx: &mut Ctx, me: usize) -> Option<Option<Target>> {
    match cx.room.map.def["mode"].as_str() {
        Some("egg") => {
            let roles = roles_of(bot, cx, me);
            Some(super::s2_egg::egg_target(cx, me, bot.role, &|id| roles.iter().find(|r| r.0 == id).and_then(|r| r.1)))
        }
        Some("disc") => {
            let md = cx.books.s2.c.take()?;
            let r = super::s2_disc::disc_target(cx, &md, me, bot.role);
            cx.books.s2.c = Some(md);
            Some(r)
        }
        Some("rally") => {
            let md = cx.books.s2.c.take()?;
            let r = if md.puck.is_some() { Some(super::s2_rally::rally_target(bot, cx, &md, me)) } else { None };
            cx.books.s2.c = Some(md);
            r
        }
        _ => None,
    }
}

/// each ball's bot role (p.bot?.role): the thinker's own, the other bots' from Ctx.bots, None for a person
fn roles_of(bot: &Bot, cx: &Ctx, me: usize) -> Vec<(u8, Option<super::bot::Role>)> {
    let my = cx.room.players[me].id;
    cx.room.players.iter().map(|p| (p.id, if p.id == my { Some(bot.role) } else { cx.bot_of(p.id).map(|b| b.role) })).collect()
}

/// BrainWorld's pass after every bot's keys (eggBrain.ts eggBotPass): the holder bot's throw, when this state carried
/// the egg; Eggball's eggBotThrow, Frisbee's disc throws (s2_disc.rs disc_pass), Basketball's (s2_mini_f.rs
/// hoop_bot_throw). `bots`: every bot
pub fn passes(books: &mut Books, room: &Room, data: &mut super::map::BotData, rng: &mut Rng, bots: &[(u8, Bot)]) -> Vec<(u8, (f64, f64))> {
    let Some((holder, phase)) = room.egg else { return vec![] };
    if !books.s2.egg_now {
        return vec![];
    }
    let (Some(hi), Some(bot)) = (room.pidx(holder), bots.iter().find(|b| b.0 == holder).map(|b| &b.1)) else { return vec![] };
    let mode = room.map.def["mode"].as_str().unwrap_or("");
    let mut cx = Ctx { room, data, books: &mut *books, rng, bots, bots_after: &[] };
    let r = if mode == "disc" {
        let Some(md) = cx.books.s2.c.take() else { return vec![] };
        let r = super::s2_disc::disc_pass(&mut cx, &md, hi);
        cx.books.s2.c = Some(md);
        r
    } else {
        let h = &room.players[hi];
        if !h.alive || h.team == 0 || phase != 0 || (room.tick + holder as i64) % 4 != 0 {
            return vec![];
        }
        // (Basketball: hoopBot.ts's throw, as beforeStep)
        if super::s2_m2::mini_of(&room.map.def) == Some("hoops") {
            let tac = bot.skill(room).tactics;
            return super::s2_mini_f::hoop_bot_throw(&mut cx, hi, Some(tac)).map(|p| vec![(holder, p)]).unwrap_or_default();
        }
        let roles: Vec<(u8, Option<super::bot::Role>)> = room.players.iter().map(|p| (p.id, bots.iter().find(|b| b.0 == p.id).map(|b| b.1.role))).collect();
        let tac = bot.skill(room).tactics;
        super::s2_egg::egg_bot_throw(&mut cx, hi, tac, &|id| roles.iter().find(|r| r.0 == id).and_then(|r| r.1))
    };
    r.map(|p| vec![(holder, (p.0, p.1))]).unwrap_or_default()
}

/// room.mode.botHops: a mode whose bots press Jump and Boost themselves (Boostball), so hopKeys and boostKeys leave
/// their keys as they are
pub fn bot_hops(room: &Room) -> bool {
    is_bb(&room.map.def) || super::s2_mini::bot_hops(&room.map.def) || super::s2_m3::bot_hops(&room.map.def)
}

/// botLevelOf's mini cap (shared/minis/index.ts miniBotLevel): in a mini-game a bot above Elite plays Elite (no
/// MiniDef sets its own botMax)
pub fn mini_capped(def: &Value) -> bool {
    def["mode"].as_str() == Some("mini") && def["mini"].as_str().is_some_and(|m| !m.is_empty())
}

/// scope 2's per-room books (Books.s2)
#[derive(Default)]
pub struct S2Books {
    /// Boostball's mirror of its mode object (s2_boostball.rs)
    pub bb: Option<Bb>,
    /// this state's held rule for a scope 2 mode of S2-A's
    pub held: bool,
    /// M2's mini-games' mode object (s2_m2.rs)
    pub m2: Option<super::s2_m2::M2>,
    /// M1: the room's mini-game as the copy keeps it (s2_mini.rs; made on the map's first state)
    pub mini: Option<super::s2_mini::Mini>,
    /// M3's mini-games (s2_m3.rs)
    pub m3: super::s2_m3::M3Books,
    /// gravity maps (G1, s2_grav.rs): the balls' ground from the state's block, the platform graph
    pub grav: super::s2_grav::GravBooks,
    /// S2-C's modes: the copy's room.mode, room.puck, kick clocks, the disc (s2_modes.rs Modes)
    pub c: Option<super::s2_modes::Modes>,
    /// this state carried the egg (botBrainWorld.ts `s.egg && room.egg`: the holder's pass is asked then)
    pub egg_now: bool,
    /// a map's props for scope 1 (s2_mini_props.rs FlagProps: the props block, the motors)
    pub props: super::s2_mini_props::FlagProps,
}

/// scope 2's per-bot state (Bot.s2)
#[derive(Default, Clone)]
pub struct S2Bot {
    /// gravity maps (G1, s2_grav.rs): gravitySteer's own fields
    pub grav: super::s2_grav::GravBot,
}

#[cfg(test)]
mod tests {
    /// S2-C's modes take bots of every level decide has (brain-rest-1's recordings: Rookie and Trainee in all eight
    /// modes), never an unknown one
    #[test]
    fn c_plays_levels() {
        let s = serde_json::json!({});
        let m = serde_json::json!({ "id": "i", "mode": "infect", "tiles": ["#####", "#. .#", "#####"] });
        for l in ["trainee", "rookie", "regular", "elite", "expert"] {
            assert!(super::c_plays(&m, &s, &[l]), "{l}");
        }
        assert!(!super::c_plays(&m, &s, &["master"]));
    }

    /// brain-rest-3: each extra only for the mode its recordings play
    #[test]
    fn c_plays_extras() {
        let s = serde_json::json!({});
        let t = || serde_json::json!(["#######", "#. . .#", "#######"]);
        let map = |mode: &str, k: &str, v: serde_json::Value| {
            let mut d = serde_json::json!({ "id": "x", "mode": mode, "tiles": t() });
            d[k] = v;
            d
        };
        let mut goal = map("ctf", "game", serde_json::json!({ "bots": false }));
        goal["goal"] = serde_json::json!({});
        assert!(super::c_plays(&goal, &s, &["elite"]));
        // (a course's own Jump since tsoff-7, s2_rules.rs MODE_RULES; a rule past those stays refused)
        goal["game"]["rules"] = serde_json::json!({ "jump": 1 });
        assert!(super::c_plays(&goal, &s, &["elite"]));
        goal["game"]["rules"] = serde_json::json!({ "knockWins": 3 });
        assert!(!super::c_plays(&goal, &s, &["elite"]));
        // (a mode's map's own game plays since brain-ports-d-03b, read as a flag game of its own)
        assert!(super::c_plays(&map("infect", "game", serde_json::json!({ "bots": false })), &s, &["elite"]));
        let terr = serde_json::json!({ "hills": [{ "x": 2, "y": 1, "r": 1, "h": 1 }] });
        assert!(super::c_plays(&map("hang", "terrain", terr.clone()), &s, &["elite"]));
        // (Infection's too since brain-ports-e-s1: s2_modes.rs R3_CATS "ter", read as a flag game of its own)
        assert!(super::c_plays(&map("infect", "terrain", terr), &s, &["elite"]));
        let band = serde_json::json!([{ "id": "b", "kind": "band", "x": 3.5, "y": 1.5, "angle": 0 }]);
        assert!(super::c_plays(&map("race", "objects", band.clone()), &s, &["elite"]));
        assert!(super::c_plays(&map("infect", "objects", band), &s, &["elite"]));
    }

    /// brain-rest-4: the modes on a multi-layer map, top-down (a layer's wall pieces too) and side-view (no pieces on a
    /// layer); Knockout top-down; flag games side-view; never a gravity mini-game's map through plays()
    #[test]
    fn layered_maps() {
        let s = serde_json::json!({});
        let t = || serde_json::json!(["#######", "#. . .#", "#######"]);
        let lay = |mode: &str, grav: f64, layer: serde_json::Value| serde_json::json!({ "id": "l", "mode": mode, "tiles": t(), "gravity": grav, "layers": [layer] });
        let plain = serde_json::json!({ "tiles": t() });
        let shaped = serde_json::json!({ "tiles": t(), "shapes": { "1,1": "pillar2:0:rubber" } });
        for m in ["infect", "race", "trails", "hang", "rally"] {
            assert!(super::c_plays(&lay(m, 0.0, shaped.clone()), &s, &["elite"]), "{m}");
            assert!(super::c_plays(&lay(m, 11.0, plain.clone()), &s, &["elite"]), "{m}");
        }
        // (Eggball top-down on layers since brain-last-4: s2_egg.rs EggWalls on a room of every floor's walls)
        assert!(super::c_plays(&lay("egg", 0.0, plain.clone()), &s, &["elite"]));
        let pieces = serde_json::json!({ "tiles": ["#######", "#.5. .#", "#######"] });
        // (a layer's pieces in the modes since brain-ports-e-s1: c_plays sets s2_grav.rs LAYER_PIECES_MARK)
        assert!(super::c_plays(&lay("infect", 11.0, pieces.clone()), &s, &["elite"]));
        assert!(super::super::world::plays_flag(&lay("ctf", 11.0, plain.clone()), &s, &["elite"]));
        // (a layer's pieces on a flag game since brain-last-5: s2_grav.rs pieces_of merges them as piecesBase does)
        assert!(super::super::world::plays_flag(&lay("ctf", 11.0, pieces.clone()), &s, &["elite"]));
        assert!(!super::super::world::plays(&lay("ctf", 11.0, plain.clone()), &s, &["elite"]));
        assert!(super::super::s2b::plays(&lay("knock", 0.0, plain.clone())));
        assert!(super::super::s2b::plays(&lay("knock", 11.0, plain)));
        assert!(super::super::s2b::plays(&lay("knock", 11.0, pieces)));
    }
}
