//! uring-01 tests (net.rs, Linux): the tick's sends through io_uring against plain sends on real loopback sockets. Each
//! test sets its own thread's send path (sendring.rs state is per thread) and its own sockets; nothing outlives it.
use super::*;
use crate::sendring::{self, Got, Send};
use std::net::{Shutdown, TcpListener as StdListener, TcpStream as StdStream};
use std::os::fd::AsRawFd;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;

/// a Conn on an accepted socket, as the loop makes one (its other fields as at accept)
fn conn_for(sock: TcpStream) -> Conn {
    Conn { sock, rbuf: vec![], out: vec![], ws: true, closing: false, room: None, seat: 0, view: Default::default(), writable_armed: false, sock_rd: true, peer: "127.0.0.1".into(), gip: String::new(), admitted: false, born: Instant::now(), budget: None, rd: crate::guard::ReadBudget::new(now_ms()), late: false, hup: false, parked: false, parked_at: 0.0, full: false, over: None, woke: 0, serial: next_serial(), pre: false, hscan: 0, eof: false, linger: None, detached: false, handed: None, no_wt: false, mv_raw: None, mv_asked: 0, mv_wait: None, mv_to: None, origin: None, swait: None, twait: None, held: false, endq: false, pipe: None, net: Default::default(), gwait: None, cwait: None, kwait: None, kscrim: None, tk_hash: None, #[cfg(feature = "game-tls")] tls: None, #[cfg(feature = "game-tls")] tlsm: Default::default(), #[cfg(feature = "game-tls")] enc: 0, #[cfg(feature = "game-tls")] played: 0 }
}

fn setsock(fd: i32, opt: i32, v: i32) {
    unsafe { libc::setsockopt(fd, libc::SOL_SOCKET, opt, &v as *const i32 as *const libc::c_void, 4) };
}

/// n accepted sockets in the poll (tokens = slots) and their clients; `small`: tiny send and receive buffers, for
/// short sends and EAGAIN
fn pairs(n: usize, poll: &Poll, small: bool) -> (Vec<Option<Conn>>, Vec<StdStream>) {
    let l = StdListener::bind("127.0.0.1:0").unwrap();
    let a = l.local_addr().unwrap();
    let (mut conns, mut cl) = (vec![], vec![]);
    for i in 0..n {
        let c = StdStream::connect(a).unwrap();
        if small {
            setsock(c.as_raw_fd(), libc::SO_RCVBUF, 4096);
        }
        let (s, _) = l.accept().unwrap();
        s.set_nonblocking(true).unwrap();
        if small {
            setsock(s.as_raw_fd(), libc::SO_SNDBUF, 4096);
        }
        let mut s = TcpStream::from_std(s);
        poll.registry().register(&mut s, Token(i), Interest::READABLE).unwrap();
        conns.push(Some(conn_for(s)));
        cl.push(c);
    }
    (conns, cl)
}

/// the stream's byte at position p of socket i: any lost, doubled or reordered byte shows
fn pat(i: usize, p: u64) -> u8 {
    ((i as u64 * 131 + p * 7 + p / 251) % 251) as u8
}

/// a reader thread for each client: reads to the end, checks every byte against pat, returns the count read
fn readers(cl: Vec<StdStream>, stop: Arc<AtomicBool>) -> Vec<std::thread::JoinHandle<Result<u64, String>>> {
    cl.into_iter()
        .enumerate()
        .map(|(i, mut c)| {
            let stop = stop.clone();
            std::thread::spawn(move || {
                c.set_read_timeout(Some(Duration::from_millis(50))).unwrap();
                let mut b = vec![0u8; 65536];
                let mut p = 0u64;
                let mut idle = 0;
                loop {
                    match c.read(&mut b) {
                        Ok(0) => return Ok(p),
                        Ok(n) => {
                            idle = 0;
                            for &x in &b[..n] {
                                if x != pat(i, p) {
                                    return Err(format!("socket {i}: byte {p} is {x}, not {}", pat(i, p)));
                                }
                                p += 1;
                            }
                        }
                        Err(_) => {
                            if stop.load(Ordering::Relaxed) {
                                idle += 1;
                                if idle > 10 {
                                    return Ok(p);
                                }
                            }
                        }
                    }
                }
            })
        })
        .collect()
}

/// the tick's sends as the room loop does them (serve: FLUSH_ALL), finish left out: true when io_uring sent them
fn tick(conns: &mut Vec<Option<Conn>>, poll: &Poll, t: u64) -> bool {
    let u = tick_sends(conns, poll, t, |_, _| {});
    assert_eq!(sendring::in_flight(), 0, "a send outlived its tick");
    u
}

/// the writable events the loop would act on: flush (the slow reader's path)
fn writable(conns: &mut Vec<Option<Conn>>, poll: &mut Poll, ev: &mut Events) {
    writable_wait(conns, poll, ev, Duration::ZERO);
}

fn writable_wait(conns: &mut Vec<Option<Conn>>, poll: &mut Poll, ev: &mut Events, wait: Duration) {
    // (as the room loop, net.rs serve: an interrupted wait is a turn with nothing ready. Closing a ring this thread used
    // interrupts it: the kernel's ring-exit work queues task work on every such thread with TWA_SIGNAL, so a blocking
    // epoll_wait returns EINTR; the uring pass below closes the ring of its EAGAIN check just before this wait)
    if let Err(e) = poll.poll(ev, Some(wait)) {
        assert_eq!(e.kind(), std::io::ErrorKind::Interrupted, "poll: {e}");
        return;
    }
    let ids: Vec<usize> = ev.iter().filter(|e| e.is_writable()).map(|e| e.token().0).collect();
    for id in ids {
        if conns[id].as_ref().map_or(false, |c| c.writable_armed) {
            flush(conns, id, poll);
        }
    }
}

/// appends the next `n` bytes of socket i's stream to its output
fn add(conns: &mut [Option<Conn>], at: &mut [u64], i: usize, n: usize) {
    let c = conns[i].as_mut().unwrap();
    for _ in 0..n {
        c.out.push(pat(i, at[i]));
        at[i] += 1;
    }
}

fn on_by_env() {
    sendring::init(true, None);
    assert!(sendring::on(), "io_uring refused on this kernel: {:?}", health());
}

fn health() -> Value {
    let mut h = serde_json::json!({});
    sendring::health(&mut h);
    h
}

/// every byte arrives once, in order, on both paths; the sockets end in the same state
#[test]
fn uring_same_bytes_as_plain() {
    for use_ring in [false, true] {
        let mut poll = Poll::new().unwrap();
        let mut ev = Events::with_capacity(256);
        if use_ring {
            on_by_env();
        } else {
            sendring::init(false, None);
        }
        let (mut conns, cl) = pairs(40, &poll, false);
        let stop = Arc::new(AtomicBool::new(false));
        let rd = readers(cl, stop.clone());
        let mut at = vec![0u64; 40];
        for t in 1..=300u64 {
            for i in 0..40 {
                add(&mut conns, &mut at, i, 40 + ((t as usize * 7 + i * 13) % 400));
            }
            assert_eq!(tick(&mut conns, &poll, t), use_ring);
            writable(&mut conns, &mut poll, &mut ev);
        }
        for _ in 0..200 {
            if conns.iter().all(|c| c.as_ref().unwrap().out.is_empty()) {
                break;
            }
            std::thread::sleep(Duration::from_millis(5));
            writable(&mut conns, &mut poll, &mut ev);
        }
        for c in conns.iter_mut() {
            let c = c.as_mut().unwrap();
            assert!(!c.closing && c.out.is_empty());
            let _ = c.sock.shutdown(Shutdown::Write);
        }
        stop.store(true, Ordering::Relaxed);
        for (i, r) in rd.into_iter().enumerate() {
            assert_eq!(r.join().unwrap(), Ok(at[i]), "socket {i}, io_uring {use_ring}");
        }
        let h = health();
        assert_eq!(h["sendPath"], if use_ring { "uring" } else { "plain" });
        let k = if use_ring { "uring" } else { "plain" };
        assert_eq!(h["sendTick"][k]["ticks"], 300, "{h}");
    }
}

/// a short send (the socket's buffer fills mid-send) and a full buffer (EAGAIN): the bytes wait with writable interest,
/// exactly as after a plain write, and all arrive once the reader reads; past MAX_OUT the socket closes on both paths
#[test]
fn uring_partial_and_eagain_as_plain() {
    let mut states = vec![];
    for use_ring in [false, true] {
        let mut poll = Poll::new().unwrap();
        let mut ev = Events::with_capacity(64);
        if use_ring {
            on_by_env();
        } else {
            sendring::init(false, None);
        }
        let (mut conns, cl) = pairs(3, &poll, true);
        let mut at = vec![0u64; 3];
        // (0: one big output, a short send; 1: a full buffer first, then EAGAIN; 2: past MAX_OUT)
        add(&mut conns, &mut at, 0, 120_000);
        add(&mut conns, &mut at, 1, 120_000);
        tick(&mut conns, &poll, 1);
        let c1 = conns[1].as_ref().unwrap();
        assert!(c1.writable_armed && !c1.out.is_empty());
        // (socket 1's buffer is full: one more tick's send is EAGAIN, skipped while writable_armed; take the interest
        // off to send into the full buffer as a tick would after a writable event that found it full again)
        if use_ring {
            let fd = c1.sock.as_raw_fd();
            let b = vec![0u8; 100];
            let mut got = vec![];
            let mut r = sendring::Ring::new(8).unwrap();
            r.send_all(&[Send { fd, ptr: b.as_ptr(), len: 100 }], &mut got).unwrap();
            assert_eq!(got, vec![Got::Done(-libc::EAGAIN)], "a full socket's send");
        }
        add(&mut conns, &mut at, 2, MAX_OUT + 300_000);
        tick(&mut conns, &poll, 2);
        let s: Vec<(bool, bool, bool)> = conns.iter().map(|c| c.as_ref().map(|c| (c.writable_armed, c.closing, c.out.is_empty())).unwrap()).collect();
        assert!(s[0].0 && !s[0].1 && !s[0].2, "short send: waits for writable {s:?}");
        assert!(s[2].1 && s[2].2, "past MAX_OUT: closed {s:?}");
        states.push(s);
        // the readers read: every byte of 0 and 1 arrives, in order
        let stop = Arc::new(AtomicBool::new(false));
        let rd = readers(cl, stop.clone());
        // (4 KB windows on loopback go at about 100 KB/s, delayed acknowledgements: up to 30 s)
        for _ in 0..3000 {
            writable_wait(&mut conns, &mut poll, &mut ev, Duration::from_millis(10));
            if conns[0].as_ref().unwrap().out.is_empty() && conns[1].as_ref().unwrap().out.is_empty() {
                break;
            }
        }
        assert!(conns[0].as_ref().unwrap().out.is_empty() && conns[1].as_ref().unwrap().out.is_empty(), "the slow readers' bytes all went");
        for c in conns.iter_mut() {
            let _ = c.as_mut().unwrap().sock.shutdown(Shutdown::Write);
        }
        stop.store(true, Ordering::Relaxed);
        let got: Vec<_> = rd.into_iter().map(|r| r.join().unwrap()).collect();
        assert_eq!(got[0], Ok(at[0]));
        assert_eq!(got[1], Ok(at[1]));
        // (2 was closed with its bytes dropped: what it got before is a prefix, never a wrong byte)
        assert!(got[2].is_ok());
    }
    assert_eq!(states[0], states[1], "plain and io_uring leave the sockets alike");
}

/// a peer that reset its side, and a descriptor closed in the middle of the batch: those sockets break (closed), the
/// others' sends in the same submission all arrive (SUBMIT_ALL)
#[test]
fn uring_reset_and_closed_mid_batch() {
    let mut poll = Poll::new().unwrap();
    on_by_env();
    let (mut conns, mut cl) = pairs(6, &poll, false);
    // (client 2 resets: SO_LINGER 0, then close)
    let lg = libc::linger { l_onoff: 1, l_linger: 0 };
    unsafe { libc::setsockopt(cl[2].as_raw_fd(), libc::SOL_SOCKET, libc::SO_LINGER, &lg as *const _ as *const libc::c_void, std::mem::size_of::<libc::linger>() as u32) };
    drop(cl.remove(2));
    std::thread::sleep(Duration::from_millis(20));
    // (a first send to it may still be taken: the RST comes back for it; the second fails)
    let mut at = vec![0u64; 6];
    for t in 1..=3 {
        for i in 0..6 {
            add(&mut conns, &mut at, i, 1000);
        }
        tick(&mut conns, &poll, t);
    }
    assert!(conns[2].as_ref().unwrap().closing, "the reset peer's socket is closed");
    // the ring level: a closed descriptor between two good ones
    let l = StdListener::bind("127.0.0.1:0").unwrap();
    let a = StdStream::connect(l.local_addr().unwrap()).unwrap();
    let (s, _) = l.accept().unwrap();
    let dead = {
        let x = StdStream::connect(l.local_addr().unwrap()).unwrap();
        let fd = x.as_raw_fd();
        drop(x);
        fd
    };
    let b = vec![7u8; 1000];
    let v = [Send { fd: s.as_raw_fd(), ptr: b.as_ptr(), len: 1000 }, Send { fd: dead, ptr: b.as_ptr(), len: 1000 }, Send { fd: s.as_raw_fd(), ptr: b.as_ptr(), len: 1000 }];
    let mut r = sendring::Ring::new(8).unwrap();
    let mut got = vec![];
    r.send_all(&v, &mut got).unwrap();
    assert_eq!(got[0], Got::Done(1000));
    assert!(matches!(got[1], Got::Done(e) if e == -libc::EBADF || e == -libc::ENOTSOCK), "{got:?}");
    assert_eq!(got[2], Got::Done(1000));
    assert_eq!(r.in_flight(), 0);
    let mut a = a;
    a.set_read_timeout(Some(Duration::from_millis(500))).unwrap();
    let mut buf = vec![0u8; 2000];
    let mut n = 0;
    while n < 2000 {
        n += a.read(&mut buf[n..]).unwrap();
    }
    // the other sockets got every byte
    for c in conns.iter_mut() {
        let _ = c.as_mut().unwrap().sock.shutdown(Shutdown::Write);
    }
    for (k, mut c) in cl.into_iter().enumerate() {
        let i = if k >= 2 { k + 1 } else { k };
        let mut v = vec![];
        c.set_read_timeout(Some(Duration::from_millis(500))).unwrap();
        c.read_to_end(&mut v).unwrap();
        assert_eq!(v.len() as u64, at[i]);
        assert!(v.iter().enumerate().all(|(p, &x)| x == pat(i, p as u64)));
    }
}

/// a socket closed after its tick, its descriptor number given to a new connection: the next tick's send goes to the
/// new one only, and the old peer gets nothing more (nothing is in flight between ticks)
#[test]
fn uring_reused_descriptor() {
    let poll = Poll::new().unwrap();
    on_by_env();
    let (mut conns, mut cl) = pairs(2, &poll, false);
    let mut at = vec![0u64; 2];
    add(&mut conns, &mut at, 0, 500);
    add(&mut conns, &mut at, 1, 500);
    tick(&mut conns, &poll, 1);
    let fd0 = conns[0].as_ref().unwrap().sock.as_raw_fd();
    let l = StdListener::bind("127.0.0.1:0").unwrap();
    let mut fresh = StdStream::connect(l.local_addr().unwrap()).unwrap();
    let mut old = conns[0].take().unwrap();
    poll.registry().deregister(&mut old.sock).unwrap();
    let (s, _) = l.accept().unwrap();
    s.set_nonblocking(true).unwrap();
    // the old socket closed and its number given to the new one in one step (dup2 closes what fd0 held). Not the
    // kernel's lowest free number after a close: the other tests in this binary open and close descriptors at the same
    // time, so that number was taken or undercut in some full-suite runs (red-main-17)
    let new = std::os::fd::IntoRawFd::into_raw_fd(s);
    assert_eq!(unsafe { libc::dup2(new, fd0) }, fd0, "the new connection takes the old one's number");
    unsafe { libc::close(new) };
    std::mem::forget(old.sock);
    let s = unsafe { <StdStream as std::os::fd::FromRawFd>::from_raw_fd(fd0) };
    let mut s = TcpStream::from_std(s);
    poll.registry().register(&mut s, Token(0), Interest::READABLE).unwrap();
    let mut c = conn_for(s);
    c.out.extend_from_slice(b"fresh");
    conns[0] = Some(c);
    tick(&mut conns, &poll, 2);
    let mut b = [0u8; 16];
    fresh.set_read_timeout(Some(Duration::from_millis(500))).unwrap();
    assert_eq!(fresh.read(&mut b).unwrap(), 5);
    assert_eq!(&b[..5], b"fresh");
    let mut v = vec![];
    cl[0].set_read_timeout(Some(Duration::from_millis(300))).unwrap();
    let _ = cl[0].read_to_end(&mut v);
    assert_eq!(v.len(), 500, "the old peer got its 500 bytes and nothing after");
}

/// a ring smaller than the tick's sends: several submissions in one call, each reaped before the next, every byte once
#[test]
fn uring_ring_full() {
    let l = StdListener::bind("127.0.0.1:0").unwrap();
    let mut cs = vec![];
    let mut ss = vec![];
    for _ in 0..37 {
        cs.push(StdStream::connect(l.local_addr().unwrap()).unwrap());
        ss.push(l.accept().unwrap().0);
    }
    let bufs: Vec<Vec<u8>> = (0..37).map(|i| (0..100 + i).map(|p| pat(i, p as u64)).collect()).collect();
    let v: Vec<Send> = (0..37).map(|i| Send { fd: ss[i].as_raw_fd(), ptr: bufs[i].as_ptr(), len: bufs[i].len() }).collect();
    let mut r = sendring::Ring::new(4).unwrap();
    let mut got = vec![];
    r.send_all(&v, &mut got).unwrap();
    assert_eq!(r.in_flight(), 0);
    for i in 0..37 {
        assert_eq!(got[i], Got::Done(bufs[i].len() as i32));
        let mut b = vec![0u8; bufs[i].len()];
        cs[i].read_exact(&mut b).unwrap();
        assert_eq!(b, bufs[i]);
    }
}

/// a request the kernel parks (a receive with nothing to read, no MSG_DONTWAIT: never one of ours) is cancelled after
/// the wait limit and the ring reports it: the time limit holds, nothing is Lost
#[test]
fn uring_wait_limit_cancels() {
    let l = StdListener::bind("127.0.0.1:0").unwrap();
    let _c = StdStream::connect(l.local_addr().unwrap()).unwrap();
    let (s, _) = l.accept().unwrap();
    let mut b = vec![0u8; 64];
    let e = io_uring::opcode::Recv::new(io_uring::types::Fd(s.as_raw_fd()), b.as_mut_ptr(), 64).build().user_data(0);
    let mut r = sendring::Ring::new(8).unwrap();
    let mut got = vec![Got::NotSent];
    let t0 = Instant::now();
    let f = r.submit_chunk(0, &[e], &mut got).unwrap_err();
    let ms = t0.elapsed().as_secs_f64() * 1000.0;
    assert!(f.cancelled && !f.lost, "{f:?}");
    assert_eq!(got[0], Got::Done(-libc::ECANCELED));
    assert!(ms >= sendring::WAIT_US as f64 / 1000.0 * 0.9 && ms < 100.0, "waited {ms} ms");
    assert_eq!(r.in_flight(), 0);
}

/// fallback: a setup refused (a seccomp filter on io_uring_setup, as a container's), a refusal by any other cause, and a
/// ring that fails at run time: plain sends, said in /healthz, every byte still sent
#[test]
fn uring_fallback() {
    // a real refusal: this thread only, EPERM for io_uring_setup (425 on x86_64 and aarch64)
    let h = std::thread::spawn(|| {
        #[repr(C)]
        struct F {
            code: u16,
            jt: u8,
            jf: u8,
            k: u32,
        }
        #[repr(C)]
        struct P {
            len: u16,
            f: *const F,
        }
        let prog = [
            F { code: 0x20, jt: 0, jf: 0, k: 0 },                     // ld [nr]
            F { code: 0x15, jt: 0, jf: 1, k: 425 },                   // jeq io_uring_setup
            F { code: 0x06, jt: 0, jf: 0, k: 0x0005_0000 | libc::EPERM as u32 }, // ret ERRNO(EPERM)
            F { code: 0x06, jt: 0, jf: 0, k: 0x7fff_0000 },           // ret ALLOW
        ];
        let p = P { len: 4, f: prog.as_ptr() };
        unsafe {
            assert_eq!(libc::prctl(libc::PR_SET_NO_NEW_PRIVS, 1, 0, 0, 0), 0);
            assert_eq!(libc::prctl(libc::PR_SET_SECCOMP, 2, &p as *const P), 0);
        }
        sendring::init(true, None);
        (sendring::on(), health())
    });
    let (on, h) = h.join().unwrap();
    assert!(!on);
    assert_eq!(h["sendPath"], "plain");
    let why = h["sendPathWhy"].as_str().unwrap();
    assert!(why.contains("io_uring setup refused: EPERM") && why.contains("TB_URING=1"), "{why}");
    // a refusal by another cause (test hook), then a run-time failure: plain, every byte sent
    sendring::tests::REFUSE.with(|r| *r.borrow_mut() = Some("io_uring setup refused: ENOMEM, a test's".into()));
    sendring::init(true, None);
    sendring::tests::REFUSE.with(|r| *r.borrow_mut() = None);
    assert!(!sendring::on());
    assert!(health()["sendPathWhy"].as_str().unwrap().contains("ENOMEM"));
    let poll = Poll::new().unwrap();
    on_by_env();
    let (mut conns, cl) = pairs(5, &poll, false);
    let mut at = vec![0u64; 5];
    for i in 0..5 {
        add(&mut conns, &mut at, i, 3000);
    }
    sendring::tests::FAIL_NEXT.with(|f| f.set(true));
    assert!(tick(&mut conns, &poll, 1), "this tick began on io_uring");
    assert!(!sendring::on(), "off for the process after a run-time failure");
    let h = health();
    assert_eq!(h["sendPath"], "plain");
    assert!(h["sendPathWhy"].as_str().unwrap().contains("until a restart"), "{h}");
    assert_eq!(h["sendTick"]["falls"], 1);
    for i in 0..5 {
        add(&mut conns, &mut at, i, 2000);
    }
    assert!(!tick(&mut conns, &poll, 2));
    // (a Lost send, test hook: its buffer leaked, its socket closed; the others sent)
    on_by_env();
    let (mut c2, cl2) = pairs(3, &poll, false);
    let mut at2 = vec![0u64; 3];
    for i in 0..3 {
        add(&mut c2, &mut at2, i, 100);
    }
    sendring::tests::FAKE_LOST.with(|f| f.set(Some(0)));
    tick(&mut c2, &poll, 1);
    let h = health();
    assert_eq!(h["sendTick"]["lost"], 1, "{h}");
    assert_eq!(h["sendPath"], "plain");
    let lost: Vec<bool> = c2.iter().map(|c| c.as_ref().unwrap().closing).collect();
    assert_eq!(lost.iter().filter(|x| **x).count(), 1, "the Lost send's socket alone is closed");
    for c in conns.iter_mut().chain(c2.iter_mut()) {
        let _ = c.as_mut().unwrap().sock.shutdown(Shutdown::Write);
    }
    for (i, mut c) in cl.into_iter().enumerate() {
        let mut v = vec![];
        c.read_to_end(&mut v).unwrap();
        assert_eq!(v.len() as u64, at[i]);
        assert!(v.iter().enumerate().all(|(p, &x)| x == pat(i, p as u64)));
    }
    drop(cl2);
}

/// the flag file turns io_uring on and off without a restart, both ways, while 64 sockets get bytes every tick and
/// readers check every byte; a missing file leaves the setting (TB_URING) in charge
#[test]
fn uring_flag_file_toggle_under_load() {
    let d = std::env::temp_dir().join(format!("tb-uring-toggle-{}", std::process::id()));
    let _ = std::fs::create_dir_all(&d);
    let f = d.join("uring");
    let _ = std::fs::remove_file(&f);
    // (the flag file's reads on a test clock, one TICK a tick: read at ticks 600, 1200, ...)
    const FT: u64 = 600;
    let t0 = Instant::now();
    sendring::tests::CLOCK.with(|c| c.set(Some(t0)));
    sendring::init(false, Some(f.clone()));
    assert!(!sendring::on());
    let mut poll = Poll::new().unwrap();
    let mut ev = Events::with_capacity(256);
    let (mut conns, cl) = pairs(64, &poll, false);
    let stop = Arc::new(AtomicBool::new(false));
    let rd = readers(cl, stop.clone());
    let mut at = vec![0u64; 64];
    let mut paths = vec![];
    let n = 12 * FT;
    for t in 1..=n {
        sendring::tests::CLOCK.with(|c| c.set(Some(t0 + TICK * t as u32)));
        // (just before every second check the file says the other word; the last one removes it)
        if t % (2 * FT) == FT - 1 {
            let k = t / (2 * FT);
            if k == 5 {
                std::fs::remove_file(&f).unwrap();
            } else {
                std::fs::write(&f, if k % 2 == 0 { "on\n" } else { "off\n" }).unwrap();
            }
        }
        for i in 0..64 {
            add(&mut conns, &mut at, i, 50 + ((t as usize + i * 31) % 200));
        }
        let u = tick(&mut conns, &poll, t);
        if paths.last() != Some(&u) {
            paths.push(u);
        }
        writable(&mut conns, &mut poll, &mut ev);
    }
    // plain, on, off, on, off, on, then plain again with the file gone (TB_URING unset)
    assert_eq!(paths, vec![false, true, false, true, false, true, false], "paths taken");
    for _ in 0..400 {
        if conns.iter().all(|c| c.as_ref().unwrap().out.is_empty()) {
            break;
        }
        std::thread::sleep(Duration::from_millis(5));
        writable(&mut conns, &mut poll, &mut ev);
    }
    for c in conns.iter_mut() {
        let c = c.as_mut().unwrap();
        assert!(!c.closing);
        let _ = c.sock.shutdown(Shutdown::Write);
    }
    stop.store(true, Ordering::Relaxed);
    for (i, r) in rd.into_iter().enumerate() {
        assert_eq!(r.join().unwrap(), Ok(at[i]), "socket {i}");
    }
    let h = health();
    assert!(h["sendTick"]["uring"]["ticks"].as_u64().unwrap() >= 3 * FT);
    assert!(h["sendTick"]["plain"]["ticks"].as_u64().unwrap() >= 3 * FT);
    sendring::tests::CLOCK.with(|c| c.set(None));
    let _ = std::fs::remove_dir_all(&d);
}

/// uring-02: the room loop's own shape (net.rs serve): ticks due every TICK, run a little late, each passing `st.ticks`
/// to tick_sends, and report() (which zeroes st.ticks) checked after the tick block and on the socket turns between
/// ticks once 10 s have passed since the last report. On that shape the flag file is read within FLAG_EVERY and one tick
/// of each write, both ways and with the file removed, with `socks` players getting bytes every tick (every byte once,
/// in order) or with none. Before uring-02 the read keyed on st.ticks reaching 600, which report() prevents.
fn flag_on_loop_clock(socks: usize) {
    let d = std::env::temp_dir().join(format!("tb-uring-clock-{}-{socks}", std::process::id()));
    let _ = std::fs::create_dir_all(&d);
    let f = d.join("uring");
    let _ = std::fs::remove_file(&f);
    let t0 = Instant::now();
    let set = |t: Instant| sendring::tests::CLOCK.with(|c| c.set(Some(t)));
    set(t0);
    // (as the live unit: TB_URING=1, no flag file)
    sendring::init(true, Some(f.clone()));
    assert!(sendring::on(), "io_uring refused on this kernel: {:?}", health());
    let mut poll = Poll::new().unwrap();
    let mut ev = Events::with_capacity(256);
    let (mut conns, cl) = pairs(socks, &poll, false);
    let stop = Arc::new(AtomicBool::new(false));
    let rd = readers(cl, stop.clone());
    let mut at = vec![0u64; socks];
    let mut st = Stats { work: vec![], late: vec![], since: t0, ticks: 0 };
    let mut since = t0;
    // (the file's words in turn, each written this many ticks after the path last changed: 1 is the tick after a read,
    // the longest wait; None removes it and the setting, TB_URING=1, decides again)
    let plan: [(Option<&str>, bool, u64); 4] = [(Some("off\n"), false, 190), (Some("on\n"), true, 1), (Some("0"), false, 333), (None, true, 599)];
    let (mut step, mut wrote_at, mut changed_at, mut was) = (0usize, None::<Instant>, 0u64, true);
    let mut waits = vec![];
    let mut k = 0u64;
    while step < plan.len() {
        k += 1;
        assert!(k < 20_000, "flag file not read: step {step}, {waits:?}");
        let due = t0 + TICK * k as u32;
        // (a socket turn half way to the tick: with players the loop turns on every event; report() as serve checks it)
        if socks > 0 {
            let mid = due - TICK / 2;
            set(mid);
            if mid.saturating_duration_since(since) >= Duration::from_secs(10) {
                report(&mut st, 1, socks, t0);
                since = mid;
            }
        }
        // (the tick, 0.3 ms late; its file write, if due, comes first)
        let now = due + Duration::from_micros(300);
        set(now);
        if wrote_at.is_none() && k - changed_at == plan[step].2 {
            match plan[step].0 {
                Some(w) => std::fs::write(&f, w).unwrap(),
                None => std::fs::remove_file(&f).unwrap(),
            }
            wrote_at = Some(now);
        }
        for i in 0..socks {
            add(&mut conns, &mut at, i, 50 + ((k as usize + i * 31) % 200));
        }
        let u = tick(&mut conns, &poll, st.ticks);
        st.ticks += 1;
        if u != was {
            let w = wrote_at.take().expect("the path changed with no write");
            assert_eq!(u, plan[step].1, "step {step}");
            let waited = now - w;
            assert!(waited <= sendring::FLAG_EVERY + TICK, "step {step}: read {waited:?} after the write");
            waits.push(waited.as_millis());
            was = u;
            changed_at = k;
            step += 1;
        }
        writable(&mut conns, &mut poll, &mut ev);
        // (the turn right after the tick block)
        if now.saturating_duration_since(since) >= Duration::from_secs(10) {
            report(&mut st, 1, socks, t0);
            since = now;
        }
        assert!(st.ticks <= 600, "report() let st.ticks reach {}", st.ticks);
    }
    assert_eq!(waits.len(), 4, "path changes: {waits:?}");
    for _ in 0..400 {
        if conns.iter().all(|c| c.as_ref().unwrap().out.is_empty()) {
            break;
        }
        std::thread::sleep(Duration::from_millis(5));
        writable(&mut conns, &mut poll, &mut ev);
    }
    for c in conns.iter_mut() {
        let c = c.as_mut().unwrap();
        assert!(!c.closing);
        let _ = c.sock.shutdown(Shutdown::Write);
    }
    stop.store(true, Ordering::Relaxed);
    for (i, r) in rd.into_iter().enumerate() {
        assert_eq!(r.join().unwrap(), Ok(at[i]), "socket {i}");
    }
    sendring::tests::CLOCK.with(|c| c.set(None));
    let _ = std::fs::remove_dir_all(&d);
}

#[test]
fn uring_flag_read_on_its_own_clock_with_players() {
    flag_on_loop_clock(64);
}

#[test]
fn uring_flag_read_on_its_own_clock_with_none() {
    flag_on_loop_clock(0);
}
