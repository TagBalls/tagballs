use std::sync::atomic::AtomicU64;
use web_transport_quinn::quinn;

/// counts for /healthz wtStats.io: sendmmsg calls, packets they sent, packets dropped on a full buffer, receive calls
pub static MMSG_CALLS: AtomicU64 = AtomicU64::new(0);
pub static MMSG_PKTS: AtomicU64 = AtomicU64::new(0);
pub static MMSG_DROP: AtomicU64 = AtomicU64::new(0);
pub static RX_CALLS: AtomicU64 = AtomicU64::new(0);

pub fn on() -> bool {
    cfg!(target_os = "linux") && std::env::var("TB_WT_MMSG").as_deref() != Ok("0")
}

pub const RCVBUF: usize = 8 << 20;
pub const SNDBUF: usize = 4 << 20;

/// what the socket asked for and was granted, its inode (its row in /proc/net/udp) and the system's UDP error counts
/// when it was made (/healthz totals.udp gives their growth since)
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct Bufs {
    pub rcv_asked: usize,
    pub snd_asked: usize,
    pub rcv: usize,
    pub snd: usize,
    /// net.core.rmem_max and wmem_max when it was made (0 off Linux)
    pub rcv_max: usize,
    pub snd_max: usize,
    ino: u64,
    base: Option<[u64; 3]>,
}
static BUFS: std::sync::Mutex<Option<Bufs>> = std::sync::Mutex::new(None);

fn env_bytes(k: &str, d: usize) -> usize {
    std::env::var(k).ok().and_then(|v| v.trim().parse().ok()).unwrap_or(d)
}

/// one socket buffer asked for (SO_RCVBUF or SO_SNDBUF) and the size granted read back. Linux takes any size (clamps,
/// doubles); macOS refuses past kern.ipc.maxsockbuf, so a refused ask is halved down to 64 KB, then left at the
/// default; 0 asks nothing
#[cfg(unix)]
fn set_buf(fd: std::os::fd::RawFd, opt: libc::c_int, want: usize) -> usize {
    let len = std::mem::size_of::<libc::c_int>() as libc::socklen_t;
    let mut v = want.min(i32::MAX as usize / 2);
    while v > 0 {
        let n = v as libc::c_int;
        // SAFETY: a live socket's descriptor, an int and its length
        if unsafe { libc::setsockopt(fd, libc::SOL_SOCKET, opt, &n as *const libc::c_int as *const libc::c_void, len) } == 0 || v <= 65536 {
            break;
        }
        v /= 2;
    }
    let mut got: libc::c_int = 0;
    let mut l = len;
    // SAFETY: as above, with room for the int read back
    if unsafe { libc::getsockopt(fd, libc::SOL_SOCKET, opt, &mut got as *mut libc::c_int as *mut libc::c_void, &mut l) } != 0 {
        return 0;
    }
    got.max(0) as usize
}

fn proc_num(path: &str) -> usize {
    std::fs::read_to_string(path).ok().and_then(|s| s.trim().parse().ok()).unwrap_or(0)
}

/// `addr`'s UDP socket with its buffers asked for (0: left as the kernel has them) and read back
#[cfg(unix)]
pub fn bind(addr: std::net::SocketAddr, rcv: usize, snd: usize) -> std::io::Result<(std::net::UdpSocket, Bufs)> {
    use std::os::fd::AsRawFd;
    let sock = std::net::UdpSocket::bind(addr)?;
    let fd = sock.as_raw_fd();
    let (rcv_g, snd_g) = (set_buf(fd, libc::SO_RCVBUF, rcv), set_buf(fd, libc::SO_SNDBUF, snd));
    // SAFETY: fstat of a live descriptor into a zeroed stat
    let mut st: libc::stat = unsafe { std::mem::zeroed() };
    let ino = if unsafe { libc::fstat(fd, &mut st) } == 0 { st.st_ino as u64 } else { 0 };
    let b = Bufs { rcv_asked: rcv, snd_asked: snd, rcv: rcv_g, snd: snd_g, rcv_max: proc_num("/proc/sys/net/core/rmem_max"), snd_max: proc_num("/proc/sys/net/core/wmem_max"), ino, base: snmp_udp() };
    Ok((sock, b))
}

/// this socket's row in /proc/net/udp or udp6 (found by inode): its drops (the kernel's count of packets it threw away
/// for this socket, a full receive buffer above all) and the bytes waiting in it now. None off Linux
fn proc_udp(ino: u64) -> Option<(u64, u64)> {
    if ino == 0 {
        return None;
    }
    for f in ["/proc/net/udp", "/proc/net/udp6"] {
        let Ok(s) = std::fs::read_to_string(f) else { continue };
        for l in s.lines().skip(1) {
            let c: Vec<&str> = l.split_whitespace().collect();
            // (sl local rem st tx_queue:rx_queue tr:tm retrnsmt uid timeout inode ref pointer drops)
            if c.len() >= 13 && c[9].parse::<u64>().ok() == Some(ino) {
                let rxq = c[4].split_once(':').and_then(|(_, r)| u64::from_str_radix(r, 16).ok()).unwrap_or(0);
                return Some((c[12].parse().ok()?, rxq));
            }
        }
    }
    None
}

/// the system's Udp InErrors, RcvbufErrors and SndbufErrors (/proc/net/snmp; every UDP socket of the machine)
fn snmp_udp() -> Option<[u64; 3]> {
    let s = std::fs::read_to_string("/proc/net/snmp").ok()?;
    let mut it = s.lines().filter(|l| l.starts_with("Udp:"));
    let (h, v) = (it.next()?, it.next()?);
    let get = |name: &str| h.split_whitespace().position(|x| x == name).and_then(|i| v.split_whitespace().nth(i)?.parse::<u64>().ok());
    Some([get("InErrors")?, get("RcvbufErrors")?, get("SndbufErrors")?])
}

/// /healthz `totals.udp`: the WebTransport socket's buffers asked for and granted, the kernel's ceilings when it was
/// made, its own drops and bytes waiting now (Linux), and the machine's UDP error counts' growth since it was made.
/// Null until the socket is made. Read only when /healthz asks: two small /proc reads
pub fn udp_json() -> serde_json::Value {
    use serde_json::Value;
    let Some(b) = *crate::panics::lock(&BUFS) else { return Value::Null };
    let (drops, rxq) = proc_udp(b.ino).map_or((Value::Null, Value::Null), |(d, q)| (d.into(), q.into()));
    let now = snmp_udp();
    let d = |i: usize| match (now, b.base) {
        (Some(n), Some(s)) => Value::from(n[i].saturating_sub(s[i])),
        _ => Value::Null,
    };
    serde_json::json!({
        "rcvbuf": b.rcv, "sndbuf": b.snd, "rcvbuf_asked": b.rcv_asked, "sndbuf_asked": b.snd_asked,
        "rmem_max": b.rcv_max, "wmem_max": b.snd_max,
        "drops": drops, "rx_queue": rxq,
        "sys_in_errors": d(0), "sys_rcvbuf_errors": d(1), "sys_sndbuf_errors": d(2),
    })
}

/// what the room wants granted for an ask of `asked` bytes: Linux clamps the ask to net.core.rmem_max / wmem_max and
/// then doubles it (the other half is its bookkeeping), so a full grant reads back as 2 x asked there, and the ask as is
/// elsewhere. 0 asked: the kernel's default, nothing wanted
fn wanted(asked: usize) -> usize {
    if cfg!(target_os = "linux") { asked.saturating_mul(2) } else { asked }
}

/// the start line: what was granted, and whenever that is under what the room wanted (wanted: a ceiling anywhere below
/// the ask, even between half the ask and the ask, srv1205 P3-3), both numbers and what to raise
fn said(b: &Bufs) -> String {
    let (wr, ws) = (wanted(b.rcv_asked), wanted(b.snd_asked));
    let mut short = Vec::new();
    if b.rcv < wr {
        short.push(format!("receive {} of {} wanted", b.rcv, wr));
    }
    if b.snd < ws {
        short.push(format!("send {} of {} wanted", b.snd, ws));
    }
    format!(
        "WebTransport UDP buffers: receive {} bytes (asked {}, rmem_max {}), send {} (asked {}, wmem_max {}){}",
        b.rcv, b.rcv_asked, b.rcv_max, b.snd, b.snd_asked, b.snd_max,
        if short.is_empty() { String::new() } else {
            format!("; less than asked: {}: net.core.rmem_max / wmem_max are below the ask (deploy/rooms/common.sh rooms_udpbuf)", short.join(", "))
        }
    )
}

/// the endpoint on `addr`: the batching socket when on(), else quinn's own; on the runtime's thread. Either way the
/// socket is bound here with its buffers set (bind), said once and kept for /healthz
pub fn endpoint(cfg: quinn::ServerConfig, addr: std::net::SocketAddr) -> std::io::Result<quinn::Endpoint> {
    let (sock, b) = bind(addr, env_bytes("WT_UDP_RCVBUF", RCVBUF), env_bytes("WT_UDP_SNDBUF", SNDBUF))?;
    say!("{}", said(&b));
    *crate::panics::lock(&BUFS) = Some(b);
    #[cfg(target_os = "linux")]
    if on() {
        let sock = linux::BatchSock::new(sock)?;
        return quinn::Endpoint::new_with_abstract_socket(quinn::EndpointConfig::default(), Some(cfg), sock, std::sync::Arc::new(quinn::TokioRuntime));
    }
    // (as quinn's Endpoint::server, on the socket made here)
    quinn::Endpoint::new(quinn::EndpointConfig::default(), Some(cfg), sock, std::sync::Arc::new(quinn::TokioRuntime))
}

#[cfg(target_os = "linux")]
mod linux {
use super::{MMSG_CALLS, MMSG_DROP, MMSG_PKTS, RX_CALLS};
use std::io::{self, IoSliceMut};
use std::net::{IpAddr, SocketAddr};
use std::os::fd::AsRawFd;
use std::pin::Pin;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, Weak};
use std::task::{Context, Poll};
use tokio::io::Interest;
use web_transport_quinn::quinn;
use quinn::udp::{RecvMeta, Transmit, UdpSocketState};

/// packets a sendmmsg(2) call; what more is queued goes in the next call of the same flush
const BATCH: usize = 64;
/// a queue past this many packets is sent at once by the packet that filled it, not left for the flush
const QUEUE_MOST: usize = 1024;
/// a parked queue is tried again when the socket says writable, or after this long at most. That retry calls sendmmsg
/// whatever tokio's readiness says (Via::Force): after an EAGAIN tokio holds the socket unwritable and its try_io
/// returns WouldBlock without a system call until an epoll edge, so a retry through it never reached the kernel and a
/// lost edge stranded the queue (srv1205 P3-5: 4 calls in 5 s of EAGAIN). After ENOBUFS, the only wait (no edge comes)
const DRAIN_WAIT: std::time::Duration = std::time::Duration::from_millis(2);

/// how a send reaches the kernel: Ready through tokio's readiness (try_io), Force whatever it says (a parked queue's
/// retry, DRAIN_WAIT); a forced EAGAIN clears tokio's readiness so the next wait is for a fresh edge
#[derive(Clone, Copy, PartialEq)]
enum Via {
    Ready,
    Force,
}
/// what a parked queue waits for: the socket writable (EAGAIN), or DRAIN_WAIT alone (ENOBUFS: the socket is writable,
/// the kernel was short of memory, so a wait for writable would spin)
#[derive(Clone, Copy, PartialEq)]
enum Wait {
    Writable,
    Timer,
}

/// tests only, on this thread (a current-thread runtime runs the flush there too): every `every`-th sendmmsg attempt
/// fails with `errno` instead of reaching the kernel (0: off); `tries` counts the attempts that got past tokio's
/// readiness (what a shim on sendmmsg would see)
#[cfg(test)]
#[derive(Clone, Copy, Default)]
pub(super) struct Fault {
    pub every: usize,
    pub errno: i32,
    pub tries: usize,
}
#[cfg(test)]
thread_local! { pub(super) static FAULT: std::cell::Cell<Fault> = std::cell::Cell::new(Fault::default()); }
/// room for the control messages of one packet: IP_TOS or IPV6_TCLASS (an int) and IP_PKTINFO or IPV6_PKTINFO
const CTRL: usize = 96;

struct Queued {
    dst: SocketAddr,
    ecn: u8,
    src: Option<IpAddr>,
    at: usize,
    len: usize,
}
#[derive(Default)]
struct Queue {
    bytes: Vec<u8>,
    pkts: Vec<Queued>,
}

pub struct BatchSock {
    io: tokio::net::UdpSocket,
    inner: UdpSocketState,
    q: Mutex<Queue>,
    me: Weak<BatchSock>,
    /// a full send buffer: the queue waits for one task (park) to flush it once the socket is writable
    parked: AtomicBool,
}
impl std::fmt::Debug for BatchSock {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("BatchSock")
    }
}

impl BatchSock {
    /// (on the runtime's thread: tokio's socket registers with its reactor)
    pub fn new(sock: std::net::UdpSocket) -> io::Result<Arc<BatchSock>> {
        let inner = UdpSocketState::new((&sock).into())?;
        sock.set_nonblocking(true)?;
        let io = tokio::net::UdpSocket::from_std(sock)?;
        Ok(Arc::new_cyclic(|me| BatchSock { io, inner, q: Mutex::new(Queue::default()), me: me.clone(), parked: AtomicBool::new(false) }))
    }

    /// one packet by quinn-udp's own send (its EMSGSIZE and EINVAL handling and its error log)
    fn send_one(&self, t: &Transmit, how: Via) -> io::Result<()> {
        self.via(how, || self.inner.send((&self.io).into(), t))
    }

    /// `f` (one system call) through tokio's readiness, or forced: called at once, and an EAGAIN then clears tokio's
    /// readiness (a try_io whose closure says WouldBlock) so a wait for writable waits for a new edge, not a stale one.
    /// (An edge between the call and the clear is lost; DRAIN_WAIT's forced retry covers it)
    fn via<R>(&self, how: Via, f: impl FnOnce() -> io::Result<R>) -> io::Result<R> {
        if how == Via::Ready {
            return self.io.try_io(Interest::WRITABLE, f);
        }
        let r = f();
        if matches!(&r, Err(e) if e.kind() == io::ErrorKind::WouldBlock) {
            let _ = self.io.try_io(Interest::WRITABLE, || Err::<(), _>(io::ErrorKind::WouldBlock.into()));
        }
        r
    }

    /// everything queued, in sendmmsg(2) calls of up to BATCH
    fn flush(&self) {
        self.flush_as(Via::Ready)
    }

    fn flush_as(&self, how: Via) {
        let q = std::mem::take(&mut *crate::panics::lock(&self.q));
        if q.pkts.is_empty() {
            return;
        }
        let mut i = 0;
        while i < q.pkts.len() {
            let n = (q.pkts.len() - i).min(BATCH);
            match self.send_batch(&q, i, n, how) {
                Ok(k) => {
                    MMSG_CALLS.fetch_add(1, Ordering::Relaxed);
                    MMSG_PKTS.fetch_add(k as u64, Ordering::Relaxed);
                    i += k.max(1).min(n);
                }
                Err(e) if e.kind() == io::ErrorKind::WouldBlock => return self.park(q, i, Wait::Writable),
                // (no memory for this call: packets i.. are kept, in order, and tried again DRAIN_WAIT later; srv1205
                // P3-4: they were all dropped, up to QUEUE_MOST of every session)
                Err(e) if e.raw_os_error() == Some(libc::ENOBUFS) => return self.park(q, i, Wait::Timer),
                Err(_) => {
                    // (the first packet of the call was refused: quinn-udp's send decides what that means)
                    let p = &q.pkts[i];
                    let t = Transmit { destination: p.dst, ecn: quinn::udp::EcnCodepoint::from_bits(p.ecn), contents: &q.bytes[p.at..p.at + p.len], segment_size: None, src_ip: p.src };
                    if let Err(e) = self.send_one(&t, how) {
                        if e.kind() == io::ErrorKind::WouldBlock {
                            return self.park(q, i, Wait::Writable);
                        }
                    }
                    i += 1;
                }
            }
        }
        // (the buffers back, so a tick's queue does not allocate again)
        let mut g = crate::panics::lock(&self.q);
        if g.pkts.is_empty() && g.bytes.is_empty() {
            let (mut bytes, mut pkts) = (q.bytes, q.pkts);
            bytes.clear();
            pkts.clear();
            *g = Queue { bytes, pkts };
        }
    }

    /// a full send buffer (EAGAIN) or no memory (ENOBUFS): packets i.. of `q` go back ahead of what was queued since,
    /// in order, at most QUEUE_MOST (the oldest past it dropped and counted), and one task flushes again, forced, once
    /// the socket is writable or DRAIN_WAIT passed (Wait::Writable), or after DRAIN_WAIT (Wait::Timer)
    fn park(&self, q: Queue, i: usize, wait: Wait) {
        let mut g = crate::panics::lock(&self.q);
        let since = std::mem::take(&mut *g);
        let all: Vec<(&Queue, &Queued)> = q.pkts[i..].iter().map(|p| (&q, p)).chain(since.pkts.iter().map(|p| (&since, p))).collect();
        let over = all.len().saturating_sub(QUEUE_MOST);
        MMSG_DROP.fetch_add(over as u64, Ordering::Relaxed);
        let mut nq = Queue::default();
        for (from, p) in &all[over..] {
            let at = nq.bytes.len();
            nq.bytes.extend_from_slice(&from.bytes[p.at..p.at + p.len]);
            nq.pkts.push(Queued { dst: p.dst, ecn: p.ecn, src: p.src, at, len: p.len });
        }
        *g = nq;
        drop(g);
        if self.parked.swap(true, Ordering::AcqRel) {
            return;
        }
        match (tokio::runtime::Handle::try_current(), self.me.upgrade()) {
            (Ok(h), Some(me)) => {
                h.spawn(async move {
                    match wait {
                        Wait::Writable => drop(tokio::time::timeout(DRAIN_WAIT, me.io.writable()).await),
                        Wait::Timer => tokio::time::sleep(DRAIN_WAIT).await,
                    }
                    me.parked.store(false, Ordering::Release);
                    me.flush_as(Via::Force);
                });
            }
            _ => {
                // (no runtime to wait on: what is parked is dropped, counted)
                let n = std::mem::take(&mut *crate::panics::lock(&self.q)).pkts.len();
                MMSG_DROP.fetch_add(n as u64, Ordering::Relaxed);
                self.parked.store(false, Ordering::Release);
            }
        }
    }

    /// packets i..i+n in one sendmmsg(2): how many the kernel took
    fn send_batch(&self, q: &Queue, i: usize, n: usize, how: Via) -> io::Result<usize> {
        // SAFETY: plain C structs, zeroed is a valid value for each
        let mut names: Vec<libc::sockaddr_storage> = vec![unsafe { std::mem::zeroed() }; n];
        let mut iovs: Vec<libc::iovec> = vec![libc::iovec { iov_base: std::ptr::null_mut(), iov_len: 0 }; n];
        let mut ctrls: Vec<[u64; CTRL / 8]> = vec![[0u64; CTRL / 8]; n];
        let mut hdrs: Vec<libc::mmsghdr> = vec![unsafe { std::mem::zeroed() }; n];
        for k in 0..n {
            let p = &q.pkts[i + k];
            iovs[k].iov_base = q.bytes[p.at..].as_ptr() as *mut libc::c_void;
            iovs[k].iov_len = p.len;
            let namelen = put_addr(&mut names[k], p.dst);
            let h = &mut hdrs[k].msg_hdr;
            h.msg_name = &mut names[k] as *mut _ as *mut libc::c_void;
            h.msg_namelen = namelen;
            h.msg_iov = &mut iovs[k];
            h.msg_iovlen = 1;
            h.msg_control = ctrls[k].as_mut_ptr() as *mut libc::c_void;
            h.msg_controllen = CTRL as _;
            let used = put_ctrl(h, p);
            h.msg_controllen = used as _;
            if used == 0 {
                h.msg_control = std::ptr::null_mut();
            }
        }
        let fd = self.io.as_raw_fd();
        self.via(how, || {
            #[cfg(test)]
            {
                let mut f = FAULT.with(|c| c.get());
                f.tries += 1;
                FAULT.with(|c| c.set(f));
                if f.every > 0 && f.tries % f.every == 0 {
                    return Err(io::Error::from_raw_os_error(f.errno));
                }
            }
            // SAFETY: hdrs, names, iovs and ctrls live past the call; n headers
            let r = unsafe { libc::sendmmsg(fd, hdrs.as_mut_ptr(), n as libc::c_uint, 0) };
            if r < 0 { Err(io::Error::last_os_error()) } else { Ok(r as usize) }
        })
    }
}

fn put_addr(s: &mut libc::sockaddr_storage, a: SocketAddr) -> libc::socklen_t {
    match a {
        SocketAddr::V4(v4) => {
            // SAFETY: sockaddr_storage is large enough and aligned for sockaddr_in
            let sin = unsafe { &mut *(s as *mut _ as *mut libc::sockaddr_in) };
            sin.sin_family = libc::AF_INET as libc::sa_family_t;
            sin.sin_port = v4.port().to_be();
            sin.sin_addr = libc::in_addr { s_addr: u32::from_ne_bytes(v4.ip().octets()) };
            std::mem::size_of::<libc::sockaddr_in>() as libc::socklen_t
        }
        SocketAddr::V6(v6) => {
            // SAFETY: as above, for sockaddr_in6
            let sin6 = unsafe { &mut *(s as *mut _ as *mut libc::sockaddr_in6) };
            sin6.sin6_family = libc::AF_INET6 as libc::sa_family_t;
            sin6.sin6_port = v6.port().to_be();
            sin6.sin6_flowinfo = v6.flowinfo();
            sin6.sin6_addr = libc::in6_addr { s6_addr: v6.ip().octets() };
            sin6.sin6_scope_id = v6.scope_id();
            std::mem::size_of::<libc::sockaddr_in6>() as libc::socklen_t
        }
    }
}

/// a packet's control messages as quinn-udp's prepare_msg writes them on Linux: the ECN bits always (IP_TOS for IPv4
/// and IPv4-mapped destinations, else IPV6_TCLASS), the source address when quinn names one; bytes used
fn put_ctrl(h: &mut libc::msghdr, p: &Queued) -> usize {
    let mut used = 0usize;
    let mut push = |level: libc::c_int, ty: libc::c_int, data: &[u8]| {
        // SAFETY: msg_control points at CTRL bytes aligned for cmsghdr, and the message fits in what is left
        unsafe {
            let space = libc::CMSG_SPACE(data.len() as u32) as usize;
            if used + space > CTRL {
                return;
            }
            let c = (h.msg_control as *mut u8).add(used) as *mut libc::cmsghdr;
            (*c).cmsg_level = level;
            (*c).cmsg_type = ty;
            (*c).cmsg_len = libc::CMSG_LEN(data.len() as u32) as _;
            std::ptr::copy_nonoverlapping(data.as_ptr(), libc::CMSG_DATA(c), data.len());
            used += space;
        }
    };
    let v4 = p.dst.is_ipv4() || matches!(p.dst.ip(), IpAddr::V6(a) if a.to_ipv4_mapped().is_some());
    let ecn = p.ecn as libc::c_int;
    if v4 {
        push(libc::IPPROTO_IP, libc::IP_TOS, &ecn.to_ne_bytes());
    } else {
        push(libc::IPPROTO_IPV6, libc::IPV6_TCLASS, &ecn.to_ne_bytes());
    }
    match p.src {
        Some(IpAddr::V4(a)) => {
            let pi = libc::in_pktinfo { ipi_ifindex: 0, ipi_spec_dst: libc::in_addr { s_addr: u32::from_ne_bytes(a.octets()) }, ipi_addr: libc::in_addr { s_addr: 0 } };
            // SAFETY: a plain C struct read as its bytes
            push(libc::IPPROTO_IP, libc::IP_PKTINFO, unsafe { std::slice::from_raw_parts(&pi as *const _ as *const u8, std::mem::size_of::<libc::in_pktinfo>()) });
        }
        Some(IpAddr::V6(a)) => {
            let pi = libc::in6_pktinfo { ipi6_ifindex: 0, ipi6_addr: libc::in6_addr { s6_addr: a.octets() } };
            // SAFETY: as above
            push(libc::IPPROTO_IPV6, libc::IPV6_PKTINFO, unsafe { std::slice::from_raw_parts(&pi as *const _ as *const u8, std::mem::size_of::<libc::in6_pktinfo>()) });
        }
        None => {}
    }
    used
}

impl quinn::AsyncUdpSocket for BatchSock {
    fn create_io_poller(self: Arc<Self>) -> Pin<Box<dyn quinn::UdpPoller>> {
        Box::pin(Poller { s: self, fut: None })
    }

    fn try_send(&self, t: &Transmit) -> io::Result<()> {
        // (a GSO batch: several packets to one address in one buffer; quinn-udp's own send, after what is queued)
        if t.segment_size.is_some_and(|s| s < t.contents.len()) {
            self.flush();
            return self.send_one(t, Via::Ready);
        }
        let parked = self.parked.load(Ordering::Acquire);
        let (first, full) = {
            let mut q = crate::panics::lock(&self.q);
            if parked && q.pkts.len() >= QUEUE_MOST {
                // (waiting for the socket and full: this one is dropped, counted)
                MMSG_DROP.fetch_add(1, Ordering::Relaxed);
                return Ok(());
            }
            let at = q.bytes.len();
            q.bytes.extend_from_slice(t.contents);
            q.pkts.push(Queued { dst: t.destination, ecn: t.ecn.map_or(0, |e| e as u8), src: t.src_ip, at, len: t.contents.len() });
            (q.pkts.len() == 1, q.pkts.len() >= QUEUE_MOST)
        };
        if parked {
            // (the parked task flushes it)
        } else if full {
            self.flush();
        } else if first {
            match (tokio::runtime::Handle::try_current(), self.me.upgrade()) {
                (Ok(h), Some(me)) => {
                    h.spawn(async move { me.flush() });
                }
                _ => self.flush(),
            }
        }
        Ok(())
    }

    fn poll_recv(&self, cx: &mut Context, bufs: &mut [IoSliceMut<'_>], meta: &mut [RecvMeta]) -> Poll<io::Result<usize>> {
        loop {
            std::task::ready!(self.io.poll_recv_ready(cx))?;
            if let Ok(n) = self.io.try_io(Interest::READABLE, || self.inner.recv((&self.io).into(), bufs, meta)) {
                RX_CALLS.fetch_add(1, Ordering::Relaxed);
                return Poll::Ready(Ok(n));
            }
        }
    }

    fn local_addr(&self) -> io::Result<SocketAddr> {
        self.io.local_addr()
    }

    fn max_transmit_segments(&self) -> usize {
        self.inner.max_gso_segments()
    }

    fn max_receive_segments(&self) -> usize {
        self.inner.gro_segments()
    }

    fn may_fragment(&self) -> bool {
        self.inner.may_fragment()
    }
}

/// writable: tokio's readiness of the socket, as quinn's own poller (a queued packet never waits for it)
struct Poller {
    s: Arc<BatchSock>,
    fut: Option<Pin<Box<dyn std::future::Future<Output = io::Result<()>> + Send + Sync>>>,
}
impl std::fmt::Debug for Poller {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("Poller")
    }
}
impl quinn::UdpPoller for Poller {
    fn poll_writable(mut self: Pin<&mut Self>, cx: &mut Context) -> Poll<io::Result<()>> {
        if self.fut.is_none() {
            let s = self.s.clone();
            self.fut = Some(Box::pin(async move { s.io.writable().await }));
        }
        let r = self.fut.as_mut().unwrap().as_mut().poll(cx);
        if r.is_ready() {
            self.fut = None;
        }
        r
    }
}
}

#[cfg(test)]
mod tests {
    use super::*;

    /// a socket's own drops and the machine's RcvbufErrors growth, after `n` datagrams of 1,200 bytes sent to it unread
    fn flood(to: &std::net::UdpSocket, b: Bufs, n: usize) -> (u64, u64) {
        let tx = std::net::UdpSocket::bind("127.0.0.1:0").unwrap();
        let dst = to.local_addr().unwrap();
        for _ in 0..n {
            let _ = tx.send_to(&[7u8; 1200], dst);
        }
        let j = { *crate::panics::lock(&BUFS) = Some(b); udp_json() };
        (j["drops"].as_u64().unwrap_or(0), j["sys_rcvbuf_errors"].as_u64().unwrap_or(0))
    }

    #[test]
    fn udp_buffers_asked_granted_and_counted() {
        let any: std::net::SocketAddr = "127.0.0.1:0".parse().unwrap();
        // nothing asked: the kernel's default, read back
        let (s0, b0) = bind(any, 0, 0).unwrap();
        assert!(b0.rcv > 0 && b0.snd > 0 && b0.rcv_asked == 0, "{b0:?}");
        // the room's ask: granted at least min(asked, ceiling); Linux clamps the ask to rmem_max / wmem_max, then doubles
        let (s1, b1) = bind(any, RCVBUF, SNDBUF).unwrap();
        assert!(b1.rcv >= b0.rcv && b1.snd >= b0.snd, "{b1:?} vs default {b0:?}");
        // a small ask, under any ceiling: granted as asked (doubled on Linux)
        let (_s2, b2) = bind(any, 100_000, 90_000).unwrap();
        if cfg!(target_os = "linux") {
            assert!(b1.rcv_max > 0 && b1.snd_max > 0, "{b1:?}");
            assert_eq!(b1.rcv, 2 * RCVBUF.min(b1.rcv_max), "{b1:?}");
            assert_eq!(b1.snd, 2 * SNDBUF.min(b1.snd_max), "{b1:?}");
            assert_eq!((b2.rcv, b2.snd), (200_000, 180_000), "{b2:?}");
            // its own row in /proc/net/udp, by inode: nothing dropped, nothing waiting
            assert_eq!(proc_udp(b1.ino), Some((0, 0)), "{b1:?}");
            // 4,000 datagrams nobody reads: the default buffer drops most, the asked one fewer, and both show in
            // totals.udp (the socket's own drops; the machine's RcvbufErrors grew at least as much)
            let (d0, e0) = flood(&s0, b0, 4000);
            let (d1, _) = flood(&s1, b1, 4000);
            assert!(d0 > 0 && e0 >= d0, "default buffer: drops {d0}, RcvbufErrors growth {e0}");
            assert!(d1 < d0, "asked buffer drops {d1} not fewer than the default's {d0} ({b1:?})");
            assert!(udp_json()["rx_queue"].as_u64().unwrap() > 0);
        } else {
            assert!(b2.rcv >= 100_000 && b2.snd >= 90_000, "{b2:?}");
        }
        *crate::panics::lock(&BUFS) = Some(b1);
        let j = udp_json();
        for k in ["rcvbuf", "sndbuf", "rcvbuf_asked", "sndbuf_asked", "rmem_max", "wmem_max", "drops", "rx_queue", "sys_in_errors", "sys_rcvbuf_errors", "sys_sndbuf_errors"] {
            assert!(j.get(k).is_some(), "{k}: {j}");
        }
        assert_eq!(j["rcvbuf"].as_u64(), Some(b1.rcv as u64));
        // the start line names the shortfall only when there is one
        let full = Bufs { rcv_asked: RCVBUF, snd_asked: SNDBUF, rcv: wanted(RCVBUF), snd: wanted(SNDBUF), ..b1 };
        let low = Bufs { rcv: 425_984, rcv_max: 212_992, ..full };
        assert!(said(&low).contains("less than asked") && !said(&full).contains("less than asked"), "{}", said(&full));
        assert!(said(&low).contains(&format!("receive 425984 of {} wanted", wanted(RCVBUF))), "{}", said(&low));
        // a ceiling between half the ask and the ask (box 1: rmem_max 4 MiB, 8 MiB asked, granted 8 MiB on Linux): named
        // with both numbers (srv1205 P3-3: it compared the doubled grant with the ask and said nothing)
        let half = Bufs { rcv: RCVBUF, rcv_max: RCVBUF / 2, snd: SNDBUF, snd_max: SNDBUF / 2, ..full };
        if cfg!(target_os = "linux") {
            let l = said(&half);
            assert!(l.contains(&format!("receive {} of {} wanted", RCVBUF, 2 * RCVBUF)) && l.contains(&format!("send {} of {} wanted", SNDBUF, 2 * SNDBUF)), "{l}");
        }
        // nothing asked (WT_UDP_*=0): the kernel's default, never a warning
        assert!(!said(&Bufs { rcv_asked: 0, snd_asked: 0, rcv: 212_992, snd: 212_992, ..b1 }).contains("less than asked"));
        *crate::panics::lock(&BUFS) = None;
        assert!(udp_json().is_null());
    }

    /// `n` packets (each its index) through the batching socket to a loopback socket, with every `every`-th sendmmsg
    /// attempt failing with `errno` for `hold_ms`, then none: what arrived in order, mmsgDrop's growth, and the attempts
    /// that got past tokio's readiness during the hold (srv1205 P3-4, P3-5)
    #[cfg(target_os = "linux")]
    fn faulty(n: u32, every: usize, errno: i32, hold_ms: u64) -> (Vec<u32>, u64, usize) {
        use quinn::AsyncUdpSocket;
        use std::sync::atomic::Ordering::Relaxed;
        // (the receiver's buffer the room's size: at the default 212,992 bytes about 220 small datagrams fit, and all of
        // them can arrive at once)
        let (rx, _) = bind("127.0.0.1:0".parse().unwrap(), RCVBUF, 0).unwrap();
        rx.set_nonblocking(true).unwrap();
        let dst = rx.local_addr().unwrap();
        let rt = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
        rt.block_on(async move {
            let (sock, _) = bind("127.0.0.1:0".parse().unwrap(), RCVBUF, SNDBUF).unwrap();
            let bs = linux::BatchSock::new(sock).unwrap();
            linux::FAULT.with(|c| c.set(linux::Fault { every, errno, tries: 0 }));
            let d0 = MMSG_DROP.load(Relaxed);
            for k in 0..n {
                let b = k.to_le_bytes();
                let t = quinn::udp::Transmit { destination: dst, ecn: None, contents: &b, segment_size: None, src_ip: None };
                bs.try_send(&t).unwrap();
            }
            tokio::time::sleep(std::time::Duration::from_millis(hold_ms)).await;
            let tries = linux::FAULT.with(|c| c.replace(linux::Fault::default()).tries);
            let (mut got, mut buf) = (Vec::new(), [0u8; 16]);
            for _ in 0..200 {
                tokio::time::sleep(std::time::Duration::from_millis(2)).await;
                while let Ok(len) = rx.recv(&mut buf) {
                    if len == 4 {
                        got.push(u32::from_le_bytes(buf[..4].try_into().unwrap()));
                    }
                }
                if got.len() >= n as usize {
                    break;
                }
            }
            (got, MMSG_DROP.load(Relaxed) - d0, tries)
        })
    }

    /// ENOBUFS on every 2nd call: what is left is kept and sent DRAIN_WAIT later, in order, nothing counted dropped
    /// (control: before srv1205-followups-01, 64 of 200 arrived and 136 were counted dropped)
    #[cfg(target_os = "linux")]
    #[test]
    fn enobufs_keeps_the_rest() {
        let (got, dropped, _) = faulty(200, 2, libc::ENOBUFS, 50);
        assert_eq!((got.len(), dropped), (200, 0), "arrived {} dropped {dropped}", got.len());
        assert!(got.iter().copied().eq(0..200u32), "out of order: {got:?}");
    }

    /// EAGAIN on every call with no epoll edge to come (nothing real was sent): the DRAIN_WAIT retry reaches the kernel
    /// about every 2 ms, and once the socket takes packets again everything goes, in order (control: before
    /// srv1205-followups-01, 1 attempt in the hold and nothing ever arrived: the queue was stranded)
    #[cfg(target_os = "linux")]
    #[test]
    fn eagain_retry_reaches_the_kernel() {
        let (got, dropped, tries) = faulty(300, 1, libc::EAGAIN, 100);
        assert!(tries >= 20, "only {tries} sendmmsg attempts in 100 ms of EAGAIN");
        assert_eq!((got.len(), dropped), (300, 0), "arrived {} dropped {dropped}", got.len());
        assert!(got.iter().copied().eq(0..300u32), "out of order");
    }

}
