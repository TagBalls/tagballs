//! The client's messages, part two: typed chat, whispers and quick chat (room.ts onMessage 'chat' and 'quick',
//! Room.whisper, Room.chatNoted; shared/whisper.ts, shared/quickChat.ts, server/chatGuard.ts with shared/chatRules.ts
//! and its link rule). Slurs go out as typed: each viewer's page masks them (chatRules.ts SLUR_RULES.autoMute is off, so
//! the room needs no word list). Lines go to each player as the TypeScript room's sendTo does (the replay tap never
//! sees chat).
use super::*;
use super::msgs::truthy;

/// quickChat.ts QUICK_GROUPS: id, text, group (team and where are for your team only)
const QUICK: [(&str, &str, &str); 35] = [
    ("nicecap", "Nice cap!", "praise"), ("save", "Great save!", "praise"), ("pass", "What a pass!", "praise"), ("return", "Nice return!", "praise"),
    ("grab", "Great grab!", "praise"), ("juke", "Nice juke!", "praise"), ("clutch", "Clutch!", "praise"), ("snipe", "Nice snipe!", "praise"), ("nice", "Nice!", "praise"),
    ("haveflag", "I've got the flag", "team"), ("helpbase", "Need help in base", "team"), ("goingin", "Going in", "team"), ("defending", "Defending", "team"),
    ("boost", "Take the boost", "team"), ("left", "On your left", "team"),
    ("regrab", "Need regrab", "team"), ("powerups", "Powerups!", "team"), ("help", "Help!", "team"),
    ("flagtop", "Flag top", "where"), ("flagmid", "Flag mid", "where"), ("flagbot", "Flag bottom", "where"),
    ("thanks", "Thanks!", "react"), ("sorry", "Sorry!", "react"), ("whoops", "Whoops", "react"), ("noprob", "No problem", "react"), ("close", "Close one!", "react"), ("wow", "Wow!", "react"),
    ("glhf", "Good luck, have fun!", "react"),
    ("gg", "Good game", "end"), ("wp", "Well played", "end"), ("fun", "That was fun", "end"), ("rematch", "Rematch?", "end"),
    ("gored", "Go Red!", "cheer"), ("goblue", "Go Blue!", "cheer"), ("goboth", "Go both teams!", "cheer"),
];
/// quickChat.ts QUICK_LIMIT
const QUICK_LIMIT: (usize, f64, f64) = (10, 10000.0, 10000.0);
/// chatRules.ts
const CHAT_BURST: u32 = 10;
const CHAT_BURST_MS: f64 = 10000.0;
const GUEST_SLOW_MS: f64 = 10000.0;
const REPEAT_MS: f64 = 100000.0;
const LINK_AGE_MS: f64 = 100000000.0;
const WHISPER_AGE_MS: f64 = 1000000.0;
const MUTED_MSG: &str = "You’re muted.";
const KID_CHAT: &str = "Quick chat only on this account.";

/// the room's chat guard (chatGuard.ts RoomGuard and auth.ts limited): guest chat ('full', 'quick', 'none'), each
/// person's mark (its mute, its recent lines), the shared limits
#[derive(Default)]
pub struct Guard {
    pub mode: String,
    marks: Vec<(String, f64, Vec<(String, f64)>)>,
    hits: Vec<(String, u32, f64)>,
}

/// JavaScript's \s
pub fn js_space(c: char) -> bool {
    matches!(c, '\t' | '\n' | '\u{b}' | '\u{c}' | '\r' | ' ' | '\u{a0}' | '\u{1680}' | '\u{2000}'..='\u{200a}' | '\u{2028}' | '\u{2029}' | '\u{202f}' | '\u{205f}' | '\u{3000}' | '\u{feff}')
}
/// `.replace(/\s+/g, ' ').trim()`
fn squash(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut sp = false;
    for c in s.chars() {
        if js_space(c) {
            sp = true;
        } else {
            if sp && !out.is_empty() {
                out.push(' ');
            }
            sp = false;
            out.push(c);
        }
    }
    out
}
/// `.slice(0, n)` in UTF-16 units (a pair the cut would split is left out)
fn slice16(s: &str, n: usize) -> String {
    let mut u = 0;
    let mut out = String::new();
    for c in s.chars() {
        u += c.len_utf16();
        if u > n {
            break;
        }
        out.push(c);
    }
    out
}
fn lower(s: &str) -> String {
    s.to_lowercase()
}
/// `/^\/(?:w|whisper|msg)(?:\s+|$)/i` and `/^\/r(?:\s+|$)/i`: the prefix's length in chars when it matches
fn cmd_prefix(s: &str, alts: &[&str]) -> Option<usize> {
    let c: Vec<char> = s.chars().collect();
    if c.first() != Some(&'/') {
        return None;
    }
    for a in alts {
        let n = a.chars().count();
        if c.len() < 1 + n || !c[1..1 + n].iter().zip(a.chars()).all(|(x, y)| x.to_ascii_lowercase() == y) {
            continue;
        }
        let mut k = 1 + n;
        if k == c.len() {
            return Some(k);
        }
        if !js_space(c[k]) {
            continue;
        }
        while k < c.len() && js_space(c[k]) {
            k += 1;
        }
        return Some(k);
    }
    None
}

/// whisper.ts pickWhisper: Ok(id, text) or Err(why, name)
fn pick_whisper(typed: &str, people: &[(u8, String, bool)], me: u8) -> Result<(u8, String), (&'static str, String)> {
    let s = typed.trim_matches(js_space).to_string();
    if s.is_empty() {
        return Err(("none", String::new()));
    }
    let done = |name: &str, rest: &str| -> Result<(u8, String), (&'static str, String)> {
        let n = lower(name);
        let exact: Vec<&(u8, String, bool)> = people.iter().filter(|p| lower(&p.1) == n).collect();
        let mut hit = exact.clone();
        if exact.is_empty() {
            let others: Vec<&(u8, String, bool)> = people.iter().filter(|p| p.0 != me && lower(&p.1).starts_with(&n)).collect();
            let humans: Vec<&(u8, String, bool)> = others.iter().copied().filter(|p| !p.2).collect();
            hit = if humans.is_empty() { others } else { humans };
            if hit.is_empty() {
                hit = people.iter().filter(|p| p.0 == me && lower(&p.1).starts_with(&n)).collect();
            }
        }
        if hit.is_empty() {
            return Err(("unknown", name.to_string()));
        }
        if hit.len() > 1 {
            return Err(("ambiguous", name.to_string()));
        }
        let to = hit[0];
        if to.0 == me {
            return Err(("self", to.1.clone()));
        }
        if to.2 {
            return Err(("bot", to.1.clone()));
        }
        let text = rest.trim_matches(js_space);
        if text.is_empty() {
            return Err(("empty", to.1.clone()));
        }
        Ok((to.0, text.to_string()))
    };
    let c: Vec<char> = s.chars().collect();
    if c[0] == '"' {
        return match c[1..].iter().position(|&x| x == '"') {
            None => done(&c[1..].iter().collect::<String>(), ""),
            Some(e) => done(&c[1..1 + e].iter().collect::<String>(), &c[2 + e..].iter().collect::<String>()),
        };
    }
    // (escaped spaces: Some\ Ball; '.' takes any char but a line break, and the text has none)
    let mut k = 0;
    let mut esc = false;
    while k < c.len() {
        if c[k] == '\\' && k + 1 < c.len() {
            esc = true;
            k += 2;
        } else if c[k] == '\\' || js_space(c[k]) {
            break;
        } else {
            k += 1;
        }
    }
    if k > 0 && esc {
        let mut name = String::new();
        let mut j = 0;
        while j < k {
            if c[j] == '\\' && j + 1 < k {
                name.push(c[j + 1]);
                j += 2;
            } else {
                name.push(c[j]);
                j += 1;
            }
        }
        return done(&name, &c[k..].iter().collect::<String>());
    }
    let ls = lower(&s);
    let mut full: Vec<&(u8, String, bool)> = people.iter().filter(|p| p.1.contains(' ') && ls.starts_with(&(lower(&p.1) + " "))).collect();
    full.sort_by(|a, b| b.1.encode_utf16().count().cmp(&a.1.encode_utf16().count()));
    if let Some(f) = full.first() {
        let skip = f.1.chars().count();
        return done(&f.1, &c[skip.min(c.len())..].iter().collect::<String>());
    }
    match c.iter().position(|&x| x == ' ') {
        None => done(&s, ""),
        Some(sp) => done(&c[..sp].iter().collect::<String>(), &c[sp + 1..].iter().collect::<String>()),
    }
}
fn whisper_refusal(why: &str, name: &str) -> String {
    match why {
        "none" => "Type a name, then your message.".into(),
        "unknown" => format!("Nobody here is called {name}."),
        "ambiguous" => format!("More than one name starts with {name}. Type more of it."),
        "bot" => "Bots can’t get messages.".into(),
        "self" => "That’s you.".into(),
        _ => format!("Type a message after {name}."),
    }
}

/// chatRules.ts hasLink: the link pattern's matches, left to right (LINK_RE), any that isn't to the game's own site
pub fn has_link(text: &str) -> bool {
    let c: Vec<char> = text.chars().collect();
    let mut i = 0;
    while i < c.len() {
        match link_at(&c, i) {
            Some(e) => {
                let span: String = c[i..e].iter().collect();
                if !own_link(&span) {
                    return true;
                }
                i = e.max(i + 1);
            }
            None => i += 1,
        }
    }
    false
}
fn ci(c: &[char], i: usize, lit: &str) -> bool {
    let l: Vec<char> = lit.chars().collect();
    i + l.len() <= c.len() && c[i..i + l.len()].iter().zip(&l).all(|(a, b)| a.to_ascii_lowercase() == *b)
}
fn an(c: char) -> bool {
    c.is_ascii_alphanumeric()
}
fn word(c: char) -> bool {
    c.is_ascii_alphanumeric() || c == '_'
}
/// LINK_RE at i: `(?:https?:\/\/|www\.)[^\s]+` or `\b LABEL (?:DOT LABEL)* DOT TLD (?![a-z0-9-]) (?:[\/?#][^\s]*)?`
/// (case-insensitive), as a backtracking engine tries them; the match's end
fn link_at(c: &[char], i: usize) -> Option<usize> {
    for pre in ["http://", "https://", "www."] {
        if ci(c, i, pre) {
            let mut e = i + pre.len();
            let s = e;
            while e < c.len() && !js_space(c[e]) {
                e += 1;
            }
            if e > s {
                return Some(e);
            }
        }
    }
    if i < c.len() && an(c[i]) && (i == 0 || !word(c[i - 1])) {
        let mut memo: std::collections::HashMap<usize, Option<usize>> = Default::default();
        for l in label_ends(c, i) {
            if let Some(e) = rep(c, l, &mut memo) {
                return Some(e);
            }
        }
    }
    None
}
const TLDS: [&str; 57] = ["com", "net", "org", "io", "gg", "xyz", "ru", "ly", "me", "co", "tk", "info", "biz", "app", "link", "site", "online", "top", "club", "shop", "live", "tv", "us", "uk", "de", "cc", "to", "be", "fr", "ca", "au", "in", "cn", "jp", "nl", "pl", "br", "es", "it", "eu", "dev", "ai", "so", "fm", "sh", "ws", "pw", "su", "cf", "ga", "ml", "gq", "", "", "", "", ""];
/// (DOT LABEL)* greedy, then DOT TLD and the rest: the end, the first way that works
fn rep(c: &[char], p: usize, memo: &mut std::collections::HashMap<usize, Option<usize>>) -> Option<usize> {
    if let Some(r) = memo.get(&p) {
        return *r;
    }
    let mut out = None;
    'more: for d in dot_ends(c, p) {
        for l in label_ends(c, d) {
            if let Some(e) = rep(c, l, memo) {
                out = Some(e);
                break 'more;
            }
        }
    }
    if out.is_none() {
        'tail: for d in dot_ends(c, p) {
            for t in TLDS.iter().filter(|t| !t.is_empty()) {
                if !ci(c, d, t) {
                    continue;
                }
                let q = d + t.len();
                if q < c.len() && (an(c[q]) || c[q] == '-') {
                    continue;
                }
                let mut e = q;
                if q < c.len() && matches!(c[q], '/' | '?' | '#') {
                    e = q + 1;
                    while e < c.len() && !js_space(c[e]) {
                        e += 1;
                    }
                }
                out = Some(e);
                break 'tail;
            }
        }
    }
    memo.insert(p, out);
    out
}
/// LABEL `[a-z0-9](?:[a-z0-9-]*[a-z0-9])?` at i: its ends, longest first
fn label_ends(c: &[char], i: usize) -> Vec<usize> {
    if i >= c.len() || !an(c[i]) {
        return vec![];
    }
    let mut run = i + 1;
    while run < c.len() && (an(c[run]) || c[run] == '-') {
        run += 1;
    }
    let mut out: Vec<usize> = (i + 1..run).rev().filter(|&k| an(c[k])).map(|k| k + 1).collect();
    out.push(i + 1);
    out
}
/// `\s+` or `\s*` greedy at i: the ends, longest first (min: 1 or 0)
fn spaces(c: &[char], i: usize, min: usize) -> Vec<usize> {
    let mut e = i;
    while e < c.len() && js_space(c[e]) {
        e += 1;
    }
    (i + min..=e).rev().collect()
}
/// DOT: `\.`, `\s+\.\s+`, or a bracketed dot (`[.]`, `[dot]`, in [], () or {}, spaces around): its ends in order
fn dot_ends(c: &[char], i: usize) -> Vec<usize> {
    let mut out = vec![];
    if i < c.len() && c[i] == '.' {
        out.push(i + 1);
    }
    for a in spaces(c, i, 1) {
        if a < c.len() && c[a] == '.' {
            out.extend(spaces(c, a + 1, 1));
        }
    }
    for (o, cl) in [('[', ']'), ('(', ')'), ('{', '}')] {
        for a in spaces(c, i, 0) {
            if a >= c.len() || c[a] != o {
                continue;
            }
            for b in spaces(c, a + 1, 0) {
                for inner in [".", "dot"] {
                    if !ci(c, b, inner) {
                        continue;
                    }
                    for d in spaces(c, b + inner.len(), 0) {
                        if d < c.len() && c[d] == cl {
                            out.extend(spaces(c, d + 1, 0));
                        }
                    }
                }
            }
        }
    }
    out
}
/// chatRules.ts ownLink: a link to the game's own site (OWN_HOSTS over https:// or no scheme; a path, query and fragment
/// of plain characters; not an OWN_DENY path) isn't a link for the spam rule
const OWN_HOSTS: [&str; 3] = ["tagballs.example", "www.tagballs.example", "tagballs.workers.example"];
const OWN_DENY: [&str; 10] = ["api", "__internal", "account", "desktop-signin", "auth", "login", "logout", "signin", "oauth", "cdn-cgi"];
pub fn own_link(span: &str) -> bool {
    let mut t: &str = span.trim_end_matches(|c: char| ",!;:)".contains(c));
    if t.len() >= 8 && t.is_char_boundary(8) && t[..8].eq_ignore_ascii_case("https://") {
        t = &t[8..];
    }
    let end = t.find(|c: char| c == '/' || c == '?' || c == '#');
    let host = end.map_or(t, |e| &t[..e]).to_ascii_lowercase();
    if !OWN_HOSTS.contains(&host.as_str()) {
        return false;
    }
    let rest = end.map_or("", |e| &t[e..]);
    let (before_frag, frag) = match rest.find('#') {
        Some(h) => (&rest[..h], Some(&rest[h + 1..])),
        None => (rest, None),
    };
    let (path, query) = match before_frag.find('?') {
        Some(q) => (&before_frag[..q], Some(&before_frag[q + 1..])),
        None => (before_frag, None),
    };
    let plain = |c: char| c.is_ascii_alphanumeric() || "._~-".contains(c);
    if !(path.is_empty() || path.starts_with('/')) || !path.chars().all(|c| c == '/' || plain(c)) {
        return false;
    }
    if path.contains("//") || path.split('/').skip(1).any(|seg| seg == "." || seg == "..") {
        return false;
    }
    if query.map_or(false, |q| !q.chars().all(|c| plain(c) || c == '=' || c == '&')) {
        return false;
    }
    if frag.map_or(false, |f| !f.chars().all(plain)) {
        return false;
    }
    let first = path.split('/').nth(1).unwrap_or("").to_ascii_lowercase();
    !OWN_DENY.contains(&first.as_str())
}

#[cfg_attr(tb_units, tb_units::units)] impl Room {
    fn who_key(&self, i: usize) -> String {
        self.who_key_of(i)
    }
    /// auth.ts limited: a fixed window per key
    fn limited(&mut self, key: String, max: u32, ms: f64) -> bool {
        let now = self.now_ms;
        match self.guard.hits.iter_mut().find(|h| h.0 == key) {
            Some(h) if h.2 >= now => {
                h.1 += 1;
                h.1 > max
            }
            Some(h) => {
                h.1 = 1;
                h.2 = now + ms;
                false
            }
            None => {
                self.guard.hits.push((key, 1, now + ms));
                false
            }
        }
    }
    /// chatGuard.ts chatRefusal (an account's age and friends from its ticket, setAccountFacts: no `created`, old)
    fn chat_refusal(&mut self, i: usize, kind: &str, text: &str, to: Option<usize>) -> Option<String> {
        if self.players[i].bot.is_some() {
            return None;
        }
        let now = self.now_ms;
        let key = self.who_key(i);
        let mute = self.guard.marks.iter().find(|m| m.0 == key).map_or(0.0, |m| m.1);
        if mute > now {
            return Some(format!("You’re muted in this game for {} s.", ((mute - now) / 1000.0).ceil().max(1.0)));
        }
        let guest = self.players[i].ext.user_id.is_none();
        let mode = if self.guard.mode.is_empty() { "full" } else { self.guard.mode.as_str() };
        if guest && mode == "none" && !self.is_private {
            return Some("Guests can’t chat in public games. Sign in to chat.".into());
        }
        if kind == "quick" {
            return None;
        }
        if guest && mode == "quick" {
            return Some("Guests can use quick chat only. Sign in to type.".into());
        }
        let age = if guest { 0.0 } else { self.players[i].ext.created.filter(|c| *c != 0.0).map_or(f64::INFINITY, |c| now - c) };
        if age < LINK_AGE_MS && has_link(text) {
            return Some(if guest { "Guests can’t send links." } else { "New accounts can’t send links yet." }.into());
        }
        if let Some(t) = to.filter(|_| kind == "whisper" && !self.is_private && age < WHISPER_AGE_MS) {
            let friend = !guest && self.players[t].ext.user_id.map_or(false, |u| self.players[i].ext.friends.contains(&u));
            // a guest may reply to someone who privately messaged them earlier in this game, and to nobody else
            let reply = guest && self.players[i].ext.messaged_by.contains(&(self.players[t].id, self.players[t].joined));
            if !friend && !reply {
                return Some(if guest { "Guests can’t send private messages in public games. Sign in to send one." } else { "New accounts can message only friends for a few minutes." }.into());
            }
        }
        let tag = "r";
        if guest && !key.starts_with("p:") && self.limited(format!("gchat:{tag}:{key}"), CHAT_BURST, CHAT_BURST_MS) {
            return Some("Slow down.".into());
        }
        if guest && !self.is_private && self.limited(format!("gslow:{tag}:{key}"), 1, GUEST_SLOW_MS) {
            return Some("Guests can send one message every 3 seconds.".into());
        }
        None
    }
    /// chatGuard.ts chatSent (no auto-mute: SLUR_RULES.autoMute is off): the line noted for repeats
    fn chat_noted(&mut self, i: usize, text: &str) {
        let now = self.now_ms;
        let key = self.who_key(i);
        let said: String = text.to_lowercase().chars().filter(|c| c.is_alphanumeric()).collect();
        let k = match self.guard.marks.iter().position(|m| m.0 == key) {
            Some(k) => k,
            None => {
                self.guard.marks.push((key, 0.0, vec![]));
                self.guard.marks.len() - 1
            }
        };
        let m = &mut self.guard.marks[k].2;
        m.retain(|r| now - r.1 < REPEAT_MS);
        let n = m.len();
        if n > 9 {
            m.drain(..n - 9);
        }
        if !said.is_empty() {
            m.push((said, now));
        }
    }
    /// the 'chat' message
    pub(crate) fn chat(&mut self, i: usize, msg: &Value) {
        // (strOf: only a plain string or number is text)
        let raw = super::msgs::js_string(&msg["text"]);
        let said = squash(&raw);
        let id = self.players[i].id;
        if cmd_prefix(&said, &["w", "whisper", "msg"]).is_some() || cmd_prefix(&said, &["r"]).is_some() {
            return self.whisper(i, &slice16(&said, 200));
        }
        let text = slice16(&said, 140);
        if text.is_empty() {
            return;
        }
        if let Some(cmd) = text.strip_prefix('/') {
            let low = cmd.to_lowercase();
            let cmd = low.strip_prefix("vote").map(|r| r.trim_start_matches(js_space)).unwrap_or(&low).to_string();
            if cmd == "skip" {
                return self.on_message(id, &serde_json::json!({ "t": "skip", "on": true }));
            }
            // (an admin, or a custom game's host, pauses and resumes from the chat box too: staff.rs pause_msg)
            if matches!(cmd.as_str(), "pause" | "resume" | "unpause") && (self.is_private || self.as_admin(i)) {
                return self.pause_msg(i, cmd == "pause", false, false, false);
            }
            if matches!(cmd.as_str(), "resume now" | "unpause now" | "go") && (self.is_private || self.as_admin(i)) && self.staff.pause.is_some() {
                return self.pause_msg(i, false, true, false, false);
            }
            // (a Hangout's map vote: /yes or /no on the map being voted on, hangrooms.rs)
            if self.hang_chat(i, &cmd) {
                return;
            }
            // (staff: see the golden ball, custom games: golden.rs)
            if cmd == "golden" && self.players[i].ext.admin {
                if let Some(why) = self.golden_command(i) {
                    self.tell(id, why);
                }
                return;
            }
            if cmd == "rematch" && self.phase == PHASE_ENDED && !self.is_private {
                if self.next.options.iter().any(|o| o == nextgame::REMATCH) {
                    return self.on_message(id, &serde_json::json!({ "t": "vote", "mapId": nextgame::REMATCH }));
                }
                return self.tell(id, "No rematch this time.");
            }
            if cmd == "chill" || cmd == "ready" || cmd == "start" {
                let why = self.chill_refuses(i, cmd == "chill");
                if !why.is_empty() {
                    return self.tell(id, &why);
                }
                return self.on_message(id, &serde_json::json!({ "t": if cmd == "chill" { "chill" } else { "ready" }, "on": true }));
            }
            if cmd == "revote" || cmd == "more" {
                let why = self.break_refuses(i, cmd == "revote");
                if !why.is_empty() {
                    return self.tell(id, &why);
                }
                return self.on_message(id, &serde_json::json!({ "t": cmd, "on": true }));
            }
            if cmd == "go" || cmd == "skipwait" {
                let why = self.skip_wait_refuses(i);
                if !why.is_empty() {
                    return self.tell(id, &why);
                }
                return self.on_message(id, &serde_json::json!({ "t": "skipWait", "on": true }));
            }
            let n = js_number(&cmd);
            if n.fract() == 0.0 && n >= 1.0 && n <= self.next.options.len() as f64 && self.phase == PHASE_ENDED {
                let m = self.next.options[n as usize - 1].clone();
                return self.on_message(id, &serde_json::json!({ "t": "vote", "mapId": m }));
            }
            // (/bots votes or takes your vote back; /bots on and /bots off say which way: nextgame.rs bots_command)
            if cmd == "bots" || cmd == "bots on" || cmd == "bots off" {
                return self.bots_command(i, if cmd == "bots" { None } else { Some(cmd == "bots on") });
            }
            let help = if self.is_private { "Unknown command. Votes are for public games.".to_string() } else { "Unknown command. Vote from chat: /skip, /bots, /rematch, /chill, /ready, /revote, /more, /go to skip the wait, or /1 to /5 for the next map (vote for as many as you like).".to_string() };
            return self.say_to(id, serde_json::json!({ "t": "chat", "id": 0, "name": "", "team": 0, "text": format!("{help} Whisper: /w name message, /r message to reply."), "toTeam": false, "system": true }));
        }
        if self.players[i].ext.kid {
            return self.tell(id, KID_CHAT);
        }
        let now = self.now_ms;
        if self.players[i].ext.muted_until > now {
            return self.say_to(id, serde_json::json!({ "t": "error", "msg": MUTED_MSG }));
        }
        self.players[i].ext.chat_times.retain(|&t| now - t < 6000.0);
        if self.players[i].ext.chat_times.len() >= 5 {
            return self.say_to(id, serde_json::json!({ "t": "error", "msg": "Slow down." }));
        }
        if let Some(why) = self.chat_refusal(i, "chat", &text, None) {
            return self.tell(id, &why);
        }
        let p = &mut self.players[i];
        p.ext.chat_times.push(now);
        p.ext.last_active = self.tick;
        p.ext.typing_at = 0;
        let (team, name) = (p.team, p.name.clone());
        let spec_only = team == 0 && self.phase != PHASE_WARMUP && self.phase != PHASE_ENDED;
        let to_team = truthy(&msg["toTeam"]);
        let mut out = serde_json::json!({ "t": "chat", "id": id, "name": name, "team": team, "text": text, "toTeam": to_team && !spec_only });
        if team == 0 {
            out["spec"] = serde_json::json!(true);
        }
        let to: Vec<u8> = self.players.iter().filter(|o| !o.ext.kid && if spec_only { o.team == 0 } else { !to_team || o.team == team }).map(|o| o.id).collect();
        // (kept with the game's replay, records.rs note_chat: team and spectator lines with who got them)
        self.note_chat(i, if spec_only { 2 } else if to_team { 1 } else { 0 }, &text, None, &to);
        for o in to {
            self.say_to(o, out.clone());
        }
        // (staying to chat: a line keeps the room open a while longer, nextgame.rs stay_active)
        self.stay_active(i);
        self.chat_noted(i, &text);
    }
    /// Room.whisper: /w name message, /r message
    fn whisper(&mut self, i: usize, said: &str) {
        let id = self.players[i].id;
        if self.players[i].bot.is_some() {
            return;
        }
        if self.players[i].ext.kid {
            return self.tell(id, KID_CHAT);
        }
        let (to, text) = if let Some(k) = cmd_prefix(said, &["r"]) {
            let Some((fid, fj, fname)) = self.players[i].ext.whisper_from.clone() else { return self.tell(id, "Nobody has messaged you yet.") };
            let Some(t) = self.idx(fid).filter(|&t| self.players[t].joined == fj) else { return self.tell(id, &format!("{fname} left the game.")) };
            let text: String = said.chars().skip(k).collect::<String>().trim_matches(js_space).to_string();
            if text.is_empty() {
                return self.tell(id, &format!("Type a message to reply to {fname}."));
            }
            (t, text)
        } else {
            let k = cmd_prefix(said, &["w", "whisper", "msg"]).unwrap_or(0);
            let rest: String = said.chars().skip(k).collect();
            let people: Vec<(u8, String, bool)> = self.players.iter().map(|o| (o.id, o.name.clone(), o.bot.is_some() || o.spare)).collect();
            match pick_whisper(&rest, &people, id) {
                Err((why, name)) => return self.tell(id, &whisper_refusal(why, &name)),
                Ok((tid, text)) => match self.idx(tid) {
                    Some(t) => (t, text),
                    None => return self.tell(id, &whisper_refusal("bot", "")),
                },
            }
        };
        if self.players[to].bot.is_some() || self.players[to].spare {
            return self.tell(id, &whisper_refusal("bot", ""));
        }
        if self.players[to].ext.kid {
            return self.tell(id, "They can’t get messages.");
        }
        let text = slice16(&text, 140);
        let now = self.now_ms;
        if self.players[i].ext.muted_until > now {
            return self.say_to(id, serde_json::json!({ "t": "error", "msg": MUTED_MSG }));
        }
        self.players[i].ext.chat_times.retain(|&t| now - t < 6000.0);
        if self.players[i].ext.chat_times.len() >= 5 {
            return self.say_to(id, serde_json::json!({ "t": "error", "msg": "Slow down." }));
        }
        if let Some(why) = self.chat_refusal(i, "whisper", &text, Some(to)) {
            return self.tell(id, &why);
        }
        let p = &mut self.players[i];
        p.ext.chat_times.push(now);
        p.ext.last_active = self.tick;
        p.ext.typing_at = 0;
        let (pname, pteam, pj) = (p.name.clone(), p.team, p.joined);
        self.players[to].ext.whisper_from = Some((id, pj, pname.clone()));
        // (a guest in a public game may reply to them from now on: chatGuard.ts noteWhisper)
        if !self.players[to].ext.messaged_by.contains(&(id, pj)) {
            self.players[to].ext.messaged_by.push((id, pj));
        }
        let (tid, tname) = (self.players[to].id, self.players[to].name.clone());
        self.say_to(tid, serde_json::json!({ "t": "chat", "id": id, "name": pname, "team": pteam, "text": text, "toTeam": false, "whisper": "from", "peer": id, "peerName": pname }));
        self.say_to(id, serde_json::json!({ "t": "chat", "id": id, "name": pname, "team": pteam, "text": text, "toTeam": false, "whisper": "to", "peer": tid, "peerName": tname }));
        self.chat_noted(i, &text);
    }
    /// the 'quick' message: a quick chat phrase by id
    pub(crate) fn quick(&mut self, i: usize, msg: &Value) {
        let Some(&(qid, qtext, group)) = msg["id"].as_str().and_then(|q| QUICK.iter().find(|x| x.0 == q)) else { return };
        let id = self.players[i].id;
        if self.players[i].bot.is_some() {
            return;
        }
        let now = self.now_ms;
        if self.players[i].ext.muted_until > now {
            return self.say_to(id, serde_json::json!({ "t": "error", "msg": MUTED_MSG }));
        }
        if let Some(why) = self.chat_refusal(i, "quick", "", None) {
            return self.tell(id, &why);
        }
        let team = self.players[i].team;
        let to_team = group == "team" || group == "where";
        if to_team && team == 0 {
            return self.say_to(id, serde_json::json!({ "t": "error", "msg": "Team phrases are for players." }));
        }
        let cheer = group == "cheer";
        if cheer && team != 0 {
            return self.say_to(id, serde_json::json!({ "t": "error", "msg": "Cheers are for spectators." }));
        }
        if qid == "gg" && self.players[i].ext.gg_sent {
            return self.say_to(id, serde_json::json!({ "t": "error", "msg": "One Good game a game." }));
        }
        // (quickChat.ts quickLimit)
        let p = &mut self.players[i].ext;
        let ok = if now < p.quick_mute {
            false
        } else {
            p.quick_times.retain(|&t| now - t < QUICK_LIMIT.1);
            if p.quick_times.len() >= QUICK_LIMIT.0 {
                p.quick_mute = now + QUICK_LIMIT.2;
                p.quick_times.clear();
                false
            } else {
                p.quick_times.push(now);
                true
            }
        };
        if !ok {
            return self.say_to(id, serde_json::json!({ "t": "error", "msg": "Slow down. Quick chat is back in a few seconds." }));
        }
        if qid == "gg" {
            self.players[i].ext.gg_sent = true;
        }
        let spec_only = !cheer && team == 0 && self.phase != PHASE_WARMUP && self.phase != PHASE_ENDED;
        let mut out = serde_json::json!({ "t": "chat", "id": id, "name": self.players[i].name, "team": team, "text": qtext, "toTeam": to_team, "quick": qid });
        if team == 0 {
            out["spec"] = serde_json::json!(true);
        }
        let to: Vec<u8> = self.players.iter().filter(|o| if spec_only { o.team == 0 } else { !to_team || o.team == team }).map(|o| o.id).collect();
        // (kept with the game's replay, records.rs note_chat)
        self.note_chat(i, if spec_only { 2 } else if to_team { 1 } else { 0 }, qtext, Some(qid), &to);
        for o in to {
            self.say_to(o, out.clone());
        }
    }
}

/// JavaScript's Number(text): blanks trimmed, empty 0, 0x / 0o / 0b, Infinity, a decimal; anything else NaN
pub fn js_number(s: &str) -> f64 {
    let t = s.trim_matches(js_space);
    if t.is_empty() {
        return 0.0;
    }
    let low = t.to_ascii_lowercase();
    for (p, r) in [("0x", 16), ("0o", 8), ("0b", 2)] {
        if let Some(d) = low.strip_prefix(p) {
            return if !d.is_empty() && d.chars().all(|c| c.is_digit(r)) { d.chars().fold(0.0, |a, c| a * r as f64 + c.to_digit(r).unwrap() as f64) } else { f64::NAN };
        }
    }
    let (sign, body) = match t.as_bytes()[0] {
        b'+' => (1.0, &t[1..]),
        b'-' => (-1.0, &t[1..]),
        _ => (1.0, t),
    };
    if body == "Infinity" {
        return sign * f64::INFINITY;
    }
    // StrUnsignedDecimalLiteral: digits [. digits] [e [+-] digits], or . digits [e ...]
    let b = body.as_bytes();
    let mut k = 0;
    let d0 = k;
    while k < b.len() && b[k].is_ascii_digit() { k += 1; }
    let int = k > d0;
    let mut frac = false;
    if k < b.len() && b[k] == b'.' {
        k += 1;
        let f0 = k;
        while k < b.len() && b[k].is_ascii_digit() { k += 1; }
        frac = k > f0;
    }
    if !int && !frac {
        return f64::NAN;
    }
    if k < b.len() && (b[k] == b'e' || b[k] == b'E') {
        k += 1;
        if k < b.len() && (b[k] == b'+' || b[k] == b'-') { k += 1; }
        let e0 = k;
        while k < b.len() && b[k].is_ascii_digit() { k += 1; }
        if k == e0 {
            return f64::NAN;
        }
    }
    if k != b.len() {
        return f64::NAN;
    }
    sign * body.parse::<f64>().unwrap_or(f64::NAN)
}

/// `tb-rooms links <file>`: each line `<0 or 1>\t<text>` (hasLink's answer, tools/link-check.ts); every answer of
/// has_link compared. Prints the count.
pub fn link_check(path: &str) {
    let text = std::fs::read_to_string(path).expect("links");
    let (mut n, mut same, mut yes) = (0, 0, 0);
    let mut first = None;
    for l in text.split('\n') {
        let Some((want, t)) = l.split_once('\t') else { continue };
        let t = t.replace("\\n", "\n");
        n += 1;
        let got = has_link(&t);
        if got == (want == "1") {
            same += 1;
            yes += got as usize;
        } else if first.is_none() {
            first = Some(format!("{t:?}: hasLink {want}, Rust {}", got as u8));
        }
    }
    say!("{same} of {n} the same ({yes} links){}", first.map(|f| format!("; first difference: {f}")).unwrap_or_default());
    if same != n {
        std::process::exit(1);
    }
}

