use std::collections::{HashMap, HashSet, VecDeque};

/// hostGuard.ts GUARD
pub struct Limits {
    pub per_ip: u32,
    pub burst: f64,
    pub per_sec: f64,
    pub sockets: u32,
}
/// (example values: set your own. One address can be a whole school or a carrier's shared line)
pub const GUARD: Limits = Limits { per_ip: 100, burst: 30.0, per_sec: 10.0, sockets: 3000 };
/// roomHost.ts: a request's headers in N s and at most 1 MB (a signed-in account's ticket carries its looks: tens of KB)
pub const HEADERS_MS: u64 = 30000;
pub const HEADERS_MAX: usize = 3000000;
pub const HEAD_MS: u64 = 10000;
pub const HEADS_PER_IP: u32 = 30;
pub const HEADS_MAX: u32 = 3000;
pub const ACCEPTS_PER_TURN: u32 = 300;
/// a direct local socket (guard_ip: no proxy in between)
pub fn local_peer(ip: &str) -> bool {
    matches!(ip, "127.0.0.1" | "::1" | "::ffff:127.0.0.1")
}
#[derive(Default)]
pub struct Heads {
    by: HashMap<String, u32>,
    pub total: u32,
}
/// why a socket before its headers was not taken
#[derive(Debug, PartialEq)]
pub enum HeadsFull {
    /// its address holds HEADS_PER_IP
    Address,
    /// the process holds HEADS_MAX
    All,
}
impl Heads {
    /// a new socket from `peer`: counted until `done`, else why not
    pub fn open(&mut self, peer: &str) -> Result<(), HeadsFull> {
        let local = local_peer(peer);
        // (this machine's own front, bridge or checks: never refused, counted)
        if local {
            self.total += 1;
            return Ok(());
        }
        let net = network_of(peer);
        if self.by.get(&net).copied().unwrap_or(0) >= HEADS_PER_IP {
            return Err(HeadsFull::Address);
        }
        if self.total >= HEADS_MAX {
            return Err(HeadsFull::All);
        }
        self.total += 1;
        *self.by.entry(net).or_insert(0) += 1;
        Ok(())
    }
    /// its headers ended, or it closed
    pub fn done(&mut self, peer: &str) {
        self.total = self.total.saturating_sub(1);
        if local_peer(peer) {
            return;
        }
        let net = network_of(peer);
        match self.by.get_mut(&net) {
            Some(n) if *n > 1 => *n -= 1,
            Some(_) => {
                self.by.remove(&net);
            }
            None => {}
        }
    }
}
/// host.ts handlers' message budget: at most this many, this many more a second
pub const MSG_BUDGET: f64 = 300.0;
pub const MSG_REFILL: f64 = 100.0;

/// hostGuard.ts REJECT_WHYS: why a join was refused. Every reason net.rs counts is here (net.rs
/// every_reject_reason_is_listed): `minute` keeps only these, so a missing one showed on Ops as a refusal with no reason
pub const REJECT_WHYS: [&str; 15] = ["rate", "ip", "sockets", "path", "ticket", "region", "full", "memory", "draining", "maintenance", "early", "room", "error", "process", "banned"];

pub const EXEMPT_MAX: usize = 30;
/// TB_GUARD_EXEMPT's list, as networks (`network_of`: an IPv4 address, an IPv6 address's /64): comma or space apart.
/// Only a single public host's address is taken: an IPv4-mapped IPv6 address counts as its IPv4 one; left out (and
/// counted) are words, ranges ("/24"), zones, brackets, and every address many clients share or a client can name
/// through a proxy: unspecified, loopback, private, carrier-grade NAT (100.64/10, also tailnets), link-local,
/// multicast, broadcast, IPv4 "this network" (0/8) and reserved (240/4), and in IPv6 the ::/64 (IPv4-compatible and
/// hex-written mapped forms count there), unique-local fc00::/7, link-local fe80::/10, multicast ff00::/8 and NAT64
/// 64:ff9b::/32 (a /64 there stands for every IPv4 host) and Teredo 2001::/32 (a /64 there is a relay's many
/// clients). At most EXEMPT_MAX networks; past that, left out.
/// Returns the networks and how many entries were left out. Empty by default: every address held to the limits
pub fn exempt_list(raw: &str) -> (HashSet<String>, usize) {
    let (mut set, mut left) = (HashSet::new(), 0);
    for e in raw.split(|c: char| c == ',' || c.is_whitespace()).filter(|e| !e.is_empty()) {
        match e.parse::<std::net::IpAddr>().ok().and_then(exempt_host) {
            Some(net) if set.contains(&net) || set.len() < EXEMPT_MAX => {
                set.insert(net);
            }
            _ => left += 1,
        }
    }
    (set, left)
}
/// one TB_GUARD_EXEMPT entry's network, or None when it is not a single public host (`exempt_list`)
fn exempt_host(ip: std::net::IpAddr) -> Option<String> {
    use std::net::IpAddr;
    let ip = match ip {
        IpAddr::V6(v) => v.to_ipv4_mapped().map_or(ip, IpAddr::V4),
        v4 => v4,
    };
    let ok = match ip {
        IpAddr::V4(v) => {
            let o = v.octets();
            !(v.is_unspecified() || v.is_loopback() || v.is_private() || v.is_link_local() || v.is_multicast() || v.is_broadcast() || o[0] == 0 || o[0] >= 240 || (o[0] == 100 && (o[1] & 0xc0) == 64))
        }
        IpAddr::V6(v) => {
            let s = v.segments();
            !(s[..4] == [0, 0, 0, 0] || (s[0] & 0xfe00) == 0xfc00 || (s[0] & 0xffc0) == 0xfe80 || (s[0] & 0xff00) == 0xff00 || (s[0] == 0x64 && s[1] == 0xff9b) || (s[0] == 0x2001 && s[1] == 0))
        }
    };
    ok.then(|| network_of(&ip.to_string())).filter(|n| !n.is_empty())
}
/// a list read once (the first call's `raw`; later calls never read again): `exempt_env`'s cell
fn exempt_once(cell: &'static std::sync::OnceLock<HashSet<String>>, raw: impl FnOnce() -> String) -> &'static HashSet<String> {
    cell.get_or_init(|| {
        let (set, left) = exempt_list(&raw());
        if !set.is_empty() || left > 0 {
            warn_line!("guard: {} networks let past the per-address limits (TB_GUARD_EXEMPT), {} entries left out", set.len(), left);
        }
        set
    })
}
/// the process's own list, read once from TB_GUARD_EXEMPT (net.rs serve reads it at start; the count said once,
/// never the addresses)
fn exempt_env() -> &'static HashSet<String> {
    static EXEMPT: std::sync::OnceLock<HashSet<String>> = std::sync::OnceLock::new();
    exempt_once(&EXEMPT, || std::env::var("TB_GUARD_EXEMPT").unwrap_or_default())
}
/// how many networks TB_GUARD_EXEMPT lets past the per-address limits (/healthz `guardExempt` while not 0)
pub fn exempt_count() -> usize {
    exempt_env().len()
}
pub fn room_guard(on: bool, lim: Limits) -> HostGuard {
    HostGuard::with_exempt(on, lim, exempt_env().clone())
}

/// HostGuard: sockets open per address and in all, and each address's bucket of new ones
pub struct HostGuard {
    on: bool,
    lim: Limits,
    open: HashMap<String, u32>,
    buckets: HashMap<String, (f64, f64)>,
    pub total: u32,
    /// networks never held to per_ip, burst or per_sec (TB_GUARD_EXEMPT); still counted, and still inside `sockets`
    exempt: HashSet<String>,
}
impl HostGuard {
    /// no network exempt (the TLS handshake rate, tests); the room and WebTransport use `room_guard`
    pub fn new(on: bool, lim: Limits) -> HostGuard {
        HostGuard::with_exempt(on, lim, HashSet::new())
    }
    pub fn with_exempt(on: bool, lim: Limits, exempt: HashSet<String>) -> HostGuard {
        HostGuard { on, lim, open: HashMap::new(), buckets: HashMap::new(), total: 0, exempt }
    }
    pub fn admit(&mut self, ip_raw: &str, now: f64) -> Option<&'static str> {
        let net = network_of(ip_raw);
        let ip = net.as_str();
        let local = ip.is_empty();
        if self.on && !local {
            if self.total >= self.lim.sockets {
                return Some("sockets");
            }
            if self.exempt.contains(ip) {
                self.total += 1;
                *self.open.entry(ip.to_string()).or_insert(0) += 1;
                return None;
            }
            let mut b = self.buckets.get(ip).copied().unwrap_or((self.lim.burst, now));
            b.0 = self.lim.burst.min(b.0 + (now - b.1) / 1000.0 * self.lim.per_sec);
            b.1 = now;
            if b.0 < 1.0 {
                self.buckets.insert(ip.to_string(), b);
                return Some("rate");
            }
            if self.open.get(ip).copied().unwrap_or(0) >= self.lim.per_ip {
                return Some("ip");
            }
            b.0 -= 1.0;
            self.buckets.insert(ip.to_string(), b);
        }
        self.total += 1;
        if !local {
            *self.open.entry(ip.to_string()).or_insert(0) += 1;
        }
        if self.buckets.len() > 20_000 {
            self.sweep(now);
        }
        None
    }
    pub fn release(&mut self, ip_raw: &str) {
        let net = network_of(ip_raw);
        let ip = net.as_str();
        self.total = self.total.saturating_sub(1);
        if ip.is_empty() {
            return;
        }
        let n = self.open.get(ip).copied().unwrap_or(1).saturating_sub(1);
        if n > 0 {
            self.open.insert(ip.to_string(), n);
        } else {
            self.open.remove(ip);
        }
    }
    /// full buckets of addresses with nothing open are forgotten
    pub fn sweep(&mut self, now: f64) {
        let (open, lim) = (&self.open, &self.lim);
        self.buckets.retain(|ip, b| open.contains_key(ip) || b.0 + (now - b.1) / 1000.0 * lim.per_sec < lim.burst);
    }
    pub fn open_from(&self, ip: &str) -> u32 {
        self.open.get(&network_of(ip)).copied().unwrap_or(0)
    }
}

/// Rejects: refused joins by reason, the last minute (six 10 s buckets) and since the start
#[derive(Default)]
pub struct Rejects {
    buckets: VecDeque<(f64, HashMap<&'static str, u64>)>,
    pub all: HashMap<&'static str, u64>,
}
impl Rejects {
    pub fn add(&mut self, why: &'static str, now: f64) {
        let t = now - now % 10_000.0;
        if self.buckets.back().map_or(true, |b| b.0 != t) {
            self.buckets.push_back((t, HashMap::new()));
            while self.buckets.front().map_or(false, |b| b.0 <= now - 60_000.0) {
                self.buckets.pop_front();
            }
        }
        *self.buckets.back_mut().unwrap().1.entry(why).or_insert(0) += 1;
        *self.all.entry(why).or_insert(0) += 1;
    }
    /// the last minute's counts by reason (in REJECT_WHYS' order), and their sum
    pub fn minute(&self, now: f64) -> (Vec<(&'static str, u64)>, u64) {
        let mut by: HashMap<&'static str, u64> = HashMap::new();
        let mut n = 0;
        for b in self.buckets.iter().filter(|b| b.0 > now - 60_000.0) {
            for (k, v) in &b.1 {
                *by.entry(k).or_insert(0) += v;
                n += v;
            }
        }
        (REJECT_WHYS.iter().filter_map(|k| by.get(k).map(|v| (*k, *v))).collect(), n)
    }
}

/// host.ts handlers' budget: tokens refilled by the second, one a message; None: over, the socket goes
pub struct Budget {
    tokens: f64,
    at: f64,
}
impl Budget {
    pub fn new(now: f64) -> Budget {
        Budget { tokens: MSG_BUDGET, at: now }
    }
    pub fn spend(&mut self, now: f64) -> bool {
        self.spend_n(now, 1.0)
    }
    /// (a page on a lossy link sends a bundle or an ack every tick, shared/lossyLive.ts: half a token each)
    pub fn spend_n(&mut self, now: f64, cost: f64) -> bool {
        self.tokens = MSG_BUDGET.min(self.tokens + (now - self.at) / 1000.0 * MSG_REFILL);
        self.at = now;
        self.tokens -= cost;
        self.tokens >= 0.0
    }
}

pub const READ_PACE_US: u64 = 3000;
pub const READ_BURST: f64 = 300.0;
pub const READ_PER_SEC: f64 = 100.0;
pub const READ_SLOW_DEBT: f64 = 100.0;
pub const READ_SLOW_TICKS: u64 = 10;
pub const READ_SLOW_RECORDS: u32 = 10;
pub const READ_PARK_MS: f64 = 3000.0;
pub const READ_BYTES_BURST: f64 = 300000.0;
pub const READ_BYTES_PER_SEC: f64 = 100000.0;
pub const READ_OVER_MS: f64 = 30000.0;
pub const READ_RCVBUF: i32 = 64 * 1024;
pub const READ_PRE_BURST: f64 = 10.0;
pub const READ_PRE_DEBT: f64 = 30.0;
static READ_LIMITS_OFF: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);
pub fn set_read_limits(on: bool) {
    READ_LIMITS_OFF.store(!on, std::sync::atomic::Ordering::Relaxed);
}
pub fn read_limits_on() -> bool {
    !READ_LIMITS_OFF.load(std::sync::atomic::Ordering::Relaxed)
}
#[cfg(unix)]
pub fn small_rcvbuf(fd: i32) -> bool {
    set_rcvbuf(fd, READ_RCVBUF)
}
#[cfg(unix)]
fn set_rcvbuf(fd: i32, bytes: i32) -> bool {
    extern "C" {
        fn setsockopt(fd: i32, level: i32, name: i32, val: *const std::ffi::c_void, len: u32) -> i32;
    }
    let (level, name) = if cfg!(target_os = "linux") { (1, 8) } else { (0xffff, 0x1002) };
    unsafe { setsockopt(fd, level, name, &bytes as *const i32 as *const std::ffi::c_void, 4) == 0 }
}
/// a socket's receive buffer as the system keeps it (tests)
#[cfg(all(unix, test))]
pub fn rcvbuf_of(fd: i32) -> i32 {
    extern "C" {
        fn getsockopt(fd: i32, level: i32, name: i32, val: *mut std::ffi::c_void, len: *mut u32) -> i32;
    }
    let (level, name) = if cfg!(target_os = "linux") { (1, 8) } else { (0xffff, 0x1002) };
    let (mut v, mut n): (i32, u32) = (0, 4);
    unsafe { getsockopt(fd, level, name, &mut v as *mut i32 as *mut std::ffi::c_void, &mut n) };
    v
}
/// a socket's read budget (times in ms, as Budget)
pub struct ReadBudget {
    wakes: f64,
    bytes: f64,
    at: f64,
    trial: bool,
    pre: bool,
}
impl ReadBudget {
    pub fn new(now: f64) -> ReadBudget {
        ReadBudget { wakes: READ_BURST, bytes: READ_BYTES_BURST, at: now, trial: false, pre: false }
    }
    pub fn new_pre(now: f64) -> ReadBudget {
        ReadBudget { wakes: READ_PRE_BURST, pre: true, ..ReadBudget::new(now) }
    }
    fn fill(&mut self, now: f64) {
        let dt = ((now - self.at) / 1000.0).max(0.0);
        self.wakes = READ_BURST.min(self.wakes + dt * READ_PER_SEC);
        self.bytes = READ_BYTES_BURST.min(self.bytes + dt * READ_BYTES_PER_SEC);
        self.at = self.at.max(now);
    }
    /// the socket woke the loop: true when it is read now, false when its read waits for the next tick. Every wake
    /// is charged, read or not (down to a whole burst owed), so a socket that keeps on stays on tick reads and one
    /// that stops is back within READ_BURST / READ_PER_SEC seconds
    pub fn wake(&mut self, now: f64) -> bool {
        self.fill(now);
        self.wakes = (self.wakes - 1.0).max(-READ_BURST);
        self.wakes >= 0.0
    }
    /// `n` more wakes' worth taken in one turn (a TLS socket's records past the first)
    pub fn charge(&mut self, n: f64) {
        self.wakes = (self.wakes - n).max(-READ_BURST);
    }
    pub fn slow(&mut self, now: f64) -> bool {
        self.fill(now);
        if self.wakes >= 0.0 {
            self.trial = false;
        }
        self.wakes <= if self.pre { -READ_PRE_DEBT } else if self.trial { 1.0 - READ_BURST } else { -READ_SLOW_DEBT }
    }
    /// whether it owes READ_SLOW_DEBT wakes (trial or not): past its allowance, for READ_OVER_MS
    pub fn owing(&mut self, now: f64) -> bool {
        self.fill(now);
        self.wakes <= -READ_SLOW_DEBT
    }
    /// the socket is taken out of the poll: a whole burst owed (it stays out READ_PARK_MS at least)
    pub fn park(&mut self) {
        self.wakes = -READ_BURST;
    }
    pub fn unpark(&mut self, now: f64) {
        self.fill(now);
        self.wakes = self.wakes.max(-READ_SLOW_DEBT);
        self.trial = true;
    }
    /// whether the socket has bytes left to be read with
    pub fn may_read(&mut self, now: f64) -> bool {
        self.fill(now);
        self.bytes > 0.0
    }
    /// `n` bytes were read from it (one read: the budget may go under by that much, never further)
    pub fn took(&mut self, n: usize) {
        self.bytes -= n as f64;
    }
}

/// shared/network.ts networkOf: an IPv4 address as it is; an IPv6 address by its first four groups (its /64), less a
/// zone (fe80::1%eth0); a mapped IPv4 (::ffff:1.2.3.4) as that IPv4
pub fn network_of(ip: &str) -> String {
    let s = ip.trim_matches(crate::room::voice::js_ws).to_lowercase();
    if s.is_empty() {
        return s;
    }
    let v4 = |x: &str| {
        let parts: Vec<&str> = x.split('.').collect();
        parts.len() == 4 && parts.iter().all(|p| (1..=3).contains(&p.len()) && p.bytes().all(|b| b.is_ascii_digit()))
    };
    if v4(&s) {
        return s;
    }
    if let Some(x) = s.strip_prefix("::ffff:").filter(|x| v4(x)) {
        return x.to_string();
    }
    if !s.contains(':') {
        return s;
    }
    let a = s.split('%').next().unwrap_or("");
    let mut it = a.split("::");
    let head = it.next().unwrap_or("");
    let tail = it.next();
    let h: Vec<&str> = if head.is_empty() { vec![] } else { head.split(':').collect() };
    let groups: Vec<&str> = match tail {
        Some(t) => {
            let t: Vec<&str> = if t.is_empty() { vec![] } else { t.split(':').collect() };
            let zeros = 8usize.saturating_sub(h.len() + t.len());
            h.iter().copied().chain(std::iter::repeat("0").take(zeros)).chain(t).collect()
        }
        None => h,
    };
    // (each group less its leading zeros, one character kept: /^0+(?=.)/)
    let trim = |g: &str| {
        let mut g = g;
        while g.len() > 1 && g.starts_with('0') && !g[1..].starts_with(['\n', '\r', '\u{2028}', '\u{2029}']) {
            g = &g[1..];
        }
        g.to_string()
    };
    groups.iter().take(4).map(|g| trim(g)).collect::<Vec<_>>().join(":")
}

/// roomHost.ts guardIp: the address the guard counts. A direct local socket (no proxy: tests, the box itself) isn't
/// counted (""); behind the proxy (TRUST_PROXY, or a forwarded header) the forwarded address, the first one given
pub fn guard_ip(sock_ip: &str, forwarded: Option<&str>, trust_proxy: bool) -> String {
    let local = matches!(sock_ip, "127.0.0.1" | "::1" | "::ffff:127.0.0.1");
    let proxied = trust_proxy || forwarded.is_some() || !local;
    if !proxied {
        return String::new();
    }
    let fwd = if trust_proxy || local { forwarded.and_then(|f| f.split(',').next()).map(|f| f.trim().to_string()).unwrap_or_default() } else { String::new() };
    if fwd.is_empty() { sock_ip.to_string() } else { fwd }
}

