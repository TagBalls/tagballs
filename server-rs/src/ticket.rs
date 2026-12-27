//! A box's join tickets (src/server/hostTicket.ts): `<body>.<sig>`, the body the ticket's JSON in base64url, the sig
//! HMAC-SHA-256 of the body's text with ROOM_HOST_KEY (the Worker's secret of the same name), base64url. A ticket is
//! good when its signature holds (checked in constant time), its room is a public room's name and it hasn't run out;
//! the box then takes it only for its own region (roomHost.ts). SHA-256 and HMAC are here (FIPS 180-4, RFC 2104), no
//! crate. The key and the tickets are never printed.
use serde_json::Value;

/// hostTicket.ts TICKET_MAX: the longest ticket a box takes
pub const TICKET_MAX: usize = 1000000;

const K: [u32; 64] = [
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da, 0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
];

/// SHA-256 of the pieces, one after another
pub fn sha256(parts: &[&[u8]]) -> [u8; 32] {
    let mut h: [u32; 8] = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];
    let total: usize = parts.iter().map(|p| p.len()).sum();
    let mut block = [0u8; 64];
    let mut n = 0;
    let mut eat = |block: &[u8; 64], h: &mut [u32; 8]| {
        let mut w = [0u32; 64];
        for i in 0..16 {
            w[i] = u32::from_be_bytes([block[4 * i], block[4 * i + 1], block[4 * i + 2], block[4 * i + 3]]);
        }
        for i in 16..64 {
            let s0 = w[i - 15].rotate_right(7) ^ w[i - 15].rotate_right(18) ^ (w[i - 15] >> 3);
            let s1 = w[i - 2].rotate_right(17) ^ w[i - 2].rotate_right(19) ^ (w[i - 2] >> 10);
            w[i] = w[i - 16].wrapping_add(s0).wrapping_add(w[i - 7]).wrapping_add(s1);
        }
        let [mut a, mut b, mut c, mut d, mut e, mut f, mut g, mut hh] = *h;
        for i in 0..64 {
            let s1 = e.rotate_right(6) ^ e.rotate_right(11) ^ e.rotate_right(25);
            let ch = (e & f) ^ (!e & g);
            let t1 = hh.wrapping_add(s1).wrapping_add(ch).wrapping_add(K[i]).wrapping_add(w[i]);
            let s0 = a.rotate_right(2) ^ a.rotate_right(13) ^ a.rotate_right(22);
            let mj = (a & b) ^ (a & c) ^ (b & c);
            let t2 = s0.wrapping_add(mj);
            hh = g;
            g = f;
            f = e;
            e = d.wrapping_add(t1);
            d = c;
            c = b;
            b = a;
            a = t1.wrapping_add(t2);
        }
        for (x, y) in h.iter_mut().zip([a, b, c, d, e, f, g, hh]) {
            *x = x.wrapping_add(y);
        }
    };
    let mut feed = |data: &[u8], block: &mut [u8; 64], n: &mut usize, h: &mut [u32; 8]| {
        for &x in data {
            block[*n] = x;
            *n += 1;
            if *n == 64 {
                eat(block, h);
                *n = 0;
            }
        }
    };
    for p in parts {
        feed(p, &mut block, &mut n, &mut h);
    }
    let bits = (total as u64).wrapping_mul(8);
    let mut pad = vec![0x80u8];
    let fill = (64 + 56 - (n + 1) % 64) % 64;
    pad.extend(std::iter::repeat(0).take(fill));
    pad.extend_from_slice(&bits.to_be_bytes());
    feed(&pad, &mut block, &mut n, &mut h);
    let mut out = [0u8; 32];
    for (i, x) in h.iter().enumerate() {
        out[4 * i..4 * i + 4].copy_from_slice(&x.to_be_bytes());
    }
    out
}

/// HMAC-SHA-256 (RFC 2104)
pub fn hmac_sha256(key: &[u8], msg: &[u8]) -> [u8; 32] {
    let mut k = [0u8; 64];
    if key.len() > 64 {
        k[..32].copy_from_slice(&sha256(&[key]));
    } else {
        k[..key.len()].copy_from_slice(key);
    }
    let ipad: Vec<u8> = k.iter().map(|b| b ^ 0x36).collect();
    let opad: Vec<u8> = k.iter().map(|b| b ^ 0x5c).collect();
    let inner = sha256(&[&ipad, msg]);
    sha256(&[&opad, &inner])
}

/// base64url without padding (hostTicket.ts b64u)
pub fn b64u(d: &[u8]) -> String {
    const T: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
    let mut s = String::with_capacity(d.len() * 4 / 3 + 3);
    for c in d.chunks(3) {
        let n = (c[0] as u32) << 16 | (*c.get(1).unwrap_or(&0) as u32) << 8 | *c.get(2).unwrap_or(&0) as u32;
        for i in 0..=c.len() {
            s.push(T[((n >> (18 - 6 * i)) & 63) as usize] as char);
        }
    }
    s
}

/// hostTicket.ts unb64u: '-' and '_' as '+' and '/', then atob (forgiving-base64: ASCII whitespace dropped, one or
/// two '=' at the end of a whole quad dropped, a length of 1 mod 4 or any other character refused, the last bits
/// ignored)
pub fn unb64u(s: &str) -> Option<Vec<u8>> {
    let mut b: Vec<u8> = s.bytes().filter(|c| !matches!(c, b'\t' | b'\n' | b'\x0c' | b'\r' | b' ')).collect();
    if b.len() % 4 == 0 {
        if b.last() == Some(&b'=') {
            b.pop();
            if b.last() == Some(&b'=') {
                b.pop();
            }
        }
    }
    if b.len() % 4 == 1 {
        return None;
    }
    let mut out = Vec::with_capacity(b.len() * 3 / 4);
    let (mut acc, mut bits) = (0u32, 0);
    for c in b {
        let v = match c {
            b'A'..=b'Z' => c - b'A',
            b'a'..=b'z' => c - b'a' + 26,
            b'0'..=b'9' => c - b'0' + 52,
            b'+' | b'-' => 62,
            b'/' | b'_' => 63,
            _ => return None,
        } as u32;
        acc = acc << 6 | v;
        bits += 6;
        if bits >= 8 {
            bits -= 8;
            out.push((acc >> bits) as u8);
            acc &= (1 << bits) - 1;
        }
    }
    Some(out)
}

/// a ticket's signature for a body (signTicket)
pub fn sign(key: &str, json: &str) -> String {
    let body = b64u(json.as_bytes());
    let sig = hmac_sha256(key.as_bytes(), body.as_bytes());
    format!("{body}.{}", b64u(&sig))
}

/// pub-<region>-<mode>-<id> as hostTicket.ts's pattern takes it, ^pub-[a-z]+(-[a-z]+)?-[a-z0-9_]+$, but for the mode's
/// digits: World names a Ranked Eggball room pub-<region>-egg6-<id> (worker.ts freshRoom), so the mode is [a-z0-9]+
/// (eggline.rs; the site's pattern needs the same)
/// a custom game's, cup match's or scrim's code as a ticket names it (hostTicket.ts readTicket: /^[a-z0-9]{3,12}$/)
pub fn is_code(s: &str) -> bool {
    (3..=12).contains(&s.len()) && s.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit())
}
fn room_ok(s: &str) -> bool {
    // (a custom game, cup match or scrim by its code: custom.rs)
    if is_code(s) {
        return true;
    }
    let Some(rest) = s.strip_prefix("pub-") else { return false };
    let parts: Vec<&str> = rest.split('-').collect();
    let az = |p: &str| !p.is_empty() && p.bytes().all(|c| c.is_ascii_lowercase());
    let id = |p: &str| !p.is_empty() && p.bytes().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == b'_');
    match parts.len() {
        2 => az(parts[0]) && id(parts[1]),
        3 => az(parts[0]) && !parts[1].is_empty() && parts[1].bytes().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit()) && id(parts[2]),
        _ => false,
    }
}

/// the furthest ahead a ticket may run out: its minute (hostTicket.ts TICKET_MS), and four for two clocks apart
const TICKET_AHEAD_MS: f64 = 1000000.0;
/// readTicket: the ticket's JSON if its signature holds, its room is a public room's and it hasn't run out at `now`
/// (ms since the epoch); else None. (The signature's bytes compared in constant time.)
pub fn read(key: &str, s: &str, now: f64) -> Option<Value> {
    if key.is_empty() || s.is_empty() || s.encode_utf16().count() > TICKET_MAX {
        return None;
    }
    // (exactly `<body>.<sig>`: a ticket written with a third piece is not one, hostTicket.ts readTicket; L8)
    let mut it = s.split('.');
    let (body, sig) = (it.next()?, it.next()?);
    if body.is_empty() || sig.is_empty() || it.next().is_some() {
        return None;
    }
    let given = unb64u(sig)?;
    let same = |k: &[u8]| {
        let real = hmac_sha256(k, body.as_bytes());
        given.len() == real.len() && given.iter().zip(real.iter()).fold(0u8, |d, (a, b)| d | (a ^ b)) == 0
    };
    if !same(key.as_bytes()) {
        return None;
    }
    // (TextDecoder: bad bytes as U+FFFD, a leading byte order mark dropped)
    let text = String::from_utf8_lossy(&unb64u(body)?).to_string();
    let t: Value = serde_json::from_str(text.strip_prefix('\u{feff}').unwrap_or(&text)).ok()?;
    if !t["room"].as_str().map_or(false, room_ok) || !t["exp"].as_f64().map_or(false, |e| e >= now) {
        return None;
    }
    // (nor one good for longer than the website ever gives; `now` f64::MIN: a swap's, whose expiry is not asked)
    if now > 0.0 && t["exp"].as_f64().map_or(true, |e| e > now + TICKET_AHEAD_MS) {
        return None;
    }
    // (the one-use id, 40 at most, and the network, 64 at most, when there: strings; e852ee75)
    let short = |k: &str, max: usize| t.get(k).map_or(true, |v| v.as_str().map_or(false, |s| s.encode_utf16().count() <= max));
    if !short("nonce", 40) || !short("net", 64) {
        return None;
    }
    Some(t)
}

/// room-lock: the host key, for a custom game's lock (lock_hash); set once at the server's start (net.rs), empty in a
/// room hosted in the browser
static LOCK_KEY: std::sync::OnceLock<String> = std::sync::OnceLock::new();
pub fn set_lock_key(key: &str) {
    let _ = LOCK_KEY.set(key.to_string());
}
/// room-lock: a custom game's password as it leaves its room (reports to World, carry files, handed checkpoints):
/// `h1.` + HMAC-SHA-256 of `<code>\0<password>` under `<host key>\0lock`, base64url. Every server holds the key, so any
/// of them checks a typed password against it; without the key it can't be guessed offline
pub fn lock_hash(code: &str, password: &str) -> String {
    let key = format!("{}\0lock", LOCK_KEY.get().map_or("", |k| k.as_str()));
    format!("h1.{}", b64u(&hmac_sha256(key.as_bytes(), format!("{code}\0{password}").as_bytes())))
}
/// a lock as lock_hash writes it (`h1.` and 43 base64url characters)
pub fn is_lock(s: &str) -> bool {
    s.len() == 46 && s.starts_with("h1.") && s.bytes().skip(3).all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}
/// two texts the same, in time that depends only on their lengths
pub fn same(a: &[u8], b: &[u8]) -> bool {
    a.len() == b.len() && a.iter().zip(b.iter()).fold(0u8, |d, (x, y)| d | (x ^ y)) == 0
}
/// room-lock: a ticket World made for another process (worker.ts gotoRoomHost: `host` the process's own id, `port` its
/// own port, as it reports them): not this one's to take. A ticket that names neither (an older Worker's, a place World
/// can't name) is taken as before; a field of another kind is refused
pub fn elsewhere(t: &Value, me: (&str, u16)) -> bool {
    let port = match t.get("port") {
        None | Some(Value::Null) => false,
        Some(p) => p.as_u64() != Some(me.1 as u64),
    };
    let host = match t.get("host") {
        None | Some(Value::Null) => false,
        Some(h) => h.as_str() != Some(me.0),
    };
    port || host
}
/// room-lock: a ticket signed again for the pair's other port, by a finishing process sending a join for a room it
/// doesn't hold over there (net.rs `goto`): the same ticket with that port and a new one-use id. Only for a ticket that
/// named a port (one that named none needs no change: None)
pub fn resign(key: &str, t: &Value, port: u16) -> Option<String> {
    if key.is_empty() || !t.get("port").map_or(false, |p| p.is_number()) {
        return None;
    }
    let mut nonce = [0u8; 12];
    std::io::Read::read_exact(&mut std::fs::File::open("/dev/urandom").ok()?, &mut nonce).ok()?;
    let mut t = t.clone();
    t["port"] = port.into();
    t["nonce"] = b64u(&nonce).into();
    Some(sign(key, &t.to_string()))
}

/// roll-swap (swap_sign, swap_read): how long a swap token is good, ms. The page dials within tens of ms
pub const SWAP_MS: f64 = 30000.0;
/// the swap tokens' own key, from the host key: a token never reads as a join ticket, nor a ticket
/// as a token
fn swap_key(key: &str) -> String {
    format!("{key}\0swap")
}
/// A swap token for one seat (net.rs swap_out, a room closing for a deploy): `<body>.<sig>` as a ticket, signed with
/// swap_key. Its body names the room, the server (HOST_ID) and port it is for (the pair's other process), the seat's key
/// (`u:<account>` or `g:<browser id>`), the SHA-256 of the ticket the page joined with (`th`), when it runs out (SWAP_MS)
/// and a 128-bit one-use id. `boot` is that other process's own start id (its /healthz `boot`): used tokens are
/// remembered per process, so a token is for one run of it and dead after a restart. None without the machine's generator
pub fn swap_sign(key: &str, room: &str, host: &str, port: u16, boot: &str, seat: &str, th: &[u8; 32], now: f64) -> Option<String> {
    let mut nonce = [0u8; 16];
    std::io::Read::read_exact(&mut std::fs::File::open("/dev/urandom").ok()?, &mut nonce).ok()?;
    let body = serde_json::json!({ "room": room, "host": host, "port": port, "boot": boot, "seat": seat, "th": b64u(th), "exp": now + SWAP_MS, "nonce": b64u(&nonce) }).to_string();
    Some(sign(&swap_key(key), &body))
}
/// A join by a swap token (net.rs: `t` the page's own ticket, `sw` the token): the page's ticket, as a join's, when all
/// of these hold, else None:
/// - the token's signature is the swap key's (constant time), and it hasn't run out (and isn't from past SWAP_MS ahead);
/// - it is for this server, this port and this run of the process (`me`: HOST_ID, port, boot id), and for the
///   ticket's room;
/// - the ticket is the one it was given for (its SHA-256), and that ticket's signature holds (the host key's); its own minute may be past: the token is the short one;
/// - its seat is the ticket's account (`u:<id>`), or for a guest the join's browser id (`g:<gid>`);
/// - its one-use id wasn't taken before on this process (taken now).
pub fn swap_read(key: &str, raw: &str, sw: &str, now: f64, me: (&str, u16, &str), gid: Option<&str>) -> Option<Value> {
    if key.is_empty() || sw.len() > 2048 {
        return None;
    }
    let (body, sig) = sw.split_once('.')?;
    let given = unb64u(sig)?;
    let real = hmac_sha256(swap_key(key).as_bytes(), body.as_bytes());
    if given.len() != real.len() || given.iter().zip(real.iter()).fold(0u8, |d, (a, b)| d | (a ^ b)) != 0 {
        return None;
    }
    let s: Value = serde_json::from_slice(&unb64u(body)?).ok()?;
    let exp = s["exp"].as_f64()?;
    if !(exp >= now && exp <= now + SWAP_MS + 1_000.0) || s["host"].as_str() != Some(me.0) || s["port"].as_u64() != Some(me.1 as u64) {
        return None;
    }
    // (this run of the process: a token given for the one before a restart, used or not, is dead)
    if me.2.is_empty() || s["boot"].as_str() != Some(me.2) {
        return None;
    }
    if s["th"].as_str() != Some(b64u(&sha256(&[raw.as_bytes()])).as_str()) {
        return None;
    }
    // (the page's ticket: signed with the host key, its room the token's; its expiry not asked, f64::MIN)
    let t = read(key, raw, f64::MIN)?;
    if t["room"].as_str().is_none() || t["room"] != s["room"] {
        return None;
    }
    let seat = match t["user"]["id"].as_i64() {
        Some(u) => format!("u:{u}"),
        None => format!("g:{}", gid.filter(|g| (8..=40).contains(&g.len()) && g.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-'))?),
    };
    if s["seat"].as_str() != Some(seat.as_str()) {
        return None;
    }
    let nonce = s["nonce"].as_str().filter(|n| (16..=32).contains(&n.len()))?;
    let fresh = USES.with(|u| u.borrow_mut().take(&format!("w:{nonce}"), exp, None, (usize::MAX, std::time::Instant::now()), |_| false, now));
    fresh.then_some(t)
}

/// hostTicket.ts ticketKey: a ticket by its one-use id, else (an older Worker's) by its signature
pub fn ticket_key(raw: &str, t: &Value) -> String {
    match t["nonce"].as_str().filter(|n| !n.is_empty()) {
        Some(n) => format!("n:{n}"),
        None => {
            let sig = raw.rsplit('.').next().unwrap_or("");
            format!("s:{}", unb64u(sig).map_or_else(|| sig.to_string(), |b| b64u(&b)))
        }
    }
}
/// a socket: its slot and when it came (a slot is used again after a socket goes)
pub type SockId = (usize, std::time::Instant);
/// one ticket this process took: when it runs out, the socket that holds it now, whether its one WebTransport handover
/// came, who joined with it (`u:<account>` or `g:<browser id>`, empty when the join named neither) and whether its one
/// retry came (GAME-TLS, below)
struct Use {
    exp: f64,
    sock: SockId,
    up: bool,
    who: String,
    retried: bool,
    first: f64,
}
pub const RETRY_MS: f64 = 30000.0;
/// what a join may do with its ticket
#[derive(Debug, PartialEq, Eq, Clone, Copy)]
pub enum Take {
    /// used before: refused
    No,
    Yes,
    /// GAME-TLS: the page's one retry through the front. The socket that took the ticket first is closed before this
    /// join goes on (net.rs), so the ticket never has two open sockets
    Retry(SockId),
}
#[derive(Default)]
pub struct TicketUses {
    seen: std::collections::HashMap<String, Use>,
}
impl TicketUses {
    /// TicketUses.take: whether this join may use the ticket (`key` ticket_key, `exp` its expiry, `up` the page's
    /// WebTransport handover: the socket its handover key was given to, none for any other join, `me` this socket,
    /// `open` whether a socket is still connected)
    pub fn take(&mut self, key: &str, exp: f64, up: Option<SockId>, me: SockId, open: impl Fn(SockId) -> bool, now: f64) -> bool {
        self.take_as(key, exp, up, me, "", false, open, now) != Take::No
    }
    /// `take` for a join that says who it is (`who`) and whether it showed a good retry proof (`retry`)
    #[allow(clippy::too_many_arguments)]
    pub fn take_as(&mut self, key: &str, exp: f64, up: Option<SockId>, me: SockId, who: &str, retry: bool, _open: impl Fn(SockId) -> bool, now: f64) -> Take {
        if self.seen.len() > 256 {
            self.seen.retain(|_, v| !(v.exp < now));
        }
        let Some(was) = self.seen.get_mut(key) else {
            // (a first join that itself shows the proof is the page's retry after a direct dial that never reached
            // this process: the one retry is used by it, so the address that carries the proof joins once, ever)
            self.seen.insert(key.to_string(), Use { exp, sock: me, up: false, who: who.to_string(), retried: retry, first: now });
            return Take::Yes;
        };
        // (the handover: the key of the very socket that holds this ticket, once. A join that came by a key is never
        // anything else: a key and a retry proof together are refused. Since leave-to (HANG-NAV-BUGS item 1) also once
        // that socket has gone: the page closed its WebSocket before its session's join was heard; the key was only ever
        // given to that page, and net.rs join_ws gives the session the seat only when no other socket holds it)
        if up.is_some() {
            if retry || up != Some(was.sock) || was.up {
                return Take::No;
            }
            was.up = true;
            return Take::Yes;
        }
        // (the retry: once, never after a handover, by the same account or browser id, within RETRY_MS of the first
        // join; its socket holds the ticket now)
        if retry && !was.retried && !was.up && !who.is_empty() && was.who == who && now - was.first <= RETRY_MS {
            was.retried = true;
            return Take::Retry(std::mem::replace(&mut was.sock, me));
        }
        Take::No
    }
}
thread_local! {
    /// the process's tickets (the server is one thread)
    static USES: std::cell::RefCell<TicketUses> = std::cell::RefCell::new(Default::default());
}
/// roomHost.ts: this join's use of its ticket (`raw` as the page sent it, `t` as read), at the clock's now
pub fn take_ticket(raw: &str, t: &Value, up: Option<SockId>, me: SockId, who: &str, retry: bool, open: impl Fn(SockId) -> bool) -> Take {
    let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0.0, |d| d.as_millis() as f64);
    let (key, exp) = (ticket_key(raw, t), t["exp"].as_f64().unwrap_or(0.0));
    KEPT.with(|k| {
        let mut k = k.borrow_mut();
        // (taken by the run of this process before a restart: used)
        if k.was_used(&key, now) {
            return Take::No;
        }
        let took = USES.with(|u| u.borrow_mut().take_as(&key, exp, up, me, who, retry, open, now));
        // (a first use: a retry and a handover are of a ticket noted already)
        if took == Take::Yes && up.is_none() {
            k.note(&key, exp, now);
        }
        took
    })
}
/// The used tickets on disk, so a ticket is good once over a restart of the process too: `tickets-<port>.txt` in the
/// unit's state folder, a line a ticket (`<SHA-256 of its key> <expiry>`, never the ticket or its one-use id), added in
/// the write that takes it and read at the start. Run-out lines go at the start and each KEPT_LINES lines. No state
/// folder (tests, a server by hand): nothing kept. A write that fails is said once; the joins go on.
#[derive(Default)]
pub struct KeptUses {
    path: Option<std::path::PathBuf>,
    file: Option<std::fs::File>,
    /// what the runs before this one used
    before: std::collections::HashMap<String, f64>,
    /// what this run used since the file was last written whole
    live: Vec<(String, f64)>,
    failed: bool,
}
const KEPT_LINES: usize = 4096;
impl KeptUses {
    pub fn open(path: std::path::PathBuf, now: f64) -> KeptUses {
        let text = std::fs::read(&path).map(|b| String::from_utf8_lossy(&b).into_owned()).unwrap_or_default();
        let before = text.lines().filter_map(|l| l.split_once(' ')).filter_map(|(k, e)| Some((k.to_string(), e.parse::<f64>().ok()?))).filter(|(_, e)| *e >= now).collect();
        let mut k = KeptUses { path: Some(path), before, ..Default::default() };
        k.rewrite(now);
        k
    }
    fn hash(key: &str) -> String {
        b64u(&sha256(&[key.as_bytes()]))
    }
    pub fn was_used(&self, key: &str, now: f64) -> bool {
        !self.before.is_empty() && self.before.get(&Self::hash(key)).map_or(false, |e| *e >= now)
    }
    pub fn note(&mut self, key: &str, exp: f64, now: f64) {
        if self.path.is_none() {
            return;
        }
        let h = Self::hash(key);
        let line = format!("{h} {exp}\n");
        self.live.push((h, exp));
        if self.live.len() >= KEPT_LINES || self.file.is_none() {
            self.rewrite(now);
        } else if let Some(Err(e)) = self.file.as_mut().map(|f| std::io::Write::write_all(f, line.as_bytes())) {
            self.say_failed(&e);
            self.file = None;
        }
    }
    /// the file written whole (a .tmp, then renamed) with what has not run out, and open for the lines after
    fn rewrite(&mut self, now: f64) {
        let Some(path) = self.path.clone() else { return };
        self.before.retain(|_, e| *e >= now);
        self.live.retain(|(_, e)| *e >= now);
        let text: String = self.before.iter().map(|(k, e)| (k, e)).chain(self.live.iter().map(|(k, e)| (k, e))).map(|(k, e)| format!("{k} {e}\n")).collect();
        let tmp = path.with_extension("tmp");
        let done = path.parent().map_or(Ok(()), std::fs::create_dir_all).and_then(|_| std::fs::write(&tmp, text)).and_then(|_| std::fs::rename(&tmp, &path)).and_then(|_| std::fs::OpenOptions::new().append(true).open(&path));
        match done {
            Ok(f) => self.file = Some(f),
            Err(e) => {
                self.file = None;
                self.say_failed(&e);
            }
        }
    }
    fn say_failed(&mut self, e: &std::io::Error) {
        if !self.failed {
            self.failed = true;
            eprintln!("tickets: the used ones are not kept on disk ({e})");
        }
    }
}
thread_local! {
    static KEPT: std::cell::RefCell<KeptUses> = std::cell::RefCell::new(Default::default());
}
/// the process's start (net.rs): the tickets its last run used, from the unit's state folder (none: nothing kept)
pub fn keep_uses(state: &str, port: u16) {
    if !state.is_empty() {
        KEPT.with(|k| *k.borrow_mut() = KeptUses::open(std::path::Path::new(state).join(format!("tickets-{port}.txt")), now_ms()));
    }
}
/// GAME-TLS: a ticket's retry proof (hostTicket.ts retryProof): HMAC-SHA-256 of its one-use id under `<key>\0retry`,
/// base64url. None for a ticket without a one-use id (an older Worker's): it has no retry
pub fn retry_proof(key: &str, t: &Value) -> Option<String> {
    let n = t["nonce"].as_str().filter(|n| !n.is_empty())?;
    (!key.is_empty()).then(|| b64u(&hmac_sha256(format!("{key}\0retry").as_bytes(), n.as_bytes())))
}
/// whether `given` is this ticket's retry proof (compared in constant time)
pub fn retry_ok(key: &str, t: &Value, given: &str) -> bool {
    let Some(real) = retry_proof(key, t) else { return false };
    given.len() == real.len() && given.bytes().zip(real.bytes()).fold(0u8, |d, (a, b)| d | (a ^ b)) == 0
}

#[derive(Default)]
pub struct WtKeys {
    keys: std::collections::HashMap<String, (String, f64, SockId)>,
}
impl WtKeys {
    /// wtKeyFor: a new key for this raw ticket (`rand` its 128 bits, `sock` the WebSocket it is given to), the run-out
    /// ones dropped once there are 5,000, none past 20,000
    pub fn key_for(&mut self, raw: &str, exp: f64, now: f64, rand: [u8; 16], sock: SockId) -> Option<String> {
        if self.keys.len() >= 5000 {
            self.keys.retain(|_, v| !(v.1 <= now));
        }
        // (none for a ticket that has run out: its key could never be taken. A page back from a roll by its swap token
        // joins with such a ticket; it is then not offered the move, net.rs no_wt)
        if self.keys.len() >= keys_max() || !(exp > now) {
            return None;
        }
        let k = b64u(&rand);
        self.keys.insert(k.clone(), (raw.to_string(), exp, sock));
        Some(k)
    }
    /// a session's `wk`: the raw ticket it stands for and the socket it was given to, once (the key goes either way),
    /// when it hasn't run out
    pub fn take(&mut self, k: &str, now: f64) -> Option<(String, SockId)> {
        let (raw, exp, sock) = self.keys.remove(k)?;
        (exp > now).then_some((raw, sock))
    }
}
/// the most handover keys kept at once: 20,000 (TB_WT_KEYS_MAX lowers it: tools/wt-check.ts only, never set on a box)
fn keys_max() -> usize {
    static MAX: std::sync::OnceLock<usize> = std::sync::OnceLock::new();
    *MAX.get_or_init(|| std::env::var("TB_WT_KEYS_MAX").ok().and_then(|v| v.parse::<usize>().ok()).map_or(20_000, |v| v.min(20_000)))
}
thread_local! {
    static WT_KEYS: std::cell::RefCell<WtKeys> = std::cell::RefCell::new(Default::default());
}
fn now_ms() -> f64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0.0, |d| d.as_millis() as f64)
}
/// the `{t:'wtk', k}` message for the WebSocket `sock` that joined with this raw ticket (none without the machine's
/// generator)
pub fn wt_key_msg(raw: &str, t: &Value, sock: SockId) -> Option<String> {
    let mut b = [0u8; 16];
    std::io::Read::read_exact(&mut std::fs::File::open("/dev/urandom").ok()?, &mut b).ok()?;
    let k = WT_KEYS.with(|w| w.borrow_mut().key_for(raw, t["exp"].as_f64().unwrap_or(0.0), now_ms(), b, sock))?;
    Some(format!("{{\"t\":\"wtk\",\"k\":\"{k}\"}}"))
}
/// a WebTransport session's handover key: the ticket it stands for and the socket it was given to
pub fn wt_key_take(k: &str) -> Option<(String, SockId)> {
    WT_KEYS.with(|w| w.borrow_mut().take(k, now_ms()))
}

pub const MOVE_KEY_MS: f64 = 30000.0;
pub const MOVE_KEYS_A_SECOND: u32 = 30;
pub const MOVE_KEYS_A_SOCKET: u8 = 10;
/// (adapt-03) a session that came by a move key says the key's second secret as its first message within this, or goes
pub const MOVE_PROOF_MS: f64 = 10000.0;
/// a connection given a move's seat says it took a snapshot
/// there (`{t:'sw'}`) within this, or the move is off: it is dropped and the game stays on the old connection, which
/// the room left alone meanwhile. Swept each second, so 3 to N s
pub const MOVE_SWITCH_MS: f64 = 10000.0;
/// what a move key was issued to: the room's slot and generation, the seat
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub struct MoveFor {
    pub room: (usize, u64),
    pub seat: usize,
}
/// what a taken move key stands for: the raw ticket, the socket it was given to, what it was issued to, and the two
/// things the session must still match (adapt-03): the second secret, said as the session's first message, and the
/// Origin of the socket that asked
#[derive(Clone, PartialEq, Debug)]
pub struct MoveKey {
    pub raw: String,
    pub sock: SockId,
    pub to: MoveFor,
    pub secret: String,
    pub origin: Option<String>,
    /// the way it moves: asked on a WebTransport session, good only for a WebSocket's upgrade (true);
    /// asked on a WebSocket, only for a session (false). Shown the other way it is spent and seats nobody
    pub to_ws: bool,
}
/// Moves by hand (the page's Connection control), limited here in the room, a seat: a key at most
/// every MOVE_GAP_MS, MOVE_KEYS_A_GAME a game (a key given counts, whatever came of it); in a rated game
/// RANKED_MOVE_KEYS_A_GAME, and none in the last RANKED_MOVE_LOCK_MS of play or in overtime. The count is the seat's
/// (session.rs Seat.mv_limit): it goes with the seat across each move and across a redial
pub const MOVE_GAP_MS: f64 = 30000.0;
/// (tests: TB_MOVE_GAP_MS shortens the gap for a process, never lengthens it, as TB_WT_KEYS_MAX does the key store)
pub fn move_gap_ms() -> f64 {
    static GAP: std::sync::OnceLock<f64> = std::sync::OnceLock::new();
    *GAP.get_or_init(|| std::env::var("TB_MOVE_GAP_MS").ok().and_then(|v| v.parse::<f64>().ok()).filter(|v| *v >= 0.0).map_or(MOVE_GAP_MS, |v| v.min(MOVE_GAP_MS)))
}
pub const MOVE_KEYS_A_GAME: u8 = 10;
pub const RANKED_MOVE_KEYS_A_GAME: u8 = 10;
pub const RANKED_MOVE_LOCK_MS: f64 = 100000.0;
/// why no key was given (the answer's `why`): too soon after the last, the game's count used, the end of a rated game
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum MoveNo {
    Wait,
    Cap,
    Late,
}
impl MoveNo {
    pub fn word(self) -> &'static str {
        match self {
            MoveNo::Wait => "wait",
            MoveNo::Cap => "cap",
            MoveNo::Late => "late",
        }
    }
}
/// `game`: the game the count is for (the room's first tick in play); `given`: keys given in it; `last`: when the last
/// was given, ms (0: never)
#[derive(Default, Clone, Copy, PartialEq, Debug)]
pub struct MoveLimit {
    pub game: u32,
    pub given: u8,
    pub last: f64,
}
impl MoveLimit {
    /// whether a key may be given now. `left`: ms of play left in this game (None: no clock running: the countdown,
    /// the end, a game with no time limit); `overtime`: any moment may be the last. Nothing is counted here: `gave`
    pub fn may(&self, game: u32, now: f64, rated: bool, left: Option<f64>, overtime: bool) -> Result<(), MoveNo> {
        if self.last > 0.0 && now - self.last < move_gap_ms() {
            return Err(MoveNo::Wait);
        }
        let given = if self.game == game { self.given } else { 0 };
        if given >= if rated { RANKED_MOVE_KEYS_A_GAME } else { MOVE_KEYS_A_GAME } {
            return Err(MoveNo::Cap);
        }
        if rated && (overtime || left.map_or(false, |l| l < RANKED_MOVE_LOCK_MS)) {
            return Err(MoveNo::Late);
        }
        Ok(())
    }
    /// a key was given
    pub fn gave(&mut self, game: u32, now: f64) {
        if self.game != game {
            self.game = game;
            self.given = 0;
        }
        self.given = self.given.saturating_add(1);
        self.last = now;
    }
}
#[derive(Default)]
pub struct MoveKeys {
    keys: std::collections::HashMap<String, (f64, MoveKey)>,
    by_sock: std::collections::HashMap<SockId, String>,
    second: (u64, u32),
}
impl MoveKeys {
    /// a new key and its second secret for `sock`, on `seat` of `room`, standing for the raw ticket it joined with;
    /// none past the second's share. The socket's earlier key, used or not, is dead from here. `rand`: the key's 16
    /// bytes, then the secret's
    pub fn issue(&mut self, raw: &str, now: f64, rand: [u8; 32], sock: SockId, to: MoveFor, origin: Option<&str>) -> Option<(String, String)> {
        self.issue_to(raw, now, rand, sock, to, origin, false)
    }
    /// `issue` with the way the key moves (MoveKey.to_ws)
    #[allow(clippy::too_many_arguments)]
    pub fn issue_to(&mut self, raw: &str, now: f64, rand: [u8; 32], sock: SockId, to: MoveFor, origin: Option<&str>, to_ws: bool) -> Option<(String, String)> {
        if self.keys.len() >= 256 {
            self.keys.retain(|_, v| v.0 > now);
            let keys = &self.keys;
            self.by_sock.retain(|_, k| keys.contains_key(k));
        }
        let sec = (now / 1000.0) as u64;
        if self.second.0 != sec {
            self.second = (sec, 0);
        }
        if self.second.1 >= MOVE_KEYS_A_SECOND || self.keys.len() >= 4096 {
            return None;
        }
        self.second.1 += 1;
        let (k, secret) = (b64u(&rand[..16]), b64u(&rand[16..]));
        if let Some(old) = self.by_sock.insert(sock, k.clone()) {
            self.keys.remove(&old);
        }
        self.keys.insert(k.clone(), (now + MOVE_KEY_MS, MoveKey { raw: raw.to_string(), sock, to, secret: secret.clone(), origin: origin.map(str::to_string), to_ws }));
        Some((k, secret))
    }
    /// a session's `wk` that is a move key: gone from here on whatever comes of it (one use; a replay finds nothing);
    /// what it stands for, when it hasn't run out
    pub fn take(&mut self, k: &str, now: f64) -> Option<MoveKey> {
        let (exp, key) = self.keys.remove(k)?;
        if self.by_sock.get(&key.sock).map_or(false, |x| x == k) {
            self.by_sock.remove(&key.sock);
        }
        (exp > now).then_some(key)
    }
    /// whether a taken key is good for a move now: `at` is what its socket holds at this moment (None: the socket has
    /// gone or is closing). Another room (or the same slot with a new room in it) or another seat: refused
    pub fn fits(to: MoveFor, at: Option<MoveFor>) -> bool {
        at == Some(to)
    }
    /// whether the session's first message is the key's second secret (`{t:'wts', s}`; every byte compared)
    pub fn proves(secret: &str, said: &str) -> bool {
        secret.len() == said.len() && !secret.is_empty() && secret.bytes().zip(said.bytes()).fold(0u8, |a, (x, y)| a | (x ^ y)) == 0
    }
}
thread_local! {
    static MOVE_KEYS: std::cell::RefCell<MoveKeys> = std::cell::RefCell::new(Default::default());
}
/// the answer to a page's `{t:'wtmk'}`, two messages: the second secret (`{t:'wts', s}`), then the key
/// (`{t:'wtk', k, mv:1}`); or the one `{t:'wtk', mv:0}` when none can be given now (the second's share is out, no
/// random source): the page stays where it is. The key goes into the session's address; the secret never does: the
/// page says it as the session's first message, and only then is the seat the session's
pub fn move_key_msgs(raw: &str, sock: SockId, to: MoveFor, origin: Option<&str>, to_ws: bool) -> (Option<String>, String) {
    let mut b = [0u8; 32];
    let k = std::fs::File::open("/dev/urandom").ok().and_then(|mut f| std::io::Read::read_exact(&mut f, &mut b).ok()).and_then(|_| MOVE_KEYS.with(|w| w.borrow_mut().issue_to(raw, now_ms(), b, sock, to, origin, to_ws)));
    match k {
        Some((k, s)) => (Some(format!("{{\"t\":\"wts\",\"s\":\"{s}\"}}")), format!("{{\"t\":\"wtk\",\"k\":\"{k}\",\"mv\":1}}")),
        None => (None, "{\"t\":\"wtk\",\"mv\":0}".to_string()),
    }
}
/// a WebTransport session's `wk` as a move key
pub fn move_key_take(k: &str) -> Option<MoveKey> {
    MOVE_KEYS.with(|w| w.borrow_mut().take(k, now_ms()))
}
/// a move key's ticket: `read` with the expiry not looked at (who the seat is; never a way in by itself: only
/// move_key_take's answer is read this way)
pub fn read_moved(key: &str, s: &str) -> Option<Value> {
    read(key, s, f64::NEG_INFINITY)
}

/// hostKeyOk: a host key header against the real key, in constant time
pub fn key_ok(given: &str, real: &str) -> bool {
    let (g, r): (Vec<u16>, Vec<u16>) = (given.encode_utf16().collect(), real.encode_utf16().collect());
    if r.is_empty() || g.is_empty() || g.len() != r.len() {
        return false;
    }
    let mut d = 0u16;
    for (a, b) in g.iter().zip(r.iter()) {
        d |= a ^ b;
    }
    d == 0
}

/// `tb-rooms tickets <file>`: each line `<case>\t<verdict JSON or null>\t<ticket>` made by tools/ticket-check.ts
/// with the key in ROOM_HOST_KEY and the time on the first line; every verdict of read() compared with readTicket's
/// (null, or the same room, region, expiry, matched and user). Prints the counts by case.
pub fn check(path: &str) {
    let key = std::env::var("ROOM_HOST_KEY").unwrap_or_default();
    let text = std::fs::read_to_string(path).expect("tickets");
    let mut lines = text.lines();
    let now: f64 = lines.next().unwrap().parse().unwrap();
    let mut cases: Vec<(String, usize, usize, usize)> = vec![];
    let mut first: Option<String> = None;
    for (k, l) in lines.enumerate() {
        let mut it = l.splitn(3, '\t');
        let (Some(case), Some(want), Some(t)) = (it.next(), it.next(), it.next()) else { continue };
        // (a verdict serde_json can't read: the lone surrogate's case)
        let want: Value = serde_json::from_str(want).unwrap_or(Value::String("(unreadable)".into()));
        let got = read(&key, t, now).unwrap_or(Value::Null);
        let same = match (&want, &got) {
            (Value::Null, Value::Null) => true,
            (Value::Null, _) | (_, Value::Null) => false,
            (w, g) => w["room"] == g["room"] && w["region"] == g["region"] && w["exp"].as_f64() == g["exp"].as_f64() && w["matched"] == g["matched"] && w["user"] == g["user"],
        };
        let e = match cases.iter_mut().position(|c| c.0 == case) {
            Some(i) => &mut cases[i],
            None => {
                cases.push((case.to_string(), 0, 0, 0));
                cases.last_mut().unwrap()
            }
        };
        e.1 += 1;
        if same {
            e.2 += 1;
            if !got.is_null() {
                e.3 += 1;
            }
        } else if first.is_none() && !case.contains("known:") {
            first = Some(format!("line {} ({case}): the TypeScript reads {}, Rust {}", k + 2, if want.is_null() { "null" } else { "a ticket" }, if got.is_null() { "null" } else { "a ticket" }));
        }
    }
    // (a case named "known: ..." is a difference written down, listed but not counted)
    let counted = cases.iter().filter(|c| !c.0.contains("known:"));
    let (n, same): (usize, usize) = counted.clone().fold((0, 0), |a, c| (a.0 + c.1, a.1 + c.2));
    for c in &cases {
        say!("{}: {} of {} the same ({} good)", c.0, c.2, c.1, c.3);
    }
    say!("{same} of {n} verdicts the same{}", first.map(|f| format!("; first difference: {f}")).unwrap_or_default());
    if same != n {
        std::process::exit(1);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    /// a Ranked Eggball room's name (pub-<region>-egg6-<id>) is a room's; other shapes as before
    #[test]
    fn egg6_room_names() {
        assert!(room_ok("pub-wnam-egg6-mz1x9a"));
        assert!(room_ok("pub-wnam-duel-dc1_tp_blastoff"));
        assert!(!room_ok("pub-wnam-egg_6-x"));
        assert!(!room_ok("pub-wn4m-egg6-x"));
        assert!(!room_ok("pub-wnam--x"));
    }
    fn hex(b: &[u8]) -> String {
        b.iter().map(|x| format!("{x:02x}")).collect()
    }
    #[test]
    fn a_used_ticket_is_kept_over_a_restart() {
        let dir = std::env::temp_dir().join(format!("tb-kept-{}", std::process::id()));
        let f = dir.join("tickets-1.txt");
        let me = (1, std::time::Instant::now());
        {
            let mut k = KeptUses::open(f.clone(), 1.0);
            assert!(!k.was_used("n:x", 1.0));
            k.note("n:x", 100.0, 1.0);
            k.note("n:old", 5.0, 1.0);
        }
        // (control: the process's memory alone takes it again)
        assert!(TicketUses::default().take("n:x", 100.0, None, me, |_| true, 2.0));
        assert!(!std::fs::read_to_string(&f).unwrap().contains("n:x"), "never the id itself");
        let mut k = KeptUses::open(f.clone(), 10.0);
        assert!(k.was_used("n:x", 10.0), "used before the restart");
        assert!(!k.was_used("n:y", 10.0), "another ticket");
        assert_eq!(k.before.len(), 1, "the run-out one is gone");
        // (a second restart, and a file past KEPT_LINES written whole again)
        for i in 0..KEPT_LINES + 10 {
            k.note(&format!("n:{i}"), if i < 4000 { 11.0 } else { 100.0 }, 12.0);
        }
        drop(k);
        assert!(std::fs::read_to_string(&f).unwrap().lines().count() < 200);
        let k = KeptUses::open(f.clone(), 20.0);
        assert!(k.was_used("n:x", 20.0) && k.was_used("n:4100", 20.0) && k.was_used("n:4095", 20.0) && !k.was_used("n:1", 20.0));
        assert!(!k.was_used("n:x", 101.0), "run out");
        // (a half line from a kill mid-write, and no folder to write in: joins go on)
        std::fs::write(&f, "junk\nabc").unwrap();
        assert!(KeptUses::open(f.clone(), 20.0).before.is_empty());
        let mut none = KeptUses::open(f.join("x").join("t.txt"), 20.0);
        none.note("n:q", 100.0, 20.0);
        let _ = std::fs::remove_dir_all(&dir);
    }
    #[test]
    fn ticket_uses() {
        // (hostTicket.ts TicketUses: once; one handover while the first socket is open, by that socket's own handover
        // key and nothing else; keys by nonce or sig)
        let t0 = std::time::Instant::now();
        let (a, b, c) = ((1, t0), (2, t0), (3, t0));
        let mut u = TicketUses::default();
        assert!(u.take("n:x", 100.0, None, a, |_| true, 1.0), "first use");
        assert!(!u.take("n:x", 100.0, None, b, |_| true, 1.0), "again, no handover");
        assert!(!u.take("n:x", 100.0, Some(c), b, |_| true, 1.0), "again, with another socket's key");
        assert!(!u.take("n:x", 100.0, Some(b), b, |_| true, 1.0), "again, naming itself");
        // (the same slot used again by a later socket is another socket)
        assert!(!u.take("n:x", 100.0, Some((1, t0 + std::time::Duration::from_millis(1))), b, |_| true, 1.0), "again, the first socket's slot at another time");
        // (none of those refusals spent the handover)
        assert!(u.take("n:x", 100.0, Some(a), b, |s| s == a, 1.0), "the handover while it's open");
        assert!(!u.take("n:x", 100.0, Some(a), c, |_| true, 1.0), "a second handover");
        assert!(u.take("n:y", 100.0, Some(a), c, |_| true, 1.0), "another ticket");
        // (leave-to: the handover once the first socket has gone, once; join_ws seats it only where nothing holds the seat)
        let mut g = TicketUses::default();
        assert!(g.take("n:g", 100.0, None, a, |_| true, 1.0));
        assert!(g.take("n:g", 100.0, Some(a), b, |s| s != a, 1.0), "a handover once the first socket has gone");
        assert!(!g.take("n:g", 100.0, Some(a), c, |s| s != a, 1.0), "only once");
        let n = |x: &str| serde_json::json!({ "nonce": x });
        assert_eq!(ticket_key("ab.cd", &n("q1")), "n:q1");
        // (by the signature's bytes: "cd" is one byte, written back "cQ"; ticket_key_is_the_signatures_bytes)
        assert_eq!(ticket_key("ab.cd", &n("")), "s:cQ");
        assert_eq!(ticket_key("ab.cd", &serde_json::json!({})), "s:cQ");
        // (more than 256: the run-out ones go)
        for k in 0..300 {
            u.take(&format!("n:{k}"), if k < 200 { 5.0 } else { 1e9 }, None, a, |_| true, 1.0);
        }
        assert!(u.take("n:z", 1e9, None, a, |_| true, 10.0));
        assert!(u.seen.len() <= 103, "{}", u.seen.len());
    }
    #[test]
    fn ticket_key_is_the_signatures_bytes() {
        let t = serde_json::json!({});
        let sig = b64u(&[7u8; 32]);
        let k = ticket_key(&format!("body.{sig}"), &t);
        assert_eq!(k, format!("s:{sig}"));
        let last = sig.chars().last().unwrap();
        let std_alphabet = sig.replace('-', "+").replace('_', "/");
        for spelled in [format!("{sig}="), format!(" {sig}\t"), format!("{}\r\n{}", &sig[..10], &sig[10..]), std_alphabet] {
            assert_eq!(ticket_key(&format!("body.{spelled}"), &t), k, "{spelled:?}");
        }
        // (43 characters carry 258 bits: the last one's low two bits are dropped, so four last characters read alike)
        const T: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
        let i = T.iter().position(|c| *c as char == last).unwrap();
        let same = (0..64).filter(|j| ticket_key(&format!("body.{}{}", &sig[..42], T[*j] as char), &t) == k).count();
        assert_eq!((same, i % 4), (4, 0));
        assert_ne!(ticket_key(&format!("body.{}", b64u(&[8u8; 32])), &t), k);
        assert_eq!(ticket_key("body.x", &serde_json::json!({ "nonce": "abc" })), "n:abc");
    }
    #[test]
    fn ticket_retry_is_one_takeover_by_the_proof_holder() {
        let t0 = std::time::Instant::now();
        let (a, b, c, d) = ((1, t0), (2, t0), (3, t0), (4, t0));
        // no proof (TB_TLS unset, or a copied address): spent by the first join, spoken or not, as before
        let mut u = TicketUses::default();
        assert_eq!(u.take_as("n:x", 100.0, None, a, "g:page0001", false, |_| true, 1.0), Take::Yes);
        assert_eq!(u.take_as("n:x", 100.0, None, b, "g:page0001", false, |_| true, 1.0), Take::No, "the same browser id without the proof");
        assert_eq!(u.take_as("n:x", 100.0, None, b, "g:other001", false, |_| false, 1.0), Take::No, "the first socket gone changes nothing");
        // the proof, but another browser id or account, or a join that names nobody: refused, and the retry is not used up
        assert_eq!(u.take_as("n:x", 100.0, None, b, "g:other001", true, |_| true, 1.0), Take::No);
        assert_eq!(u.take_as("n:x", 100.0, None, b, "u:7", true, |_| true, 1.0), Take::No);
        assert_eq!(u.take_as("n:x", 100.0, None, b, "", true, |_| true, 1.0), Take::No);
        // the page's retry: once, and the first socket is named for closing
        assert_eq!(u.take_as("n:x", 100.0, None, b, "g:page0001", true, |_| true, 1.0), Take::Retry(a));
        assert_eq!(u.take_as("n:x", 100.0, None, c, "g:page0001", true, |_| true, 1.0), Take::No, "a second retry, proof and all");
        assert_eq!(u.take_as("n:x", 100.0, None, c, "g:page0001", false, |_| false, 1.0), Take::No);
        // the WebTransport handover with both rules: a key given to the first socket (closed by the retry) is dead,
        // the retry's socket's own key works once, a key together with the proof is refused
        assert_eq!(u.take_as("n:x", 100.0, Some(a), c, "g:page0001", false, |_| true, 1.0), Take::No, "the closed first socket's key");
        assert_eq!(u.take_as("n:x", 100.0, Some(b), c, "g:page0001", true, |s| s == b, 1.0), Take::No, "a key and a proof together");
        assert_eq!(u.take_as("n:x", 100.0, Some(b), c, "g:page0001", false, |s| s != b, 1.0), Take::Yes, "the holder gone: its key once (leave-to)");
        assert_eq!(u.take_as("n:x", 100.0, Some(b), c, "g:page0001", false, |s| s == b, 1.0), Take::No, "a second handover");
        assert_eq!(u.take_as("n:x", 100.0, Some(b), d, "g:page0001", false, |s| s == b, 1.0), Take::No, "a third");
        // a handover first, then the proof: no retry once the page moved to a session (its first socket worked)
        let mut u = TicketUses::default();
        assert_eq!(u.take_as("n:h", 100.0, None, a, "g:page0001", false, |_| true, 1.0), Take::Yes);
        assert_eq!(u.take_as("n:h", 100.0, Some(a), b, "g:page0001", false, |_| true, 1.0), Take::Yes);
        assert_eq!(u.take_as("n:h", 100.0, None, c, "g:page0001", true, |_| true, 1.0), Take::No, "a retry after the handover");
        assert_eq!(u.take_as("n:h", 100.0, Some(a), c, "g:page0001", false, |_| true, 1.0), Take::No);
        // every order of a first join, the retry, each socket's key and bare copies: never more than one retry and one
        // handover let in, and the handover only by the holder's key
        for order in 0..24u32 {
            let mut u = TicketUses::default();
            let mut holder = a;
            assert_eq!(u.take_as("n:p", 100.0, None, a, "g:page0001", false, |_| true, 1.0), Take::Yes);
            let (mut retries, mut ups) = (0, 0);
            let mut moves = vec![0u8, 1, 2, 3];
            let mut k = order;
            let mut seq = vec![];
            for n in (1..=4u32).rev() {
                seq.push(moves.remove((k % n) as usize));
                k /= n;
            }
            for (i, m) in seq.into_iter().enumerate() {
                let me = (10 + i, t0);
                let h = holder;
                match m {
                    0 => {
                        if let Take::Retry(old) = u.take_as("n:p", 100.0, None, me, "g:page0001", true, |s| s == h, 1.0) {
                            assert_eq!(old, holder);
                            holder = me;
                            retries += 1;
                        }
                    }
                    1 | 2 => {
                        let key = if m == 1 { a } else { holder };
                        if u.take_as("n:p", 100.0, Some(key), me, "g:page0001", false, |s| s == h, 1.0) != Take::No {
                            assert_eq!(key, holder, "order {order}");
                            ups += 1;
                        }
                    }
                    _ => assert_eq!(u.take_as("n:p", 100.0, None, me, "g:page0001", false, |s| s == h, 1.0), Take::No),
                }
            }
            assert!(retries <= 1 && ups <= 1, "order {order}: {retries} retries, {ups} handovers");
        }
        // the retry that came first (the direct dial never reached this process): it is the one use of the proof, and
        // the address without the proof, arriving late, has run out (L-2)
        let mut u = TicketUses::default();
        assert_eq!(u.take_as("n:z", 100.0, None, a, "g:page0001", true, |_| true, 1.0), Take::Yes);
        assert_eq!(u.take_as("n:z", 100.0, None, b, "g:page0001", true, |_| true, 1.0), Take::No, "the proof's address again");
        assert_eq!(u.take_as("n:z", 100.0, None, b, "g:page0001", false, |_| true, 1.0), Take::No, "the direct address, late");
        // a join that named nobody first can never be retried
        let mut u = TicketUses::default();
        assert_eq!(u.take_as("n:y", 100.0, None, a, "", false, |_| true, 1.0), Take::Yes);
        assert_eq!(u.take_as("n:y", 100.0, None, b, "", true, |_| true, 1.0), Take::No);
        // the old call (a swap token's one use, the tests above): never a retry
        assert!(!u.take("n:y", 100.0, None, c, |_| false, 1.0));
    }
    #[test]
    fn the_retry_is_taken_only_just_after_the_first_join() {
        let (a, b, t0) = ((1usize, std::time::Instant::now()), (2usize, std::time::Instant::now()), 1_000.0);
        let mut u = TicketUses::default();
        assert_eq!(u.take_as("n:x", 1e12, None, a, "g:page0001", false, |_| true, t0), Take::Yes);
        assert_eq!(u.take_as("n:x", 1e12, None, b, "g:page0001", true, |_| true, t0 + RETRY_MS), Take::Retry(a), "a page's retry: a second or two after");
        let mut u = TicketUses::default();
        assert_eq!(u.take_as("n:y", 1e12, None, a, "g:victim01", false, |_| true, t0), Take::Yes);
        assert_eq!(u.take_as("n:y", 1e12, None, b, "g:victim01", true, |_| false, t0 + RETRY_MS + 1.0), Take::No, "kept for later: refused");
    }
    #[test]
    fn retry_proof_is_the_tickets_own() {
        let t = serde_json::json!({ "room": "pub-wnam-ctf-1", "nonce": "abcDEF123456", "exp": 9e15 });
        let p = retry_proof("k", &t).unwrap();
        assert_eq!(p.len(), 43);
        assert!(retry_ok("k", &t, &p));
        assert!(!retry_ok("k2", &t, &p) && !retry_ok("k", &t, "") && !retry_ok("k", &t, &p[..42]) && !retry_ok("", &t, &p));
        let mut flipped = p.clone().into_bytes();
        flipped[0] = if flipped[0] == b'A' { b'B' } else { b'A' };
        assert!(!retry_ok("k", &t, std::str::from_utf8(&flipped).unwrap()));
        // another ticket's proof, a ticket with no one-use id, and the ticket's own signature key
        let t2 = serde_json::json!({ "room": "pub-wnam-ctf-1", "nonce": "abcDEF123457", "exp": 9e15 });
        assert!(!retry_ok("k", &t2, &p));
        assert!(retry_proof("k", &serde_json::json!({ "room": "x" })).is_none() && retry_proof("k", &serde_json::json!({ "nonce": "" })).is_none());
        assert_ne!(p, b64u(&hmac_sha256(b"k", b"abcDEF123456")), "not the key tickets are signed with");
    }
    #[test]
    fn a_ticket_with_a_third_piece_is_refused() {
        let t = sign("k", r#"{"room":"pub-wnam-ctf-1","exp":9e15}"#);
        assert!(read("k", &t, 1.0).is_some());
        assert!(read("k", &format!("{t}.x"), 1.0).is_none() && read("k", &format!("{t}."), 1.0).is_none());
    }
    #[test]
    fn sha256_vectors() {
        assert_eq!(hex(&sha256(&[b""])), "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
        assert_eq!(hex(&sha256(&[b"abc"])), "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
        assert_eq!(hex(&sha256(&[b"abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq"])), "248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1");
        assert_eq!(hex(&sha256(&[&vec![b'a'; 1_000_000]])), "cdc76e5c9914fb9281a1c7e284d73e67f1809a48a497200e046d39ccc7112cd0");
    }
    #[test]
    fn hmac_rfc4231() {
        assert_eq!(hex(&hmac_sha256(&[0x0b; 20], b"Hi There")), "b0344c61d8db38535ca8afceaf0bf12b881dc200c9833da726e9376c2e32cff7");
        assert_eq!(hex(&hmac_sha256(b"Jefe", b"what do ya want for nothing?")), "5bdcc146bf60754e6a042426089575c75a003f089d2739839dec58b964ec3843");
        assert_eq!(hex(&hmac_sha256(&[0xaa; 20], &[0xdd; 50])), "773ea91e36800e46854db8ebd09181a72959098b3ef8c122d9635514ced565fe");
        assert_eq!(hex(&hmac_sha256(&[0xaa; 131], b"Test Using Larger Than Block-Size Key - Hash Key First")), "60e431591ee0b67f0d8a26aacbf5b77f8e0bc6213728c5140546040f0ee37f54");
    }
    /// a key says which way it moves; the other rules are the same both ways: one use, MOVE_KEY_MS,
    /// its own socket, room and seat, its Origin and secret kept with it
    #[test]
    fn move_keys_back() {
        let mut m = MoveKeys::default();
        let (s, at) = ((7, std::time::Instant::now()), MoveFor { room: (2, 9), seat: 3 });
        let mut r = [5u8; 32];
        r[16..].fill(6);
        let (k, secret) = m.issue_to("raw-s", 1000.0, r, s, at, Some("https://site.example"), true).unwrap();
        let got = m.take(&k, 1001.0).unwrap();
        assert!(got.to_ws && got.raw == "raw-s" && got.sock == s && got.to == at && got.origin.as_deref() == Some("https://site.example"));
        assert!(MoveKeys::proves(&got.secret, &secret) && !MoveKeys::proves(&got.secret, &k) && secret != k);
        // (single use: a replay finds nothing)
        assert!(m.take(&k, 1002.0).is_none());
        // (expiry: MOVE_KEY_MS, and spent by the look)
        let (k, _) = m.issue_to("raw-s", 2000.0, [6; 32], s, at, None, true).unwrap();
        assert!(m.take(&k, 2000.0 + MOVE_KEY_MS).is_none() && m.take(&k, 2001.0).is_none());
        // (wrong seat, wrong room, the same slot with a new room in it, a socket that went)
        assert!(MoveKeys::fits(at, Some(at)));
        assert!(!MoveKeys::fits(at, Some(MoveFor { room: (2, 9), seat: 4 })) && !MoveKeys::fits(at, Some(MoveFor { room: (1, 9), seat: 3 })) && !MoveKeys::fits(at, Some(MoveFor { room: (2, 10), seat: 3 })) && !MoveKeys::fits(at, None));
        // (the plain issue is the way up, as before)
        let (k, _) = m.issue("raw-s", 3000.0, [8; 32], s, at, None).unwrap();
        assert!(!m.take(&k, 3001.0).unwrap().to_ws);
        // (a socket has one live key whichever way: a new one drops the last)
        let (k1, _) = m.issue_to("raw-s", 4000.0, [9; 32], s, at, None, true).unwrap();
        let (k2, _) = m.issue_to("raw-s", 4001.0, [10; 32], s, at, None, false).unwrap();
        assert!(m.take(&k1, 4002.0).is_none() && m.take(&k2, 4002.0).is_some());
    }
    /// the limit on moves by hand, a seat: the gap, the game's count, a rated game's count and end
    #[test]
    fn move_limit() {
        let mut l = MoveLimit::default();
        assert_eq!(l.may(100, 50_000.0, false, None, false), Ok(()));
        l.gave(100, 50_000.0);
        // (the gap: nothing for MOVE_GAP_MS, to the millisecond)
        assert_eq!(l.may(100, 50_000.0 + MOVE_GAP_MS - 1.0, false, None, false), Err(MoveNo::Wait));
        assert_eq!(l.may(100, 50_000.0 + MOVE_GAP_MS, false, None, false), Ok(()));
        // (the game's count: MOVE_KEYS_A_GAME, then none however long the wait)
        let mut t = 50_000.0;
        for _ in 1..MOVE_KEYS_A_GAME {
            t += MOVE_GAP_MS;
            assert_eq!(l.may(100, t, false, None, false), Ok(()));
            l.gave(100, t);
        }
        assert_eq!(l.may(100, t + 600_000.0, false, None, false), Err(MoveNo::Cap));
        // (the next game starts the count again; the gap still holds across the games' edge)
        assert_eq!(l.may(4000, t + 1.0, false, None, false), Err(MoveNo::Wait));
        assert_eq!(l.may(4000, t + MOVE_GAP_MS, false, None, false), Ok(()));
        l.gave(4000, t + MOVE_GAP_MS);
        assert_eq!((l.game, l.given), (4000, 1));
        // (a rated game: RANKED_MOVE_KEYS_A_GAME, none in the last RANKED_MOVE_LOCK_MS or in overtime)
        let mut r = MoveLimit::default();
        assert_eq!(r.may(7, 1000.0, true, Some(RANKED_MOVE_LOCK_MS), false), Ok(()));
        assert_eq!(r.may(7, 1000.0, true, Some(RANKED_MOVE_LOCK_MS - 1.0), false), Err(MoveNo::Late));
        assert_eq!(r.may(7, 1000.0, true, None, true), Err(MoveNo::Late));
        assert_eq!(r.may(7, 1000.0, false, Some(1.0), true), Ok(()));
        let mut t = 1000.0;
        for _ in 0..RANKED_MOVE_KEYS_A_GAME {
            assert_eq!(r.may(7, t, true, Some(300_000.0), false), Ok(()));
            r.gave(7, t);
            t += MOVE_GAP_MS;
        }
        assert_eq!(r.may(7, t, true, Some(300_000.0), false), Err(MoveNo::Cap));
        assert_eq!((MoveNo::Wait.word(), MoveNo::Cap.word(), MoveNo::Late.word()), ("wait", "cap", "late"));
    }
    #[test]
    fn move_keys() {
        let (a, b) = ((1usize, std::time::Instant::now()), (2usize, std::time::Instant::now()));
        let at = MoveFor { room: (3, 7), seat: 2 };
        let mut m = MoveKeys::default();
        // single use: the first take has it, a replay finds nothing
        let k = m.issue("raw-a", 1000.0, [1; 32], a, at, None).map(|x| x.0).unwrap();
        let got = m.take(&k, 2000.0).unwrap();
        assert_eq!((got.raw.as_str(), got.sock, got.to), ("raw-a", a, at));
        assert_eq!(m.take(&k, 2000.0), None, "a replay");
        // expiry: MOVE_KEY_MS, and gone even though it was refused
        let k = m.issue("raw-a", 1000.0, [2; 32], a, at, None).map(|x| x.0).unwrap();
        assert_eq!(m.take(&k, 1000.0 + MOVE_KEY_MS), None, "run out");
        assert_eq!(m.take(&k, 1001.0), None, "a run-out key shown once is gone");
        let k = m.issue("raw-a", 1000.0, [3; 32], a, at, None).map(|x| x.0).unwrap();
        assert!(m.take(&k, 999.0 + MOVE_KEY_MS).is_some(), "the last millisecond");
        // one live key a socket: a new one kills the old, another socket's is untouched
        let k1 = m.issue("raw-a", 5000.0, [4; 32], a, at, None).map(|x| x.0).unwrap();
        let kb = m.issue("raw-b", 5000.0, [5; 32], b, MoveFor { room: (3, 7), seat: 4 }, None).map(|x| x.0).unwrap();
        let k2 = m.issue("raw-a", 5001.0, [6; 32], a, at, None).map(|x| x.0).unwrap();
        assert_eq!(m.take(&k1, 5002.0), None, "the socket's older key");
        assert!(m.take(&k2, 5002.0).is_some());
        // wrong seat, wrong room, a new room in the same slot, a socket gone
        let MoveKey { sock, to, .. } = m.take(&kb, 5002.0).unwrap();
        assert_eq!(sock, b);
        assert!(MoveKeys::fits(to, Some(MoveFor { room: (3, 7), seat: 4 })));
        assert!(!MoveKeys::fits(to, Some(MoveFor { room: (3, 7), seat: 2 })), "another seat");
        assert!(!MoveKeys::fits(to, Some(MoveFor { room: (4, 7), seat: 4 })), "another room");
        assert!(!MoveKeys::fits(to, Some(MoveFor { room: (3, 8), seat: 4 })), "the slot's next room");
        assert!(!MoveKeys::fits(to, None), "its socket gone");
        // the second's share, then the next second
        let mut m = MoveKeys::default();
        for i in 0..MOVE_KEYS_A_SECOND {
            assert!(m.issue("r", 9000.0, [i as u8 + 10; 32], (10 + i as usize, a.1), at, None).map(|x| x.0).is_some());
        }
        assert!(m.issue("r", 9999.0, [99; 32], (99, a.1), at, None).map(|x| x.0).is_none(), "the second's share is out");
        assert!(m.issue("r", 10000.0, [98; 32], (99, a.1), at, None).map(|x| x.0).is_some());
        // (adapt-03) the second secret: its own 16 random bytes, never the key's; kept with the key and the asker's
        // Origin; proved only by the same text
        let mut m = MoveKeys::default();
        let mut r = [7u8; 32];
        r[16..].copy_from_slice(&[9; 16]);
        let (k, s) = m.issue("raw-a", 1000.0, r, a, at, Some("https://site.example")).unwrap();
        assert!(k != s && k.len() == 22 && s.len() == 22);
        let got = m.take(&k, 1001.0).unwrap();
        assert_eq!((got.secret.as_str(), got.origin.as_deref()), (s.as_str(), Some("https://site.example")));
        assert!(MoveKeys::proves(&got.secret, &s));
        assert!(!MoveKeys::proves(&got.secret, &k), "the key is not its secret");
        assert!(!MoveKeys::proves(&got.secret, "") && !MoveKeys::proves("", ""), "nothing said proves nothing");
        assert!(!MoveKeys::proves(&got.secret, &s[..21]), "a part of it");
        assert!(m.take(&s, 1001.0).is_none(), "the secret is not a key");
        // a ticket that has run out is read for a move key (signature still checked), and by nothing else
        let raw = sign("k", r#"{"room":"abc123","exp":100}"#);
        assert!(read("k", &raw, 50.0).is_some());
        assert!(read("k", &raw, 101.0).is_none(), "a join by ticket after its time: refused as ever");
        assert!(read_moved("k", &raw).is_some());
        assert!(read_moved("other", &raw).is_none(), "a bad signature is never read");
    }
    #[test]
    fn wt_keys() {
        // (roomHost.ts wtKeyFor: 22 base64url letters for 128 bits; once; a run-out ticket's key stands for nothing; the
        // run-out ones go at 5,000; none past 20,000)
        let mut w = WtKeys::default();
        let sk: SockId = (4, std::time::Instant::now());
        let k = w.key_for("raw", 100.0, 50.0, [7; 16], sk).unwrap();
        assert_eq!(k.len(), 22);
        assert_eq!(w.take(&k, 60.0), Some(("raw".to_string(), sk)), "the ticket, and the socket the key was given to");
        assert!(w.key_for("old", 50.0, 50.0, [6; 16], sk).is_none() && w.key_for("old", -1.0, 50.0, [6; 16], sk).is_none() && w.keys.is_empty(), "no key for a ticket that has run out");
        assert_eq!(w.take(&k, 60.0), None);
        let k = w.key_for("raw", 100.0, 50.0, [8; 16], sk).unwrap();
        assert_eq!(w.take(&k, 100.0), None);
        assert_eq!(w.take(&k, 10.0), None);
        for i in 0..5000u32 {
            let mut r = [0u8; 16];
            r[..4].copy_from_slice(&i.to_le_bytes());
            w.key_for("x", if i < 10 { 1.0 } else { 1e15 }, 0.0, r, sk).unwrap();
        }
        assert_eq!(w.keys.len(), 5000);
        w.key_for("y", 1e15, 5.0, [9; 16], sk).unwrap();
        assert_eq!(w.keys.len(), 4991);
        for i in 0..15009u32 {
            let mut r = [1u8; 16];
            r[..4].copy_from_slice(&i.to_le_bytes());
            w.key_for("x", 1e15, 5.0, r, sk).unwrap();
        }
        assert_eq!(w.keys.len(), 20_000);
        assert!(w.key_for("z", 1e15, 5.0, [2; 16], sk).is_none());
    }
    /// roll-swap's token: good once, for its room, server, port, seat and the page's own ticket, until
    /// it runs out; never read as a join ticket, and a join ticket never read as a token
    #[test]
    fn swap_token_bound_and_once() {
        let key = "k".repeat(43);
        let now = 1_800_000_000_000.0;
        let tk = |room: &str, user: Value, exp: f64| sign(&key, &serde_json::json!({ "room": room, "region": "wnam", "user": user, "matched": true, "exp": exp, "nonce": "n1" }).to_string());
        let acct = tk("pub-wnam-ctf-a1", serde_json::json!({ "id": 7, "name": "A" }), now - 120_000.0);
        let th = sha256(&[acct.as_bytes()]);
        let me = ("wnam-x", 8891, "boot1");
        let good = swap_sign(&key, "pub-wnam-ctf-a1", "wnam-x", 8891, "boot1", "u:7", &th, now).unwrap();
        assert!(read(&key, &good, now).is_none(), "a token is no join ticket");
        assert!(swap_read(&key, &acct, &acct, now, me, None).is_none(), "a ticket is no token");
        assert_eq!(swap_read(&key, &acct, &good, now, me, None).unwrap()["user"]["id"], 7, "good, its ticket's minute past");
        assert!(swap_read(&key, &acct, &good, now, me, None).is_none(), "once");
        let fresh = |room: &str, host: &str, port: u16, seat: &str, th: &[u8; 32], at: f64| swap_sign(&key, room, host, port, "boot1", seat, th, at).unwrap();
        for (why, sw, raw, at, gid) in [
            ("another port", fresh("pub-wnam-ctf-a1", "wnam-x", 8890, "u:7", &th, now), acct.clone(), now, None),
            ("another server", fresh("pub-wnam-ctf-a1", "wnam-y", 8891, "u:7", &th, now), acct.clone(), now, None),
            ("another room", fresh("pub-wnam-ctf-b2", "wnam-x", 8891, "u:7", &th, now), acct.clone(), now, None),
            ("another seat", fresh("pub-wnam-ctf-a1", "wnam-x", 8891, "u:8", &th, now), acct.clone(), now, None),
            ("another ticket", fresh("pub-wnam-ctf-a1", "wnam-x", 8891, "u:7", &[0u8; 32], now), acct.clone(), now, None),
            ("run out", fresh("pub-wnam-ctf-a1", "wnam-x", 8891, "u:7", &th, now - SWAP_MS - 1.0), acct.clone(), now, None),
            ("signed with the host key", sign(&key, &serde_json::json!({ "room": "pub-wnam-ctf-a1", "host": "wnam-x", "port": 8891, "boot": "boot1", "seat": "u:7", "th": b64u(&th), "exp": now + 5000.0, "nonce": "abcdefghijklmnopqrstuv" }).to_string()), acct.clone(), now, None),
            ("a guest's token for another browser", { let g = tk("pub-wnam-ctf-a1", Value::Null, now); fresh("pub-wnam-ctf-a1", "wnam-x", 8891, "g:browser0001", &sha256(&[g.as_bytes()]), now) }, tk("pub-wnam-ctf-a1", Value::Null, now), now, Some("browser0002")),
        ] {
            assert!(swap_read(&key, &raw, &sw, at, me, gid).is_none(), "{why}");
        }
        let g = tk("pub-wnam-ctf-a1", Value::Null, now);
        let gs = swap_sign(&key, "pub-wnam-ctf-a1", "wnam-x", 8891, "boot1", "g:browser0001", &sha256(&[g.as_bytes()]), now).unwrap();
        assert!(swap_read(&key, &g, &gs, now, me, Some("browser0001")).is_some(), "a guest by its browser id");
        assert!(swap_read(&"j".repeat(43), &g, &gs, now, me, Some("browser0001")).is_none(), "another key");
        // (a token is for one run of the process: after a restart, its boot id another, a token is dead, used or not;
        // one that names no run, or a process that has no id, the same)
        let t2 = swap_sign(&key, "pub-wnam-ctf-a1", "wnam-x", 8891, "boot1", "u:7", &th, now).unwrap();
        assert!(swap_read(&key, &acct, &t2, now, ("wnam-x", 8891, "boot2"), None).is_none(), "after a restart");
        assert!(swap_read(&key, &acct, &t2, now, ("wnam-x", 8891, ""), None).is_none(), "a process with no boot id");
        let none = sign(&swap_key(&key), &serde_json::json!({ "room": "pub-wnam-ctf-a1", "host": "wnam-x", "port": 8891, "seat": "u:7", "th": b64u(&th), "exp": now + 5000.0, "nonce": "abcdefghijklmnopqrstuv" }).to_string());
        assert!(swap_read(&key, &acct, &none, now, me, None).is_none(), "a token that names no run");
        assert!(swap_read(&key, &acct, &t2, now, me, None).is_some(), "the run it was given for");
    }
    /// room-lock: a ticket names the process World placed it on (host, port); another process refuses it; one that names
    /// neither is taken as before; a finishing process signs a ticket again for the pair's other port only
    #[test]
    fn ticket_names_its_process() {
        let key = "k".repeat(43);
        let now = 1_800_000_000_000.0;
        let tk = |more: Value| {
            let mut t = serde_json::json!({ "room": "abc123", "region": "wnam", "user": null, "matched": false, "exp": now + 60_000.0, "nonce": "n1" });
            for (k, v) in more.as_object().unwrap() {
                t[k] = v.clone();
            }
            read(&key, &sign(&key, &t.to_string()), now).unwrap()
        };
        let me = ("wnam-x", 8890);
        assert!(!elsewhere(&tk(serde_json::json!({})), me), "an older ticket: as before");
        assert!(!elsewhere(&tk(serde_json::json!({ "host": "wnam-x", "port": 8890 })), me), "its own");
        assert!(!elsewhere(&tk(serde_json::json!({ "port": 8890 })), me), "its own port, no host named");
        assert!(elsewhere(&tk(serde_json::json!({ "host": "wnam-x", "port": 8891 })), me), "the pair's other port");
        assert!(elsewhere(&tk(serde_json::json!({ "host": "wnam-y", "port": 8890 })), me), "another server");
        assert!(elsewhere(&tk(serde_json::json!({ "port": "8890" })), me), "a port that is no number");
        assert!(elsewhere(&tk(serde_json::json!({ "host": 5, "port": 8890 })), me), "a host that is no text");
        assert!(elsewhere(&tk(serde_json::json!({ "port": 8890.5 })), me), "a port that is no whole number");
        // (signed again for the other port: good there, not here, a new one-use id; a ticket that named no port: none)
        let t = tk(serde_json::json!({ "host": "wnam-x", "port": 8890 }));
        let again = read(&key, &resign(&key, &t, 8891).unwrap(), now).unwrap();
        assert!(!elsewhere(&again, ("wnam-x", 8891)) && elsewhere(&again, me));
        assert!(again["nonce"] != t["nonce"] && again["room"] == t["room"] && again["exp"] == t["exp"]);
        assert!(resign(&key, &tk(serde_json::json!({})), 8891).is_none());
        assert!(resign("", &t, 8891).is_none());
    }
    /// room-lock: a lock is the keyed hash of the code and the password; another code, password or key gives another
    #[test]
    fn lock_hash_shape() {
        let a = lock_hash("abc123", "pw1");
        assert!(is_lock(&a), "{a}");
        assert_eq!(a, lock_hash("abc123", "pw1"));
        assert_ne!(a, lock_hash("abc124", "pw1"));
        assert_ne!(a, lock_hash("abc123", "pw2"));
        assert!(!is_lock("") && !is_lock("h1.short") && !is_lock(&a.replace("h1.", "h2.")) && !is_lock(&format!("{a}=")));
        assert!(same(b"abc", b"abc") && !same(b"abc", b"abd") && !same(b"abc", b"ab"));
    }
}
