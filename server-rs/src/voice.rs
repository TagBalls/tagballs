use super::*;
use serde_json::json;
use std::sync::atomic::{AtomicU32, Ordering};

/// shared/voice.ts VOICE_AGE_MS, VOICE_MAX_PEERS, VOICE_MAX_LINKS, RTC_SDP_MAX, RTC_ICE_MAX; voice.ts's limits
const VOICE_AGE_MS: f64 = 864e5;
const MAX_PEERS: usize = 7;
const MAX_LINKS: usize = 15;
const SDP_MAX: usize = 16_000;
const ICE_MAX: usize = 1_000;
const TOGGLES: usize = 8;
const TOGGLE_MS: f64 = 60_000.0;
const SIGNALS: usize = 300;
const SIGNAL_MS: f64 = 10_000.0;
const CHANNELS: usize = 30;
/// most blocked accounts kept per player (api.ts FRIENDS_TO_ROOMS sends at most 1000)
pub(crate) const BLOCKS_MAX: usize = 1000;
/// shared/voice.ts VOICE_MSG, shared/age.ts KID_MSG.voice
/// (a guest listens: the mic needs an account, a7abd2de)
const MSG_GUEST_TALK: &str = "Sign in to talk.";
const MSG_LISTEN: &str = "New accounts can listen but not talk yet.";
const MSG_MUTED: &str = "You\u{2019}re muted, so you can listen but not talk.";
const MSG_SLOW: &str = "Slow down. Voice is back in a few seconds.";
const MSG_KID: &str = "Voice is off on this account.";
/// a guest without relay servers (it can reach nobody: a guest is close to no one)
const MSG_GUEST: &str = "Sign in to use voice.";

/// voice.ts nextK: sessions numbered across the process
static NEXT_K: AtomicU32 = AtomicU32::new(0);

/// a member's seat: its session, the channel it talks on (true: All), whether it hears both, whether its browser holds
/// relay servers (`r`), the last list sent
#[derive(Clone, Debug, Default)]
pub struct VoiceSeat {
    k: u32,
    all: bool,
    ha: bool,
    r: bool,
    sent: String,
}
/// a player's voice: its seat while in voice, and its limits (toggles, setup messages, channel changes: times, ms)
#[derive(Clone, Debug, Default)]
pub struct PVoice {
    pub seat: Option<VoiceSeat>,
    toggles: Vec<f64>,
    sig: Vec<f64>,
    ch: Vec<f64>,
}
fn over(list: &mut Vec<f64>, max: usize, ms: f64, now: f64) -> bool {
    while !list.is_empty() && now - list[0] > ms {
        list.remove(0);
    }
    if list.len() >= max {
        return true;
    }
    list.push(now);
    false
}
/// JavaScript's whitespace (\s and String.prototype.trim: WhiteSpace and LineTerminator); Rust's is_whitespace differs
/// in U+0085 (not JS's) and U+FEFF (JS's)
pub(crate) fn js_ws(c: char) -> bool {
    matches!(c, '\t' | '\n' | '\u{b}' | '\u{c}' | '\r' | ' ' | '\u{a0}' | '\u{1680}' | '\u{2000}'..='\u{200a}' | '\u{2028}' | '\u{2029}' | '\u{202f}' | '\u{205f}' | '\u{3000}' | '\u{feff}')
}
/// s.split(/\s+/): empty pieces where it starts or ends with whitespace, [""] for ""
fn js_split_ws(s: &str) -> Vec<String> {
    let mut out = vec![];
    let mut cur = String::new();
    let mut in_ws = false;
    for c in s.chars() {
        if js_ws(c) {
            if !in_ws {
                out.push(std::mem::take(&mut cur));
                in_ws = true;
            }
        } else {
            in_ws = false;
            cur.push(c);
        }
    }
    out.push(cur);
    out
}
/// /^prefix/i for an ASCII prefix (a non-ASCII character never matches an ASCII one without the u flag)
fn strip_ci<'a>(s: &'a str, prefix: &str) -> Option<&'a str> {
    let n = prefix.len();
    (s.len() >= n && s.as_bytes()[..n].eq_ignore_ascii_case(prefix.as_bytes())).then(|| &s[n..])
}
/// shared/voice.ts NO_ADDR
const NO_ADDR: &str = "0.0.0.0";
/// relayCandidate: a candidate line's attribute (without "a=" or "candidate:") made relay only (its related address
/// and port gone), or None to drop it
fn relay_candidate(c: &str) -> Option<String> {
    let mut t = js_split_ws(c.trim_matches(js_ws));
    // (foundation component transport priority address port "typ" type [raddr a rport p] [ext ...])
    if t.len() < 8 || t[6].to_lowercase() != "typ" || t[7].to_lowercase() != "relay" {
        return None;
    }
    let mut i = 8;
    while i + 1 < t.len() {
        let k = t[i].to_lowercase();
        if k == "raddr" {
            t[i + 1] = NO_ADDR.into();
        } else if k == "rport" {
            t[i + 1] = "0".into();
        }
        i += 2;
    }
    Some(t.join(" "))
}
/// relaySdp: a description with only relay candidates and no addresses in its connection, RTCP and origin lines
fn relay_sdp(sdp: &str) -> String {
    let mut out: Vec<String> = vec![];
    // (sdp.split(/\r?\n/): each line but the last loses the \r before its \n)
    let parts: Vec<&str> = sdp.split('\n').collect();
    let last = parts.len() - 1;
    for (n, part) in parts.iter().enumerate() {
        let line = if n < last { part.strip_suffix('\r').unwrap_or(part) } else { part };
        if let Some(c) = strip_ci(line, "a=candidate:") {
            if let Some(c) = relay_candidate(c) {
                out.push(format!("a=candidate:{c}"));
            }
        } else if strip_ci(line, "a=remote-candidates:").is_some() {
            continue;
        } else if strip_ci(line, "c=").is_some() {
            out.push(format!("c=IN IP4 {NO_ADDR}"));
        } else if let Some(rest) = strip_ci(line, "a=rtcp:") {
            // (/^a=rtcp:(\d{1,5})/i, else 9)
            let d: String = rest.chars().take_while(|c| c.is_ascii_digit()).take(5).collect();
            out.push(format!("a=rtcp:{} IN IP4 {NO_ADDR}", if d.is_empty() { "9" } else { &d }));
        } else if strip_ci(line, "o=").is_some() {
            let t = js_split_ws(line);
            out.push(if t.len() >= 6 { format!("{} IP4 127.0.0.1", t[..4].join(" ")) } else { line.to_string() });
        } else {
            out.push(line.to_string());
        }
    }
    out.join("\r\n")
}
/// cleanSignal: a setup message checked and stripped to what it may carry; relay: between players who didn't choose
/// each other, relay candidates only (relay_sdp; a trickled candidate that isn't one is dropped)
fn clean_signal(d: &Value, relay: bool) -> Option<Value> {
    let o = d.as_object()?;
    if let Some(s) = o.get("sdp") {
        let t = s["type"].as_str().filter(|t| *t == "offer" || *t == "answer")?;
        let sdp = s["sdp"].as_str()?;
        if sdp.encode_utf16().count() > SDP_MAX || !sdp.starts_with("v=0") {
            return None;
        }
        return Some(json!({ "sdp": { "type": t, "sdp": if relay { relay_sdp(sdp) } else { sdp.to_string() } } }));
    }
    if let Some(c) = o.get("ice") {
        if c.is_null() {
            return Some(json!({ "ice": null }));
        }
        let cand = c.as_object().and_then(|c| c.get("candidate")).and_then(|x| x.as_str())?;
        if cand.encode_utf16().count() > ICE_MAX {
            return None;
        }
        let mid = c["sdpMid"].as_str().filter(|m| m.encode_utf16().count() <= 32).map_or(Value::Null, |m| json!(m));
        let line = c["sdpMLineIndex"].as_f64().filter(|l| l.fract() == 0.0 && *l >= 0.0 && *l < 16.0).map_or(Value::Null, |l| json!(l as i64));
        let mut cand = cand.to_string();
        if relay && !cand.is_empty() {
            // (the empty candidate ends the list; anything else must be a relay one: /^(?:a=)?candidate:(.*)$/is)
            let t = cand.trim_matches(js_ws);
            let rest = strip_ci(t, "a=").and_then(|r| strip_ci(r, "candidate:")).or_else(|| strip_ci(t, "candidate:"))?;
            cand = format!("candidate:{}", relay_candidate(rest)?);
        }
        return Some(json!({ "ice": { "candidate": cand, "sdpMid": mid, "sdpMLineIndex": line } }));
    }
    None
}
/// sdpSends: whether a description offers to send audio: an audio
/// media section (m=audio, any case) that isn't rejected (port 0) and whose direction is sendrecv or sendonly. A
/// section's direction is its last direction attribute, exactly a=sendrecv, a=sendonly, a=recvonly or a=inactive
/// (a=recvonly-x is not one), sendrecv when it has none; a session-level direction (before the first m= line) is not
/// read (RFC 3264 section 5.1). The old reading took any a=recvonly or a=inactive line in the section, the first one
/// winning over a later a=sendrecv
fn sdp_sends(sdp: &str) -> bool {
    // (sdp.split(/\r?\n/))
    let lines: Vec<&str> = sdp.split('\n').map(|l| l.strip_suffix('\r').unwrap_or(l)).collect();
    // (/^m=/i)
    let is_m = |l: &str| l.len() >= 2 && l.as_bytes()[0].eq_ignore_ascii_case(&b'm') && l.as_bytes()[1] == b'=';
    let Some(mut i) = lines.iter().position(|l| is_m(l)) else { return false };
    while i < lines.len() {
        let mut j = i + 1;
        while j < lines.len() && !is_m(lines[j]) {
            j += 1;
        }
        if sdp_audio_open(lines[i]) {
            let d = lines[i + 1..j].iter().fold("sendrecv", |d, l| sdp_dir(l).unwrap_or(d));
            if d == "sendrecv" || d == "sendonly" {
                return true;
            }
        }
        i = j;
    }
    false
}
/// an m= line /^m=(\S+)\s+(\d+)/i of media audio (any case) and a port that is not 0
fn sdp_audio_open(l: &str) -> bool {
    let rest = &l[2..];
    let media_end = rest.find(js_ws).unwrap_or(rest.len());
    let (media, rest) = rest.split_at(media_end);
    let port = rest.trim_start_matches(js_ws);
    if media.is_empty() || port.len() == rest.len() {
        return false;
    }
    let digits = &port[..port.bytes().position(|b| !b.is_ascii_digit()).unwrap_or(port.len())];
    media.eq_ignore_ascii_case("audio") && !digits.is_empty() && digits.bytes().any(|b| b != b'0')
}
/// a direction attribute line /^a=([A-Za-z-]+)\s*$/ naming sendrecv, sendonly, recvonly or inactive (any case)
fn sdp_dir(l: &str) -> Option<&'static str> {
    let rest = l.strip_prefix("a=")?;
    let end = rest.bytes().position(|b| !(b.is_ascii_alphabetic() || b == b'-')).unwrap_or(rest.len());
    let (w, tail) = rest.split_at(end);
    if w.is_empty() || !tail.chars().all(js_ws) {
        return None;
    }
    ["sendrecv", "sendonly", "recvonly", "inactive"].into_iter().find(|d| w.eq_ignore_ascii_case(d))
}

#[cfg_attr(tb_units, tb_units::units)] impl Room {
    /// voiceRefusal: why this player can't use voice ("bot": silently not)
    fn voice_refusal(&self, i: usize) -> Option<&'static str> {
        let p = &self.players[i];
        if p.bot.is_some() {
            Some("bot")
        } else if p.ext.kid {
            Some(MSG_KID)
        } else {
            None
        }
    }
    /// voiceTalks: may talk, not only listen
    fn voice_talks(&self, i: usize, now: f64) -> bool {
        // (a guest listens, in public and private games alike)
        if self.voice_refusal(i).is_some() || self.players[i].ext.user_id.is_none() || self.players[i].ext.muted_until > now {
            return false;
        }
        if self.is_private {
            return true;
        }
        let age = self.players[i].ext.created.filter(|c| *c != 0.0).map_or(f64::INFINITY, |c| now - c);
        age >= VOICE_AGE_MS
    }
    /// chLinked: teammates; an enemy while one talks on All and the other hears All
    fn voice_linked(&self, a: usize, b: usize) -> bool {
        let (p, o) = (&self.players[a], &self.players[b]);
        if p.team == o.team {
            return true;
        }
        // (where Nearby is on, everyone in voice is on it: wide)
        if self.nearby_voice() && (p.ext.voice.seat.is_some() || o.ext.voice.seat.is_some()) {
            return true;
        }
        let hears_all = |s: &Option<VoiceSeat>| s.as_ref().map_or(false, |s| s.ha || s.all);
        let talks_all = |s: &Option<VoiceSeat>| s.as_ref().map_or(false, |s| s.all);
        (talks_all(&p.ext.voice.seat) && hears_all(&o.ext.voice.seat)) || (talks_all(&o.ext.voice.seat) && hears_all(&p.ext.voice.seat))
    }
    /// voiceClose: players who chose each other: both signed in, and friends (each in the other's list) or the same
    /// private group (groups.rs PGroup: tagged in this game, and neither a public group's, which has a code anyone may
    /// join with)
    fn voice_close(&self, a: usize, b: usize) -> bool {
        let (p, o) = (&self.players[a].ext, &self.players[b].ext);
        let private = |g: &super::groups::PGroup| g.open.as_ref().map_or(true, |(_, code)| code.is_empty());
        match (p.user_id, o.user_id) {
            (Some(_), Some(_)) if p.grp.n > 0 && p.grp.n == o.grp.n && private(&p.grp) && private(&o.grp) => true,
            (Some(pu), Some(ou)) => p.friends.contains(&ou) && o.friends.contains(&pu),
            _ => false,
        }
    }
    /// reachOf: how two members in voice connect: Some(false) directly (close), Some(true) only through relays,
    /// Err(()) cut (they would hear each other, but one has no relay), None not at all. Spectators in a live game (not
    /// warm-up, not the end screen) link only with spectators, as typed chat does.
    fn voice_reach(&self, a: usize, b: usize) -> Result<Option<bool>, ()> {
        if self.voice_apart(a, b) {
            return Ok(None);
        }
        let live = !self.nearby_voice() && self.phase != PHASE_WARMUP && self.phase != PHASE_ENDED;
        if live && (self.players[a].team == 0) != (self.players[b].team == 0) {
            return Ok(None);
        }
        if !self.voice_linked(a, b) {
            return Ok(None);
        }
        if self.voice_close(a, b) {
            return Ok(Some(false));
        }
        let r = |i: usize| self.players[i].ext.voice.seat.as_ref().map_or(false, |s| s.r);
        if r(a) && r(b) { Ok(Some(true)) } else { Err(()) }
    }
    /// voice-blocks: either blocked the other (by account)
    fn voice_apart(&self, a: usize, b: usize) -> bool {
        let (p, o) = (&self.players[a].ext, &self.players[b].ext);
        match (p.user_id, o.user_id) {
            (Some(pu), Some(ou)) => p.blocks.contains(&ou) || o.blocks.contains(&pu),
            _ => false,
        }
    }
    /// World's voice-block: account `user` blocked (`on`) or unblocked `other`; true when this room has `user`. Every
    /// member's list goes out again at once (only the lists that changed are sent)
    pub fn voice_block(&mut self, user: i64, other: i64, on: bool) -> bool {
        let mut had = false;
        for p in self.players.iter_mut().filter(|p| p.bot.is_none() && p.ext.user_id == Some(user)) {
            had = true;
            p.ext.blocks.retain(|b| *b != other);
            if on {
                p.ext.blocks.insert(0, other);
                p.ext.blocks.truncate(BLOCKS_MAX);
            }
        }
        if had {
            self.voice_sync();
        }
        had
    }
    /// voicePeers (peersOf): whom member i connects to now, and whether someone was cut off (no relay on one side)
    fn voice_peers(&self, i: usize, now: f64) -> (Vec<Value>, bool) {
        let mut mates = vec![];
        let mut others = vec![];
        let mut fo = false;
        let team = self.players[i].team;
        for (j, o) in self.players.iter().enumerate() {
            if j == i || self.voice_refusal(j).is_some() {
                continue;
            }
            let Some(s) = &o.ext.voice.seat else { continue };
            match self.voice_reach(i, j) {
                Ok(Some(_)) => {}
                Ok(None) => continue,
                Err(()) => {
                    fo = true;
                    continue;
                }
            }
            let mut q = json!({ "id": o.id, "k": s.k, "tx": self.voice_talks(j, now) });
            // (heardOf: on Nearby where it's on, whatever it picked; then no Hear All flag)
            let nb = self.nearby_voice();
            if nb {
                q["ch"] = json!("nearby");
            } else if s.all {
                q["ch"] = json!("all");
            }
            if !s.ha && !nb {
                q["ha"] = json!(false);
            }
            if o.team == team {
                if mates.len() < MAX_PEERS {
                    mates.push(q);
                }
            } else {
                others.push(q);
            }
        }
        mates.extend(others);
        mates.truncate(MAX_LINKS);
        (mates, fo)
    }
    /// voiceSync: each member its list, when it changed
    pub fn voice_sync(&mut self) {
        let now = self.date_now();
        for i in 0..self.players.len() {
            if self.players[i].ext.voice.seat.is_none() {
                continue;
            }
            let tx = self.voice_talks(i, now);
            let (peers, fo) = self.voice_peers(i, now);
            let (nb, nbo) = (self.nearby_voice(), self.nearby_owner(i));
            let key = format!("{}|{}|{}{}{}|{}", tx as u8, self.players[i].team, nb as u8, nbo as u8, fo as u8, peers.iter().map(|q| format!("{}:{}:{}:{}:{}", q["id"], q["k"], (q["tx"] == true) as u8, q["ch"].as_str().unwrap_or(""), if q["ha"] == false { 0 } else { 1 })).collect::<Vec<_>>().join(","));
            let p = &mut self.players[i];
            let s = p.ext.voice.seat.as_mut().unwrap();
            if s.sent == key {
                continue;
            }
            s.sent = key;
            let (id, k, muted, guest) = (p.id, s.k, p.ext.muted_until > now, p.ext.user_id.is_none());
            let mut m = json!({ "t": "voice", "on": true, "k": k, "tx": tx, "peers": peers });
            if nb {
                m["nb"] = json!(true);
            }
            if nbo {
                m["nbo"] = json!(true);
            }
            if fo {
                m["fo"] = json!(true);
            }
            if !tx {
                m["why"] = json!(if guest { MSG_GUEST_TALK } else if muted { MSG_MUTED } else { MSG_LISTEN });
            }
            self.say_to(id, m);
        }
    }
    fn nearby_default(&self) -> bool {
        self.hangout && self.place_owner.is_none()
    }
    pub(crate) fn nearby_voice(&self) -> bool {
        self.hang_nearby.unwrap_or_else(|| self.nearby_default()) && self.hang_on()
    }
    fn nearby_owner(&self, i: usize) -> bool {
        let p = &self.players[i];
        if !self.hang_on() || p.bot.is_some() || p.ext.user_id.is_none() {
            return false;
        }
        match self.place_owner {
            Some(o) => p.ext.user_id == Some(o),
            None => self.is_private && p.id == self.next.host_id,
        }
    }
    pub(crate) fn voice_nearby(&mut self, i: usize, msg: &Value) {
        let on = crate::objects::truthy(&msg["on"]);
        if !self.nearby_owner(i) || on == self.hang_nearby.unwrap_or_else(|| self.nearby_default()) {
            return;
        }
        self.hang_nearby = Some(on);
        for p in self.players.iter_mut() {
            if let Some(s) = p.ext.voice.seat.as_mut() {
                s.sent = String::new();
            }
        }
        self.voice_sync();
    }
    /// each tick the players list or the state changed: the members' lists again (Room.broadcastTick's voiceSync; the
    /// state too, as a spectator's links follow the phase)
    pub(crate) fn voice_tick(&mut self) {
        if !self.players.iter().any(|p| p.ext.voice.seat.is_some()) {
            return;
        }
        let pl = format!("{}{}", self.players_text(), self.tick_state_text());
        if pl != self.voice_pl {
            self.voice_pl = pl;
            self.voice_sync();
        }
    }
    /// voiceDropped: a dropped connection is out of voice at once
    pub(crate) fn voice_dropped(&mut self, i: usize) {
        if self.players[i].ext.voice.seat.take().is_some() {
            self.voice_sync();
        }
    }
    /// the 'voice' message: on or off, with the channel (Team or All), Hear All (missing: on) and whether the browser
    /// holds relay servers (`r: true`)
    pub(crate) fn voice_toggle(&mut self, i: usize, msg: &Value) {
        let on = msgs::truthy(&msg["on"]);
        let now = self.now_ms;
        let id = self.players[i].id;
        match self.voice_refusal(i) {
            Some("bot") => return,
            Some(why) => return self.say_to(id, json!({ "t": "voice", "on": false, "err": why })),
            None => {}
        }
        let relay = msg["r"] == Value::Bool(true);
        // (a guest is close to nobody: without relay servers voice could reach no one)
        if on && self.players[i].ext.user_id.is_none() && !relay {
            return self.say_to(id, json!({ "t": "voice", "on": false, "err": MSG_GUEST }));
        }
        let all = msg["ch"] == "all";
        let hears = msg["ha"] != Value::Bool(false);
        let v = &mut self.players[i].ext.voice;
        if on == v.seat.is_some() {
            if on {
                let s = v.seat.as_ref().unwrap();
                if all != s.all || hears != s.ha || relay != s.r {
                    if over(&mut v.ch, CHANNELS, TOGGLE_MS, now) {
                        return;
                    }
                    let s = v.seat.as_mut().unwrap();
                    s.all = all;
                    s.ha = hears;
                    s.r = relay;
                } else {
                    // (already there: said again, for a page that lost track)
                    v.seat.as_mut().unwrap().sent.clear();
                }
                self.voice_sync();
            }
            return;
        }
        if over(&mut v.toggles, TOGGLES, TOGGLE_MS, now) {
            return self.say_to(id, json!({ "t": "voice", "on": false, "err": MSG_SLOW }));
        }
        if on {
            v.seat = Some(VoiceSeat { k: NEXT_K.fetch_add(1, Ordering::Relaxed) + 1, all, ha: hears, r: relay, sent: String::new() });
        } else {
            v.seat = None;
            self.say_to(id, json!({ "t": "voice", "on": false }));
        }
        self.voice_sync();
    }
    /// the 'rtc' message: a setup message for player `to`, session `k`, dropped quietly unless both are in voice and
    /// linked, the session matches, and a listen-only sender isn't offering to send audio; between players who aren't
    /// close it carries relay candidates only
    pub(crate) fn voice_relay(&mut self, i: usize, msg: &Value) {
        let now = self.now_ms;
        let Some(mine) = self.players[i].ext.voice.seat.as_ref().map(|s| s.k) else { return };
        if self.voice_refusal(i).is_some() {
            return;
        }
        let Some(j) = msg["to"].as_f64().filter(|t| t.fract() == 0.0 && (0.0..=255.0).contains(t)).and_then(|t| self.idx(t as u8)) else { return };
        if j == i || self.voice_refusal(j).is_some() {
            return;
        }
        let Some(theirs) = self.players[j].ext.voice.seat.as_ref().map(|s| s.k) else { return };
        if msg["k"].as_f64() != Some(theirs as f64) {
            return;
        }
        let Ok(Some(relay)) = self.voice_reach(i, j) else { return };
        let Some(sig) = clean_signal(&msg["d"], relay) else { return };
        if let Some(sdp) = sig["sdp"]["sdp"].as_str() {
            if !self.voice_talks(i, now) && sdp_sends(sdp) {
                return;
            }
        }
        if over(&mut self.players[i].ext.voice.sig, SIGNALS, SIGNAL_MS, now) {
            return;
        }
        let (from, to) = (self.players[i].id, self.players[j].id);
        self.say_to(to, json!({ "t": "rtc", "from": from, "k": mine, "d": sig }));
    }
}

/// `tb-rooms voicesig <file>` (tools/voice-dump.ts): clean_signal against the TypeScript's cleanSignal on each case
pub fn check(path: &str) {
    let js: Value = serde_json::from_str(&std::fs::read_to_string(path).expect("file")).expect("json");
    let (mut n, mut same) = (0, 0);
    for x in js.as_array().unwrap() {
        n += 1;
        let got = clean_signal(&x["d"], x["relay"] == true).unwrap_or(Value::Null);
        if got == x["want"] {
            same += 1;
        } else if n - same <= 5 {
            say!("{} relay {}: rs {got} ts {}", x["d"], x["relay"], x["want"]);
        }
    }
    say!("voice setup messages: {same} of {n} identical");
    if same != n {
        std::process::exit(1);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn sends() {
        assert!(sdp_sends("v=0\r\no=x\r\nm=audio 9 UDP\r\na=sendrecv\r\n"));
        assert!(sdp_sends("v=0\nm=audio 9 UDP\n"));
        assert!(!sdp_sends("v=0\r\nm=audio 9 UDP\r\na=recvonly\r\n"));
        assert!(!sdp_sends("v=0\r\nm=audio 0 UDP\r\n"));
        assert!(!sdp_sends("v=0\r\nm=video 9 UDP\r\n"));
        assert!(!sdp_sends("v=0\r\nm=audio 9 UDP\r\na=inactive\r\n"));
        assert!(sdp_sends("v=0\r\nm=audio 9 UDP\r\na=inactivex\r\n"));
    }
    /// the site's 16 shapes (scripts/voice-send-test.ts "sdpSends", shared/voice.ts): each media section's last direction
    /// attribute decides, a=recvonly-x is not one, no direction is sendrecv. Control: the old reading (any a=recvonly
    /// or a=inactive line, m=audio in lower case only) got 3 of them wrong
    #[test]
    fn sends_last_direction() {
        let sec = |l: &[&str]| ["v=0", "o=- 1 2 IN IP4 127.0.0.1", "s=-", "t=0 0"].iter().chain(l.iter()).chain([""].iter()).copied().collect::<Vec<_>>().join("\r\n");
        let a = "m=audio 9 UDP/TLS/RTP/SAVPF 111";
        let cases: Vec<(&str, String, bool)> = vec![
            ("sendrecv", sec(&[a, "a=sendrecv"]), true),
            ("sendonly", sec(&[a, "a=sendonly"]), true),
            ("no direction (sendrecv)", sec(&[a, "a=mid:0"]), true),
            ("recvonly", sec(&[a, "a=recvonly"]), false),
            ("inactive", sec(&[a, "a=inactive"]), false),
            ("rejected (port 0)", sec(&["m=audio 0 UDP/TLS/RTP/SAVPF 111", "a=sendrecv"]), false),
            ("a=recvonly-x (not a direction: sendrecv)", sec(&[a, "a=recvonly-x"]), true),
            ("a=recvonly then a=sendrecv (the last wins)", sec(&[a, "a=recvonly", "a=sendrecv"]), true),
            ("a=sendrecv then a=recvonly (the last wins)", sec(&[a, "a=sendrecv", "a=recvonly"]), false),
            ("an extmap naming recvonly, then sendrecv", sec(&[a, "a=extmap:1/recvonly urn:x", "a=sendrecv"]), true),
            ("m=AUDIO (any case)", sec(&["m=AUDIO 9 UDP/TLS/RTP/SAVPF 111", "a=sendrecv"]), true),
            ("audio after a recvonly video section", sec(&["m=video 9 UDP 96", "a=recvonly", "m=audio 9 UDP 111", "a=sendrecv"]), true),
            ("a recvonly audio section beside a sending one", sec(&["m=audio 9 UDP 111", "a=recvonly", "m=audio 9 UDP 111", "a=mid:1"]), true),
            ("a session-level recvonly is not read (a browser may ignore it)", sec(&["a=recvonly", "m=audio 9 UDP 111", "a=mid:0"]), true),
            ("video only", sec(&["m=video 9 UDP 96", "a=sendrecv"]), false),
            ("LF line ends", sec(&["m=audio 9 UDP 111", "a=recvonly"]).replace("\r\n", "\n"), false),
        ];
        assert_eq!(cases.len(), 16);
        let wrong: Vec<&str> = cases.iter().filter(|(_, d, want)| sdp_sends(d) != *want).map(|c| c.0).collect();
        assert!(wrong.is_empty(), "{wrong:?}");
        // (edges of the m= line and a direction line, as the site's regexes read them)
        for (d, want) in [("m=audio\t9 x", true), ("m=audio  00 x", false), ("m=audio x", false), ("m=audio", false), ("m= 9", false), ("M=audio 9", true), ("m=audio 9", true)] {
            assert_eq!(sdp_sends(&format!("v=0\r\n{d}\r\n")), want, "{d}");
        }
        for (l, want) in [("a=RECVONLY", false), ("a=recvonly  ", false), ("a=recvonly\u{a0}", false), ("a= recvonly", true), ("A=recvonly", true), ("a=recvonly;x", true)] {
            assert_eq!(sdp_sends(&format!("v=0\r\nm=audio 9 UDP\r\n{l}\r\n")), want, "{l:?}");
        }
    }
    #[test]
    fn signals() {
        assert_eq!(clean_signal(&json!({ "sdp": { "type": "offer", "sdp": "v=0 x", "junk": 1 } }), false), Some(json!({ "sdp": { "type": "offer", "sdp": "v=0 x" } })));
        assert_eq!(clean_signal(&json!({ "sdp": { "type": "pranswer", "sdp": "v=0" } }), false), None);
        assert_eq!(clean_signal(&json!({ "ice": null }), false), Some(json!({ "ice": null })));
        assert_eq!(clean_signal(&json!({ "ice": { "candidate": "c", "sdpMid": "0", "sdpMLineIndex": 3 } }), false), Some(json!({ "ice": { "candidate": "c", "sdpMid": "0", "sdpMLineIndex": 3 } })));
        assert_eq!(clean_signal(&json!({ "ice": { "candidate": "c", "sdpMLineIndex": 2.5 } }), false), Some(json!({ "ice": { "candidate": "c", "sdpMid": null, "sdpMLineIndex": null } })));
    }
    /// scripts/voice-relay-test.ts's cleaner cases (shared/voice.ts cleanSignal relay)
    const RELAY_IP: &str = "198.18.0.7";
    const HOST4: &str = "a=candidate:1 1 udp 2122260223 192.168.1.20 51234 typ host generation 0 network-id 1";
    const SRFLX: &str = "a=candidate:4 1 udp 1686052607 203.0.113.45 51234 typ srflx raddr 192.168.1.20 rport 51234 generation 0";
    fn lines() -> Vec<(&'static str, String)> {
        vec![
            ("host4", HOST4.into()),
            ("host6", "a=candidate:2 1 udp 2122262783 2001:db8::1:2 51235 typ host generation 0".into()),
            ("mdns", "a=candidate:3 1 udp 2122260223 4f1c2d3e-aaaa-bbbb-cccc-1234567890ab.local 51236 typ host generation 0".into()),
            ("srflx", SRFLX.into()),
            ("srflx6", "a=candidate:5 1 udp 1686052607 2001:db8:abcd::45 51234 typ srflx raddr 2001:db8::1:2 rport 51235".into()),
            ("prflx", "a=candidate:6 1 udp 1845501695 203.0.113.46 60000 typ prflx raddr 192.168.1.20 rport 51234".into()),
            ("tcp", "a=candidate:7 1 tcp 1518280447 192.168.1.20 9 typ host tcptype active generation 0".into()),
            ("upper", "a=candidate:8 1 UDP 2122260223 10.0.0.8 51237 TYP HOST".into()),
            ("relay", format!("a=candidate:9 1 udp 41885439 {RELAY_IP} 3478 typ relay raddr 203.0.113.45 rport 51234 generation 0")),
            ("relay6", format!("a=candidate:10 1 udp 41885439 {RELAY_IP} 3479 typ relay raddr 2001:db8:abcd::45 rport 51234")),
            ("notyp", "a=candidate:11 1 udp 41885439 203.0.113.47 3478 relay".into()),
            ("remote", "a=remote-candidates:1 203.0.113.45 51234".into()),
        ]
    }
    fn head(ip: &str, c6: bool) -> String {
        let c = if c6 { "IP6 2001:db8:abcd::45".to_string() } else { format!("IP4 {ip}") };
        format!("v=0\r\no=- 4611731400430051336 2 IN IP4 {ip}\r\ns=-\r\nt=0 0\r\na=group:BUNDLE 0\r\nm=audio 51234 UDP/TLS/RTP/SAVPF 111\r\nc=IN {c}\r\na=rtcp:51235 IN IP4 {ip}\r\n")
    }
    const TAIL: &str = "a=ice-ufrag:abcd\r\na=ice-pwd:efghijklmnopqrstuvwxyz12\r\na=fingerprint:sha-256 AA:BB:CC:DD:EE:FF:00:11:22:33:44:55:66:77:88:99:AA:BB:CC:DD:EE:FF:00:11:22:33:44:55:66:77:88:99\r\na=mid:0\r\na=sendrecv\r\na=rtpmap:111 opus/48000/2\r\na=end-of-candidates\r\n";
    /// the players' own addresses in these cases (the relay's 198.18.0.7, 0.0.0.0 and 127.0.0.1 may stay)
    fn leaks(s: &str) -> Vec<&'static str> {
        ["192.168.1.20", "203.0.113.4", "2001:db8", ".local", "10.0.0.8"].into_iter().filter(|a| s.contains(a)).collect()
    }
    fn sdp_of(v: Option<Value>) -> String {
        v.and_then(|v| v["sdp"]["sdp"].as_str().map(String::from)).unwrap_or_default()
    }
    fn ice(c: &str) -> Option<Value> {
        clean_signal(&json!({ "ice": { "candidate": c, "sdpMid": "0", "sdpMLineIndex": 0 } }), true)
    }
    #[test]
    fn relay_only() {
        let all = lines().iter().map(|l| l.1.clone()).collect::<Vec<_>>().join("\r\n") + "\r\n";
        for ty in ["offer", "answer"] {
            for nl in ["\r\n", "\n"] {
                let raw = (head("203.0.113.45", false) + &all + TAIL).replace("\r\n", nl);
                let s = sdp_of(clean_signal(&json!({ "sdp": { "type": ty, "sdp": raw } }), true));
                assert!(s.starts_with("v=0") && leaks(&s).is_empty(), "{ty} {nl:?}: every address but the relay's gone: {s}");
                let cands: Vec<&str> = s.split("\r\n").filter(|l| l.starts_with("a=candidate:")).collect();
                assert!(cands.len() == 2 && cands.iter().all(|l| l.contains(" typ relay raddr 0.0.0.0 rport 0")), "the two relay candidates kept: {cands:?}");
                for l in ["a=ice-ufrag:abcd", "a=mid:0", "a=sendrecv", "a=rtpmap:111 opus/48000/2", "a=end-of-candidates", "m=audio 51234 UDP/TLS/RTP/SAVPF 111"] {
                    assert!(s.contains(l), "the rest of the description kept: {l}");
                }
                assert!(!s.to_lowercase().contains("a=remote-candidates"));
                assert!(s.contains("c=IN IP4 0.0.0.0\r\na=rtcp:51235 IN IP4 0.0.0.0\r\n") && s.contains("o=- 4611731400430051336 2 IN IP4 127.0.0.1\r\n"));
            }
        }
        let s = sdp_of(clean_signal(&json!({ "sdp": { "type": "answer", "sdp": head("203.0.113.45", true) + &lines()[1].1 + "\r\n" + TAIL } }), true));
        assert!(s.contains("c=IN IP4 0.0.0.0") && leaks(&s).is_empty(), "IPv6 connection line: {s}");
        let raw = head("203.0.113.45", false) + &all + TAIL;
        assert_eq!(sdp_of(clean_signal(&json!({ "sdp": { "type": "offer", "sdp": raw } }), false)), raw, "without relay: as sent");
        assert_eq!(relay_sdp(&raw), sdp_of(clean_signal(&json!({ "sdp": { "type": "offer", "sdp": raw } }), true)));
        for (k, line) in lines() {
            if k == "relay" || k == "relay6" || k == "remote" {
                continue;
            }
            assert!(ice(&line[2..]).is_none() && ice(&line).is_none(), "trickled {k}: dropped");
        }
        let r = ice(&lines()[8].1[2..]).unwrap();
        let c = r["ice"]["candidate"].as_str().unwrap();
        assert!(c.starts_with("candidate:9 ") && c.contains(" typ relay raddr 0.0.0.0 rport 0") && leaks(c).is_empty(), "trickled relay: {c}");
        let r = ice(&lines()[9].1).unwrap();
        let c = r["ice"]["candidate"].as_str().unwrap();
        assert!(c.starts_with("candidate:10 ") && leaks(c).is_empty(), "trickled relay with a=: {c}");
        assert_eq!(ice(""), Some(json!({ "ice": { "candidate": "", "sdpMid": "0", "sdpMLineIndex": 0 } })));
        assert_eq!(clean_signal(&json!({ "ice": null }), true), Some(json!({ "ice": null })));
        assert!(ice("candidate:foo").is_none() && ice("hello 1 2 3 4 5 typ relay").is_none() && ice("candidate:1 1 udp 1 1.2.3.4 5 typ").is_none(), "junk dropped");
        let h = clean_signal(&json!({ "ice": { "candidate": &HOST4[2..], "sdpMid": "0", "sdpMLineIndex": 0 } }), false).unwrap();
        assert_eq!(h["ice"]["candidate"], &HOST4[2..], "without relay: a host candidate as sent");
        // (JavaScript's whitespace, not Rust's: U+FEFF splits, U+0085 doesn't)
        assert_eq!(relay_candidate("1\u{feff}1 udp 1 198.18.0.7 9 typ relay raddr 1.2.3.4 rport 5"), Some("1 1 udp 1 198.18.0.7 9 typ relay raddr 0.0.0.0 rport 0".into()));
        assert_eq!(relay_candidate("1\u{85}1 udp 1 198.18.0.7 9 typ relay"), None);
        assert_eq!(js_split_ws(" a  b "), vec!["", "a", "b", ""]);
        assert_eq!(js_split_ws(""), vec![""]);
        assert_eq!(relay_sdp("v=0\r\nA=RTCP:1234567 x\r\no=a b c\r\nC=IN IP6 ::1\r"), "v=0\r\na=rtcp:12345 IN IP4 0.0.0.0\r\no=a b c\r\nc=IN IP4 0.0.0.0");
    }
}

#[cfg(test)]
mod block_tests {
    use super::*;
    /// a game on a flat map: A and B (red) and C (blue), all signed in, all people, all in voice on Team (A on All)
    fn game() -> (Room, [u8; 3]) {
        let map: Value = serde_json::from_str(&std::fs::read_to_string(format!("{}/maps/flat-ctf.json", env!("CARGO_MANIFEST_DIR"))).unwrap()).unwrap();
        let mut base: Value = serde_json::from_str(include_str!("../tests/room-base.json")).unwrap();
        base["players"] = json!([{ "name": "A", "team": 1 }, { "name": "B", "team": 1 }, { "name": "C", "team": 2 }]);
        let mut room = Room::from_map(&map, &base, &[1, 1, 2]).expect("map engine");
        room.is_private = true;
        let mut ids = [0u8; 3];
        for (n, (name, uid)) in [("A", 1), ("B", 2), ("C", 3)].into_iter().enumerate() {
            let i = room.players.iter().position(|p| p.name == name).unwrap();
            room.players[i].bot = None;
            room.players[i].ext.user_id = Some(uid);
            ids[n] = room.players[i].id;
        }
        room.now_ms = 1e12;
        for (n, id) in ids.iter().enumerate() {
            let i = room.idx(*id).unwrap();
            room.voice_toggle(i, &json!({ "t": "voice", "on": true, "ch": if n == 0 { "all" } else { "team" }, "r": true }));
        }
        room.out.clear();
        (room, ids)
    }
    /// the newest voice list each player got since the last look: their peers' ids and whether each may talk
    fn lists(room: &mut Room) -> Vec<(u8, Vec<(u64, bool)>, bool)> {
        let mut out: Vec<(u8, Vec<(u64, bool)>, bool)> = vec![];
        for (to, s) in room.out.drain(..) {
            let v: Value = serde_json::from_str(&s).unwrap();
            if v["t"] != "voice" || v["on"] != true {
                continue;
            }
            let peers = v["peers"].as_array().unwrap().iter().map(|q| (q["id"].as_u64().unwrap(), q["tx"] == true)).collect();
            out.retain(|x| Some(x.0) != to);
            out.push((to.unwrap(), peers, v["tx"] == true));
        }
        out.sort();
        out
    }
    fn peers_of(room: &Room, id: u8) -> Vec<u64> {
        let (p, _) = room.voice_peers(room.idx(id).unwrap(), room.date_now());
        p.iter().map(|q| q["id"].as_u64().unwrap()).collect()
    }
    #[test]
    fn a_block_unlinks_both_ways() {
        let (mut room, [a, b, c]) = game();
        assert_eq!(peers_of(&room, a), vec![b as u64, c as u64], "control: A links with B (team) and C (A on All)");
        // (A blocked B in the ticket: neither lists the other; C unchanged)
        let ia = room.idx(a).unwrap();
        room.players[ia].ext.blocks = vec![2];
        assert_eq!(peers_of(&room, a), vec![c as u64]);
        assert_eq!(peers_of(&room, b), Vec::<u64>::new());
        // (and the relay refuses their setup messages both ways)
        let ib = room.idx(b).unwrap();
        let kb = room.players[ib].ext.voice.seat.as_ref().unwrap().k;
        let ka = room.players[ia].ext.voice.seat.as_ref().unwrap().k;
        room.out.clear();
        room.voice_relay(ia, &json!({ "to": b, "k": kb, "d": { "ice": null } }));
        room.voice_relay(ib, &json!({ "to": a, "k": ka, "d": { "ice": null } }));
        assert!(room.out.is_empty(), "no setup message between them");
        // (B blocked A instead: the same)
        room.players[ia].ext.blocks.clear();
        let ib = room.idx(b).unwrap();
        room.players[ib].ext.blocks = vec![1];
        assert_eq!(peers_of(&room, a), vec![c as u64]);
        room.players[ib].ext.blocks.clear();
        // (a guest has no account: blocks are by account only)
        assert_eq!(peers_of(&room, a), vec![b as u64, c as u64]);
    }
    #[test]
    fn world_block_call_sends_lists_at_once() {
        let (mut room, [a, b, c]) = game();
        assert!(room.voice_block(2, 1, true), "B is here");
        let got = lists(&mut room);
        let of = |id: u8| got.iter().find(|x| x.0 == id).map(|x| x.1.iter().map(|p| p.0).collect::<Vec<_>>());
        assert_eq!(of(a), Some(vec![c as u64]), "A's new list at once, without B");
        assert_eq!(of(b), Some(vec![]), "B's too, without A");
        assert_eq!(of(c), None, "C's list didn't change: not sent");
        // (said twice: nothing new; lifted: linked again)
        assert!(room.voice_block(2, 1, true));
        assert!(lists(&mut room).is_empty());
        assert!(room.voice_block(2, 1, false));
        let got = lists(&mut room);
        assert!(got.iter().any(|x| x.0 == a && x.1.iter().any(|p| p.0 == b as u64)));
        // (an account not in this room: nothing)
        assert!(!room.voice_block(99, 1, true));
        assert!(lists(&mut room).is_empty());
    }
    /// the ticket's `blocks` as World sends it, junk in it, and a ticket without it (an older site): mixed versions
    #[test]
    fn ticket_blocks() {
        let mut e = crate::room::msgs::PlayerExt::default();
        crate::session::apply_user(&mut e, &json!({ "id": 5, "blocks": [7, "8", 9.5, null, -3, 1e300, { "x": 1 }, 11] }));
        assert_eq!(e.blocks, vec![7, -3, 11], "whole numbers only");
        crate::session::apply_user(&mut e, &json!({ "id": 5, "blocks": "7,8" }));
        assert!(e.blocks.is_empty(), "not a list: none");
        crate::session::apply_user(&mut e, &json!({ "id": 5 }));
        assert!(e.blocks.is_empty(), "an older site sends none: none, voice as before");
        let many: Vec<i64> = (0..5000).collect();
        crate::session::apply_user(&mut e, &json!({ "id": 5, "blocks": many }));
        assert_eq!(e.blocks.len(), BLOCKS_MAX, "capped");
        // (World's call with odd values: nothing breaks, nothing links that shouldn't)
        let (mut room, [a, b, _c]) = game();
        for (u, o) in [(0, 1), (-1, 2), (i64::MAX, i64::MIN), (1, 1)] {
            room.voice_block(u, o, true);
        }
        assert_eq!(peers_of(&room, a)[0], b as u64, "A still links B");
        for _ in 0..(BLOCKS_MAX + 10) {
            room.voice_block(1, 2, true);
        }
        let ia = room.idx(a).unwrap();
        assert_eq!(room.players[ia].ext.blocks.iter().filter(|x| **x == 2).count(), 1, "said again: one entry");
        assert_eq!(room.players[ia].ext.blocks[0], 2, "the newest first");
        for o in 100..(100 + BLOCKS_MAX as i64 + 10) {
            room.voice_block(1, o, true);
        }
        assert_eq!(room.players[ia].ext.blocks.len(), BLOCKS_MAX, "capped, newest kept");
        assert!(!room.players[ia].ext.blocks.contains(&2), "the oldest went");
    }

    /// server update 13o's wire fuzz for voice-blocks: 4,000 random World voice-block calls (any accounts, the same, 0,
    /// negative, past i64, on or off) and random ticket `blocks` (lists of anything, nested, long, not lists) on a game in
    /// voice: never a panic, a member's list never names someone it or they blocked, blocks never past BLOCKS_MAX
    #[test]
    fn voice_blocks_wire_fuzz() {
        let (mut room, ids) = game();
        let mut seed = 0x2545f4914f6cdd1du64;
        let mut rnd = |n: u64| {
            seed ^= seed << 13;
            seed ^= seed >> 7;
            seed ^= seed << 17;
            seed % n
        };
        let accts = [0i64, 1, 2, 3, 4, -1, -3, i64::MAX, i64::MIN, 99];
        let junk = [json!(1), json!(2), json!(3), json!("2"), json!(2.5), json!(null), json!(-2), json!(1e300), json!([2]), json!({ "id": 2 }), json!(i64::MAX), json!(u64::MAX)];
        for n in 0..4000 {
            if rnd(4) == 0 {
                let i = rnd(3) as usize;
                let list: Value = match rnd(4) {
                    0 => json!("1,2,3"),
                    1 => json!(null),
                    2 => Value::Array((0..rnd(1500)).map(|_| junk[rnd(junk.len() as u64) as usize].clone()).collect()),
                    _ => Value::Array((0..rnd(4)).map(|_| junk[rnd(junk.len() as u64) as usize].clone()).collect()),
                };
                let idx = room.idx(ids[i]).unwrap();
                let uid = room.players[idx].ext.user_id.unwrap();
                crate::session::apply_user(&mut room.players[idx].ext, &json!({ "id": uid, "blocks": list }));
                assert!(room.players[idx].ext.blocks.len() <= BLOCKS_MAX);
                room.voice_sync();
            } else {
                let (u, o) = (accts[rnd(accts.len() as u64) as usize], accts[rnd(accts.len() as u64) as usize]);
                room.voice_block(u, o, rnd(2) == 0);
            }
            if n % 50 == 0 {
                room.now_ms += 1000.0;
                room.step();
            }
            for (to, peers, _) in lists(&mut room) {
                let i = room.idx(to).unwrap();
                let me = room.players[i].ext.user_id.unwrap();
                for (pid, _) in peers {
                    let j = room.idx(pid as u8).unwrap();
                    let them = room.players[j].ext.user_id.unwrap();
                    assert!(!room.players[i].ext.blocks.contains(&them) && !room.players[j].ext.blocks.contains(&me), "a list names a blocked pair");
                }
            }
        }
        room.sim.free_world();
    }
    #[test]
    fn a_move_keeps_blocks_sent_since_the_ticket() {
        let (mut room, [a, b, c]) = game();
        let ticket = json!({ "id": 1, "name": "A", "xp": 0, "blocks": [3] });
        let ia = room.idx(a).unwrap();
        crate::session::apply_user(&mut room.players[ia].ext, &ticket);
        assert_eq!(peers_of(&room, a), vec![b as u64], "the ticket's block: A and C apart");
        // (World's calls after the ticket: A blocks B, lifts C)
        room.voice_block(1, 2, true);
        room.voice_block(1, 3, false);
        crate::session::apply_user_moved(&mut room.players[ia].ext, &ticket);
        assert_eq!(room.players[ia].ext.blocks, vec![2], "the move keeps what World sent since");
        assert_eq!(peers_of(&room, a), vec![c as u64], "A and B still apart after the move, A and C linked");
        // (control: the same ticket read as a join, the old take-over: B back in, C apart again)
        crate::session::apply_user(&mut room.players[ia].ext, &ticket);
        assert_eq!(peers_of(&room, a), vec![b as u64], "control: a fresh read takes the ticket's list");
        // (the rest of the ticket is still read on a move)
        crate::session::apply_user_moved(&mut room.players[ia].ext, &json!({ "id": 1, "name": "A", "xp": 0, "mod": true, "blocks": [] }));
        assert!(room.players[ia].ext.is_mod && room.players[ia].ext.blocks == vec![3], "the look and roles read, the blocks kept");
    }
    #[test]
    fn a_mute_goes_out_at_once() {
        let (mut room, [a, b, _c]) = game();
        // (World's mute, as net.rs applies it, then the room's lists: B listen only on every page now)
        let ib = room.idx(b).unwrap();
        room.players[ib].ext.muted_until = room.date_now() + 600_000.0;
        room.voice_sync();
        let got = lists(&mut room);
        let a_sees_b = got.iter().find(|x| x.0 == a).and_then(|x| x.1.iter().find(|p| p.0 == b as u64)).map(|p| p.1);
        assert_eq!(a_sees_b, Some(false), "A's list says B may not talk");
        assert_eq!(got.iter().find(|x| x.0 == b).map(|x| x.2), Some(false), "B's own list: listen only");
        // (from now on B's offers that send audio are dropped)
        let ia = room.idx(a).unwrap();
        let ka = room.players[ia].ext.voice.seat.as_ref().unwrap().k;
        room.out.clear();
        room.voice_relay(ib, &json!({ "to": a, "k": ka, "d": { "sdp": { "type": "offer", "sdp": "v=0\r\nm=audio 9 UDP\r\na=sendrecv\r\n" } } }));
        assert!(room.out.is_empty(), "a muted player's offer to send audio: dropped");
    }
}
