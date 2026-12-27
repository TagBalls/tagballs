use serde_json::Value;

/// a gated experiment the room plays: its registry id and the mini-game it is
pub struct Gate {
    pub id: &'static str,
    pub mini: &'static str,
}

pub const GATED: &[Gate] = &[Gate { id: "builder-run", mini: "builder" }];

#[cfg(all(feature = "space", floor_only))]
pub const ROOM_EXPS: &[&str] = &[RAPIER3D];
#[cfg(not(all(feature = "space", floor_only)))]
pub const ROOM_EXPS: &[&str] = &[];
pub const RAPIER3D: &str = "rapier3d";
/// a room marked `rapier3d`: every ball in the 3D engine, locked flat (room.rs j3_begin, j3_engine)
pub fn onespace(room: &crate::room::Room) -> bool {
    room.custom.exp.as_deref() == Some(RAPIER3D) && ROOM_EXPS.contains(&RAPIER3D)
}
/// the page's word for it (custom.rs custom_info `onespace`): the mode its predictor takes before its first tick
pub const ONESPACE_MODE: &str = "lock";
/// a 3D room's `proto` in its info: an old page (any PROTOCOL_VERSION) reads another protocol and reloads (client.ts
/// `outdated`); a page that knows `onespace` subtracts this. Far from any real version, never a real one.
pub const ONESPACE_PROTO_ADD: u32 = 1000;
/// ids that left GATED (their row went to 'everyone'): a mark naming one reads as no mark. Never an id never gated.
pub const RELEASED: &[&str] = &[];

#[cfg(test)]
thread_local! {
    /// tests add their own gated rows here (this thread only)
    pub static TEST_GATED: std::cell::RefCell<Vec<(String, String)>> = const { std::cell::RefCell::new(Vec::new()) };
    /// and their own released ids
    pub static TEST_RELEASED: std::cell::RefCell<Vec<String>> = const { std::cell::RefCell::new(Vec::new()) };
}

/// an id that was gated and is now everyone's
fn released(id: &str) -> bool {
    #[cfg(test)]
    if TEST_RELEASED.with(|t| t.borrow().iter().any(|i| i == id)) {
        return true;
    }
    RELEASED.contains(&id)
}

/// the gated experiment id a map plays, if it is one
pub fn gated_id(def: &Value) -> Option<String> {
    if def["mode"].as_str() != Some("mini") {
        return None;
    }
    let mini = def["mini"].as_str()?;
    if let Some(g) = GATED.iter().find(|g| g.mini == mini) {
        return Some(g.id.to_string());
    }
    #[cfg(test)]
    if let Some(id) = TEST_GATED.with(|t| t.borrow().iter().find(|(_, m)| m == mini).map(|(i, _)| i.clone())) {
        return Some(id);
    }
    None
}

/// an experiment id the room knows
pub fn known(id: &str) -> bool {
    #[cfg(test)]
    if TEST_GATED.with(|t| t.borrow().iter().any(|(i, _)| i == id)) {
        return true;
    }
    GATED.iter().any(|g| g.id == id) || ROOM_EXPS.contains(&id)
}

pub const NOT_ALLOWED: &str = "experiment not allowed";
pub const UNKNOWN: &str = "experiment unknown";

/// why this room may not play this map under this mark (None: it may)
pub fn map_problem(def: &Value, mark: Option<&str>) -> Option<&'static str> {
    match gated_id(def) {
        Some(id) if mark != Some(id.as_str()) => Some(NOT_ALLOWED),
        _ if mark == Some(RAPIER3D) && !flat_map(def) => Some(NOT_ALLOWED),
        _ => None,
    }
}

/// a map the Rapier 3D room plays (rapier3d): no mini-game, no gravity, no terrain rows
pub fn flat_map(def: &Value) -> bool {
    def["mode"].as_str() != Some("mini") && crate::room::gravity::map_gravity(def) <= 0.0 && def["terrain"].as_array().map_or(true, |r| r.is_empty())
}

/// the mark a config from World carries: Ok(None) none, Ok(Some(id)) a known one, Err the reason it is refused
pub fn mark_of(cfg: &Value) -> Result<Option<String>, &'static str> {
    match &cfg["exp"] {
        Value::Null => Ok(None),
        Value::String(s) if known(s) => Ok(Some(s.clone())),
        Value::String(s) if released(s) => Ok(None),
        _ => Err(UNKNOWN),
    }
}

/// a custom game's config from World as the room is made: why it is refused (None: it plays)
pub fn setup_problem(cfg: &Value) -> Option<&'static str> {
    match mark_of(cfg) {
        Err(why) => Some(why),
        Ok(mark) => map_problem(&cfg["map"], mark.as_deref()),
    }
}

/// read once as the room is made (net.rs, after setup_problem passed)
pub fn from_setup(room: &mut crate::room::Room, cfg: &Value) {
    room.custom.exp = mark_of(cfg).ok().flatten();
    // (a Rapier 3D room: today's hop off for the first test, said in the room's settings so the page and its predictor
    // read the same rule (jump 2: off); the room keeps it off, rules.rs set_rules, jump.rs jump_on)
    if onespace(room) {
        room.hop_off();
    }
    // (its world before the first tick, Room::j3_make)
    room.j3_make();
}

/// a staff account's seat (World's ticket: staff, mod or admin; session.rs apply_user), never a bot or a guest
pub fn staff_seat(p: &crate::room::Player) -> bool {
    p.bot.is_none() && p.ext.user_id.is_some() && (p.ext.staff || p.ext.admin)
}

/// the line a non-staff player gets for a start in an experiment room (the page shows the same under its Start)
pub const STAFF_START_MSG: &str = "Staff start experimental games.";

/// may this start a game or a new round? An unmarked room: always. A marked room (an experiment): only with a staff
/// seat in the room, and `by` (the acting player's index, None for the room's own timers) must be staff too. A guest
/// may stay and play the round in progress; with no staff left the room waits in its lobby and closes when idle.
pub fn may_start(room: &crate::room::Room, by: Option<usize>) -> bool {
    if room.custom.exp.is_none() {
        return true;
    }
    if let Some(i) = by {
        if !room.players.get(i).is_some_and(staff_seat) {
            return false;
        }
    }
    room.players.iter().any(staff_seat)
}

/// the room's own check before a switch or an admit
pub fn room_problem(room: &crate::room::Room, def: &Value) -> Option<&'static str> {
    map_problem(def, room.custom.exp.as_deref())
}

#[cfg(test)]
#[path = "expgate_tests.rs"]
mod tests;
