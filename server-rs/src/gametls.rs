use mio::net::{TcpListener, TcpStream};
use mio::{Events, Interest, Poll, Token, Waker};
use rustls::ServerConnection;
use std::collections::HashMap;
use std::io::{ErrorKind, Read, Write};
use std::sync::atomic::{AtomicBool, AtomicI64, AtomicU64, Ordering};
use std::sync::{mpsc, Arc};
use std::time::{Duration, Instant};

const LISTEN: Token = Token(usize::MAX);
/// the name a build with this listener adds to `/healthz` `feats` (net.rs status; a build without the feature does not)
pub const FEAT: &str = crate::feats::DIRECT_TLS;
/// certDays with no certificate loaded
const NO_DAYS: i64 = i64::MIN;
/// a failed read of changed certificate files keeps the one in memory this long (the two files are renamed in turn by
/// the renewal hook), tried again every 2 s; after it, or once the one in memory has run out, the listener closes
const RELOAD_GRACE: Duration = Duration::from_secs(100);
const RELOAD_RETRY: Duration = Duration::from_secs(3);
/// one header line and the number of header lines (the request line is apart: a join's ticket rides in it)
const LINE_MAX: usize = 8192;
const LINES_MAX: usize = 64;
/// the header lines after the request line, in all (a browser's join sends under 1 KB of them)
const HEADERS_MAX: usize = 30000;
const SHARE_DIV: u32 = 8;
const SHARE_FLOOR: u32 = 16;
/// a full stage closes its heaviest address's longest-idle connection for a newcomer only when that address holds more
/// than the newcomer's or the connection has been idle this long; else the newcomer is refused
const EVICT_IDLE: Duration = Duration::from_millis(1000);
/// a request head's buffer grows in steps of this, and what it holds is counted by what it has reserved
const HEAD_STEP: usize = 4096;
const REFUSING_SLOT: Duration = Duration::from_millis(1000);
const REFUSING_SLOTS: u64 = 100;
const REFUSING_ON: usize = 30;
const REFUSING_OFF: usize = 10;
/// the networks whose mark is remembered for a window; past it every refusal marks (that many networks turned away
/// in N s is a listener that is refusing)
const REFUSING_NETS: usize = 10000;
const KNOWN_FOR: Duration = Duration::from_secs(1000);
const KNOWN_MAX: usize = 10000;
/// what one known network may draw from the reserve: this many at once, then one every so long. A guest's network
/// and an account's (an account costs a sign-in to make)
const KNOWN_GUEST_DRAW: (f64, f64) = (3.0, 0.5);
const KNOWN_USER_DRAW: (f64, f64) = (10.0, 0.5);
/// the per-network handshake counts kept for fairness; past it they start over
const FAIR_MAX: usize = 30000;
const WIDE_TIMES: f64 = 10.0;
const UNREACHED_FOR: Duration = Duration::from_secs(300);
pub const QUIET_BURST: f64 = 10.0;
pub const QUIET_PER_SEC: f64 = 0.5;
pub const RECORDS_BURST: f64 = 3000.0;
pub const RECORDS_PER_SEC: f64 = 300.0;
pub const BYTES_BURST: f64 = 300000.0;
pub const BYTES_PER_SEC: f64 = 100000.0;
pub const PAD_FREE: usize = 3000;
pub const PAD_TIMES: usize = 10;
pub const NET_RECORDS: (f64, f64) = (30000.0, 10000.0);
pub const NET_BYTES: (f64, f64) = (3000000.0, 3000000.0);
pub const NET_QUIET: (f64, f64) = (100.0, 10.0);
pub const ALL_RECORDS: (f64, f64) = (300000.0, 300000.0);
pub const ALL_BYTES: (f64, f64) = (100000000.0, 100000000.0);
pub const ALL_QUIET: (f64, f64) = (3000.0, 1000.0);
pub const OWN_RECORDS: (f64, f64) = (1000.0, 100.0);
pub const OWN_BYTES: (f64, f64) = (300000.0, 30000.0);
pub const REAL_RECORDS: u32 = 100;
pub const REAL_BYTES: u64 = 30000;
/// networks kept in the shared budgets at most (idle ones go first; a guard-on room holds 2,000 sockets)
const SHARED_MAX: usize = 10000;
/// TLS's own "no" for a hello that is turned away before any handshake work: a fatal internal_error alert, in the
/// clear as every alert before the keys is. One write, never waited for; the page's socket fails at once
const ALERT_NO: [u8; 7] = [0x15, 0x03, 0x03, 0x00, 0x02, 0x02, 0x50];

#[derive(Clone, Debug)]
pub struct Limits {
    /// from the accept: the whole TLS ClientHello (the no-hello deadline), the handshake, and handshake plus request head
    pub hello: Duration,
    pub hs: Duration,
    pub head: Duration,
    /// bytes a ClientHello may take (a browser's is 0.5 to 2 KB, with a post-quantum key share under 3 KB)
    pub hello_max: usize,
    /// the request line (a join's ticket rides in it: a signed-in account's carries its look and items) and the whole head
    pub line_max: usize,
    pub head_max: usize,
    /// connections that have not sent a whole hello yet (cheap: a socket, no TLS state), and connections past their
    /// hello until their hand-over (TLS state, the budget spent); each address may hold `share` of either
    pub wait: u32,
    pub pending: u32,
    /// new connections from one address: this many at once, then this many a second
    pub ip_burst: f64,
    pub ip_per_sec: f64,
    /// handshakes started by the whole process, charged when a whole hello has arrived: this many at once, then this
    /// many a second (the budget)
    pub hs_burst: f64,
    pub hs_per_sec: f64,
    /// fairness (M-1): while less than half the budget's burst is left, one network gets this many handshakes at once,
    /// then this many a second; with the budget above half nobody is held to it
    pub fair_burst: f64,
    pub fair_per_sec: f64,
    /// the reserve (M-1): a budget of its own, beside the first, only for networks a join was seated from in the last
    /// ten minutes (a player coming back) and only inside that network's own fair count: this many at once, then this
    /// many a second
    pub reserve_burst: f64,
    pub reserve_per_sec: f64,
    /// (M-2) how long a socket must have stayed seated in a game before its network is known: a guest, an account
    pub known_guest: Duration,
    pub known_user: Duration,
    /// request head bytes held for connections not yet handed over, in all and for one address (its network)
    pub bytes: usize,
    pub bytes_ip: usize,
}
impl Default for Limits {
    fn default() -> Limits {
        let line_max = 64 << 10;
        Limits { hello: Duration::from_secs(2), hs: Duration::from_secs(5), head: Duration::from_secs(10), hello_max: 16 << 10, line_max, head_max: line_max + HEADERS_MAX, wait: 1024, pending: 256, ip_burst: 40.0, ip_per_sec: 16.0, hs_burst: 50.0, hs_per_sec: 100.0, fair_burst: 32.0, fair_per_sec: 8.0, reserve_burst: 10.0, reserve_per_sec: 20.0, known_guest: Duration::from_secs(120), known_user: Duration::from_secs(30), bytes: 16 << 20, bytes_ip: 2 << 20 }
    }
}
pub fn wide_of(net: &str) -> Option<String> {
    net.contains(':').then(|| net.split(':').take(3).collect::<Vec<_>>().join(":"))
}
pub fn fair_take(fair: &mut HashMap<String, Bucket>, wide: &mut HashMap<String, Bucket>, lim: &Limits, net: &str, now: Instant) -> bool {
    let mut within = fair.entry(net.to_string()).or_insert_with(|| Bucket::new(lim.fair_burst, lim.fair_per_sec, now)).take(now);
    if let Some(w) = wide_of(net) {
        within &= wide.entry(w).or_insert_with(|| Bucket::new(lim.fair_burst * WIDE_TIMES, lim.fair_per_sec * WIDE_TIMES, now)).take(now);
    }
    within
}
/// one address's places in a stage of `total`
pub fn share(total: u32) -> u32 {
    (total / SHARE_DIV).max(SHARE_FLOOR).min(total)
}

#[derive(Clone, Debug)]
pub struct Config {
    pub port: u16,
    pub bind: String,
    pub cert: String,
    pub key: String,
    /// the names this listener answers for (lower case): the TLS hello's server name and the request's Host must both
    /// be one of them, and the same one
    pub hosts: Vec<String>,
    /// the page origins a WebSocket may come from (lower case, exact); `no_origin`: a request with no Origin header is
    /// let in too ("-" in TB_TLS_ORIGINS: a test or a load client on a loopback bind only, never a live setting)
    pub origins: Vec<String>,
    pub no_origin: bool,
    pub lim: Limits,
    pub reload: Duration,
    pub guard_on: bool,
    /// RELOAD_GRACE (shorter in a test)
    pub grace: Duration,
}
impl Config {
    /// None: the switch is off (TB_TLS is not 1). Err: on, and a setting is missing or wrong: nothing listens.
    pub fn from_env(room_port: u16, get: impl Fn(&str) -> Option<String>) -> Result<Option<Config>, String> {
        let set = |k: &str| get(k).map(|v| v.trim().to_string()).filter(|v| !v.is_empty());
        if set("TB_TLS").as_deref() != Some("1") {
            return Ok(None);
        }
        let list = |k: &str| set(k).map(|v| v.split(',').map(|s| s.trim().to_ascii_lowercase()).filter(|s| !s.is_empty()).collect::<Vec<_>>()).unwrap_or_default();
        let cert = set("TB_TLS_CERT").ok_or("TB_TLS_CERT is not set")?;
        let key = set("TB_TLS_KEY").ok_or("TB_TLS_KEY is not set")?;
        let hosts = list("TB_TLS_HOSTS");
        if hosts.is_empty() || hosts.iter().any(|h| !h.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'.' || b == b'-')) {
            return Err("TB_TLS_HOSTS must name the server's own host names".into());
        }
        let mut origins = list("TB_TLS_ORIGINS");
        let no_origin = origins.iter().any(|o| o == "-");
        origins.retain(|o| o != "-");
        if origins.iter().any(|o| !(o.starts_with("https://") || o.starts_with("http://")) || o.ends_with('/')) {
            return Err("TB_TLS_ORIGINS must be origins (https://name, no path)".into());
        }
        if origins.is_empty() && !no_origin {
            return Err("TB_TLS_ORIGINS is not set".into());
        }
        let port = match set("TB_TLS_PORT") {
            Some(p) => p.parse::<u16>().ok().filter(|p| *p != 0 && *p != room_port).ok_or("TB_TLS_PORT is not a port of its own")?,
            None => room_port.checked_add(1000).ok_or("no TB_TLS_PORT and the room's port + 1000 is not a port")?,
        };
        let bind = set("TB_TLS_BIND").unwrap_or_else(|| "127.0.0.1".into());
        // (an IPv4 or IPv6 address, written bare: "::" and "2001:db8::1" listen as such, M2)
        let ip = bind.parse::<std::net::IpAddr>().map_err(|_| format!("TB_TLS_BIND is not an address ({bind}); an IPv6 one is written bare, without brackets"))?;
        let guard_on = set("TB_HOST_GUARD").as_deref() != Some("0");
        // (L10: the two test-only settings never on a public bind)
        if !ip.is_loopback() && (no_origin || !guard_on) {
            return Err("\"-\" in TB_TLS_ORIGINS and TB_HOST_GUARD=0 are for a test on a loopback TB_TLS_BIND only".into());
        }
        // (L7: every number inside its own range; a value outside it, or not a number, is the default)
        let num = |k: &str, d: f64, lo: f64, hi: f64| set(k).and_then(|v| v.parse::<f64>().ok()).filter(|v| v.is_finite() && *v >= lo && *v <= hi).unwrap_or(d);
        let ms = |k: &str, d: Duration, lo: f64, hi: f64| Duration::from_millis(num(k, d.as_millis() as f64, lo, hi) as u64);
        let d = Limits::default();
        let line_max = num("TB_TLS_LINE_MAX", d.line_max as f64, 4096.0, (1 << 20) as f64) as usize;
        let lim = Limits {
            hello: ms("TB_TLS_HELLO_MS", d.hello, 200.0, 10_000.0),
            hs: ms("TB_TLS_HS_MS", d.hs, 500.0, 30_000.0),
            head: ms("TB_TLS_HEAD_MS", d.head, 1000.0, 60_000.0),
            hello_max: d.hello_max,
            line_max,
            head_max: line_max + HEADERS_MAX,
            wait: num("TB_TLS_WAIT", d.wait as f64, 16.0, 65_536.0) as u32,
            pending: num("TB_TLS_PENDING", d.pending as f64, 16.0, 8192.0) as u32,
            ip_burst: num("TB_TLS_IP_BURST", d.ip_burst, 1.0, 10_000.0),
            ip_per_sec: num("TB_TLS_IP_PER_SEC", d.ip_per_sec, 0.1, 10_000.0),
            hs_burst: num("TB_TLS_HS_BURST", d.hs_burst, 1.0, 100_000.0),
            hs_per_sec: num("TB_TLS_HS_PER_SEC", d.hs_per_sec, 1.0, 100_000.0),
            fair_burst: num("TB_TLS_FAIR_BURST", d.fair_burst, 1.0, 100_000.0),
            fair_per_sec: num("TB_TLS_FAIR_PER_SEC", d.fair_per_sec, 0.1, 100_000.0),
            reserve_burst: num("TB_TLS_RESERVE_BURST", d.reserve_burst, 0.0, 100_000.0),
            reserve_per_sec: num("TB_TLS_RESERVE_PER_SEC", d.reserve_per_sec, 0.0, 100_000.0),
            known_guest: ms("TB_TLS_KNOWN_GUEST_MS", d.known_guest, 1000.0, 3_600_000.0),
            known_user: ms("TB_TLS_KNOWN_USER_MS", d.known_user, 1000.0, 3_600_000.0),
            bytes: d.bytes,
            bytes_ip: d.bytes_ip,
        };
        Ok(Some(Config { port, bind, cert, key, hosts, origins, no_origin, lim, reload: ms("TB_TLS_RELOAD_MS", Duration::from_secs(60), 1000.0, 3_600_000.0), guard_on, grace: RELOAD_GRACE }))
    }
}

// ---------------------------------------------------------------------------------------------------------------
// The request's head: what the front checked or implied, and what only matters now that the room is reached directly
// ---------------------------------------------------------------------------------------------------------------

#[derive(Debug, PartialEq, Eq, Clone, Copy)]
pub enum Kind {
    Ws,
    Health,
}
#[derive(Debug, PartialEq, Eq, Clone, Copy)]
pub enum Refuse {
    /// not HTTP/1.1 as a browser writes it: 400
    Bad,
    /// anything but GET (so World's POST calls, `/__host/`, never pass here): 405
    Method,
    /// not the join or the health answer: 404
    Path,
    /// no Host, two, not this server's, not the hello's name, or another port: 421
    Host,
    /// a WebSocket from a page that is not the site's: 403
    Origin,
    /// a join that is not a WebSocket upgrade of version 13: 426
    Upgrade,
    /// a header line, the number of them, or the whole head past its limit: 431
    Large,
}
impl Refuse {
    pub fn status(self) -> &'static str {
        match self {
            Refuse::Bad => "400 Bad Request",
            Refuse::Method => "405 Method Not Allowed",
            Refuse::Path => "404 Not Found",
            Refuse::Host => "421 Misdirected Request",
            Refuse::Origin => "403 Forbidden",
            Refuse::Upgrade => "426 Upgrade Required",
            Refuse::Large => "431 Request Header Fields Too Large",
        }
    }
    fn count(self) -> &'static AtomicU64 {
        match self {
            Refuse::Bad | Refuse::Method | Refuse::Upgrade => &S.bad,
            Refuse::Path => &S.path,
            Refuse::Host => &S.host,
            Refuse::Origin => &S.origin,
            Refuse::Large => &S.large,
        }
    }
}

fn token(s: &str) -> bool {
    !s.is_empty() && s.bytes().all(|b| b.is_ascii_alphanumeric() || b"!#$%&'*+-.^_`|~".contains(&b))
}

/// A request's head (without its closing blank line), as it came out of TLS for the server name `sni`. Strict on
/// purpose: a browser's WebSocket request and a plain `GET /healthz` pass, and nothing else reaches the room.
pub fn check_head(head: &[u8], cfg: &Config, sni: &str) -> Result<Kind, Refuse> {
    // (printable ASCII and CR LF pairs only: no bare CR or LF, no NUL, no other control byte, nothing past 0x7e)
    let mut i = 0;
    while i < head.len() {
        match head[i] {
            b'\r' if head.get(i + 1) == Some(&b'\n') => i += 2,
            b'\t' | 0x20..=0x7e => i += 1,
            _ => return Err(Refuse::Bad),
        }
    }
    let text = std::str::from_utf8(head).map_err(|_| Refuse::Bad)?;
    let mut lines = text.split("\r\n");
    let first = lines.next().unwrap_or("");
    let mut parts = first.split(' ');
    let (Some(method), Some(target), Some(version), None) = (parts.next(), parts.next(), parts.next(), parts.next()) else { return Err(Refuse::Bad) };
    if version != "HTTP/1.1" || !target.starts_with('/') || target.contains('\t') || method.is_empty() {
        return Err(Refuse::Bad);
    }
    if method != "GET" {
        return Err(Refuse::Method);
    }
    let kind = if target == "/healthz" || target.starts_with("/healthz?") {
        Kind::Health
    } else if target.starts_with("/ws?") {
        Kind::Ws
    } else {
        return Err(Refuse::Path);
    };
    let (mut host, mut origin, mut key, mut upgrade, mut connection, mut version) = (vec![], vec![], vec![], None, None, None);
    let mut n = 0;
    for line in lines {
        n += 1;
        if n > LINES_MAX || line.len() > LINE_MAX {
            return Err(Refuse::Large);
        }
        // (no empty line inside a head, no folded line, a name of token characters, then a colon)
        let Some((name, value)) = line.split_once(':') else { return Err(Refuse::Bad) };
        if !token(name) {
            return Err(Refuse::Bad);
        }
        let value = value.trim_matches(|c| c == ' ' || c == '\t');
        match name.to_ascii_lowercase().as_str() {
            "host" => host.push(value),
            "origin" => origin.push(value),
            "sec-websocket-key" => key.push(value),
            "upgrade" => upgrade = Some(value),
            "connection" => connection = Some(value),
            "sec-websocket-version" => version = Some(value),
            // (a GET with a body is not a browser's: nothing after the head is ever read as a second request)
            "content-length" if value != "0" => return Err(Refuse::Bad),
            "transfer-encoding" => return Err(Refuse::Bad),
            _ => {}
        }
    }
    // Host: one, this server's, the name the TLS hello asked for, and this port (none given: 443 only)
    let [h] = host[..] else { return Err(Refuse::Host) };
    let h = h.to_ascii_lowercase();
    let (name, port) = match h.rsplit_once(':') {
        // (L6: digits only, no sign, no leading zero)
        Some((n, p)) if !p.is_empty() && p.len() <= 5 && p.bytes().all(|b| b.is_ascii_digit()) && !p.starts_with('0') => (n, Some(p.parse::<u16>().map_err(|_| Refuse::Host)?)),
        Some(_) => return Err(Refuse::Host),
        None => (h.as_str(), None),
    };
    if !cfg.hosts.iter().any(|x| x == name) || !name.eq_ignore_ascii_case(sni) || port.unwrap_or(443) != cfg.port {
        return Err(Refuse::Host);
    }
    if kind == Kind::Health {
        return Ok(kind);
    }
    // the join: a WebSocket upgrade, version 13, one key of 16 bytes in base64
    let up = upgrade.map_or(false, |u| u.eq_ignore_ascii_case("websocket"));
    let conn = connection.map_or(false, |c| c.split(',').any(|t| t.trim().eq_ignore_ascii_case("upgrade")));
    let [k] = key[..] else { return Err(Refuse::Upgrade) };
    let key_ok = k.len() == 24 && k.ends_with("==") && k[..22].bytes().all(|b| b.is_ascii_alphanumeric() || b == b'+' || b == b'/');
    if !up || !conn || version != Some("13") || !key_ok {
        return Err(Refuse::Upgrade);
    }
    // Origin: the site's own page (a browser always sends it with a WebSocket and a page cannot change it)
    match origin[..] {
        [] if cfg.no_origin => {}
        [o] if cfg.origins.iter().any(|x| *x == o.to_ascii_lowercase()) => {}
        _ => return Err(Refuse::Origin),
    }
    Ok(kind)
}

// ---------------------------------------------------------------------------------------------------------------
// The certificate: files another program renews (certbot's copy, deploy/rooms/direct-tls.sh), read here
// ---------------------------------------------------------------------------------------------------------------

/// the certificate only for a hello that names one of this server's hosts: any other hello (a scanner dialling the
/// address) ends before the signature, the handshake's costly step
struct ByName {
    hosts: Vec<String>,
    key: Arc<rustls::sign::CertifiedKey>,
}
impl std::fmt::Debug for ByName {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "ByName({:?})", self.hosts)
    }
}
impl rustls::server::ResolvesServerCert for ByName {
    fn resolve(&self, hello: rustls::server::ClientHello<'_>) -> Option<Arc<rustls::sign::CertifiedKey>> {
        let name = hello.server_name()?;
        self.hosts.iter().any(|h| h.eq_ignore_ascii_case(name)).then(|| self.key.clone())
    }
}

pub struct Loaded {
    pub cfg: Arc<rustls::ServerConfig>,
    pub not_after_ms: f64,
}

/// DER: a value's tag, where its contents start and where it ends
fn der(b: &[u8], o: usize) -> Option<(u8, usize, usize)> {
    let tag = *b.get(o)?;
    let l = *b.get(o + 1)? as usize;
    let (len, at) = if l < 128 {
        (l, o + 2)
    } else {
        let n = l & 127;
        if n == 0 || n > 4 {
            return None;
        }
        let mut v = 0usize;
        for i in 0..n {
            v = v << 8 | *b.get(o + 2 + i)? as usize;
        }
        (v, o + 2 + n)
    };
    (at + len <= b.len()).then_some((tag, at, at + len))
}
/// an X.509 time (UTCTime or GeneralizedTime) at `o`, ms since the epoch, and where it ends
fn x509_time(c: &[u8], o: usize) -> Option<(f64, usize)> {
    let (tag, a, e) = der(c, o)?;
    let s = std::str::from_utf8(&c[a..e]).ok()?;
    let d = |r: std::ops::Range<usize>| s.get(r)?.parse::<i64>().ok();
    let (y, r) = match tag {
        0x17 => (d(0..2).map(|y| if y < 50 { 2000 + y } else { 1900 + y })?, s.get(2..)?),
        0x18 => (d(0..4)?, s.get(4..)?),
        _ => return None,
    };
    let n = |i: usize| r.get(i..i + 2)?.parse::<i64>().ok();
    let (mo, da, h, mi, se) = (n(0)?, n(2)?, n(4)?, n(6)?, n(8)?);
    let y2 = if mo <= 2 { y - 1 } else { y };
    let era = y2.div_euclid(400);
    let yoe = y2 - era * 400;
    let doy = (153 * (mo + if mo > 2 { -3 } else { 9 }) + 2) / 5 + da - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    let days = era * 146097 + doe - 719468;
    Some((((days * 86400 + h * 3600 + mi * 60 + se) * 1000) as f64, e))
}
/// a certificate's start and end (notBefore, notAfter), ms since the epoch
pub fn validity_ms(cert: &[u8]) -> Option<(f64, f64)> {
    let (_, c0, _) = der(cert, 0)?;
    let (_, t0, _) = der(cert, c0)?;
    // tbsCertificate: [0] version (optional), serial, signature, issuer, validity
    let mut o = t0;
    if der(cert, o)?.0 == 0xa0 {
        o = der(cert, o)?.2;
    }
    for _ in 0..3 {
        o = der(cert, o)?.2;
    }
    let (_, v0, _) = der(cert, o)?;
    let (from, e) = x509_time(cert, v0)?;
    let (to, _) = x509_time(cert, e)?;
    Some((from, to))
}
/// a certificate whose start is this far ahead of the clock still loads (two machines' clocks apart)
const SKEW_MS: f64 = 1000000.0;

#[cfg(unix)]
extern "C" {
    fn geteuid() -> u32;
}

/// The key file's PEM, read through one open file (L3: the checks and the read are of the same file): a file, owned
/// by this process's user or root, no access for other users and no write for the group (640 or 600 or 400)
fn key_pem(path: &str) -> Result<Vec<u8>, String> {
    // (L-5: asked before the open: opening a FIFO put at the path would hold this thread; the same checks again on
    // the open file below, L3)
    if !std::fs::metadata(path).map_err(|e| format!("the key file: {}", e.kind()))?.is_file() {
        return Err("the key file is not a file".into());
    }
    let mut f = std::fs::File::open(path).map_err(|e| format!("the key file: {}", e.kind()))?;
    let meta = f.metadata().map_err(|e| format!("the key file: {}", e.kind()))?;
    if !meta.is_file() {
        return Err("the key file is not a file".into());
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::{MetadataExt, PermissionsExt};
        let mode = meta.permissions().mode() & 0o777;
        if mode & 0o007 != 0 {
            return Err(format!("the key file can be read or changed by every user (mode {mode:o}; 640 or 600 expected)"));
        }
        if mode & 0o020 != 0 {
            return Err(format!("the key file can be changed by its group (mode {mode:o}; 640 or 600 expected)"));
        }
        let me = unsafe { geteuid() };
        if meta.uid() != me && meta.uid() != 0 {
            return Err("the key file belongs to another user (this process's user or root expected)".into());
        }
    }
    if meta.len() > 64 << 10 {
        return Err("the key file is too large for a key".into());
    }
    let mut b = Vec::with_capacity(meta.len() as usize);
    f.read_to_end(&mut b).map_err(|e| format!("the key file: {}", e.kind()))?;
    Ok(b)
}
/// the key's text overwritten once it is parsed (best effort: the library keeps its own copy)
fn wipe(b: &mut [u8]) {
    for x in b.iter_mut() {
        unsafe { std::ptr::write_volatile(x, 0) };
    }
}

/// The certificate and key as rustls's server settings. Refused (so nothing listens): a file missing or unreadable, a
/// key file others can read or the group can change or another user owns, no certificate, a key that is not the
/// certificate's, a certificate that is not for every one of `hosts`, one that has run out or has not started, or
/// whose dates cannot be read. The error says which, never anything from the key file.
pub fn load(cert: &str, key: &str, hosts: &[String], now_ms: f64) -> Result<Loaded, String> {
    use rustls::pki_types::pem::PemObject;
    use rustls::pki_types::{CertificateDer, PrivateKeyDer};
    let mut pem = key_pem(key)?;
    let chain: Vec<CertificateDer<'static>> = CertificateDer::pem_file_iter(cert).map_err(|_| "the certificate file could not be read".to_string())?.collect::<Result<_, _>>().map_err(|_| "the certificate file is not PEM".to_string())?;
    // (rustls's own reader; its error could quote a line of the file, so it is never passed on)
    let k = PrivateKeyDer::from_pem_slice(&pem).map_err(|_| "the key file holds no PEM private key".to_string());
    wipe(&mut pem);
    let k = k?;
    if chain.is_empty() {
        return Err("no certificate in the certificate file".into());
    }
    let (not_before, not_after) = validity_ms(chain[0].as_ref()).ok_or("the certificate's dates could not be read")?;
    if not_after <= now_ms {
        return Err("the certificate has run out".into());
    }
    if not_before > now_ms + SKEW_MS {
        return Err("the certificate is not valid yet (its start date is ahead of this clock)".into());
    }
    // (L4: the certificate names every host this listener answers for, as a browser checks it)
    let parsed = rustls::server::ParsedCertificate::try_from(&chain[0]).map_err(|_| "the certificate could not be read".to_string())?;
    for h in hosts {
        let name = rustls::pki_types::ServerName::try_from(h.as_str()).map_err(|_| format!("{h} is not a host name"))?;
        rustls::client::verify_server_name(&parsed, &name).map_err(|_| format!("the certificate is not for {h}"))?;
    }
    drop(parsed);
    let provider = Arc::new(rustls::crypto::ring::default_provider());
    let signer = provider.key_provider.load_private_key(k).map_err(|_| "the key is not one rustls can sign with".to_string())?;
    let ck = rustls::sign::CertifiedKey::new(chain, signer);
    ck.keys_match().map_err(|_| "the key is not the certificate's".to_string())?;
    // TLS 1.3 only, the provider's default suites and groups, no client certificates. rustls's other defaults stand:
    // no early data (max_early_data_size 0), no renegotiation or compression (it has none), its own session tickets.
    let mut cfg = rustls::ServerConfig::builder_with_provider(provider)
        .with_protocol_versions(&[&rustls::version::TLS13])
        .map_err(|_| "TLS 1.3 is missing from the build".to_string())?
        .with_no_client_auth()
        .with_cert_resolver(Arc::new(ByName { hosts: hosts.to_vec(), key: Arc::new(ck) }));
    // (HTTP/1.1 only: a hello that offers other protocols and not this one is refused by rustls; one that offers none
    // is a plain HTTP/1.1 client)
    cfg.alpn_protocols = vec![b"http/1.1".to_vec()];
    Ok(Loaded { cfg: Arc::new(cfg), not_after_ms: not_after })
}

/// a file as the certificate's look sees it (L2: its time, size, inode and change time, so a pair copied in with the
/// old files' times, `cp -p` or `rsync -t`, is noticed too)
type Stamp = Option<(std::time::SystemTime, u64, u64, i64, i64)>;
fn stamp(p: &str) -> Stamp {
    let m = std::fs::metadata(p).ok()?;
    #[cfg(unix)]
    let (ino, ct, ctn) = {
        use std::os::unix::fs::MetadataExt;
        (m.ino(), m.ctime(), m.ctime_nsec())
    };
    #[cfg(not(unix))]
    let (ino, ct, ctn) = (0, 0, 0);
    Some((m.modified().ok()?, m.len(), ino, ct, ctn))
}
fn mtimes(cert: &str, key: &str) -> (Stamp, Stamp) {
    (stamp(cert), stamp(key))
}

#[cfg(test)]
static TEST_SKEW_MS: AtomicI64 = AtomicI64::new(0);
fn now_ms() -> f64 {
    let t = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0.0, |d| d.as_millis() as f64);
    #[cfg(test)]
    let t = t + TEST_SKEW_MS.load(Ordering::SeqCst) as f64;
    t
}

// ---------------------------------------------------------------------------------------------------------------
// Counts (/healthz `tls`)
// ---------------------------------------------------------------------------------------------------------------

#[derive(Default)]
struct Stats {
    on: AtomicBool,
    /// the listener's thread is running (M3: false once it ended, by a panic or otherwise; `listening` is false then too)
    up: AtomicBool,
    listening: AtomicBool,
    port: AtomicU64,
    cert_days: AtomicI64,
    accepted: AtomicU64,
    /// closed before a whole hello: it said nothing in time, too much, or went away
    nohello: AtomicU64,
    started: AtomicU64,
    done: AtomicU64,
    failed: AtomicU64,
    slow: AtomicU64,
    handed: AtomicU64,
    health: AtomicU64,
    evicted: AtomicU64,
    /// connections now: before their hello, and past it until their hand-over
    waiting: AtomicU64,
    pending: AtomicU64,
    // refused before any handshake work
    rate: AtomicU64,
    addr: AtomicU64,
    full: AtomicU64,
    budget: AtomicU64,
    name: AtomicU64,
    // refused after the handshake, by the request's head
    bad: AtomicU64,
    path: AtomicU64,
    host: AtomicU64,
    origin: AtomicU64,
    large: AtomicU64,
    busy: AtomicU64,
    /// (no room for a request head, after everything heavier or idle was closed for it; a network past its fair share
    /// of handshakes under pressure; handshakes paid by the reserve)
    pool: AtomicU64,
    fair: AtomicU64,
    reserve: AtomicU64,
    /// when (ms, the day's clock) the listener was last turning players away; 0 never
    refusing: AtomicBool,
    /// (the window's marked slots, for /healthz: how near the flag is)
    shut_slots: AtomicU64,
    /// a look at changed certificate files failed and the pair in memory is still the one served
    cert_stale: AtomicBool,
    reloads: AtomicU64,
    panics: AtomicU64,
    hs_us: AtomicU64,
    quiet: AtomicU64,
    capped: AtomicU64,
    padded: AtomicU64,
    bytes_capped: AtomicU64,
    net_capped: AtomicU64,
    all_capped: AtomicU64,
    peak_recs: AtomicU64,
    peak_bytes: AtomicU64,
    bad_out: AtomicU64,
    fb_timeout: AtomicU64,
    fb_closed: AtomicU64,
    fb_off: AtomicU64,
    /// (when the last three "did not open in time" joins came and when the listener last accepted anything: ms since
    /// the process's first look at the clock, 0 never)
    fb_at: [AtomicU64; 3],
    fb_net: [AtomicU64; 3],
    fb_i: AtomicU64,
    accept_at: AtomicU64,
}
static S: Stats = Stats {
    on: AtomicBool::new(false),
    up: AtomicBool::new(false),
    listening: AtomicBool::new(false),
    port: AtomicU64::new(0),
    cert_days: AtomicI64::new(NO_DAYS),
    accepted: AtomicU64::new(0),
    nohello: AtomicU64::new(0),
    started: AtomicU64::new(0),
    done: AtomicU64::new(0),
    failed: AtomicU64::new(0),
    slow: AtomicU64::new(0),
    handed: AtomicU64::new(0),
    health: AtomicU64::new(0),
    evicted: AtomicU64::new(0),
    waiting: AtomicU64::new(0),
    pending: AtomicU64::new(0),
    rate: AtomicU64::new(0),
    addr: AtomicU64::new(0),
    full: AtomicU64::new(0),
    budget: AtomicU64::new(0),
    name: AtomicU64::new(0),
    bad: AtomicU64::new(0),
    path: AtomicU64::new(0),
    host: AtomicU64::new(0),
    origin: AtomicU64::new(0),
    large: AtomicU64::new(0),
    busy: AtomicU64::new(0),
    pool: AtomicU64::new(0),
    fair: AtomicU64::new(0),
    reserve: AtomicU64::new(0),
    refusing: AtomicBool::new(false),
    shut_slots: AtomicU64::new(0),
    cert_stale: AtomicBool::new(false),
    reloads: AtomicU64::new(0),
    panics: AtomicU64::new(0),
    hs_us: AtomicU64::new(0),
    quiet: AtomicU64::new(0),
    capped: AtomicU64::new(0),
    padded: AtomicU64::new(0),
    bytes_capped: AtomicU64::new(0),
    net_capped: AtomicU64::new(0),
    all_capped: AtomicU64::new(0),
    peak_recs: AtomicU64::new(0),
    peak_bytes: AtomicU64::new(0),
    bad_out: AtomicU64::new(0),
    fb_timeout: AtomicU64::new(0),
    fb_closed: AtomicU64::new(0),
    fb_off: AtomicU64::new(0),
    fb_at: [AtomicU64::new(0), AtomicU64::new(0), AtomicU64::new(0)],
    fb_net: [AtomicU64::new(0), AtomicU64::new(0), AtomicU64::new(0)],
    fb_i: AtomicU64::new(0),
    accept_at: AtomicU64::new(0),
};
fn inc(a: &AtomicU64) {
    a.fetch_add(1, Ordering::Relaxed);
}

/// /healthz `tls`, only while the switch is on: whether its thread runs and it listens (false: no usable certificate
/// or the thread ended; players use the front, and the site sends no one to this port), its port, the certificate's
/// days left, and what it did and turned away since the start
pub fn stats_json() -> Option<serde_json::Value> {
    if !S.on.load(Ordering::Relaxed) {
        return None;
    }
    let g = |a: &AtomicU64| a.load(Ordering::Relaxed);
    let days = S.cert_days.load(Ordering::Relaxed);
    let done = g(&S.done);
    let up = S.up.load(Ordering::Relaxed);
    let mut v = serde_json::json!({
        "up": up, "listening": up && S.listening.load(Ordering::Relaxed), "refusing": refusing_now(), "unreached": unreached_now(),
        "retried": { "timeout": g(&S.fb_timeout), "closed": g(&S.fb_closed), "off": g(&S.fb_off) },
        // (R2: the old name, the same counts, for one release so the site reads either)
        "fellBack": { "timeout": g(&S.fb_timeout), "closed": g(&S.fb_closed), "off": g(&S.fb_off) },
        "quiet": g(&S.quiet), "capped": g(&S.capped), "badOut": g(&S.bad_out), "shutSlots": g(&S.shut_slots), "certStale": S.cert_stale.load(Ordering::Relaxed), "port": g(&S.port), "certDays": if days == NO_DAYS { serde_json::Value::Null } else { days.into() },
        "accepted": g(&S.accepted), "noHello": g(&S.nohello), "started": g(&S.started), "done": done, "failed": g(&S.failed), "slow": g(&S.slow), "handed": g(&S.handed), "health": g(&S.health), "evicted": g(&S.evicted),
        "waiting": g(&S.waiting), "pending": g(&S.pending),
        "refused": { "rate": g(&S.rate), "addr": g(&S.addr), "full": g(&S.full), "budget": g(&S.budget), "name": g(&S.name), "bad": g(&S.bad), "path": g(&S.path), "host": g(&S.host), "origin": g(&S.origin), "large": g(&S.large), "busy": g(&S.busy), "pool": g(&S.pool), "fair": g(&S.fair) },
        "reserve": g(&S.reserve),
        "reloads": g(&S.reloads), "panics": g(&S.panics), "hsMeanUs": if done > 0 { (g(&S.hs_us) / done).into() } else { serde_json::Value::Null },
    });
    for (k, a) in [("padded", &S.padded), ("bytesCapped", &S.bytes_capped), ("netCapped", &S.net_capped), ("allCapped", &S.all_capped), ("peakRecs", &S.peak_recs), ("peakBytes", &S.peak_bytes)] {
        v[k] = g(a).into();
    }
    Some(v)
}
/// ms since the process first asked (never 0)
fn up_ms() -> u64 {
    static T0: std::sync::OnceLock<Instant> = std::sync::OnceLock::new();
    T0.get_or_init(Instant::now).elapsed().as_millis() as u64 + 1
}
pub fn unreached(now: u64, at: [u64; 3], accept: u64) -> bool {
    let first = at[0].min(at[1]).min(at[2]);
    first != 0 && now.saturating_sub(first) <= UNREACHED_FOR.as_millis() as u64 && accept < first
}
fn unreached_now() -> bool {
    let g = |a: &AtomicU64| a.load(Ordering::Relaxed);
    unreached(up_ms(), [g(&S.fb_at[0]), g(&S.fb_at[1]), g(&S.fb_at[2])], g(&S.accept_at))
}
pub fn fell_back(why: &str, net: &str, on_tls: bool) {
    match why {
        "t" => {
            inc(&S.fb_timeout);
            if on_tls {
                return;
            }
            let h = {
                use std::hash::{Hash, Hasher};
                let mut s = std::collections::hash_map::DefaultHasher::new();
                net.hash(&mut s);
                s.finish() | 1
            };
            let now = up_ms();
            let fresh = |i: usize| now.saturating_sub(S.fb_at[i].load(Ordering::Relaxed)) <= UNREACHED_FOR.as_millis() as u64;
            if (0..3).any(|i| fresh(i) && S.fb_net[i].load(Ordering::Relaxed) == h) {
                return;
            }
            let i = S.fb_i.fetch_add(1, Ordering::Relaxed) as usize % 3;
            S.fb_net[i].store(h, Ordering::Relaxed);
            S.fb_at[i].store(now, Ordering::Relaxed);
        }
        "c" => inc(&S.fb_closed),
        "o" => inc(&S.fb_off),
        _ => {}
    }
}
/// whether the listener is turning newcomers away for much of the time (REFUSING_SLOT above; Front::turned_away)
/// (R3) this process's TLS port while its listener is up, for a join's way to the sibling's
pub fn tls_port() -> Option<u16> {
    (S.up.load(Ordering::Relaxed) && S.on.load(Ordering::Relaxed)).then(|| S.port.load(Ordering::Relaxed) as u16).filter(|p| *p > 0)
}
fn refusing_now() -> bool {
    S.refusing.load(Ordering::Relaxed)
}
/// whether the room's own TLS listener was started (TB_TLS=1 and its settings whole). net.rs: the ticket's one retry
/// is taken only then. It follows the switch, not `listening`: a page's direct dial may have reached a listener that
/// closed a moment later, and its retry through the front must still work
pub fn on() -> bool {
    S.on.load(Ordering::Relaxed)
}

static SEATED: std::sync::Mutex<Vec<(String, bool)>> = std::sync::Mutex::new(Vec::new());
/// net.rs: a socket that joined by a signed ticket from this address (the guard's: the socket's own, or the front's
/// forwarded one) has stayed seated in a game for `played_need`. Never waits: if the listener's thread holds the
/// list this moment the note is not taken and net.rs tries again a second later (false)
pub fn seated(ip: &str, user: bool) -> bool {
    if !on() || ip.is_empty() {
        return true;
    }
    match SEATED.try_lock() {
        Ok(mut l) => {
            if l.len() < 1024 {
                l.push((crate::guard::network_of(ip), user));
            }
            true
        }
        Err(_) => false,
    }
}
/// how long a seated socket must have stayed before `seated` is told of it (a guest's, an account's). The listener's
/// settings, kept for the room's thread
static PLAYED_NEED: [AtomicU64; 2] = [AtomicU64::new(300000), AtomicU64::new(100000)];
pub fn played_need(user: bool) -> Duration {
    Duration::from_millis(PLAYED_NEED[user as usize].load(Ordering::Relaxed))
}
/// the marked slots of the last window (REFUSING_SLOT), and which network marked last when
#[derive(Default)]
pub struct Shut {
    slots: std::collections::VecDeque<u64>,
    nets: HashMap<String, u64>,
    on: bool,
}
impl Shut {
    fn prune(&mut self, slot: u64) {
        while self.slots.front().map_or(false, |s| s + REFUSING_SLOTS <= slot) {
            self.slots.pop_front();
        }
    }
    /// a connection of `net` that may have been a player was turned away in `slot`; whether the flag is on
    pub fn mark(&mut self, net: &str, slot: u64) -> bool {
        self.prune(slot);
        let weighed = !net.is_empty() && self.nets.len() < REFUSING_NETS;
        if weighed && self.nets.get(net).map_or(false, |s| s + REFUSING_SLOTS > slot) {
            return self.on;
        }
        if self.slots.back() != Some(&slot) {
            self.slots.push_back(slot);
            if weighed {
                self.nets.insert(net.to_string(), slot);
            }
        }
        if self.slots.len() >= REFUSING_ON {
            self.on = true;
        }
        self.on
    }
    /// time passing with nobody turned away; whether the flag is on
    pub fn tick(&mut self, slot: u64) -> bool {
        self.prune(slot);
        self.nets.retain(|_, s| *s + REFUSING_SLOTS > slot);
        if self.slots.len() <= REFUSING_OFF {
            self.on = false;
        }
        self.on
    }
    pub fn marked(&self) -> usize {
        self.slots.len()
    }
}

// ---------------------------------------------------------------------------------------------------------------
// The listener's thread
// ---------------------------------------------------------------------------------------------------------------

/// a connection that passed everything, for the room's thread: its socket (registered nowhere), its TLS state, the
/// request head it sent (and anything after it), its address
pub struct Handed {
    pub sock: TcpStream,
    pub tls: Box<ServerConnection>,
    pub meter: Meter,
    pub head: Vec<u8>,
    pub peer: String,
}

/// a token bucket: `burst` at once, then `per_sec` a second
pub struct Bucket {
    tokens: f64,
    burst: f64,
    per_sec: f64,
    last: Instant,
}
impl Bucket {
    pub fn new(burst: f64, per_sec: f64, now: Instant) -> Bucket {
        Bucket { tokens: burst, burst, per_sec, last: now }
    }
    /// what is in it at `now`
    pub fn level(&mut self, now: Instant) -> f64 {
        self.tokens = (self.tokens + now.saturating_duration_since(self.last).as_secs_f64() * self.per_sec).min(self.burst);
        self.last = now;
        self.tokens
    }
    /// takes `n` when there are `n`; else nothing
    pub fn take_n(&mut self, n: f64, now: Instant) -> bool {
        self.level(now);
        if self.tokens >= n {
            self.tokens -= n;
            true
        } else {
            false
        }
    }
    pub fn take(&mut self, now: Instant) -> bool {
        self.level(now);
        if self.tokens >= 1.0 {
            self.tokens -= 1.0;
            true
        } else {
            false
        }
    }
}

/// A connection before its hand-over. Two stages: waiting (no whole ClientHello yet: a socket and, once bytes come,
/// rustls's Acceptor gathering the hello; no handshake work, no budget) and pending (the hello was whole, the budget
/// paid, rustls's server connection doing the handshake, then the request's head).
struct Pend {
    sock: TcpStream,
    acc: Option<Box<rustls::server::Acceptor>>,
    tls: Option<Box<ServerConnection>>,
    /// (every byte read from the socket passes it, from the first: `Meter`)
    meter: Meter,
    ip: String,
    /// (its network, as the guard counts it: guard.rs network_of)
    net: String,
    born: Instant,
    /// its last bytes (for a full stage: the longest idle goes first)
    last: Instant,
    /// hello bytes so far
    got: usize,
    shaken: bool,
    head: Vec<u8>,
    /// where the request line ends in `head`, once seen
    line: Option<usize>,
    /// (tls-gate) it came from the 443 gate, not this listener's own port: gate_hook.rs
    gate: bool,
}
enum Step {
    More,
    /// the whole hello is in: admission decides (the budget, a pending place)
    Hello(Box<rustls::server::Accepted>),
    Hand,
    /// its head's bytes took the pool past its limit: room is made for it, or it is refused (H-2)
    Pool,
    /// `/healthz`: answered here, never handed to the room (L5)
    Health,
    /// closed: an HTTP answer first (after the handshake)
    Close(Option<Refuse>),
}
#[derive(Clone, Copy)]
enum NoPlace {
    Addr,
    Full,
}

/// Starts the listener's thread when TB_TLS=1 and its settings are whole. The room's loop takes what it hands over
/// from the receiver when `waker` wakes it. None: off (nothing said) or a setting missing (said once); either way
/// nothing listens and the room is as without the feature.
pub fn start(room_port: u16, waker: Waker) -> Option<mpsc::Receiver<Handed>> {
    let cfg = match Config::from_env(room_port, |k| std::env::var(k).ok()) {
        Ok(Some(c)) => c,
        Ok(None) => return None,
        Err(e) => {
            warn_line!("game TLS is switched on but not started: {e}");
            return None;
        }
    };
    // (the key lives in this process's memory from here: no core file, whatever the unit's own limit says)
    no_core();
    let (tx, rx) = mpsc::sync_channel(cfg.lim.pending as usize);
    S.on.store(true, Ordering::SeqCst);
    S.port.store(cfg.port as u64, Ordering::SeqCst);
    S.up.store(true, Ordering::SeqCst);
    if let Err(e) = spawn_listener(cfg, tx, Some(waker), Arc::new(AtomicBool::new(false))) {
        warn_line!("game TLS did not start: {e}");
        S.up.store(false, Ordering::SeqCst);
        S.on.store(false, Ordering::SeqCst);
        return None;
    }
    Some(rx)
}

/// The listener's thread as `start` runs it: named game-tls, its priority lowered first (lower_priority), then `body`
/// until `stop` (start's never is). Tests start it here too, so they read the priority the server's thread really gets
pub(crate) fn spawn_listener(cfg: Config, tx: mpsc::SyncSender<Handed>, waker: Option<Waker>, stop: Arc<AtomicBool>) -> std::io::Result<std::thread::JoinHandle<()>> {
    std::thread::Builder::new().name("game-tls".into()).spawn(move || {
        lower_priority();
        body(cfg, tx, waker, &stop);
    })
}

/// (M3) set whatever way the thread ends, a panic's unwinding included: nothing listens, nothing waits
struct Down;
impl Drop for Down {
    fn drop(&mut self) {
        S.listening.store(false, Ordering::SeqCst);
        S.up.store(false, Ordering::SeqCst);
        S.waiting.store(0, Ordering::SeqCst);
        S.pending.store(0, Ordering::SeqCst);
    }
}
/// The thread's whole life: `run`, and a panic anywhere in it (accept, the certificate's look, a close) counted and
/// said, with `/healthz` saying `up` and `listening` false from then on.
pub fn body(cfg: Config, tx: mpsc::SyncSender<Handed>, waker: Option<Waker>, stop: &AtomicBool) {
    S.up.store(true, Ordering::SeqCst);
    let _down = Down;
    match std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| run(cfg, tx, waker, stop))) {
        Ok(()) if stop.load(Ordering::Relaxed) => {}
        Ok(()) => warn_line!("game TLS: the listener's thread ended; the direct port is closed and players use the front"),
        Err(_) => {
            inc(&S.panics);
            warn_line!("game TLS: the listener's thread panicked; the direct port is closed and players use the front");
        }
    }
}

fn no_core() {
    #[repr(C)]
    struct Rl {
        cur: u64,
        max: u64,
    }
    extern "C" {
        fn setrlimit(res: i32, r: *const Rl) -> i32;
    }
    // (RLIMIT_CORE is 4 on Linux and macOS)
    unsafe { setrlimit(4, &Rl { cur: 0, max: 0 }) };
}
/// Linux: this thread's own nice value (there a thread's, not the process's) 10 above the thread that started it (at
/// most 19; a server at nice 0 gets 10, as before), so on one core the room's tick is scheduled ahead of handshakes
fn lower_priority() {
    #[cfg(target_os = "linux")]
    {
        extern "C" {
            fn getpriority(which: i32, who: u32) -> i32;
            fn setpriority(which: i32, who: u32, prio: i32) -> i32;
        }
        // (a new thread starts at its parent's nice; -1 here is a real nice value, getpriority's error needs a bad
        // argument, and these are fixed)
        unsafe { setpriority(0, 0, (getpriority(0, 0) + 10).min(19)) };
    }
}

/// The checked head as the room gets it: without the headers the room trusts only from this machine's front or from
/// itself (a forwarded address, WebTransport's mark, the host key). On this port the address is the socket's own.
pub fn own_head(head: &[u8]) -> Vec<u8> {
    const NOT_HERE: [&str; 5] = ["x-forwarded-for", "forwarded", "x-real-ip", "x-tb-wt", "x-tb-host-key"];
    let Some(end) = head.windows(4).position(|w| w == b"\r\n\r\n") else { return head.to_vec() };
    let mut out = Vec::with_capacity(head.len());
    // (the head passed check_head: its lines end in CR LF and hold no other CR or LF)
    for (i, line) in head[..end].split(|b| *b == b'\n').enumerate() {
        let line = line.strip_suffix(b"\r").unwrap_or(line);
        let name = line.split(|b| *b == b':').next().unwrap_or(&[]);
        if i > 0 && NOT_HERE.iter().any(|n| name.eq_ignore_ascii_case(n.as_bytes())) {
            continue;
        }
        out.extend_from_slice(line);
        out.extend_from_slice(b"\r\n");
    }
    out.extend_from_slice(b"\r\n");
    out.extend_from_slice(&head[end + 4..]);
    out
}

fn ip_of(a: std::net::SocketAddr) -> String {
    match a.ip() {
        std::net::IpAddr::V6(v) => v.to_ipv4_mapped().map_or(v.to_string(), |a| a.to_string()),
        a => a.to_string(),
    }
}

/// (R4) a refused socket after its answer: written out (up to LINGER_WRITE), then its write side shut and the client's
/// bytes read away (up to LINGER_READ bytes or LINGER_READ_MS), then dropped; at most LINGER_MAX at once (past it, the
/// oldest is dropped), so a flood of refusals costs no more than before
pub struct Linger {
    sock: TcpStream,
    tls: Box<ServerConnection>,
    born: Instant,
    shut: bool,
    read: usize,
}
pub const LINGER_MAX: usize = 300;
pub const LINGER_WRITE: Duration = Duration::from_millis(300);
pub const LINGER_READ_MS: Duration = Duration::from_millis(1000);
pub const LINGER_READ: usize = 10000;
pub fn linger_add(l: &mut Vec<Linger>, sock: TcpStream, tls: Box<ServerConnection>, now: Instant) {
    if l.len() >= LINGER_MAX {
        l.remove(0);
    }
    l.push(Linger { sock, tls, born: now, shut: false, read: 0 });
    linger_pass(l, now);
}
/// one pass over the lingering sockets (each listener turn while any are left: the loop waits 50 ms at most then)
pub fn linger_pass(l: &mut Vec<Linger>, now: Instant) {
    l.retain_mut(|x| {
        let age = now.saturating_duration_since(x.born);
        if !x.shut {
            while x.tls.wants_write() {
                match x.tls.write_tls(&mut x.sock) {
                    Ok(0) => return false,
                    Ok(_) => {}
                    Err(e) if e.kind() == ErrorKind::WouldBlock => return age < LINGER_WRITE,
                    Err(_) => return false,
                }
            }
            let _ = x.sock.shutdown(std::net::Shutdown::Write);
            x.shut = true;
        }
        let mut buf = [0u8; 1024];
        loop {
            match x.sock.read(&mut buf) {
                Ok(0) => return false,
                Ok(n) => {
                    x.read += n;
                    if x.read >= LINGER_READ {
                        return false;
                    }
                }
                Err(e) if e.kind() == ErrorKind::WouldBlock => return age < LINGER_WRITE + LINGER_READ_MS,
                Err(_) => return false,
            }
        }
    });
}

struct Front {
    cfg: Config,
    /// (tls-gate) the 443 gate's side of this listener, while TB_TLS_GATE is set: gate_hook.rs
    gate: Option<gate_hook::Hook>,
    poll: Poll,
    listener: Option<TcpListener>,
    loaded: Option<Loaded>,
    seen: (Stamp, Stamp),
    bad_since: Option<Instant>,
    said: String,
    pend: Vec<Option<Pend>>,
    free: Vec<usize>,
    /// connections in each stage, in all and by network (waiting, pending)
    n_wait: u32,
    n_pend: u32,
    nets: HashMap<String, (u32, u32)>,
    /// (the per-address rate of new connections; places are counted above)
    guard: crate::guard::HostGuard,
    budget: Bucket,
    /// (M-1) each network's own handshake count, the reserve, and the networks joins were seated from
    fair: HashMap<String, Bucket>,
    fair_wide: HashMap<String, Bucket>,
    reserve: Bucket,
    /// (M-2: when it was last told of, and its own small count of draws on the reserve)
    known: HashMap<String, (Instant, Bucket)>,
    shut: Shut,
    bytes: usize,
    bytes_ip: HashMap<String, usize>,
    tx: mpsc::SyncSender<Handed>,
    waker: Option<Waker>,
    /// (the guard's clock: time since the start, which never steps back as the day's clock can)
    t0: Instant,
    /// (R4) refused sockets finishing their answer: `Linger`
    linger: Vec<Linger>,
}

#[cfg(test)]
pub static TEST_PANIC: AtomicBool = AtomicBool::new(false);

/// The thread's loop. `stop` ends it (tests; the server's own never stops before the process does).
pub fn run(cfg: Config, tx: mpsc::SyncSender<Handed>, waker: Option<Waker>, stop: &AtomicBool) {
    let Ok(poll) = Poll::new() else { return };
    let lim = cfg.lim.clone();
    let mut f = Front {
        guard: crate::guard::HostGuard::new(cfg.guard_on, crate::guard::Limits { per_ip: u32::MAX, burst: lim.ip_burst, per_sec: lim.ip_per_sec, sockets: u32::MAX }),
        budget: Bucket::new(lim.hs_burst, lim.hs_per_sec, Instant::now()),
        fair: HashMap::new(),
        fair_wide: HashMap::new(),
        reserve: Bucket::new(lim.reserve_burst, lim.reserve_per_sec, Instant::now()),
        known: HashMap::new(),
        shut: Shut::default(),
        cfg,
        gate: None,
        poll,
        listener: None,
        loaded: None,
        seen: (None, None),
        bad_since: None,
        said: String::new(),
        pend: vec![],
        free: vec![],
        n_wait: 0,
        n_pend: 0,
        nets: HashMap::new(),
        bytes: 0,
        bytes_ip: HashMap::new(),
        tx,
        waker,
        t0: Instant::now(),
        linger: vec![],
    };
    // (a listener that starts has turned nobody away yet)
    S.refusing.store(false, Ordering::Relaxed);
    S.shut_slots.store(0, Ordering::Relaxed);
    PLAYED_NEED[0].store(lim.known_guest.as_millis() as u64, Ordering::Relaxed);
    PLAYED_NEED[1].store(lim.known_user.as_millis() as u64, Ordering::Relaxed);
    S.cert_stale.store(false, Ordering::Relaxed);
    // (tls-gate)
    f.gate_start();
    let mut events = Events::with_capacity(1024);
    let mut next_cert = Instant::now();
    let mut swept = Instant::now();
    let mut accept_again = false;
    while !stop.load(Ordering::Relaxed) {
        #[cfg(test)]
        if TEST_PANIC.swap(false, Ordering::SeqCst) {
            panic!("a test's panic in the listener's loop");
        }
        if Instant::now() >= next_cert {
            next_cert = Instant::now() + f.certificate();
        }
        let wait = if accept_again { Duration::from_millis(5) } else if f.n_wait + f.n_pend > 0 || !f.linger.is_empty() { Duration::from_millis(50) } else { Duration::from_millis(500).min(f.cfg.reload) };
        if let Err(e) = f.poll.poll(&mut events, Some(wait)) {
            if e.kind() != ErrorKind::Interrupted {
                warn_line!("game TLS: the listener's thread stopped ({})", e.kind());
                return;
            }
        }
        if !f.linger.is_empty() {
            linger_pass(&mut f.linger, Instant::now());
        }
        if accept_again {
            accept_again = f.accept();
        }
        for ev in events.iter() {
            if ev.token() == LISTEN {
                accept_again = f.accept();
            } else if ev.token() == gate_hook::GATE {
                // (tls-gate)
                f.gate_ready();
            } else {
                f.turn(ev.token().0);
            }
        }
        // (tls-gate)
        f.gate_tick();
        // the deadlines: no whole hello, a handshake not finished, a head not whole
        let now = Instant::now();
        for id in 0..f.pend.len() {
            let late = f.pend[id].as_ref().map(|p| {
                let age = now.saturating_duration_since(p.born);
                if p.tls.is_none() { (age > f.cfg.lim.hello, true) } else { (age > f.cfg.lim.head || (!p.shaken && age > f.cfg.lim.hs), false) }
            });
            if let Some((true, waiting)) = late {
                inc(if waiting { &S.nohello } else { &S.slow });
                f.close(id, None);
            }
        }
        if swept.elapsed() >= Duration::from_secs(1) {
            swept = Instant::now();
            f.guard.sweep(f.t0.elapsed().as_secs_f64() * 1000.0);
            f.sweep(swept);
        }
    }
    // (stopped: what was waiting is closed and no longer counted)
    for id in 0..f.pend.len() {
        f.close(id, None);
    }
}

impl Front {
    /// The certificate, looked at again; returns when to look next. The listener is open only while a certificate
    /// that has not run out is in memory.
    fn certificate(&mut self) -> Duration {
        let now = now_ms();
        let m = mtimes(&self.cfg.cert, &self.cfg.key);
        // (L1: the files are the ones in memory again, after a failed look at others: that failure is over)
        if self.loaded.is_some() && m == self.seen && self.bad_since.is_some() {
            self.bad_since = None;
            self.said.clear();
        }
        if self.loaded.is_none() || m != self.seen {
            match load(&self.cfg.cert, &self.cfg.key, &self.cfg.hosts, now) {
                Ok(l) => {
                    if self.loaded.is_some() {
                        inc(&S.reloads);
                        say!("game TLS: certificate read again");
                    }
                    self.loaded = Some(l);
                    self.seen = m;
                    self.bad_since = None;
                    self.said.clear();
                }
                Err(e) => {
                    let since = *self.bad_since.get_or_insert_with(Instant::now);
                    if self.said != e {
                        warn_line!("game TLS certificate: {e}");
                        self.said = e;
                    }
                    // (L-3: files that are there but cannot be used, a renewal that broke half way, leave the pair in
                    // memory serving until it runs out, said in /healthz `certStale`; a file that is gone closes the
                    // port once the grace is over, which is also how an operator closes it by hand)
                    if since.elapsed() >= self.cfg.grace && (m.0.is_none() || m.1.is_none() || self.loaded.is_none()) {
                        self.loaded = None;
                    }
                }
            }
        }
        if self.loaded.as_ref().map_or(false, |l| l.not_after_ms <= now) {
            warn_line!("game TLS certificate: it has run out");
            self.loaded = None;
        }
        match (&self.loaded, self.listener.is_some()) {
            (Some(_), false) => self.open(),
            (None, true) => {
                if let Some(mut l) = self.listener.take() {
                    let _ = self.poll.registry().deregister(&mut l);
                }
                S.listening.store(false, Ordering::SeqCst);
                warn_line!("game TLS: closed (no usable certificate); players use the front");
            }
            _ => {}
        }
        S.cert_stale.store(self.loaded.is_some() && self.bad_since.is_some(), Ordering::Relaxed);
        S.cert_days.store(self.loaded.as_ref().map_or(NO_DAYS, |l| ((l.not_after_ms - now) / 864e5).floor() as i64), Ordering::Relaxed);
        if self.bad_since.is_some() || self.listener.is_none() { RELOAD_RETRY.min(self.cfg.reload) } else { self.cfg.reload }
    }
    fn open(&mut self) {
        // (M2: an IPv6 address listens too, "[::]:port"; one that does not parse is said, never silent)
        let addr = match self.cfg.bind.parse::<std::net::IpAddr>() {
            Ok(ip) => std::net::SocketAddr::new(ip, self.cfg.port),
            Err(_) => {
                let e = format!("TB_TLS_BIND is not an address ({})", self.cfg.bind);
                if self.said != e {
                    warn_line!("game TLS: {e}; nothing listens");
                    self.said = e;
                }
                return;
            }
        };
        match TcpListener::bind(addr) {
            Ok(mut l) => {
                if self.poll.registry().register(&mut l, LISTEN, Interest::READABLE).is_ok() {
                    self.listener = Some(l);
                    S.listening.store(true, Ordering::SeqCst);
                    say!("game TLS on tcp {addr}");
                }
            }
            Err(e) => {
                let e = format!("could not listen on {addr}: {}", e.kind());
                if self.said != e {
                    warn_line!("game TLS: {e}");
                    self.said = e;
                }
            }
        }
    }
    fn held(&self, net: &str, hello: bool) -> u32 {
        self.nets.get(net).map_or(0, |c| if hello { c.1 } else { c.0 })
    }
    fn count(&mut self, net: &str, hello: bool, up: bool) {
        let c = self.nets.entry(net.to_string()).or_insert((0, 0));
        let (n, all, stat) = if hello { (&mut c.1, &mut self.n_pend, &S.pending) } else { (&mut c.0, &mut self.n_wait, &S.waiting) };
        if up {
            *n += 1;
            *all += 1;
            stat.fetch_add(1, Ordering::Relaxed);
        } else {
            *n = n.saturating_sub(1);
            *all = all.saturating_sub(1);
            let _ = stat.fetch_update(Ordering::Relaxed, Ordering::Relaxed, |v| Some(v.saturating_sub(1)));
        }
        if *c == (0, 0) {
            self.nets.remove(net);
        }
    }
    /// A place in a stage for one more connection of `net` (H1, M4): Ok(None) a free one; Ok(Some(id)) the stage is
    /// full and that connection (the address holding the most, its longest idle) goes for it; Err refused. An address
    /// holds at most its share of a stage, so one address can never empty a stage of everyone else.
    fn place(&self, hello: bool, net: &str, now: Instant) -> Result<Option<usize>, NoPlace> {
        let (n, cap) = if hello { (self.n_pend, self.cfg.lim.pending) } else { (self.n_wait, self.cfg.lim.wait) };
        let mine = self.held(net, hello);
        if self.cfg.guard_on && !net.is_empty() && mine >= share(cap) {
            return Err(NoPlace::Addr);
        }
        if n < cap {
            return Ok(None);
        }
        let mut best: Option<(u32, Duration, usize)> = None;
        for (id, p) in self.pend.iter().enumerate() {
            let Some(p) = p else { continue };
            if p.tls.is_some() != hello {
                continue;
            }
            let k = (self.held(&p.net, hello), now.saturating_duration_since(p.last));
            if best.map_or(true, |b| k > (b.0, b.1)) {
                best = Some((k.0, k.1, id));
            }
        }
        match best {
            Some((held, idle, id)) if held > mine || idle >= EVICT_IDLE => Ok(Some(id)),
            _ => Err(NoPlace::Full),
        }
    }
    fn refused(r: NoPlace) {
        inc(match r {
            NoPlace::Addr => &S.addr,
            NoPlace::Full => &S.full,
        });
    }
    /// Every connection waiting; true when it should be tried again without an event (an accept error).
    fn accept(&mut self) -> bool {
        loop {
            let Some(l) = self.listener.as_ref() else { return false };
            let (sock, addr) = match l.accept() {
                Ok(x) => x,
                Err(e) if e.kind() == ErrorKind::WouldBlock => return false,
                Err(e) if e.kind() == ErrorKind::Interrupted || e.kind() == ErrorKind::ConnectionAborted => continue,
                Err(_) => return true,
            };
            self.taken(sock, addr, false);
        }
    }
    /// One new connection: accepted on this listener's own port, or (tls-gate, `gate`) passed by the 443 gate with
    /// its hello still unread. The same steps and the same limits either way.
    fn taken(&mut self, mut sock: TcpStream, addr: std::net::SocketAddr, gate: bool) {
        {
            inc(&S.accepted);
            S.accept_at.store(up_ms(), Ordering::Relaxed);
            if self.loaded.is_none() {
                return;
            }
            // before any work: this address's new connections a second, then a waiting place (its share of them; a
            // full stage closes the heaviest address's longest-idle one). Refused is closed, no answer. A waiting
            // connection costs a socket and nothing else: no TLS state until bytes come, no budget until a whole hello.
            let ip = ip_of(addr);
            if self.guard.admit(&ip, self.t0.elapsed().as_secs_f64() * 1000.0).is_some() {
                inc(&S.rate);
                return;
            }
            let now = Instant::now();
            let net = crate::guard::network_of(&ip);
            let victim = match self.place(false, &net, now) {
                Ok(v) => v,
                Err(r) => {
                    Self::refused(r);
                    self.guard.release(&ip);
                    return;
                }
            };
            if let Some(v) = victim {
                inc(&S.evicted);
                inc(&S.nohello);
                self.close(v, None);
            }
            let _ = sock.set_nodelay(true);
            if crate::guard::read_limits_on() {
                use std::os::fd::AsRawFd;
                crate::guard::small_rcvbuf(sock.as_raw_fd());
            }
            let id = self.free.pop().unwrap_or_else(|| { self.pend.push(None); self.pend.len() - 1 });
            if self.poll.registry().register(&mut sock, Token(id), Interest::READABLE).is_err() {
                self.free.push(id);
                self.guard.release(&ip);
                return;
            }
            self.count(&net, false, true);
            self.pend[id] = Some(Pend { sock, acc: None, tls: None, meter: Meter::default(), ip, net, born: now, last: now, got: 0, shaken: false, head: vec![], line: None, gate });
            // (a hello may be here already)
            self.turn(id);
        }
    }
    /// One connection's next steps. A panic in them (none is known) ends that connection alone, counted.
    fn turn(&mut self, id: usize) {
        if self.pend.get(id).map_or(true, |p| p.is_none()) {
            return;
        }
        let step = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| if self.pend[id].as_ref().map_or(false, |p| p.tls.is_none()) { self.gather(id) } else { self.drive(id) }));
        match step {
            Ok(s) => self.act(id, s),
            Err(_) => {
                inc(&S.panics);
                self.close(id, None);
            }
        }
    }
    fn act(&mut self, id: usize, step: Step) {
        match step {
            Step::More => {}
            Step::Hello(a) => self.admit(id, *a),
            Step::Hand => self.hand(id),
            Step::Health => self.health(id),
            Step::Close(why) => self.close(id, why),
            Step::Pool => {
                if !self.make_room(id) {
                    return;
                }
                // (its head may be whole already; else its next bytes)
                let whole = self.pend[id].as_ref().and_then(|p| Self::whole(&p.head, p.tls.as_ref().and_then(|t| t.server_name()).unwrap_or(""), gate_hook::cfg_of(&self.gate, &self.cfg, p.gate), 0));
                match whole {
                    Some(s) => self.act(id, s),
                    None => self.turn(id),
                }
            }
        }
    }
    /// a head that is whole (from `from` on: where its end may start), judged; None while it is not
    fn whole(head: &[u8], sni: &str, cfg: &Config, from: usize) -> Option<Step> {
        let from = from.min(head.len());
        let end = head[from..].windows(4).position(|w| w == b"\r\n\r\n").map(|i| from + i)?;
        Some(match check_head(&head[..end], cfg, sni) {
            Ok(Kind::Ws) => Step::Hand,
            Ok(Kind::Health) => Step::Health,
            Err(r) => Step::Close(Some(r)),
        })
    }
    /// H-2: the pool of request heads is past its limit after connection `id`'s bytes. Others are closed for it, the
    /// network holding the most bytes first and of its connections the longest idle, while that network holds more
    /// than this one's or the connection has been idle EVICT_IDLE; when neither holds, this one is refused (431). So a
    /// few networks holding large heads lose them to any newcomer that holds less, and never the other way round.
    fn make_room(&mut self, id: usize) -> bool {
        let now = Instant::now();
        let Some(net) = self.pend[id].as_ref().map(|p| p.net.clone()) else { return false };
        while self.bytes > self.cfg.lim.bytes {
            let mine = self.bytes_ip.get(&net).copied().unwrap_or(0);
            let mut best: Option<(usize, Duration, usize)> = None;
            for (k, p) in self.pend.iter().enumerate() {
                let Some(p) = p else { continue };
                if k == id || p.head.capacity() == 0 {
                    continue;
                }
                let key = (self.bytes_ip.get(&p.net).copied().unwrap_or(0), now.saturating_duration_since(p.last));
                if best.map_or(true, |b| key > (b.0, b.1)) {
                    best = Some((key.0, key.1, k));
                }
            }
            match best {
                Some((held, idle, k)) if held > mine || idle >= EVICT_IDLE => {
                    inc(&S.evicted);
                    inc(&S.slow);
                    self.close(k, None);
                }
                _ => {
                    inc(&S.pool);
                    self.turned_away(&net, now);
                    self.close(id, Some(Refuse::Large));
                    return false;
                }
            }
        }
        true
    }
    /// a connection of `net` that may have been a player was turned away for want of room or budget (never for its
    /// own address's doing): its slot is marked (Shut, REFUSING_SLOT)
    fn turned_away(&mut self, net: &str, now: Instant) {
        let slot = (now.saturating_duration_since(self.t0).as_millis() / REFUSING_SLOT.as_millis()) as u64;
        let on = self.shut.mark(wide_of(net).as_deref().unwrap_or(net), slot);
        S.shut_slots.store(self.shut.marked() as u64, Ordering::Relaxed);
        S.refusing.store(on, Ordering::Relaxed);
    }
    /// each second: the networks sockets stayed seated from (the reserve), the fairness counts kept small, and the
    /// refusing flag's window moved on
    fn sweep(&mut self, now: Instant) {
        let got = SEATED.try_lock().map(|mut l| std::mem::take(&mut *l)).unwrap_or_default();
        for (n, user) in got {
            let (burst, per_sec) = if user { KNOWN_USER_DRAW } else { KNOWN_GUEST_DRAW };
            let room = self.known.len() < KNOWN_MAX;
            match self.known.get_mut(&n) {
                // (told of again: known for longer, and an account's larger count once any account played from it;
                // what it has already drawn is not given back)
                Some(k) => {
                    k.0 = now;
                    if burst > k.1.burst {
                        k.1.burst = burst;
                        k.1.per_sec = per_sec;
                    }
                }
                None if room => {
                    self.known.insert(n, (now, Bucket::new(burst, per_sec, now)));
                }
                None => {}
            }
        }
        self.known.retain(|_, k| now.saturating_duration_since(k.0) < KNOWN_FOR);
        if self.fair.len() > FAIR_MAX {
            self.fair.clear();
        }
        self.fair.retain(|_, b| b.level(now) < b.burst);
        if self.fair_wide.len() > FAIR_MAX {
            self.fair_wide.clear();
        }
        self.fair_wide.retain(|_, b| b.level(now) < b.burst);
        let slot = (now.saturating_duration_since(self.t0).as_millis() / REFUSING_SLOT.as_millis()) as u64;
        let on = self.shut.tick(slot);
        S.shut_slots.store(self.shut.marked() as u64, Ordering::Relaxed);
        S.refusing.store(on, Ordering::Relaxed);
    }
    /// a whole hello turned away before any handshake work: TLS's alert (one try) and the socket closed, so the page
    /// knows at once and dials the front
    fn turn_away(&mut self, id: usize) {
        if let Some(p) = self.pend[id].as_mut() {
            let _ = p.sock.write(&ALERT_NO);
        }
        self.close(id, None);
    }
    /// A waiting connection: its bytes into rustls's Acceptor until the whole ClientHello is in. No handshake work
    /// here: the Acceptor only frames and parses the hello.
    fn gather(&mut self, id: usize) -> Step {
        let max = self.cfg.lim.hello_max;
        let Some(p) = self.pend[id].as_mut() else { return Step::More };
        if p.acc.is_none() {
            // (no TLS state for a connection that has sent nothing: a peek first)
            match p.sock.peek(&mut [0u8; 1]) {
                Ok(0) => {
                    inc(&S.nohello);
                    return Step::Close(None);
                }
                Ok(_) => p.acc = Some(Box::default()),
                Err(e) if e.kind() == ErrorKind::WouldBlock => return Step::More,
                Err(e) if e.kind() == ErrorKind::Interrupted => return Step::More,
                Err(_) => {
                    inc(&S.nohello);
                    return Step::Close(None);
                }
            }
        }
        let Some(acc) = p.acc.as_mut() else { return Step::More };
        loop {
            match acc.read_tls(&mut Tracked(&mut p.sock, &mut p.meter)) {
                Ok(0) => {
                    inc(&S.nohello);
                    return Step::Close(None);
                }
                Ok(n) => {
                    p.got += n;
                    p.last = Instant::now();
                    if p.got > max {
                        inc(&S.nohello);
                        return Step::Close(None);
                    }
                }
                Err(e) if e.kind() == ErrorKind::WouldBlock => return Step::More,
                Err(e) if e.kind() == ErrorKind::Interrupted => continue,
                Err(_) => {
                    inc(&S.nohello);
                    return Step::Close(None);
                }
            }
            match acc.accept() {
                Ok(None) => continue,
                Ok(Some(a)) => return Step::Hello(Box::new(a)),
                Err((_, mut alert)) => {
                    let _ = alert.write_all(&mut p.sock);
                    inc(&S.failed);
                    return Step::Close(None);
                }
            }
        }
    }
    /// A whole hello: its server name one of ours (else closed, nothing spent), a pending place (its address's share;
    /// a full stage closes the heaviest address's longest-idle one), then the budget; only then the handshake.
    fn admit(&mut self, id: usize, a: rustls::server::Accepted) {
        let named = a.client_hello().server_name().map_or(false, |n| self.cfg.hosts.iter().any(|h| h.eq_ignore_ascii_case(n)));
        if !named {
            inc(&S.name);
            inc(&S.failed);
            self.close(id, None);
            return;
        }
        let now = Instant::now();
        let Some(net) = self.pend[id].as_ref().map(|p| p.net.clone()) else { return };
        let victim = match self.place(true, &net, now) {
            Ok(v) => v,
            Err(r) => {
                Self::refused(r);
                if matches!(r, NoPlace::Full) {
                    self.turned_away(&net, now);
                }
                self.turn_away(id);
                return;
            }
        };
        // the budget (M-1). Fairness first: every handshake is counted against its network, and while less than half
        // the budget's burst is left a network past its own count is turned away, so the budget cannot be emptied by
        // a few networks. Then the budget itself; when it is empty, the reserve, for a network a join was seated from
        // lately (a player coming back). Turned away: TLS's alert and closed, no handshake work.
        let pressed = self.budget.level(now) < self.cfg.lim.hs_burst / 2.0;
        let lim = &self.cfg.lim;
        let within = !self.cfg.guard_on || net.is_empty() || fair_take(&mut self.fair, &mut self.fair_wide, lim, &net, now);
        if pressed && !within {
            inc(&S.fair);
            self.turn_away(id);
            return;
        }
        if !self.budget.take(now) {
            let back = within && self.known.get_mut(&net).map_or(false, |k| now.saturating_duration_since(k.0) < KNOWN_FOR && k.1.take(now));
            if back && self.reserve.take(now) {
                inc(&S.reserve);
            } else {
                inc(&S.budget);
                self.turned_away(&net, now);
                self.turn_away(id);
                return;
            }
        }
        if let Some(v) = victim {
            inc(&S.evicted);
            inc(&S.slow);
            self.close(v, None);
        }
        let Some(cfg) = self.loaded.as_ref().map(|l| l.cfg.clone()) else {
            self.close(id, None);
            return;
        };
        inc(&S.started);
        let Some(p) = self.pend[id].as_mut() else { return };
        match a.into_connection(cfg) {
            Ok(conn) => {
                p.tls = Some(Box::new(conn));
                p.acc = None;
                let _ = self.poll.registry().reregister(&mut p.sock, Token(id), Interest::READABLE | Interest::WRITABLE);
                self.count(&net, false, false);
                self.count(&net, true, true);
                self.turn(id);
            }
            Err((_, mut alert)) => {
                let _ = alert.write_all(&mut p.sock);
                inc(&S.failed);
                self.close(id, None);
            }
        }
    }
    fn drive(&mut self, id: usize) -> Step {
        let lim = &self.cfg.lim;
        let Some(p) = self.pend[id].as_mut() else { return Step::More };
        let Some(tls) = p.tls.as_mut() else { return Step::More };
        let mut buf = [0u8; 4096];
        loop {
            while tls.wants_write() {
                match tls.write_tls(&mut p.sock) {
                    Ok(0) => return Step::Close(None),
                    Ok(_) => {}
                    Err(e) if e.kind() == ErrorKind::WouldBlock => break,
                    Err(e) if e.kind() == ErrorKind::Interrupted => {}
                    Err(_) => return Step::Close(None),
                }
            }
            match tls.read_tls(&mut Tracked(&mut p.sock, &mut p.meter)) {
                Ok(0) => {
                    if !p.shaken {
                        inc(&S.failed);
                    }
                    return Step::Close(None);
                }
                Ok(_) => {
                    p.last = Instant::now();
                    if tls.process_new_packets().is_err() {
                        // (rustls's alert for it, if the socket takes it)
                        let _ = tls.write_tls(&mut p.sock);
                        if !p.shaken {
                            inc(&S.failed);
                        }
                        return Step::Close(None);
                    }
                }
                Err(e) if e.kind() == ErrorKind::WouldBlock => return Step::More,
                Err(e) if e.kind() == ErrorKind::Interrupted => continue,
                Err(_) => return Step::Close(None),
            }
            if tls.is_handshaking() {
                continue;
            }
            if !p.shaken {
                p.shaken = true;
                inc(&S.done);
                S.hs_us.fetch_add(p.born.elapsed().as_micros() as u64, Ordering::Relaxed);
            }
            // the request's head, under its limits before any parsing (M1): the request line's length, then the
            // whole head's, then what is held for connections not handed over
            loop {
                match tls.reader().read(&mut buf) {
                    Ok(0) => return Step::Close(None),
                    Ok(n) => {
                        let from = p.head.len().saturating_sub(3);
                        // (H-2: the buffer grows in small steps and is counted by what it has reserved, so the pool's
                        // count is the memory really held; nothing is reserved before the first byte)
                        let had = p.head.capacity();
                        if p.head.len() + n > had {
                            p.head.reserve_exact((p.head.len() + n).div_ceil(HEAD_STEP) * HEAD_STEP - p.head.len());
                        }
                        p.head.extend_from_slice(&buf[..n]);
                        let grew = p.head.capacity() - had;
                        self.bytes += grew;
                        let mine = self.bytes_ip.entry(p.net.clone()).or_insert(0);
                        *mine += grew;
                        if p.line.is_none() {
                            p.line = p.head[from.saturating_sub(0)..].windows(2).position(|w| w == b"\r\n").map(|i| from + i);
                        }
                        let line = p.line.unwrap_or(p.head.len());
                        let end = p.head[from..].windows(4).position(|w| w == b"\r\n\r\n").map(|i| from + i);
                        let upto = end.map_or(p.head.len(), |e| e);
                        if line > lim.line_max || upto.saturating_sub(line) > HEADERS_MAX + 2 || upto > lim.head_max || *mine > lim.bytes_ip {
                            return Step::Close(Some(Refuse::Large));
                        }
                        // (the pool past its limit: room is made for this one or it is refused, make_room)
                        if self.bytes > lim.bytes {
                            return Step::Pool;
                        }
                        if end.is_some() {
                            let sni = tls.server_name().unwrap_or("").to_string();
                            if let Some(s) = Self::whole(&p.head, &sni, gate_hook::cfg_of(&self.gate, &self.cfg, p.gate), from) {
                                return s;
                            }
                        }
                    }
                    Err(e) if e.kind() == ErrorKind::WouldBlock => break,
                    Err(_) => return Step::Close(None),
                }
            }
        }
    }
    fn take(&mut self, id: usize) -> Option<Pend> {
        let mut p = self.pend[id].take()?;
        let _ = self.poll.registry().deregister(&mut p.sock);
        self.free.push(id);
        self.guard.release(&p.ip);
        let net = p.net.clone();
        self.count(&net, p.tls.is_some(), false);
        self.bytes = self.bytes.saturating_sub(p.head.capacity());
        if let Some(b) = self.bytes_ip.get_mut(&p.net) {
            *b = b.saturating_sub(p.head.capacity());
            if *b == 0 {
                self.bytes_ip.remove(&p.net);
            }
        }
        Some(p)
    }
    fn close(&mut self, id: usize, why: Option<Refuse>) {
        let Some(mut p) = self.take(id) else { return };
        if let (Some(r), Some(tls)) = (why, p.tls.as_mut()) {
            inc(r.count());
            if p.shaken {
                // (R4: the status line with no body and TLS's goodbye, then the socket lingers (`Linger`) until both are
                // out, its write side shut and what the client still sends read away, so a refused page reads its
                // status instead of a reset; never waited for on this thread)
                let _ = tls.writer().write_all(format!("HTTP/1.1 {}\r\nconnection: close\r\ncontent-length: 0\r\n\r\n", r.status()).as_bytes());
                tls.send_close_notify();
                if let Some(tls) = p.tls.take() {
                    linger_add(&mut self.linger, p.sock, tls, Instant::now());
                }
            }
        }
    }
    /// `/healthz` on this port (L5): a fixed answer from this thread, so a stranger learns only that it is up
    fn health(&mut self, id: usize) {
        let Some(mut p) = self.take(id) else { return };
        inc(&S.health);
        if let Some(tls) = p.tls.as_mut() {
            // (H-2: while players are being turned away here this answer says so, as the room's own /healthz does)
            let body: &[u8] = if refusing_now() {
                b"HTTP/1.1 503 Service Unavailable\r\ncontent-type: application/json\r\ncache-control: no-store\r\nconnection: close\r\ncontent-length: 12\r\n\r\n{\"ok\":false}"
            } else {
                b"HTTP/1.1 200 OK\r\ncontent-type: application/json\r\ncache-control: no-store\r\nconnection: close\r\ncontent-length: 11\r\n\r\n{\"ok\":true}"
            };
            let _ = tls.writer().write_all(body);
            tls.send_close_notify();
            let _ = tls.write_tls(&mut p.sock);
        }
    }
    fn hand(&mut self, id: usize) {
        let Some(mut p) = self.take(id) else { return };
        let Some(tls) = p.tls else { return };
        p.meter.net = self.cfg.guard_on.then(|| p.net.clone());
        let h = Handed { sock: p.sock, tls, meter: p.meter, head: own_head(&p.head), peer: p.ip };
        // (the room's thread takes them as it turns; if it has not for a whole queue of them, this one is dropped)
        match self.tx.try_send(h) {
            Ok(()) => {
                inc(&S.handed);
                if let Some(w) = &self.waker {
                    let _ = w.wake();
                }
            }
            Err(_) => {
                inc(&S.busy);
                self.turned_away("", Instant::now());
            }
        }
    }
}

// ---------------------------------------------------------------------------------------------------------------
// On the room's thread: a handed socket's reads and writes (net.rs)
// ---------------------------------------------------------------------------------------------------------------

pub struct Meter {
    hdr: [u8; 5],
    have: u8,
    left: usize,
    /// (the length the record now being read said it has)
    len: usize,
    quiet: Option<Bucket>,
    recs: Option<Bucket>,
    bytes: Option<Bucket>,
    sec: Option<Instant>,
    sec_recs: u32,
    sec_bytes: u64,
    owe: (f64, f64, f64),
    own: Option<[Bucket; 2]>,
    /// the socket's network as the listener counts it; None when the per-address limits are off (TB_HOST_GUARD=0)
    pub net: Option<String>,
    /// (bytes read from the socket and not yet given to rustls: only when one read held more than rustls keeps)
    hold: Vec<u8>,
    /// (a count closed it: every later read is the same error, read and counted no more)
    dead: bool,
    lean: bool,
    short: bool,
    /// (the records read since `begin`: net.rs charges a TLS socket's wakes by them, so records written faster than
    /// the loop turns do not pass as one wake)
    pub turn_recs: u32,
    /// (the most records one turn opens, 0 for no limit: a socket out of the poll, guard.rs READ_SLOW_RECORDS. The
    /// rest of what was read waits in `hold`, and what it sends after that in the kernel, so TCP holds it back)
    cap: u32,
    pub legacy: bool,
}
impl Default for Meter {
    fn default() -> Meter {
        Meter { hdr: [0; 5], have: 0, left: 0, len: 0, quiet: None, recs: None, bytes: None, sec: None, sec_recs: 0, sec_bytes: 0, owe: (0.0, 0.0, 0.0), own: None, net: Some(String::new()), hold: Vec::new(), dead: false, lean: false, short: false, turn_recs: 0, cap: 0, legacy: !crate::guard::read_limits_on() }
    }
}
struct Shared {
    nets: HashMap<String, [Bucket; 3]>,
    all: Option<[Bucket; 3]>,
    swept: Option<Instant>,
}
thread_local! {
    static SHARED: std::cell::RefCell<Shared> = std::cell::RefCell::new(Shared { nets: HashMap::new(), all: None, swept: None });
}
fn three(r: (f64, f64), b: (f64, f64), q: (f64, f64), now: Instant) -> [Bucket; 3] {
    [Bucket::new(r.0, r.1, now), Bucket::new(b.0, b.1, now), Bucket::new(q.0, q.1, now)]
}
/// takes (records, bytes, quiet) from one set of shared buckets: which ran short, if any
fn take3(b: &mut [Bucket; 3], owe: (f64, f64, f64), now: Instant) -> (bool, bool) {
    let mut short = false;
    for (k, n) in [owe.0, owe.1].into_iter().enumerate() {
        if n > 0.0 && !b[k].take_n(n, now) {
            short = true;
        }
    }
    (short, owe.2 > 0.0 && !b[2].take_n(owe.2, now))
}
impl Meter {
    /// the start of one turn's reads of the socket (net.rs pull): `lean` when a short read may be taken as the
    /// socket's last for now (not when its other side has closed: then every read goes on to the end); `cap`: the
    /// most records this turn opens (0: no limit)
    pub fn begin(&mut self, lean: bool, cap: u32) {
        self.cap = cap;
        self.lean = lean;
        self.short = false;
        self.turn_recs = 0;
    }
    pub fn cut(&self) -> bool {
        self.cap > 0 && (self.turn_recs >= self.cap || !self.hold.is_empty())
    }
    /// how many of `b`'s first bytes belong to the record the stream is in, and whether that record ends with them
    fn step(&mut self, b: &[u8]) -> (usize, bool) {
        if self.left == 0 {
            let k = (5 - self.have as usize).min(b.len());
            self.hdr[self.have as usize..self.have as usize + k].copy_from_slice(&b[..k]);
            self.have += k as u8;
            if self.have < 5 {
                return (k, false);
            }
            self.have = 0;
            self.left = u16::from_be_bytes([self.hdr[3], self.hdr[4]]) as usize;
            self.len = self.left;
            return (k, self.left == 0);
        }
        let k = self.left.min(b.len());
        self.left -= k;
        (k, self.left == 0)
    }
    /// bytes read from the socket on the listener's thread: only where the records end is kept
    fn track(&mut self, mut b: &[u8]) {
        while !b.is_empty() {
            let (k, _) = self.step(b);
            b = &b[k..];
        }
    }
    /// one whole record of `wire` bytes (header included) went into rustls: `quiet` when it held nothing for the room.
    /// Err: past one of the socket's own counts, which one
    fn record(&mut self, quiet: bool, wire: usize, now: Instant) -> Result<(), &'static AtomicU64> {
        if self.sec.map_or(true, |s| now.saturating_duration_since(s) >= Duration::from_secs(1)) {
            self.sec = Some(now);
            self.sec_recs = 0;
            self.sec_bytes = 0;
        }
        self.sec_recs += 1;
        self.sec_bytes += wire as u64;
        self.turn_recs = self.turn_recs.saturating_add(1);
        S.peak_recs.fetch_max(self.sec_recs as u64, Ordering::Relaxed);
        S.peak_bytes.fetch_max(self.sec_bytes, Ordering::Relaxed);
        if self.legacy {
            self.owe.0 += 1.0;
            self.owe.1 += wire as f64;
        } else {
            let own = self.own.get_or_insert_with(|| [Bucket::new(OWN_RECORDS.0, OWN_RECORDS.1, now), Bucket::new(OWN_BYTES.0, OWN_BYTES.1, now)]);
            if !own[0].take(now) {
                self.owe.0 += 1.0;
            }
            if !own[1].take_n(wire as f64, now) {
                self.owe.1 += wire as f64;
            }
        }
        if !self.recs.get_or_insert_with(|| Bucket::new(RECORDS_BURST, RECORDS_PER_SEC, now)).take(now) {
            return Err(&S.capped);
        }
        if !self.bytes.get_or_insert_with(|| Bucket::new(BYTES_BURST, BYTES_PER_SEC, now)).take_n(wire as f64, now) {
            return Err(&S.bytes_capped);
        }
        if quiet {
            inc(&S.quiet);
            self.owe.2 += 1.0;
            if !self.quiet.get_or_insert_with(|| Bucket::new(QUIET_BURST, QUIET_PER_SEC, now)).take(now) {
                return Err(&S.capped);
            }
        }
        Ok(())
    }
    fn settle(&mut self, now: Instant) -> Result<(), &'static AtomicU64> {
        let owe = std::mem::take(&mut self.owe);
        if owe == (0.0, 0.0, 0.0) {
            return Ok(());
        }
        let page = self.legacy && self.sec_recs <= REAL_RECORDS && self.sec_bytes <= REAL_BYTES;
        SHARED.with(|sh| {
            let sh = &mut *sh.borrow_mut();
            let (short, quiet) = take3(sh.all.get_or_insert_with(|| three(ALL_RECORDS, ALL_BYTES, ALL_QUIET, now)), owe, now);
            if quiet || (short && !page) {
                return Err(&S.all_capped);
            }
            let Some(net) = self.net.as_ref() else { return Ok(()) };
            if sh.swept.map_or(true, |t| now.saturating_duration_since(t) >= Duration::from_secs(10)) || sh.nets.len() >= SHARED_MAX {
                // (a network whose budgets are full again has nothing to remember)
                sh.swept = Some(now);
                sh.nets.retain(|_, b| b[0].level(now) < b[0].burst || b[1].level(now) < b[1].burst || b[2].level(now) < b[2].burst);
                if sh.nets.len() >= SHARED_MAX {
                    sh.nets.clear();
                }
            }
            let b = sh.nets.entry(net.clone()).or_insert_with(|| three(NET_RECORDS, NET_BYTES, NET_QUIET, now));
            let (short, quiet) = take3(b, owe, now);
            if quiet || (short && !page) {
                return Err(&S.net_capped);
            }
            Ok(())
        })
    }
    /// bytes from the socket into rustls, a record at a time
    fn feed(&mut self, t: &mut ServerConnection, b: &[u8]) -> std::io::Result<()> {
        if self.dead {
            return Err(std::io::Error::new(ErrorKind::InvalidData, "tls work"));
        }
        let r = self.feed_records(t, b);
        let s = self.settle(Instant::now());
        self.dead = r.is_err() || s.is_err();
        match (r, s) {
            (Err(e), _) => Err(e),
            (Ok(()), Err(c)) => {
                inc(c);
                Err(std::io::Error::new(ErrorKind::InvalidData, "tls work"))
            }
            (Ok(()), Ok(())) => Ok(()),
        }
    }
    fn feed_records(&mut self, t: &mut ServerConnection, mut b: &[u8]) -> std::io::Result<()> {
        let bad = |w: &'static str| std::io::Error::new(ErrorKind::InvalidData, w);
        let mut avail = 0usize;
        while !b.is_empty() {
            if avail > 8192 || (self.cap > 0 && self.turn_recs >= self.cap) {
                self.hold.extend_from_slice(b);
                return Ok(());
            }
            let (k, end) = self.step(b);
            let (mut part, rest) = b.split_at(k);
            b = rest;
            // (rustls looks at what it has after every piece, so a header it will not take ends the socket at once)
            let mut got = avail;
            let mut bye = false;
            while !part.is_empty() {
                if t.read_tls(&mut part)? == 0 {
                    return Err(bad("tls"));
                }
                let io = t.process_new_packets().map_err(|_| bad("tls"))?;
                got = io.plaintext_bytes_to_read();
                bye = io.peer_has_closed();
            }
            if end {
                let held = got.saturating_sub(avail);
                let quiet = got <= avail;
                avail = got;
                let pad = self.len.saturating_sub(held + 17);
                if pad > PAD_FREE.max(PAD_TIMES * held) {
                    inc(&S.padded);
                    return Err(bad("tls work"));
                }
                if let Err(c) = self.record(quiet, 5 + self.len, Instant::now()) {
                    inc(c);
                    return Err(bad("tls work"));
                }
                if quiet && bye && !self.legacy {
                    self.owe.2 = (self.owe.2 - 1.0).max(0.0);
                }
            }
        }
        Ok(())
    }
}
/// the listener's thread's reads of a connection's socket: the bytes as they are, their record ends kept
struct Tracked<'a>(&'a mut TcpStream, &'a mut Meter);
impl Read for Tracked<'_> {
    fn read(&mut self, buf: &mut [u8]) -> std::io::Result<usize> {
        let n = self.0.read(buf)?;
        self.1.track(&buf[..n]);
        Ok(n)
    }
}

/// What the page sent, out of TLS, as a socket's read: Ok(0) at its end (TLS's goodbye, or the socket's), WouldBlock
/// when there is nothing yet. An error also when the socket did more TLS work than a page does (`Meter`): the room
/// closes it, as for any read error.
pub fn read(t: &mut ServerConnection, m: &mut Meter, sock: &mut TcpStream, buf: &mut [u8]) -> std::io::Result<usize> {
    loop {
        let tp = tb_room::sendprof::t(tb_room::sendprof::TLS_PLAIN);
        let r = t.reader().read(buf);
        drop(tp);
        match r {
            Ok(n) => return Ok(n),
            Err(e) if e.kind() == ErrorKind::WouldBlock => {}
            Err(e) if e.kind() == ErrorKind::UnexpectedEof => return Ok(0),
            Err(e) => return Err(e),
        }
        // (this turn's records are opened: the rest at the socket's next turn)
        if m.cap > 0 && m.turn_recs >= m.cap {
            return Err(ErrorKind::WouldBlock.into());
        }
        let mut chunk = [0u8; 4096];
        let n = if m.hold.is_empty() {
            if m.lean && m.short {
                m.short = false;
                return Err(ErrorKind::WouldBlock.into());
            }
            let sr = tb_room::sendprof::t(tb_room::sendprof::SOCK_READ);
            let r = sock.read(&mut chunk);
            drop(sr);
            match r {
                Ok(0) => return Ok(0),
                Ok(n) => {
                    m.short = n < chunk.len();
                    n
                }
                Err(e) => return Err(e),
            }
        } else {
            let n = m.hold.len().min(chunk.len());
            chunk[..n].copy_from_slice(&m.hold[..n]);
            m.hold.drain(..n);
            n
        };
        let _f = tb_room::sendprof::t(tb_room::sendprof::TLS_FEED);
        m.feed(t, &chunk[..n])?;
    }
}

pub fn records_only(mut b: &[u8]) -> bool {
    while !b.is_empty() {
        if b.len() < 5 || !(0x14..=0x17).contains(&b[0]) || b[1] != 3 || b[2] != 3 {
            return false;
        }
        let n = 5 + u16::from_be_bytes([b[3], b[4]]) as usize;
        if n > 5 + 16384 + 256 || b.len() < n {
            return false;
        }
        b = &b[n..];
    }
    true
}

pub fn seal(t: &mut ServerConnection, out: &mut Vec<u8>, enc: &mut usize) -> bool {
    if *enc > out.len() {
        inc(&S.bad_out);
        return false;
    }
    let e = *enc;
    if e < out.len() {
        if t.writer().write_all(&out[e..]).is_err() {
            return false;
        }
        out.truncate(e);
    }
    while t.wants_write() {
        if t.write_tls(out).is_err() {
            return false;
        }
    }
    if !records_only(&out[e..]) {
        inc(&S.bad_out);
        out.truncate(e);
        return false;
    }
    *enc = out.len();
    true
}

/// a handed connection as the room keeps it: nothing of the room's output is held back inside TLS (net.rs's own
/// buffer and its 1 MB limit stay the one place output waits)
pub fn adopt(t: &mut ServerConnection) {
    t.set_buffer_limit(None);
}

// (tls-gate: the 443 gate's side of the listener)
#[path = "gate_hook.rs"]
mod gate_hook;

