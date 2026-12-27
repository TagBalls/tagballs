//! A game carried across a rolling deploy (roomHost.ts endRoom and saveCarry, roomCarry.ts, roomCheckpoint.ts): a
//! room closing for the deploy (at its calm moment, or mid-play at the drain's limit) with people in it leaves its
//! checkpoint in a folder both processes of the pair share; the new process's room of that name, made when its pages
//! dial back in, starts from it if it is under CARRY_MS old (the file taken: used once). The checkpoint is
//! roomCheckpoint.ts's shape: the map (a built-in by id, else whole), settings, phase and clock (the room's own tick, so
//! every tick-stamped time stays right), score, flag lock, feature states and every ball (key, team, place, speed,
//! alive or when it comes back, the flag it holds, powerups, stats). Bots come back at once where they were; people as
//! they rejoin, by their key, within PENDING_MS: their team (room on it), place, flag, powerups and stats. An end
//! screen doesn't carry (back to the countdown). Not carried, as on Node: an Eggball's egg, votes, highlights.
//! Reading is defensive: anything missing or of the wrong kind is left as the fresh room has it (a hostile file can't
//! do more than place balls on the map; it is read inside the room's catch, panics.rs).
use super::*;

/// roomCarry.ts CARRY_MS, roomCheckpoint.ts CHECKPOINT_V and PENDING_MS
pub const CARRY_MS: f64 = 60_000.0;
const CHECKPOINT_V: u64 = 1;
const PENDING_MS: f64 = 60_000.0;
/// a checkpoint file past this is not read (roomCheckpoint.ts CHECKPOINT_MAX)
const CHECKPOINT_MAX: u64 = 400_000;

#[derive(Default)]
pub struct Pending {
    pub balls: Vec<(String, Value)>,
    pub until: f64,
    /// a moved custom game's host by player key (room-handoff, custom_carry): theirs again when they come back
    pub host: Option<String>,
    /// the ids restore gave the checkpoint's bots, in its order (0: not added), for restore_bots
    pub bots: Vec<u8>,
    /// room-lock: mutes the carried game's people had, by key, until when (epoch ms): theirs again when they come
    /// back, whatever the ticket they come with says (carried_mute); kept for the room's life
    pub mutes: Vec<(String, f64)>,
    /// room-lock: since when a locked game back from its carry has had nobody in it (epoch ms; 0: someone came in, or
    /// not from a carry). Its lock lasts LOCK_MS from then, however often it is opened and closed empty (net.rs)
    pub lock_at: f64,
}

fn r3(v: f64) -> f64 {
    (v * 1000.0).round() / 1000.0
}
fn stats_json(s: &stats::Stats) -> Value {
    serde_json::json!({ "captures": s.captures, "grabs": s.grabs, "tags": s.tags, "pops": s.pops, "returns": s.returns, "holdTicks": s.hold_ticks, "preventTicks": s.prevent_ticks, "drops": s.drops, "powerups": s.powerups, "playTicks": s.play_ticks, "assists": s.assists, "blocks": s.blocks, "supportTicks": s.support_ticks, "goodHandoffs": s.good_handoffs, "handoffs": s.handoffs, "flaccids": s.flaccids, "kept": s.kept, "bombs": s.bombs, "banks": s.banks })
}
fn stats_from(v: &Value, s: &mut stats::Stats) {
    let n = |k: &str, d: u32| v[k].as_u64().map_or(d, |x| x.min(u32::MAX as u64) as u32);
    s.captures = n("captures", s.captures);
    s.grabs = n("grabs", s.grabs);
    s.tags = n("tags", s.tags);
    s.pops = n("pops", s.pops);
    s.returns = n("returns", s.returns);
    s.hold_ticks = n("holdTicks", s.hold_ticks);
    s.prevent_ticks = n("preventTicks", s.prevent_ticks);
    s.drops = n("drops", s.drops);
    s.powerups = n("powerups", s.powerups);
    s.play_ticks = n("playTicks", s.play_ticks);
    s.assists = n("assists", s.assists);
    s.blocks = n("blocks", s.blocks);
    s.support_ticks = n("supportTicks", s.support_ticks);
    s.good_handoffs = n("goodHandoffs", s.good_handoffs);
    s.handoffs = n("handoffs", s.handoffs);
    s.flaccids = n("flaccids", s.flaccids);
    s.kept = n("kept", s.kept);
    s.bombs = n("bombs", s.bombs);
    s.banks = n("banks", s.banks);
}
/// a finite number from the file, else the default
fn num(v: &Value, d: f64) -> f64 {
    v.as_f64().filter(|x| x.is_finite()).unwrap_or(d)
}
fn tick_of(v: &Value, d: u32) -> u32 {
    v.as_f64().filter(|x| x.is_finite() && *x >= 0.0 && *x <= u32::MAX as f64).map_or(d, |x| x as u32)
}

#[cfg_attr(tb_units, tb_units::units)] impl Room {
    /// roomCheckpoint.ts checkpointOf: the whole room as JSON
    pub fn checkpoint(&self, now: f64) -> Value {
        let def = self.map_def();
        let id = def["id"].as_str().unwrap_or("").to_string();
        // (a built-in by its id; a published or edited one whole)
        let whole = self.next.published.iter().any(|m| *m == id) || self.next.originals.iter().any(|o| o.0 == id);
        let map = if whole { serde_json::json!({ "id": id, "def": def }) } else { serde_json::json!({ "id": id }) };
        let (t, c, m) = self.limits();
        let mut settings = self.settings.clone();
        if settings.is_object() {
            settings["timeLimitMin"] = t.into();
            settings["capLimit"] = c.into();
            settings["mercy"] = m.into();
        }
        let balls: Vec<Value> = self.players.iter().map(|p| {
            let (x, y, vx, vy) = if p.h >= 0 { let b = &self.sim.bodies[p.h as usize]; (b.px, b.py, b.vx, b.vy) } else { (0.0, 0.0, 0.0, 0.0) };
            let pu: serde_json::Map<String, Value> = POWERUPS.iter().enumerate().map(|(k, n)| (n.to_string(), p.pu[k].into())).collect();
            let pu_at: serde_json::Map<String, Value> = POWERUPS.iter().enumerate().filter(|(k, _)| p.pu_at[*k] > 0).map(|(k, n)| (n.to_string(), p.pu_at[k].into())).collect();
            let mut v = serde_json::json!({ "key": if p.bot.is_some() { Value::Null } else { p.ext.key.clone().map_or(Value::Null, Value::from) }, "name": p.name, "team": p.team, "bot": p.bot.is_some(), "alive": p.alive, "respawnAt": p.respawn_at, "x": r3(x), "y": r3(y), "vx": r3(vx), "vy": r3(vy), "carrying": p.carrying, "pu": pu, "puAt": pu_at, "stats": stats_json(&p.ext.stats), "otPops": p.ot_pops, "helped": p.ext.helped, "helpSpent": p.ext.help_spent });
            // (portal-route: the ball's Turn counts this game, [portal, count] pairs, when it has any: portalroute.rs)
            // (portal-route Player: the ball's slot, portalroute.rs route_slots)
            if let Some(sl) = p.ext.slot {
                v["rs"] = sl.into();
            }
            if !p.ext.turns.is_empty() {
                v["tn"] = p.ext.turns.iter().map(|t| serde_json::json!([t.0, t.1])).collect::<Vec<_>>().into();
            }
            // (portal-route: the team a tagged live ball keeps routing by, when a tag moved it: portalroute.rs routing_team)
            if let Some(rp) = p.ext.rpin.filter(|_| p.alive && p.h >= 0) {
                v["rp"] = rp.into();
            }
            v
        }).collect();
        serde_json::json!({ "v": CHECKPOINT_V, "at": now, "map": map, "name": "Public game", "settings": settings, "password": "", "bannedUsers": self.seats.banned, "bannedIps": [], "phase": crate::brain::PHASES.get(phase_index(self.phase)).copied().unwrap_or("countdown"), "tick": self.tick, "phaseEnds": self.phase_ends, "gameStartTick": self.next.game_start, "otStart": 0, "score": self.score, "flagLock": self.flag_lock, "feat": self.feats.iter().map(|f| serde_json::json!({ "s": f.s, "u": f.u })).collect::<Vec<_>>(), "puck": Value::Null, "balls": balls })
    }
    /// roomCheckpoint.ts restoreRoom: this room (just made, on the checkpoint's map) from the checkpoint: its clock,
    /// score, features and bots now; people as they rejoin (join_seat, `carried_team` and `carried_place`)
    pub fn restore(&mut self, cp: &Value, now: f64) {
        if let Some(s) = cp["settings"].as_object() {
            let lim = |k: &str, d: u32| s.get(k).and_then(|v| v.as_u64()).map_or(d, |x| x.min(10_000) as u32);
            self.time_limit_min = lim("timeLimitMin", self.time_limit_min);
            self.time_limit_ticks = self.time_limit_min * 3600;
            self.cap_limit = lim("capLimit", self.cap_limit);
            self.mercy = lim("mercy", self.mercy);
        }
        if let Some(b) = cp["bannedUsers"].as_array() {
            for u in b.iter().filter_map(|u| u.as_i64()) {
                if !self.seats.banned.contains(&u) {
                    self.seats.banned.push(u);
                }
            }
        }
        self.tick = tick_of(&cp["tick"], self.tick);
        let phase = cp["phase"].as_str().and_then(|p| crate::brain::PHASES.iter().position(|x| *x == p)).map(phase_of);
        // (an end screen doesn't carry: the countdown again, as a public room's next game)
        match phase {
            Some(PHASE_ENDED) | None => {}
            Some(p) => {
                self.phase = p;
                self.phase_ends = tick_of(&cp["phaseEnds"], self.phase_ends);
            }
        }
        self.next.game_start = tick_of(&cp["gameStartTick"], self.next.game_start);
        if let Some(s) = cp["score"].as_array().filter(|s| s.len() == 2) {
            self.score = [tick_of(&s[0], 0), tick_of(&s[1], 0)];
        }
        self.flag_lock = tick_of(&cp["flagLock"], self.flag_lock);
        if let Some(fs) = cp["feat"].as_array() {
            for (k, f) in fs.iter().enumerate() {
                if k < self.feats.len() && f["s"].is_u64() {
                    self.feats[k].s = tick_of(&f["s"], 0);
                    self.feats[k].u = tick_of(&f["u"], 0);
                }
            }
        }
        let mut balls = cp["balls"].as_array().cloned().unwrap_or_default();
        // (portal-route: an end screen's next game starts every ball's Turn counts at 0, as reset_game: portalroute.rs)
        if matches!(phase, Some(PHASE_ENDED) | None) {
            for b in balls.iter_mut() {
                if let Some(o) = b.as_object_mut() {
                    o.remove("tn");
                    o.remove("rs");
                    o.remove("rp");
                }
            }
        }
        // (bots now, where they were)
        let mut bot_ids = vec![];
        for b in balls.iter().filter(|b| b["bot"] == true) {
            let team = tick_of(&b["team"], 0) as u8;
            if team != 1 && team != 2 {
                bot_ids.push(0);
                continue;
            }
            let name: String = b["name"].as_str().unwrap_or("Bot").chars().take(24).collect();
            let got = self.add_bot(team, &name);
            if let Some(i) = got.and_then(|id| self.idx(id)) {
                self.carried_place(i, b);
            }
            bot_ids.push(got.unwrap_or(0));
        }
        self.carry = Pending {
            balls: balls.into_iter().filter(|b| b["bot"] != true).filter_map(|b| b["key"].as_str().map(|k| (k.chars().take(80).collect::<String>(), b.clone()))).take(64).collect(),
            until: now + PENDING_MS,
            host: cp["custom"]["hostKey"].as_str().filter(|_| self.is_private).map(|k| k.chars().take(80).collect()),
            bots: bot_ids,
            ..Default::default()
        };
    }
    /// restoreRoom's addPlayer: a person coming back within PENDING_MS takes their team (room on it, or watching
    /// as they were), and their carried ball (taken)
    pub(crate) fn carried_take(&mut self, key: Option<&str>) -> Option<Value> {
        let k = key?;
        if self.carry.balls.is_empty() {
            return None;
        }
        // (the machine's clock on a server (rec.wall, as records.rs reads the day); a room in the browser has none, so the
        // page's: room-wasm room_now, set before each join)
        let now = if self.rec.wall { std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0.0, |d| d.as_millis() as f64) } else { self.now_ms };
        if now >= self.carry.until {
            self.carry.balls.clear();
            return None;
        }
        let at = self.carry.balls.iter().position(|b| b.0 == k)?;
        Some(self.carry.balls.remove(at).1)
    }
    /// a guest back from a carried game (a roll, a move): the name the room gave them there ("Some Ball NN"), while no
    /// ball here has it; None for anyone else (an account's name is its ticket's)
    pub fn carried_name(&self, key: Option<&str>) -> Option<String> {
        let k = key.filter(|k| k.starts_with("g:"))?;
        let b = self.carry.balls.iter().find(|b| b.0 == k)?;
        let n: String = b.1["name"].as_str()?.chars().take(24).collect();
        (!n.trim().is_empty() && self.group_name_free(&n)).then_some(n)
    }
    pub fn carried_has(&self, key: Option<&str>) -> bool {
        let Some(k) = key else { return false };
        let now = if self.rec.wall { std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0.0, |d| d.as_millis() as f64) } else { self.now_ms };
        self.is_private && now < self.carry.until && self.carry.balls.iter().any(|b| b.0 == k)
    }
    pub(crate) fn carried_team(&self, b: &Value) -> Option<u8> {
        match tick_of(&b["team"], 99) {
            0 => Some(0),
            t @ (1 | 2) if self.team_count(t as u8, false) < self.team_size => Some(t as u8),
            _ => None,
        }
    }
    /// roomCheckpoint.ts place: a ball where the checkpoint had it (its stats and powerups; on its old team, its place,
    /// speed, or its wait to come back, and the flag it held unless someone took it meanwhile)
    pub(crate) fn carried_place(&mut self, i: usize, b: &Value) {
        let t = self.tick;
        let turns = self.turns_of(&b["tn"]);
        {
            let p = &mut self.players[i];
            stats_from(&b["stats"], &mut p.ext.stats);
            p.ot_pops = tick_of(&b["otPops"], p.ot_pops);
            if b["helped"].is_boolean() && p.team as u64 == b["team"].as_u64().unwrap_or(99) {
                p.ext.helped = b["helped"] == true;
            }
            if b["helpSpent"].is_boolean() {
                p.ext.help_spent = b["helpSpent"] == true;
            }
            // (portal-route: the ball's Turn counts as the game left them, portalroute.rs turns_of)
            p.ext.turns = turns;
            // (its slot asked back: kept when free in its team and under SLOT_CAP, else the lowest free, list order)
            if let Some(sl) = b["rs"].as_u64() {
                p.ext.slot_want = Some(sl.min(255) as u8);
            }
            for (k, n) in POWERUPS.iter().enumerate() {
                if let Some(v) = b["pu"].get(*n).filter(|v| v.is_number()) {
                    p.pu[k] = tick_of(v, 0);
                }
                p.pu_at[k] = b["puAt"].get(*n).map_or(0, |v| tick_of(v, 0));
            }
        }
        let p = &self.players[i];
        if p.team == 0 || p.team as u64 != b["team"].as_u64().unwrap_or(99) {
            return;
        }
        if b["alive"] != true {
            let h = p.h;
            let p = &mut self.players[i];
            p.alive = false;
            p.carrying = -1;
            p.respawn_at = tick_of(&b["respawnAt"], t);
            p.next_spawn = None;
            if h >= 0 {
                self.sim.set_active(h, false);
            }
            return;
        }
        let (h, team) = (p.h, p.team as u64);
        // (portal-route: a tagged ball restored alive in place keeps routing by the team it was placed with, as `rpin`; a
        // checkpoint without `rp`, or one naming its own team or a team that is not 1 or 2, restores as not tagged)
        if let Some(rp) = b["rp"].as_u64().filter(|r| (1..=2).contains(r) && *r != team) {
            self.players[i].ext.rpin = Some(rp as u8);
        }
        if h >= 0 {
            // (on the map, inside its bounds: a hostile file can't throw a ball outside it)
            let (x, y) = (num(&b["x"], 0.0).clamp(0.0, self.w as f64), num(&b["y"], 0.0).clamp(0.0, self.h as f64));
            self.sim.set_transform(h, x, y, 0.0);
            let max = self.max_speed.max(1.0) * 4.0;
            self.sim.set_velocity(h, num(&b["vx"], 0.0).clamp(-max, max), num(&b["vy"], 0.0).clamp(-max, max));
            // (roomCheckpoint.ts: the ball's power from the powerups it came back with, applyPowerFlags: powers.rs)
            self.apply_power(i);
        }
        // (the flag they held, unless someone took it while they were coming back)
        let fi = b["carrying"].as_i64().unwrap_or(-1);
        let id = self.players[i].id;
        if fi >= 0 && self.players[i].alive && self.flags.iter().any(|f| f.fi as i64 == fi) && !self.carrier.iter().any(|c| c.0 as i64 == fi) {
            self.players[i].carrying = fi as i32;
            self.carrier.push((fi as i32, id));
        }
    }
}

/// brain.rs PHASES's order (warmup, countdown, playing, overtime, ended) against the room's PHASE_ codes
fn phase_index(p: u8) -> usize {
    match p {
        PHASE_WARMUP => 0,
        PHASE_COUNTDOWN => 1,
        PHASE_PLAYING => 2,
        PHASE_OVERTIME => 3,
        _ => 4,
    }
}
fn phase_of(k: usize) -> u8 {
    [PHASE_WARMUP, PHASE_COUNTDOWN, PHASE_PLAYING, PHASE_OVERTIME, PHASE_ENDED][k.min(4)]
}

/// the pair's shared folder for carried games: CARRY_DIR, else the unit's state folder (StateDirectory=tagballs-rust,
/// the same for both ports of the pair) + /carry; none: nothing carried
pub fn carry_dir() -> Option<std::path::PathBuf> {
    if let Ok(d) = std::env::var("CARRY_DIR") {
        return (!d.is_empty()).then(|| d.into());
    }
    let s = std::env::var("STATE_DIRECTORY").ok()?;
    let first = s.split(':').next().filter(|x| !x.is_empty())?;
    Some(std::path::Path::new(first).join("carry"))
}
fn file_of(dir: &std::path::Path, room: &str) -> std::path::PathBuf {
    // (encodeURIComponent's name, so a room's name can't reach outside the folder)
    let enc: String = room.bytes().map(|b| if b.is_ascii_alphanumeric() || b"-_.!~*'()".contains(&b) { (b as char).to_string() } else { format!("%{b:02X}") }).collect();
    dir.join(format!("{enc}.json"))
}
/// roomCarry.ts saveCarry: the room's checkpoint written for the pair's other process (people in it only); errors
/// only logged. A custom game (by its code) carries its lobby too (custom_carry: settings, password, host, co-hosts,
/// map list and queue), and one with a password is written even with nobody in it. A custom game's carry too big for
/// CHECKPOINT_MAX leaves only its lock (lock_text). False: a game with a password whose lock could not be written (no
/// carry folder, a write that failed): its room must not reopen open, so net.rs closes it as ended, not for a redial.
pub fn save(room: &Room, name: &str, now: f64) -> bool {
    let locked = room.keeps_lock();
    if !locked && !room.players.iter().any(|p| p.bot.is_none()) {
        return true;
    }
    let Some(dir) = carry_dir() else { return !locked };
    let mut text = carry_text(room, now);
    if text.len() as u64 > CHECKPOINT_MAX {
        say!("carry: {name} too big to carry ({} bytes)", text.len());
        if !room.private() {
            return true;
        }
        text = lock_text(room, now);
    }
    match write_file(&dir, name, &text) {
        Ok(()) => {
            say!("carry: {name} saved ({} bytes)", text.len());
            true
        }
        Err(e) => {
            say!("carry: {name} not saved ({e})");
            !locked
        }
    }
}
/// a carry file written whole (a .tmp, then renamed), readable by this service alone (0600 whatever the umask: it
/// holds each person's key, a guest's being all a guest is)
fn write_file(dir: &std::path::Path, name: &str, text: &str) -> std::io::Result<()> {
    let f = file_of(dir, name);
    let tmp = f.with_extension("tmp");
    std::fs::create_dir_all(dir)?;
    let _ = std::fs::remove_file(&tmp);
    let mut o = std::fs::OpenOptions::new();
    o.write(true).create_new(true);
    #[cfg(unix)]
    std::os::unix::fs::OpenOptionsExt::mode(&mut o, 0o600);
    std::io::Write::write_all(&mut o.open(&tmp)?, text.as_bytes())?;
    std::fs::rename(&tmp, &f)
}
/// room-lock: a locked custom game closing empty outside a deploy leaves its lock (lock_text), dated `at`: when its last
/// person left, or the lock it was itself opened from (Pending.lock_at), so the lock lasts LOCK_MS from its last person
/// and no longer, however often the code is dialed. Errors only logged (World holds the lock too)
pub fn save_lock(room: &Room, name: &str, at: f64) {
    if !room.keeps_lock() {
        return;
    }
    let Some(dir) = carry_dir() else { return };
    if let Err(e) = write_file(&dir, name, &lock_text(room, at)) {
        say!("carry: {name}'s lock not saved ({e})");
    }
}
/// room-lock: the carry folder swept of files nobody came for (a game nobody dialed again, a .tmp left by a crash, an
/// older build's): older than LOCK_MS by their own date, no file is read past that. At the start and each minute
pub fn sweep() {
    let Some(dir) = carry_dir() else { return };
    let Ok(rd) = std::fs::read_dir(&dir) else { return };
    let mut n = 0;
    for e in rd.flatten().take(10_000) {
        let p = e.path();
        if !matches!(p.extension().and_then(|x| x.to_str()), Some("json") | Some("tmp")) {
            continue;
        }
        let old = e.metadata().ok().and_then(|m| m.modified().ok()).and_then(|m| m.elapsed().ok()).map_or(false, |a| a.as_secs_f64() * 1000.0 > LOCK_MS);
        if old && std::fs::remove_file(&p).is_ok() {
            n += 1;
        }
    }
    if n > 0 {
        say!("carry: {n} old files swept");
    }
}
/// the pair's file for a room: its checkpoint, and a custom game's lobby (custom_carry; `stays`: a kind whose own state
/// isn't carried, custom_stays, so only its lock is taken back)
fn carry_text(room: &Room, now: f64) -> String {
    let mut cp = room.checkpoint(now);
    cp["bots"] = room.bots_carry();
    cp["mod"] = room.mod_carry();
    if room.private() {
        cp["custom"] = room.custom_carry();
        if let Some(why) = room.custom_stays() {
            cp["custom"]["stays"] = why.into();
        }
    }
    cp.to_string()
}
/// a custom game's lock alone, when its whole carry is too big (or it closes empty, save_lock): its password's hash
/// (never its text), host and the people in it, by key, and who is banned, voted out or muted (mod_carry)
fn lock_text(room: &Room, now: f64) -> String {
    let host = room.players.iter().find(|p| p.id == room.next.host_id && p.bot.is_none()).and_then(|p| p.ext.key.clone());
    let keys: Vec<String> = room.players.iter().filter(|p| p.bot.is_none()).filter_map(|p| p.ext.key.clone()).collect();
    serde_json::json!({ "v": CHECKPOINT_V, "at": now, "lock": { "lock": room.lock_now(), "hostKey": host, "keys": keys }, "mod": room.mod_carry() }).to_string()
}
/// a password as a carry holds it
#[derive(Debug, PartialEq, Clone)]
pub enum Pw {
    /// the game had none
    None,
    /// its text: a checkpoint from a build before room-lock (handed from another server), or a password nobody knows
    Text(String),
    /// its keyed hash (ticket.rs lock_hash)
    Hash(String),
}
/// the password a carry's `custom` or `lock` part holds: `lock` (the hash, "" for none) when there, else an older
/// build's `password` text; anything else (missing, another kind, a hash of another shape) can't be trusted: None,
/// and the caller locks the game with a password nobody knows
fn pw_of(c: &Value) -> Option<Pw> {
    match (c.get("lock"), c.get("password")) {
        (Some(l), _) => match l.as_str() {
            Some("") => Some(Pw::None),
            Some(h) if crate::ticket::is_lock(h) => Some(Pw::Hash(h.to_string())),
            _ => None,
        },
        (None, Some(p)) => match p.as_str() {
            Some("") => Some(Pw::None),
            Some(t) => Some(Pw::Text(t.chars().take(32).collect())),
            None => None,
        },
        (None, None) => None,
    }
}
/// pw_of, a password nobody knows for one that can't be read; None only without the machine's generator
fn pw_or_unknown(c: &Value) -> Option<Pw> {
    pw_of(c).or_else(|| unknown_password().map(Pw::Text))
}

/// how long a custom game's lock outlives its carry: its pair's file read later than CARRY_MS (or one that can't give
/// the lobby back) still gives the game its password, host and people for this long, and a file that can't be read at
/// all keeps the code shut that long (CustomCarry::Shut). After it, the game is one nobody came back to: World's setup,
/// as a custom game whose room closed empty
pub const LOCK_MS: f64 = 15.0 * 60_000.0;
/// a custom game by its code from the pair's file (net.rs, before its room is made from World's setup)
#[derive(Debug, PartialEq)]
pub enum CustomCarry {
    /// no file: World's setup, as today
    None,
    /// the lobby, whole: the checkpoint with `custom` (restore_custom, then restore)
    Lobby(Value),
    /// only its lock: a kind whose own state isn't carried, a carry too big, late or of another shape, a map this server
    /// can't play. World's setup with this password (never an open game: a password that can't be read is a random
    /// one), its host back when they come, and the people in it let in without the password (carried_has)
    /// (`mods`: the file's bans, vote-kick outs and mutes, restore_mod; `at`: when it was written)
    Lock { password: Pw, host: Option<String>, keys: Vec<String>, mods: Value, at: f64 },
    /// a file that can't be read: the code is refused (ENDED_MSG) until LOCK_MS after the file was written
    Shut,
}
/// a password nobody knows (24 letters and digits from the machine's generator), for a lock whose own can't be read;
/// None without the generator
fn unknown_password() -> Option<String> {
    let mut b = [0u8; 18];
    std::io::Read::read_exact(&mut std::fs::File::open("/dev/urandom").ok()?, &mut b).ok()?;
    Some(crate::ticket::b64u(&b).replace(['-', '_'], "x"))
}
/// the pair's file for a custom game by its code: the lobby, its lock, shut or nothing. Fails closed: any doubt about
/// a password gives a lock or Shut, never an open game. The file stays until its room is built (net.rs calls `done`
/// then): a build that fails leaves it for the next dial, never an open game
pub fn take_custom(name: &str, now: f64) -> CustomCarry {
    let Some(dir) = carry_dir() else { return CustomCarry::None };
    let f = file_of(&dir, name);
    let Ok(meta) = std::fs::metadata(&f) else { return CustomCarry::None };
    // (the file's own age, for one whose `at` can't be read)
    let file_ms = meta.modified().ok().and_then(|m| m.elapsed().ok()).map_or(0.0, |e| e.as_secs_f64() * 1000.0);
    let cp = (meta.len() <= CHECKPOINT_MAX).then(|| std::fs::read_to_string(&f).ok()).flatten().and_then(|t| serde_json::from_str::<Value>(&t).ok()).filter(|v| v.is_object());
    let Some(cp) = cp else {
        if file_ms < LOCK_MS {
            say!("carry: {name} can't be read: shut");
            return CustomCarry::Shut;
        }
        let _ = std::fs::remove_file(&f);
        return CustomCarry::None;
    };
    let age = cp["at"].as_f64().filter(|a| a.is_finite() && *a <= now + 5_000.0).map_or(file_ms, |a| now - a);
    if age > LOCK_MS {
        let _ = std::fs::remove_file(&f);
        return CustomCarry::None;
    }
    let at = now - age;
    if cp["lock"].is_object() {
        let l = &cp["lock"];
        return lock_from(pw_or_unknown(l), &l["hostKey"], &l["keys"], &cp, at);
    }
    let c = &cp["custom"];
    if !c.is_object() {
        // (a file from a build before this one: a public room's checkpoint, which says nothing of a password, so the
        // game may have had one; locked with one nobody knows, its people let back in, its host by the first back)
        return lock_from(unknown_password().map(Pw::Text), &Value::Null, &cp["balls"], &cp, at);
    }
    // (the lobby whole only when its password reads: one that doesn't gives the lock, with a password nobody knows)
    if c["stays"].is_null() && c["map"].is_object() && pw_of(c).is_some() && checked(&cp.to_string(), now).is_some() {
        return CustomCarry::Lobby(cp);
    }
    lock_of(&cp)
}
/// the pair's file for a custom game, used: its room is built (net.rs)
pub fn done(name: &str) {
    if let Some(dir) = carry_dir() {
        let _ = std::fs::remove_file(file_of(&dir, name));
    }
}
fn lock_from(password: Option<Pw>, host: &Value, keys: &Value, cp: &Value, at: f64) -> CustomCarry {
    let keys: Vec<String> = keys.as_array().map_or(vec![], |a| a.iter().filter(|x| x["bot"] != true).filter_map(|x| x["key"].as_str().or_else(|| x.as_str())).map(|k| k.chars().take(80).collect()).take(64).collect());
    match password {
        Some(password) => CustomCarry::Lock { password, host: host.as_str().map(|k| k.chars().take(80).collect()), keys, mods: serde_json::json!({ "bannedUsers": cp["bannedUsers"], "mod": cp["mod"] }), at },
        None => CustomCarry::Shut,
    }
}
/// a lobby (a pair's or a handed one) this server can't open whole (its map, its kind, its age): its lock
pub fn lock_of(cp: &Value) -> CustomCarry {
    let c = &cp["custom"];
    lock_from(pw_or_unknown(c), &c["hostKey"], &cp["balls"], cp, cp["at"].as_f64().filter(|a| a.is_finite()).unwrap_or(0.0))
}
/// roomCarry.ts takeCarry: the checkpoint a fresh room of this name should start from (one handed here from another
/// server first, hand; else the pair's file, taken: used once), if it is under CARRY_MS old and of the right shape
pub fn take(name: &str, now: f64) -> Option<Value> {
    if let Some(cp) = take_handed(name, now) {
        return Some(cp);
    }
    let f = file_of(&carry_dir()?, name);
    let meta = std::fs::metadata(&f).ok()?;
    let text = (meta.len() <= CHECKPOINT_MAX).then(|| std::fs::read_to_string(&f).ok()).flatten();
    let _ = std::fs::remove_file(&f);
    checked(&text?, now)
}
/// only a checkpoint handed here from another server (room-handoff), never the pair's file: a custom game's room by its
/// code (net.rs), whose deploys don't carry
pub fn take_handed(name: &str, now: f64) -> Option<Value> {
    let text = {
        let mut h = crate::panics::lock(&HANDED);
        h.iter().position(|x| x.0 == name).map(|at| h.remove(at).1)
    }?;
    checked(&text, now)
}
/// room-lock: a custom game's checkpoint handed here from another server (room-handoff), by its code: its lobby when it
/// reads and is under CARRY_MS old; its lock alone when it is late (under LOCK_MS) or reads only in part, so a moved
/// game that had a password never opens here from World's setup without it; nothing when none was handed
pub fn take_handed_custom(name: &str, now: f64) -> CustomCarry {
    let text = {
        let mut h = crate::panics::lock(&HANDED);
        h.iter().position(|x| x.0 == name).map(|at| h.remove(at).1)
    };
    let Some(text) = text else { return CustomCarry::None };
    if let Some(cp) = checked(&text, now) {
        return if pw_of(&cp["custom"]).is_some() { CustomCarry::Lobby(cp) } else { lock_of(&cp) };
    }
    let Some(cp) = serde_json::from_str::<Value>(&text).ok().filter(|v| v.is_object()) else { return CustomCarry::Shut };
    match cp["at"].as_f64().filter(|a| a.is_finite() && *a <= now + 5_000.0) {
        Some(at) if now - at > LOCK_MS => CustomCarry::None,
        _ => lock_of(&cp),
    }
}
/// a checkpoint's text read, if whole, of this version and shape and under CARRY_MS old
fn checked(text: &str, now: f64) -> Option<Value> {
    if text.len() as u64 > CHECKPOINT_MAX {
        return None;
    }
    let cp: Value = serde_json::from_str(text).ok()?;
    let ok = cp["v"].as_u64() == Some(CHECKPOINT_V) && cp["map"]["id"].is_string() && cp["balls"].is_array() && cp["feat"].is_array() && cp["tick"].is_number() && cp["at"].as_f64().map_or(false, |at| now - at <= CARRY_MS && at <= now + 5_000.0);
    ok.then_some(cp)
}

/// A room moving here from another server between games (room-handoff, net.rs: a Backup room to its region's Dedicated
/// server, worker.ts backupMove): World hands its checkpoint over (/__host/carry) before its pages dial the room's name
/// here. Kept in memory by name (a newer one replaces it; at most HANDED_MAX, the oldest out) for the room made when
/// they dial in (take), so its people come back on their teams, spectators watching, with their stats, as after a
/// rolling deploy.
static HANDED: std::sync::Mutex<Vec<(String, String)>> = std::sync::Mutex::new(Vec::new());
const HANDED_MAX: usize = 64;
/// a checkpoint handed for a room of this name: taken if it reads (checked), else why not
pub fn hand(name: &str, text: &str, now: f64) -> Result<(), &'static str> {
    if text.len() as u64 > CHECKPOINT_MAX {
        return Err("too big");
    }
    if checked(text, now).is_none() {
        return Err("not a checkpoint");
    }
    let mut h = crate::panics::lock(&HANDED);
    h.retain(|x| x.0 != name);
    if h.len() >= HANDED_MAX {
        h.remove(0);
    }
    h.push((name.to_string(), text.to_string()));
    Ok(())
}
/// the checkpoint a room moving away hands over (room-handoff): its people and their teams, a custom game's lobby
/// too (custom_carry), or none (too big)
pub fn handoff_text(room: &Room, now: f64) -> Option<String> {
    let mut cp = room.checkpoint(now);
    if room.private() {
        cp["custom"] = room.custom_carry();
    }
    let text = cp.to_string();
    (text.len() as u64 <= CHECKPOINT_MAX).then_some(text)
}

#[cfg_attr(tb_units, tb_units::units)] impl Room {
    /// why this private room stays on its server at a move (room-handoff, net.rs handoff_why), or None: the kinds whose
    /// own state custom_carry doesn't carry (a cup match or scrim's match, a Hangout room or place, a playtest's
    /// gathering)
    pub fn custom_stays(&self) -> Option<&'static str> {
        if self.is_match() || self.custom.m.nobody {
            Some("match")
        } else if self.hangout || self.place_owner.is_some() || self.hang_maps.is_some() {
            Some("hangout")
        } else if self.playtest.is_some() {
            Some("playtest")
        } else if self.sandbox.is_some() {
            Some("sandbox")
        } else if self.settings["party"].is_object() {
            Some("party")
        } else if self.custom.start_want > 0 {
            Some("starting")
        } else {
            None
        }
    }
    /// A custom game's own state for a move (room-handoff; a group's private game is one): the map it is on, whole (the
    /// other server may not hold it), its host and co-hosts by player key, its password, the map list or ticked maps
    /// it plays and the group's map queue with the leader's waiting changes. Its settings (title, rules, team size,
    /// bots, listed, switching and the rest) are the checkpoint's. Not carried: games in a row per seat (the next game
    /// counts afresh), a map asked of World and not yet answered (asked again: list_restore, queue_restore).
    pub fn custom_carry(&self) -> Value {
        let host = self.players.iter().find(|p| p.id == self.next.host_id && p.bot.is_none()).and_then(|p| p.ext.key.clone());
        // (room-lock: the password as its hash, never its text: a carry is a file, a handed one passes through World)
        serde_json::json!({ "map": self.map_def().clone(), "hostKey": host, "lock": self.lock_now(), "coHosts": self.custom.co_hosts, "list": self.list_carry(), "queue": self.queue_carry() })
    }
    /// custom_carry on the room its pages make on this server (net.rs: built from World's setup on the carried map):
    /// its settings as its host would set them (the same checks, nobody told), password, co-hosts, list and queue. The
    /// clock, score and people come after, from restore; the host takes the game back when they rejoin (join_seat).
    pub fn restore_custom(&mut self, cp: &Value) {
        let c = &cp["custom"];
        if let Some(s) = cp["settings"].as_object() {
            let mut s = s.clone();
            // (the map is the one the room was built on; lists, the queue and Party come below or aren't carried)
            for k in ["mapId", "pool", "list", "queue", "sandbox", "party"] {
                s.shift_remove(k);
            }
            self.apply_as_host(&Value::Object(s));
        }
        // (its password: the hash, or an older build's text; one that can't be read: a password nobody knows)
        self.set_carried_pw(pw_or_unknown(c).unwrap_or(Pw::Text(crate::ticket::lock_hash("", "unreadable"))));
        self.group_cohosts(&c["coHosts"]);
        self.list_restore(&c["list"]);
        self.queue_restore(&c["queue"]);
    }
    pub fn restore_lock(&mut self, password: Pw, host: Option<String>, keys: Vec<String>, mods: &Value, at: f64, now: f64) {
        // (a place keeps its own password, World's: set before this)
        if self.custom.password.is_empty() {
            self.set_carried_pw(password);
        }
        self.carry = Pending { balls: keys.into_iter().map(|k| (k.clone(), serde_json::json!({ "key": k, "team": 99 }))).collect(), until: now + PENDING_MS, host: host.filter(|_| self.is_private), ..Default::default() };
        let mut m = mods.clone();
        m["at"] = at.into();
        self.restore_mod(&m);
    }
    /// a carried password on this room: its hash (the text unknown here), an older build's text, or none
    fn set_carried_pw(&mut self, pw: Pw) {
        match pw {
            Pw::None => {}
            Pw::Text(t) => {
                self.custom.password = t.chars().take(32).collect();
                self.custom.lock = None;
            }
            Pw::Hash(h) => {
                self.custom.password.clear();
                self.custom.lock = Some(h);
            }
        }
    }
    /// room-lock: World's lock for this code (`config/<code>`'s `lock`, worker.ts) on a room made fresh for it that has
    /// no password of its own (no carry, or one that held none; a place keeps World's own): locked wherever it is made
    pub fn world_lock(&mut self, lock: &Value, now: f64) -> bool {
        let Some(h) = lock.as_str().filter(|h| crate::ticket::is_lock(h)) else { return false };
        if !self.is_private || self.locked() {
            return false;
        }
        self.custom.lock = Some(h.to_string());
        self.carry.lock_at = now;
        true
    }
    /// room-lock: who the game's staff, host and people kept out or quiet, for its carry (the pair's file, a lock, a
    /// handed checkpoint; not the hosted checkpoint): networks banned (accounts are the checkpoint's bannedUsers), the
    /// vote-kick outs still running, and each person's mute still running, by key
    pub fn mod_carry(&self) -> Value {
        let now = self.wall_now();
        let mutes: Vec<Value> = self.players.iter().filter(|p| p.bot.is_none() && p.ext.muted_until > now).filter_map(|p| p.ext.key.as_ref().map(|k| serde_json::json!([k, p.ext.muted_until]))).chain(self.carry.mutes.iter().filter(|m| m.1 > now && !self.players.iter().any(|p| p.ext.key.as_deref() == Some(m.0.as_str()))).map(|m| serde_json::json!([m.0, m.1]))).take(128).collect();
        serde_json::json!({ "bannedUsers": self.seats.banned, "bannedIps": self.staff.banned_ips, "votedOut": self.vk.bans_carry(now), "mutes": mutes })
    }
    /// mod_carry back (`cp` the carry: its `mod`, the checkpoint's `bannedUsers`, its `at`), every part bounded and
    /// only ever adding: a hostile file can keep people out of one game, never let one in
    pub fn restore_mod(&mut self, cp: &Value) {
        let m = &cp["mod"];
        for u in cp["bannedUsers"].as_array().into_iter().chain(m["bannedUsers"].as_array()).flatten().filter_map(|u| u.as_i64()).take(512) {
            if !self.seats.banned.contains(&u) {
                self.seats.banned.push(u);
            }
        }
        for n in m["bannedIps"].as_array().into_iter().flatten().filter_map(|n| n.as_str()).filter(|n| !n.is_empty() && n.len() <= 64).take(512) {
            if !self.staff.banned_ips.iter().any(|x| x == n) {
                self.staff.banned_ips.push(n.to_string());
            }
        }
        self.vk.bans_restore(&m["votedOut"]);
        for x in m["mutes"].as_array().into_iter().flatten().take(128) {
            if let (Some(k), Some(until)) = (x[0].as_str().filter(|k| !k.is_empty() && k.len() <= 80), x[1].as_f64().filter(|u| u.is_finite())) {
                self.carry.mutes.retain(|m| m.0 != k);
                self.carry.mutes.push((k.to_string(), until));
            }
        }
        if self.is_private && self.locked() {
            self.carry.lock_at = cp["at"].as_f64().filter(|a| a.is_finite() && *a > 0.0).unwrap_or(0.0);
        }
    }
    /// a person back in a carried game (net.rs, after their ticket's account state is applied): the mute they had there,
    /// if it runs later than their ticket's (a roll's swap join comes with the ticket of the first join, which may be
    /// hours older than a mute)
    pub fn carried_mute(&mut self, i: usize) {
        let Some(k) = self.players[i].ext.key.clone() else { return };
        if let Some(m) = self.carry.mutes.iter().find(|m| m.0 == k) {
            let e = &mut self.players[i].ext;
            e.muted_until = e.muted_until.max(m.1);
        }
    }
    /// the machine's clock on a server, the page's in a hosted room (as carried_take)
    fn wall_now(&self) -> f64 {
        if self.rec.wall { std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0.0, |d| d.as_millis() as f64) } else { self.now_ms }
    }
}

#[cfg_attr(tb_units, tb_units::units)] impl Room {
    /// A public room's bots for a roll (net.rs, the pair's file; not the hosted checkpoint): the bots vote's outcome
    /// (bots on or off, Room.botMode), the smaller side's peak this game and the people seen (backfill's stand-ins,
    /// balance_bots), and each bot in the checkpoint's order (its level; a stand-in's leaver by key and name, seathold.rs)
    /// with the takeovers still open (Room.driven: the leaver's key, the bot by its place among the bots, since when,
    /// their stats). Without it a people-only room's bots voted on, and every leaver's stand-in, were balanced away at
    /// once on the new process
    pub fn bots_carry(&self) -> Value {
        let bots: Vec<&Player> = self.players.iter().filter(|p| p.bot.is_some()).collect();
        let each: Vec<Value> = bots.iter().map(|p| serde_json::json!({ "level": p.bot, "standKey": p.ext.stand_key, "standFor": p.ext.stand_for })).collect();
        let driven: Vec<Value> = self.seats.driven.iter().filter_map(|(k, d)| bots.iter().position(|p| p.id == d.bot).map(|at| serde_json::json!([k, { "bot": at, "at": d.at, "stats": stats_json(&d.stats) }]))).collect();
        serde_json::json!({ "off": self.next.bots_off, "peak": self.next.bot_peak, "seen": self.next.humans_seen, "at": self.next.humans_at, "bots": each, "driven": driven })
    }
    /// bots_carry back on the room made from the checkpoint (after restore added its bots: carry.bots), a public room's
    /// only; anything missing or of the wrong kind left as the fresh room has it
    pub fn restore_bots(&mut self, cp: &Value) {
        let b = &cp["bots"];
        let ids = std::mem::take(&mut self.carry.bots);
        if !b.is_object() || self.is_private {
            return;
        }
        if let Some(off) = b["off"].as_bool() {
            self.next.bots_off = off;
        }
        self.next.bot_peak = tick_of(&b["peak"], self.next.bot_peak as u32).min(64) as usize;
        self.next.humans_seen = tick_of(&b["seen"], self.next.humans_seen as u32).min(128) as usize;
        self.next.humans_at = tick_of(&b["at"], self.next.humans_at).min(self.tick);
        let ok = |s: &str, max: usize| !s.is_empty() && s.chars().count() <= max;
        for (k, x) in b["bots"].as_array().map_or(&[][..], |a| a.as_slice()).iter().enumerate() {
            let Some(i) = ids.get(k).filter(|id| **id != 0).and_then(|id| self.idx(*id)) else { continue };
            if let Some(l) = x["level"].as_str().filter(|l| ok(l, 16) && l.bytes().all(|c| c.is_ascii_lowercase())) {
                self.players[i].bot = Some(l.to_string());
            }
            if let Some(key) = x["standKey"].as_str().filter(|s| ok(s, 80)) {
                self.players[i].ext.stand_key = Some(key.to_string());
                self.players[i].ext.stand_for = x["standFor"].as_str().map(|s| s.chars().take(24).collect());
            }
        }
        for d in b["driven"].as_array().map_or(&[][..], |a| a.as_slice()).iter().take(64) {
            let (Some(key), Some(at)) = (d[0].as_str().filter(|s| ok(s, 80)), d[1]["bot"].as_u64()) else { continue };
            let Some(&bot) = ids.get(at as usize).filter(|id| **id != 0) else { continue };
            if self.idx(bot).map_or(true, |i| self.players[i].ext.stand_key.as_deref() != Some(key)) || self.seats.driven.iter().any(|x| x.0 == key) {
                continue;
            }
            let mut stats = stats::Stats::default();
            stats_from(&d[1]["stats"], &mut stats);
            let at = tick_of(&d[1]["at"], self.tick).min(self.tick);
            self.seats.driven.push((key.to_string(), seathold::Driven { bot, at, stats }));
        }
    }
    /// a server's room made from the pair's file (net.rs): the fresh room's own seat-filling bots out first, when the
    /// checkpoint brings its own (they come back where they were), then restore, then its bots' vote and stand-ins
    pub fn restore_carried(&mut self, cp: &Value, now: f64) {
        if cp["balls"].as_array().map_or(false, |b| b.iter().any(|x| x["bot"] == true)) {
            while let Some(i) = self.players.iter().position(|p| p.bot.is_some() && p.ext.stand_key.is_none() && !p.tm.buddy) {
                self.remove_player(i);
            }
        }
        self.restore(cp, now);
        self.restore_bots(cp);
        self.restore_mod(cp);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    /// (the tests that set CARRY_DIR take turns: the variable is the process's)
    static DIR_ENV: std::sync::Mutex<()> = std::sync::Mutex::new(());
    /// a carried file is read once, only when whole, of the right shape and under CARRY_MS old; a room's name can't
    /// reach outside the folder
    #[test]
    fn carry_file_taken_once_and_checked() {
        let _turn = DIR_ENV.lock().unwrap_or_else(|e| e.into_inner());
        let dir = std::env::temp_dir().join(format!("tb-carry-test-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        std::env::set_var("CARRY_DIR", &dir);
        let now = 1_800_000_000_000.0;
        let good = serde_json::json!({ "v": 1, "at": now - 1000.0, "map": { "id": "tp-asida" }, "balls": [], "feat": [], "tick": 5 });
        for (name, text, want) in [
            ("pub-a", good.to_string(), true),
            ("pub-b", "{not json".to_string(), false),
            ("pub-c", serde_json::json!({ "v": 1, "at": now - 61_000.0, "map": { "id": "x" }, "balls": [], "feat": [], "tick": 5 }).to_string(), false),
            ("pub-d", serde_json::json!({ "v": 2, "at": now, "map": { "id": "x" }, "balls": [], "feat": [], "tick": 5 }).to_string(), false),
            ("pub-e", serde_json::json!({ "v": 1, "at": now, "map": { "id": 7 }, "balls": {}, "feat": [], "tick": "5" }).to_string(), false),
        ] {
            std::fs::write(file_of(&dir, name), text).unwrap();
            assert_eq!(take(name, now).is_some(), want, "{name}");
            assert!(!file_of(&dir, name).exists(), "{name} taken");
            assert!(take(name, now).is_none(), "{name} once");
        }
        assert_eq!(file_of(&dir, "../../etc/x").parent(), Some(dir.as_path()));
        std::env::remove_var("CARRY_DIR");
        let _ = std::fs::remove_dir_all(&dir);
    }
    /// a custom game's pair file (take_custom) fails closed: its lobby whole when fresh and of the right shape; its lock
    /// (the password's hash, or an older build's text) when late, of a kind whose state stays, lock-only, or from a build
    /// that wrote no lobby (a password nobody knows); shut while an unreadable file is young; nothing without a file or
    /// past LOCK_MS. The file stays until `done` (its room built)
    #[test]
    fn custom_carry_fails_closed() {
        let _turn = DIR_ENV.lock().unwrap_or_else(|e| e.into_inner());
        let dir = std::env::temp_dir().join(format!("tb-carry-custom-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        std::env::set_var("CARRY_DIR", &dir);
        let now = 1_800_000_000_000.0;
        let h = crate::ticket::lock_hash("cca", "pw1");
        let lobby = |at: f64, stays: Value| serde_json::json!({ "v": 1, "at": at, "map": { "id": "tp-asida" }, "balls": [{ "key": "u:7", "team": 1, "bot": false }, { "key": null, "bot": true }], "feat": [], "tick": 5, "bannedUsers": [9], "mod": { "bannedIps": ["10.0.0.1"] }, "custom": { "map": { "id": "tp-asida" }, "lock": h, "hostKey": "u:7", "stays": stays } });
        let is_lock = |c: CustomCarry, pw: Pw| match c {
            CustomCarry::Lock { password, host, keys, mods, .. } => password == pw && host.as_deref() == Some("u:7") && keys == vec!["u:7".to_string()] && mods["bannedUsers"][0] == 9 && mods["mod"]["bannedIps"][0] == "10.0.0.1",
            _ => false,
        };
        let put = |name: &str, text: String| std::fs::write(file_of(&dir, name), text).unwrap();
        put("cca", lobby(now - 1000.0, Value::Null).to_string());
        assert!(matches!(take_custom("cca", now), CustomCarry::Lobby(_)), "fresh lobby");
        assert!(matches!(take_custom("cca", now), CustomCarry::Lobby(_)), "still there until its room is built");
        done("cca");
        assert_eq!(take_custom("cca", now), CustomCarry::None, "used");
        put("ccb", lobby(now - 120_000.0, Value::Null).to_string());
        assert!(is_lock(take_custom("ccb", now), Pw::Hash(h.clone())), "late: the lock, its bans with it");
        put("ccc", lobby(now - 1000.0, "match".into()).to_string());
        assert!(is_lock(take_custom("ccc", now), Pw::Hash(h.clone())), "a kind that stays: the lock");
        put("ccd", serde_json::json!({ "v": 1, "at": now, "lock": { "lock": h, "hostKey": "u:7", "keys": ["u:7"] }, "bannedUsers": [9], "mod": { "bannedIps": ["10.0.0.1"] } }).to_string());
        assert!(is_lock(take_custom("ccd", now), Pw::Hash(h.clone())), "lock-only");
        // (an older build's: the password as text)
        put("cci", serde_json::json!({ "v": 1, "at": now, "lock": { "password": "pw2", "hostKey": "u:7", "keys": ["u:7"] }, "bannedUsers": [9], "mod": { "bannedIps": ["10.0.0.1"] } }).to_string());
        assert!(is_lock(take_custom("cci", now), Pw::Text("pw2".into())), "lock-only, text");
        put("cce", lobby(now - LOCK_MS - 1.0, Value::Null).to_string());
        assert_eq!(take_custom("cce", now), CustomCarry::None, "past LOCK_MS");
        assert!(!file_of(&dir, "cce").exists(), "and removed");
        put("ccf", "{\"v\":1,\"at\":".into());
        assert_eq!(take_custom("ccf", now), CustomCarry::Shut, "unreadable: shut");
        assert_eq!(take_custom("ccf", now), CustomCarry::Shut, "still shut");
        // (a build before this one: no lobby in the file, so a password nobody knows; and a password or hash that
        // doesn't read: one nobody knows, never the lobby whole)
        put("ccg", serde_json::json!({ "v": 1, "at": now, "map": { "id": "tp-asida" }, "balls": [{ "key": "g:abc", "bot": false }], "feat": [], "tick": 5, "password": "" }).to_string());
        match take_custom("ccg", now) {
            CustomCarry::Lock { password: Pw::Text(password), host, keys, .. } => assert!(password.len() >= 20 && host.is_none() && keys == vec!["g:abc".to_string()]),
            x => panic!("legacy: {x:?}"),
        }
        for (name, odd) in [("cch", serde_json::json!(5)), ("ccj", serde_json::json!("h1.short")), ("cck", Value::Null)] {
            let mut f = lobby(now - 1000.0, Value::Null);
            f["custom"]["lock"] = odd;
            put(name, f.to_string());
            assert!(matches!(take_custom(name, now), CustomCarry::Lock { password: Pw::Text(p), .. } if p.len() >= 20), "{name}");
        }
        // (no password at all: the lobby, and its lock says none)
        let mut open = lobby(now - 120_000.0, Value::Null);
        open["custom"]["lock"] = "".into();
        put("ccl", open.to_string());
        assert!(is_lock(take_custom("ccl", now), Pw::None));
        assert_eq!(take_custom("ccz", now), CustomCarry::None, "no file");
        // (a handed lobby: whole when fresh; late, its lock; never nothing while under LOCK_MS)
        assert!(hand("cch1", &lobby(now - 500.0, Value::Null).to_string(), now).is_ok());
        assert!(matches!(take_handed_custom("cch1", now), CustomCarry::Lobby(_)));
        assert_eq!(take_handed_custom("cch1", now), CustomCarry::None, "once");
        assert!(hand("cch2", &lobby(now - 500.0, Value::Null).to_string(), now).is_ok());
        assert!(is_lock(take_handed_custom("cch2", now + 90_000.0), Pw::Hash(h.clone())), "late: its lock");
        assert!(hand("cch3", &lobby(now - 500.0, Value::Null).to_string(), now).is_ok());
        assert_eq!(take_handed_custom("cch3", now + LOCK_MS + 1000.0), CustomCarry::None, "past LOCK_MS");
        std::env::remove_var("CARRY_DIR");
        let _ = std::fs::remove_dir_all(&dir);
    }
    /// carry files are the service's alone (0600), no password's text is in one, and the folder is swept of files
    /// older than LOCK_MS
    #[cfg(unix)]
    #[test]
    fn carry_files_private_and_swept() {
        use std::os::unix::fs::PermissionsExt;
        let _turn = DIR_ENV.lock().unwrap_or_else(|e| e.into_inner());
        let dir = std::env::temp_dir().join(format!("tb-carry-sweep-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        std::env::set_var("CARRY_DIR", &dir);
        write_file(&dir, "abc123", "{}").unwrap();
        assert_eq!(std::fs::metadata(file_of(&dir, "abc123")).unwrap().permissions().mode() & 0o777, 0o600);
        let old = std::time::SystemTime::now() - std::time::Duration::from_millis(LOCK_MS as u64 + 60_000);
        for n in ["old1.json", "old2.tmp", "keep.txt"] {
            std::fs::write(dir.join(n), "x").unwrap();
            std::fs::File::options().write(true).open(dir.join(n)).unwrap().set_modified(old).unwrap();
        }
        sweep();
        assert!(!dir.join("old1.json").exists() && !dir.join("old2.tmp").exists(), "old carry files swept");
        assert!(dir.join("keep.txt").exists() && file_of(&dir, "abc123").exists(), "a young file and another kind kept");
        std::env::remove_var("CARRY_DIR");
        let _ = std::fs::remove_dir_all(&dir);
    }
    /// a checkpoint handed from another server (room-handoff): taken once by its name, before any file; refused when
    /// it doesn't read; a newer one for the name replaces the older
    #[test]
    fn handed_checkpoint_taken_once() {
        let now = 1_800_000_000_000.0;
        let cp = |tick: u32| serde_json::json!({ "v": 1, "at": now - 500.0, "map": { "id": "tp-asida" }, "balls": [{ "key": "u:7", "team": 2, "bot": false }], "feat": [], "tick": tick }).to_string();
        assert!(hand("pub-weur-ctf-h1", &cp(5), now).is_ok());
        assert!(hand("pub-weur-ctf-h1", &cp(9), now).is_ok());
        assert_eq!(hand("pub-weur-ctf-h2", "{not json", now), Err("not a checkpoint"));
        assert_eq!(hand("pub-weur-ctf-h3", &serde_json::json!({ "v": 1, "at": now - 61_000.0, "map": { "id": "x" }, "balls": [], "feat": [], "tick": 5 }).to_string(), now), Err("not a checkpoint"));
        assert_eq!(hand("pub-weur-ctf-h4", &"x".repeat(CHECKPOINT_MAX as usize + 1), now), Err("too big"));
        let got = take("pub-weur-ctf-h1", now).expect("handed");
        assert_eq!(got["tick"], 9);
        assert_eq!(got["balls"][0]["team"], 2);
        assert!(take("pub-weur-ctf-h1", now).is_none(), "once");
        assert!(take("pub-weur-ctf-h2", now).is_none());
    }
}
