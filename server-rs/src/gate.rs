//! tls-gate: one public port (443) for every room process of a server, with TLS still ended in each room process.
//!
//! `tb-rooms gate` is a process of its own. It accepts on 443, looks at the TLS ClientHello with MSG_PEEK (the bytes
//! stay in the kernel), takes the server name (SNI) with the small parser below, and passes the connected socket's
//! descriptor (SCM_RIGHTS over a unix socket) to the room process registered for that name. It then closes its own
//! copy and never sees the connection again: no byte is read, copied or written by the gate, before or after. The
//! room process reads the hello itself and runs its usual handshake, Origin check, budgets, ticket and join
//! (gametls.rs through gate_hook.rs); the peer address there is the client's own (getpeername on the descriptor).
//!
//! Names: `p<port>.<server>` is the room process on that port; the bare `<server>` is the lowest-port process that is
//! not draining. The gate holds no key and no certificate. What it trusts: nothing from the network (the parser is
//! total and bounded); on the unix socket only its own user (file mode 0600 and the peer's uid).
//!
//! The room's side is `Client`: it connects to the gate, says `reg <port> <draining 0|1>` (again when draining
//! changes, and after a gate restart), and takes descriptors. The gate forgets a process when its connection closes.
//!
//! Settings (the gate): TB_TLS_GATE (the unix socket's path), TB_TLS_HOSTS (the server's names, as the rooms have
//! them), TB_GATE_LISTEN (default `0.0.0.0:443,[::]:443`), TB_GUARD_EXEMPT (networks let past the per-network cap, as
//! in guard.rs). The room: TB_TLS_GATE, and TB_TLS_GATE_PORT when the gate's public port is not 443 (a test).

use mio::net::{TcpListener, TcpStream, UnixListener, UnixStream};
use mio::{Events, Interest, Poll, Registry, Token};
use std::collections::{HashMap, HashSet, VecDeque};
use std::io::{ErrorKind, Read, Write};
use std::net::SocketAddr;
use std::os::fd::{AsRawFd, FromRawFd, RawFd};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};

pub const FEAT: &str = crate::feats::TLS_GATE;
/// the most bytes of a connection the gate ever looks at: a ClientHello and its record headers
pub const HELLO_MAX: usize = 30000;
/// how long a connection may take to send a whole hello
pub const HELLO_WAIT: Duration = Duration::from_secs(3);
/// connections waiting for their hello: in all, per network (an IPv4 address, an IPv6 /N), per IPv6 /48
pub const WAIT_MAX: usize = 3000;
pub const NET_MAX: u32 = 100;
pub const WIDE_MAX: u32 = 300;
/// with the queue full, the oldest waiting connection goes for a new one once it has waited this long (a browser's
/// hello follows its connect within a round trip; a connection that sends nothing is the one that should lose)
pub const EVICT_AGE: Duration = Duration::from_millis(300);
const CTL_MAX: usize = 64;
pub const GATE_RCVBUF: i32 = 32 * 1024;
pub const GATE_SNDBUF: i32 = 64 * 1024;
/// the gate's own memory (RLIMIT_DATA: its heap and private mappings, not socket buffers): 2,000 waiting slots, the
/// 16 KB look buffer and the control connections are well under 2 MB; past this an allocation fails, the process
/// ends and its unit starts it again
pub const HEAP_MAX: u64 = 100000000;
const CTL_LINE: usize = 64;
const CTL_SILENT: Duration = Duration::from_secs(10);

// ---------------------------------------------------------------------------------------------------------------
// The hello parser: total (every input ends in one of four answers), bounded (never past HELLO_MAX), no indexing
// that can fail. It decides only where a socket goes: the room process checks the name again in its own handshake.
// ---------------------------------------------------------------------------------------------------------------

#[derive(Debug, PartialEq, Eq, Clone)]
pub enum Hello {
    /// not whole yet: wait for more bytes (the caller gives up at HELLO_MAX bytes or the deadline)
    More,
    /// not a TLS ClientHello as a browser writes one
    Bad,
    /// a whole hello with no server name
    NoSni,
    /// the server name, lower case
    Name(String),
}

struct Rd<'a>(&'a [u8]);
impl<'a> Rd<'a> {
    fn take(&mut self, n: usize) -> Option<&'a [u8]> {
        if self.0.len() < n {
            return None;
        }
        let (a, b) = self.0.split_at(n);
        self.0 = b;
        Some(a)
    }
    fn u8(&mut self) -> Option<usize> {
        self.take(1).and_then(|b| b.first()).map(|b| *b as usize)
    }
    fn u16(&mut self) -> Option<usize> {
        let b = self.take(2)?;
        Some((*b.first()? as usize) << 8 | *b.get(1)? as usize)
    }
    fn vec8(&mut self) -> Option<&'a [u8]> {
        let n = self.u8()?;
        self.take(n)
    }
    fn vec16(&mut self) -> Option<&'a [u8]> {
        let n = self.u16()?;
        self.take(n)
    }
}

/// a DNS host name as a certificate can name it: 1 to 253 bytes, labels of 1 to 63 letters, digits and hyphens, no
/// empty label, no trailing dot; lower-cased
fn host_name(b: &[u8]) -> Option<String> {
    if b.is_empty() || b.len() > 253 {
        return None;
    }
    let mut out = String::with_capacity(b.len());
    let mut label = 0;
    for &c in b {
        match c {
            b'.' => {
                if label == 0 {
                    return None;
                }
                label = 0;
                out.push('.');
            }
            b'a'..=b'z' | b'A'..=b'Z' | b'0'..=b'9' | b'-' => {
                label += 1;
                if label > 63 {
                    return None;
                }
                out.push(c.to_ascii_lowercase() as char);
            }
            _ => return None,
        }
    }
    (label > 0).then_some(out)
}

/// the body of a ClientHello (after the 4-byte handshake header), whole
fn hello_body(body: &[u8]) -> Hello {
    // (a length that runs past its container is malformed: the body is whole, so there is nothing more to wait for)
    hello_inner(&mut Rd(body)).unwrap_or(Hello::Bad)
}
fn hello_inner(r: &mut Rd) -> Option<Hello> {
    {
        r.take(2)?; // legacy_version
        r.take(32)?; // random
        if r.vec8()?.len() > 32 {
            return Some(Hello::Bad); // session id
        }
        let suites = r.vec16()?;
        if suites.len() < 2 || suites.len() % 2 != 0 {
            return Some(Hello::Bad);
        }
        if r.vec8()?.is_empty() {
            return Some(Hello::Bad); // compression methods
        }
        if r.0.is_empty() {
            return Some(Hello::NoSni); // no extensions at all (an old TLS 1.2 client)
        }
        let mut exts = Rd(r.vec16()?);
        if !r.0.is_empty() {
            return Some(Hello::Bad); // bytes after the extensions
        }
        let mut name: Option<String> = None;
        let mut seen = false;
        while !exts.0.is_empty() {
            let typ = exts.u16()?;
            let data = exts.vec16()?;
            if typ != 0 {
                continue;
            }
            if seen {
                return Some(Hello::Bad); // two server_name extensions
            }
            seen = true;
            let mut d = Rd(data);
            let mut list = Rd(d.vec16()?);
            if !d.0.is_empty() {
                return Some(Hello::Bad);
            }
            // (RFC 6066: one name per type and host_name (0) is the only type: so exactly one entry, of type 0)
            let kind = list.u8()?;
            let host = list.vec16()?;
            if kind != 0 || !list.0.is_empty() {
                return Some(Hello::Bad);
            }
            match host_name(host) {
                Some(n) => name = Some(n),
                None => return Some(Hello::Bad),
            }
        }
        Some(name.map_or(Hello::NoSni, Hello::Name))
    }
}

/// The first bytes of a connection, as peeked: the server name of its TLS ClientHello. The hello may be split over
/// several handshake records (type 22 only; any other record type before the hello is whole is refused) and over any
/// number of TCP segments (`More` until it is whole).
pub fn sni(wire: &[u8]) -> Hello {
    let mut hs: Vec<u8> = Vec::new();
    let mut rest = wire;
    let mut need: Option<usize> = None;
    loop {
        if let Some(n) = need {
            if hs.len() >= n {
                break;
            }
        }
        // (the first byte of a record says at once that this is not TLS: plain HTTP is closed without the wait)
        match rest.first().copied() {
            Some(22) | None => {}
            Some(_) => return Hello::Bad,
        }
        let Some(head) = rest.get(..5) else { return Hello::More };
        let (major, minor) = (head.get(1).copied().unwrap_or(0), head.get(2).copied().unwrap_or(255));
        let len = (head.get(3).copied().unwrap_or(0) as usize) << 8 | head.get(4).copied().unwrap_or(0) as usize;
        if major != 3 || minor > 4 || len == 0 || len > 16384 {
            return Hello::Bad;
        }
        let payload = rest.get(5..).unwrap_or(&[]);
        let have = payload.len().min(len);
        hs.extend_from_slice(payload.get(..have).unwrap_or(&[]));
        if hs.first().map_or(false, |t| *t != 1) {
            return Hello::Bad; // not a ClientHello
        }
        if need.is_none() {
            if let Some(h) = hs.get(..4) {
                let n = (h.get(1).copied().unwrap_or(0) as usize) << 16 | (h.get(2).copied().unwrap_or(0) as usize) << 8 | h.get(3).copied().unwrap_or(0) as usize;
                if n > HELLO_MAX {
                    return Hello::Bad;
                }
                need = Some(4 + n);
            }
        }
        if have < len {
            // (the record is not whole yet: nothing is decided on part of a record, so the bytes-after rule below
            // always sees the hello's whole record)
            return Hello::More;
        }
        rest = payload.get(len..).unwrap_or(&[]);
    }
    let Some(n) = need else { return Hello::More };
    // (handshake bytes after the hello in its own record: no client sends them)
    if hs.len() != n {
        return Hello::Bad;
    }
    hello_body(hs.get(4..n).unwrap_or(&[]))
}

/// where a name goes
#[derive(Debug, PartialEq, Eq, Clone, Copy)]
pub enum Dest {
    /// `p<port>.<server>`: that process, draining or not (the page was sent there by name)
    Port(u16),
    /// the bare `<server>`: the lowest-port process that is not draining
    Any,
}
pub fn dest(name: &str, hosts: &[String]) -> Option<Dest> {
    for h in hosts {
        if name == h {
            return Some(Dest::Any);
        }
        let p = name.strip_suffix(h.as_str()).and_then(|x| x.strip_suffix('.')).and_then(|x| x.strip_prefix('p'));
        if let Some(p) = p {
            // (digits only, no sign, no leading zero: one spelling per process)
            if !p.is_empty() && p.len() <= 5 && !p.starts_with('0') && p.bytes().all(|b| b.is_ascii_digit()) {
                return p.parse::<u16>().ok().filter(|p| *p != 0).map(Dest::Port);
            }
        }
    }
    None
}

/// A draining process's way to its sibling for a join that came through the gate (its Host has no port, or the
/// gate's): `wss://p<sib>.<server>[:<gate port>]<path>`. None for any other Host (the high TLS port's own form).
pub fn sibling_url(host: &str, gate_port: u16, port: u16, sib: u16, path: &str) -> Option<String> {
    let h = host.trim().to_ascii_lowercase();
    let name = match h.rsplit_once(':') {
        Some((n, p)) if p == gate_port.to_string() => n,
        Some(_) => return None,
        None => h.as_str(),
    };
    if name.is_empty() || host_name(name.as_bytes()).is_none() {
        return None;
    }
    let server = name.strip_prefix(&format!("p{port}.")).unwrap_or(name);
    Some(if gate_port == 443 { format!("wss://p{sib}.{server}{path}") } else { format!("wss://p{sib}.{server}:{gate_port}{path}") })
}

// ---------------------------------------------------------------------------------------------------------------
// Descriptor passing and the few system calls std does not have
// ---------------------------------------------------------------------------------------------------------------

fn os_err() -> std::io::Error {
    std::io::Error::last_os_error()
}

/// one byte and, with it, one descriptor (never waits: a full queue is the caller's to count)
fn send_fd(ctl: RawFd, fd: RawFd) -> std::io::Result<()> {
    let mut byte = [b'F'];
    let mut iov = libc::iovec { iov_base: byte.as_mut_ptr() as *mut libc::c_void, iov_len: 1 };
    let mut cbuf = [0u64; 8];
    let mut msg: libc::msghdr = unsafe { std::mem::zeroed() };
    msg.msg_iov = &mut iov;
    msg.msg_iovlen = 1;
    msg.msg_control = cbuf.as_mut_ptr() as *mut libc::c_void;
    msg.msg_controllen = unsafe { libc::CMSG_SPACE(4) } as _;
    #[cfg(target_os = "linux")]
    let flags = libc::MSG_DONTWAIT | libc::MSG_NOSIGNAL;
    #[cfg(not(target_os = "linux"))]
    let flags = libc::MSG_DONTWAIT;
    unsafe {
        let c = libc::CMSG_FIRSTHDR(&msg);
        if c.is_null() {
            return Err(std::io::Error::from(ErrorKind::Other));
        }
        (*c).cmsg_level = libc::SOL_SOCKET;
        (*c).cmsg_type = libc::SCM_RIGHTS;
        (*c).cmsg_len = libc::CMSG_LEN(4) as _;
        std::ptr::write_unaligned(libc::CMSG_DATA(c) as *mut i32, fd);
        match libc::sendmsg(ctl, &msg, flags) {
            1 => Ok(()),
            n if n < 0 => Err(os_err()),
            _ => Err(std::io::Error::from(ErrorKind::WriteZero)),
        }
    }
}

/// one byte and the descriptor that came with it, if one did. Ok(None): the other side closed. A message with more
/// than one descriptor, or one cut short, is an error and every descriptor in it is closed here.
fn recv_fd(ctl: RawFd) -> std::io::Result<Option<(u8, Option<RawFd>)>> {
    let mut byte = [0u8; 1];
    let mut iov = libc::iovec { iov_base: byte.as_mut_ptr() as *mut libc::c_void, iov_len: 1 };
    let mut cbuf = [0u64; 8];
    let mut msg: libc::msghdr = unsafe { std::mem::zeroed() };
    msg.msg_iov = &mut iov;
    msg.msg_iovlen = 1;
    msg.msg_control = cbuf.as_mut_ptr() as *mut libc::c_void;
    msg.msg_controllen = unsafe { libc::CMSG_SPACE(4) } as _;
    #[cfg(target_os = "linux")]
    let flags = libc::MSG_DONTWAIT | libc::MSG_CMSG_CLOEXEC;
    #[cfg(not(target_os = "linux"))]
    let flags = libc::MSG_DONTWAIT;
    let n = unsafe { libc::recvmsg(ctl, &mut msg, flags) };
    if n < 0 {
        return Err(os_err());
    }
    let mut fds: Vec<RawFd> = vec![];
    unsafe {
        let mut c = libc::CMSG_FIRSTHDR(&msg);
        while !c.is_null() {
            if (*c).cmsg_level == libc::SOL_SOCKET && (*c).cmsg_type == libc::SCM_RIGHTS {
                let bytes = ((*c).cmsg_len as usize).saturating_sub(libc::CMSG_LEN(0) as usize);
                for i in 0..bytes / 4 {
                    fds.push(std::ptr::read_unaligned((libc::CMSG_DATA(c) as *const i32).add(i)));
                }
            }
            c = libc::CMSG_NXTHDR(&msg, c);
        }
    }
    let cut = msg.msg_flags & libc::MSG_CTRUNC != 0;
    if n == 0 || cut || fds.len() > 1 {
        for fd in &fds {
            unsafe { libc::close(*fd) };
        }
        return if n == 0 && !cut && fds.is_empty() { Ok(None) } else { Err(std::io::Error::from(ErrorKind::InvalidData)) };
    }
    #[cfg(not(target_os = "linux"))]
    for fd in &fds {
        unsafe { libc::fcntl(*fd, libc::F_SETFD, libc::FD_CLOEXEC) };
    }
    Ok(Some((byte[0], fds.first().copied())))
}

/// the user on the other end of a unix socket
fn peer_uid(fd: RawFd) -> Option<u32> {
    #[cfg(target_os = "linux")]
    {
        let mut c: libc::ucred = unsafe { std::mem::zeroed() };
        let mut l = std::mem::size_of::<libc::ucred>() as libc::socklen_t;
        let r = unsafe { libc::getsockopt(fd, libc::SOL_SOCKET, libc::SO_PEERCRED, &mut c as *mut _ as *mut libc::c_void, &mut l) };
        (r == 0).then_some(c.uid)
    }
    #[cfg(not(target_os = "linux"))]
    {
        let (mut u, mut g) = (0, 0);
        (unsafe { libc::getpeereid(fd, &mut u, &mut g) } == 0).then_some(u)
    }
}
/// a stream socket (TCP, with an internet peer address: the caller's check), not a datagram one
fn is_stream(fd: RawFd) -> bool {
    let (mut v, mut l) = (0 as libc::c_int, std::mem::size_of::<libc::c_int>() as libc::socklen_t);
    unsafe { libc::getsockopt(fd, libc::SOL_SOCKET, libc::SO_TYPE, &mut v as *mut _ as *mut libc::c_void, &mut l) == 0 && v == libc::SOCK_STREAM }
}
fn own_uid() -> u32 {
    unsafe { libc::geteuid() }
}

fn set_flags(fd: RawFd) {
    unsafe {
        libc::fcntl(fd, libc::F_SETFD, libc::FD_CLOEXEC);
        let fl = libc::fcntl(fd, libc::F_GETFL);
        libc::fcntl(fd, libc::F_SETFL, fl | libc::O_NONBLOCK);
    }
}

/// a listening TCP socket; an IPv6 one takes IPv6 only, so the IPv4 one can hold the same port beside it
fn listen_on(addr: SocketAddr, rcvbuf: i32, sndbuf: i32) -> std::io::Result<TcpListener> {
    unsafe {
        let fd = libc::socket(if addr.is_ipv6() { libc::AF_INET6 } else { libc::AF_INET }, libc::SOCK_STREAM, 0);
        if fd < 0 {
            return Err(os_err());
        }
        set_flags(fd);
        let one: libc::c_int = 1;
        let sz = std::mem::size_of::<libc::c_int>() as libc::socklen_t;
        libc::setsockopt(fd, libc::SOL_SOCKET, libc::SO_REUSEADDR, &one as *const _ as *const libc::c_void, sz);
        // (before listen: accepted sockets inherit them, and the window offered in the handshake already fits)
        for (name, v) in [(libc::SO_RCVBUF, rcvbuf), (libc::SO_SNDBUF, sndbuf)] {
            if v > 0 && libc::setsockopt(fd, libc::SOL_SOCKET, name, &v as *const _ as *const libc::c_void, sz) != 0 {
                let e = os_err();
                libc::close(fd);
                return Err(e);
            }
        }
        let r = match addr {
            SocketAddr::V4(a) => {
                let mut s: libc::sockaddr_in = std::mem::zeroed();
                s.sin_family = libc::AF_INET as _;
                s.sin_port = a.port().to_be();
                s.sin_addr = libc::in_addr { s_addr: u32::from_ne_bytes(a.ip().octets()) };
                libc::bind(fd, &s as *const _ as *const libc::sockaddr, std::mem::size_of::<libc::sockaddr_in>() as libc::socklen_t)
            }
            SocketAddr::V6(a) => {
                libc::setsockopt(fd, libc::IPPROTO_IPV6, libc::IPV6_V6ONLY, &one as *const _ as *const libc::c_void, sz);
                let mut s: libc::sockaddr_in6 = std::mem::zeroed();
                s.sin6_family = libc::AF_INET6 as _;
                s.sin6_port = a.port().to_be();
                s.sin6_addr.s6_addr = a.ip().octets();
                s.sin6_scope_id = a.scope_id();
                libc::bind(fd, &s as *const _ as *const libc::sockaddr, std::mem::size_of::<libc::sockaddr_in6>() as libc::socklen_t)
            }
        };
        if r != 0 || libc::listen(fd, 1024) != 0 {
            let e = os_err();
            libc::close(fd);
            return Err(e);
        }
        Ok(TcpListener::from_std(std::net::TcpListener::from_raw_fd(fd)))
    }
}

/// a connect to a unix socket that never waits (a gate that is not accepting must not hold the caller's thread)
fn unix_connect(path: &str) -> std::io::Result<UnixStream> {
    unsafe {
        let mut s: libc::sockaddr_un = std::mem::zeroed();
        let b = path.as_bytes();
        if b.is_empty() || b.len() >= s.sun_path.len() || b.contains(&0) {
            return Err(std::io::Error::from(ErrorKind::InvalidInput));
        }
        let fd = libc::socket(libc::AF_UNIX, libc::SOCK_STREAM, 0);
        if fd < 0 {
            return Err(os_err());
        }
        set_flags(fd);
        s.sun_family = libc::AF_UNIX as _;
        for (i, c) in b.iter().enumerate() {
            s.sun_path[i] = *c as _;
        }
        if libc::connect(fd, &s as *const _ as *const libc::sockaddr, std::mem::size_of::<libc::sockaddr_un>() as libc::socklen_t) != 0 {
            let e = os_err();
            libc::close(fd);
            return Err(e);
        }
        Ok(UnixStream::from_std(std::os::unix::net::UnixStream::from_raw_fd(fd)))
    }
}

/// this process's CPU time so far, ms (user and system)
pub fn cpu_ms() -> f64 {
    let mut u: libc::rusage = unsafe { std::mem::zeroed() };
    unsafe { libc::getrusage(libc::RUSAGE_SELF, &mut u) };
    (u.ru_utime.tv_sec as f64 + u.ru_stime.tv_sec as f64) * 1000.0 + (u.ru_utime.tv_usec as f64 + u.ru_stime.tv_usec as f64) / 1000.0
}

/// after the listeners are bound nothing needs a capability: every set emptied, and none can come back
fn drop_caps() {
    #[cfg(target_os = "linux")]
    unsafe {
        #[repr(C)]
        struct H {
            version: u32,
            pid: i32,
        }
        #[repr(C)]
        struct D {
            effective: u32,
            permitted: u32,
            inheritable: u32,
        }
        libc::prctl(libc::PR_SET_NO_NEW_PRIVS, 1, 0, 0, 0);
        libc::prctl(libc::PR_CAP_AMBIENT, libc::PR_CAP_AMBIENT_CLEAR_ALL, 0, 0, 0);
        let h = H { version: 0x2008_0522, pid: 0 };
        let d = [D { effective: 0, permitted: 0, inheritable: 0 }, D { effective: 0, permitted: 0, inheritable: 0 }];
        if libc::syscall(libc::SYS_capset, &h as *const H, d.as_ptr()) != 0 {
            warn_line!("gate: its capabilities could not be dropped ({}); it goes on with what its unit gave it", os_err().kind());
        }
    }
}

/// the soft limit of open files raised to the hard one; what it is then
fn raise_nofile() -> u64 {
    let mut r: libc::rlimit = unsafe { std::mem::zeroed() };
    unsafe {
        if libc::getrlimit(libc::RLIMIT_NOFILE, &mut r) != 0 {
            return 1024;
        }
        if r.rlim_cur < r.rlim_max {
            r.rlim_cur = r.rlim_max;
            libc::setrlimit(libc::RLIMIT_NOFILE, &r);
            libc::getrlimit(libc::RLIMIT_NOFILE, &mut r);
        }
    }
    r.rlim_cur as u64
}

fn ip_of(a: SocketAddr) -> String {
    match a.ip() {
        std::net::IpAddr::V6(v) => v.to_ipv4_mapped().map_or(v.to_string(), |a| a.to_string()),
        a => a.to_string(),
    }
}
/// an IPv6 network's /48 (as gametls.rs wide_of)
fn wide_of(net: &str) -> Option<String> {
    net.contains(':').then(|| net.split(':').take(3).collect::<Vec<_>>().join(":"))
}

/// TB_GUARD_EXEMPT as the gate reads it: the room's own rule (guard.rs `exempt_list`), so the same addresses are
/// held to the limits on 443 as on the room's own ports
pub fn exempt_of(raw: &str) -> HashSet<String> {
    crate::guard::exempt_list(raw).0
}

// ---------------------------------------------------------------------------------------------------------------
// The gate
// ---------------------------------------------------------------------------------------------------------------

/// what the gate did, for its stats file, the rooms' /healthz and the tests. Every accepted connection ends in
/// exactly one of `handed`, one refusal count, or is still `waiting`: accepted = handed + refused + waiting.
#[derive(Default)]
pub struct GStats {
    pub accepted: AtomicU64,
    pub handed: AtomicU64,
    pub waiting: AtomicU64,
    /// looks at a connection's first bytes (recv with MSG_PEEK): the gate's only reads of a player's connection
    pub peeks: AtomicU64,
    /// the most bytes any one look saw
    pub peek_max: AtomicU64,
    /// times the loop woke with something to do
    pub wakes: AtomicU64,
    pub evicted: AtomicU64,
    pub r_nosni: AtomicU64,
    pub r_unknown: AtomicU64,
    pub r_bad: AtomicU64,
    pub r_slow: AtomicU64,
    pub r_full: AtomicU64,
    pub r_net: AtomicU64,
    /// the name is this server's and no process is registered for it (or none that is not draining)
    pub r_nodest: AtomicU64,
    /// the process's queue of passed sockets is full (it is not taking them)
    pub r_backlog: AtomicU64,
    /// the client closed or reset before its hello was whole
    pub r_gone: AtomicU64,
    /// connections to the unix socket turned away (another user, too many, a line that is not a registration)
    pub ctl_refused: AtomicU64,
}
impl GStats {
    #[cfg(test)]
    pub fn refused(&self) -> u64 {
        [&self.r_nosni, &self.r_unknown, &self.r_bad, &self.r_slow, &self.r_full, &self.r_net, &self.r_nodest, &self.r_backlog, &self.r_gone].iter().map(|a| a.load(Ordering::Relaxed)).sum()
    }
}
fn inc(a: &AtomicU64) {
    a.fetch_add(1, Ordering::Relaxed);
}

#[derive(Clone, Debug)]
pub struct GateCfg {
    pub listen: Vec<SocketAddr>,
    pub sock: String,
    pub hosts: Vec<String>,
    pub exempt: HashSet<String>,
    pub stats_file: Option<String>,
    pub wait_max: usize,
    pub net_max: u32,
    pub wide_max: u32,
    pub hello: Duration,
    /// the only user whose processes may register (the gate's own)
    pub uid: u32,
    /// SO_RCVBUF and SO_SNDBUF of every accepted socket (0: the kernel's own, autotuned to megabytes: a control only)
    pub rcvbuf: i32,
    pub sndbuf: i32,
}
impl GateCfg {
    pub fn from_env(get: impl Fn(&str) -> Option<String>) -> Result<GateCfg, String> {
        let set = |k: &str| get(k).map(|v| v.trim().to_string()).filter(|v| !v.is_empty());
        let sock = set("TB_TLS_GATE").ok_or("TB_TLS_GATE (the unix socket's path) is not set")?;
        let hosts: Vec<String> = set("TB_TLS_HOSTS").map(|v| v.split(',').map(|s| s.trim().to_ascii_lowercase()).filter(|s| !s.is_empty()).collect()).unwrap_or_default();
        if hosts.is_empty() || hosts.iter().any(|h| host_name(h.as_bytes()).is_none()) {
            return Err("TB_TLS_HOSTS must name the server's own host names".into());
        }
        let mut listen = vec![];
        for a in set("TB_GATE_LISTEN").unwrap_or_else(|| "0.0.0.0:443,[::]:443".into()).split(',') {
            listen.push(a.trim().parse::<SocketAddr>().map_err(|_| "TB_GATE_LISTEN is not a list of address:port".to_string())?);
        }
        // (a number of bytes from 16 KB to 4 MB, or 0 for the kernel's own in a measurement's control; else the default)
        let buf = |k: &str, d: i32| set(k).and_then(|v| v.parse::<i32>().ok()).filter(|v| *v == 0 || (16_384..=4 << 20).contains(v)).unwrap_or(d);
        if listen.is_empty() || listen.len() > 8 {
            return Err("TB_GATE_LISTEN names 1 to 8 addresses".into());
        }
        Ok(GateCfg { listen, stats_file: Some(format!("{sock}.stats")), sock, hosts, exempt: exempt_of(&set("TB_GUARD_EXEMPT").unwrap_or_default()), wait_max: WAIT_MAX, net_max: NET_MAX, wide_max: WIDE_MAX, hello: HELLO_WAIT, uid: own_uid(), rcvbuf: buf("TB_GATE_RCVBUF", GATE_RCVBUF), sndbuf: buf("TB_GATE_SNDBUF", GATE_SNDBUF) })
    }
}

struct Ctl {
    sock: UnixStream,
    buf: Vec<u8>,
    port: Option<u16>,
    draining: bool,
    handed: u64,
    born: Instant,
}
struct Wait {
    sock: TcpStream,
    net: String,
    wide: Option<String>,
    serial: u64,
}

const UNIX: Token = Token(8);
const CTL0: usize = 16;
const WAIT0: usize = CTL0 + CTL_MAX;

pub struct Gate {
    cfg: GateCfg,
    poll: Poll,
    listeners: Vec<TcpListener>,
    /// where the listeners are bound (a test asks for port 0)
    pub addrs: Vec<SocketAddr>,
    unix: UnixListener,
    ctls: Vec<Option<Ctl>>,
    waits: Vec<Option<Wait>>,
    free: Vec<usize>,
    /// (slot, serial, born) in arrival order: the deadline is the same for all, so the oldest is always in front
    age: VecDeque<(usize, u64, Instant)>,
    nets: HashMap<String, u32>,
    wides: HashMap<String, u32>,
    serial: u64,
    pub stats: Arc<GStats>,
    buf: Vec<u8>,
    t0: Instant,
    wrote: String,
}

impl Gate {
    /// binds the public listeners first (a second gate fails there and leaves the first one's unix socket alone),
    /// then the unix socket: a stale file removed, mode 0600
    pub fn open(mut cfg: GateCfg) -> std::io::Result<Gate> {
        let poll = Poll::new()?;
        let (mut listeners, mut addrs) = (vec![], vec![]);
        for (i, a) in cfg.listen.iter().enumerate() {
            let mut l = listen_on(*a, cfg.rcvbuf, cfg.sndbuf)?;
            poll.registry().register(&mut l, Token(i), Interest::READABLE)?;
            addrs.push(l.local_addr()?);
            listeners.push(l);
        }
        // (room for every waiting connection, the control connections and the files of its own)
        let room = raise_nofile().saturating_sub(128) as usize;
        if room < cfg.wait_max {
            warn_line!("gate: the open files limit leaves room for {room} waiting connections, not {}", cfg.wait_max);
            cfg.wait_max = room.max(16);
        }
        let _ = std::fs::remove_file(&cfg.sock);
        let old = unsafe { libc::umask(0o177) };
        let unix = UnixListener::bind(&cfg.sock);
        unsafe { libc::umask(old) };
        let mut unix = unix?;
        {
            use std::os::unix::fs::PermissionsExt;
            std::fs::set_permissions(&cfg.sock, std::fs::Permissions::from_mode(0o600))?;
        }
        poll.registry().register(&mut unix, UNIX, Interest::READABLE)?;
        Ok(Gate { cfg, poll, listeners, addrs, unix, ctls: vec![], waits: vec![], free: vec![], age: VecDeque::new(), nets: HashMap::new(), wides: HashMap::new(), serial: 0, stats: Arc::new(GStats::default()), buf: vec![0u8; HELLO_MAX], t0: Instant::now(), wrote: String::new() })
    }

    pub fn run(&mut self, stop: &AtomicBool) {
        let mut events = Events::with_capacity(1024);
        let mut again: Vec<usize> = vec![];
        let mut wrote_at = Instant::now() - Duration::from_secs(2);
        while !stop.load(Ordering::Relaxed) {
            let now = Instant::now();
            // the wait: to the oldest connection's deadline, never long (the stats file, `stop`)
            let mut wait = Duration::from_millis(500);
            if let Some((_, _, born)) = self.age.front() {
                wait = wait.min((*born + self.cfg.hello).saturating_duration_since(now) + Duration::from_millis(1));
            }
            if !again.is_empty() {
                wait = Duration::from_millis(5);
            }
            if let Err(e) = self.poll.poll(&mut events, Some(wait)) {
                if e.kind() != ErrorKind::Interrupted {
                    warn_line!("gate: stopped ({})", e.kind());
                    return;
                }
            }
            if !events.is_empty() {
                inc(&self.stats.wakes);
            }
            for li in std::mem::take(&mut again) {
                if self.accept(li) {
                    again.push(li);
                }
            }
            for ev in events.iter() {
                let t = ev.token().0;
                if t < self.listeners.len() {
                    if self.accept(t) && !again.contains(&t) {
                        again.push(t);
                    }
                } else if ev.token() == UNIX {
                    self.ctl_accept();
                } else if t >= WAIT0 {
                    self.step(t - WAIT0);
                } else if t >= CTL0 {
                    self.ctl_read(t - CTL0);
                }
            }
            // the deadline: no whole hello in time
            let now = Instant::now();
            while let Some(&(id, serial, born)) = self.age.front() {
                let live = self.waits.get(id).and_then(|w| w.as_ref()).map_or(false, |w| w.serial == serial);
                if live && now.saturating_duration_since(born) <= self.cfg.hello {
                    break;
                }
                self.age.pop_front();
                if live {
                    let s = self.stats.clone();
                    self.end(id, &s.r_slow);
                }
            }
            if wrote_at.elapsed() >= Duration::from_secs(1) {
                wrote_at = Instant::now();
                self.write_stats();
                // (a connection to the unix socket that has not registered within CTL_SILENT holds a place no longer)
                for ci in 0..self.ctls.len() {
                    if self.ctls[ci].as_ref().map_or(false, |c| c.port.is_none() && c.born.elapsed() >= CTL_SILENT) {
                        inc(&self.stats.ctl_refused);
                        self.ctl_drop(ci);
                    }
                }
            }
        }
    }

    /// every connection waiting on listener `li`; true when it should be tried again without an event
    fn accept(&mut self, li: usize) -> bool {
        loop {
            let Some(l) = self.listeners.get(li) else { return false };
            match l.accept() {
                Ok((sock, addr)) => self.admit(sock, addr),
                Err(e) if e.kind() == ErrorKind::WouldBlock => return false,
                Err(e) if e.kind() == ErrorKind::Interrupted || e.kind() == ErrorKind::ConnectionAborted => continue,
                // (out of descriptors or memory: nothing was accepted; tried again in a moment, never in a spin)
                Err(_) => return true,
            }
        }
    }

    /// a new connection: a waiting place, or closed at once (dropping `sock` closes it; nothing is ever written)
    fn admit(&mut self, mut sock: TcpStream, addr: SocketAddr) {
        let s = self.stats.clone();
        inc(&s.accepted);
        // (nobody to pass it to: not held)
        if !self.ctls.iter().flatten().any(|c| c.port.is_some()) {
            return inc(&s.r_nodest);
        }
        let net = crate::guard::network_of(&ip_of(addr));
        let wide = wide_of(&net);
        let exempt = self.cfg.exempt.contains(&net);
        if !exempt {
            let held = self.nets.get(&net).copied().unwrap_or(0);
            let held_wide = wide.as_ref().and_then(|w| self.wides.get(w)).copied().unwrap_or(0);
            if held >= self.cfg.net_max || held_wide >= self.cfg.wide_max {
                return inc(&s.r_net);
            }
        }
        let now = Instant::now();
        if s.waiting.load(Ordering::Relaxed) as usize >= self.cfg.wait_max {
            // full: the oldest goes if it has had its round trip, else the newcomer is refused
            let mut made = false;
            while let Some(&(id, serial, born)) = self.age.front() {
                let live = self.waits.get(id).and_then(|w| w.as_ref()).map_or(false, |w| w.serial == serial);
                if !live {
                    self.age.pop_front();
                    continue;
                }
                if now.saturating_duration_since(born) >= EVICT_AGE.min(self.cfg.hello) {
                    self.age.pop_front();
                    inc(&s.evicted);
                    self.end(id, &s.r_slow);
                    made = true;
                }
                break;
            }
            if !made {
                return inc(&s.r_full);
            }
        }
        let id = self.free.pop().unwrap_or_else(|| {
            self.waits.push(None);
            self.waits.len() - 1
        });
        if self.poll.registry().register(&mut sock, Token(WAIT0 + id), Interest::READABLE).is_err() {
            self.free.push(id);
            return inc(&s.r_gone);
        }
        *self.nets.entry(net.clone()).or_insert(0) += 1;
        if let Some(w) = &wide {
            *self.wides.entry(w.clone()).or_insert(0) += 1;
        }
        s.waiting.fetch_add(1, Ordering::Relaxed);
        self.serial += 1;
        self.age.push_back((id, self.serial, now));
        self.waits[id] = Some(Wait { sock, net, wide, serial: self.serial });
    }

    /// a waiting connection leaves the gate's books: out of the poll (the registration belongs to the open socket,
    /// not to this process's descriptor: left in, a passed socket would keep waking the gate), its counts down
    fn take(&mut self, id: usize) -> Option<Wait> {
        let mut w = self.waits.get_mut(id)?.take()?;
        let _ = self.poll.registry().deregister(&mut w.sock);
        self.free.push(id);
        let down = |m: &mut HashMap<String, u32>, k: &str| {
            if let Some(n) = m.get_mut(k) {
                *n = n.saturating_sub(1);
                if *n == 0 {
                    m.remove(k);
                }
            }
        };
        down(&mut self.nets, &w.net);
        if let Some(wd) = &w.wide {
            down(&mut self.wides, wd);
        }
        let _ = self.stats.waiting.fetch_update(Ordering::Relaxed, Ordering::Relaxed, |v| Some(v.saturating_sub(1)));
        Some(w)
    }
    /// closed, counted once under `why`
    fn end(&mut self, id: usize, why: &AtomicU64) {
        if let Some(w) = self.take(id) {
            // (counted, then closed: whoever sees the close can already read the count)
            inc(why);
            drop(w);
        }
    }

    /// new bytes on a waiting connection: looked at, never taken
    fn step(&mut self, id: usize) {
        let s = self.stats.clone();
        let Some(fd) = self.waits.get(id).and_then(|w| w.as_ref()).map(|w| w.sock.as_raw_fd()) else { return };
        let n = unsafe { libc::recv(fd, self.buf.as_mut_ptr() as *mut libc::c_void, HELLO_MAX, libc::MSG_PEEK | libc::MSG_DONTWAIT) };
        inc(&s.peeks);
        if n < 0 {
            let e = os_err();
            if e.kind() == ErrorKind::WouldBlock || e.kind() == ErrorKind::Interrupted {
                return;
            }
            return self.end(id, &s.r_gone);
        }
        if n == 0 {
            return self.end(id, &s.r_gone);
        }
        let n = (n as usize).min(HELLO_MAX);
        s.peek_max.fetch_max(n as u64, Ordering::Relaxed);
        match sni(self.buf.get(..n).unwrap_or(&[])) {
            Hello::More if n >= HELLO_MAX => self.end(id, &s.r_bad),
            Hello::More => {}
            Hello::Bad => self.end(id, &s.r_bad),
            Hello::NoSni => self.end(id, &s.r_nosni),
            Hello::Name(name) => self.hand(id, &name),
        }
    }

    /// the process a name is for
    fn route(&self, name: &str) -> Result<usize, bool> {
        let Some(d) = dest(name, &self.cfg.hosts) else { return Err(false) };
        let mut best: Option<(u16, usize)> = None;
        for (i, c) in self.ctls.iter().enumerate() {
            let Some(c) = c else { continue };
            let Some(p) = c.port else { continue };
            let fits = match d {
                Dest::Port(want) => p == want,
                Dest::Any => !c.draining,
            };
            if fits && best.map_or(true, |b| p < b.0) {
                best = Some((p, i));
            }
        }
        best.map(|b| b.1).ok_or(true)
    }

    fn hand(&mut self, id: usize, name: &str) {
        let s = self.stats.clone();
        let ci = match self.route(name) {
            Ok(ci) => ci,
            Err(ours) => return self.end(id, if ours { &s.r_nodest } else { &s.r_unknown }),
        };
        let Some(w) = self.take(id) else { return };
        let Some(ctl) = self.ctls.get_mut(ci).and_then(|c| c.as_mut()) else { return inc(&s.r_nodest) };
        match send_fd(ctl.sock.as_raw_fd(), w.sock.as_raw_fd()) {
            Ok(()) => {
                ctl.handed += 1;
                inc(&s.handed);
            }
            Err(e) if e.kind() == ErrorKind::WouldBlock => inc(&s.r_backlog),
            Err(_) => {
                inc(&s.r_nodest);
                self.ctl_drop(ci);
            }
        }
        // (the gate's copy closed, passed or not)
        drop(w);
    }

    fn ctl_accept(&mut self) {
        loop {
            let mut sock = match self.unix.accept() {
                Ok((s, _)) => s,
                Err(e) if e.kind() == ErrorKind::Interrupted => continue,
                Err(_) => return,
            };
            // only this user's processes (the file's mode says so too; this holds whatever the folder's mode is)
            if peer_uid(sock.as_raw_fd()) != Some(self.cfg.uid) {
                inc(&self.stats.ctl_refused);
                continue;
            }
            let Some(ci) = (0..CTL_MAX).find(|i| self.ctls.get(*i).map_or(true, |c| c.is_none())) else {
                inc(&self.stats.ctl_refused);
                continue;
            };
            if self.poll.registry().register(&mut sock, Token(CTL0 + ci), Interest::READABLE).is_err() {
                continue;
            }
            while self.ctls.len() <= ci {
                self.ctls.push(None);
            }
            self.ctls[ci] = Some(Ctl { sock, buf: vec![], port: None, draining: false, handed: 0, born: Instant::now() });
        }
    }
    fn ctl_drop(&mut self, ci: usize) {
        if let Some(mut c) = self.ctls.get_mut(ci).and_then(|c| c.take()) {
            let _ = self.poll.registry().deregister(&mut c.sock);
            if let Some(p) = c.port {
                say!("gate: the process on {p} is gone ({} sockets passed to it)", c.handed);
            }
        }
    }
    /// a process's lines: `reg <port> <0|1>`; each answered with one byte `R`. Anything else ends the connection.
    fn ctl_read(&mut self, ci: usize) {
        let mut regs: Vec<(u16, bool)> = vec![];
        let mut dead = false;
        {
            let Some(c) = self.ctls.get_mut(ci).and_then(|c| c.as_mut()) else { return };
            let mut b = [0u8; 256];
            loop {
                match c.sock.read(&mut b) {
                    Ok(0) => {
                        dead = true;
                        break;
                    }
                    Ok(n) => c.buf.extend_from_slice(&b[..n]),
                    Err(e) if e.kind() == ErrorKind::WouldBlock => break,
                    Err(e) if e.kind() == ErrorKind::Interrupted => continue,
                    Err(_) => {
                        dead = true;
                        break;
                    }
                }
                if c.buf.len() > 4 * CTL_LINE {
                    break;
                }
            }
            let mut bad = false;
            while let Some(at) = c.buf.iter().position(|x| *x == b'\n') {
                let line: Vec<u8> = c.buf.drain(..=at).collect();
                let text = std::str::from_utf8(&line[..line.len() - 1]).unwrap_or("");
                let mut it = text.split(' ');
                match (it.next(), it.next().and_then(|p| p.parse::<u16>().ok()).filter(|p| *p != 0), it.next(), it.next()) {
                    (Some("reg"), Some(p), Some(d @ ("0" | "1")), None) => regs.push((p, d == "1")),
                    _ => bad = true,
                }
            }
            if bad || c.buf.len() > CTL_LINE {
                // (nothing of a connection that said one wrong thing is taken: no registration, no port from another)
                regs.clear();
                inc(&self.stats.ctl_refused);
                dead = true;
            }
        }
        for (p, d) in regs {
            // (a port has one process: an older connection that said the same port is the one that goes)
            for cj in 0..self.ctls.len() {
                if cj != ci && self.ctls[cj].as_ref().map_or(false, |c| c.port == Some(p)) {
                    self.ctl_drop(cj);
                }
            }
            if let Some(c) = self.ctls.get_mut(ci).and_then(|c| c.as_mut()) {
                if c.port != Some(p) || c.draining != d {
                    say!("gate: process on {p} registered{}", if d { " (draining)" } else { "" });
                }
                c.port = Some(p);
                c.draining = d;
                if c.sock.write(b"R").is_err() {
                    dead = true;
                }
            }
        }
        if dead {
            self.ctl_drop(ci);
        }
    }

    pub fn stats_value(&self) -> serde_json::Value {
        let s = &self.stats;
        let g = |a: &AtomicU64| a.load(Ordering::Relaxed);
        let mut procs: Vec<(u16, bool, u64)> = self.ctls.iter().flatten().filter_map(|c| c.port.map(|p| (p, c.draining, c.handed))).collect();
        procs.sort();
        serde_json::json!({
            "accepted": g(&s.accepted), "handed": g(&s.handed), "waiting": g(&s.waiting), "peeks": g(&s.peeks), "peekMax": g(&s.peek_max),
            "wakes": g(&s.wakes), "evicted": g(&s.evicted), "ctlRefused": g(&s.ctl_refused),
            "refused": { "nosni": g(&s.r_nosni), "unknown": g(&s.r_unknown), "bad": g(&s.r_bad), "slow": g(&s.r_slow), "full": g(&s.r_full), "net": g(&s.r_net), "nodest": g(&s.r_nodest), "backlog": g(&s.r_backlog), "gone": g(&s.r_gone) },
            "procs": procs.iter().map(|(p, d, h)| serde_json::json!({ "port": p, "draining": d, "handed": h })).collect::<Vec<_>>(),
            "exempt": self.cfg.exempt.len(),
        })
    }
    /// the stats file: written again only when a number changed (an idle gate does nothing at all), then with the
    /// CPU time and the uptime of that moment; a new file moved into place, so a reader never sees half of one
    fn write_stats(&mut self) {
        let Some(path) = self.cfg.stats_file.clone() else { return };
        let mut v = self.stats_value();
        let key = v.to_string();
        if key == self.wrote {
            return;
        }
        v["cpuMs"] = cpu_ms().into();
        v["upS"] = self.t0.elapsed().as_secs().into();
        let tmp = format!("{path}.tmp");
        if std::fs::write(&tmp, v.to_string()).and_then(|_| std::fs::rename(&tmp, &path)).is_ok() {
            self.wrote = key;
        }
    }
}

/// `tb-rooms gate`
pub fn main() -> i32 {
    let cfg = match GateCfg::from_env(|k| std::env::var(k).ok()) {
        Ok(c) => c,
        Err(e) => {
            warn_line!("gate: not started: {e}");
            return 2;
        }
    };
    let n = cfg.listen.len();
    let mut gate = match Gate::open(cfg) {
        Ok(g) => g,
        Err(e) => {
            warn_line!("gate: not started: {} ({})", e.kind(), e.raw_os_error().unwrap_or(0));
            return 1;
        }
    };
    // (the listeners are bound: nothing from here needs a capability)
    drop_caps();
    // (its own memory held here, not by a cgroup limit, which would also count every passed connection's buffers)
    unsafe {
        let r = libc::rlimit { rlim_cur: HEAP_MAX as _, rlim_max: HEAP_MAX as _ };
        libc::setrlimit(libc::RLIMIT_DATA, &r);
    }
    say!("gate: listening on {n} addresses, port {}", gate.addrs.first().map_or(0, |a| a.port()));
    gate.run(&AtomicBool::new(false));
    1
}

// ---------------------------------------------------------------------------------------------------------------
// The room's side (driven by the TLS listener's thread: gate_hook.rs)
// ---------------------------------------------------------------------------------------------------------------

static C_ON: AtomicBool = AtomicBool::new(false);
static C_REG: AtomicBool = AtomicBool::new(false);
static C_PORT: AtomicU64 = AtomicU64::new(443);
static C_HANDED: AtomicU64 = AtomicU64::new(0);
static C_BAD: AtomicU64 = AtomicU64::new(0);
static C_CONNECTS: AtomicU64 = AtomicU64::new(0);
static C_WHY: std::sync::Mutex<String> = std::sync::Mutex::new(String::new());
static C_ALL: std::sync::Mutex<String> = std::sync::Mutex::new(String::new());

/// the gate's public port as this process's joins name it (443; TB_TLS_GATE_PORT in a test)
pub fn public_port() -> u16 {
    C_PORT.load(Ordering::Relaxed) as u16
}
/// TB_TLS_GATE is set and this process takes sockets from the gate when it can
pub fn on() -> bool {
    C_ON.load(Ordering::Relaxed)
}
/// registered with the gate now: joins by `p<port>.<server>` on the public port reach this process
pub fn registered() -> bool {
    C_REG.load(Ordering::Relaxed)
}
/// the feat this process says in /healthz now: `FEAT` while registered, else none (never a build's fixed feat:
/// scripts/spray-test.ts reads `f.push(crate::<module>::FEAT.into())` under a cfg in net.rs as always said)
pub fn feat_now() -> Option<&'static str> {
    registered().then_some(FEAT)
}
/// why this process is not registered, for /healthz (said by the hook: no certificate for its name, no gate)
pub fn set_why(why: &str) {
    if let Ok(mut w) = C_WHY.lock() {
        if *w != why {
            *w = why.to_string();
        }
    }
}
/// /healthz `gate`; None while TB_TLS_GATE is not set
pub fn stats_json() -> Option<serde_json::Value> {
    if !on() {
        return None;
    }
    let all = C_ALL.lock().ok().and_then(|s| serde_json::from_str::<serde_json::Value>(&s).ok()).unwrap_or(serde_json::Value::Null);
    let why = C_WHY.lock().map(|w| w.clone()).unwrap_or_default();
    Some(serde_json::json!({ "registered": registered(), "port": public_port(), "handed": C_HANDED.load(Ordering::Relaxed), "bad": C_BAD.load(Ordering::Relaxed), "connects": C_CONNECTS.load(Ordering::Relaxed), "why": why, "all": all }))
}

pub struct Client {
    path: String,
    port: u16,
    sock: Option<UnixStream>,
    next: Instant,
    said: Option<bool>,
    read_at: Instant,
}
impl Client {
    pub fn from_env(port: u16, get: impl Fn(&str) -> Option<String>) -> Option<Client> {
        let path = get("TB_TLS_GATE").map(|v| v.trim().to_string()).filter(|v| !v.is_empty())?;
        if port == 0 {
            return None;
        }
        let public = get("TB_TLS_GATE_PORT").and_then(|v| v.trim().parse::<u16>().ok()).filter(|p| *p != 0).unwrap_or(443);
        C_PORT.store(public as u64, Ordering::Relaxed);
        C_ON.store(true, Ordering::Relaxed);
        Some(Client::new(path, port))
    }
    pub fn new(path: String, port: u16) -> Client {
        let now = Instant::now();
        Client { path, port, sock: None, next: now, said: None, read_at: now }
    }
    pub fn connected(&self) -> bool {
        self.sock.is_some()
    }
    pub fn close(&mut self, reg: &Registry) {
        if let Some(mut s) = self.sock.take() {
            let _ = reg.deregister(&mut s);
        }
        self.said = None;
        C_REG.store(false, Ordering::Relaxed);
        self.next = Instant::now() + Duration::from_millis(500);
    }
    /// each turn of the listener's loop: connected (tried again every half second, so a restarted gate has its
    /// processes back within a second), registered, and the draining state said again when it changed
    pub fn tick(&mut self, reg: &Registry, token: Token, draining: bool, now: Instant) {
        if self.sock.is_none() && now >= self.next {
            self.next = now + Duration::from_millis(500);
            if let Ok(mut s) = unix_connect(&self.path) {
                // (the gate is this user's own process, or nothing is said to it and nothing taken from it)
                if peer_uid(s.as_raw_fd()) == Some(own_uid()) && reg.register(&mut s, token, Interest::READABLE).is_ok() {
                    C_CONNECTS.fetch_add(1, Ordering::Relaxed);
                    self.sock = Some(s);
                    self.said = None;
                }
            }
        }
        if self.said != Some(draining) {
            if let Some(s) = self.sock.as_mut() {
                match s.write(format!("reg {} {}\n", self.port, draining as u8).as_bytes()) {
                    Ok(_) => self.said = Some(draining),
                    Err(e) if e.kind() == ErrorKind::WouldBlock => {}
                    Err(_) => self.close(reg),
                }
            }
        }
        // (the gate's own numbers for /healthz: its small stats file, once a second, on this thread, not the game's)
        if now.saturating_duration_since(self.read_at) >= Duration::from_secs(1) {
            self.read_at = now;
            let text = std::fs::read(format!("{}.stats", self.path)).ok().filter(|b| b.len() <= 8192).and_then(|b| String::from_utf8(b).ok()).unwrap_or_default();
            if let Ok(mut a) = C_ALL.lock() {
                if *a != text {
                    *a = text;
                }
            }
        }
    }
    /// what the gate sent: the sockets, each with its peer's address (the client's own: getpeername). A descriptor
    /// that is not a connected TCP socket is closed and counted.
    pub fn take(&mut self, reg: &Registry) -> Vec<(TcpStream, SocketAddr)> {
        let mut out = vec![];
        loop {
            let Some(fd) = self.sock.as_ref().map(|s| s.as_raw_fd()) else { break };
            match recv_fd(fd) {
                Ok(Some((b'R', None))) => C_REG.store(true, Ordering::Relaxed),
                Ok(Some((b'F', Some(got)))) => {
                    // (owned from here: dropped on any failure below, so closed exactly once)
                    let sock = unsafe { std::net::TcpStream::from_raw_fd(got) };
                    match (sock.peer_addr(), sock.set_nonblocking(true)) {
                        (Ok(addr), Ok(())) if is_stream(got) => {
                            C_HANDED.fetch_add(1, Ordering::Relaxed);
                            out.push((TcpStream::from_std(sock), addr));
                        }
                        _ => {
                            C_BAD.fetch_add(1, Ordering::Relaxed);
                        }
                    }
                }
                Ok(Some((_, fd))) => {
                    if let Some(fd) = fd {
                        unsafe { libc::close(fd) };
                    }
                    C_BAD.fetch_add(1, Ordering::Relaxed);
                    self.close(reg);
                }
                Ok(None) => self.close(reg),
                Err(e) if e.kind() == ErrorKind::WouldBlock => break,
                Err(e) if e.kind() == ErrorKind::Interrupted => continue,
                Err(_) => self.close(reg),
            }
        }
        out
    }
}

#[cfg(test)]
#[path = "gate_tests.rs"]
mod tests;
