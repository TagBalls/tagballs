//! tls-gate tests (gate.rs): the hello parser by table, by a seeded fuzz with a time budget and against rustls's own
//! reading of the same bytes; then the gate itself in this process: routing by name, the peer address, every refusal,
//! the caps, a process that dies, another user on the unix socket, a restart, and the descriptor count.
//! Where they run: `cargo test gate::` on the build box (Linux). Guards: a socket never reaches the wrong process,
//! the gate never reads a byte of a connection, and no path leaks or double-closes a descriptor.
use super::*;
use std::io::{Read, Write};
use std::net::TcpStream as StdStream;
use std::os::unix::net::UnixStream as StdUnix;
use std::sync::Mutex;

static ONE: Mutex<()> = Mutex::new(());
fn one() -> std::sync::MutexGuard<'static, ()> {
    ONE.lock().unwrap_or_else(|e| e.into_inner())
}

// ---- building hellos ----

fn ext(typ: u16, data: &[u8]) -> Vec<u8> {
    let mut v = typ.to_be_bytes().to_vec();
    v.extend_from_slice(&(data.len() as u16).to_be_bytes());
    v.extend_from_slice(data);
    v
}
fn sni_ext_raw(entries: &[(u8, &str)]) -> Vec<u8> {
    let mut list = vec![];
    for (t, n) in entries {
        list.push(*t);
        list.extend_from_slice(&(n.len() as u16).to_be_bytes());
        list.extend_from_slice(n.as_bytes());
    }
    let mut d = (list.len() as u16).to_be_bytes().to_vec();
    d.extend_from_slice(&list);
    ext(0, &d)
}
fn sni_ext(name: &[u8]) -> Vec<u8> {
    let mut list = vec![0];
    list.extend_from_slice(&(name.len() as u16).to_be_bytes());
    list.extend_from_slice(name);
    let mut d = (list.len() as u16).to_be_bytes().to_vec();
    d.extend_from_slice(&list);
    ext(0, &d)
}
/// a ClientHello's body from its extensions (None: no extensions block at all)
fn body(exts: Option<&[u8]>) -> Vec<u8> {
    let mut b = vec![3, 3];
    b.extend_from_slice(&[7u8; 32]);
    b.push(32);
    b.extend_from_slice(&[9u8; 32]);
    b.extend_from_slice(&[0, 4, 0x13, 0x01, 0x13, 0x02]);
    b.extend_from_slice(&[1, 0]);
    if let Some(e) = exts {
        b.extend_from_slice(&(e.len() as u16).to_be_bytes());
        b.extend_from_slice(e);
    }
    b
}
fn handshake(body: &[u8]) -> Vec<u8> {
    let mut h = vec![1, (body.len() >> 16) as u8, (body.len() >> 8) as u8, body.len() as u8];
    h.extend_from_slice(body);
    h
}
/// handshake bytes in records cut at `cuts` (offsets into `hs`)
fn records(hs: &[u8], cuts: &[usize]) -> Vec<u8> {
    let mut out = vec![];
    let mut at = 0;
    let mut ends: Vec<usize> = cuts.iter().copied().filter(|c| *c > 0 && *c < hs.len()).collect();
    ends.sort();
    ends.dedup();
    ends.push(hs.len());
    for e in ends {
        out.extend_from_slice(&[22, 3, 1]);
        out.extend_from_slice(&((e - at) as u16).to_be_bytes());
        out.extend_from_slice(&hs[at..e]);
        at = e;
    }
    out
}
fn wire_exts(exts: Option<&[u8]>) -> Vec<u8> {
    records(&handshake(&body(exts)), &[])
}
/// a browser-like hello for `name`: padding and supported_versions around the server name
fn hello(name: &str) -> Vec<u8> {
    let mut e = ext(0x0a0a, &[]);
    e.extend(sni_ext(name.as_bytes()));
    e.extend(ext(43, &[2, 3, 4]));
    e.extend(ext(21, &[0u8; 100]));
    wire_exts(Some(&e))
}
fn name(s: &str) -> Hello {
    Hello::Name(s.into())
}

#[test]
fn parser_table() {
    let n = "p8891.play.example.test";
    assert_eq!(sni(&hello(n)), name(n));
    assert_eq!(sni(&hello("P8891.Play.EXAMPLE.test")), name(n), "lower-cased");
    assert_eq!(sni(&wire_exts(Some(&sni_ext(b"a")))), name("a"));
    // TLS 1.2 shape: no supported_versions; record versions 3.1 to 3.4 as clients write them
    for minor in 0..=4u8 {
        let mut w = wire_exts(Some(&sni_ext(n.as_bytes())));
        w[2] = minor;
        assert_eq!(sni(&w), name(n));
    }
    // no name
    assert_eq!(sni(&wire_exts(None)), Hello::NoSni);
    assert_eq!(sni(&wire_exts(Some(&[]))), Hello::NoSni);
    assert_eq!(sni(&wire_exts(Some(&ext(43, &[2, 3, 4])))), Hello::NoSni);
    // not whole: nothing, and every strict prefix of a good hello
    assert_eq!(sni(&[]), Hello::More);
    let good = hello(n);
    for cut in 0..good.len() {
        assert_eq!(sni(&good[..cut]), Hello::More, "prefix {cut}");
    }
    // a hello whole inside a record that is not whole yet: not decided on part of a record
    let mut part = handshake(&body(Some(&sni_ext(n.as_bytes()))));
    let whole_len = part.len();
    part.extend_from_slice(&[0u8; 8]);
    let w = records(&part, &[]);
    assert_eq!(sni(&w[..5 + whole_len + 3]), Hello::More);
    assert_eq!(sni(&w), Hello::Bad, "and whole, it has bytes after the hello");
    // bytes after the hello's record are nobody's business (the room reads them): still the name
    let mut more = good.clone();
    more.extend_from_slice(&[23, 3, 3, 0, 2, 1, 2]);
    assert_eq!(sni(&more), name(n));
    // malformed
    let bad = |w: Vec<u8>, what: &str| assert_eq!(sni(&w), Hello::Bad, "{what}");
    bad(b"GET / HTTP/1.1\r\n\r\n".to_vec(), "plain HTTP");
    bad(vec![23], "another record type, from its first byte");
    bad(vec![22, 2, 0, 0, 5], "SSL 2 record version");
    bad(vec![22, 3, 5, 0, 5], "record version past 3.4");
    bad(vec![22, 3, 1, 0, 0], "an empty record");
    bad(vec![22, 3, 1, 0x40, 1], "a record over 16384");
    bad(records(&[2, 0, 0, 0], &[]), "not a ClientHello");
    bad(records(&[1, 0, 0x40, 1], &[]), "a hello over 16 KB");
    bad(sni_dup(), "two server_name extensions");
    bad(wire_exts(Some(&sni_ext_raw(&[(1, "a.test")]))), "a name type that is not host_name");
    bad(wire_exts(Some(&sni_ext_raw(&[(0, "a.test"), (0, "b.test")]))), "two names");
    bad(wire_exts(Some(&sni_ext_raw(&[(0, "a.test"), (1, "b.test")]))), "a second entry of another type");
    bad(wire_exts(Some(&sni_ext_raw(&[]))), "an empty name list");
    bad(wire_exts(Some(&ext(0, &[]))), "an empty server_name extension");
    for nm in [&b""[..], b"a..test", b".a.test", b"a.test.", b"a_b.test", b"a b.test", b"a\0.test", b"caf\xc3\xa9.test", b"*.test"] {
        bad(wire_exts(Some(&sni_ext(nm))), "a name that is not a host name");
    }
    let label = "a".repeat(63);
    let long = format!("{label}.{label}.{label}.{}", "b".repeat(61));
    assert_eq!(long.len(), 253);
    assert_eq!(sni(&wire_exts(Some(&sni_ext(long.as_bytes())))), name(&long));
    bad(wire_exts(Some(&sni_ext(format!("{long}c").as_bytes()))), "a name of 254 bytes");
    bad(wire_exts(Some(&sni_ext("a".repeat(64).as_bytes()))), "a label of 64 bytes");
    // lengths that run past their container, and bytes left over
    let mut e = sni_ext(n.as_bytes());
    e[3] += 1;
    bad(wire_exts(Some(&e)), "an extension longer than the block");
    let mut b = body(Some(&sni_ext(n.as_bytes())));
    b.push(0);
    bad(records(&handshake(&b), &[]), "bytes after the extensions");
    let mut b = body(Some(&sni_ext(n.as_bytes())));
    b[34] = 33;
    bad(records(&handshake(&b), &[]), "a session id over 32 bytes");
    let mut b = vec![3, 3];
    b.extend_from_slice(&[0u8; 32]);
    b.extend_from_slice(&[0, 0, 3, 1, 2, 3, 1, 0]);
    bad(records(&handshake(&b), &[]), "an odd cipher suite list");
    bad(records(&handshake(&[3, 3]), &[]), "a body that ends early");
    let mut hs = handshake(&body(Some(&sni_ext(n.as_bytes()))));
    hs.extend_from_slice(&[1, 0, 0, 0]);
    bad(records(&hs, &[]), "a second handshake message in the hello's record");
    // a non-handshake record between the hello's fragments
    let hs = handshake(&body(Some(&sni_ext(n.as_bytes()))));
    let mut w = records(&hs[..10], &[]);
    w.extend_from_slice(&[20, 3, 3, 0, 1, 1]);
    w.extend(records(&hs[10..], &[]));
    bad(w, "another record type inside the hello");
}
fn sni_dup() -> Vec<u8> {
    let mut e = sni_ext(b"a.test");
    e.extend(sni_ext(b"b.test"));
    wire_exts(Some(&e))
}

#[test]
fn parser_fragments() {
    // the hello cut into records at every single offset, and into one-byte records: the same name
    let n = "p8891.play.example.test";
    let hs = handshake(&body(Some(&sni_ext(n.as_bytes()))));
    for cut in 1..hs.len() {
        let w = records(&hs, &[cut]);
        assert_eq!(sni(&w), name(n), "cut {cut}");
        // and each of those not whole yet, one byte short
        assert_eq!(sni(&w[..w.len() - 1]), Hello::More, "cut {cut} short");
    }
    let all: Vec<usize> = (1..hs.len()).collect();
    assert_eq!(sni(&records(&hs, &all)), name(n));
    // a hello that fills 16 KB exactly passes; in one-byte records it cannot be whole inside 16 KB of wire
    let pad = HELLO_MAX - 4 - body(Some(&sni_ext(n.as_bytes()))).len() - 4 - 5;
    let mut e = sni_ext(n.as_bytes());
    e.extend(ext(21, &vec![0u8; pad]));
    let big = wire_exts(Some(&e));
    assert_eq!(big.len(), HELLO_MAX);
    assert_eq!(sni(&big), name(n));
}

#[test]
fn names_and_where_they_go() {
    let hosts = vec!["play.example.test".to_string(), "alt.example.test".to_string()];
    assert_eq!(dest("play.example.test", &hosts), Some(Dest::Any));
    assert_eq!(dest("p8891.play.example.test", &hosts), Some(Dest::Port(8891)));
    assert_eq!(dest("p65535.alt.example.test", &hosts), Some(Dest::Port(65535)));
    for no in ["example.test", "x.play.example.test", "p.play.example.test", "p0.play.example.test", "p08891.play.example.test", "p65536.play.example.test", "p-1.play.example.test", "p8891play.example.test", "pp8891.play.example.test", "p8891.p8892.play.example.test", "p8891.other.test", "", "p8891."] {
        assert_eq!(dest(no, &hosts), None, "{no}");
    }
    let p = "/ws?t=abc&gid=1";
    assert_eq!(sibling_url("p8891.play.example.test", 443, 8891, 8890, p).as_deref(), Some("wss://p8890.play.example.test/ws?t=abc&gid=1"));
    assert_eq!(sibling_url("Play.Example.Test:443", 443, 8891, 8890, p).as_deref(), Some("wss://p8890.play.example.test/ws?t=abc&gid=1"));
    assert_eq!(sibling_url("p8891.play.example.test:7443", 7443, 8891, 8890, p).as_deref(), Some("wss://p8890.play.example.test:7443/ws?t=abc&gid=1"));
    // the high TLS port's own form is not the gate's to write
    assert_eq!(sibling_url("play.example.test:9891", 443, 8891, 8890, p), None);
    assert_eq!(sibling_url("bad host/x", 443, 8891, 8890, p), None);
    assert_eq!(exempt_of("192.0.2.7, 2001:db8:1:2::9 junk 0.0.0.0").len(), 2);
    // the room's rule: never an address many clients share or a client can name
    assert!(exempt_of("127.0.0.1 10.1.2.3 192.168.1.1 100.64.0.1 169.254.1.1 ::1 fd00::1 fe80::1 2001:0:1::1 64:ff9b::1 ::ffff:10.0.0.1 240.0.0.1 192.0.2.0/24").is_empty());
}

// ---- fuzz ----

struct Rng(u64);
impl Rng {
    fn next(&mut self) -> u64 {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 7;
        self.0 ^= self.0 << 17;
        self.0
    }
    fn below(&mut self, n: usize) -> usize {
        (self.next() % n.max(1) as u64) as usize
    }
}
/// what rustls's own acceptor reads from the same bytes: Some(name) when it takes the hello and it has one
fn rustls_sni(wire: &[u8]) -> Option<String> {
    let mut a = rustls::server::Acceptor::default();
    let mut r = wire;
    while !r.is_empty() {
        if a.read_tls(&mut r).is_err() {
            return None;
        }
        match a.accept() {
            Ok(Some(acc)) => return acc.client_hello().server_name().map(|s| s.to_string()),
            Ok(None) => {}
            Err(_) => return None,
        }
    }
    None
}
/// a real client's hello (rustls's, with its key shares and extensions) for `name`
fn rustls_hello(name: &str) -> Vec<u8> {
    let p = Arc::new(rustls::crypto::ring::default_provider());
    let cc = rustls::ClientConfig::builder_with_provider(p).with_safe_default_protocol_versions().unwrap().with_root_certificates(rustls::RootCertStore::empty()).with_no_client_auth();
    let mut c = rustls::ClientConnection::new(Arc::new(cc), rustls::pki_types::ServerName::try_from(name.to_string()).unwrap()).unwrap();
    let mut out = vec![];
    c.write_tls(&mut out).unwrap();
    out
}

#[test]
fn parser_reads_what_rustls_reads() {
    for n in ["p8891.play.example.test", "play.example.test", "a.b", "xn--bcher-kva.example"] {
        let w = rustls_hello(n);
        assert_eq!(sni(&w), name(n));
        assert_eq!(rustls_sni(&w).as_deref(), Some(n));
        // split over TCP segments: More until the last byte
        assert_eq!(sni(&w[..w.len() - 1]), Hello::More);
    }
}

/// Seeded, time-boxed: random bytes, and good hellos (ours and rustls's) with bytes flipped, cut, grown, spliced and
/// re-fragmented. The parser must answer every one (a panic or a hang fails the test), must answer the same for any
/// record fragmenting of the same handshake bytes, and must never name a host that rustls, reading the same bytes,
/// names differently: the gate may refuse what rustls takes, never route it elsewhere.
#[test]
fn parser_fuzz() {
    let mut r = Rng(0x9E37_79B9_7F4A_7C15);
    let seeds: Vec<Vec<u8>> = vec![hello("p8891.play.example.test"), rustls_hello("p8892.play.example.test"), sni_dup(), wire_exts(None), hello(&"a".repeat(63))];
    let t0 = Instant::now();
    let (mut runs, mut named, mut both) = (0u64, 0u64, 0u64);
    while t0.elapsed() < Duration::from_secs(4) && runs < 2_000_000 {
        runs += 1;
        let mut w: Vec<u8> = match r.below(8) {
            0 => (0..r.below(200)).map(|_| r.next() as u8).collect(),
            1 => {
                // a record header that looks right, then noise
                let n = r.below(300);
                let mut v = vec![22, 3, r.below(5) as u8, (n >> 8) as u8, n as u8, 1, 0, (r.below(3)) as u8, r.next() as u8];
                v.extend((0..r.below(400)).map(|_| r.next() as u8));
                v
            }
            _ => seeds[r.below(seeds.len())].clone(),
        };
        for _ in 0..r.below(4) {
            if w.is_empty() {
                break;
            }
            match r.below(6) {
                0 => {
                    let i = r.below(w.len());
                    w[i] ^= 1 << r.below(8);
                }
                1 => {
                    let i = r.below(w.len());
                    w[i] = r.next() as u8;
                }
                2 => w.truncate(r.below(w.len() + 1)),
                3 => {
                    let i = r.below(w.len() + 1);
                    let b = r.next() as u8;
                    w.insert(i, b);
                }
                4 => {
                    let (i, j) = (r.below(w.len()), r.below(w.len()));
                    let (i, j) = (i.min(j), i.max(j));
                    let part = w[i..j].to_vec();
                    let at = r.below(w.len());
                    w.splice(at..at, part);
                }
                _ => {
                    // a length field set to an edge value
                    let i = r.below(w.len());
                    w[i] = [0, 1, 0x7f, 0x80, 0xff][r.below(5)];
                }
            }
        }
        w.truncate(HELLO_MAX);
        let got = sni(&w);
        if let Hello::Name(n) = &got {
            named += 1;
            assert!(n.len() <= 253 && n.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'.' || b == b'-'), "a name with other bytes");
            if let Some(theirs) = rustls_sni(&w) {
                both += 1;
                assert_eq!(*n, theirs, "the gate and rustls read different names from the same bytes");
            }
        }
        // the same handshake bytes in other records: the same answer (when the records parse as one message)
        if runs % 16 == 0 {
            if let Some(hs) = one_message(&w) {
                let cuts: Vec<usize> = (0..r.below(5)).map(|_| r.below(hs.len().max(1))).collect();
                let again = records(&hs, &cuts);
                if again.len() <= HELLO_MAX {
                    assert_eq!(sni(&again), sni(&records(&hs, &[])), "fragmenting changed the answer");
                }
            }
        }
    }
    println!("parser_fuzz: {runs} inputs in {} ms, {named} named a host, {both} of those rustls took too (all equal)", t0.elapsed().as_millis());
    assert!(runs > 10_000 && named > 100 && both > 10, "the fuzz did not reach the parser's good path: {runs} {named} {both}");
}
/// the handshake bytes of a wire that is whole records of type 22 holding at most 16 KB
fn one_message(w: &[u8]) -> Option<Vec<u8>> {
    let (mut hs, mut rest) = (vec![], w);
    while !rest.is_empty() {
        if rest.len() < 5 || rest[0] != 22 {
            return None;
        }
        let len = (rest[3] as usize) << 8 | rest[4] as usize;
        if len == 0 || rest.len() < 5 + len {
            return None;
        }
        hs.extend_from_slice(&rest[5..5 + len]);
        rest = &rest[5 + len..];
    }
    (!hs.is_empty() && hs.len() < 4000).then_some(hs)
}

// ---- the gate, in this process ----

struct Dir(std::path::PathBuf);
impl Drop for Dir {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}
fn dir() -> Dir {
    static N: AtomicU64 = AtomicU64::new(0);
    // (short: a unix socket's path has about 100 bytes)
    let d = std::env::temp_dir().join(format!("tbg-{}-{}", std::process::id(), N.fetch_add(1, Ordering::SeqCst)));
    std::fs::create_dir_all(&d).unwrap();
    Dir(d)
}
const SERVER: &str = "play.example.test";
struct Run {
    stop: Arc<AtomicBool>,
    thread: Option<std::thread::JoinHandle<()>>,
    stats: Arc<GStats>,
    v4: SocketAddr,
    v6: Option<SocketAddr>,
    sock: String,
}
impl Run {
    fn stop(&mut self) {
        self.stop.store(true, Ordering::SeqCst);
        if let Some(t) = self.thread.take() {
            t.join().unwrap();
        }
    }
}
impl Drop for Run {
    fn drop(&mut self) {
        self.stop();
    }
}
fn cfg0(sock: &str) -> GateCfg {
    GateCfg { listen: vec!["127.0.0.1:0".parse().unwrap()], sock: sock.into(), hosts: vec![SERVER.into()], exempt: HashSet::new(), stats_file: None, wait_max: WAIT_MAX, net_max: NET_MAX, wide_max: WIDE_MAX, hello: HELLO_WAIT, uid: own_uid(), rcvbuf: GATE_RCVBUF, sndbuf: GATE_SNDBUF }
}
fn gate(d: &Dir, f: impl FnOnce(&mut GateCfg)) -> Run {
    let sock = d.0.join("g.sock").to_string_lossy().to_string();
    let mut cfg = cfg0(&sock);
    // (IPv6 too where this machine has it)
    if std::net::TcpListener::bind("[::1]:0").is_ok() {
        cfg.listen.push("[::1]:0".parse().unwrap());
    }
    f(&mut cfg);
    let mut g = Gate::open(cfg).expect("the gate opens");
    let (stats, v4, v6) = (g.stats.clone(), g.addrs[0], g.addrs.get(1).copied());
    let stop = Arc::new(AtomicBool::new(false));
    let s2 = stop.clone();
    let thread = std::thread::spawn(move || g.run(&s2));
    Run { stop, thread: Some(thread), stats, v4, v6, sock }
}
fn until(what: &str, ms: u64, mut f: impl FnMut() -> bool) {
    let t = Instant::now();
    while !f() {
        assert!(t.elapsed() < Duration::from_millis(ms), "timed out: {what}");
        std::thread::sleep(Duration::from_millis(2));
    }
}
/// a room process as the gate sees one: a registered connection, and the sockets it was passed
struct Proc(StdUnix);
impl Proc {
    fn reg(sock: &str, port: u16, draining: bool) -> Proc {
        let mut u = StdUnix::connect(sock).unwrap();
        u.write_all(format!("reg {port} {}\n", draining as u8).as_bytes()).unwrap();
        let p = Proc(u);
        assert_eq!(p.next(1000), Some((b'R', None)), "the registration is answered");
        p
    }
    fn say(&mut self, port: u16, draining: bool) {
        self.0.write_all(format!("reg {port} {}\n", draining as u8).as_bytes()).unwrap();
        assert_eq!(self.next(1000), Some((b'R', None)));
    }
    /// the next message within `ms`; None when none came (or the gate closed)
    fn next(&self, ms: u64) -> Option<(u8, Option<RawFd>)> {
        let t = Instant::now();
        loop {
            match recv_fd(self.0.as_raw_fd()) {
                Ok(Some(m)) => return Some(m),
                Ok(None) => return None,
                Err(e) if e.kind() == ErrorKind::WouldBlock && t.elapsed() < Duration::from_millis(ms) => std::thread::sleep(Duration::from_millis(1)),
                Err(_) => return None,
            }
        }
    }
    fn sock(&self, ms: u64) -> Option<StdStream> {
        match self.next(ms) {
            Some((b'F', Some(fd))) => Some(unsafe { StdStream::from_raw_fd(fd) }),
            _ => None,
        }
    }
}
fn client(at: SocketAddr, hello_for: &str) -> StdStream {
    let mut c = StdStream::connect(at).unwrap();
    c.write_all(&hello(hello_for)).unwrap();
    c
}
/// the peer closed (or reset) within `ms`
fn closed(c: &mut StdStream, ms: u64) -> bool {
    c.set_read_timeout(Some(Duration::from_millis(ms))).unwrap();
    let mut b = [0u8; 16];
    match c.read(&mut b) {
        Ok(0) => true,
        Ok(_) => false,
        Err(e) => e.kind() != ErrorKind::WouldBlock && e.kind() != ErrorKind::TimedOut,
    }
}
fn g(a: &AtomicU64) -> u64 {
    a.load(Ordering::Relaxed)
}
fn balanced(s: &GStats) {
    let read = || (g(&s.accepted), g(&s.handed) + s.refused() + g(&s.waiting));
    let t = Instant::now();
    let (mut last, mut since) = (read(), Instant::now());
    loop {
        std::thread::sleep(Duration::from_millis(5));
        let now = read();
        if now != last {
            (last, since) = (now, Instant::now());
        }
        if (last.0 == last.1 && since.elapsed() >= Duration::from_millis(100)) || t.elapsed() > Duration::from_secs(3) {
            break;
        }
    }
    assert_eq!(last.0, last.1, "every accepted connection is handed, refused once, or waiting");
}
/// this process's open descriptors that belong to one test: TCP sockets with a local or remote port in `ports`
/// (/proc/net/tcp and tcp6), unix sockets bound to `unix` (/proc/net/unix: a listener and every connection it
/// accepted). Not the whole of /proc/self/fd: the other tests in this binary open and close files at the same time
/// (red-main-17: under load the whole count never settled within 2 s, 5 of 5 suite runs failed). None: no /proc.
fn fds_of(ports: &[u16], unix: Option<&str>) -> Option<usize> {
    let mut inodes: HashSet<u64> = HashSet::new();
    for f in ["/proc/net/tcp", "/proc/net/tcp6"] {
        let Ok(text) = std::fs::read_to_string(f) else { continue };
        for line in text.lines().skip(1) {
            let w: Vec<&str> = line.split_whitespace().collect();
            if w.len() < 10 {
                continue;
            }
            let port = |a: &str| a.rsplit(':').next().and_then(|p| u16::from_str_radix(p, 16).ok());
            let (l, r, ino) = (port(w[1]), port(w[2]), w[9].parse::<u64>().unwrap_or(0));
            if ino != 0 && (l.is_some_and(|p| ports.contains(&p)) || r.is_some_and(|p| ports.contains(&p))) {
                inodes.insert(ino);
            }
        }
    }
    if let (Some(path), Ok(text)) = (unix, std::fs::read_to_string("/proc/net/unix")) {
        for line in text.lines().skip(1) {
            let w: Vec<&str> = line.split_whitespace().collect();
            if w.len() >= 8 && w[7] == path {
                inodes.insert(w[6].parse::<u64>().unwrap_or(0));
            }
        }
    }
    let d = std::fs::read_dir("/proc/self/fd").ok()?;
    Some(
        d.filter_map(|e| std::fs::read_link(e.ok()?.path()).ok())
            .filter(|t| {
                let t = t.to_string_lossy();
                t.strip_prefix("socket:[").and_then(|s| s.strip_suffix(']')).and_then(|s| s.parse::<u64>().ok()).is_some_and(|i| inodes.contains(&i))
            })
            .count(),
    )
}

#[test]
fn routes_by_name_with_the_clients_own_address_and_reads_nothing() {
    let _l = one();
    let d = dir();
    let run = gate(&d, |_| {});
    let mut a = Proc::reg(&run.sock, 8891, false);
    let b = Proc::reg(&run.sock, 8892, false);
    let mut ends = vec![(run.v4, "v4")];
    if let Some(v6) = run.v6 {
        ends.push((v6, "v6"));
    }
    for (at, what) in ends {
        for (nm, want_a) in [("p8891.play.example.test", true), ("p8892.play.example.test", false), ("play.example.test", true)] {
            let mut c = client(at, nm);
            let got = if want_a { a.sock(2000) } else { b.sock(2000) };
            let mut s = got.unwrap_or_else(|| panic!("{nm} over {what} reaches its process"));
            assert_eq!(s.peer_addr().unwrap(), c.local_addr().unwrap(), "the passed socket's peer is the client ({what})");
            // the hello is still there, whole, for the process to read: the gate took none of it
            let mut buf = vec![0u8; hello(nm).len()];
            s.set_nonblocking(false).unwrap();
            s.set_read_timeout(Some(Duration::from_secs(2))).unwrap();
            s.read_exact(&mut buf).unwrap();
            assert_eq!(buf, hello(nm));
            // both ways after the hand-over, with the gate out of it: its looks and its wake-ups do not move
            std::thread::sleep(Duration::from_millis(30));
            let (peeks, wakes) = (g(&run.stats.peeks), g(&run.stats.wakes));
            let blob = vec![0x5au8; 32 * 1024];
            let mut back = vec![0u8; blob.len()];
            for _ in 0..64 {
                c.write_all(&blob).unwrap();
                s.read_exact(&mut back).unwrap();
                s.write_all(&back).unwrap();
                c.read_exact(&mut back).unwrap();
            }
            assert_eq!((g(&run.stats.peeks), g(&run.stats.wakes)), (peeks, wakes), "2 MB after the hand-over: the gate neither looked nor woke");
        }
    }
    // draining: the bare name goes to the next process; the process's own name still reaches it
    a.say(8891, true);
    let _c1 = client(run.v4, "play.example.test");
    assert!(b.sock(2000).is_some(), "the bare name goes to the process that is not draining");
    let _c2 = client(run.v4, "p8891.play.example.test");
    assert!(a.sock(2000).is_some(), "a draining process still gets the sockets sent to its own name");
    assert_eq!(a.next(50), None, "and nothing else");
    balanced(&run.stats);
    assert_eq!(run.stats.refused(), 0);
    assert!(g(&run.stats.peeks) <= 2 * g(&run.stats.handed), "at most two looks a connection");
}

/// The kernel's hold for a connection is set on the listener, so it is there from the first packet and still there
/// after the hand-off: the passed socket's buffers are the caps (Linux reports twice the number asked for).
#[test]
fn passed_sockets_carry_the_buffer_caps() {
    let _l = one();
    let d = dir();
    let run = gate(&d, |_| {});
    let a = Proc::reg(&run.sock, 8891, false);
    let _c = client(run.v4, "p8891.play.example.test");
    let s = a.sock(2000).unwrap();
    let get = |name: i32| {
        let (mut v, mut l) = (0i32, 4 as libc::socklen_t);
        unsafe { libc::getsockopt(s.as_raw_fd(), libc::SOL_SOCKET, name, &mut v as *mut _ as *mut libc::c_void, &mut l) };
        v
    };
    if cfg!(target_os = "linux") {
        assert_eq!((get(libc::SO_RCVBUF), get(libc::SO_SNDBUF)), (2 * GATE_RCVBUF, 2 * GATE_SNDBUF));
    }
}

#[test]
fn refuses_and_closes_at_once() {
    let _l = one();
    let d = dir();
    let run = gate(&d, |c| c.hello = Duration::from_millis(300));
    let s = run.stats.clone();
    // nobody registered: closed without a wait
    let mut c = client(run.v4, "p8891.play.example.test");
    assert!(closed(&mut c, 1000));
    assert_eq!(g(&s.r_nodest), 1);
    let a = Proc::reg(&run.sock, 8891, true);
    let cases: Vec<(Vec<u8>, &AtomicU64, &str)> = vec![
        (wire_exts(None), &s.r_nosni, "no server name"),
        (hello("other.example.test"), &s.r_unknown, "a name that is not this server's"),
        (hello("p8891.evil.test"), &s.r_unknown, "a process name under another server"),
        (b"GET / HTTP/1.1\r\nHost: x\r\n\r\n".to_vec(), &s.r_bad, "plain HTTP"),
        (sni_dup(), &s.r_bad, "two server names"),
        (hello("p8899.play.example.test"), &s.r_nodest, "a process that is not registered"),
        (hello("play.example.test"), &s.r_nodest, "the bare name with every process draining"),
    ];
    for (bytes, count, what) in cases {
        let before = g(count);
        let t = Instant::now();
        let mut c = StdStream::connect(run.v4).unwrap();
        c.write_all(&bytes).unwrap();
        assert!(closed(&mut c, 1000), "{what}: closed");
        assert!(t.elapsed() < Duration::from_millis(250), "{what}: at once, not at the deadline");
        assert_eq!(g(count), before + 1, "{what}: counted");
    }
    // half a hello, then nothing: closed at the deadline (300 ms here, 2 s live)
    let t = Instant::now();
    let mut c = StdStream::connect(run.v4).unwrap();
    let h = hello("p8891.play.example.test");
    c.write_all(&h[..h.len() / 2]).unwrap();
    assert!(closed(&mut c, 2000));
    assert!(t.elapsed() >= Duration::from_millis(280) && t.elapsed() < Duration::from_millis(900), "the deadline: {:?}", t.elapsed());
    assert_eq!(g(&s.r_slow), 1);
    // nothing at all: the same
    let mut c = StdStream::connect(run.v4).unwrap();
    assert!(closed(&mut c, 2000));
    assert_eq!(g(&s.r_slow), 2);
    // a client that leaves before its hello
    drop(StdStream::connect(run.v4).unwrap());
    until("the gone client is counted", 1000, || g(&s.r_gone) == 1);
    // 16 KB that never becomes a hello
    let mut c = StdStream::connect(run.v4).unwrap();
    let mut junk = vec![22, 3, 1, 0x40, 0, 1, 0, 0x3f, 0xfc];
    junk.resize(HELLO_MAX + 5, 0);
    let before = g(&s.r_bad);
    let _ = c.write_all(&junk);
    assert!(closed(&mut c, 1000));
    assert_eq!(g(&s.r_bad), before + 1);
    assert_eq!(a.next(50), None, "none of them reached the process");
    assert_eq!(g(&s.handed), 0);
    balanced(&s);
}

#[test]
fn the_caps_hold_and_the_exempt_list_is_honoured() {
    let _l = one();
    let d = dir();
    // per network: 4 waiting from one address; the fifth is closed at once, the four stay until their deadline
    {
        let run = gate(&d, |c| {
            c.net_max = 4;
            c.hello = Duration::from_millis(600);
        });
        let _a = Proc::reg(&run.sock, 8891, false);
        let mut held: Vec<StdStream> = (0..4).map(|_| StdStream::connect(run.v4).unwrap()).collect();
        until("four wait", 1000, || g(&run.stats.waiting) == 4);
        let mut fifth = StdStream::connect(run.v4).unwrap();
        assert!(closed(&mut fifth, 300), "past the network's cap: closed at once");
        assert_eq!(g(&run.stats.r_net), 1);
        assert!(!closed(&mut held[0], 50), "the ones inside the cap wait on");
        // a place frees when one finishes: its hello passes, and a new connection gets in
        held[0].write_all(&hello("p8891.play.example.test")).unwrap();
        until("one handed", 1000, || g(&run.stats.handed) == 1);
        let mut sixth = StdStream::connect(run.v4).unwrap();
        assert!(!closed(&mut sixth, 100));
        balanced(&run.stats);
    }
    // the whole queue: 8 places, loopback exempt from the network cap (TB_GUARD_EXEMPT's list, as the gate reads it)
    let run = gate(&d, |c| {
        c.net_max = 2;
        c.wait_max = 8;
        c.exempt = [crate::guard::network_of("127.0.0.1")].into_iter().collect();
        c.hello = Duration::from_millis(1500);
    });
    assert_eq!(run.stats.refused(), 0);
    let a = Proc::reg(&run.sock, 8891, false);
    let mut held: Vec<StdStream> = (0..8).map(|_| StdStream::connect(run.v4).unwrap()).collect();
    until("eight wait (the exempt address is past its network's 2)", 1000, || g(&run.stats.waiting) == 8);
    assert_eq!(g(&run.stats.r_net), 0);
    // full and nobody has waited EVICT_AGE yet: the newcomer is refused
    let mut ninth = StdStream::connect(run.v4).unwrap();
    assert!(closed(&mut ninth, 200));
    assert_eq!(g(&run.stats.r_full), 1);
    // full and the oldest has had its round trip: it goes, the newcomer gets its place and passes
    std::thread::sleep(EVICT_AGE + Duration::from_millis(30));
    let _tenth = client(run.v4, "p8891.play.example.test");
    assert!(a.sock(1000).is_some(), "a player gets through a full queue of silent connections");
    assert_eq!(g(&run.stats.evicted), 1);
    assert!(closed(&mut held[0], 200), "the oldest silent one was the one closed");
    assert_eq!(g(&run.stats.waiting), 7);
    balanced(&run.stats);
    // IPv6: the cap is by /64 (the loopback's here)
    if let Some(v6) = run.v6 {
        let before = g(&run.stats.r_net);
        let _h: Vec<StdStream> = (0..3).map(|_| StdStream::connect(v6).unwrap()).collect();
        until("the third IPv6 connection of one /64 is refused", 1000, || g(&run.stats.r_net) == before + 1);
    }
}

#[test]
fn the_unix_socket_takes_only_its_user_and_only_registrations() {
    let _l = one();
    let d = dir();
    {
        use std::os::unix::fs::PermissionsExt;
        let run = gate(&d, |_| {});
        assert_eq!(std::fs::metadata(&run.sock).unwrap().permissions().mode() & 0o777, 0o600, "the socket file: its owner only");
        // lines that are not a registration end the connection, and register nothing
        // (a good line before a bad one registers nothing either: a wrong word costs the whole connection)
    for junk in [&b"hello\n"[..], b"reg 0 0\n", b"reg 8891 2\n", b"reg 8891 0 x\n", b"reg 70000 0\n", b"reg 8891\n", b"reg 8891 0\nbad\n", &[b'x'; 200][..]] {
            let before = g(&run.stats.ctl_refused);
            let mut u = StdUnix::connect(&run.sock).unwrap();
            u.write_all(junk).unwrap();
            u.set_read_timeout(Some(Duration::from_secs(1))).unwrap();
            let mut b = [0u8; 4];
            assert_eq!(u.read(&mut b).unwrap_or(9), 0, "closed");
            assert_eq!(g(&run.stats.ctl_refused), before + 1);
        }
        let mut c = client(run.v4, "p8891.play.example.test");
        assert!(closed(&mut c, 500), "nothing was registered by them");
        // a second connection saying a port takes it over; the first is dropped
        let a1 = Proc::reg(&run.sock, 8891, false);
        let a2 = Proc::reg(&run.sock, 8891, false);
        let _c = client(run.v4, "p8891.play.example.test");
        assert!(a2.sock(1000).is_some());
        assert_eq!(a1.next(200), None, "the older registration is closed");
        // a process passing a descriptor to the gate: taken as a bad line's bytes at most, never used
        let mut u = StdUnix::connect(&run.sock).unwrap();
        u.set_nonblocking(true).unwrap();
        send_fd(u.as_raw_fd(), 0).unwrap();
        u.set_nonblocking(false).unwrap();
        u.set_read_timeout(Some(Duration::from_secs(1))).unwrap();
        let mut b = [0u8; 4];
        let _ = u.write_all(b"\n");
        assert_eq!(u.read(&mut b).unwrap_or(9), 0);
    }
    // another user's process (here: the gate told its user is someone else) is closed before a byte is read
    let run = gate(&d, |c| c.uid = own_uid().wrapping_add(1));
    let mut u = StdUnix::connect(&run.sock).unwrap();
    let _ = u.write_all(b"reg 8891 0\n");
    u.set_read_timeout(Some(Duration::from_secs(1))).unwrap();
    let mut b = [0u8; 4];
    assert_eq!(u.read(&mut b).unwrap_or(0), 0, "closed, no answer");
    assert_eq!(g(&run.stats.ctl_refused), 1);
    let mut c = client(run.v4, "p8891.play.example.test");
    assert!(closed(&mut c, 500));
    assert_eq!(g(&run.stats.r_nodest), 1);
}

#[test]
fn a_dead_process_a_stuck_process_and_a_restarted_gate() {
    let _l = one();
    let d = dir();
    let mut run = gate(&d, |_| {});
    let a = Proc::reg(&run.sock, 8891, false);
    let b = Proc::reg(&run.sock, 8892, false);
    let mut c1 = client(run.v4, "p8891.play.example.test");
    let mut s1 = a.sock(1000).unwrap();
    // the process on 8891 dies: its name is refused at once from then on; the bare name goes to 8892
    drop(a);
    until("the dead process is forgotten", 1000, || {
        let mut c = client(run.v4, "p8891.play.example.test");
        closed(&mut c, 300) && g(&run.stats.r_nodest) > 0
    });
    let _c = client(run.v4, "play.example.test");
    assert!(b.sock(1000).is_some());
    // a process that stops taking its sockets: the gate never waits for it; past its queue, refused and counted
    let mut kept = vec![];
    let t = Instant::now();
    while g(&run.stats.r_backlog) == 0 {
        assert!(kept.len() < 5000 && t.elapsed() < Duration::from_secs(20), "the stuck process's queue never filled");
        kept.push(client(run.v4, "p8892.play.example.test"));
        if kept.len() % 64 == 0 {
            std::thread::sleep(Duration::from_millis(20));
        }
    }
    balanced(&run.stats);
    // the gate stops (a restart): the socket it passed plays on
    let handed = g(&run.stats.handed);
    run.stop();
    drop(run);
    c1.write_all(b"after").unwrap();
    let mut buf = vec![0u8; hello("p8891.play.example.test").len() + 5];
    s1.set_nonblocking(false).unwrap();
    s1.set_read_timeout(Some(Duration::from_secs(2))).unwrap();
    s1.read_exact(&mut buf).unwrap();
    assert!(buf.ends_with(b"after"), "a passed socket outlives the gate");
    assert!(handed >= 2);
    drop(b);
    drop(kept);
    // a new gate on the same path: the room's own client (gate.rs Client) connects again and registers by itself
    let mut poll = Poll::new().unwrap();
    let mut cl = Client::new(d.0.join("g.sock").to_string_lossy().to_string(), 8891);
    cl.tick(poll.registry(), Token(1), false, Instant::now());
    assert!(!cl.connected(), "no gate: not connected, and no wait");
    let run = gate(&d, |_| {});
    let mut events = Events::with_capacity(8);
    let t = Instant::now();
    let mut got = vec![];
    let mut dialed = None;
    while got.is_empty() {
        assert!(t.elapsed() < Duration::from_secs(5), "the client did not get a socket from the new gate");
        cl.tick(poll.registry(), Token(1), false, Instant::now());
        poll.poll(&mut events, Some(Duration::from_millis(50))).unwrap();
        got.extend(cl.take(poll.registry()));
        if cl.connected() && dialed.is_none() && g(&run.stats.wakes) > 0 {
            std::thread::sleep(Duration::from_millis(50));
            got.extend(cl.take(poll.registry()));
            dialed = Some(client(run.v4, "p8891.play.example.test"));
        }
    }
    assert_eq!(got[0].1, dialed.as_ref().unwrap().local_addr().unwrap(), "the client's address, from the descriptor");
    // and when that gate goes, the client notices and tries again
    drop(run);
    until("the client sees the gate go", 2000, || {
        let _ = cl.take(poll.registry());
        !cl.connected()
    });
}

/// Every path closes or passes a descriptor exactly once: after hundreds of connections through every outcome, with
/// everything dropped, this process holds exactly the descriptors it held before.
#[test]
fn no_descriptor_is_leaked() {
    let _l = one();
    if fds_of(&[], None).is_none() {
        return;
    }
    let d = dir();
    let mine: (Vec<u16>, String);
    {
        let run = gate(&d, |c| {
            c.hello = Duration::from_millis(150);
            c.wait_max = 32;
            c.net_max = 64;
        });
        mine = ([Some(run.v4), run.v6].iter().flatten().map(|a| a.port()).collect(), run.sock.clone());
        // (the count sees this run: its listeners and its unix socket)
        assert!(fds_of(&mine.0, Some(&mine.1)).unwrap() >= 2, "this run's descriptors are counted");
        let a = Proc::reg(&run.sock, 8891, false);
        let mut r = Rng(42);
        for i in 0..400 {
            let bytes = match r.below(7) {
                0 => hello("p8891.play.example.test"),
                1 => hello("p8899.play.example.test"),
                2 => hello("nobody.example.test"),
                3 => wire_exts(None),
                4 => b"junk".to_vec(),
                5 => hello("p8891.play.example.test")[..20].to_vec(),
                _ => vec![],
            };
            let mut c = StdStream::connect(run.v4).unwrap();
            let _ = c.write_all(&bytes);
            if i % 3 == 0 {
                drop(c);
            } else {
                KEEP.lock().unwrap().push(c);
            }
            std::thread::sleep(Duration::from_millis(1));
            while let Some(s) = a.sock(0) {
                drop(s);
            }
            if i % 50 == 49 {
                // (the test's own ends are closed in batches)
                close_kept();
            }
        }
        std::thread::sleep(Duration::from_millis(300));
        while let Some(s) = a.sock(20) {
            drop(s);
        }
        until("nothing waits", 2000, || g(&run.stats.waiting) == 0);
        balanced(&run.stats);
        assert!(g(&run.stats.handed) > 20 && g(&run.stats.r_slow) > 5 && g(&run.stats.r_unknown) > 20, "every outcome happened");
        close_kept();
    }
    until("every descriptor of this run is closed", 2000, || fds_of(&mine.0, Some(&mine.1)) == Some(0));
}

#[test]
fn a_message_with_extra_descriptors_keeps_none() {
    let _l = one();
    if fds_of(&[], None).is_none() {
        return;
    }
    let port;
    {
        let poll = Poll::new().unwrap();
        let l = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        port = l.local_addr().unwrap().port();
        let s: Vec<StdStream> = (0..3).map(|_| StdStream::connect(l.local_addr().unwrap()).unwrap()).collect();
        let send = |to: RawFd, fds: &[RawFd]| unsafe {
            let mut byte = [b'F'];
            let mut iov = libc::iovec { iov_base: byte.as_mut_ptr() as *mut libc::c_void, iov_len: 1 };
            let mut cbuf = [0u64; 16];
            let mut msg: libc::msghdr = std::mem::zeroed();
            msg.msg_iov = &mut iov;
            msg.msg_iovlen = 1;
            msg.msg_control = cbuf.as_mut_ptr() as *mut libc::c_void;
            msg.msg_controllen = libc::CMSG_SPACE((4 * fds.len()) as u32) as _;
            let c = libc::CMSG_FIRSTHDR(&msg);
            (*c).cmsg_level = libc::SOL_SOCKET;
            (*c).cmsg_type = libc::SCM_RIGHTS;
            (*c).cmsg_len = libc::CMSG_LEN((4 * fds.len()) as u32) as _;
            for (i, fd) in fds.iter().enumerate() {
                std::ptr::write_unaligned((libc::CMSG_DATA(c) as *mut i32).add(i), *fd);
            }
            libc::sendmsg(to, &msg, 0)
        };
        for n in [2usize, 3] {
            let held = fds_of(&[port], None).unwrap();
            let (mine, theirs) = mio::net::UnixStream::pair().unwrap();
            let mut cl = Client::new(String::from("/nonexistent"), 8891);
            cl.sock = Some(mine);
            let fds: Vec<RawFd> = s[..n].iter().map(|x| x.as_raw_fd()).collect();
            assert_eq!(send(theirs.as_raw_fd(), &fds), 1);
            let got = cl.take(poll.registry());
            assert!(got.is_empty(), "{n} descriptors in one message: none taken");
            drop(got);
            drop(cl);
            drop(theirs);
            until(&format!("{n} descriptors in one message: every one closed"), 2000, || fds_of(&[port], None) == Some(held));
        }
    }
    until("every descriptor of this test is closed", 2000, || fds_of(&[port], None) == Some(0));
}
static KEEP: Mutex<Vec<StdStream>> = Mutex::new(Vec::new());
fn close_kept() {
    KEEP.lock().unwrap().clear();
}
