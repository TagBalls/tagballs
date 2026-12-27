#![allow(dead_code, unused, static_mut_refs)]

include!(concat!(env!("OUT_DIR"), "/mods.rs"));
// (the module's allocator: small blocks by size class, classes.rs; the native twin keeps the system's)
#[cfg(all(target_arch = "wasm32", not(tb_no_classes)))]
mod classes;
#[cfg(all(target_arch = "wasm32", not(tb_no_classes)))]
#[global_allocator]
static ALLOC: classes::Classes = classes::Classes::new();
// (feats.rs FEATS less replay-keep, copied by build.rs: room_feats)
include!(concat!(env!("OUT_DIR"), "/feats.rs"));
pub mod net {
    /// where the room runs (custom.rs's room info): a page
    pub fn runs_on() -> &'static str {
        "browser"
    }
}

// (tb.pathTo for a League match on this room, brain-wasm/src/path_to.rs: src/server/pathTo.ts)
#[path = "../../brain-wasm/src/path_to.rs"]
mod path_to;
use room::Room;
use serde_json::Value;
use session::{Seat, Sent, TickOut, View};

#[cfg(target_arch = "wasm32")]
#[link(wasm_import_module = "env")]
extern "C" {
    /// the page's: a panic's message (UTF-8) before the trap
    fn room_panic(ptr: *const u8, len: usize);
    fn brain_panic(ptr: *const u8, len: usize);
}

/// a page's connection: its ball's seat is in `seats` (by `pid`), what it asked of its snapshots, its outbox
struct Conn {
    id: usize,
    pid: u8,
    view: View,
    out: Vec<u8>,
    gone: bool,
}

struct Boundary {
    room: Room,
    /// the room's id, the name it shows, its region (the pages' room info)
    name: String,
    title: String,
    region: String,
    /// the base's init message (net.rs's `init`: each join's written over it)
    init: Value,
    /// the Rust brain in this instance (bots 1), while the room's game is one it plays; refused: the page's channel
    brain: Option<brain_rs::world::World>,
    /// (brain_rs degrade.rs) the page asked for refused games played worse by this brain (`brainDegrade` at open),
    /// never handed to its channel
    brain_degrade: bool,
    brain_no: bool,
    brain_seed: u32,
    brain_out: Vec<u8>,
    seats: Vec<Seat>,
    conns: Vec<Conn>,
    next_conn: usize,
    sent: Sent,
    ping: pingsplit::PingSplit,
    wire_keys: u64,
    map_seen: String,
    /// the last step's messages and snapshot (each viewer's share read from it)
    tick: Option<TickOut>,
    coded: Vec<u8>,
    scratch: wire::Scratch,
    fr: Vec<u8>,
    /// a room nobody connects to whose page reads only what was said and the events (the editor's bot playtest):
    /// with no connection, each tick's messages are the state when it changed, the events, the end and lines said to
    /// everyone (`light`), with no players list, scoreboard or snapshot copy; room_snap reads the room's own snapshot
    headless: bool,
    light: Vec<String>,
    /// (a hosted game taken over from a checkpoint, room_load) the next host's line ("<name> is the host now."), told
    /// to each person who joins until `note_until` (roomCheckpoint.ts restoreRoom's note)
    note: Option<String>,
    note_until: f64,
    /// (a hosted game) the page answers the room's map asks (room_map_asks, room_map) instead of "none"
    maps: bool,
}

static mut B: Option<Boundary> = None;
static mut BUF: Vec<u8> = Vec::new();
static mut OUT: Vec<u8> = Vec::new();

fn hook() {
    #[cfg(target_arch = "wasm32")]
    std::panic::set_hook(Box::new(|info| {
        let msg = info.to_string();
        unsafe { room_panic(msg.as_ptr(), msg.len()) };
    }));
}
fn b() -> &'static mut Boundary {
    unsafe { B.as_mut() }.expect("room_open first")
}
fn buf() -> &'static [u8] {
    unsafe { &BUF[..] }
}
fn out(v: Vec<u8>) -> u32 {
    unsafe {
        OUT = v;
        OUT.len() as u32
    }
}
/// the answer's buffer, emptied, its room kept (a call every tick makes nothing new)
fn out_buf() -> &'static mut Vec<u8> {
    let o = unsafe { &mut OUT };
    o.clear();
    o
}
/// a frame for a page's outbox (room_take's form)
fn push(o: &mut Vec<u8>, op: u8, d: &[u8]) {
    o.push(op);
    o.extend_from_slice(&(d.len() as u32).to_le_bytes());
    o.extend_from_slice(d);
}

impl Boundary {
    /// Room.info as this room's pages get it (session.rs room_info), with the name it shows
    fn info(name: &str, title: &str, region: &str, room: &Room) -> Value {
        let mut i = session::room_info(name, room, region, None);
        // (the room's settings as they are now (a scenario's rules, the bots' level), as a TypeScript room's info() has
        // them; the limits and the map as room_info worked them out)
        if let (Some(live), true) = (room.settings_now().as_object(), i["settings"].is_object()) {
            for (k, v) in live {
                if !matches!(k.as_str(), "timeLimitMin" | "capLimit" | "mercy" | "mapId") && !(!room.private() && matches!(k.as_str(), "title" | "bots")) {
                    i["settings"][k] = v.clone();
                }
            }
        }
        // (a private game's password, as room.ts info() says it: locked)
        if i["settings"].is_object() {
            i["settings"]["locked"] = (!room.custom.password.is_empty()).into();
        }
        if !room.duel.line {
            // (a local game's name, the page's, as host.ts makeRoom names a local room: Practice, Sandbox, Fitting room)
            i["name"] = title.into();
            if !room.private() && i["settings"].is_object() {
                i["settings"]["title"] = title.into();
            }
        }
        i
    }
    fn conn(&mut self, id: usize) -> Option<&mut Conn> {
        self.conns.iter_mut().find(|c| c.id == id && !c.gone)
    }
}

/// room for an n-byte input; the page writes it there
#[no_mangle]
pub extern "C" fn room_buf(n: usize) -> *mut u8 {
    unsafe {
        BUF.clear();
        BUF.resize(n, 0);
        BUF.as_mut_ptr()
    }
}
/// where the last answer's bytes are, and how many
#[no_mangle]
pub extern "C" fn room_out() -> *const u8 {
    unsafe { OUT.as_ptr() }
}
#[no_mangle]
pub extern "C" fn room_out_len() -> u32 {
    unsafe { OUT.len() as u32 }
}

/// a room from its map (buffer: JSON {map, base, teams, name, title, region}); 0 opened, -1 a bad message, -2 the room
/// refused the map (room.rs room_gate: this engine can't play it; the word, "map engine", at room_out, room_out_len):
/// no room is made, and the one before it, if any, is left as it was
#[no_mangle]
pub extern "C" fn room_open(seed: u32, bots: u32) -> i32 {
    hook();
    let Ok(mut js) = serde_json::from_slice::<Value>(buf()) else { return -1 };
    if !js["map"].is_object() || !js["base"].is_object() {
        return -1;
    }
    let teams: Vec<u8> = js["teams"].as_array().map_or(vec![], |a| a.iter().filter_map(|t| t.as_u64().map(|t| t as u8)).collect());
    let mut base = js["base"].take();
    if seed != 0 {
        base["seed0"] = seed.into();
    }
    let mut room = match Room::from_map(&js["map"], &base, &teams) {
        Ok(r) => r,
        Err(why) => {
            out(why.as_bytes().to_vec());
            return -2;
        }
    };
    // (a recording's replay: no `rated` messages, as a recording made before they were logged, compare.rs; a page's room
    // (`rated` in the JSON) says them as a local TypeScript room does)
    room.no_rated = js["rated"] != true;
    // (`brainNow`: the bots' brain answers inside its send (this instance's, or the page's TypeScript bots), so the
    // state goes before each step's inputs, as a local TypeScript room's (room.ts brainNow); a recording's replay leaves
    // it at the step's end, as the recorder's room had it)
    room.brain_now = js["brainNow"] == true;
    let brain_seed = if seed != 0 { seed } else { base["seed0"].as_u64().unwrap_or(1) as u32 };
    let brain_degrade = js["brainDegrade"] == true;
    let brain = (bots != 0).then(|| new_brain(brain_seed, brain_degrade));
    let s = |k: &str, d: &str| js[k].as_str().unwrap_or(d).to_string();
    let init = room.next.base["init"].clone();
    unsafe {
        B = Some(Boundary {
            room,
            name: s("name", "local"),
            title: s("title", "Practice"),
            region: s("region", "local"),
            init,
            brain,
            brain_degrade,
            brain_no: false,
            brain_seed,
            brain_out: vec![],
            seats: vec![],
            conns: vec![],
            next_conn: 1,
            sent: Sent::default(),
            ping: Default::default(),
            wire_keys: 0,
            map_seen: String::new(),
            tick: None,
            coded: vec![],
            scratch: Default::default(),
            fr: vec![],
            headless: js["headless"] == true,
            light: vec![],
            note: None,
            note_until: 0.0,
            maps: js["maps"] == true,
        });
    }
    0
}

#[no_mangle]
pub extern "C" fn room_close() {
    unsafe {
        B = None;
        BUF = Vec::new();
        OUT = Vec::new();
    }
}

/// the page's clock as messages and joins read it (Date.now(); Room.now_ms): set before them
#[no_mangle]
pub extern "C" fn room_now(now_ms: f64) {
    b().room.now_ms = now_ms;
}
/// the step's day (Date.now() during the step: a featured mode's day, records.rs): set before each step
#[no_mangle]
pub extern "C" fn room_day(day_ms: f64) {
    b().room.rec.day_ms = day_ms;
}

/// an account's facts as a recording's join gives them (compare.rs's join)
fn join_facts(room: &mut Room, id: u8, j: &Value) {
    let Some(i) = room.index_of(id) else { return };
    if let Some(ip) = j["ip"].as_str() {
        room.set_net(i, ip, "");
    }
    let e = &mut room.players[i].ext;
    if let Some(a) = j["addr"].as_str() {
        e.rec.ip = a.to_string();
    }
    e.rec.stats_off = j["statsOff"].as_bool() == Some(true);
    e.pet = j["pet"].as_str().filter(|x| *x != "none").map(String::from);
    e.mark = j["mark"].as_str().unwrap_or(marks::FREE_MARK).to_string();
    e.mark_tint = j["markTint"].as_str().map(String::from);
    e.ratings = room::ratings_of(&j["ratings"]);
    e.created = j["created"].as_f64();
    e.friends = j["friends"].as_array().map_or(vec![], |a| a.iter().filter_map(|x| x.as_i64()).collect());
}

/// a person joining (buffer: JSON as a recording's join): its id, 0 refused (the reason at room_out), -1 a bad message
#[no_mangle]
pub extern "C" fn room_join() -> i32 {
    let Ok(j) = serde_json::from_slice::<Value>(buf()) else { return -1 };
    let room = &mut b().room;
    let now = room.now_ms;
    // (room.ts mayEnter: voted out a few minutes ago, votekick.rs; a private game's password, custom.rs)
    if let Some(why) = room.may_enter(j["userId"].as_i64(), "", now).or_else(|| room.custom_refuses(j["pw"].as_str().unwrap_or(""), false).map(String::from)) {
        out(why.into_bytes());
        return 0;
    }
    let team = j["team"].as_u64().map(|t| t as u8);
    let got = room.join_seat(j["name"].as_str().unwrap_or(""), None, team, j["key"].as_str().map(String::from), j["cap"].as_bool() == Some(true), j["userId"].as_i64(), j["seat"].as_str(), j["matched"].as_bool() == Some(true));
    let id = match got {
        Ok(id) => id,
        Err(why) => {
            out(why.as_bytes().to_vec());
            return 0;
        }
    };
    join_facts(room, id, &j);
    id as i32
}

/// A person joining as a socket would (net.rs join_ws for a room made by joining): a ball of its own (the team asked
/// for, else the room's pick; a spectator once the teams are full), its account's facts (session.rs apply_user; a
/// guest's name the room's "Some Ball NN" and level 0), its seat, its init. Buffer: JSON {user, team, spectate, key,
/// gid}. The connection's id, or 0 refused (the reason at room_out), -1 a bad message.
#[no_mangle]
pub extern "C" fn room_connect() -> i32 {
    let Ok(j) = serde_json::from_slice::<Value>(buf()) else { return -1 };
    let bd = b();
    let room = &mut bd.room;
    let user = &j["user"];
    // (an account: id 1 and up; a guest has none, its name the page's (`name`, the local game's "You") or the room's)
    let uid = user["id"].as_i64().filter(|&u| u > 0);
    let now = room.now_ms;
    // (a hosted game (W6): the relay's tag for the person, or the LAN address, as host.ts reads cf-connecting-ip: bans
    // by network, room.ts mayEnter)
    let ip = j["ip"].as_str().unwrap_or("").to_string();
    if let Some(why) = room.may_enter(uid, &ip, now) {
        out(why.into_bytes());
        return 0;
    }
    if let Some(why) = room.custom_refuses(j["pw"].as_str().unwrap_or(""), user["admin"] == true || user["mod"] == true || j["owner"] == true) {
        out(why.as_bytes().to_vec());
        return -2;
    }
    let gid = j["gid"].as_str().map(String::from);
    // (a group's seat for this person (the page asked the group, host.ts groupSeat; its settings left out, as a hosted
    // game's host keeps its own), and the group's code: groups.rs)
    let gseat = j["seat"].is_object().then(|| room::groups::parse_seat(&serde_json::json!({ "seat": j["seat"] }))).flatten();
    let gcode = j["group"].as_str().map(String::from);
    let spectate = j["spectate"].as_bool() == Some(true);
    // (the same account, or a guest's same browser id, takes over the ball that's already here: a second tab, or the
    // page back after a dropped connection (its seat held, room_hold); the old page is told why and closed: host.ts
    // connect, Room.takeOver)
    let here = match (uid, &gid) {
        (Some(u), _) => room.players.iter().find(|p| p.bot.is_none() && p.ext.user_id == Some(u)).map(|p| p.id),
        (None, Some(g)) => {
            let k = format!("g:{g}");
            room.players.iter().find(|p| p.bot.is_none() && !p.spare && p.ext.user_id.is_none() && p.ext.key.as_deref() == Some(k.as_str())).map(|p| p.id)
        }
        _ => None,
    }
    .filter(|_| j["key"].is_null());
    if let Some(pid) = here {
        return take_seat(bd, pid, &j, uid, &ip, gid, gseat, gcode, spectate);
    }
    // (a guest in a group: the name the group knows them by, if nobody here has it: host.ts)
    let name = match user["display"].as_str().filter(|d| !d.is_empty()).or_else(|| uid.and(user["name"].as_str())).or_else(|| j["name"].as_str()) {
        Some(n) => n.to_string(),
        None => match gseat.as_ref().and_then(|g| g.name.clone()).filter(|n| room.group_name_free(n)) {
            Some(n) => n,
            None => room.guest_name(),
        },
    };
    let key = j["key"].as_str().map(String::from).or_else(|| uid.map(|u| format!("u:{u}"))).or_else(|| gid.as_ref().map(|g| format!("g:{g}")));
    let staff = [user["admin"].as_bool(), user["mod"].as_bool(), user["staff"].as_bool()].iter().any(|b| *b == Some(true));
    // (a group's seat, if that team still has one: host.ts seatTeam)
    let team = if spectate { Some(0) } else { j["team"].as_u64().map(|t| t as u8).or_else(|| gseat.as_ref().and_then(|g| room.group_team(g, gcode.as_deref().unwrap_or("")))) };
    let pid = match room.join_seat(&name, None, team, key, !staff, uid, None, false) {
        Ok(pid) => pid,
        Err(why) => {
            out(if why == "spectators" { room::spectators::SPECTATORS_FULL_MSG } else { "That game is full." }.as_bytes().to_vec());
            return 0;
        }
    };
    let i = room.index_of(pid).unwrap();
    // (a join through a world door: beside that door, server-rs door.rs)
    if let Some(d) = j["door"].as_str() {
        room.door_arrive(i, d);
    }
    let e = &mut room.players[i].ext;
    e.gid = gid.clone();
    if uid.is_some() {
        session::apply_user(e, user);
    } else {
        // (host.ts: a guest's level is 0)
        e.level = 0;
    }
    if j["ip"].is_string() {
        e.rec.ip = ip.clone();
        room.set_net(i, &ip, gid.as_deref().unwrap_or(""));
    }
    let joined = room.players[i].joined;
    let id = bd.next_conn;
    bd.next_conn += 1;
    let mut seat = Seat::new(pid, joined, Some(id));
    // (no `ip`: the page's own seat, no link between it and this room: session.rs catch_up)
    seat.local = !j["ip"].is_string();
    bd.seats.push(seat);
    bd.sent.players_dirty = true;
    let mut o = vec![];
    let (n, t, r) = (bd.name.clone(), bd.title.clone(), bd.region.clone());
    session::init_msg(&mut bd.init, &mut bd.room, pid, &|room: &Room| Boundary::info(&n, &t, &r, room));
    push(&mut o, 1, bd.init.to_string().as_bytes());
    // (taken over from a checkpoint: the next host's line to each person joining in the first minute, after their init)
    if let Some(n) = bd.note.as_ref().filter(|_| bd.room.now_ms < bd.note_until) {
        push(&mut o, 1, serde_json::json!({ "t": "chat", "id": 0, "name": "", "team": 0, "text": n, "toTeam": false, "system": true }).to_string().as_bytes());
    }
    bd.conns.push(Conn { id, pid, view: View::default(), out: o, gone: false });
    // (after the init, as host.ts connect does after addPlayer: the group's leader hosts it, a co-leader gets the host's
    // controls, its tag, its start (groups.rs, custom.rs); then a group's "Start private game" (everyone in, or the
    // timer), asked on every join)
    let room = &mut bd.room;
    if let Some(i) = room.index_of(pid) {
        if let Some(g) = &gseat {
            if g.leader {
                room.group_lead(i);
            }
            if g.cohost {
                room.add_cohost(i);
            }
            if let Some(code) = &gcode {
                room.group_tag(i, code, g.open.clone());
            }
            if let Some(n) = g.start {
                room.start_when(n);
            }
        }
    }
    room.group_arrived(false);
    id as i32
}

/// host.ts JOINED_AGAIN
const JOINED_AGAIN: &str = "You opened this game in another tab.";

/// room_connect for a person whose ball is here already (net.rs join_ws's takeover): a fresh seat on the same ball (its
/// redundant inputs' seq kept), the old page told why and closed, Room.takeOver, the account's look and facts as it has
/// them now, the group's leader, co-leader and tag, watching if it asked to; its init
#[allow(clippy::too_many_arguments)]
fn take_seat(bd: &mut Boundary, pid: u8, j: &Value, uid: Option<i64>, ip: &str, gid: Option<String>, gseat: Option<room::groups::GroupSeat>, gcode: Option<String>, spectate: bool) -> i32 {
    let i = bd.room.index_of(pid).unwrap();
    let joined = bd.room.players[i].joined;
    let id = bd.next_conn;
    bd.next_conn += 1;
    let mut fresh = Seat::new(pid, joined, Some(id));
    fresh.local = !j["ip"].is_string();
    match bd.seats.iter().position(|s| s.pid == pid) {
        Some(k) => {
            fresh.ran_seq = bd.seats[k].ran_seq;
            if let Some(old) = std::mem::replace(&mut bd.seats[k], fresh).conn {
                if let Some(c) = bd.conn(old) {
                    push(&mut c.out, 1, serde_json::json!({ "t": "error", "msg": JOINED_AGAIN }).to_string().as_bytes());
                    push(&mut c.out, 8, &[]);
                    c.gone = true;
                }
            }
        }
        None => bd.seats.push(fresh),
    }
    let room = &mut bd.room;
    room.take_over(i);
    if uid.is_some() {
        session::apply_user(&mut room.players[i].ext, &j["user"]);
    }
    if j["ip"].is_string() {
        room.players[i].ext.rec.ip = ip.to_string();
        room.set_net(i, ip, gid.as_deref().unwrap_or(""));
    }
    if spectate && room.players[i].team != 0 {
        room.set_team(i, 0, false);
    }
    // (no players list unless it changed (the next tick's compare): room.ts takeOver sends none)
    let mut o = vec![];
    let (n, t, r) = (bd.name.clone(), bd.title.clone(), bd.region.clone());
    session::init_msg(&mut bd.init, &mut bd.room, pid, &|room: &Room| Boundary::info(&n, &t, &r, room));
    push(&mut o, 1, bd.init.to_string().as_bytes());
    bd.conns.push(Conn { id, pid, view: View::default(), out: o, gone: false });
    // (the group's leader, co-leader and tag after the init, as host.ts connect does after Room.takeOver)
    let room = &mut bd.room;
    if let (Some(g), Some(i)) = (&gseat, room.index_of(pid)) {
        if g.leader && uid.is_some() {
            room.group_lead(i);
        }
        if g.cohost {
            room.add_cohost(i);
        }
        if let Some(code) = &gcode {
            room.group_tag(i, code, g.open.clone());
        }
    }
    id as i32
}

#[no_mangle]
pub extern "C" fn room_host(conn: u32) -> u32 {
    let bd = b();
    let Some(pid) = bd.conn(conn as usize).map(|c| c.pid) else { return 0 };
    let Some(i) = bd.room.index_of(pid) else { return 0 };
    // (Room.makeHost: the playersDirty only when the host changed)
    let was = bd.room.next.host_id;
    bd.room.group_lead(i);
    if bd.room.next.host_id != was {
        bd.sent.players_dirty = true;
    }
    1
}

/// the map the room plays now: its id (UTF-8) at room_out, its length
#[no_mangle]
pub extern "C" fn room_map_id() -> u32 {
    out(b().room.map_def()["id"].as_str().unwrap_or("").as_bytes().to_vec())
}

/// the ball a connection drives (its id), 0 none
#[no_mangle]
pub extern "C" fn room_pid(conn: u32) -> u32 {
    b().conns.iter().find(|c| c.id == conn as usize && !c.gone).map_or(0, |c| c.pid as u32)
}

/// (a hosted game, W6) the page went without a goodbye: net.rs detach. Room.dropped holds the seat a while for the page
/// to come back (its ball still, no keys; a returning page with the same account or browser id takes it over at
/// room_connect), or lets the ball go (a goodbye, a bot, no key); the connection is forgotten either way.
#[no_mangle]
pub extern "C" fn room_hold(conn: u32) {
    let bd = b();
    let Some(k) = bd.conns.iter().position(|c| c.id == conn as usize) else { return };
    let c = bd.conns.remove(k);
    let Some(s) = bd.seats.iter().position(|s| s.conn == Some(c.id)) else { return };
    let held = bd.room.index_of(bd.seats[s].pid).filter(|&i| bd.room.players[i].joined == bd.seats[s].joined).map_or(false, |i| bd.room.dropped(i));
    if held {
        let seat = &mut bd.seats[s];
        seat.conn = None;
        seat.keys = 0;
        seat.queue.clear();
    } else {
        bd.seats.remove(s);
    }
    // (no players list for a held seat: room.ts dropped sends none; a ball that left changed the list, which the next
    // tick's compare sends)
}

/// (a hosted game, W6, `maps` in room_open's JSON) the maps the room asked for since (a custom map by id: the host's
/// pick, a vote, a list), JSON [[n, id], ...] at room_out: its length. The page answers each with room_map.
#[no_mangle]
pub extern "C" fn room_map_asks() -> u32 {
    let asks: Vec<Value> = b().room.custom_asks().into_iter().map(|(n, id, _)| serde_json::json!([n, id])).collect();
    out(serde_json::to_vec(&asks).unwrap())
}
/// the page's answer to map ask `n` (buffer: the map's JSON, or null: none), as World's answer (custom_map_answer)
#[no_mangle]
pub extern "C" fn room_map(n: u32) {
    let def = serde_json::from_slice::<Value>(buf()).ok().filter(|d| d.is_object());
    b().room.custom_map_answer(n, def);
}

/// (a hosted game, W6) the room's checkpoint for the next host (server/roomCheckpoint.ts's shape, carry.rs's
/// checkpoint, with a hosted game's own parts: its name, password, bans, settings as they are now, the mars balls),
/// marked as the Rust room's: `v` 2 and `eng` "rs", which a page that only has the TypeScript room can't read
/// (parseCheckpoint wants v 1), so a game never moves between the two rooms. `now`: Date.now(); `whole` 1: the map's
/// definition with its id (any map but a built-in one: the page knows which, roomCheckpoint.ts). JSON at room_out.
#[no_mangle]
pub extern "C" fn room_save(now: f64, whole: u32) -> u32 {
    let bd = b();
    let room = &bd.room;
    let mut cp = room.checkpoint(now);
    let def = room.map_def();
    cp["map"] = if whole != 0 { serde_json::json!({ "id": def["id"], "def": def }) } else { serde_json::json!({ "id": def["id"] }) };
    cp["v"] = 2.into();
    cp["eng"] = "rs".into();
    cp["name"] = bd.title.clone().into();
    cp["password"] = room.custom.password.clone().into();
    cp["bannedIps"] = serde_json::json!(room.staff.banned_ips);
    let (t, c, m) = room.limits();
    let mut st = room.settings_now().clone();
    if st.is_object() {
        st["timeLimitMin"] = t.into();
        st["capLimit"] = c.into();
        st["mercy"] = m.into();
    }
    cp["settings"] = st;
    let r3 = |v: f64| (v * 1000.0).round() / 1000.0;
    if !room.mars.is_empty() {
        cp["mars"] = room.mars.iter().map(|m| {
            let b = &room.sim.bodies[m.h as usize];
            serde_json::json!({ "x": r3(b.px), "y": r3(b.py), "vx": r3(b.vx), "vy": r3(b.vy) })
        }).collect();
    }
    out(serde_json::to_vec(&cp).unwrap())
}

/// (a hosted game, W6) this room (just opened on the checkpoint's map, its settings in the base) from a Rust room's
/// checkpoint (buffer: its JSON): the clock, score, features and bots now, people as they come back by their key
/// within a minute (carry.rs restore), its password and bans, the mars balls. `now`: Date.now(). Each person coming
/// back hears `note` (the buffer's `note`: "<name> is the host now.") as roomCheckpoint.ts restoreRoom says it.
/// 1 done, 0 not a Rust room's checkpoint.
#[no_mangle]
pub extern "C" fn room_load(now: f64) -> u32 {
    let Ok(j) = serde_json::from_slice::<Value>(buf()) else { return 0 };
    let cp = &j["cp"];
    if cp["v"].as_u64() != Some(2) || cp["eng"] != "rs" || !cp["balls"].is_array() || !cp["feat"].is_array() || !cp["tick"].is_number() {
        return 0;
    }
    let bd = b();
    let room = &mut bd.room;
    // (the bots as roomCheckpoint.ts restoreRoom adds them: Room.addBot's own pick of a name first (a draw of the room's
    // random, as the TypeScript room's), then the checkpoint's name; carry.rs restore names them at once)
    let mut rest = cp.clone();
    let bots: Vec<Value> = cp["balls"].as_array().map_or(vec![], |a| a.iter().filter(|b| b["bot"] == true).cloned().collect());
    rest["balls"] = Value::Array(cp["balls"].as_array().map_or(vec![], |a| a.iter().filter(|b| b["bot"] != true).cloned().collect()));
    room.restore(&rest, now);
    for bt in &bots {
        let team = bt["team"].as_u64().unwrap_or(0);
        if team != 1 && team != 2 {
            continue;
        }
        let pick = room.bot_name();
        let Some(id) = room.add_bot(team as u8, &pick) else { continue };
        let Some(i) = room.index_of(id) else { continue };
        room.players[i].name = bt["name"].as_str().unwrap_or("Bot").chars().take(24).collect();
        room.carried_place(i, bt);
    }
    if let Some(pw) = cp["password"].as_str() {
        room.custom.password = pw.chars().take(40).collect();
    }
    if let Some(list) = cp["bannedIps"].as_array() {
        for n in list.iter().filter_map(|x| x.as_str()).take(200) {
            if !room.staff.banned_ips.iter().any(|x| x == n) {
                room.staff.banned_ips.push(n.to_string());
            }
        }
    }
    if let Some(ms) = cp["mars"].as_array() {
        let (w, h) = (room.w as f64, room.h as f64);
        for (k, m) in ms.iter().enumerate() {
            let Some(b) = room.mars.get(k).map(|b| b.h) else { break };
            let (Some(x), Some(y)) = (m["x"].as_f64(), m["y"].as_f64()) else { continue };
            room.sim.set_transform(b, x.clamp(0.0, w), y.clamp(0.0, h), 0.0);
            room.sim.set_velocity(b, m["vx"].as_f64().unwrap_or(0.0), m["vy"].as_f64().unwrap_or(0.0));
        }
    }
    bd.note = j["note"].as_str().map(String::from);
    bd.note_until = now + 60_000.0;
    bd.sent.players_dirty = true;
    1
}
/// a frame from a page (buffer: its payload; op 1 text, 2 binary): 0 taken, -1 no such connection or a bad message
#[no_mangle]
pub extern "C" fn room_in(conn: u32, op: u32) -> i32 {
    let bd = b();
    let Some(k) = bd.conns.iter().position(|c| c.id == conn as usize && !c.gone) else { return -1 };
    let pid = bd.conns[k].pid;
    match op {
        2 => {
            let Some(seat) = bd.seats.iter_mut().find(|s| s.pid == pid && s.conn == Some(conn as usize)) else { return -1 };
            // (a teammates' aim message, server-rs teamaim.rs: beside the room's state, never an input)
            if room::teamaim::is_aim(buf()) {
                bd.room.team_aim_in(pid, buf());
                return 0;
            }
            session::on_binary(buf(), seat, &mut bd.conns[k].view, bd.room.tick);
            0
        }
        1 => {
            let Ok(m) = serde_json::from_slice::<Value>(buf()) else { return -1 };
            // (the page's clock, room_now's)
            let now = bd.room.now_ms;
            let ck = move || now;
            let cx = session::TextCtx { name: &bd.name, clock: &ck, wt: &|| None };
            if let Some(a) = session::on_text(&m, pid, &mut bd.conns[k].view, &mut bd.room, &mut bd.ping, &mut bd.wire_keys, &cx) {
                push(&mut bd.conns[k].out, 1, a.as_bytes());
            }
            0
        }
        _ => -1,
    }
}

/// the frames for a page since its last take (op, len, bytes each) at room_out: their total length
#[no_mangle]
pub extern "C" fn room_take(conn: u32) -> u32 {
    let bd = b();
    // (the outbox and the answer's buffer change places: the outbox keeps the old buffer's room, so a tick's frames
    // make nothing new once the buffers have grown)
    let o = out_buf();
    if let Some(c) = bd.conns.iter_mut().find(|c| c.id == conn as usize) {
        std::mem::swap(o, &mut c.out);
    }
    // (a page told why it's out and closed: forgotten once its last frames are taken)
    bd.conns.retain(|c| !(c.gone && c.out.is_empty()));
    o.len() as u32
}

/// the page went: its ball leaves (a local game has nobody to hold the seat for)
#[no_mangle]
pub extern "C" fn room_disconnect(conn: u32) {
    let bd = b();
    let Some(k) = bd.conns.iter().position(|c| c.id == conn as usize) else { return };
    let c = bd.conns.remove(k);
    let Some(s) = bd.seats.iter().position(|s| s.conn == Some(c.id)) else { return };
    let seat = bd.seats.remove(s);
    if let Some(i) = bd.room.index_of(seat.pid).filter(|&i| bd.room.players[i].joined == seat.joined) {
        bd.room.remove_player(i);
    }
    bd.sent.players_dirty = true;
}

/// a bot on a team (the room's level), named by the buffer (UTF-8; empty: the room's own pick, Room.addBot's): its
/// id, 0 none
#[no_mangle]
pub extern "C" fn room_add_bot(team: u32) -> i32 {
    let room = &mut b().room;
    let name = std::str::from_utf8(buf()).ok().filter(|n| !n.is_empty()).map(String::from).unwrap_or_else(|| room.bot_name());
    room.add_bot(team as u8, &name).map_or(0, |id| id as i32)
}

/// a ball leaving: 1 gone, 0 no such ball
#[no_mangle]
pub extern "C" fn room_leave(id: u32) -> i32 {
    let room = &mut b().room;
    match room.index_of(id as u8) {
        Some(i) => {
            room.remove_player(i);
            1
        }
        None => 0,
    }
}
/// a connection closed without a goodbye: a held seat (seathold.rs)
#[no_mangle]
pub extern "C" fn room_drop(id: u32) {
    let room = &mut b().room;
    if let Some(i) = room.index_of(id as u8) {
        room.dropped(i);
    }
}
/// the same person again (Room.takeOver)
#[no_mangle]
pub extern "C" fn room_back(id: u32) {
    let room = &mut b().room;
    if let Some(i) = room.index_of(id as u8) {
        room.take_over(i);
    }
}

/// a person's keys for the next step, the input's aim above bit 16 (the recorded games' driver: no seat)
#[no_mangle]
pub extern "C" fn room_keys(id: u32, sent: u32) {
    let room = &mut b().room;
    let keys = sent & 0xffff;
    let Some(i) = room.index_of(id as u8) else { return };
    room.players[i].pw.aim = sent >> 16;
    if room.players[i].bot.is_none() {
        // (Room.queueInput: a change of keys is a sign of life)
        room.heard_keys(i, keys);
        // (a fresh press of Space: the kick tap, at the step's tick, rally.rs)
        if keys & 16 != 0 && room.players[i].keys & 16 == 0 {
            let at = room.tick + 1;
            room.rally_tap(id as u8, at);
        }
    }
    room.players[i].keys = keys;
}

/// a client's message (buffer: JSON) for a ball (the recorded games' driver): 0 taken, -1 a bad message
#[no_mangle]
pub extern "C" fn room_msg(id: u32) -> i32 {
    let Ok(m) = serde_json::from_slice::<Value>(buf()) else { return -1 };
    b().room.on_message(id as u8, &m);
    0
}

/// the brain channel open (1) or not (0), when the page carries it
#[no_mangle]
pub extern "C" fn room_brain_ready(up: u32) {
    if let Some(link) = b().room.brain.as_mut() {
        link.ready = up != 0;
    }
}
/// the brain's keys (buffer: its answer's bytes) heard
#[no_mangle]
pub extern "C" fn room_brain_heard() {
    if let Some(link) = b().room.brain.as_mut() {
        link.heard(buf());
    }
}
/// the step's messages for the brain (kind, len, bytes each), at room_out: their total length
#[no_mangle]
pub extern "C" fn room_brain_out() -> u32 {
    let o = out_buf();
    std::mem::swap(o, &mut b().brain_out);
    o.len() as u32
}
/// where the bots think: 1 in this instance, 0 the page's channel, 2 no bots' brain in the room (yet)
#[no_mangle]
pub extern "C" fn room_brain_where() -> u32 {
    let bd = b();
    if bd.room.brain.is_none() {
        2
    } else if bd.brain.is_some() {
        1
    } else {
        0
    }
}

/// the features this module's room plays, as a Dedicated room names them in /healthz (feats.rs FEATS): JSON at room_out,
/// its length (no room needed)
#[no_mangle]
pub extern "C" fn room_feats() -> u32 {
    out(serde_json::to_vec(FEATS).unwrap())
}

/// the room's tick (the last step's; 0 before the first)
#[no_mangle]
pub extern "C" fn room_tick() -> u32 {
    b().room.tick
}

/// The scenario hooks (W3): what a page's scenario (game/editorPlayCore.ts) puts in place of the TypeScript room's own
/// spawn and bot rules, as data (server-rs scenario.rs): JSON in the buffer, `null` for none. 1 set, 0 bad JSON.
#[no_mangle]
pub extern "C" fn room_hook() -> i32 {
    let Ok(v) = serde_json::from_slice::<Value>(buf()) else { return 0 };
    b().room.scenario = room::scenario::Scenario::from_json(&v);
    1
}

/// A scenario's call on the room between steps (JSON in the buffer), as the page's scenario makes it on a TypeScript
/// room: `{a: 'team', team}` you (the first person) to a team, as room.setTeam(you, team, true); `{a: 'balance'}` the
/// bots again (room.balanceBots); `{a: 'edit', map}` the map changed under the balls (room.editInPlace); `{a: 'go'}`
/// the bot playtest's start (editor/botPlaytestCore.ts: the host's start, then the countdown cut to its last tick); the
/// Fitting room's calls (scenario.rs fit_act) and the Sandbox's (lsb_act). Its answer at room_out: `{ok}`; 0 bad JSON
/// or call. A call before anyone is seated changes the room's info for nobody (act_seen).
#[no_mangle]
pub extern "C" fn room_act() -> u32 {
    let n = act();
    act_seen(b());
    n
}
fn act() -> u32 {
    let Ok(v) = serde_json::from_slice::<Value>(buf()) else { return 0 };
    let bd = b();
    let room = &mut bd.room;
    let ok = match v["a"].as_str() {
        Some("team") => {
            let t = v["team"].as_u64().unwrap_or(0) as u8;
            match room.players.iter().position(|p| p.bot.is_none() && !p.spare) {
                Some(k) if (1..=2).contains(&t) => {
                    room.set_team(k, t, true);
                    true
                }
                _ => false,
            }
        }
        Some("balance") => {
            room.balance_bots();
            true
        }
        // (room.onMessage(host, {t: 'start'}) with nobody seated, then phase countdown ending next tick)
        Some("go") => {
            if room.phase == room::PHASE_WARMUP || room.phase == room::PHASE_ENDED {
                room.start_countdown();
            }
            room.phase = room::PHASE_COUNTDOWN;
            room.phase_ends = room.tick + 1;
            true
        }
        // (dev and tests only: the game over now, the room's own end, as a TypeScript room's endGame(); the page's
        // window.__localRoom.endGame() on a local game this room plays, game/localCore.ts)
        Some("end") => {
            if room.phase == room::PHASE_ENDED {
                false
            } else {
                room.end_game();
                true
            }
        }
        // (the balls stay who and where they are: no players list, as room.ts editInPlace sends none)
        Some("edit") => return out(serde_json::to_vec(&serde_json::json!({ "ok": room.edit_in_place(&v["map"]) })).unwrap()),
        // (the Fitting room's calls, scenario.rs fit_act: look, fitTeam, pop, respawn, celebrate, honk, emote, reset)
        // (you placed at (x, y) at a speed, as a page's test or a scenario moves a ball: body.setTransform and
        // setLinearVelocity on a TypeScript room)
        Some("place") => {
            let Some(k) = room.players.iter().position(|p| p.bot.is_none() && !p.spare && p.alive && p.h >= 0) else { return out(b"{\"ok\":false}".to_vec()) };
            let (x, y) = (v["x"].as_f64().unwrap_or(0.0), v["y"].as_f64().unwrap_or(0.0));
            let h = room.players[k].h;
            room.sim.set_transform(h, x, y, 0.0);
            room.sim.set_velocity(h, v["vx"].as_f64().unwrap_or(0.0), v["vy"].as_f64().unwrap_or(0.0));
            room.players[k].ppx = x;
            room.players[k].ppy = y;
            return out(b"{\"ok\":true}".to_vec());
        }
        // (the tutorial's calls, scenario.rs tut_act: the field set up for a step says the state to everyone now, as
        // tutorialCore.ts broadcasts it; no players list)
        Some(a) if room.scenario.as_ref().is_some_and(|s| s.tut.is_some()) => {
            let Some(ok) = room.tut_act(&v) else { return 0 };
            if a == "tutSetup" {
                let m = serde_json::json!({ "t": "state", "state": room.state_json() }).to_string();
                for c in bd.conns.iter_mut().filter(|c| !c.gone) {
                    push(&mut c.out, 1, m.as_bytes());
                }
            }
            return out(serde_json::to_vec(&serde_json::json!({ "ok": ok })).unwrap());
        }
        // (the Sandbox's calls, scenario.rs lsb_act: the players list goes out only when its bots or your team changed)
        Some(a) if room.scenario.as_ref().is_some_and(|s| s.sb.is_some()) => {
            let Some(ok) = room.lsb_act(&v) else { return 0 };
            if a != "sbBots" && a != "sbTeam" {
                return out(serde_json::to_vec(&serde_json::json!({ "ok": ok })).unwrap());
            }
            ok
        }
        // (the players list goes out when the room changed it: a look shows after the next step, fit_tick)
        Some(a) if room.scenario.as_ref().is_some_and(|s| s.fit.is_some()) => {
            let ok = room.fit_act(&v);
            if a != "fitTeam" {
                return out(serde_json::to_vec(&serde_json::json!({ "ok": ok })).unwrap());
            }
            ok
        }
        _ => return 0,
    };
    bd.sent.players_dirty = true;
    out(serde_json::to_vec(&serde_json::json!({ "ok": ok })).unwrap())
}
/// (a call before anyone is seated: the room's info it changed goes to nobody, as a TypeScript room's broadcast does;
/// whoever comes gets it in their init)
fn act_seen(bd: &mut Boundary) {
    if bd.conns.is_empty() {
        bd.room.admin.room_dirty = false;
    }
}

/// What a page's scenario reads of the room (the peek facade, W3): the tick, the phase, the flag lock, the score, the bots'
/// level, the physics set, and each ball (id, name, bot, team, alive, where it is and its floor, the flag it carries, its
/// keys, powerups taken and the ones it has now; a bot thinking in
/// this instance's brain: the cell its route heads for and whether it plays defense, as the bot playtest reads them of a
/// TypeScript room's bots), JSON at room_out: its length.
#[no_mangle]
pub extern "C" fn room_peek() -> u32 {
    let bd = b();
    let room = &bd.room;
    let brain = bd.brain.as_ref();
    let balls: Vec<Value> = room
        .players
        .iter()
        .map(|p| {
            let at = (p.alive && p.h >= 0).then(|| room.sim.body(p.h)).map(|b| (b.px, b.py));
            // (puOn: the powerups it has now, by name)
            let on: Vec<&str> = room::POWERUPS.iter().enumerate().filter(|(k, _)| p.pu[*k] > room.tick).map(|(_, n)| *n).collect();
            let mut v = serde_json::json!({ "id": p.id, "name": p.name, "bot": p.bot.is_some(), "team": p.team, "alive": p.alive, "x": at.map(|a| a.0), "y": at.map(|a| a.1), "l": p.pw.fl.floor, "carrying": p.carrying, "keys": p.keys, "pu": p.ext.stats.powerups, "puOn": on, "spare": p.spare });
            if let Some((_, bot)) = brain.and_then(|w| w.bots.iter().find(|(id, _)| *id == p.id)) {
                v["route"] = serde_json::json!(bot.path_target);
                v["defense"] = serde_json::json!(bot.role == brain_rs::bot::Role::Defense);
            }
            v
        })
        .collect();
    let st = room.settings_now();
    out(serde_json::to_vec(&serde_json::json!({ "tick": room.tick, "phase": room.phase, "flagLock": room.flag_lock, "score": room.score, "botLevel": st["botLevel"], "physics": st["rules"]["physics"].as_u64().unwrap_or(0), "map": room.map_def()["name"], "players": balls })).unwrap())
}

/// The balls as room_peek gives them, as bytes for a page that reads them often (the bot playtest: every other tick):
/// at room_out, little-endian, `tick u32, phase u8, flagLock u32, n u8`, then per ball `id u8, team u8, flags u8 (1 bot,
/// 2 placed: x and y are its place, 4 defense, 8 spare, 16 route known, 32 alive), carrying i32, keys u32, pu u32,
/// route i32, l u8, x f64, y f64` (36 bytes). Its length. No JSON both ways: the same numbers as room_peek's.
#[no_mangle]
pub extern "C" fn room_balls() -> u32 {
    let bd = b();
    let room = &bd.room;
    let brain = bd.brain.as_ref();
    let o = out_buf();
    o.extend_from_slice(&room.tick.to_le_bytes());
    o.push(room.phase);
    o.extend_from_slice(&room.flag_lock.to_le_bytes());
    o.push(room.players.len().min(255) as u8);
    for p in room.players.iter().take(255) {
        let at = (p.alive && p.h >= 0).then(|| room.sim.body(p.h)).map(|b| (b.px, b.py));
        let bot = brain.and_then(|w| w.bots.iter().find(|(id, _)| *id == p.id)).map(|(_, b)| b);
        let flags = p.bot.is_some() as u8 | (at.is_some() as u8) << 1 | (bot.is_some_and(|b| b.role == brain_rs::bot::Role::Defense) as u8) << 2 | (p.spare as u8) << 3 | (bot.is_some() as u8) << 4 | (p.alive as u8) << 5;
        o.extend_from_slice(&[p.id, p.team, flags]);
        o.extend_from_slice(&p.carrying.to_le_bytes());
        o.extend_from_slice(&p.keys.to_le_bytes());
        o.extend_from_slice(&p.ext.stats.powerups.to_le_bytes());
        o.extend_from_slice(&bot.map_or(-1, |b| b.path_target).to_le_bytes());
        o.push(p.pw.fl.floor);
        let (x, y) = at.unwrap_or((0.0, 0.0));
        o.extend_from_slice(&x.to_le_bytes());
        o.extend_from_slice(&y.to_le_bytes());
    }
    o.len() as u32
}

/// a roster with its map (a roster carries the map only when it changes) for a game the Rust brain doesn't play
fn roster_refused(s: &str, degrade: bool) -> bool {
    let Ok(m) = serde_json::from_str::<Value>(s) else { return false };
    m["t"] == "roster" && m["map"].is_object() && !brain_rs::world::roster_takes(s, degrade)
}

/// this instance's brain: with the page's `brainDegrade`, a game the gate refuses is played worse by it (degrade.rs)
fn new_brain(seed: u32, degrade: bool) -> brain_rs::world::World {
    let mut w = brain_rs::world::World::new(seed);
    w.degrade_on = degrade;
    w
}

/// the brain's messages of the step: into this instance's brain (its answers heard at once, before the next step), or
/// out to the page's channel. A game the instance's brain doesn't play (or its refusal of a bot's level) moves the
/// bots to the page's channel from the next message, the roster again; a new map it plays takes them back (net.rs
/// brain_send's way with the network brain)
fn brain_send(bd: &mut Boundary) {
    let Some(link) = bd.room.brain.as_mut() else { return };
    let outs = std::mem::take(&mut link.out); #[cfg(tb_test_acts)] room::test_room::tap(&outs);
    // (the channel opened again after the room shut it (its bots gone, or a scenario no longer wanting its brain: the
    // Sandbox's bots standing still): its roster carries the map it had. A local TypeScript room opens a new brain then
    // (brainRsLocal.ts: a fresh RsBrain), so this instance's brain starts afresh too, from its seed)
    if let Some(w) = bd.brain.as_ref().filter(|w| w.room.is_some()) {
        let id = w.room.as_ref().map(|r| r.map.def["id"].clone()).unwrap_or_default();
        let again = outs.iter().any(|o| matches!(o, brain::Out::Text(s) if serde_json::from_str::<Value>(s).is_ok_and(|m| m["t"] == "roster" && m["map"].is_object() && m["map"]["id"] == id)));
        if again {
            bd.brain = Some(new_brain(bd.brain_seed, bd.brain_degrade));
        }
    }
    // (a roster for a game this instance's brain doesn't play: the page's channel takes it and the state with it, before
    // the brain hears either, so the TypeScript bots think from this tick as a TypeScript room's would)
    if bd.brain.is_some() && outs.iter().any(|o| matches!(o, brain::Out::Text(s) if roster_refused(s, bd.brain_degrade))) {
        bd.brain = None;
        bd.brain_no = true;
    }
    if bd.brain_no && outs.iter().any(|o| matches!(o, brain::Out::Text(s) if brain_rs::world::roster_takes(s, bd.brain_degrade))) {
        bd.brain_no = false;
        bd.brain = Some(new_brain(bd.brain_seed, bd.brain_degrade));
        link.reset();
        return;
    }
    let mut degraded = false;
    for o in outs {
        let (text, d) = match o {
            brain::Out::Text(s) => (true, s.into_bytes()),
            brain::Out::Bin(v) => (false, v),
        };
        match bd.brain.as_mut() {
            Some(w) => {
                let a = w.on_message(text, &d);
                degraded |= w.degrade_take().is_some_and(|why| why != brain_rs::degrade::PANIC_COPY);
                if !w.ok {
                    bd.brain = None;
                    bd.brain_no = true;
                    link.reset();
                    return;
                }
                if let Some(a) = a {
                    link.heard(&a);
                }
            }
            None => {
                bd.brain_out.push(text as u8);
                bd.brain_out.extend_from_slice(&(d.len() as u32).to_le_bytes());
                bd.brain_out.extend_from_slice(&d);
            }
        }
    }
    // (degrade.rs: one line, once a map, so it is no hidden state)
    if degraded {
        bd.room.system(brain_rs::degrade::NOTE, None);
    }
}

/// (brainNow) the state the last step left, and what came since, to the brain before the step's inputs (room.ts step's
/// brainNow tick), called by the page before each room_step: this instance's brain answers at once; on the page's
/// channel (room_brain_where 0 after it) the page reads room_brain_out and answers with room_brain_heard first.
#[no_mangle]
pub extern "C" fn room_brain_now() {
    let bd = b();
    if !bd.room.brain_now {
        return;
    }
    brain_open(bd);
    bd.room.brain_tick_now();
    brain_send(bd);
}
/// the brain in this instance answers as it hears: its channel is open
fn brain_open(bd: &mut Boundary) {
    if bd.brain.is_some() {
        if let Some(link) = bd.room.brain.as_mut() {
            link.ready = true;
        }
    }
}

/// one tick (with brainNow, after room_brain_now): the seats' inputs, the room's step, then the tick's messages as net.rs step_room makes them for its sockets (session.rs), each connection's into its outbox
#[no_mangle]
pub extern "C" fn room_step() -> u32 {
    let bd = b();
    // (room.ts step: the room runs now, pingsplit.rs)
    bd.ping.note_run(bd.room.now_ms);
    session::play_inputs(&mut bd.room, &mut bd.seats);
    brain_open(bd);
    bd.room.step();
    // (keys the step stopped stay stopped until the next input, as on the Node room: session.rs keys_from_room)
    session::keys_from_room(&bd.room, &mut bd.seats);
    let room = &mut bd.room;
    // (World isn't here: what the room would write to it is dropped, a custom map asked for is answered "none", as
    // net.rs does without World)
    #[cfg(tb_test_acts)] crate::room::test_room::world_keep(room); room.rec.out = None;
    room.kudos.asks.clear();
    room.ranked.open_seats.clear();
    room.golden_asks.clear();
    room.custom.m.noshow.clear();
    room.party.ask = false;
    // (a hosted game's page answers them: room_map_asks)
    if !bd.maps {
        for (n, _, _) in room.custom_asks() {
            room.custom_map_answer(n, None);
        }
    }
    let (n, t, r) = (bd.name.clone(), bd.title.clone(), bd.region.clone());
    let info = |room: &Room| Boundary::info(&n, &t, &r, room);
    for (cid, init) in session::map_inits(&mut bd.room, &bd.seats, &mut bd.map_seen, &info) {
        if let Some(c) = bd.conn(cid) {
            push(&mut c.out, 1, init.as_bytes());
        }
    }
    if let Some(m) = session::room_changed(&mut bd.room, &info) {
        for c in bd.conns.iter_mut().filter(|c| !c.gone) {
            push(&mut c.out, 1, m.as_bytes());
        }
    }
    // (players the room put out, idle.rs: told why and closed; without a connection (the recorded games' driver) the
    // line goes with the tick's, as W1 had it)
    for (pid, joined, msg) in std::mem::take(&mut bd.room.closes) {
        let line = serde_json::json!({ "t": "error", "msg": msg }).to_string();
        match bd.seats.iter().find(|s| s.pid == pid && s.joined == joined).and_then(|s| s.conn) {
            Some(cid) => {
                if let Some(c) = bd.conn(cid) {
                    push(&mut c.out, 1, line.as_bytes());
                    push(&mut c.out, 8, &[]);
                    c.gone = true;
                }
            }
            None => bd.room.out.push((Some(pid), line)),
        }
    }
    // (a ball the room let go: its seat goes)
    let before = bd.seats.len();
    let room = &bd.room;
    bd.seats.retain(|s| room.index_of(s.pid).map_or(false, |i| room.players[i].bot.is_none() && room.players[i].joined == s.joined));
    if bd.seats.len() != before {
        bd.sent.players_dirty = true;
    }
    // (a held step, the game paused: no state for the brain, no scoreboard and no snapshot)
    let held = bd.room.staff.held;
    if !held {
        brain_send(bd);
    }
    // (headless with nobody connected: what the page reads, made from the same parts TickOut::make uses, in its order)
    if bd.headless && bd.conns.is_empty() {
        bd.light.clear();
        for (to, m) in std::mem::take(&mut bd.room.out) {
            if to.is_none() {
                bd.light.push(m);
            }
        }
        if !held {
            let st = session::json_text(&bd.room.tick_state());
            if session::state_news(&st, &bd.sent.last_state, &bd.room) {
                bd.light.push(format!("{{\"t\":\"state\",\"state\":{st}}}"));
                bd.sent.last_state = st;
            }
        }
        let ev: Vec<String> = bd.room.tick_events().iter().filter_map(room::event_json).collect();
        if !ev.is_empty() {
            bd.light.push(format!("{{\"t\":\"ev\",\"tick\":{},\"ev\":[{}]}}", bd.room.tick, ev.join(",")));
        }
        for m in [bd.room.end_out.take(), bd.room.potg_out.take()].into_iter().flatten() {
            bd.light.push(m);
        }
        bd.tick = None;
        return bd.room.tick;
    }
    let mut t = TickOut::make(&mut bd.room, &mut bd.sent, held);
    for c in bd.conns.iter_mut().filter(|c| !c.gone) {
        let Some(s) = bd.seats.iter().find(|s| s.conn == Some(c.id)) else { continue };
        let o = &mut c.out;
        let ev_none = t.texts(&bd.room, s.pid, &mut c.view, &mut |m| push(o, 1, m));
        if t.frame(&bd.room, s, &mut c.view, ev_none, &mut bd.coded, &mut bd.scratch, &mut bd.fr) {
            push(&mut c.out, 2, &bd.fr);
        }
    }
    bd.tick = Some(t);
    // (a scenario's own step after the room's, as a TypeScript room's page checks run after its step: the Fitting room,
    // scenario.rs fit_tick; what it does goes out with the next tick)
    if bd.room.scenario.as_ref().is_some_and(|s| s.fit.is_some()) && bd.room.fit_tick() {
        bd.sent.players_dirty = true;
    }
    // (the Sandbox's, scenario.rs sb_tick: nobody idles out, a Try new stuff row's spot)
    if bd.room.scenario.as_ref().is_some_and(|s| s.sb.is_some()) {
        bd.room.lsb_tick();
    }
    bd.room.tick
}

/// the tick's snapshot body for a ball (0: everyone's), wire 1: its length, the bytes at room_out; 0 while held
#[no_mangle]
pub extern "C" fn room_snap(viewer: u32) -> u32 {
    let bd = b();
    // (headless: the room's own, as the step left it)
    if bd.headless && bd.tick.is_none() {
        return out(if bd.room.staff.held { vec![] } else { bd.room.body.clone() });
    }
    let Some(t) = bd.tick.as_ref().filter(|t| !t.held) else { return out(vec![]) };
    let hidden = if viewer == 0 { vec![] } else { bd.room.hidden_balls(viewer as u8) };
    if !hidden.is_empty() {
        return out(bd.room.body_without_v(&hidden, false));
    }
    let o = out_buf();
    o.extend_from_slice(&t.body);
    o.len() as u32
}

/// the tick's text messages for a ball (0: a spectator's view, what was said to everyone), joined by "\n": their
/// length, the bytes at room_out
#[no_mangle]
pub extern "C" fn room_msgs(viewer: u32) -> u32 {
    let bd = b();
    let o = out_buf();
    // (the messages with "\n" between, written straight into the answer's buffer)
    let mut first = true;
    let mut add = |m: &[u8]| {
        if !std::mem::take(&mut first) {
            o.push(b'\n');
        }
        o.extend_from_slice(m);
    };
    if bd.headless && bd.tick.is_none() {
        for m in &bd.light {
            add(m.as_bytes());
        }
    } else if let Some(t) = bd.tick.as_ref() {
        if viewer == 0 {
            t.texts_all(&mut add);
        } else {
            t.texts(&bd.room, viewer as u8, &mut View::default(), &mut add);
        }
    }
    o.len() as u32
}

// ---- the bot brain's boundary (brain-wasm/src/lib.rs's calls, scope 2's games): one module for the room and the brain

#[cfg(target_arch = "wasm32")]
fn brain_hook() {
    std::panic::set_hook(Box::new(|info| {
        let msg = info.to_string();
        unsafe { brain_panic(msg.as_ptr(), msg.len()) };
    }));
}
#[cfg(not(target_arch = "wasm32"))]
fn brain_hook() {}

struct BrainB {
    world: brain_rs::world::World,
    /// the last map and settings a roster carried (a roster carries the map only when it changes)
    def: Value,
    settings: Value,
}
static mut BB: Option<BrainB> = None;
static mut BBUF: Vec<u8> = Vec::new();
static mut BOUT: Vec<u8> = Vec::new();

fn brain_levels(m: &Value) -> Vec<&str> {
    m["balls"].as_array().into_iter().flatten().filter_map(|b| b["bot"].as_str()).collect()
}

/// a new brain for one room, its random seeded by the page
#[no_mangle]
pub extern "C" fn brain_new(seed: u32) {
    brain_hook();
    unsafe {
        BB = Some(BrainB { world: brain_rs::world::World::new(seed), def: Value::Null, settings: serde_json::json!({}) });
    }
}
/// room for an n-byte message; the page writes it there
#[no_mangle]
pub extern "C" fn brain_buf(n: usize) -> *mut u8 {
    unsafe {
        BBUF.clear();
        BBUF.resize(n, 0);
        BBUF.as_mut_ptr()
    }
}
/// the message in the buffer: a roster (text 1, JSON) or a state (text 0, botBrainWire.ts). Returns the length of
/// the keys at brain_out (0: no answer), or -1: a roster for a game the brain doesn't play (not given to it)
#[no_mangle]
pub extern "C" fn brain_msg(text: u32) -> i32 {
    let b = unsafe { BB.as_mut() }.expect("brain_new first");
    let d = unsafe { &BBUF[..] };
    if text != 0 {
        let Ok(m) = serde_json::from_slice::<Value>(d) else { return 0 };
        if m["t"] == "roster" {
            if m["map"].is_object() {
                b.def = m["map"].clone();
                b.settings = if m["settings"].is_object() { m["settings"].clone() } else { serde_json::json!({}) };
            } else if m["settings"].is_object() {
                b.settings = m["settings"].clone();
            }
            if !(b.def.is_object() && brain_rs::world::plays_any(&b.def, &b.settings, &brain_levels(&m))) {
                return -1;
            }
        }
        b.world.on_message(true, d);
        return 0;
    }
    match b.world.on_message(false, d) {
        Some(o) => unsafe {
            BOUT = o;
            BOUT.len() as i32
        },
        None => 0,
    }
}
/// where the last answer's bytes are
#[no_mangle]
pub extern "C" fn brain_out() -> *const u8 {
    unsafe { BOUT.as_ptr() }
}
/// whether the brain plays the game of the roster in the buffer (JSON: map, settings, balls with their bot levels):
/// 1 yes, 0 no
#[no_mangle]
pub extern "C" fn brain_plays() -> u32 {
    brain_hook();
    let d = unsafe { &BBUF[..] };
    let Ok(m) = serde_json::from_slice::<Value>(d) else { return 0 };
    let settings = if m["settings"].is_object() { m["settings"].clone() } else { serde_json::json!({}) };
    (m["map"].is_object() && brain_rs::world::plays_any(&m["map"], &settings, &brain_levels(&m))) as u32
}
/// the same (brain-wasm's scope 2 build answers both alike)
#[no_mangle]
pub extern "C" fn brain_plays_any() -> u32 {
    brain_plays()
}
/// what the brain's bots are after (a TypeScript room's bot playtest reads it, as room_peek gives it on this room):
/// JSON [{id, route, defense}] at brain_out, its length
#[no_mangle]
pub extern "C" fn brain_peek() -> u32 {
    let v: Vec<Value> = unsafe { BB.as_ref() }.map_or(vec![], |b| b.world.bots.iter().map(|(id, bot)| serde_json::json!({ "id": id, "route": bot.path_target, "defense": bot.role == brain_rs::bot::Role::Defense })).collect());
    unsafe {
        BOUT = serde_json::to_vec(&v).unwrap();
        BOUT.len() as u32
    }
}

/// (tests) panic on purpose, so the page's trap path can be checked
#[no_mangle]
pub extern "C" fn brain_test_panic() {
    brain_hook();
    panic!("room-wasm brain test panic");
}

// The page's predictor (W7, server-rs predict.rs): its own world, stepped by the room's code, one per instance beside
// the room (a page predicting an online game has no room here; a local game's room runs in its worker's instance).
// - `pred_open()` (buffer: JSON {map, base}, room_open's): 0, or -1 a bad message. `pred_unfit()`: what this game needs
//   that the predictor doesn't do yet (UTF-8 at room_out, its length; 0: it fits).
// - `pred_ball(id, team)` (a ball the page hears of: made at 0, 0, disabled), `pred_remove(id)`, `pred_set(id, on, x, y,
//   a, vx, vy, w)` (the page set a ball: enabled, and if so its place and speed), `pred_keys(id, keys, bits)` (what it
//   steps with next: the keys with the aim above bit 16; bits 1 carries a flag, 2 Juke Juice), `pred_power(id, stun,
//   slow, frozen)` (the power ticks its input reads). W8: `pred_pw(id, act, dash, dash_cd, blink, oil, oily, lock, hvy,
//   flags, scale, density, accel, bounce, grapple)` (the ball's BallPower; flags 1 hvOn, 2 action, 4 magnet, 8 repel; bits
//   4 of pred_keys: BallPower.carrier), `pred_hook(id, on, x, y, len, end)`, `pred_mines()` (buffer: f64s n, team, x, y,
//   arm, die, layer, fired or -1, each), `pred_sitters(friction, restitution)` (buffer: f64s n, x, y, die, each),
//   `pred_oil(x, y, until, by, tr, t)`; after a step `pred_ext()` (f64s at room_out, their count: the oil laid, the
//   blinks, the mines gone off: predict.rs Pred.ext), `pred_row()` the row's length, `pred_contacts()` the touching
//   contacts with a ball in them (the knocks' sounds: predict.rs contacts). `pred_tethers()` (buffer: id pairs),
//   `pred_slings()` (buffer: f64s id, at, nx, ny), `pred_tilt(on, x, y, a, from, to, px, py, pa, pto)`: the world's
//   state the page's reconcile sets.
// - `pred_step(tick, phase)`: one tick, then every ball's row at `pred_rows()` (pred_row() f64 each: id, enabled, x, y,
//   angle, vx, vy, w, stun, slow, frozen, then a touch with another ball begun in the step (1/0) and the ball's vx, vy, w,
//   x, y as it began, then its power: predict.rs ROW), `pred_out_len()` rows. `pred_touches()`: the balls each ball touches (bytes at
//   room_out: id, count, ids, newest touch first, as a body's contact list). `pred_read()` the same rows without a step.
// - `pred_snap()` (buffer: a snapshot frame as the page has it after its expanders): set as reconcile sets it with
//   nothing guessed, each ball's keys and bits from it; returns its tick, or -1.
// - `pred_roundtrip()` (buffer: a snapshot frame): 1 decoded and written back the same bytes, 0 not, -1 not a snapshot
//   (the decoder's proof). `pred_close()`.
static mut P: Option<room::predict::Pred> = None;
/// the predictor's map kinds (W9m)
mod pred_maps;
/// gravity maps and floors (W9v)
mod pred_grav;
/// the predictor's egg and big-ball modes (room-wasm-9e)
mod pred_egg;
/// the side predictors' parts (room-wasm-9e)
mod pred_side;
/// the page's side objects: the egg, Volleyball's ball, Boostball's big ball's height (pred-rs)
mod pred_obj;
/// the course solver's calls (runSolverRs.ts: room_sv_*)
mod solve;
/// props: contraptions and the ball pit (tsoff-6b)
mod pred_props;
/// a mode's own balls: Dungeon's and Boss fight's foes (tsoff-6d)
mod pred_foes;
/// Boostball's big ball (tsoff-6d)
mod pred_bb;
/// a ball at rest put to sleep in a predictor opened mid-map (pred-b13)
mod pred_sleep;
fn pred() -> &'static mut room::predict::Pred {
    unsafe { P.as_mut() }.expect("pred_open first")
}

#[no_mangle]
pub extern "C" fn pred_open() -> i32 {
    hook();
    let Ok(js) = serde_json::from_slice::<Value>(buf()) else { return -1 };
    if !js["map"].is_object() || !js["base"].is_object() {
        return -1;
    }
    unsafe { P = Some(room::predict::Pred::open(&js["map"], &js["base"])) };
    0
}
#[no_mangle]
pub extern "C" fn pred_unfit() -> u32 {
    out(pred().unfit().unwrap_or("").as_bytes().to_vec())
}
/// (batch 6 merge) the kinds of game the predictor sets opened in this game (predict.rs Pred::kinds: 1 W9, 2 W9m, 4 W9v,
/// 8 W9g, 16 W9e)
#[no_mangle]
pub extern "C" fn pred_kinds() -> u32 {
    pred().kinds()
}
#[no_mangle]
pub extern "C" fn pred_close() {
    unsafe { P = None };
}
#[no_mangle]
pub extern "C" fn pred_ball(id: u32, team: u32) {
    pred().ball(id as u8, team as u8);
}
/// W9: the button walls' features (u32s at room_out, their count of bytes), then their states (buffer: f64s, -1 none
/// yet) when the page's change (predict_state.rs)
#[no_mangle]
pub extern "C" fn pred_bwalls() -> u32 {
    out(pred().bwall_feats())
}
#[no_mangle]
pub extern "C" fn pred_bwall_states() {
    pred().bwall_states(&buf_f64());
}
/// W9: the hazards' features (u32s at room_out, their count of bytes), then their states (buffer: f64s s, u each; s -1
/// none yet) when the page's change (predict_state.rs)
#[no_mangle]
pub extern "C" fn pred_hazards() -> u32 {
    out(pred().hazard_feats())
}
#[no_mangle]
pub extern "C" fn pred_hazard_states() {
    pred().hazard_states(&buf_f64());
}
/// W9: a mars ball the page made (physics.ts createPuck at 0, 0 with these numbers, then disabled: predict_state.rs)
#[no_mangle]
#[allow(clippy::too_many_arguments)]
pub extern "C" fn pred_mars(id: u32, r: f64, density: f64, friction: f64, restitution: f64, damping: f64, angular_damping: f64) {
    pred().mars_ball(id as u8, r, density, friction, restitution, damping, angular_damping);
}
#[no_mangle]
pub extern "C" fn pred_remove(id: u32) {
    pred().remove(id as u8);
}
#[no_mangle]
#[allow(clippy::too_many_arguments)]
pub extern "C" fn pred_set(id: u32, on: u32, x: f64, y: f64, a: f64, vx: f64, vy: f64, w: f64) {
    pred().set(id as u8, on != 0, x, y, a, vx, vy, w);
}
#[no_mangle]
pub extern "C" fn pred_keys(id: u32, keys: u32, bits: u32) {
    pred().keys(id as u8, keys, bits);
}
// (room-wasm-9g) a ball's top speed share as the page's mode gives it (NaN: none); bits 8, 16, 32 of pred_keys: it holds
// still, coasts, the mode drives it (server-rs predict_modes.rs)
#[no_mangle]
pub extern "C" fn pred_scale(id: u32, s: f64) {
    pred().scale(id as u8, s);
}
// (room-wasm-9g) the abilities both ways: a ball's aim, its AbState (buffer: predict_modes.rs AB f64s), every ball's
// after a step (at room_out, the count of f64s), the world's arrows (buffer: the page's own shots' count, then ARROW
// f64s each) and after a step the arrows if the step changed them (else 0 f64s)
#[no_mangle]
pub extern "C" fn pred_aim(id: u32, aim: u32) {
    pred().aim(id as u8, aim);
}
#[no_mangle]
pub extern "C" fn pred_ab() {
    pred().ab(&buf_f64());
}
#[no_mangle]
pub extern "C" fn pred_abs() -> u32 {
    out(pred().abs().iter().flat_map(|v| v.to_le_bytes()).collect()) / 8
}
#[no_mangle]
pub extern "C" fn pred_arrows() {
    pred().arrows(&buf_f64());
}
#[no_mangle]
pub extern "C" fn pred_arrows_out() -> u32 {
    out(pred().arrows_out().iter().flat_map(|v| v.to_le_bytes()).collect()) / 8
}
#[no_mangle]
pub extern "C" fn pred_power(id: u32, stun: u32, slow: u32, frozen: u32) {
    pred().power(id as u8, stun, slow, frozen);
}
#[no_mangle]
#[allow(clippy::too_many_arguments)]
pub extern "C" fn pred_pw(id: u32, act: u32, dash: u32, dash_cd: u32, blink: u32, oil: u32, oily: u32, lock: u32, hvy: u32, flags: u32, scale: f64, density: f64, accel: f64, bounce: f64, grapple: u32) {
    pred().pw(id as u8, act, dash, dash_cd, blink, oil, oily, lock, hvy, flags, scale, density, accel, bounce, grapple);
}
/// W8b: `pred_pw_sr(id, fuel, chg, bits)`: Rocket's gauge and Spin dash's charge, a snapshot's SNAP_SR_MARK row
#[no_mangle]
pub extern "C" fn pred_pw_sr(id: u32, fuel: u32, chg: u32, bits: u32) {
    pred().pw_sr(id as u8, fuel, chg, bits);
}
#[no_mangle]
pub extern "C" fn pred_hook(id: u32, on: u32, x: f64, y: f64, len: f64, end: u32) {
    pred().hook(id as u8, on != 0, x, y, len, end);
}
/// the buffer as little-endian f64s
fn buf_f64() -> Vec<f64> {
    buf().chunks_exact(8).map(|c| f64::from_le_bytes([c[0], c[1], c[2], c[3], c[4], c[5], c[6], c[7]])).collect()
}
#[no_mangle]
pub extern "C" fn pred_mines() {
    pred().mines(&buf_f64());
}
#[no_mangle]
pub extern "C" fn pred_sitters(friction: f64, restitution: f64) {
    pred().sitters(&buf_f64(), friction, restitution);
}
/// the page's tethers (buffer: ball id pairs as bytes)
#[no_mangle]
pub extern "C" fn pred_tethers() {
    pred().tethers(buf());
}
/// the page's team slings due (buffer: f64s id, at, nx, ny each)
#[no_mangle]
pub extern "C" fn pred_slings() {
    pred().slings(&buf_f64());
}
#[no_mangle]
#[allow(clippy::too_many_arguments)]
pub extern "C" fn pred_tilt(on: u32, x: f64, y: f64, a: f64, from: u32, to: u32, px: f64, py: f64, pa: f64, pto: u32) {
    pred().tilt(on != 0, x, y, a, from, to, px, py, pa, pto);
}
#[no_mangle]
pub extern "C" fn pred_oil(x: i32, y: i32, until: u32, by: u32, tr: u32, t: u32) {
    pred().oil(x as i64, y as i64, until, by as u8, tr != 0, t as u8);
}
/// what else the last step did (predict.rs Pred.ext) as f64s at room_out, their count
#[no_mangle]
pub extern "C" fn pred_ext() -> u32 {
    let e = &pred().ext;
    out(e.iter().flat_map(|v| v.to_le_bytes()).collect()) / 8
}
/// the touching contacts with a ball in them (predict.rs contacts: 11 f64 each) at room_out, their count of f64s
#[no_mangle]
pub extern "C" fn pred_contacts() -> u32 {
    out(pred().contacts().iter().flat_map(|v| v.to_le_bytes()).collect()) / 8
}
/// tag-met: balls a and b's notes as their touch began last (predict.rs met: 10 f64, or none) at room_out, the count
#[no_mangle]
pub extern "C" fn pred_met(a: u32, b: u32) -> u32 {
    out(pred().met(a, b).iter().flat_map(|v| v.to_le_bytes()).collect()) / 8
}
/// Box2D's whole state of the predictor's world at room_out, its length (predict_state.rs world_snapshot: tests)
#[no_mangle]
pub extern "C" fn pred_world_snapshot() -> u32 {
    out(pred().world_snapshot())
}
#[no_mangle]
pub extern "C" fn pred_row() -> u32 {
    room::predict::ROW as u32
}
#[no_mangle]
pub extern "C" fn pred_subs(n: u32, full: u32) {
    pred().subs(n, full != 0);
}
#[no_mangle]
pub extern "C" fn pred_sub_keys(id: u32, k: u32, keys: u32) {
    pred().sub_keys.push((id as u8, k, keys));
}
// `pred_sub_set(id, k, x, y, vx, vy)`: another ball as a between-ticks message had it after the next step's sub-step k
#[no_mangle]
pub extern "C" fn pred_sub_set(id: u32, k: u32, x: f64, y: f64, vx: f64, vy: f64) {
    pred().sub_sets.push((id as u8, k, [x, y, vx, vy]));
}
#[no_mangle]
pub extern "C" fn pred_sub_rows() -> u32 {
    (pred().sub_out.len() / room::predict::SUB_ROW) as u32
}
#[no_mangle]
pub extern "C" fn pred_sub_out() -> *const f64 {
    pred().sub_out.as_ptr()
}
#[no_mangle]
pub extern "C" fn pred_step(tick: u32, phase: u32) -> u32 {
    let p = pred();
    p.step(tick, phase as u8);
    (p.out.len() / room::predict::ROW) as u32
}
#[cfg(feature = "space")]
#[no_mangle]
pub extern "C" fn pred_all3d(on: u32) {
    // (0 today, 1 all3d on the slab, 2 lock)
    crate::engine::set_all3d_mode(on.min(2) as u8);
}
#[cfg(feature = "space")]
#[no_mangle]
pub extern "C" fn pred_jump3d(on: u32) {
    pred().jump3d(on != 0);
}
/// (feature space) a ball's x, y, angle, vx, vy, w, height and vertical speed after the last step, as the room holds them
/// (the proof compares these 8 bit for bit), then the engine's signed height: 9 f64s at room_out
#[cfg(feature = "space")]
#[no_mangle]
pub extern "C" fn pred_j3_row(id: u32) -> u32 {
    let r = &pred().room;
    let Some(p) = r.players.iter().find(|p| p.id == id as u8 && p.h >= 0) else { return out(vec![]) };
    let b = r.sim.body(p.h);
    let a = r.sim.ground.as_ref().and_then(|g| g.air.get(&p.h).copied()).unwrap_or_default();
    // (9th: the engine's own height, signed: under the floor's level on an edge fall, which the room's air state holds a
    // hair over 0. The page draws its own ball's fall from it; nothing steps or sends it)
    let zs = r.eng.as_ref().and_then(|e| e.air_state(p.h)).map_or(a.z, |s| (s[5] - crate::space::BALL_RADIUS) as f64);
    out([b.px, b.py, b.angle, b.vx, b.vy, b.w, a.z, a.vz, zs].iter().flat_map(|v| v.to_le_bytes()).collect())
}
#[no_mangle]
pub extern "C" fn pred_read() -> u32 {
    let p = pred();
    p.read();
    (p.out.len() / room::predict::ROW) as u32
}
#[no_mangle]
pub extern "C" fn pred_rows() -> *const f64 {
    pred().out.as_ptr()
}
#[no_mangle]
pub extern "C" fn pred_out_len() -> u32 {
    (pred().out.len() / room::predict::ROW) as u32
}
/// the balls each ball touches after the last step (predict.rs touches) at room_out, its length
#[no_mangle]
pub extern "C" fn pred_touches() -> u32 {
    out(pred().touches())
}
// W9, one call a step: `pred_in(n)` an aligned buffer of n f64s for the step's input, `pred_go(n)` its n balls applied
// (pred_apply's) and one step (pred_step's) with the step's other effects after the rows (pred_ext's numbers, from
// pred_rows() + rows * pred_row()); `pred_apply(n)` the balls alone (when the world's state goes in between: the
// page's order, balls first), then `pred_step`. The input: tick, phase, then IN_REC numbers per ball: id, keys, bits
// (pred_keys'), what goes in (IN_*), enabled, x, y, angle, vx, vy, w (pred_set's), stun, slow, frozen (pred_power's),
// act, dash, dashCd, blink, oil, oily, lock, hvy, flags, scale, density, accel, bounce, grapple (pred_pw's), a hook
// out, x, y, len, end (pred_hook's); applied in pred_* calls' order: the enabled flag's toggle, set, power, pw, hook,
// keys.
const IN_REC: usize = 33;
const IN_TOGGLE: u32 = 1;
const IN_SET: u32 = 2;
const IN_POWER: u32 = 4;
const IN_PW: u32 = 8;
const IN_HOOK: u32 = 16;
static mut PIN: Vec<f64> = Vec::new();
#[no_mangle]
pub extern "C" fn pred_in(n: usize) -> *mut f64 {
    unsafe {
        let v = &mut *std::ptr::addr_of_mut!(PIN);
        if v.len() < n {
            v.resize(n, 0.0);
        }
        v.as_mut_ptr()
    }
}
#[no_mangle]
pub extern "C" fn pred_in_rec() -> u32 {
    IN_REC as u32
}
fn pred_apply_in(n: usize) {
    pred_apply_recs(n, true);
}
fn pred_apply_recs(n: usize, keys: bool) {
    let v = unsafe { &*std::ptr::addr_of!(PIN) };
    let p = pred();
    for r in v[2..2 + n * IN_REC].chunks_exact(IN_REC) {
        let id = r[0] as u8;
        let m = r[3] as u32;
        if m & IN_TOGGLE != 0 {
            if let Some(i) = p.room.players.iter().position(|x| x.id == id) {
                let h = p.room.players[i].h;
                let on = p.room.sim.body(h).active;
                p.room.sim.set_active(h, !on);
            }
        }
        if m & IN_SET != 0 {
            p.set(id, r[4] != 0.0, r[5], r[6], r[7], r[8], r[9], r[10]);
        }
        if m & IN_POWER != 0 {
            p.power(id, r[11] as u32, r[12] as u32, r[13] as u32);
        }
        if m & IN_PW != 0 {
            p.pw(id, r[14] as u32, r[15] as u32, r[16] as u32, r[17] as u32, r[18] as u32, r[19] as u32, r[20] as u32, r[21] as u32, r[22] as u32, r[23], r[24], r[25], r[26], r[27] as u32);
        }
        if m & IN_HOOK != 0 {
            p.hook(id, r[28] != 0.0, r[29], r[30], r[31], r[32] as u32);
        }
        if keys {
            p.keys(id, r[1] as u32, r[2] as u32);
        }
    }
}
#[no_mangle]
pub extern "C" fn pred_apply(n: usize) {
    pred_apply_in(n);
}
/// the balls' records applied with no step to follow and no keys (tsoff-6c, the set path: what the page set on its
/// world twice between two steps goes in state by state, as the page's own world got it; game/rustPredict.ts sets)
#[no_mangle]
pub extern "C" fn pred_sets(n: usize) {
    pred_apply_recs(n, false);
}
/// the step after pred_apply: the rows, then the ext numbers after them (so pred_out_len is for pred_step only)
fn pred_step_ext() -> u32 {
    let v = unsafe { &mut *std::ptr::addr_of_mut!(PIN) };
    let (tick, phase) = (v[0] as u32, v[1] as u8);
    let p = pred();
    p.step(tick, phase);
    let n = (p.out.len() / room::predict::ROW) as u32;
    p.out.extend_from_slice(&p.ext);
    // (where the rows are, in the input's first number: the page reads them with no other call)
    v[0] = p.out.as_ptr() as usize as f64;
    n
}
#[no_mangle]
pub extern "C" fn pred_go(n: usize) -> u32 {
    pred_apply_in(n);
    pred_step_ext()
}
#[no_mangle]
pub extern "C" fn pred_go_step() -> u32 {
    pred_step_ext()
}
#[no_mangle]
pub extern "C" fn pred_snap() -> i64 {
    pred().snap(buf()).map_or(-1, |t| t as i64)
}
#[no_mangle]
pub extern "C" fn pred_roundtrip() -> i32 {
    match snapdec::decode(buf()) {
        None => -1,
        Some(s) => (snapdec::encode(&s, buf()) == buf()) as i32,
    }
}

// ---- the base, made here: a page's local game opens with no TypeScript room

/// The base a page's local game opens from (server-rs base.rs `game`: room.ts's constructor, GameHost.makeRoom and
/// game/localCore.ts's settings, the constants, the init for nobody), from the map and the page's settings alone.
/// Buffer: JSON {map, isPrivate, settings?, name?, id?, code?, region?, seed?, t0?}. The base's JSON at room_out, its
/// length; 0 for a spec without a map. Any instance (the base's room is made and freed inside the call).
#[no_mangle]
pub extern "C" fn room_base() -> u32 {
    hook();
    let Ok(spec) = serde_json::from_slice::<Value>(buf()) else { return 0 };
    if !spec["map"].is_object() {
        return 0;
    }
    out(room::base::game(&spec).to_string().into_bytes())
}
