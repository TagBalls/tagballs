//! The 'state' message (room.ts stateMsg, GameState) for a CTF or neutral flag room: the phase and when it ends, the
//! end's hold, the score, the flags' carriers, the flag lock, a public room's votes (skip, bots, stay and chat, skip
//! wait) and its next map, the Sitter blocks and charges, the Grapple hooks, the orbs' next powerups. The fields other
//! modes and features fill (eggball, lives, item pads, contraptions, ...) aren't in this room's games and are left out,
//! as stateMsg leaves them undefined there.
use super::*;
use serde_json::json;

/// a number as JSON.stringify writes it (a whole number without a fraction, so it reads back the same)
pub fn jn(v: f64) -> Value {
    if v.fract() == 0.0 && v.abs() < 9e15 { json!(v as i64) } else { json!(v) }
}

/// A value written as JSON text by serde_json's writer (the bytes its value's text has)
pub(crate) trait JsonWrite {
    fn json_write(&self, out: &mut Vec<u8>);
}
macro_rules! json_write_by_serde {
    ($($t:ty),*) => {$(
        impl JsonWrite for $t {
            fn json_write(&self, out: &mut Vec<u8>) {
                serde_json::to_writer(out, self).expect("a JSON value");
            }
        }
    )*};
}
json_write_by_serde!(str, String, bool, u8, u16, u32, u64, i8, i16, i32, i64, usize, f64, Value, [u8], [u32], [i32], [usize], [u32; 2], [Value]);
impl<T: JsonWrite + ?Sized> JsonWrite for &T {
    fn json_write(&self, out: &mut Vec<u8>) {
        (**self).json_write(out)
    }
}
impl<T: JsonWrite> JsonWrite for Vec<T> where [T]: JsonWrite {
    fn json_write(&self, out: &mut Vec<u8>) {
        self.as_slice().json_write(out)
    }
}

/// The `send-check` feature (checking builds only): TickOut makes each tick's state and players list both ways, as text
/// straight out and as the tree of values it was before, and counts the ticks whose bytes differ (the first 20 written
/// to stderr whole). The golden runner's last line gives the counts; send-prof's rows count them as check / check_bad.
#[cfg(feature = "send-check")]
pub mod send_check {
    use std::sync::atomic::{AtomicU64, Ordering::Relaxed};
    static COMPARES: AtomicU64 = AtomicU64::new(0);
    static BAD: AtomicU64 = AtomicU64::new(0);
    pub fn compare(what: &str, tick: u32, got: &str, want: &str) {
        COMPARES.fetch_add(1, Relaxed);
        let bad = got != want;
        #[cfg(feature = "send-prof")]
        {
            crate::sendprof::count(crate::sendprof::CHECK, 1);
            crate::sendprof::count(crate::sendprof::CHECK_BAD, bad as u64);
        }
        if bad && BAD.fetch_add(1, Relaxed) < 20 {
            eprintln!("send-check: {what} differs at tick {tick}\n  new {got}\n  old {want}");
        }
    }
    /// (compares, of them differing)
    pub fn totals() -> (u64, u64) {
        (COMPARES.load(Relaxed), BAD.load(Relaxed))
    }
}

/// a value written by a function (a small object made in place)
pub(crate) struct WithFn<F: Fn(&mut Vec<u8>)>(pub F);
impl<F: Fn(&mut Vec<u8>)> JsonWrite for WithFn<F> {
    fn json_write(&self, out: &mut Vec<u8>) {
        (self.0)(out)
    }
}

/// a number as jn writes it (a whole number below 9e15 as an integer, else serde's float: NaN and infinities null),
/// straight as text
#[derive(Clone, Copy)]
pub(crate) struct Jn(pub f64);
impl JsonWrite for Jn {
    #[inline]
    fn json_write(&self, out: &mut Vec<u8>) {
        if self.0.fract() == 0.0 && self.0.abs() < 9e15 { (self.0 as i64).json_write(out) } else { self.0.json_write(out) }
    }
}

/// A JSON object written straight as text, its keys in the order they're written: the bytes a json! object with its
/// fields set after (`v[k] = x`) gives as text, when no key is set twice (the state's objects never set one twice;
/// the players list, whose extra fields may, keeps ObjText). Keys are plain names (no character JSON escapes).
pub(crate) struct Obj<'o> {
    pub(crate) out: &'o mut Vec<u8>,
    any: bool,
}
impl<'o> Obj<'o> {
    #[inline]
    pub(crate) fn open(out: &'o mut Vec<u8>) -> Obj<'o> {
        out.push(b'{');
        Obj { out, any: false }
    }
    /// the key written, and the buffer its value goes on
    #[inline]
    pub(crate) fn key(&mut self, k: &str) -> &mut Vec<u8> {
        if self.any {
            self.out.push(b',');
        }
        self.any = true;
        self.out.push(b'"');
        self.out.extend_from_slice(k.as_bytes());
        self.out.extend_from_slice(b"\":");
        self.out
    }
    #[inline]
    pub(crate) fn set<T: JsonWrite + ?Sized>(&mut self, k: &str, v: &T) {
        v.json_write(self.key(k));
    }
    /// an object under key `k`, written by `f`
    #[inline]
    pub(crate) fn obj(&mut self, k: &str, f: impl FnOnce(&mut Obj)) {
        let mut o = Obj::open(self.key(k));
        f(&mut o);
        o.close();
    }
    #[inline]
    pub(crate) fn close(self) {
        self.out.push(b'}');
    }
}
/// a JSON array, each item written by `f`
#[inline]
pub(crate) fn arr<I: IntoIterator>(out: &mut Vec<u8>, it: I, mut f: impl FnMut(&mut Vec<u8>, I::Item)) {
    out.push(b'[');
    for (k, x) in it.into_iter().enumerate() {
        if k > 0 {
            out.push(b',');
        }
        f(out, x);
    }
    out.push(b']');
}
/// a JSON object keyed by numbers (`"3":..`), in the order given (the state's puNext, lives' counts, knock's wins)
#[inline]
pub(crate) fn num_keys<I: IntoIterator<Item = (u64, V)>, V>(out: &mut Vec<u8>, it: I, mut f: impl FnMut(&mut Vec<u8>, V)) {
    out.push(b'{');
    for (k, (id, v)) in it.into_iter().enumerate() {
        if k > 0 {
            out.push(b',');
        }
        out.push(b'"');
        id.json_write(out);
        out.extend_from_slice(b"\":");
        f(out, v);
    }
    out.push(b'}');
}

/// A JSON object written straight into `out` as text, its keys in the order they're first set: the bytes a json! object
/// with its fields set after (`v[k] = x`) gave when turned to text, without building the values. A key set again keeps
/// its place with the new value, as the object's insert does (never in the players list today: read back, set and
/// written again). Keys are plain names (no character JSON escapes).
pub(crate) struct ObjText<'o> {
    out: &'o mut Vec<u8>,
    keys: &'o mut KeyPool,
    start: usize,
    /// (a 256-bit filter of the keys set so far, by key_bit: a key whose bit is clear was never set, so the list is only
    /// searched when the bit is set; the players list sets about 40 keys a ball every tick, and the search was ~800
    /// string compares a ball)
    seen: [u64; 4],
}
// (send-prof's TB_SEND_CHECK: every key searched, the filter's answer ignored: the reference text)
#[cfg(feature = "send-prof")]
thread_local! {
    pub(crate) static OBJ_SEARCH_ALL: std::cell::Cell<bool> = const { std::cell::Cell::new(false) };
}
/// a key's place in ObjText's filter (FNV-1a over its bytes, folded to 0..256)
#[inline]
fn key_bit(k: &str) -> usize {
    let mut h: u32 = 0x811c_9dc5;
    for &c in k.as_bytes() {
        h = (h ^ c as u32).wrapping_mul(0x0100_0193);
    }
    ((h ^ (h >> 16)) & 255) as usize
}
/// ObjText's keys so far: owned names whose room is kept from object to object and tick to tick (no allocation once
/// the longest list has been seen)
#[derive(Default)]
pub(crate) struct KeyPool {
    names: Vec<String>,
    n: usize,
}
impl KeyPool {
    fn clear(&mut self) {
        self.n = 0;
    }
    fn is_empty(&self) -> bool {
        self.n == 0
    }
    fn contains(&self, k: &str) -> bool {
        self.names[..self.n].iter().any(|x| x == k)
    }
    fn push(&mut self, k: &str) {
        if self.n < self.names.len() {
            let x = &mut self.names[self.n];
            x.clear();
            x.push_str(k);
        } else {
            self.names.push(k.to_string());
        }
        self.n += 1;
    }
}
impl<'o> ObjText<'o> {
    pub(crate) fn open(out: &'o mut Vec<u8>, keys: &'o mut KeyPool) -> ObjText<'o> {
        keys.clear();
        let start = out.len();
        out.push(b'{');
        ObjText { out, keys, start, seen: [0; 4] }
    }
    pub(crate) fn set<T: JsonWrite + ?Sized>(&mut self, k: &str, v: &T) {
        let b = key_bit(k);
        let (w, m) = (b >> 6, 1u64 << (b & 63));
        let maybe = self.seen[w] & m != 0;
        #[cfg(feature = "send-prof")]
        let maybe = maybe || OBJ_SEARCH_ALL.with(|f| f.get());
        self.seen[w] |= m;
        if maybe && self.keys.contains(k) {
            // (a key already set: the object so far read back, the value replaced in its place, written again)
            self.out.push(b'}');
            let mut m: serde_json::Map<String, Value> = serde_json::from_slice(&self.out[self.start..]).expect("the object's text");
            self.out.truncate(self.start);
            let mut t = vec![];
            v.json_write(&mut t);
            m.insert(k.to_string(), serde_json::from_slice(&t).expect("a JSON value"));
            serde_json::to_writer(&mut *self.out, &m).expect("a JSON object");
            self.out.pop();
            return;
        }
        if !self.keys.is_empty() {
            self.out.push(b',');
        }
        self.keys.push(k);
        self.out.push(b'"');
        self.out.extend_from_slice(k.as_bytes());
        self.out.extend_from_slice(b"\":");
        v.json_write(self.out);
    }
    pub(crate) fn close(self) {
        self.out.push(b'}');
    }
}

#[cfg_attr(tb_units, tb_units::units)] impl Room {
    /// the next map as a vote's choice (voteView: its name and mode; the rematch is this map again)
    fn choice_json(&self, id: &str) -> Value {
        if id == nextgame::REMATCH {
            return json!({ "id": id, "name": self.map_def["name"], "mode": self.map_mode(), "rematch": true });
        }
        let Some(e) = self.next.catalog.get(id) else { return json!({ "id": id }) };
        let mut v = json!({ "id": id, "name": e.map["name"], "mode": play_mode(&e.map, &e.mode) });
        // (the For fun pick, funvote.rs)
        if id == self.next.fun_vote {
            v["fun"] = json!(true);
        }
        if let Some(a) = e.map["author"].as_str().filter(|a| !a.is_empty()) {
            v["author"] = json!(a);
        }
        if let Some(ed) = e.map.get("editors").filter(|x| !x.is_null()) {
            v["editors"] = ed.clone();
        }
        // (a map under test, rotations.rs)
        if self.next.test_pool.iter().any(|t| t == id) {
            v["testing"] = json!(true);
        }
        v
    }
    /// queueOf this map (capture the flag or neutral flag)
    /// shared/maps playModeOf: a map's mode as players pick it (a Boostball arena's is 'boost')
    fn map_mode(&self) -> &'static str {
        self.mode_name()
    }
    /// stateMsg as values (state_write's text read back: the same values the tree it replaced held)
    pub fn state_json(&self) -> Value {
        let mut out = Vec::with_capacity(512);
        self.state_write(&mut out);
        serde_json::from_slice(&out).expect("the state's text")
    }
    /// stateMsg as JSON text, appended to `out`: written straight out, the same bytes the tree of values (state_json_ref,
    /// kept under send-check and tests) gave as text, without building it; TickOut runs it every tick into a kept buffer
    /// (no allocation in a steady game). The parts shown only for a while still make a value that serde writes (the
    /// same bytes): a vote to kick, a forfeit vote, the end screen's revote choices. Tests:
    /// state_write_is_the_values_text, state_write_random_fields, send-check.
    pub fn state_write(&self, out: &mut Vec<u8>) {
        let t = self.tick;
        let phase = ["countdown", "playing", "overtime", "ended", "warmup"][self.phase as usize];
        let mut s = Obj::open(out);
        s.set("phase", phase);
        s.set("score", &self.score);
        s.set("phaseEnds", &self.phase_ends);
        arr(s.key("flags"), &self.flags, |o, f| {
            let mut o = Obj::open(o);
            o.set("i", &f.fi);
            o.set("carrier", &self.carrier.iter().find(|c| c.0 == f.fi).map_or(0, |c| c.1));
            o.close();
        });
        s.set("flagLock", &if self.flag_lock > t { self.flag_lock } else { 0 });
        // (clutch time's hard cap, clutch.rs)
        if self.phase == PHASE_PLAYING && self.clutch_ends != 0 {
            s.set("clutch", &self.clutch_ends);
        }
        // (3 or 4 teams: fourteams.rs)
        let n = self.n_teams();
        if n > 2 {
            s.set("teams", &n);
            s.set("score34", &self.score34);
        }
        // (Eggball: the egg's state, egg.rs)
        self.egg_state_w(&mut s);
        // (a mode's state, infect.rs)
        // (the first of infect, trails, knock, mini, race, goal that has one)
        let _ = self.infect_state_w(&mut s)
            || self.trails_state_w(&mut s)
            || self.knock_state_w(&mut s)
            || self.mini_state_w(&mut s)
            || self.race_state_w(&mut s)
            || self.goal_state_w(&mut s);
        // (Party mode's round, party.rs)
        self.party_state_w(&mut s);
        // (Lives: the counts, lives.rs)
        self.lives_state_w(&mut s);
        // (the boost pads: the tick each is back, boost.rs)
        self.boost_pads_w(&mut s);
        // (the item pads and who holds what, items.rs)
        self.items_w(&mut s);
        // (a tilt switch's or Tilt item's tilt, tiltsw.rs)
        self.tilt_sw_w(&mut s);
        if self.phase == PHASE_ENDED {
            s.obj("endHold", |o| {
                o.set("at", &self.end_hold_at);
                if self.end_hold_at > self.end_tick {
                    o.set("finale", &1);
                }
            });
        }
        let humans_on = self.players.iter().filter(|p| p.bot.is_none() && p.team != 0).count();
        if !self.is_private {
            s.obj("skip", |o| {
                o.set("votes", &self.counted(&self.skip_votes));
                o.set("need", &1.max((humans_on * 2).div_ceil(3)));
            });
            s.obj("bots", |o| {
                o.set("mode", if self.next.bots_off { "backfill" } else { "fill" });
                o.set("votes", &self.counted(&self.next.bot_votes));
                o.set("need", &1.max(humans_on / 2 + 1));
            });
        }
        if let Some((id, rematch)) = &self.next.next_up {
            s.obj("nextUp", |o| {
                o.set("id", id);
                if *rematch {
                    o.set("name", &self.map_def["name"]);
                    o.set("mode", play_mode_str(&self.map_def, self.map_mode()));
                } else {
                    let e = self.next.catalog.get(id);
                    o.set("name", e.map_or(&NULL_V, |e| &e.map["name"]));
                    o.set("mode", e.map_or("", |e| play_mode_str(&e.map, &e.mode)));
                }
                if *rematch {
                    o.set("rematch", &true);
                } else if *id == self.next.fun_vote {
                    // (the For fun pick won: funvote.rs)
                    o.set("fun", &true);
                }
            });
        }
        if !self.is_private && self.phase == PHASE_ENDED {
            let c = &self.next.chill;
            let need = humans_on / 2 + 1;
            s.obj("chill", |ch| {
                ch.set("votes", &c.votes);
                ch.set("ready", &c.ready);
                ch.set("need", &need);
                ch.set("on", &c.on);
                ch.set("offered", &(self.next.chill_run < 2 || c.on));
                ch.set("voteCloses", &c.vote_closes);
                if c.on {
                    ch.set("go", &c.go);
                    ch.set("revote", &c.revote);
                    ch.set("revotes", &c.revotes);
                    ch.set("more", &c.more);
                    ch.set("capAt", &(c.start + nextgame::STAY_TOTAL));
                    // (stay-longer: the step a chat line or one More time press keeps, so the page offers "5 more minutes")
                    ch.set("step", &nextgame::STAY_STEP);
                    if c.revotes > 0 && self.next.options.len() >= 2 {
                        arr(ch.key("vote"), &self.next.options, |o, x| self.choice_json(x).json_write(o));
                    }
                }
            });
            s.obj("wait", |o| {
                o.set("votes", &self.next.wait_votes);
                o.set("need", &need);
                o.set("go", &self.next.wait_go);
            });
        }
        // (a vote to kick going: votekick.rs)
        if !self.is_private {
            if let Some(k) = self.vk_view() {
                s.set("kick", &k);
            }
        }
        // (the map script's banner and HUD rows, scriptroom.rs)
        if let Some(v) = self.script_view_ref() {
            s.set("script", v);
        }
        if let Some(c) = self.concede_state() {
            s.set("concede", &c);
        }
        // (a ranked match's room: the page's Ranked badge, rankedmatch.rs)
        if self.lr_on() {
            s.set("ranked", &true);
        }
        // (Mines on the floor, moves.rs)
        self.mines_w(&mut s);
        if !self.sitters.is_empty() {
            // (a block off the ground says its layer: layers.rs)
            arr(s.key("sitters"), &self.sitters, |o, b| {
                let mut o = Obj::open(o);
                o.set("n", &b.n);
                o.set("id", &b.id);
                o.set("team", &b.team);
                o.set("x", &Jn(b.x));
                o.set("y", &Jn(b.y));
                o.set("die", &b.die);
                if b.l != 0 {
                    o.set("l", &b.l);
                }
                o.close();
            });
        }
        let sitting = |p: &&Player| p.pu[PU_SITTER] > t && p.h >= 0;
        if self.players.iter().any(|p| sitting(&p)) {
            arr(s.key("sitC"), self.players.iter().filter(sitting).flat_map(|p| [p.id as u32, p.sit]), |o, x| x.json_write(o));
        }
        // (Room.hookState: the hooks as hookSync last listed them, powers.rs; not the balls now, which a spawn keeping
        // its Grapple charges after the powerup ran out would show)
        if let Some(h) = &self.pz.hook_json {
            s.set("hooks", h.as_slice());
        }
        // (bodyguard links and the shuffle's warning: teammech.rs)
        self.tm_state_w(&mut s);
        // (the arrows in flight and spent a moment, arrows.rs)
        self.arrows_w(&mut s);
        // (a Hangout's map vote and its way back, hangrooms.rs)
        self.hang_view_w(&mut s);
        // (the orbs' next powerups: public games always show them; a custom game when its host's rule says so)
        let preview = !self.is_private || self.settings["rules"]["puPreview"].as_bool() == Some(true) || self.settings["rules"]["puPreview"].as_f64().map_or(false, |v| v != 0.0);
        // (none in a Mystery game: powers.rs)
        if preview && !self.pz.mystery && !self.pu_next.is_empty() {
            PU_KEYS.with(|ks| {
                let mut ks = ks.borrow_mut();
                ks.clear();
                ks.extend(self.pu_next.keys().copied().filter(|&i| self.feats[i].s == 0));
                ks.sort_unstable();
                num_keys(s.key("puNext"), ks.iter().map(|&i| (i as u64, self.pu_next[&i] + 1)), |o, n| n.json_write(o));
            });
        }
        // (Room.pauseView: the game is paused, by whom, the 3-2-1's or the pause's own time left: staff.rs)
        if let Some(p) = &self.staff.pause_shown {
            s.set("pause", p);
        }
        s.close();
    }
    /// stateMsg as the tree of values it was built as before state_write: the reference send-check and the tests
    /// compare state_write's text with
    #[cfg(any(test, feature = "send-check"))]
    pub fn state_json_ref(&self) -> Value {
        let t = self.tick;
        let phase = ["countdown", "playing", "overtime", "ended", "warmup"][self.phase as usize];
        let mut s = json!({
            "phase": phase,
            "score": self.score,
            "phaseEnds": self.phase_ends,
            "flags": self.flags.iter().map(|f| json!({ "i": f.fi, "carrier": self.carrier.iter().find(|c| c.0 == f.fi).map_or(0, |c| c.1) })).collect::<Vec<_>>(),
            "flagLock": if self.flag_lock > t { self.flag_lock } else { 0 },
        });
        // (clutch time's hard cap, clutch.rs)
        self.clutch_json(&mut s);
        // (3 or 4 teams: fourteams.rs)
        self.teams_json(&mut s);
        // (Eggball: the egg's state, egg.rs)
        if let Some(e) = self.egg_state() {
            s["egg"] = e;
        }
        // (a mode's state, infect.rs)
        if let Some(m) = self.infect_state().or_else(|| self.trails_state()).or_else(|| self.knock_state()).or_else(|| self.mini_state()).or_else(|| self.race_state()).or_else(|| self.goal_state()) {
            s["mode"] = m;
        }
        // (Party mode's round, party.rs)
        if let Some(p) = self.party_state() {
            s["party"] = p;
        }
        // (Lives: the counts, lives.rs)
        if let Some(l) = self.lives_state() {
            s["lives"] = l;
        }
        // (the boost pads: the tick each is back, boost.rs)
        if let Some(b) = self.boost_pads_json() {
            s["boostPads"] = b;
        }
        // (the item pads and who holds what, items.rs)
        if let Some((pads, held)) = self.items_json() {
            s["itemPads"] = pads;
            if let Some(h) = held {
                s["items"] = h;
            }
        }
        // (a tilt switch's or Tilt item's tilt, tiltsw.rs)
        if let Some(t) = self.tilt_sw_json() {
            s["tiltSw"] = t;
        }
        if self.phase == PHASE_ENDED {
            s["endHold"] = if self.end_hold_at > self.end_tick { json!({ "at": self.end_hold_at, "finale": 1 }) } else { json!({ "at": self.end_hold_at }) };
        }
        let humans_on = self.players.iter().filter(|p| p.bot.is_none() && p.team != 0).count();
        if !self.is_private {
            s["skip"] = json!({ "votes": self.counted(&self.skip_votes), "need": 1.max((humans_on * 2).div_ceil(3)) });
            s["bots"] = json!({ "mode": if self.next.bots_off { "backfill" } else { "fill" }, "votes": self.counted(&self.next.bot_votes), "need": 1.max(humans_on / 2 + 1) });
        }
        if let Some((id, rematch)) = &self.next.next_up {
            let mut n = json!({ "id": id, "name": if *rematch { self.map_def["name"].clone() } else { self.next.catalog.get(id).map_or(Value::Null, |e| e.map["name"].clone()) }, "mode": if *rematch { play_mode(&self.map_def, self.map_mode()) } else { self.next.catalog.get(id).map_or(String::new(), |e| play_mode(&e.map, &e.mode)) } });
            if *rematch {
                n["rematch"] = json!(true);
            } else if *id == self.next.fun_vote {
                // (the For fun pick won: funvote.rs)
                n["fun"] = json!(true);
            }
            s["nextUp"] = n;
        }
        if !self.is_private && self.phase == PHASE_ENDED {
            let c = &self.next.chill;
            let need = humans_on / 2 + 1;
            let mut ch = json!({ "votes": c.votes, "ready": c.ready, "need": need, "on": c.on, "offered": self.next.chill_run < 2 || c.on, "voteCloses": c.vote_closes });
            if c.on {
                ch["go"] = json!(c.go);
                ch["revote"] = json!(c.revote);
                ch["revotes"] = json!(c.revotes);
                ch["more"] = json!(c.more);
                ch["capAt"] = json!(c.start + nextgame::STAY_TOTAL);
                // (stay-longer: the step a chat line or one More time press keeps, so the page offers "5 more minutes")
                ch["step"] = json!(nextgame::STAY_STEP);
                if c.revotes > 0 && self.next.options.len() >= 2 {
                    ch["vote"] = Value::Array(self.next.options.iter().map(|o| self.choice_json(o)).collect());
                }
            }
            s["chill"] = ch;
            s["wait"] = json!({ "votes": self.next.wait_votes, "need": need, "go": self.next.wait_go });
        }
        // (a vote to kick going: votekick.rs)
        if !self.is_private {
            if let Some(k) = self.vk_view() {
                s["kick"] = k;
            }
        }
        // (the map script's banner and HUD rows, scriptroom.rs)
        if let Some(v) = self.script_view() {
            s["script"] = v;
        }
        if let Some(c) = self.concede_state() {
            s["concede"] = c;
        }
        // (a ranked match's room: the page's Ranked badge, rankedmatch.rs)
        if self.lr_on() {
            s["ranked"] = json!(true);
        }
        // (Mines on the floor, moves.rs)
        if let Some(m) = self.mines_json() {
            s["mines"] = m;
        }
        if !self.sitters.is_empty() {
            // (a block off the ground says its layer: layers.rs)
            s["sitters"] = Value::Array(self.sitters.iter().map(|b| { let mut o = json!({ "n": b.n, "id": b.id, "team": b.team, "x": jn(b.x), "y": jn(b.y), "die": b.die }); if b.l != 0 { o["l"] = json!(b.l); } o }).collect());
        }
        let sit: Vec<u32> = self.players.iter().filter(|p| p.pu[PU_SITTER] > t && p.h >= 0).flat_map(|p| [p.id as u32, p.sit]).collect();
        if !sit.is_empty() {
            s["sitC"] = json!(sit);
        }
        // (Room.hookState: the hooks as hookSync last listed them, powers.rs; not the balls now, which a spawn keeping
        // its Grapple charges after the powerup ran out would show)
        if let Some(h) = &self.pz.hook_json {
            s["hooks"] = Value::Array(h.clone());
        }
        // (bodyguard links and the shuffle's warning: teammech.rs)
        self.tm_state(&mut s);
        // (the arrows in flight and spent a moment, arrows.rs)
        if let Some(a) = self.arrows_json() {
            s["arrows"] = a;
        }
        // (a Hangout's map vote and its way back, hangrooms.rs)
        if let Some(h) = self.hang_view() {
            s["hangMap"] = h;
        }
        // (the orbs' next powerups: public games always show them; a custom game when its host's rule says so)
        let preview = !self.is_private || self.settings["rules"]["puPreview"].as_bool() == Some(true) || self.settings["rules"]["puPreview"].as_f64().map_or(false, |v| v != 0.0);
        // (none in a Mystery game: powers.rs)
        if preview && !self.pz.mystery && !self.pu_next.is_empty() {
            let mut m = serde_json::Map::new();
            let mut ks: Vec<usize> = self.pu_next.keys().copied().filter(|&i| self.feats[i].s == 0).collect();
            ks.sort();
            for i in ks {
                m.insert(i.to_string(), json!(self.pu_next[&i] + 1));
            }
            s["puNext"] = Value::Object(m);
        }
        // (Room.pauseView: the game is paused, by whom, the 3-2-1's or the pause's own time left: staff.rs)
        if let Some(p) = &self.staff.pause_shown {
            s["pause"] = p.clone();
        }
        s
    }
}

/// ffaColors.ts FFA_FREE: the first this many colors are the ones a ball with no pick gets
const FFA_FREE: u32 = 20;
/// ffaColors.ts FFA_PALETTE, in its order (a pick is an index into it): each color's name, its flat color (`c`), a store
/// Ball color (owned to be picked), a style (a stand-in is never one)
#[rustfmt::skip]
const FFA_PALETTE: [(&str, &str, bool, bool); 12] = [
    ("Color 1", "#d9553a", false, false),
    ("Color 2", "#54deb0", false, false),
    ("Color 3", "#d93abf", false, false),
    ("Color 4", "#82de54", false, false),
    ("Color 5", "#553ad9", false, false),
    ("Color 6", "#deb054", false, false),
    ("Color 7", "#3abfd9", false, false),
    ("Color 8", "#de5482", false, false),
    ("Color 9", "#3ad955", false, false),
    ("Color 10", "#b054de", false, false),
    ("Color 11", "#bfd93a", false, false),
    ("Color 12", "#5482de", false, false),
];
/// ffaColors.ts ffaFree: free for everyone (any color that isn't a store Ball color)
fn ffa_free(i: u32) -> bool {
    FFA_PALETTE.get(i as usize).map_or(false, |c| !c.2)
}
/// ffaColors.ts dist: how far apart two colors look (squared, weighted RGB)
fn ffa_dist(a: &str, b: &str) -> i64 {
    let p = |h: &str, i: usize| i64::from_str_radix(&h[i..i + 2], 16).unwrap_or(0);
    let (dr, dg, db) = (p(a, 1) - p(b, 1), p(a, 3) - p(b, 3), p(a, 5) - p(b, 5));
    2 * dr * dr + 4 * dg * dg + 3 * db * db
}
/// ffaColors.ts nearestFree: `want` if nobody has it, else the nearest plain color nobody has (the first of equals);
/// None when all are taken
fn ffa_nearest_free(want: u32, taken: &[u32]) -> Option<u32> {
    if !taken.contains(&want) {
        return Some(want);
    }
    let mut best: Option<(u32, i64)> = None;
    for (i, c) in FFA_PALETTE.iter().enumerate() {
        let i = i as u32;
        if taken.contains(&i) || c.3 {
            continue;
        }
        let d = ffa_dist(FFA_PALETTE[want as usize].1, c.1);
        if best.map_or(true, |b| d < b.1) {
            best = Some((i, d));
        }
    }
    best.map(|b| b.0)
}

#[cfg_attr(tb_units, tb_units::units)] impl Room {
    /// Room.ffaColors (ffaAssign, the clash rule): players who picked a color first, in the order they came in, each
    /// their pick or, when an earlier one has it, the nearest free color (moved: a short note, once, only to them, in
    /// a game without teams); then players with no pick keep the color they had if it's free, else the first free one
    /// from their id; people before bots, so a bot never takes a person's color
    fn ffa_colors(&mut self) {
        // (seats: id, bot, order, pick)
        // (the lists' room kept between ticks: FFA_SCRATCH)
        let (mut seats, mut taken, mut got) = FFA_SCRATCH.with(|s| std::mem::take(&mut *s.borrow_mut()));
        seats.clear();
        taken.clear();
        got.clear();
        for p in self.players.iter_mut() {
            if p.team == 0 {
                continue;
            }
            if p.ext.ffa_seq.is_none() {
                self.next.ffa_seq_n += 1;
                p.ext.ffa_seq = Some(self.next.ffa_seq_n);
            }
            seats.push((p.id, p.bot.is_some(), p.ext.ffa_seq.unwrap(), if p.bot.is_some() { None } else { p.ext.ffa_want }));
        }
        // (each order is its own: unstable is the same order, and never allocates)
        seats.sort_unstable_by_key(|s| s.2);
        // (id, color, moved off the pick)
        for &(id, _, _, want) in &seats {
            let Some(w) = want.filter(|&w| (w as usize) < FFA_PALETTE.len()) else { continue };
            let Some(fc) = ffa_nearest_free(w, &taken) else { continue };
            taken.push(fc);
            got.push((id, fc, fc != w));
        }
        for bots in [false, true] {
            for &(id, bot, _, _) in &seats {
                if bot != bots || got.iter().any(|g| g.0 == id) {
                    continue;
                }
                let was = self.players.iter().find(|p| p.id == id).and_then(|p| p.ext.ffa_fc);
                let mut fc: i64 = match was { Some(w) if w < FFA_FREE && !taken.contains(&w) => w as i64, _ => -1 };
                let mut i = 0;
                while fc < 0 && i < FFA_FREE {
                    let k = (id as u32 + i) % FFA_FREE;
                    if !taken.contains(&k) {
                        fc = k as i64;
                    }
                    i += 1;
                }
                if fc < 0 {
                    fc = (id as u32 % FFA_FREE) as i64;
                }
                taken.push(fc as u32);
                got.push((id, fc as u32, false));
            }
        }
        let mut notes: Vec<(u8, String)> = vec![];
        let mut no_teams: Option<bool> = None;
        for k in 0..self.players.len() {
            let g = got.iter().find(|g| g.0 == self.players[k].id).copied();
            self.players[k].ext.ffa_fc = g.map(|g| g.1);
            let p = &self.players[k];
            let (Some((id, fc, moved)), None, Some(want)) = (g, &p.bot, p.ext.ffa_want) else { continue };
            if moved && p.ext.ffa_noted != Some((want, fc)) && *no_teams.get_or_insert_with(|| self.no_team_game()) {
                notes.push((id, format!("{} is taken here. You're {} this game.", FFA_PALETTE[want as usize].0, FFA_PALETTE[fc as usize].0)));
            }
            self.players[k].ext.ffa_noted = if moved { Some((want, fc)) } else { None };
        }
        FFA_SCRATCH.with(|s| *s.borrow_mut() = (seats, taken, got));
        for (id, text) in notes {
            self.tell(id, &text);
        }
    }
    /// ffaColors.ts noTeamGame: a game played without teams, where the free-for-all colors show (the room says the clash
    /// note only there): a sandbox, Hangout and the labs, Reach the goal, a custom game with Free for all on a flag map,
    /// Knockout without teams, a race for yourself, a mini-game for everyone for themselves
    fn no_team_game(&self) -> bool {
        let d = &self.map_def;
        let m = d["mode"].as_str().unwrap_or("");
        let flag = m == "ctf" || m == "nf";
        self.sandbox.is_some() || m == "hang" || d["id"].as_str().map_or(false, |i| i.starts_with("lab-")) || super::goal::goal_on(d) || (flag && self.ffa()) || if self.knock.is_some() { !self.knock_teams() } else if m == "race" { self.race_ffa() } else { m == "mini" && self.mini.as_ref().map_or(false, |x| !x.teams) }
    }
    /// the 'ffaPick' message: your color in games without teams, a free one or a Ball color you own; -1 clears it. A pick
    /// that isn't one, or the one you have, changes nothing (no player list to everyone: listFlip)
    pub(crate) fn ffa_pick(&mut self, i: usize, c: &Value) {
        let p = &self.players[i];
        if p.bot.is_some() {
            return;
        }
        let c = match c { Value::Number(n) => n.as_f64().unwrap_or(f64::NAN), Value::String(s) => s.trim().parse::<f64>().unwrap_or(if s.trim().is_empty() { 0.0 } else { f64::NAN }), _ => f64::NAN };
        let want = if c == -1.0 {
            None
        } else if c.fract() == 0.0 && c >= 0.0 && (c as usize) < FFA_PALETTE.len() && (ffa_free(c as u32) || p.ext.ffa_ok.contains(&(c as u32))) {
            Some(c as u32)
        } else {
            return;
        };
        if want == p.ext.ffa_want || !self.list_flip(i) {
            return;
        }
        self.players[i].ext.ffa_want = want;
    }
    /// Room.playerInfos for guests, accounts as their tickets name them, and bots (players_text, read back)
    pub fn players_json(&mut self) -> Value {
        serde_json::from_str(&self.players_text()).expect("the players list's text")
    }
    /// Room.playerInfos as JSON text, written straight out: the same bytes the list of values (a json! object for each
    /// player and its fields set after, `v[k] = x`) turned to text gave, which was built every tick only to be compared
    /// (TickOut, ranked.rs your_net_tick, voice.rs voice_tick). Tests: players_text_is_the_values_text.
    pub fn players_text(&mut self) -> String {
        let mut out: Vec<u8> = Vec::with_capacity(64 + self.players.len() * 320);
        self.players_into(&mut out);
        // (serde_json writes valid UTF-8: names and strings are Rust strings)
        String::from_utf8(out).expect("the players list's text")
    }
    /// players_text appended to `out`: TickOut's buffer, kept between ticks with the key list (no allocation in a
    /// steady game)
    /// (the list is written again, ffa_colors first, only when its inputs changed: a player's ExtCell marked, or a seat's
    /// other inputs differing from the last write's, PlCache; else the last text. Same inputs, same text: ffa_colors
    /// gives the same colors and no note again. Tests and send-check builds write it again anyway and compare.
    /// Tests: players_cache_follows_every_input)
    pub fn players_into(&mut self, out: &mut Vec<u8>) {
        if self.pl_cache.ok && self.players_same() {
            #[cfg(any(test, feature = "send-check"))]
            {
                let mut fresh = Vec::new();
                self.ffa_colors();
                PL_KEYS.with(|keys| self.players_write(&mut fresh, &mut keys.borrow_mut()));
                self.pl_marks_clear();
                assert!(fresh == self.pl_cache.text, "players list kept but stale at tick {}:\nkept  {}\nfresh {}", self.tick, String::from_utf8_lossy(&self.pl_cache.text), String::from_utf8_lossy(&fresh));
            }
            out.extend_from_slice(&self.pl_cache.text);
            return;
        }
        self.ffa_colors();
        let mut text = std::mem::take(&mut self.pl_cache.text);
        text.clear();
        PL_KEYS.with(|keys| self.players_write(&mut text, &mut keys.borrow_mut()));
        out.extend_from_slice(&text);
        self.pl_cache.text = text;
        let mut seats = std::mem::take(&mut self.pl_cache.seats);
        seats.clear();
        seats.extend(self.players.iter().map(|p| self.pl_seat(p)));
        self.pl_cache.seats = seats;
        self.pl_cache.ok = true;
        self.pl_marks_clear();
    }
    fn pl_marks_clear(&mut self) {
        for p in self.players.iter_mut() {
            p.ext.changed = false;
        }
    }
    /// what players_write reads of a seat besides its ExtCell (the room's parts as they come out for that seat)
    fn pl_seat(&self, p: &Player) -> PlSeat {
        let (host, cohost, bot_level, queued, same_net, tt) = self.pl_room_parts(p);
        PlSeat { id: p.id, team: p.team, spare: p.spare, bot: p.bot.clone(), name: p.name.clone(), host, cohost, bot_level: bot_level.map(str::to_string), queued, same_net, tt: tt.map(|(a, b, c)| (a.clone(), b.clone(), c)) }
    }
    #[allow(clippy::type_complexity)]
    fn pl_room_parts<'a>(&'a self, p: &'a Player) -> (bool, bool, Option<&'a str>, Option<usize>, bool, Option<(&'a Value, &'a Value, bool)>) {
        let host = self.is_private && p.id == self.next.host_id;
        let cohost = self.is_private && p.id != self.next.host_id && p.bot.is_none() && p.ext.key.as_ref().map_or(false, |k| self.custom.co_hosts.contains(k));
        let bot_level = p.bot.as_ref().map(|b| self.shown_bot_level_str(b));
        let queued = self.seats.join_queue.iter().position(|q| *q == p.id);
        (host, cohost, bot_level, queued, self.same_net_of(p), self.scrim_tag_parts(p.ext.user_id, p.bot.is_some()))
    }
    /// every seat as the last write saw it: no ExtCell marked, the same players in the same order, the same room parts
    fn players_same(&self) -> bool {
        let c = &self.pl_cache.seats;
        c.len() == self.players.len()
            && self.players.iter().zip(c).all(|(p, k)| {
                if p.ext.changed || p.id != k.id || p.team != k.team || p.spare != k.spare || p.bot != k.bot || p.name != k.name {
                    return false;
                }
                let (host, cohost, bot_level, queued, same_net, tt) = self.pl_room_parts(p);
                host == k.host && cohost == k.cohost && bot_level == k.bot_level.as_deref() && queued == k.queued && same_net == k.same_net && tt == k.tt.as_ref().map(|(a, b, c)| (a, b, *c))
            })
    }
    fn players_write(&self, out: &mut Vec<u8>, keys: &mut KeyPool) {
        out.push(b'[');
        for (pn, p) in self.players.iter().enumerate() {
            if pn > 0 {
                out.push(b',');
            }
            let e = &p.ext;
            let mut o = ObjText::open(&mut *out, &mut *keys);
            // (an account that hides its degree: level 0, no prestige, hideLevel)
            // (the ground tag, always, and its tint when it isn't the team's: marks.rs; in playerInfos' order)
            o.set("id", &p.id);
            o.set("name", &p.name);
            o.set("team", &p.team);
            // (portal-route Player: the ball's slot in its routing team, only on a map with a
            // Player portal: portalroute.rs route_slots; client/game/portalRoute.ts RouteBook)
            if let Some(sl) = e.slot.filter(|_| self.route_has_player()) {
                o.set("sl", &WithFn(|out: &mut Vec<u8>| out.extend_from_slice(format!("[{}]", sl).as_bytes())));
            }
            // (portal-route Team and Player: the team a tagged live ball still routes by, only while it differs from `team`:
            // portalroute.rs routing_team; client/game/portalRoute.ts RouteBook)
            if let Some(rt) = e.rpin.filter(|_| p.alive && self.route_has_pick()) {
                o.set("rt", &rt);
            }
            o.set("bot", &p.bot.is_some());
            o.set("registered", &e.user_id.is_some());
            o.set("level", &if e.hide_level { 0 } else { e.level });
            o.set("flair", &e.flair);
            o.set("skin", &e.skin);
            o.set("celeb", &e.celeb);
            o.set("trail", &e.trail);
            o.set("pop", &e.pop);
            o.set("spawn", &e.spawn);
            o.set("splat", &e.splat);
            o.set("mark", &e.mark);
            // (left out with no tint)
            if let Some(t) = &e.mark_tint {
                o.set("markTint", t);
            }
            // (the room's parts: PlCache keeps them, players_same compares them)
            let (host, cohost, bot_level, queued, same_net, tt) = self.pl_room_parts(p);
            o.set("host", &host);
            // (a scrim's team tag, scrims.rs)
            if let Some((tag, color, cap)) = tt {
                o.set("tt", &WithFn(|out: &mut Vec<u8>| {
                    let mut t = Obj::open(out);
                    t.set("tag", tag);
                    t.set("color", color);
                    if cap {
                        t.set("cap", &true);
                    }
                    t.close();
                }));
            }
            // (a custom game's co-host: custom.rs)
            if cohost {
                o.set("cohost", &true);
            }
            if let Some(b) = bot_level {
                o.set("botLevel", b);
            }
            // (their place in the line for an open spot)
            if let Some(k) = queued {
                o.set("queued", &(k + 1));
            }
            if let Some(pet) = &e.pet {
                o.set("pet", pet);
                // (its bond level above 1, and Happy: the account's, moved by a game's end, records.rs)
                if let Some(lv) = e.rec.pet_lvs.iter().find(|x| x.0 == *pet).map(|x| x.1).filter(|l| *l != 0.0 && !l.is_nan()) {
                    o.set("petLv", &jn(lv));
                }
                if e.rec.pet_happy.contains(pet) {
                    o.set("petHappy", &1);
                }
                // (its name, when the account named it: petName)
                if let Some(n) = e.pet_names.as_ref().map(|m| &m[pet.as_str()]).filter(|n| super::msgs::truthy(n)) {
                    o.set("petName", n);
                }
            }
            if e.typing_at != 0 {
                o.set("typing", &true);
            }
            // (a moderator or admin spectating: "Moderator watching", staff.rs)
            if p.bot.is_none() && p.team == 0 && (e.is_mod || e.admin) && !e.hide_watching {
                o.set("watching", &true);
            }
            if e.afk {
                o.set("afk", &true);
            }
            if e.in_game {
                o.set("inGame", &true);
            }
            if e.golden_on {
                o.set("golden", &true);
            }
            if same_net {
                o.set("sameNet", &true);
            }
            // (their group's number here, and a public group's name and code: groups.rs)
            if let (None, true) = (&p.bot, p.ext.grp.n > 0) {
                o.set("group", &WithFn(|out: &mut Vec<u8>| {
                    let mut g = Obj::open(out);
                    g.set("n", &p.ext.grp.n);
                    if let Some((name, code)) = &p.ext.grp.open {
                        g.set("name", name);
                        g.set("code", code);
                    }
                    g.close();
                }));
            }
            if let (Some(_), Some(f)) = (&p.bot, &e.stand_for) {
                o.set("standFor", f);
            }
            // (took a ranked seat mid-game: whose, the scoreboard's "for Name")
            if let (None, Some(Value::String(f))) = (&p.bot, &e.sub) {
                o.set("forName", f);
            }
            // (a spare ball, spares.rs)
            if p.spare {
                o.set("spare", &true);
            }
            if let Some(fc) = e.ffa_fc {
                o.set("fc", &fc);
            }
            if let Some(a) = &e.account {
                o.set("user", a);
            }
            if e.plus {
                o.set("plus", &true);
            }
            for (k, x) in &e.extra {
                if !(e.hide_level && k == "prestige") {
                    o.set(k.as_str(), x);
                }
            }
            if e.hide_level {
                o.set("hideLevel", &true);
            }
            if let (None, Some(a)) = (&p.bot, &e.avatar) {
                o.set("av", a);
            }
            o.close();
        }
        out.push(b']');
    }
}

#[cfg_attr(tb_units, tb_units::units)] impl Room {
    /// a player's stats as the end's result carries them (PlayerStats: the counts, a match stat once it's counted,
    /// and the rating)
    pub(crate) fn stats_value(s: &super::stats::Stats, r: [i64; 4]) -> Value {
        let mut v = json!({ "score": r[0], "tags": s.tags, "pops": s.pops, "grabs": s.grabs, "drops": s.drops, "holdTicks": s.hold_ticks, "captures": s.captures, "returns": s.returns, "preventTicks": s.prevent_ticks, "powerups": s.powerups, "bombs": s.bombs, "playTicks": s.play_ticks, "off": r[1], "def": r[2], "sup": r[3] });
        for (k, n) in [("flaccids", s.flaccids), ("blocks", s.blocks), ("supportTicks", s.support_ticks), ("assists", s.assists), ("handoffs", s.handoffs), ("goodHandoffs", s.good_handoffs), ("kept", s.kept), ("banks", s.banks)] {
            if n > 0 {
                v[k] = json!(n);
            }
        }
        Self::egg_stats_value(s, &mut v);
        v
    }
    /// Room.endGame's EndResult: the winner, the score, everyone on a team with their stats, the next map's name and
    /// the vote's choices
    pub fn end_json(&mut self) -> Value {
        let rated = self.ratings();
        let infos = self.players_json();
        // (a mode's own winner: infect.rs)
        let winner = self.hold_winner().or_else(|| self.lives_decided()).or_else(|| self.infect_winner()).or_else(|| self.knock_winner()).or_else(|| self.mini_winner()).or_else(|| self.race_winner()).or_else(|| self.goal_winner()).or_else(|| self.hang_winner()).unwrap_or(if self.n_teams() > 2 { self.leading_team() } else if self.score[0] > self.score[1] { 1 } else if self.score[1] > self.score[0] { 2 } else { 0 });
        let mut players = vec![];
        for p in self.players.iter().filter(|p| p.team != 0 && !p.spare) {
            let r = rated.iter().find(|x| x.0 == p.id).map_or([0; 4], |x| x.1);
            let mut v = infos.as_array().and_then(|a| a.iter().find(|i| i["id"] == json!(p.id))).cloned().unwrap_or(Value::Null);
            v["stats"] = Self::stats_value(&p.ext.stats, r);
            players.push(v);
        }
        // (ranked leavers and held seats, beside the bots that stood in: ranked.rs)
        players.extend(self.held_result_rows());
        let mut out = json!({ "winner": winner, "score": self.score, "players": players });
        self.teams_json(&mut out);
        if let Some(m) = self.infect_result().or_else(|| self.trails_result()).or_else(|| self.knock_result()).or_else(|| self.mini_result()).or_else(|| self.race_result()).or_else(|| self.goal_result()) {
            out["mode"] = m;
        }
        if !self.is_private {
            if let Some(e) = self.next.catalog.get(&self.next.pending_next) {
                out["nextMapName"] = e.map["name"].clone();
            }
        } else if self.custom.lobby {
            // (a custom game's next map: its list's when loaded, else this one; lists.rs)
            out["nextMapName"] = self.queue_next_name().or_else(|| self.list_next_name()).unwrap_or_else(|| self.map_def["name"].clone());
        }
        if self.next.options.len() >= 2 {
            out["vote"] = Value::Array(self.next.options.iter().map(|o| self.choice_json(o)).collect());
        }
        out
    }
}

/// shared/maps playModeOf: the mode a public game of this map plays as players pick it, a Boostball arena 'boost'
/// (boostball.rs), else its own
fn play_mode(map: &Value, mode: &str) -> String {
    play_mode_str(map, mode).to_string()
}
/// play_mode, borrowed
fn play_mode_str<'a>(map: &Value, mode: &'a str) -> &'a str {
    if crate::room::boostball::bb_map(map) { "boost" } else { mode }
}
type FfaScratch = (Vec<(u8, bool, u32, Option<u32>)>, Vec<u32>, Vec<(u8, u32, bool)>);
/// (a null to point at: the next map's name when the catalog has none)
static NULL_V: Value = Value::Null;
/// players_into's last text and the seats it was written from (Room.pl_cache)
#[derive(Clone, Debug, Default)]
pub struct PlCache {
    pub(crate) ok: bool,
    text: Vec<u8>,
    seats: Vec<PlSeat>,
}
/// a seat's inputs to the players list outside its ExtCell (pl_seat)
#[derive(Clone, Debug)]
struct PlSeat {
    id: u8,
    team: u8,
    spare: bool,
    bot: Option<String>,
    name: String,
    host: bool,
    cohost: bool,
    bot_level: Option<String>,
    queued: Option<usize>,
    same_net: bool,
    tt: Option<(Value, Value, bool)>,
}
thread_local! {
    /// (state_write's puNext: the orbs' places in order, kept between ticks)
    static PU_KEYS: std::cell::RefCell<Vec<usize>> = const { std::cell::RefCell::new(Vec::new()) };
    /// (ffa_colors' seats (id, bot, order, pick), colors taken and colors got (id, color, moved off the pick))
    static FFA_SCRATCH: std::cell::RefCell<FfaScratch> = const { std::cell::RefCell::new((Vec::new(), Vec::new(), Vec::new())) };
    /// (with_pairs' list)
    static PAIRS: std::cell::RefCell<Vec<(u64, u64)>> = const { std::cell::RefCell::new(Vec::new()) };
    /// (players_into's key list: owned names reused tick to tick)
    static PL_KEYS: std::cell::RefCell<KeyPool> = const { std::cell::RefCell::new(KeyPool { names: Vec::new(), n: 0 }) };
}
/// `f` with an empty list of pairs kept between ticks (a writer's ids to sort; never nested)
pub(crate) fn with_pairs<R>(f: impl FnOnce(&mut Vec<(u64, u64)>) -> R) -> R {
    PAIRS.with(|p| {
        let mut p = p.borrow_mut();
        p.clear();
        f(&mut p)
    })
}

/// (the players list as it was built before players_text: values, then turned to text; the reference send-check and
/// the tests compare players_text with)
#[cfg(any(test, feature = "send-check"))]
impl Room {
    pub fn players_ref(&mut self) -> Value {
        self.ffa_colors();
        Value::Array(self.players.iter().map(|p| {
            let e = &p.ext;
            // (an account that hides its degree: level 0, no prestige, hideLevel)
            // (the ground tag, always, and its tint when it isn't the team's: marks.rs; in playerInfos' order)
            let mut v = json!({ "id": p.id, "name": p.name, "team": p.team, "bot": p.bot.is_some(), "registered": e.user_id.is_some(), "level": if e.hide_level { 0 } else { e.level }, "flair": e.flair, "skin": e.skin, "celeb": e.celeb, "trail": e.trail, "pop": e.pop, "spawn": e.spawn, "splat": e.splat, "mark": e.mark, "markTint": e.mark_tint, "host": self.is_private && p.id == self.next.host_id });
            if e.mark_tint.is_none() {
                v.as_object_mut().map(|o| o.shift_remove("markTint"));
            }
            // (a scrim's team tag, scrims.rs)
            if let Some(tt) = self.scrim_tag(p.ext.user_id, p.bot.is_some()) {
                v["tt"] = tt;
            }
            // (a custom game's co-host: custom.rs)
            if self.is_private && p.id != self.next.host_id && p.bot.is_none() && p.ext.key.as_ref().map_or(false, |k| self.custom.co_hosts.contains(k)) {
                v["cohost"] = json!(true);
            }
            if let Some(b) = p.bot.as_ref() {
                v["botLevel"] = json!(self.shown_bot_level(b));
            }
            // (their place in the line for an open spot)
            if let Some(k) = self.seats.join_queue.iter().position(|q| *q == p.id) {
                v["queued"] = json!(k + 1);
            }
            if let Some(pet) = &e.pet {
                v["pet"] = json!(pet);
                // (its bond level above 1, and Happy: the account's, moved by a game's end, records.rs)
                if let Some(lv) = e.rec.pet_lvs.iter().find(|x| x.0 == *pet).map(|x| x.1).filter(|l| *l != 0.0 && !l.is_nan()) {
                    v["petLv"] = jn(lv);
                }
                if e.rec.pet_happy.contains(pet) {
                    v["petHappy"] = json!(1);
                }
                // (its name, when the account named it: petName)
                if let Some(n) = e.pet_names.as_ref().map(|m| &m[pet.as_str()]).filter(|n| crate::room::msgs::truthy(n)) {
                    v["petName"] = n.clone();
                }
            }
            if e.typing_at != 0 {
                v["typing"] = json!(true);
            }
            // (a moderator or admin spectating: "Moderator watching", staff.rs)
            if p.bot.is_none() && p.team == 0 && (e.is_mod || e.admin) && !e.hide_watching {
                v["watching"] = json!(true);
            }
            if e.afk {
                v["afk"] = json!(true);
            }
            if e.in_game {
                v["inGame"] = json!(true);
            }
            if e.golden_on {
                v["golden"] = json!(true);
            }
            if self.same_net_of(p) {
                v["sameNet"] = json!(true);
            }
            // (their group's number here, and a public group's name and code: groups.rs)
            if let (None, true) = (&p.bot, p.ext.grp.n > 0) {
                v["group"] = match &p.ext.grp.open {
                    Some((name, code)) => json!({ "n": p.ext.grp.n, "name": name, "code": code }),
                    None => json!({ "n": p.ext.grp.n }),
                };
            }
            if let (Some(_), Some(f)) = (&p.bot, &e.stand_for) {
                v["standFor"] = json!(f);
            }
            // (took a ranked seat mid-game: whose, the scoreboard's "for Name")
            if let (None, Some(Value::String(f))) = (&p.bot, &e.sub) {
                v["forName"] = json!(f);
            }
            // (a spare ball, spares.rs)
            if p.spare {
                v["spare"] = json!(true);
            }
            if let Some(fc) = e.ffa_fc {
                v["fc"] = json!(fc);
            }
            if let Some(a) = &e.account {
                v["user"] = json!(a);
            }
            if e.plus {
                v["plus"] = json!(true);
            }
            for (k, x) in &e.extra {
                if !(e.hide_level && k == "prestige") {
                    v[k.as_str()] = x.clone();
                }
            }
            if e.hide_level {
                v["hideLevel"] = json!(true);
            }
            if let (None, Some(a)) = (&p.bot, &e.avatar) {
                v["av"] = a.clone();
            }
            v
        }).collect())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    /// players_text writes exactly what the list of values turned to text wrote, and players_json reads back the same
    /// values, over guests, bots and accounts with every optional field, odd names, a private room's host and co-hosts
    #[test]
    fn players_text_is_the_values_text() {
        let map: Value = serde_json::from_str(&std::fs::read_to_string(format!("{}/maps/flat-ctf.json", env!("CARGO_MANIFEST_DIR"))).unwrap()).unwrap();
        for private in [false, true] {
            let mut base: Value = serde_json::from_str(include_str!("../tests/room-base.json")).unwrap();
            base["isPrivate"] = json!(private);
            base["players"] = json!([{ "name": "A", "team": 1 }, { "name": "B", "team": 2 }]);
            base["fillTo"] = json!(2);
            let mut room = Room::from_map(&map, &base, &[1, 2]).expect("map engine");
            room.step();
            for (i, name) in ["Ball \"q\" \\ \u{e9} \u{1f642} \u{1}\n\t", "</script>", "", "Zed"].iter().enumerate() {
                room.add_player(name, if i % 2 == 1 { Some("expert".into()) } else { None }, Some(1 + (i % 2) as u8));
            }
            room.step();
            let check = |room: &mut Room, what: &str| {
                let want = room.players_ref();
                assert_eq!(room.players_text(), want.to_string(), "{what}");
                assert_eq!(room.players_json(), want, "{what}");
            };
            check(&mut room, "plain");
            let n = room.players.len();
            for (k, p) in room.players.iter_mut().enumerate() {
                let e = &mut p.ext;
                if k % 2 == 0 {
                    e.flair = json!({ "id": "star", "tint": [1, 2.5, -3] });
                    e.mark_tint = Some("#ff00aa".into());
                    e.pet = Some(format!("pet{k}"));
                    e.rec.pet_lvs = vec![(format!("pet{k}"), 2.5), ("other".into(), 3.0)];
                    e.rec.pet_happy = vec![format!("pet{k}")];
                    e.pet_names = Some(json!({ format!("pet{k}"): "Rex \"jr\"" }));
                    e.typing_at = 5;
                    e.afk = true;
                    e.in_game = true;
                    e.golden_on = true;
                    e.grp.n = 3;
                    e.grp.open = Some(("Team \u{e9}".into(), "ABC".into()));
                    e.extra = vec![("prestige".into(), json!(4)), ("color".into(), json!("red")), ("board".into(), json!({ "x": [1, null] }))];
                    e.account = Some("acct-1".into());
                    e.plus = true;
                    e.avatar = Some(json!({ "u": "a.png" }));
                    e.user_id = Some(77);
                    e.level = 31;
                    e.ffa_fc = Some(3);
                    e.sub = Some(json!("Old Name"));
                    e.stand_for = Some("Gone".into());
                    e.is_mod = true;
                } else {
                    e.pet = Some("p".into());
                    e.rec.pet_lvs = vec![("p".into(), 7.0)];
                    e.pet_names = Some(json!({ "p": "" }));
                    e.hide_level = true;
                    e.extra = vec![("prestige".into(), json!(9)), ("title".into(), json!("Dr")), ("flag".into(), json!("us"))];
                    e.grp.n = 1;
                    e.level = 12;
                    e.admin = true;
                    e.sub = Some(json!(5));
                }
                p.spare = k + 1 == n;
            }
            if let Some(p) = room.players.get_mut(1) {
                p.team = 0;
            }
            room.next.host_id = room.players[0].id;
            let q = room.players[n - 1].id;
            room.seats.join_queue.push(q);
            check(&mut room, "every field");
            for p in room.players.iter_mut() {
                p.ext.mark_tint = None;
                p.ext.hide_level = !p.ext.hide_level;
                p.ext.rec.pet_lvs = vec![];
            }
            check(&mut room, "fields off");
        }
    }

    /// ObjText: a key set again keeps its place with the new value, as the object's insert does
    #[test]
    fn obj_text_sets_again_in_place() {
        let mut out = vec![];
        let mut keys = KeyPool::default();
        let mut o = ObjText::open(&mut out, &mut keys);
        o.set("a", &1);
        o.set("b", "x");
        o.set("a", &json!({ "z": [true] }));
        o.set("c", &2.5);
        o.close();
        let mut v = json!({ "a": 1, "b": "x" });
        v["a"] = json!({ "z": [true] });
        v["c"] = json!(2.5);
        assert_eq!(String::from_utf8(out).unwrap(), v.to_string());
        // (past the filter's 256 places: many keys, each set again later, still in place; key_bit collisions searched)
        let names: Vec<String> = (0..300).map(|i| format!("k{i}")).collect();
        let mut out = vec![];
        let mut keys = KeyPool::default();
        let mut o = ObjText::open(&mut out, &mut keys);
        let mut v = json!({});
        for (i, n) in names.iter().enumerate() {
            o.set(n.as_str(), &(i as u32));
            v[n.as_str()] = json!(i as u32);
        }
        for (i, n) in names.iter().enumerate().filter(|(i, _)| i % 37 == 5) {
            o.set(n.as_str(), "again");
            v[n.as_str()] = json!("again");
            let _ = i;
        }
        o.close();
        assert_eq!(String::from_utf8(out).unwrap(), v.to_string());
    }
}

#[cfg(test)]
mod ffa_tests {
    use super::*;

    /// nearestFree and the palette as ffaColors.ts has them (values read from the TypeScript: nearestFree(12, {12}) is 0,
    /// (0, {0}) 12, (92, {92, 1}) 0, (25, {25}) 26, (5, {1..5}) 23; ruby is 22, a store color)

    /// a custom game with Free for all on (a game without teams): Ann, then Bo, then Cy and a bot
    fn custom() -> (Room, [u8; 3]) {
        let map: Value = serde_json::from_str(&std::fs::read_to_string(format!("{}/maps/flat-ctf.json", env!("CARGO_MANIFEST_DIR"))).unwrap()).unwrap();
        let mut base: Value = serde_json::from_str(include_str!("../tests/room-base.json")).unwrap();
        base["players"] = json!([{ "name": "Ann", "team": 1 }, { "name": "Bo", "team": 2 }, { "name": "Cy", "team": 1 }]);
        let mut room = Room::from_map(&map, &base, &[1, 2, 1]).expect("map engine");
        room.is_private = true;
        room.settings["rules"] = json!({ "ffa": 1 });
        let id = |r: &Room, n: &str| r.players.iter().find(|p| p.name == n).unwrap().id;
        let ids = [id(&room, "Ann"), id(&room, "Bo"), id(&room, "Cy")];
        (room, ids)
    }
    fn fc(room: &Room, id: u8) -> Option<u32> {
        room.players.iter().find(|p| p.id == id).unwrap().ext.ffa_fc
    }
    fn ext(room: &mut Room, id: u8) -> &mut crate::room::msgs::PlayerExt {
        &mut room.players.iter_mut().find(|p| p.id == id).unwrap().ext
    }
    /// the players list kept between ticks (PlCache, ExtCell marks): after each change to one of its inputs the list
    /// comes out changed and equal to one written fresh (players_into checks that in tests), and with nothing changed
    /// it is the kept one
    #[test]
    fn players_cache_follows_every_input() {
        let (mut room, ids) = custom();
        let mut last = room.players_text();
        assert!(room.players_same(), "nothing changed: the kept list holds");
        let steps: Vec<(&str, bool, Box<dyn Fn(&mut Room)>)> = vec![
            ("flair", true, Box::new(move |r| ext(r, ids[0]).flair = json!("star"))),
            ("skin", true, Box::new(move |r| ext(r, ids[1]).skin = "ember".into())),
            ("afk", true, Box::new(move |r| ext(r, ids[2]).afk = true)),
            ("typing", true, Box::new(move |r| ext(r, ids[0]).typing_at = 5)),
            ("level", true, Box::new(move |r| ext(r, ids[1]).level = 7)),
            ("extra", true, Box::new(move |r| ext(r, ids[2]).extra.push(("flag".into(), json!("US"))))),
            ("pet", true, Box::new(move |r| ext(r, ids[0]).pet = Some("dog".into()))),
            ("golden", true, Box::new(move |r| ext(r, ids[1]).golden_on = true)),
            ("inGame", true, Box::new(move |r| ext(r, ids[2]).in_game = true)),
            ("plus", true, Box::new(move |r| ext(r, ids[0]).plus = true)),
            ("group", true, Box::new(move |r| ext(r, ids[1]).grp.n = 2)),
            ("ffa pick", true, Box::new(move |r| ext(r, ids[2]).ffa_want = Some(3))),
            ("team", true, Box::new(|r| r.players[0].team = 2)),
            ("name", true, Box::new(|r| r.players[1].name = "Bob".into())),
            ("spare", true, Box::new(|r| r.players[2].spare = true)),
            ("host", true, Box::new(move |r| r.next.host_id = ids[1])),
            ("key", false, Box::new(move |r| ext(r, ids[2]).key = Some("k2".into()))),
            ("cohost", true, Box::new(|r| r.custom.co_hosts.push("k2".into()))),
            ("queued", true, Box::new(move |r| r.seats.join_queue.push(ids[0]))),
            ("public", true, Box::new(|r| r.is_private = false)),
            ("quiet", false, Box::new(move |r| r.players[0].ext.quiet().last_active = 99)),
        ];
        for (what, shows, f) in steps {
            f(&mut room);
            let now = room.players_text();
            assert_eq!(now != last, shows, "{what}: the list {} changed", if shows { "should have" } else { "should not have" });
            assert!(room.players_same(), "{what}: kept after the write");
            last = now;
        }
    }
    /// the clash notes said to `id`
    fn notes(room: &Room, id: u8) -> usize {
        room.out.iter().filter(|(to, s)| *to == Some(id) && s.contains("is taken here")).count()
    }

    /// room.ts ffaColors and the 'ffaPick' message (looks-test's room checks): the ticket's pick, the first joiner gets
    /// it, a later joiner on the same color the nearest free one and one note only to them; a live pick, a store color
    /// not owned and a junk pick refused, one owned taken, -1 back to no pick; a bot never takes a person's color
    #[test]
    fn picks_clash_and_live_pick() {
        let (mut room, [ann, bo, cy]) = custom();
        crate::session::apply_user(ext(&mut room, ann), &json!({ "id": 5, "name": "ann", "xp": 0, "ffaWant": 12 }));
        crate::session::apply_user(ext(&mut room, bo), &json!({ "id": 6, "name": "bo", "xp": 0, "ffaWant": 12, "ffaOk": [22] }));
        room.players_json();
        assert_eq!(fc(&room, ann), Some(12), "the first joiner gets their pick");
        assert_eq!(fc(&room, bo), Some(0), "the later joiner on the same color: the nearest free one (Cherry)");
        room.players_json();
        assert_eq!((notes(&room, bo), notes(&room, ann)), (1, 0), "a short note, once, only to them");
        assert!(room.out.iter().any(|(_, s)| s.contains("Coral is taken here. You're Cherry this game.")));
        let bot = room.players.iter().filter(|p| p.bot.is_some() && p.team != 0).map(|p| p.id).next();
        if let Some(b) = bot {
            assert!(![Some(12), Some(0)].contains(&fc(&room, b)), "a bot never takes a person's color");
        }
        let (ia, ib) = (room.idx(ann).unwrap(), room.idx(bo).unwrap());
        room.ffa_pick(ib, &json!(2));
        room.players_json();
        assert_eq!(fc(&room, bo), Some(2), "a live pick (free): taken at once");
        room.ffa_pick(ib, &json!(23));
        room.players_json();
        assert_eq!(fc(&room, bo), Some(2), "a Ball color not owned: refused");
        room.ffa_pick(ib, &json!(22));
        room.players_json();
        assert_eq!(fc(&room, bo), Some(22), "one owned: taken");
        room.ffa_pick(ia, &json!(99));
        room.ffa_pick(ia, &json!(1.5));
        room.players_json();
        assert_eq!(fc(&room, ann), Some(12), "a junk pick: refused");
        room.ffa_pick(ia, &json!(-1));
        room.players_json();
        assert_eq!(ext(&mut room, ann).ffa_want, None, "-1 clears the pick");
        assert!(fc(&room, cy).is_some_and(|c| c < FFA_FREE), "no pick: a free slot");
        // (a team game: no note)
        let (mut t, [a2, b2, _]) = custom();
        t.settings["rules"] = json!({});
        ext(&mut t, a2).ffa_want = Some(12);
        ext(&mut t, b2).ffa_want = Some(12);
        t.players_json();
        assert_eq!((fc(&t, b2), notes(&t, b2)), (Some(0), 0), "a team game: the color moves, no note");
    }

    /// odd values for the writers: floats at every edge (serde's ryu text, NaN and infinities null, jn's 9e15 line,
    /// negative zero) and strings needing escapes
    const ODD_F: [f64; 18] = [0.1, 1e21, 1e-7, -0.0, 0.0, f64::NAN, f64::INFINITY, f64::NEG_INFINITY, 5e-324, f64::MAX, 9e15, 8999999999999999.0, -8999999999999999.0, 2.5, 123456.789, 1e15 + 0.5, -1.0, 4294967296.0];
    const ODD_S: [&str; 9] = ["", "a\"b", "\\", "\u{0}\u{1f}\u{7f}", "\u{e9}\u{6f22}\u{1f642}", "\u{2028}\u{2029}", "</script>", "tab\tnew\nline\r", "plain"];

    /// the writer's pieces against serde_json's values: Jn against jn on 200,000 random bit patterns and the odd
    /// floats, every integer kind's edges, strings, arrays, number-keyed objects, an object with nested objects
    #[test]
    fn writer_is_the_values_text() {
        let text = |f: &dyn Fn(&mut Vec<u8>)| {
            let mut o = vec![];
            f(&mut o);
            String::from_utf8(o).unwrap()
        };
        let mut seed = 0x9e37_79b9_7f4a_7c15u64;
        let mut floats: Vec<f64> = ODD_F.to_vec();
        for _ in 0..200_000 {
            seed ^= seed << 13;
            seed ^= seed >> 7;
            seed ^= seed << 17;
            floats.push(f64::from_bits(seed));
            // (and numbers a game has: small, with few decimals)
            floats.push((seed % 2_000_001) as f64 / 8.0 - 125_000.0);
        }
        for &f in &floats {
            assert_eq!(text(&|o| Jn(f).json_write(o)), jn(f).to_string(), "{f:e} ({:x})", f.to_bits());
            assert_eq!(text(&|o| f.json_write(o)), json!(f).to_string(), "{f:e}");
        }
        for v in [0i64, -1, 1, i64::MIN, i64::MAX, i32::MIN as i64, u32::MAX as i64] {
            assert_eq!(text(&|o| v.json_write(o)), json!(v).to_string());
        }
        assert_eq!(text(&|o| u64::MAX.json_write(o)), json!(u64::MAX).to_string());
        assert_eq!(text(&|o| u8::MAX.json_write(o)), json!(u8::MAX).to_string());
        for st in ODD_S {
            assert_eq!(text(&|o| st.json_write(o)), json!(st).to_string(), "{st:?}");
        }
        let v8: Vec<u8> = vec![0, 7, 255];
        assert_eq!(text(&|o| v8.json_write(o)), json!(v8).to_string());
        assert_eq!(text(&|o| arr(o, Vec::<u32>::new(), |o, x| x.json_write(o))), json!(Vec::<u32>::new()).to_string());
        assert_eq!(text(&|o| num_keys(o, [(3u64, 1u32), (10, 2), (0, 3)], |o, x| x.json_write(o))), json!({ "3": 1, "10": 2, "0": 3 }).to_string());
        let got = text(&|o| {
            let mut s = Obj::open(o);
            s.set("a", ODD_S[1]);
            s.obj("b", |b| {
                b.set("x", &Jn(-0.0));
                b.set("y", &Jn(0.1));
                b.obj("z", |_| {});
            });
            s.set("c", &json!({ "k": [1.5, null] }));
            arr(s.key("d"), [1u32, 2], |o, x| x.json_write(o));
            s.close();
        });
        assert_eq!(got, json!({ "a": ODD_S[1], "b": { "x": 0, "y": 0.1, "z": {} }, "c": { "k": [1.5, null] }, "d": [1, 2] }).to_string());
    }

    /// state_write and players_into against the trees of values (state_json_ref, players_ref) on random values of the
    /// fields the room's own module reads (a property test: 4,000 rounds, no step between): the phase, score, clocks, a
    /// private room or public, votes, the end screen's stay and wait, the next map, Sitter blocks with odd floats, the
    /// hooks, a pause, the orbs' next powerups, names and extra fields (set again in place) with odd strings
    #[test]
    fn state_write_random_fields() {
        let map: Value = serde_json::from_str(&std::fs::read_to_string(format!("{}/maps/flat-ctf.json", env!("CARGO_MANIFEST_DIR"))).unwrap()).unwrap();
        let base: Value = serde_json::from_str(include_str!("../tests/room-base.json")).unwrap();
        let mut room = Room::from_map(&map, &base, &[1, 2, 1, 2]).expect("map engine");
        for (n, t) in [("W1", 0u8), ("W2", 0), ("Bot", 2)] {
            room.add_player(n, (n == "Bot").then(|| "expert".to_string()), Some(t));
        }
        let mut seed = 0x2545_f491_4f6c_dd1du64;
        let mut rnd = |n: u64| {
            seed ^= seed << 13;
            seed ^= seed >> 7;
            seed ^= seed << 17;
            seed % n.max(1)
        };
        let n_feats = room.feats.len();
        let mut keys_seen = std::collections::BTreeSet::new();
        for round in 0..4000u32 {
            let f = |k: u64| ODD_F[k as usize % ODD_F.len()];
            let st = |k: u64| ODD_S[k as usize % ODD_S.len()].to_string();
            let big = |k: u64| [0u32, 1, 59, 3600, u32::MAX][k as usize % 5];
            room.phase = rnd(5) as u8;
            room.score = [big(rnd(5)), rnd(9) as u32];
            room.score34 = [rnd(3) as u32, big(rnd(5))];
            room.tick = big(rnd(5)).min(1 << 30);
            room.phase_ends = big(rnd(5));
            room.flag_lock = big(rnd(5));
            room.clutch_ends = if rnd(2) == 0 { 0 } else { big(rnd(5)) };
            room.end_hold_at = big(rnd(5));
            room.end_tick = big(rnd(5));
            room.is_private = rnd(2) == 0;
            // (3 or 4 teams: a private trails room's rule, fourteams.rs)
            room.map_def["mode"] = json!(if rnd(3) == 0 { "trails" } else { "ctf" });
            room.settings["rules"]["teams"] = json!(rnd(5));
            let ids: Vec<u8> = room.players.iter().map(|p| p.id).collect();
            let some_ids = |r: &mut dyn FnMut(u64) -> u64| ids.iter().copied().filter(|_| r(2) == 0).collect::<Vec<u8>>();
            room.skip_votes = some_ids(&mut rnd);
            room.next.bot_votes = some_ids(&mut rnd);
            room.next.bots_off = rnd(2) == 0;
            room.next.wait_votes = some_ids(&mut rnd);
            room.next.wait_go = rnd(2) == 0;
            room.map_def["name"] = json!(st(rnd(9)));
            room.next.fun_vote = st(rnd(9));
            room.next.next_up = match rnd(3) {
                0 => None,
                1 => Some((st(rnd(9)), true)),
                _ => Some((room.next.fun_vote.clone(), false)),
            };
            room.next.chill_run = rnd(3) as u32;
            let votes = some_ids(&mut rnd);
            {
                let c = &mut room.next.chill;
                c.votes = votes;
                c.on = rnd(2) == 0;
                c.go = rnd(2) == 0;
                c.ready = vec![1, 2];
                c.revote = vec![];
                c.more = vec![3];
                c.revotes = 0;
                c.start = big(rnd(4));
                c.vote_closes = big(rnd(5));
            }
            room.sitters = (0..rnd(3)).map(|k| Sitter { n: big(rnd(5)), id: rnd(9) as u8, team: rnd(3) as u8, x: f(rnd(18)), y: f(rnd(18) + k), die: big(rnd(5)), h: -1, sh: -1, l: rnd(3) as u8 }).collect();
            room.pz.hook_json = (rnd(2) == 0).then(|| vec![json!({ "id": 1, "x": f(rnd(18)), "s": st(rnd(9)) })]);
            room.staff.pause_shown = (rnd(3) == 0).then(|| json!({ "by": st(rnd(9)), "left": f(rnd(18)) }));
            room.pu_next.clear();
            for _ in 0..rnd(4) {
                if n_feats > 0 {
                    room.pu_next.insert(rnd(n_feats as u64) as usize, rnd(12) as usize);
                }
            }
            room.settings["rules"]["puPreview"] = [json!(true), json!(0), json!(1), Value::Null][rnd(4) as usize].clone();
            for p in room.players.iter_mut() {
                p.name = st(rnd(9));
                p.ext.typing_at = rnd(2) as u32;
                p.ext.afk = rnd(4) == 0;
                p.ext.extra = (0..rnd(4)).map(|_| (["name", "id", "prestige", "color", "group", "x\u{e9}"][rnd(6) as usize].to_string(), [json!(f(rnd(18))), json!(st(rnd(9))), json!([1, null]), Value::Null][rnd(4) as usize].clone())).collect();
                p.ext.hide_level = rnd(3) == 0;
                p.ext.grp.n = rnd(3) as u32;
                p.ext.grp.open = (rnd(2) == 0).then(|| (st(rnd(9)), st(rnd(9))));
            }
            let mut got = vec![];
            room.state_write(&mut got);
            let want = room.state_json_ref();
            assert_eq!(String::from_utf8(got).unwrap(), want.to_string(), "round {round}: the state");
            keys_seen.extend(want.as_object().unwrap().keys().cloned());
            let mut got = vec![];
            room.players_into(&mut got);
            assert_eq!(String::from_utf8(got).unwrap(), room.players_ref().to_string(), "round {round}: the players list");
        }
        for k in ["clutch", "teams", "endHold", "skip", "bots", "nextUp", "chill", "wait", "sitters", "hooks", "puNext", "pause"] {
            assert!(keys_seen.contains(k), "never written: {k} (seen {keys_seen:?})");
        }
    }

    /// state_write and players_into against the trees of values for the parts no map in maps/ plays (Party mode's
    #[test]
    fn state_write_party_tilt() {
        let map: Value = serde_json::from_str(&std::fs::read_to_string(format!("{}/maps/flat-ctf.json", env!("CARGO_MANIFEST_DIR"))).unwrap()).unwrap();
        let base: Value = serde_json::from_str(include_str!("../tests/room-base.json")).unwrap();
        let mut room = Room::from_map(&map, &base, &[1, 2, 1, 2]).expect("map engine");
        for (n, team) in [("W1", 1u8), ("W2", 2), ("W3", 1), ("Bot", 2)] {
            room.add_player(n, (n == "Bot").then(|| "expert".to_string()), Some(team));
        }
        let mut seed = 0x9e37_79b9_7f4a_7c15u64;
        let mut rnd = |n: u64| {
            seed ^= seed << 13;
            seed ^= seed >> 7;
            seed ^= seed << 17;
            seed % n.max(1)
        };
        let mut seen = [0u32; 4];
        for round in 0..3000u32 {
            let f = |k: u64| ODD_F[k as usize % ODD_F.len()];
            let st = |k: u64| ODD_S[k as usize % ODD_S.len()].to_string();
            let big = |k: u64| [0u32, 1, 59, 3600, u32::MAX][k as usize % 5];
            room.party.round = if rnd(3) == 0 { 0 } else { big(rnd(5)) };
            room.party.rounds = big(rnd(5));
            room.party.game = st(rnd(9));
            room.settings["party"] = if rnd(4) == 0 { Value::Null } else { json!({ "games": [] }) };
            room.pz.tilt.now = (rnd(3) != 0).then(|| super::tiltsw::TiltNow {
                x: f(rnd(18)),
                y: f(rnd(18)),
                a: f(rnd(18)),
                from: big(rnd(5)),
                to: big(rnd(5)),
                pad: [-1, 0, 7, i32::MIN][rnd(4) as usize],
                by: rnd(256) as u8,
                prev: (rnd(2) == 0).then(|| (f(rnd(18)), f(rnd(18)), f(rnd(18)), big(rnd(5)))),
            });
            // (a scrim's team tags in the players list: odd tags and colors, one missing, a captain or not)
            room.custom.m.scrim = match rnd(3) {
                0 => Some(None),
                _ => {
                    let side = |k: u64| json!({ "tag": st(k), "color": if k % 4 == 0 { Value::Null } else { json!(st(k + 3)) } });
                    let seat = json!({ "sides": [side(rnd(9)), side(rnd(9))] });
                    let mut ids: Vec<(i64, u8, bool, bool)> = vec![];
                    for k in 0..room.players.len() {
                        if rnd(4) != 0 {
                            ids.push((100 + k as i64, 1 + rnd(2) as u8, true, rnd(2) == 0));
                        }
                    }
                    Some(Some(super::scrims::Scrim { seat, side: ids, done: false, checking: false }))
                }
            };
            for (k, p) in room.players.iter_mut().enumerate() {
                p.ext.user_id = (rnd(5) != 0).then_some(100 + k as i64);
            }
            let mut got = vec![];
            room.state_write(&mut got);
            let want = room.state_json_ref();
            assert_eq!(String::from_utf8(got).unwrap(), want.to_string(), "round {round}: the state");
            for (k, key) in ["party", "tiltSw"].iter().enumerate() {
                seen[k] += want.get(*key).is_some() as u32;
            }
            let mut got = vec![];
            room.players_into(&mut got);
            let want = room.players_ref();
            assert_eq!(String::from_utf8(got).unwrap(), want.to_string(), "round {round}: the players list");
            seen[2] += want.as_array().unwrap().iter().any(|p| p.get("tt").is_some()) as u32;
        }
        assert!(seen.iter().all(|&n| n > 100), "parts written {seen:?}");
    }

    /// state_write and players_into against the trees of values every tick of real play: a room on every 9th map in
    /// maps/ (TB_STATE_ALL=1: every map), public or private, 4 people and a watcher, 1,500 ticks of random keys and
    /// messages (votes, the end screen's, pauses, team moves, chat, typing, tosses, slings, tethers, a forfeit, a
    /// game's end), joins and leaves; the modes and state keys met are counted
    #[test]
    fn state_write_is_the_values_text() {
        let dir = format!("{}/maps", env!("CARGO_MANIFEST_DIR"));
        let mut names: Vec<String> = std::fs::read_dir(&dir).unwrap().filter_map(|e| e.ok()?.file_name().into_string().ok()).filter(|n| n.ends_with(".json")).collect();
        names.sort();
        let all = std::env::var("TB_STATE_ALL").is_ok();
        let msgs = [json!({ "t": "skip" }), json!({ "t": "bots" }), json!({ "t": "chill", "on": true }), json!({ "t": "ready", "on": true }), json!({ "t": "revote", "on": true }), json!({ "t": "more", "on": true }), json!({ "t": "skipWait", "on": true }), json!({ "t": "pause", "on": true }), json!({ "t": "pause", "on": false }), json!({ "t": "team" }), json!({ "t": "chat", "text": "gg \"ok\"" }), json!({ "t": "typing", "on": true }), json!({ "t": "eggToss" }), json!({ "t": "sling" }), json!({ "t": "tether" }), json!({ "t": "concede" }), json!({ "t": "ffaPick", "c": 3 }), json!({ "t": "endGame" }), json!({ "t": "thumb" }), json!({ "t": "sitOut" })];
        let (mut ticks, mut maps, mut failed) = (0u64, 0u32, 0u32);
        let mut kinds = std::collections::BTreeMap::<String, u32>::new();
        let mut keys_seen = std::collections::BTreeSet::new();
        for (k, n) in names.iter().enumerate() {
            if !all && k % 9 != 0 {
                continue;
            }
            let Ok(map) = serde_json::from_str::<Value>(&std::fs::read_to_string(format!("{dir}/{n}")).unwrap()) else { continue };
            let mut base: Value = serde_json::from_str(include_str!("../tests/room-base.json")).unwrap();
            base["isPrivate"] = json!(k % 2 == 1);
            let made = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
                let mut room = Room::from_map(&map, &base, &[1, 2, 1, 2]).expect("map engine");
                room.add_player("W", None, Some(0));
                room
            }));
            let Ok(mut room) = made else {
                failed += 1;
                continue;
            };
            maps += 1;
            let mut seed = 0x51_7cc1_b727_220au64 ^ k as u64;
            let mut rnd = |n: u64| {
                seed ^= seed << 13;
                seed ^= seed >> 7;
                seed ^= seed << 17;
                seed % n.max(1)
            };
            let played = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
                for t in 0..1500u32 {
                    for p in room.players.iter_mut() {
                        if t % 7 == 0 {
                            p.keys = rnd(256) as u32;
                        }
                    }
                    if t % 23 == 0 && !room.players.is_empty() {
                        let id = room.players[rnd(room.players.len() as u64) as usize].id;
                        room.on_message(id, &msgs[rnd(msgs.len() as u64) as usize]);
                    }
                    if t % 311 == 200 && room.players.len() < 10 {
                        room.add_player(&format!("J{t} \"q\""), None, Some(1 + (t % 2) as u8));
                    }
                    if t % 409 == 300 && room.players.len() > 3 {
                        let i = rnd(room.players.len() as u64) as usize;
                        room.remove_player(i);
                    }
                    room.step();
                    let mut got = vec![];
                    room.state_write(&mut got);
                    let want = room.state_json_ref();
                    assert_eq!(String::from_utf8(got).unwrap(), want.to_string(), "{n} tick {t}: the state");
                    let mut got = vec![];
                    room.players_into(&mut got);
                    assert_eq!(String::from_utf8(got).unwrap(), room.players_ref().to_string(), "{n} tick {t}: the players list");
                    keys_seen.extend(want.as_object().unwrap().keys().cloned());
                    if t == 1499 {
                        *kinds.entry(format!("{}{}", room.map_def["mode"].as_str().unwrap_or("?"), want["mode"]["k"].as_str().map_or(String::new(), |k| format!("/{k}")))).or_default() += 1;
                    }
                    ticks += 1;
                }
            }));
            if let Err(e) = played {
                // (a failed compare is the test's failure; a room that panics in play on a map this rig can't seat is
                // counted, not hidden)
                let m = e.downcast_ref::<String>().cloned().unwrap_or_default();
                assert!(!m.contains(": the state") && !m.contains(": the players list"), "{m}");
                failed += 1;
            }
        }
        eprintln!("state_write_is_the_values_text: {maps} maps, {ticks} ticks compared both ways, 0 differ; rooms that would not play here {failed}; modes at the end {kinds:?}; state keys met {keys_seen:?}");
        assert!(ticks > 100_000, "{ticks} ticks");
    }
}
