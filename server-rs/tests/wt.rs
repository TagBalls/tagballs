//! WebTransport on `tb-rooms serve` (src/wt.rs, src/lossy.rs), with a WebTransport client of the same stack
//! (web-transport-quinn) and a WebSocket by hand. It starts the real binary with a certificate of its own (openssl),
//! a random host key and ports found free at run time, and checks what a page sees:
//! the offer (the port and the certificate's hash) only to a page that says it can dial; a session with the join's own
//! ticket (up=1) taking over the WebSocket's seat quietly; init on the stream; snapshots as datagrams; inputs as
//! datagrams acknowledged in the snapshots; acked deltas on the tick the page acknowledged, a key frame once that is
//! older than the ring; the stream's path for snapshots too big for a datagram (TB_WT_DG_MAX); a wrong ticket refused;
//! a move for nobody's seat; a message too big; the guard's limit for one address; a renewed certificate read again
//! without dropping the open session; and no listener (no certificate): no offer, wt false.
//! (tools/wt-check.ts runs a page's session with the page's own expander against this and the Node room.)
//! Then the limits under it (wt.rs): a plain WebSocket saying up=1 is a join like any other, and a ticket used again
//! is refused whatever it says (only the handover key makes a handover); an address must prove
//! itself (Retry) before any handshake work; a connection that never sends CONNECT is gone in 5 s and can't open more
//! streams or fill more than its windows meanwhile; oversized datagrams and a flood end the session; one address past
//! its connection limit is refused before the handshake; the listener's counts come back to nothing.
//! `wt_soak` (TB_WT_SOAK=<seconds>, 180 say): 500 clients opening and closing sessions with every kind of abuse above
//! while four pages play: the process's memory and descriptors stay bounded and the pages' snapshots keep coming.
//! It needs a base recording: TB_WT_BASE=<base.game.shapes.json> (as the tools' second argument); without it the test
//! says so and passes.
#[allow(dead_code)]
// (ticket.rs logs through logq.rs's macros)
#[macro_use]
#[path = "../src/logq.rs"]
mod logq;
#[path = "../src/ticket.rs"]
mod ticket;

use std::io::{BufRead, Read, Write};
use std::process::{Child, Command, Stdio};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use web_transport_quinn::quinn;
use web_transport_quinn::{ClientBuilder, RecvStream, SendStream, Session, SessionError, WebTransportError};

struct Kid(Child, Arc<Mutex<String>>);
impl Drop for Kid {
    fn drop(&mut self) {
        let _ = self.0.kill();
        let _ = self.0.wait();
    }
}
fn free_tcp() -> u16 {
    std::net::TcpListener::bind("127.0.0.1:0").unwrap().local_addr().unwrap().port()
}
fn free_udp() -> u16 {
    std::net::UdpSocket::bind("127.0.0.1:0").unwrap().local_addr().unwrap().port()
}
fn wait(what: &str, ms: u64, mut f: impl FnMut() -> bool) {
    let t = Instant::now();
    while !f() {
        assert!(t.elapsed() < Duration::from_millis(ms), "timed out: {what}");
        std::thread::sleep(Duration::from_millis(20));
    }
}
fn serve(base: &str, key: &str, udp: u16, env: &[(&str, String)]) -> (Kid, u16) {
    let port = free_tcp();
    let mut c = Command::new(env!("CARGO_BIN_EXE_tb-rooms"));
    c.args(["serve", &port.to_string(), "-", base]).env("ROOM_HOST_KEY", key).env("REGION", "wnam").env("TB_RANKED", "0").env("WT_PORT", udp.to_string()).env("WT_BIND", "127.0.0.1").env("TB_WT_HASH", "1").env_remove("WORLD_URL").env_remove("TB_BRAIN_URL").env_remove("WT_CERT").env_remove("WT_KEY").env_remove("TB_WT");
    for (k, v) in env {
        c.env(k, v);
    }
    let mut child = c.stdout(Stdio::piped()).stderr(Stdio::null()).spawn().expect("tb-rooms");
    let log = Arc::new(Mutex::new(String::new()));
    let (l2, out) = (log.clone(), child.stdout.take().unwrap());
    std::thread::spawn(move || {
        for line in std::io::BufReader::new(out).lines().map_while(Result::ok) {
            l2.lock().unwrap().push_str(&(line + "\n"));
        }
    });
    let kid = Kid(child, log);
    wait("serving", 15_000, || kid.1.lock().unwrap().contains("serving"));
    (kid, port)
}
fn healthz(port: u16) -> serde_json::Value {
    let mut s = std::net::TcpStream::connect(("127.0.0.1", port)).unwrap();
    s.write_all(b"GET /healthz HTTP/1.1\r\nHost: x\r\n\r\n").unwrap();
    let mut b = String::new();
    let _ = s.read_to_string(&mut b);
    serde_json::from_str(b.split("\r\n\r\n").nth(1).unwrap_or("")).unwrap_or(serde_json::Value::Null)
}
fn ticket_for(key: &str, room: &str, exp_ms: f64) -> String {
    let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_millis() as f64;
    ticket::sign(key, &serde_json::json!({ "room": room, "region": "wnam", "user": null, "matched": true, "exp": now + exp_ms }).to_string())
}

/// a page's WebSocket, by hand
struct Ws {
    s: std::net::TcpStream,
    buf: Vec<u8>,
    texts: Vec<String>,
    closed: bool,
    /// the close frame's payload (code and reason)
    close: Vec<u8>,
}
impl Ws {
    fn open(port: u16, q: &str) -> Ws {
        Ws::open_from(port, q, None)
    }
    /// as a browser on the site `origin` would (its Origin header)
    fn open_from(port: u16, q: &str, origin: Option<&str>) -> Ws {
        let mut s = std::net::TcpStream::connect(("127.0.0.1", port)).unwrap();
        let o = origin.map_or(String::new(), |o| format!("Origin: {o}\r\n"));
        s.write_all(format!("GET /ws?{q} HTTP/1.1\r\nHost: x\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: dGVzdHRlc3R0ZXN0dGVzdA==\r\n{o}\r\n").as_bytes()).unwrap();
        s.set_read_timeout(Some(Duration::from_millis(20))).unwrap();
        let mut w = Ws { s, buf: vec![], texts: vec![], closed: false, close: vec![] };
        wait("the WebSocket's handshake", 5000, || {
            w.fill();
            w.buf.windows(4).any(|x| x == b"\r\n\r\n")
        });
        let e = w.buf.windows(4).position(|x| x == b"\r\n\r\n").unwrap();
        assert!(w.buf.starts_with(b"HTTP/1.1 101"));
        w.buf.drain(..e + 4);
        w
    }
    fn fill(&mut self) {
        let mut t = [0u8; 65536];
        match self.s.read(&mut t) {
            Ok(0) => self.closed = true,
            Ok(n) => self.buf.extend_from_slice(&t[..n]),
            Err(_) => {}
        }
    }
    fn send(&mut self, text: &str) {
        let b = text.as_bytes();
        let mut f = vec![0x81];
        if b.len() < 126 {
            f.push(0x80 | b.len() as u8);
        } else {
            f.push(0x80 | 126);
            f.extend_from_slice(&(b.len() as u16).to_be_bytes());
        }
        f.extend_from_slice(&[0, 0, 0, 0]);
        f.extend_from_slice(b);
        self.s.write_all(&f).unwrap();
    }
    /// what has come: text messages kept, snapshots dropped, a close frame noted
    fn pump(&mut self) {
        self.fill();
        loop {
            let b = &self.buf;
            if b.len() < 2 {
                return;
            }
            let (mut len, mut o) = ((b[1] & 127) as usize, 2);
            if len == 126 {
                if b.len() < 4 {
                    return;
                }
                len = u16::from_be_bytes([b[2], b[3]]) as usize;
                o = 4;
            } else if len == 127 {
                if b.len() < 10 {
                    return;
                }
                len = u64::from_be_bytes(b[2..10].try_into().unwrap()) as usize;
                o = 10;
            }
            if b.len() < o + len {
                return;
            }
            match b[0] & 15 {
                1 => self.texts.push(String::from_utf8_lossy(&b[o..o + len]).into_owned()),
                8 => {
                    self.closed = true;
                    self.close = b[o..o + len].to_vec();
                }
                _ => {}
            }
            self.buf.drain(..o + len);
        }
    }
    fn first(&mut self, t: &str, ms: u64) -> serde_json::Value {
        let mut got = None;
        wait(t, ms, || {
            self.pump();
            got = self.texts.iter().filter_map(|m| serde_json::from_str::<serde_json::Value>(m).ok()).find(|m| m["t"] == t);
            got.is_some()
        });
        got.unwrap()
    }
}

/// a page's session: its stream's messages read as roomTransport.ts frames them
/// a page's handover address (wtSocket.ts wtUrl): the key its WebSocket was given, in place of the ticket. Only a
/// session that names it is that page's handover (ticket.rs TicketUses)
fn hand(ws: &mut Ws, q: &str) -> String {
    let k = ws.first("wtk", 5000)["k"].as_str().unwrap_or("").to_string();
    assert!(!k.is_empty(), "a handover key for the WebSocket's join");
    format!("wk={k}&{}", q.split('&').filter(|kv| !kv.starts_with("t=")).collect::<Vec<_>>().join("&"))
}
struct Page {
    s: Session,
    send: SendStream,
    recv: RecvStream,
    buf: Vec<u8>,
}
fn frame(kind: u8, body: &[u8]) -> Vec<u8> {
    let mut f = vec![kind];
    f.extend_from_slice(&(body.len() as u32).to_le_bytes());
    f.extend_from_slice(body);
    f
}
/// a session dialed (no stream opened)
async fn dial(udp: u16, q: &str, hash: &[u8]) -> Result<Session, String> {
    let client = ClientBuilder::new().with_server_certificate_hashes(vec![hash.to_vec()]).map_err(|e| e.to_string())?;
    dial_with(&client, udp, q).await
}
async fn dial_with(client: &web_transport_quinn::Client, udp: u16, q: &str) -> Result<Session, String> {
    let url: url::Url = format!("https://127.0.0.1:{udp}/ws?{q}").parse().unwrap();
    tokio::time::timeout(Duration::from_secs(5), client.connect(url)).await.map_err(|_| "timed out".to_string())?.map_err(|e| e.to_string())
}

/// a QUIC client of its own (any certificate taken: the tests' servers are this test's), for connections that stop
/// short of a WebTransport session, and one UDP socket for many sessions
#[derive(Debug)]
struct AnyCert(Arc<rustls::crypto::CryptoProvider>);
impl rustls::client::danger::ServerCertVerifier for AnyCert {
    fn verify_server_cert(&self, _: &rustls::pki_types::CertificateDer<'_>, _: &[rustls::pki_types::CertificateDer<'_>], _: &rustls::pki_types::ServerName<'_>, _: &[u8], _: rustls::pki_types::UnixTime) -> Result<rustls::client::danger::ServerCertVerified, rustls::Error> {
        Ok(rustls::client::danger::ServerCertVerified::assertion())
    }
    fn verify_tls12_signature(&self, m: &[u8], c: &rustls::pki_types::CertificateDer<'_>, d: &rustls::DigitallySignedStruct) -> Result<rustls::client::danger::HandshakeSignatureValid, rustls::Error> {
        rustls::crypto::verify_tls12_signature(m, c, d, &self.0.signature_verification_algorithms)
    }
    fn verify_tls13_signature(&self, m: &[u8], c: &rustls::pki_types::CertificateDer<'_>, d: &rustls::DigitallySignedStruct) -> Result<rustls::client::danger::HandshakeSignatureValid, rustls::Error> {
        rustls::crypto::verify_tls13_signature(m, c, d, &self.0.signature_verification_algorithms)
    }
    fn supported_verify_schemes(&self) -> Vec<rustls::SignatureScheme> {
        self.0.signature_verification_algorithms.supported_schemes()
    }
}
struct Raw {
    ep: quinn::Endpoint,
    cfg: quinn::ClientConfig,
    wt: web_transport_quinn::Client,
}
impl Raw {
    fn new() -> Raw {
        let provider = Arc::new(rustls::crypto::ring::default_provider());
        let mut tls = rustls::ClientConfig::builder_with_provider(provider.clone()).with_protocol_versions(&[&rustls::version::TLS13]).unwrap().dangerous().with_custom_certificate_verifier(Arc::new(AnyCert(provider))).with_no_client_auth();
        tls.alpn_protocols = vec![b"h3".to_vec()];
        let cfg = quinn::ClientConfig::new(Arc::new(quinn::crypto::rustls::QuicClientConfig::try_from(tls).unwrap()));
        let ep = quinn::Endpoint::client("0.0.0.0:0".parse().unwrap()).unwrap();
        Raw { wt: web_transport_quinn::Client::new(ep.clone(), cfg.clone()), ep, cfg }
    }
    /// a QUIC connection with HTTP/3's name and nothing said on it
    async fn quic(&self, udp: u16) -> Result<quinn::Connection, String> {
        let c = self.ep.connect_with(self.cfg.clone(), format!("127.0.0.1:{udp}").parse().unwrap(), "localhost").map_err(|e| e.to_string())?;
        tokio::time::timeout(Duration::from_secs(5), c).await.map_err(|_| "timed out".to_string())?.map_err(|e| e.to_string())
    }
}
fn rss_mb(pid: u32) -> f64 {
    let o = Command::new("ps").args(["-o", "rss=", "-p", &pid.to_string()]).output().unwrap();
    String::from_utf8_lossy(&o.stdout).trim().parse::<f64>().unwrap_or(0.0) / 1024.0
}
fn fds(pid: u32) -> usize {
    match std::fs::read_dir(format!("/proc/{pid}/fd")) {
        Ok(d) => d.count(),
        Err(_) => Command::new("lsof").args(["-p", &pid.to_string()]).output().map_or(0, |o| String::from_utf8_lossy(&o.stdout).lines().count().saturating_sub(1)),
    }
}
/// the session's close as the page reads it: the code and reason
async fn closed(s: &Session) -> (u32, String) {
    match tokio::time::timeout(Duration::from_secs(6), s.closed()).await {
        Ok(SessionError::WebTransportError(WebTransportError::Closed(c, r))) => (c, r),
        Ok(e) => (0, format!("{e}")),
        Err(_) => (0, "still open".into()),
    }
}
impl Page {
    async fn open(udp: u16, q: &str, hash: &[u8]) -> Result<Page, String> {
        let s = dial(udp, q, hash).await?;
        let (send, recv) = s.open_bi().await.map_err(|e| e.to_string())?;
        Ok(Page { s, send, recv, buf: vec![] })
    }
    async fn say(&mut self, text: &str) {
        let _ = self.send.write_all(&frame(0, text.as_bytes())).await;
    }
    /// the next message on the stream (0 text, 1 binary), or None when it ends or nothing comes in `ms`
    async fn next(&mut self, ms: u64) -> Option<(u8, Vec<u8>)> {
        loop {
            if self.buf.len() >= 5 {
                let len = u32::from_le_bytes(self.buf[1..5].try_into().unwrap()) as usize;
                if self.buf.len() >= 5 + len {
                    let m = (self.buf[0], self.buf[5..5 + len].to_vec());
                    self.buf.drain(..5 + len);
                    return Some(m);
                }
            }
            let mut t = vec![0u8; 65536];
            match tokio::time::timeout(Duration::from_millis(ms), self.recv.read(&mut t)).await {
                Ok(Ok(Some(n))) => self.buf.extend_from_slice(&t[..n]),
                _ => return None,
            }
        }
    }
    async fn text(&mut self, t: &str) -> serde_json::Value {
        for _ in 0..400 {
            match self.next(3000).await {
                Some((0, b)) => {
                    let m: serde_json::Value = serde_json::from_slice(&b).unwrap_or_default();
                    if m["t"] == t {
                        return m;
                    }
                }
                Some(_) => {}
                None => break,
            }
        }
        panic!("no {t} on the stream");
    }
    async fn datagram(&self, ms: u64) -> Option<Vec<u8>> {
        tokio::time::timeout(Duration::from_millis(ms), self.s.read_datagram()).await.ok()?.ok().map(|b| b.to_vec())
    }
}
fn cert(dir: &std::path::Path, name: &str) -> Vec<u8> {
    let ok = Command::new("openssl")
        .args(["req", "-new", "-x509", "-nodes", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:prime256v1", "-days", "10", "-subj", "/CN=localhost", "-addext", "subjectAltName=DNS:localhost,IP:127.0.0.1", "-keyout"])
        .arg(dir.join(format!("{name}.key")))
        .arg("-out")
        .arg(dir.join(format!("{name}.pem")))
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status()
        .map_or(false, |s| s.success());
    assert!(ok, "openssl made no certificate");
    let pem = std::fs::read_to_string(dir.join(format!("{name}.pem"))).unwrap();
    let b64: String = pem.lines().filter(|l| !l.starts_with("-----")).collect();
    let der = b64d(&b64);
    ticket::sha256(&[&der]).to_vec()
}
fn b64d(s: &str) -> Vec<u8> {
    let mut out = vec![];
    let (mut acc, mut bits) = (0u32, 0);
    for c in s.bytes() {
        let v = match c {
            b'A'..=b'Z' => c - b'A',
            b'a'..=b'z' => c - b'a' + 26,
            b'0'..=b'9' => c - b'0' + 52,
            b'+' => 62,
            b'/' => 63,
            _ => continue,
        };
        acc = acc << 6 | v as u32;
        bits += 6;
        if bits >= 8 {
            bits -= 8;
            out.push((acc >> bits) as u8);
            acc &= (1 << bits) - 1;
        }
    }
    out
}

/// The page's messages up by the session's pipe (wt-eff-10, srv1208 r2): one server for a test, pipe on (the default),
/// the per-address guard off (every page here is one address; the read limits and the message budget stay on).
/// Pages join as a page does: WebSocket, then the handover key. None when TB_WT_BASE is not set (the test is skipped).
struct UpRig {
    srv: Kid,
    port: u16,
    udp: u16,
    key: String,
    hash: Vec<u8>,
    dir: std::path::PathBuf,
    wss: Vec<Ws>,
}
impl UpRig {
    fn new(name: &str) -> Option<UpRig> {
        let Ok(base) = std::env::var("TB_WT_BASE") else {
            eprintln!("{name} skipped: set TB_WT_BASE=<base.game.shapes.json> (a base recording, as the tools take)");
            return None;
        };
        let dir = std::env::temp_dir().join(format!("tb-{name}-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let hash = cert(&dir, "a");
        let live = |n: &str| dir.join(n).to_str().unwrap().to_string();
        let key = ticket::b64u(&ticket::sha256(&[format!("{:?}{}{name}", Instant::now(), std::process::id()).as_bytes()])) + "0123456789";
        let udp = free_udp();
        let env = vec![("WT_CERT", live("a.pem")), ("WT_KEY", live("a.key")), ("TB_HOST_GUARD", "0".to_string())];
        let (srv, port) = serve(&base, &key, udp, &env);
        wait("the listener", 5000, || srv.1.lock().unwrap().contains("WebTransport on udp"));
        Some(UpRig { srv, port, udp, key, hash, dir, wss: vec![] })
    }
    async fn join(&mut self, room: &str, gid: &str) -> Page {
        let q = format!("t={}&gid={gid}", ticket_for(&self.key, room, 60_000.0));
        let mut ws = Ws::open(self.port, &q);
        ws.first("init", 5000);
        let k = hand(&mut ws, &q);
        let mut p = Page::open(self.udp, &format!("{k}&room={room}&up=1"), &self.hash).await.expect("page");
        self.wss.push(ws);
        p.text("init").await;
        p
    }
}
impl Drop for UpRig {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.dir);
    }
}
fn up_input(seq: u32) -> Vec<u8> {
    let mut b = vec![1u8];
    b.extend_from_slice(&seq.to_le_bytes());
    b.push((seq % 3) as u8);
    b
}
/// the highest input the room acknowledged in `ms`
async fn up_acked(p: &Page, ms: u64) -> u32 {
    let t = Instant::now();
    let mut acked = 0u32;
    while t.elapsed() < Duration::from_millis(ms) {
        if let Some(d) = p.datagram(50).await {
            if d[0] == 2 && d.len() >= 9 {
                acked = acked.max(u32::from_le_bytes(d[5..9].try_into().unwrap()));
            }
        }
    }
    acked
}
/// one ping's answer: right, and its time in ms
async fn up_ping(p: &mut Page, c: u32) -> (bool, f64) {
    let t = Instant::now();
    p.say(&format!(r#"{{"t":"ping","c":{c}}}"#)).await;
    let m = p.text("pong").await;
    (m["c"] == c, t.elapsed().as_secs_f64() * 1000.0)
}
/// what the kernel holds for the room's loopback sockets now (KB; queued to read and to send, both ends; Linux `ss`,
/// else 0): the old path's backlog (TB_WT_UP=0), for comparing with the pipe's
fn loop_kb(port: u16) -> f64 {
    let f = format!("( sport = :{port} or dport = :{port} )");
    let Ok(o) = Command::new("ss").args(["-tmnH", "state", "established", &f]).output() else { return 0.0 };
    let txt = String::from_utf8_lossy(&o.stdout).to_string();
    let field = |m: &str, k: &str| m.split(',').find_map(|x| x.strip_prefix(k).and_then(|v| v.parse::<f64>().ok())).unwrap_or(0.0);
    txt.split("skmem:(").skip(1).map(|m| m.split(')').next().unwrap_or("")).map(|m| field(m, "r") + field(m, "w")).sum::<f64>() / 1024.0
}
fn up_rt() -> tokio::runtime::Runtime {
    tokio::runtime::Builder::new_multi_thread().worker_threads(4).enable_all().build().unwrap()
}

/// Guards the pipe's order: stream messages and input datagrams that reach the pipe all at once (the server stopped
/// 250 ms while 100 go) and at full speed are each read once, in order; the room's input ack reaches the last input.
/// It guards the order of the pipe's reads (UP_TAKE chunks), not srv1208's close fix: it passes on the build before
/// that fix too (wt_up_close_keeps_last guards the close). About 6 s (Linux and the Mac: SIGSTOP)
#[test]
fn wt_up_order() {
    let Some(mut rig) = UpRig::new("wt_up_order") else { return };
    let pid = rig.srv.0.id().to_string();
    up_rt().block_on(async {
        let mut p = rig.join("pub-wnam-ctf-uporder", "uporderpage01").await;
        let (mut c, mut seq) = (0u32, 9000u32);
        // (the room's message budget: 120 at once, 40 a second, guard.rs; every frame and datagram counts)
        let _ = Command::new("kill").args(["-STOP", &pid]).status();
        for i in 0..100u32 {
            if i % 5 < 3 {
                c += 1;
                p.say(&format!(r#"{{"t":"ping","c":{c}}}"#)).await;
            } else {
                seq += 1;
                let _ = p.s.send_datagram(up_input(seq).into());
            }
        }
        tokio::time::sleep(Duration::from_millis(250)).await;
        let _ = Command::new("kill").args(["-CONT", &pid]).status();
        tokio::time::sleep(Duration::from_millis(3000)).await;
        for i in 0..40u32 {
            if i % 2 == 0 {
                c += 1;
                p.say(&format!(r#"{{"t":"ping","c":{c}}}"#)).await;
            } else {
                seq += 1;
                let _ = p.s.send_datagram(up_input(seq).into());
            }
        }
        let mut got = vec![];
        let dl = Instant::now();
        while dl.elapsed() < Duration::from_secs(6) && got.len() < c as usize {
            let Some(m) = p.next(500).await else { continue };
            let v: serde_json::Value = if m.0 == 0 { serde_json::from_slice(&m.1).unwrap_or_default() } else { continue };
            if v["t"] == "pong" {
                got.push(v["c"].as_u64().unwrap_or(0) as u32);
            }
        }
        assert_eq!(got, (1..=c).collect::<Vec<_>>(), "every pong once, in order");
        while p.datagram(5).await.is_some() {}
        for _ in 0..10 {
            seq += 1;
            let _ = p.s.send_datagram(up_input(seq).into());
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
        let acked = up_acked(&p, 600).await;
        assert!(acked >= seq, "the input ack reaches the last input: {acked} of {seq}");
        assert!(p.s.close_reason().is_none(), "the page is still open: {:?}", p.s.close_reason());
    });
}

/// Guards the pipe's bound: six pages each writing 40 x 3.8 KB pings at once (156 KB, more than the room reads at once)
/// and then flooding the stream (20 x 3.9 KB a second, inside the message budget) and 5 inputs a second: a neighbour's pings and inputs are not slowed, every
/// flooder stays open, and the pipe's own count (/healthz wtStats.upPeak, the most one pipe up held, exact to the byte)
/// reaches the cap and never passes UP_MOST, 64 KB (a 256 KB cap fails it); once the pages are gone every pipe's
/// memory is given back (wtStats.upMem 0). Process memory is a gross-leak check only: ps moves in allocator steps of
/// about 2 MB (0.34 MB a flooder), far coarser than the cap, so the limit is 3 MB a flooder (18 MB for six), nine steps
/// over the noise; it catches unbounded growth, not the cap (the 256 KB build, 1.5 to 1.8 MB a flooder, passes it).
/// About 10 s
#[test]
fn wt_up_flood_bound() {
    let Some(mut rig) = UpRig::new("wt_up_flood_bound") else { return };
    let pid = rig.srv.0.id();
    up_rt().block_on(async {
        let room = "pub-wnam-ctf-upflood";
        let mut p = rig.join(room, "upfloodpage01").await;
        let mut before = vec![];
        for c in 0..20u32 {
            let (ok, ms) = up_ping(&mut p, 1000 + c).await;
            assert!(ok);
            before.push(ms);
        }
        let rss0 = rss_mb(pid);
        let stop = Arc::new(std::sync::atomic::AtomicBool::new(false));
        let (mut floods, mut tasks) = (vec![], vec![]);
        for k in 0..6u32 {
            let Page { s, mut send, recv, .. } = rig.join(room, &format!("upflooder{k:03}")).await;
            let (s2, st) = (s.clone(), stop.clone());
            tasks.push(tokio::spawn(async move {
                let mut x = 50_000u32 * (k + 1);
                while !st.load(std::sync::atomic::Ordering::Relaxed) {
                    x += 1;
                    let _ = s2.send_datagram(up_input(x).into());
                    tokio::time::sleep(Duration::from_millis(200)).await;
                }
            }));
            let st = stop.clone();
            tasks.push(tokio::spawn(async move {
                let big = frame(0, format!(r#"{{"t":"upflood","pad":"{}"}}"#, "x".repeat(3900)).as_bytes());
                // (first 40 x 3.8 KB pings in one write, 156 KB: more than the room reads at once, so the pipe up fills
                // to its cap and the stream waits; the steady flood alone is read as it comes, about 16 KB held)
                let mut burst = vec![];
                for c in 0..40u32 {
                    burst.extend_from_slice(&frame(0, format!(r#"{{"t":"ping","c":{c},"pad":"{}"}}"#, "y".repeat(3800)).as_bytes()));
                }
                let _ = send.write_all(&burst).await;
                while !st.load(std::sync::atomic::Ordering::Relaxed) && send.write_all(&big).await.is_ok() {
                    tokio::time::sleep(Duration::from_millis(50)).await;
                }
            }));
            floods.push((s, recv));
        }
        let (mut peak, mut kpeak) = (rss0, 0.0f64);
        let up = |k: &str| healthz(rig.port)["wtStats"][k].as_u64().unwrap_or(u64::MAX);
        for _ in 0..6 {
            tokio::time::sleep(Duration::from_millis(1000)).await;
            peak = peak.max(rss_mb(pid));
            kpeak = kpeak.max(loop_kb(rig.port));
        }
        let up_peak = up("upPeak");
        let mut during = vec![];
        for c in 0..20u32 {
            let (ok, ms) = up_ping(&mut p, 2000 + c).await;
            assert!(ok);
            during.push(ms);
            tokio::time::sleep(Duration::from_millis(30)).await;
        }
        while p.datagram(5).await.is_some() {}
        let mut seq = 9000u32;
        for _ in 0..10 {
            seq += 1;
            let _ = p.s.send_datagram(up_input(seq).into());
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
        let acked = up_acked(&p, 400).await;
        peak = peak.max(rss_mb(pid));
        stop.store(true, std::sync::atomic::Ordering::Relaxed);
        for t in tasks {
            t.abort();
        }
        let open = floods.iter().filter(|(s, _)| s.close_reason().is_none()).count();
        for (s, _) in &floods {
            s.close(1000, b"");
        }
        p.s.close(1000, b"");
        let dl = Instant::now();
        let mut up_mem = up("upMem");
        while up_mem != 0 && dl.elapsed() < Duration::from_secs(6) {
            tokio::time::sleep(Duration::from_millis(100)).await;
            up_mem = up("upMem");
        }
        before.sort_by(|a, b| a.partial_cmp(b).unwrap());
        during.sort_by(|a, b| a.partial_cmp(b).unwrap());
        let per = (peak - rss0) / 6.0;
        eprintln!("wt_up_flood_bound: ping median {:.2} ms before, {:.2} during (max {:.2}); pipe up peak {up_peak} bytes (cap 65536), pipes' memory after {up_mem} bytes; rss {rss0:.1} -> peak {peak:.1} MB, {per:.2} MB a flooder; loopback sockets' kernel memory peak {kpeak:.0} KB; flooders open {open} of 6; ack {acked} of {seq}", before[10], during[10], during[19]);
        assert_eq!(open, 6, "every flooder stays open");
        assert!(during[10] <= before[10] + 5.0 && during[19] <= 100.0, "a neighbour's pings are not slowed");
        assert!(acked >= seq, "a neighbour's inputs reach the room: ack {acked} of {seq}");
        assert!(up_peak <= 64 * 1024, "a pipe up held {up_peak} bytes, past its cap of 65536");
        assert!(up_peak > 48 * 1024, "the flood fills a pipe up to near its cap: {up_peak} bytes");
        assert_eq!(up_mem, 0, "every pipe up's memory is given back once its session is gone");
        assert!(per <= 3.0, "the server's memory grows by {per:.2} MB a flooder (gross-leak check: at most 3 MB)");
    });
}

/// Guards srv1208 r2 P1-1: a page's last messages before it closes its session reach the room. 16 rooms, each a
/// watching page and a closing page; the closer sends 24 pings, then a chat line, and closes at once (0 ms); room 17's
/// page sends the same and stays open (the control). The watcher must see each closer's line once. Before the fix the
/// pipe dropped it 49 to 62 times in 80 (the socket's end read in the same turn as the pipe: handle drops a closing
/// socket's frames). About 8 s
#[test]
fn wt_up_close_keeps_last() {
    let Some(mut rig) = UpRig::new("wt_up_close_keeps_last") else { return };
    up_rt().block_on(async {
        let mut watchers = vec![];
        let mut keep = vec![];
        for r in 0..17u32 {
            let room = format!("pub-wnam-ctf-upclose{r}");
            watchers.push((r, rig.join(&room, &format!("upclosewatch{r:03}")).await));
            let mut q = rig.join(&room, &format!("upcloser{r:03}")).await;
            for i in 0..24u32 {
                q.say(&format!(r#"{{"t":"ping","c":{i}}}"#)).await;
            }
            // (a guest's chat: one line a network in 3 s a room, chat.rs: so one closer a room)
            q.say(&format!(r#"{{"t":"chat","text":"upclose{r}x"}}"#)).await;
            if r == 16 {
                keep.push(q);
            } else {
                q.s.close(1000, b"");
            }
        }
        tokio::time::sleep(Duration::from_millis(800)).await;
        let (mut lost, mut dup, mut control) = (vec![], 0u32, 0u32);
        for (r, w) in watchers.iter_mut() {
            let mut c = 0u32;
            let dl = Instant::now();
            while dl.elapsed() < Duration::from_millis(250) {
                let Some(m) = w.next(100).await else { continue };
                let v: serde_json::Value = if m.0 == 0 { serde_json::from_slice(&m.1).unwrap_or_default() } else { continue };
                if v["t"] == "chat" && v["text"] == format!("upclose{r}x") {
                    c += 1;
                }
            }
            dup += c.saturating_sub(1);
            if *r == 16 {
                control = c;
            } else if c == 0 {
                lost.push(*r);
            }
        }
        eprintln!("wt_up_close_keeps_last: lost {} of 16 {lost:?}; dup {dup}; control {control}", lost.len());
        assert_eq!(control, 1, "the control page's line arrives");
        assert!(lost.is_empty() && dup == 0, "a closing page's last line arrives once: lost in rooms {lost:?}, {dup} doubled");
    });
}

#[test]
fn wt_sessions() {
    let Ok(base) = std::env::var("TB_WT_BASE") else {
        eprintln!("wt_sessions skipped: set TB_WT_BASE=<base.game.shapes.json> (a base recording, as the tools take)");
        return;
    };
    let dir = std::env::temp_dir().join(format!("tb-wt-test-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    let (hash_a, hash_b) = (cert(&dir, "a"), cert(&dir, "b"));
    let live = |n: &str| dir.join(n).to_str().unwrap().to_string();
    std::fs::copy(dir.join("a.pem"), dir.join("cert.pem")).unwrap();
    std::fs::copy(dir.join("a.key"), dir.join("key.pem")).unwrap();
    let key = ticket::b64u(&ticket::sha256(&[format!("{:?}{}", Instant::now(), std::process::id()).as_bytes()])) + "0123456789";
    let rt = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
    let res = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
        rt.block_on(async {
            let t0 = Instant::now();
            let step = |what: &str| eprintln!("  wt_sessions: {what} ok at {:.1} s", t0.elapsed().as_secs_f64());
            let udp = free_udp();
            let (srv, port) = serve(&base, &key, udp, &[("WT_CERT", live("cert.pem")), ("WT_KEY", live("key.pem")), ("WT_RELOAD_MS", "300".into())]);
            wait("the listener", 5000, || srv.1.lock().unwrap().contains(&format!("WebTransport on udp {udp}")));
            assert_eq!(healthz(port)["wt"], true, "/healthz wt");
            let u = healthz(port)["totals"]["udp"].clone();
            assert!(u["rcvbuf"].as_u64().unwrap_or(0) > 0 && u["rcvbuf_asked"].as_u64() == Some(8 << 20) && u["sndbuf_asked"].as_u64() == Some(4 << 20), "totals.udp {u}");
            assert!(srv.1.lock().unwrap().contains("WebTransport UDP buffers: receive "), "the start line");
            let room = "pub-wnam-ctf-rswt1";
            // the offer: only to a page that says it can dial
            let q = format!("t={}&gid=rustwtpage0001", ticket_for(&key, room, 60_000.0));
            let mut ws = Ws::open(port, &q);
            ws.send(r#"{"t":"wire","v":4,"wt":1}"#);
            let init = ws.first("init", 5000);
            let wire = ws.first("wire", 5000);
            assert_eq!(wire["wt"]["port"], udp, "the offer's port: {wire}");
            assert_eq!(wire["wt"]["hash"].as_array().map(|a| a.iter().map(|x| x.as_u64().unwrap() as u8).collect::<Vec<_>>()), Some(hash_a.clone()), "the offer's hash");
            assert_eq!(wire["r"], 1);
            let mut ws2 = Ws::open(port, &format!("t={}&gid=rustwtpage0002", ticket_for(&key, room, 60_000.0)));
            ws2.send(r#"{"t":"wire","v":4}"#);
            assert!(ws2.first("wire", 5000).get("wt").is_none(), "no offer to a page that didn't say so");
            step("offer");
            // the move: the same seat, the WebSocket closed without a word
            let mut p = Page::open(udp, &format!("{}&room={room}&up=1", hand(&mut ws, &q)), &hash_a).await.expect("the session");
            let init2 = p.text("init").await;
            assert_eq!(init2["you"], init["you"], "the same seat");
            wait("the WebSocket's close", 3000, || {
                ws.pump();
                ws.closed
            });
            assert!(!ws.texts.iter().any(|m| m.contains("\"error\"")), "closed quietly: {:?}", ws.texts.last());
            let players = healthz(port)["players"].clone();
            step("move");
            // snapshots as datagrams (classic bodies: no wire hello yet), inputs as datagrams heard in their ack
            let mut ticks = vec![];
            let mut acked = 0u32;
            for i in 0..60u32 {
                let seq = 7000 + i;
                let mut input = vec![1u8];
                input.extend_from_slice(&seq.to_le_bytes());
                input.push(8);
                p.s.send_datagram(input.into()).unwrap();
                // (a snapshot a tick)
                if let Some(d) = p.datagram(200).await {
                    assert!(d[0] == 2 && d.len() <= 1200, "a classic snapshot whole in a datagram");
                    ticks.push(u32::from_le_bytes(d[1..5].try_into().unwrap()));
                    acked = acked.max(u32::from_le_bytes(d[5..9].try_into().unwrap()));
                }
            }
            assert!(ticks.len() > 30, "snapshots as datagrams: {}", ticks.len());
            assert!(acked >= 7030, "inputs as datagrams run by the room: its ack {acked}");
            step("datagrams");
            // acked deltas: key frames until the page acknowledges; then each frame builds on the tick it acknowledged;
            // with no more word, a key frame again once that tick is older than the ring
            p.say(r#"{"t":"wire","v":4,"ack":1,"age":1,"w5":1}"#).await;
            let w = p.text("wire").await;
            assert!(w["ack"] == 1 && w["r"] == 1 && w.get("wt").is_none(), "the session's wire answer: {w}");
            let mut key_tick = None;
            for _ in 0..200 {
                let Some(d) = p.datagram(500).await else { break };
                if d[0] == 4 && d[1] & 1 == 1 {
                    // (a key frame: the frame's head, then the body whole; its tick's low 16 bits at the body's 1 and 2)
                    key_tick = Some(u16::from_le_bytes([d[12], d[13]]));
                    break;
                }
            }
            let t16 = key_tick.expect("a key frame as a datagram");
            p.s.send_datagram(vec![0x22, t16 as u8, (t16 >> 8) as u8].into()).unwrap();
            let (mut deltas, mut on_acked, mut key_again) = (0, 0, false);
            let t0 = Instant::now();
            while t0.elapsed() < Duration::from_secs(3) && !key_again {
                let Some(d) = p.datagram(500).await else { break };
                if d[0] != 4 {
                    continue;
                }
                if d[1] & 1 == 0 {
                    deltas += 1;
                    on_acked += (u16::from_le_bytes([d[7], d[8]]) == t16) as u32;
                } else if deltas > 0 {
                    key_again = true;
                }
            }
            assert!(deltas >= 40 && deltas <= 70 && on_acked == deltas, "deltas on the acknowledged tick: {on_acked} of {deltas}");
            assert!(key_again, "a key frame once the acknowledged tick is older than the ring");
            step("acked deltas");
            // a text message on the stream is answered on the stream
            p.say(r#"{"t":"ping","c":5}"#).await;
            assert_eq!(p.text("pong").await["c"], 5);
            step("stream ping");
            // a renewed certificate: read again, the open session carries on, new sessions get the new one
            std::thread::sleep(Duration::from_millis(1100));
            std::fs::copy(dir.join("b.key"), dir.join("key.pem")).unwrap();
            std::fs::copy(dir.join("b.pem"), dir.join("cert.pem")).unwrap();
            wait("the certificate read again", 5000, || srv.1.lock().unwrap().contains("WebTransport certificate read again"));
            while p.datagram(5).await.is_some() {}
            assert!(p.datagram(1000).await.is_some() && p.s.close_reason().is_none(), "the open session carries on");
            assert!(dial(udp, &format!("t=x&gid=rustwtpage0009&room={room}&up=1"), &hash_a).await.is_err(), "the old certificate's hash no longer fits");
            step("certificate");
            // a wrong ticket: refused by the room (1000 "bye", as roomHost.ts conn.close), counted
            let bad = dial(udp, &format!("t={}x&gid=rustwtpage0003&room={room}&up=1", ticket_for(&key, room, 60_000.0)), &hash_b).await.expect("a session");
            assert_eq!(closed(&bad).await, (1000, "bye".to_string()), "a wrong ticket");
            assert!(healthz(port)["rejects"]["ticket"].as_u64().unwrap_or(0) >= 1, "counted as ticket");
            step("wrong ticket");
            // a move for a seat that isn't here: closed, no player made
            let nobody = dial(udp, &format!("t={}&gid=rustwtpage0004&room={room}&up=1", ticket_for(&key, room, 60_000.0)), &hash_b).await.expect("a session");
            assert_eq!(closed(&nobody).await, (1000, "bye".to_string()), "nobody's seat");
            assert_eq!(healthz(port)["players"], players, "no player made");
            step("nobody's seat");
            // a wrong path: no session
            let client = ClientBuilder::new().with_server_certificate_hashes(vec![hash_b.clone()]).unwrap();
            assert!(client.connect(format!("https://127.0.0.1:{udp}/nope?{q}").parse::<url::Url>().unwrap()).await.is_err(), "a wrong path");
            step("wrong path");
            // a message over 4096 bytes: 1009 "too big"
            p.send.write_all(&frame(0, &[b'x'; 5000])).await.unwrap();
            assert_eq!(closed(&p.s).await, (1009, "too big".to_string()));
            step("too big");
            // the guard: one address, more new sessions than its bucket holds (20, then 5 a second): 1013 "busy"
            std::thread::sleep(Duration::from_millis(4200));
            let mut opened = vec![];
            for i in 0..26 {
                opened.push(dial(udp, &format!("t=bad&gid=rustwtguard{i:04}&room={room}&up=1"), &hash_b).await.expect("a session"));
            }
            let mut busy = 0;
            for o in &opened {
                let c = closed(o).await;
                assert!(c == (1013, "busy".to_string()) || c == (1000, "bye".to_string()), "{c:?}");
                busy += (c.0 == 1013) as u32;
            }
            assert!((3..=8).contains(&busy), "the guard's limit: {busy} of 26 busy");
            assert!(healthz(port)["rejects"]["rate"].as_u64() == Some(busy as u64), "counted as rate: {}", healthz(port)["rejects"]);
            step("guard");
            // ---- the limits under the room's ----
            // an address proved itself before any handshake work (a Retry for each connection so far)
            let stats = |port: u16| healthz(port)["wtStats"].clone();
            assert!(stats(port)["retried"].as_u64().unwrap_or(0) >= 30, "every connection was asked to prove its address: {}", stats(port));
            // a plain WebSocket saying up=1 with a ticket of its own is a join like any other: a new player
            let n0 = healthz(port)["players"].as_u64().unwrap();
            let q9 = format!("t={}&gid=rustwtplain0001", ticket_for(&key, room, 60_000.0));
            let mut plain = Ws::open(port, &format!("{q9}&up=1"));
            let you9 = plain.first("init", 5000)["you"].clone();
            assert_eq!(healthz(port)["players"].as_u64().unwrap(), n0 + 1, "up=1 on a plain WebSocket joins");
            let rej0 = healthz(port)["rejects"]["ticket"].as_u64().unwrap_or(0);
            let copies = ["rustwtcopy00001", "rustwtplain0001"].map(|gid| q9.replace("rustwtplain0001", gid));
            for cq in &copies {
                for more in ["&up=1", "", "&up=1&wk=x", "&up=1&spectate=1"] {
                    let mut copy = Ws::open(port, &format!("{cq}{more}"));
                    assert!(copy.first("error", 5000)["msg"].as_str().unwrap_or("").contains("run out"), "a ticket used again on a WebSocket ({more})");
                    wait("the copy's close", 3000, || {
                        copy.pump();
                        copy.closed
                    });
                    assert!(!copy.texts.iter().any(|m| m.contains("\"t\":\"init\"")), "no seat for it ({more})");
                }
            }
            std::thread::sleep(Duration::from_millis(1500));
            for cq in &copies {
                let copy = dial(udp, &format!("{cq}&room={room}&up=1"), &hash_b).await.expect("a session");
                assert_eq!(closed(&copy).await, (1000, "bye".to_string()), "a ticket used again on a session");
            }
            assert_eq!(healthz(port)["rejects"]["ticket"].as_u64().unwrap_or(0), rej0 + 10, "each counted as a refused ticket");
            assert_eq!(healthz(port)["players"].as_u64().unwrap(), n0 + 1, "nobody added");
            std::thread::sleep(Duration::from_millis(300));
            plain.pump();
            assert!(!plain.closed && !plain.texts.iter().any(|m| m.contains("\"t\":\"error\"")), "the page plays on, told nothing: {:?}", plain.texts.iter().filter(|m| m.contains("error")).collect::<Vec<_>>());
            // and none of them spent the page's own move: its key still hands its seat over, quietly, once
            let hq9 = hand(&mut plain, &q9);
            let mut moved = Page::open(udp, &format!("{hq9}&room={room}&up=1"), &hash_b).await.expect("the page's own session");
            assert_eq!(moved.text("init").await["you"], you9, "the page's handover after the copies: the same seat");
            wait("the WebSocket's close", 3000, || {
                plain.pump();
                plain.closed
            });
            assert!(!plain.texts.iter().any(|m| m.contains("another tab")) && !String::from_utf8_lossy(&plain.close).contains("another tab"), "closed without a word");
            assert_eq!(healthz(port)["players"].as_u64().unwrap(), n0 + 1, "one seat");
            // (a key moves its own page's seat and no other: another page's key naming this browser is nobody's seat)
            let qo = format!("t={}&gid=rustwtother0001", ticket_for(&key, room, 63_000.0));
            let mut other = Ws::open(port, &qo);
            let you_o = other.first("init", 5000)["you"].clone();
            let theirs = hand(&mut other, &qo).replace("rustwtother0001", "rustwtplain0001");
            let wrong = dial(udp, &format!("{theirs}&room={room}&up=1"), &hash_b).await.expect("a session");
            // (leave-to: a refused move by a handover key closes 4001 "move refused", never read as the seat taken elsewhere)
            assert_eq!(closed(&wrong).await, (4001, "move refused".to_string()), "another page's key for this browser's seat");
            other.pump();
            assert!(moved.s.close_reason().is_none() && !other.closed, "neither page is disturbed");
            assert_ne!(you_o, you9);
            assert_eq!(healthz(port)["players"].as_u64().unwrap(), n0 + 2, "one seat each");
            // (the key again, and the ticket again now that the first socket is gone: nothing)
            let again = dial(udp, &format!("{hq9}&room={room}&up=1"), &hash_b).await.expect("a session");
            assert_eq!(closed(&again).await, (1000, "bye".to_string()), "the key works once");
            let mut late = Ws::open(port, &format!("{q9}&up=1"));
            assert!(late.first("error", 5000)["msg"].as_str().unwrap_or("").contains("run out"), "the ticket after its page moved");
            assert!(moved.s.close_reason().is_none(), "the moved page plays on");
            // the same browser from a new tab, with a NEW ticket: takes the seat over with the "another tab" line
            let mut tab = Ws::open(port, &format!("t={}&gid=rustwtplain0001", ticket_for(&key, room, 61_000.0)));
            assert_eq!(tab.first("init", 5000)["you"], you9, "a new tab with its own ticket takes the seat");
            let c = closed(&moved.s).await;
            assert!(c.1.contains("another tab"), "the session it took the seat from is told why: {c:?}");
            let mut plain = tab;
            let mut plain2 = Ws::open(port, &format!("t={}&gid=rustwtplain0001&up=1", ticket_for(&key, room, 62_000.0)));
            plain2.first("init", 5000);
            assert!(plain.first("error", 5000)["msg"].as_str().unwrap_or("").contains("another tab"), "and takes over with the line");
            // (and says it in the close too, 4000 and the line: a WebTransport page can lose the stream's last message)
            wait("the old socket's close", 5000, || {
                plain.pump();
                plain.closed
            });
            assert!(plain.close.len() > 2 && u16::from_be_bytes([plain.close[0], plain.close[1]]) == 4000 && String::from_utf8_lossy(&plain.close[2..]).contains("another tab"), "the close says why: {:?}", plain.close);
            other.pump();
            assert!(!other.closed, "the other page plays on");
            assert_eq!(healthz(port)["players"].as_u64().unwrap(), n0 + 2, "still one seat each");
            step("one ticket, one socket");
            // a connection that never asks for a session: no more streams than HTTP/3 and one page need, no more
            // buffered than its windows, gone in 5 s
            let raw = Raw::new();
            std::thread::sleep(Duration::from_millis(1500));
            let c = raw.quic(udp).await.expect("a QUIC connection");
            let t = Instant::now();
            let (mut s1, _r1) = c.open_bi().await.unwrap();
            let (_s2, _r2) = c.open_bi().await.unwrap();
            assert!(tokio::time::timeout(Duration::from_millis(400), c.open_bi()).await.is_err(), "a third stream waits");
            let mut took = 0usize;
            while took < 1 << 20 {
                match tokio::time::timeout(Duration::from_millis(300), s1.write(&[0x41u8; 4096])).await {
                    Ok(Ok(n)) => took += n,
                    _ => break,
                }
            }
            assert!(took <= 64 * 1024, "a stream takes its window and no more: {took} bytes");
            let _ = tokio::time::timeout(Duration::from_secs(8), c.closed()).await;
            assert!(c.close_reason().is_some() && t.elapsed() > Duration::from_secs(3) && t.elapsed() < Duration::from_secs(7), "no CONNECT in 5 s: closed (after {:?})", t.elapsed());
            // oversized datagrams (over 64 bytes, never a page's): dropped, and after a few the session goes
            let q8 = format!("t={}&gid=rustwtpage0010", ticket_for(&key, room, 60_000.0));
            let mut ws8 = Ws::open(port, &q8);
            ws8.first("init", 5000);
            let p8 = Page::open(udp, &format!("{}&room={room}&up=1", hand(&mut ws8, &q8)), &hash_b).await.expect("the session");
            for _ in 0..40 {
                let _ = p8.s.send_datagram(vec![1u8; 200].into());
                tokio::time::sleep(Duration::from_millis(5)).await;
            }
            let _ = tokio::time::timeout(Duration::from_secs(4), p8.s.closed()).await;
            assert!(p8.s.close_reason().is_some(), "oversized datagrams end the session");
            assert!(stats(port)["flooded"].as_u64().unwrap_or(0) >= 1, "counted: {}", stats(port));
            // a flood of packets on one session ends it too (the room's message budget or the packet count, whichever first)
            // (its own ticket: each is good once, ticket.rs TicketUses, and q8's socket is gone; only the same page's
            // handover, up=1 while that socket is open, takes it again)
            let q7 = format!("t={}&gid=rustwtpage0011", ticket_for(&key, room, 60_000.0));
            let mut ws7 = Ws::open(port, &q7);
            ws7.first("init", 5000);
            let p7 = Page::open(udp, &format!("{}&room={room}&up=1", hand(&mut ws7, &q7)), &hash_b).await.expect("the session");
            let t = Instant::now();
            while t.elapsed() < Duration::from_secs(6) && p7.s.close_reason().is_none() {
                for _ in 0..40 {
                    let _ = p7.s.send_datagram(vec![0x22u8, 1, 0].into());
                }
                tokio::time::sleep(Duration::from_millis(10)).await;
            }
            assert!(p7.s.close_reason().is_some(), "a flood ends the session");
            // one address past its connection limit (above the room's own): refused before the handshake
            std::thread::sleep(Duration::from_millis(4200));
            let r0 = stats(port)["refused"].as_u64().unwrap_or(0);
            let mut held = vec![];
            let mut refused = 0;
            for _ in 0..60 {
                match raw.quic(udp).await {
                    Ok(c) => held.push(c),
                    Err(_) => refused += 1,
                }
            }
            assert!((15..=30).contains(&refused) && stats(port)["refused"].as_u64() == Some(r0 + refused), "60 at once from one address: {refused} refused; {}", stats(port));
            drop(held);
            // everything let go: the listener holds nothing
            wait("the listener's counts back to nothing", 9000, || stats(port)["conns"] == 0 && stats(port)["sessions"] == 0);
            assert!(healthz(port)["wt"] == true, "and it still listens");
            step("limits");
            drop(srv);

            // the stream's path: no snapshot fits a datagram (TB_WT_DG_MAX=1), so every one comes on the stream, in order
            let udp = free_udp();
            let (srv, port) = serve(&base, &key, udp, &[("WT_CERT", live("cert.pem")), ("WT_KEY", live("key.pem")), ("TB_WT_DG_MAX", "1".into())]);
            wait("the listener", 5000, || srv.1.lock().unwrap().contains("WebTransport on udp"));
            let q = format!("t={}&gid=rustwtpage0005", ticket_for(&key, room, 60_000.0));
            let mut ws = Ws::open(port, &q);
            ws.first("init", 5000);
            let mut p = Page::open(udp, &format!("{}&room={room}&up=1", hand(&mut ws, &q)), &hash_b).await.expect("the session");
            p.text("init").await;
            let mut ticks = vec![];
            while ticks.len() < 40 {
                match p.next(2000).await {
                    Some((1, b)) if b[0] == 2 => ticks.push(u32::from_le_bytes(b[1..5].try_into().unwrap())),
                    Some(_) => {}
                    None => break,
                }
            }
            assert!(ticks.len() == 40 && ticks.windows(2).all(|w| w[1] == w[0] + 1), "snapshots on the stream, each tick in order: {ticks:?}");
            assert!(p.datagram(100).await.is_none(), "none as a datagram");
            drop(srv);

            step("stream path");
            // no certificate: nothing listens, no offer, wt false; one that isn't there yet: the same until it comes
            let udp = free_udp();
            let (srv, port) = serve(&base, &key, udp, &[]);
            let mut ws = Ws::open(port, &format!("t={}&gid=rustwtpage0006", ticket_for(&key, room, 60_000.0)));
            ws.send(r#"{"t":"wire","v":4,"wt":1}"#);
            assert_eq!(ws.first("wire", 5000), serde_json::from_str::<serde_json::Value>(r#"{"beat":1000,"r":1,"t":"wire","v":4}"#).unwrap(), "no offer without a listener");
            assert!(healthz(port)["wt"] == false && healthz(port)["certDays"].is_null());
            assert!(dial(udp, "t=x&up=1", &hash_b).await.is_err(), "nothing on the UDP port");
            drop(srv);
            let udp = free_udp();
            let (srv, port) = serve(&base, &key, udp, &[("WT_CERT", live("late.pem")), ("WT_KEY", live("late.key")), ("WT_RETRY_MS", "200".into())]);
            std::thread::sleep(Duration::from_millis(500));
            let mut ws = Ws::open(port, &format!("t={}&gid=rustwtpage0007", ticket_for(&key, room, 60_000.0)));
            ws.send(r#"{"t":"wire","v":4,"wt":1}"#);
            assert!(ws.first("wire", 5000).get("wt").is_none() && healthz(port)["wt"] == false, "not offered before the certificate is there");
            assert!(healthz(port)["totals"]["udp"].is_null(), "no socket, no totals.udp");
            std::fs::copy(dir.join("b.key"), dir.join("late.key")).unwrap();
            std::fs::copy(dir.join("b.pem"), dir.join("late.pem")).unwrap();
            wait("the listener, once the certificate came", 5000, || srv.1.lock().unwrap().contains("WebTransport on udp"));
            assert!(healthz(port)["wt"] == true && healthz(port)["certDays"].as_i64().map_or(false, |d| d == 9 || d == 10), "{}", healthz(port));
            let mut ws = Ws::open(port, &format!("t={}&gid=rustwtpage0008", ticket_for(&key, room, 60_000.0)));
            ws.send(r#"{"t":"wire","v":4,"wt":1}"#);
            assert_eq!(ws.first("wire", 5000)["wt"]["port"], udp);
            step("no listener, a late certificate");
        })
    }));
    let _ = std::fs::remove_dir_all(&dir);
    if let Err(e) = res {
        std::panic::resume_unwind(e);
    }
}

/// The packet cutoff itself (wt.rs PACKETS_MOST): a session that sends more than 600 packets a second for two seconds
/// is dropped by the listener, not by the room. The packets carry no message for the room (one byte at a time of a
/// stream message that never completes), so the room's message budget never sees them: the session ends without the
/// room's "Too many messages" line or its 1000 "bye", /healthz counts it as flooded, the room's own rejects don't
/// move, and the seat is held as after any drop. A session sending the same bytes at a page's pace stays open.
/// the room's `n`th answer to a move key ask on this WebSocket (`{t:'wtk', mv}`; the join's own key has no `mv`)
fn move_answer(ws: &mut Ws, n: usize) -> serde_json::Value {
    let mut got = None;
    wait("a move key answer", 5000, || {
        ws.pump();
        got = ws.texts.iter().filter_map(|m| serde_json::from_str::<serde_json::Value>(m).ok()).filter(|m| m["t"] == "wtk" && !m["mv"].is_null()).nth(n - 1);
        got.is_some()
    });
    got.unwrap()
}
/// (adapt-03) the second secret of this WebSocket's `n`th move key (`{t:'wts', s}`: sent before the key, in a message of
/// its own), as the session's first message
fn move_secret(ws: &Ws, n: usize) -> String {
    let s = ws.texts.iter().filter_map(|m| serde_json::from_str::<serde_json::Value>(m).ok()).filter(|m| m["t"] == "wts").nth(n - 1).and_then(|m| m["s"].as_str().map(String::from)).expect("a second secret before its key");
    format!(r#"{{"t":"wts","s":"{s}"}}"#)
}
/// whether the room turned this WebSocket away: an error line or its close
fn turned_away(ws: &mut Ws, ms: u64) -> bool {
    let t = Instant::now();
    while t.elapsed() < Duration::from_millis(ms) {
        ws.pump();
        if ws.closed || ws.texts.iter().any(|m| m.contains("\"error\"")) {
            return true;
        }
        std::thread::sleep(Duration::from_millis(20));
    }
    false
}
/// a move key asked on a session's stream: the answer (`wtk`), and the second secret's message when one was given
async fn session_key(p: &mut Page) -> (serde_json::Value, String) {
    p.say(r#"{"t":"wtmk"}"#).await;
    let mut secret = String::new();
    for _ in 0..50 {
        match p.next(3000).await {
            Some((0, b)) => {
                let m: serde_json::Value = serde_json::from_slice(&b).unwrap_or_default();
                if m["t"] == "wts" {
                    secret = format!(r#"{{"t":"wts","s":"{}"}}"#, m["s"].as_str().unwrap_or(""));
                } else if m["t"] == "wtk" && !m["mv"].is_null() {
                    return (m, secret);
                }
            }
            Some(_) => {}
            None => break,
        }
    }
    panic!("no move key answer on the stream");
}
#[test]
fn wt_move_silent() {
    let Ok(base) = std::env::var("TB_WT_BASE") else {
        eprintln!("wt_move_silent skipped: set TB_WT_BASE=<base.game.shapes.json>");
        return;
    };
    let dir = std::env::temp_dir().join(format!("tb-wt-silent-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    let hash = cert(&dir, "a");
    let live = |n: &str| dir.join(n).to_str().unwrap().to_string();
    let key = ticket::b64u(&ticket::sha256(&[format!("{:?}{}", Instant::now(), std::process::id()).as_bytes()])) + "0123456789";
    let rt = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
    let res = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
        rt.block_on(async {
            let udp = free_udp();
            let (srv, port) = serve(&base, &key, udp, &[("WT_CERT", live("a.pem")), ("WT_KEY", live("a.key")), ("TB_MOVE_GAP_MS", "200".to_string())]);
            wait("the listener", 5000, || srv.1.lock().unwrap().contains(&format!("WebTransport on udp {udp}")));
            let room = "pub-wnam-ctf-rswtsl";
            let q = format!("t={}&gid=rustwtsil00001", ticket_for(&key, room, 60_000.0));
            let mut ws = Ws::open(port, &q);
            ws.send(r#"{"t":"wire","v":4,"wt":1}"#);
            ws.first("init", 5000);
            let mut ws2 = Ws::open(port, &format!("t={}&gid=rustwtsil00002", ticket_for(&key, room, 60_000.0)));
            ws2.send(r#"{"t":"wire","v":4,"wt":1}"#);
            ws2.first("init", 5000);
            let players = healthz(port)["players"].clone();
            let by = |k: &str| format!("wk={k}&gid=rustwtsil00001&room={room}&up=1");
            // the way up: a session takes the seat's offer and then nothing
            ws.send(r#"{"t":"wtmk"}"#);
            let k1 = move_answer(&mut ws, 1)["k"].as_str().unwrap().to_string();
            let mut dead = Page::open(udp, &by(&k1), &hash).await.expect("the session");
            dead.say(&move_secret(&ws, 1)).await;
            // (the `ack` is asserted after the WebSocket's checks: on the base, adapt-03, the room says `mv` with no
            // `ack` and closes the WebSocket at once; this test then fails on that close, the input it guards)
            let ack = dead.text("mv").await["ack"].clone();
            let t = Instant::now();
            let mut pongs = 0;
            while t.elapsed() < Duration::from_millis(2500) {
                ws.send(&format!(r#"{{"t":"ping","c":{}}}"#, 100 + pongs));
                tokio::time::sleep(Duration::from_millis(250)).await;
                ws.pump();
                assert!(!ws.closed, "the WebSocket closed {} ms after the seat was offered to a silent session", t.elapsed().as_millis());
                pongs += 1;
            }
            assert!(ws.texts.iter().filter(|m| m.contains("\"pong\"")).count() >= 8, "the WebSocket's pings were answered throughout");
            assert_ne!(closed(&dead.s).await.1, "still open", "the silent session is dropped after MOVE_SWITCH_MS");
            assert!(t.elapsed() < Duration::from_millis(5500), "inside 3 to 4 s (and this test's reads): {} ms", t.elapsed().as_millis());
            ws.pump();
            assert!(!ws.closed && !ws.texts.iter().any(|m| m.contains("\"error\"")), "the game is where it was: no close, no error line: {:?}", ws.texts.last());
            assert_eq!(healthz(port)["players"], players, "nobody added or lost");
            assert_eq!(ack, 1, "the seat is offered with `ack`: the room waits for `sw`");
            // and the same WebSocket moves at its next ask
            ws.send(r#"{"t":"wtmk"}"#);
            let k2 = move_answer(&mut ws, 2)["k"].as_str().unwrap().to_string();
            let mut p = Page::open(udp, &by(&k2), &hash).await.expect("the session");
            p.say(&move_secret(&ws, 2)).await;
            p.text("mv").await;
            p.say(r#"{"t":"sw","tick":1}"#).await;
            p.text("swd").await;
            wait("the WebSocket's close", 3000, || {
                ws.pump();
                ws.closed
            });
            assert!(!ws.texts.iter().any(|m| m.contains("\"error\"")), "closed with no message: never \"Playing somewhere else\" for a seat's own hand-over");
            // the way back: a WebSocket takes the seat's offer and then nothing
            tokio::time::sleep(Duration::from_millis(250)).await;
            let (a, s3) = session_key(&mut p).await;
            let mut mute = Ws::open(port, &by(a["k"].as_str().unwrap()));
            mute.send(&s3);
            assert_eq!(mute.first("mv", 5000)["ack"], 1);
            let t = Instant::now();
            tokio::time::sleep(Duration::from_millis(2500)).await;
            assert!(p.s.close_reason().is_none(), "the session is untouched while a silent WebSocket holds the offer");
            assert!(p.datagram(1000).await.is_some(), "and still gets its snapshots");
            wait("the silent WebSocket's close", 3000, || {
                mute.pump();
                mute.closed
            });
            assert!(t.elapsed() < Duration::from_millis(5500), "{} ms", t.elapsed().as_millis());
            assert!(p.s.close_reason().is_none(), "the game is where it was");
            assert_eq!(healthz(port)["players"], players, "nobody added or lost");
            // and the session still moves back at its next ask
            let (a, s4) = session_key(&mut p).await;
            let mut home = Ws::open(port, &by(a["k"].as_str().unwrap()));
            home.send(&s4);
            home.first("mv", 5000);
            home.send(r#"{"t":"sw","tick":1}"#);
            home.first("swd", 3000);
            assert_ne!(closed(&p.s).await.1, "still open", "the session closed once the WebSocket said `sw`");
            assert_eq!(healthz(port)["players"], players);
            ws2.pump();
            assert!(!ws2.closed);
        });
    }));
    let _ = std::fs::remove_dir_all(&dir);
    if let Err(e) = res {
        std::panic::resume_unwind(e);
    }
}
/// A new connection that delivers ONE snapshot and then
/// stalls for good, against the real room: the page heard a snapshot there, so it says `sw`; the room takes the seat to
/// the session and closes the WebSocket with no message (never "Playing somewhere else": nothing is said on it, and it
/// is not the error line a second tab gets). The page's way out is its ordinary redial through the seat hold: a new
/// WebSocket with a fresh ticket and the same guest id gets the same seat, nobody added or lost, no error line on it,
/// and the stalled session is the one let go. Before `sw` the same stall is wt_move_silent's (the move is cancelled).
/// Runs with the other tests of this file (TB_WT_BASE), about 4 s.
#[test]
fn wt_move_one_snap() {
    let Ok(base) = std::env::var("TB_WT_BASE") else {
        eprintln!("wt_move_one_snap skipped: set TB_WT_BASE=<base.game.shapes.json>");
        return;
    };
    let dir = std::env::temp_dir().join(format!("tb-wt-onesnap-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    let hash = cert(&dir, "a");
    let live = |n: &str| dir.join(n).to_str().unwrap().to_string();
    let key = ticket::b64u(&ticket::sha256(&[format!("{:?}{}", Instant::now(), std::process::id()).as_bytes()])) + "0123456789";
    let rt = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
    let res = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
        rt.block_on(async {
            let udp = free_udp();
            let (srv, port) = serve(&base, &key, udp, &[("WT_CERT", live("a.pem")), ("WT_KEY", live("a.key")), ("TB_MOVE_GAP_MS", "200".to_string())]);
            wait("the listener", 5000, || srv.1.lock().unwrap().contains(&format!("WebTransport on udp {udp}")));
            let room = "pub-wnam-ctf-rswtos";
            let mut ws = Ws::open(port, &format!("t={}&gid=rustwtone00001", ticket_for(&key, room, 60_000.0)));
            ws.send(r#"{"t":"wire","v":4,"wt":1}"#);
            let you = ws.first("init", 5000)["you"].clone();
            let mut ws2 = Ws::open(port, &format!("t={}&gid=rustwtone00002", ticket_for(&key, room, 60_000.0)));
            ws2.send(r#"{"t":"wire","v":4,"wt":1}"#);
            ws2.first("init", 5000);
            let players = healthz(port)["players"].clone();
            ws.send(r#"{"t":"wtmk"}"#);
            let k = move_answer(&mut ws, 1)["k"].as_str().unwrap().to_string();
            let mut p = Page::open(udp, &format!("wk={k}&gid=rustwtone00001&room={room}&up=1"), &hash).await.expect("the session");
            p.say(&move_secret(&ws, 1)).await;
            assert_eq!(p.text("mv").await["ack"], 1);
            assert!(p.datagram(2000).await.is_some(), "one snapshot on the new connection before `sw`");
            p.say(r#"{"t":"sw","tick":1}"#).await;
            // (from here the session is read no more: its way down stalled after that one snapshot. The wait gives
            // the runtime its turns: `say` only hands `sw` to the session, whose own task puts it on the wire, and
            // on this one-thread runtime that task ran only if the test awaited; wait() sleeps the thread, so `sw`
            // never left and the close never came: the test's fault, the same 3 s as before)
            let t = Instant::now();
            loop {
                ws.pump();
                if ws.closed {
                    break;
                }
                assert!(t.elapsed() < Duration::from_millis(3000), "timed out: the WebSocket's close");
                tokio::time::sleep(Duration::from_millis(20)).await;
            }
            assert!(!ws.texts.iter().any(|m| m.contains("\"error\"")), "closed with no message: never \"Playing somewhere else\" for a seat's own hand-over: {:?}", ws.texts.last());
            assert_eq!(healthz(port)["players"], players, "the seat moved, nobody added or lost");
            // the page's redial through the seat hold, a fresh ticket and the same guest id
            let mut back = Ws::open(port, &format!("t={}&gid=rustwtone00001", ticket_for(&key, room, 60_000.0)));
            back.send(r#"{"t":"wire","v":4,"wt":1}"#);
            assert_eq!(back.first("init", 5000)["you"], you, "the redial takes the same seat back");
            assert_ne!(closed(&p.s).await.1, "still open", "the stalled session is the one let go");
            back.pump();
            assert!(!back.closed && !back.texts.iter().any(|m| m.contains("\"error\"")), "the game goes on on the redial: {:?}", back.texts.last());
            assert_eq!(healthz(port)["players"], players, "nobody added or lost");
            ws2.pump();
            assert!(!ws2.closed);
        });
    }));
    let _ = std::fs::remove_dir_all(&dir);
    if let Err(e) = res {
        std::panic::resume_unwind(e);
    }
}
/// The move back, a WebTransport session to a WebSocket mid-game, against the real room, and the
/// seat's limit on moves. A key asked on the session moves the same seat onto a new WebSocket with a short `mv` and no
/// init, the session closed by the room, nobody added. The key's rules the other way round: good once; only for a
/// WebSocket (shown by a session: refused, spent); only from its socket's Origin; only with its second secret as the
/// first message (the key itself said instead: refused, the session plays on). The limit, held by the room: a key
/// asked inside the gap is answered `mv:0, why:"wait"` with the ms to wait; the seat's MOVE_KEYS_A_GAME keys counted
/// across both ways and every socket, then `why:"cap"`. Guards the room's side of the Connection control. Runs with
/// the other tests of this file (TB_WT_BASE), about 8 s. The gap is 400 ms here (TB_MOVE_GAP_MS), 10 s in a server.
#[test]
fn wt_move_back() {
    let Ok(base) = std::env::var("TB_WT_BASE") else {
        eprintln!("wt_move_back skipped: set TB_WT_BASE=<base.game.shapes.json>");
        return;
    };
    let dir = std::env::temp_dir().join(format!("tb-wt-back-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    let hash = cert(&dir, "a");
    let live = |n: &str| dir.join(n).to_str().unwrap().to_string();
    let key = ticket::b64u(&ticket::sha256(&[format!("{:?}{}", Instant::now(), std::process::id()).as_bytes()])) + "0123456789";
    let rt = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
    let res = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
        rt.block_on(async {
            let udp = free_udp();
            let (srv, port) = serve(&base, &key, udp, &[("WT_CERT", live("a.pem")), ("WT_KEY", live("a.key")), ("TB_MOVE_GAP_MS", "400".to_string())]);
            wait("the listener", 5000, || srv.1.lock().unwrap().contains(&format!("WebTransport on udp {udp}")));
            assert!(healthz(port)["feats"].as_array().map_or(false, |f| f.iter().any(|x| x == "wt-move-back")), "/healthz feats says wt-move-back");
            let room = "pub-wnam-ctf-rswtbk";
            let gap = || tokio::time::sleep(Duration::from_millis(450));
            let q = format!("t={}&gid=rustwtback0001", ticket_for(&key, room, 60_000.0));
            let mut ws = Ws::open(port, &q);
            ws.send(r#"{"t":"wire","v":4,"wt":1}"#);
            ws.first("init", 5000);
            assert_eq!(ws.first("wire", 5000)["wt"]["mb"], 1, "the offer says the room takes a move back");
            let mut ws2 = Ws::open(port, &format!("t={}&gid=rustwtback0002", ticket_for(&key, room, 60_000.0)));
            ws2.send(r#"{"t":"wire","v":4,"wt":1}"#);
            ws2.first("init", 5000);
            let players = healthz(port)["players"].clone();
            let back = |k: &str| format!("wk={k}&gid=rustwtback0001&room={room}&up=1");
            // key 1, the way up: onto a session
            ws.send(r#"{"t":"wtmk"}"#);
            let k1 = move_answer(&mut ws, 1)["k"].as_str().unwrap().to_string();
            let mut p = Page::open(udp, &back(&k1), &hash).await.expect("the session");
            p.say(&move_secret(&ws, 1)).await;
            let mv = p.text("mv").await;
            assert!(mv["tick"].as_u64().unwrap_or(0) > 0 && mv["ack"] == 1, "the seat offered on the session, to be acknowledged: {mv}");
            // make before break in the room: until the session says it took a snapshot the WebSocket is the seat's.
            // It is sent snapshots on both, the WebSocket's pings are answered, and it is not closed
            assert!(p.datagram(1000).await.is_some(), "snapshots on the session before `sw`");
            ws.send(r#"{"t":"ping","c":41}"#);
            ws.first("pong", 3000);
            assert!(!ws.closed, "the WebSocket is untouched before `sw`");
            p.say(r#"{"t":"sw","tick":1}"#).await;
            p.text("swd").await;
            wait("the WebSocket's close", 3000, || {
                ws.pump();
                ws.closed
            });
            // the limit is the room's: a key asked inside the gap, on the new connection, is not given
            let (no, _) = session_key(&mut p).await;
            assert_eq!((no["mv"].as_i64(), no["why"].as_str()), (Some(0), Some("wait")), "a key inside the gap: {no}");
            assert!(no["in"].as_u64().map_or(false, |ms| ms > 0 && ms <= 400), "with the ms to wait: {no}");
            // key 2, a key for the way back shown by a session: spent, refused, the game where it was
            gap().await;
            let (a, s2) = session_key(&mut p).await;
            assert_eq!(a["mv"], 1, "a key on the session: {a}");
            let k2 = a["k"].as_str().unwrap().to_string();
            let mut wrong = Page::open(udp, &back(&k2), &hash).await.expect("a session");
            wrong.say(&s2).await;
            assert_ne!(closed(&wrong.s).await.1, "still open", "a move-back key shown by a session");
            let mut after = Ws::open(port, &back(&k2));
            after.send(&s2);
            assert!(turned_away(&mut after, 3000), "and it was spent by that look");
            assert!(p.s.close_reason().is_none(), "the session plays on");
            // key 3, from another Origin than its socket's (the session's CONNECT named none): refused
            gap().await;
            let (a, s3) = session_key(&mut p).await;
            let mut cross = Ws::open_from(port, &back(a["k"].as_str().unwrap()), Some("https://other.example"));
            cross.send(&s3);
            assert!(turned_away(&mut cross, 3000), "a WebSocket from another Origin than the key's session");
            assert!(p.s.close_reason().is_none(), "the session plays on");
            // key 4, the key itself said as the secret: refused, no seat
            gap().await;
            let (a, _) = session_key(&mut p).await;
            let k4 = a["k"].as_str().unwrap().to_string();
            let mut thief = Ws::open(port, &back(&k4));
            thief.send(&format!(r#"{{"t":"wts","s":"{k4}"}}"#));
            assert!(turned_away(&mut thief, 3000), "a WebSocket that does not know the second secret");
            assert!(p.s.close_reason().is_none(), "the session plays on");
            assert_eq!(healthz(port)["players"], players, "no player made or lost by a refused move back");
            // key 5, the move back: the same seat on a new WebSocket, `mv` and no init, the session closed by the room
            gap().await;
            let (a, s5) = session_key(&mut p).await;
            let k5 = a["k"].as_str().unwrap().to_string();
            let mut home = Ws::open(port, &back(&k5));
            home.send(&s5);
            let mv = home.first("mv", 5000);
            assert!(mv["tick"].as_u64().unwrap_or(0) > 0 && mv["ack"] == 1, "the seat offered on the WebSocket: {mv}");
            tokio::time::sleep(Duration::from_millis(300)).await;
            assert!(p.s.close_reason().is_none(), "the session is the seat's until `sw`");
            home.send(r#"{"t":"sw","tick":1}"#);
            home.first("swd", 3000);
            assert!(!home.texts.iter().any(|m| m.contains("\"t\":\"init\"")), "no init: the game carries on");
            assert_ne!(closed(&p.s).await.1, "still open", "the room closed the session as it gave the seat");
            assert_eq!(healthz(port)["players"], players, "the same seat: nobody added");
            // the used key again: refused, the WebSocket that moved plays on
            let mut replay = Ws::open(port, &back(&k5));
            replay.send(&s5);
            assert!(turned_away(&mut replay, 3000), "a replay of the key");
            home.pump();
            assert!(!home.closed, "the moved WebSocket is untouched by a replay of its key");
            // the WebSocket is still offered the port, and key 6 moves it up again: the count is the seat's
            home.send(r#"{"t":"wire","v":4,"wt":1}"#);
            assert_eq!(home.first("wire", 5000)["wt"]["mk"], 1, "the moved WebSocket is offered WebTransport");
            gap().await;
            home.send(r#"{"t":"wtmk"}"#);
            let k6 = move_answer(&mut home, 1)["k"].as_str().unwrap().to_string();
            let mut p2 = Page::open(udp, &back(&k6), &hash).await.expect("the session");
            p2.say(&move_secret(&home, 1)).await;
            assert!(p2.text("mv").await["tick"].as_u64().unwrap_or(0) > 0, "up again");
            p2.say(r#"{"t":"sw","tick":1}"#).await;
            p2.text("swd").await;
            // a seventh key in this game: none, whatever the wait and whichever connection asks
            gap().await;
            let (no, _) = session_key(&mut p2).await;
            assert_eq!((no["mv"].as_i64(), no["why"].as_str()), (Some(0), Some("cap")), "the game's count: {no}");
            assert_eq!(healthz(port)["players"], players);
            ws2.pump();
            assert!(!ws2.closed, "and the other player played on throughout");
        });
    }));
    let _ = std::fs::remove_dir_all(&dir);
    if let Err(e) = res {
        std::panic::resume_unwind(e);
    }
}
#[test]
fn wt_move_key() {
    let Ok(base) = std::env::var("TB_WT_BASE") else {
        eprintln!("wt_move_key skipped: set TB_WT_BASE=<base.game.shapes.json>");
        return;
    };
    let dir = std::env::temp_dir().join(format!("tb-wt-move-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    let hash = cert(&dir, "a");
    let live = |n: &str| dir.join(n).to_str().unwrap().to_string();
    let key = ticket::b64u(&ticket::sha256(&[format!("{:?}{}", Instant::now(), std::process::id()).as_bytes()])) + "0123456789";
    let rt = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
    let res = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
        rt.block_on(async {
            let udp = free_udp();
            let (srv, port) = serve(&base, &key, udp, &[("WT_CERT", live("a.pem")), ("WT_KEY", live("a.key")), ("TB_MOVE_GAP_MS", "0".to_string())]);
            wait("the listener", 5000, || srv.1.lock().unwrap().contains(&format!("WebTransport on udp {udp}")));
            assert!(healthz(port)["feats"].as_array().map_or(false, |f| f.iter().any(|x| x == "wt-move-key")), "/healthz feats says wt-move-key");
            let room = "pub-wnam-ctf-rswtmv";
            // two players; the first one's ticket runs out 1.5 s after it is made, as any does a minute into a game
            let q = format!("t={}&gid=rustwtmove0001", ticket_for(&key, room, 1500.0));
            let mut ws = Ws::open(port, &q);
            ws.send(r#"{"t":"wire","v":4,"wt":1}"#);
            let init = ws.first("init", 5000);
            assert_eq!(ws.first("wire", 5000)["wt"]["mk"], 1, "the offer says the room gives move keys");
            let join_key = hand(&mut ws, &q);
            let q2 = format!("t={}&gid=rustwtmove0002", ticket_for(&key, room, 60_000.0));
            let mut ws2 = Ws::open(port, &q2);
            ws2.send(r#"{"t":"wire","v":4,"wt":1}"#);
            let init2 = ws2.first("init", 5000);
            assert_ne!(init["you"], init2["you"]);
            let players = healthz(port)["players"].clone();
            tokio::time::sleep(Duration::from_millis(2000)).await;
            // the control: the join's own key after the ticket's time is refused (the blocker), the WebSocket untouched
            let late = dial(udp, &format!("{join_key}&room={room}&up=1"), &hash).await.expect("a session");
            closed(&late).await;
            ws.pump();
            assert!(!ws.closed, "a refused move leaves the WebSocket as it is");
            // a move key, shown with the other seat's identity: refused, and used up by being shown
            ws.send(r#"{"t":"wtmk"}"#);
            let k1 = move_answer(&mut ws, 1);
            assert_eq!(k1["mv"], 1, "a move key: {k1}");
            let k1 = k1["k"].as_str().unwrap().to_string();
            let mut other = Page::open(udp, &format!("wk={k1}&gid=rustwtmove0002&room={room}&up=1"), &hash).await.expect("a session");
            other.say(&move_secret(&ws, 1)).await;
            closed(&other.s).await;
            let again = dial(udp, &format!("wk={k1}&gid=rustwtmove0001&room={room}&up=1"), &hash).await.expect("a session");
            closed(&again).await;
            ws.pump();
            ws2.pump();
            assert!(!ws.closed && !ws2.closed, "another seat's identity, then a replay: nobody moved");
            // a newer key kills the older one
            ws.send(r#"{"t":"wtmk"}"#);
            let k2 = move_answer(&mut ws, 2)["k"].as_str().unwrap().to_string();
            ws.send(r#"{"t":"wtmk"}"#);
            let k3 = move_answer(&mut ws, 3)["k"].as_str().unwrap().to_string();
            assert!(k1 != k2 && k2 != k3);
            let older = dial(udp, &format!("wk={k2}&gid=rustwtmove0001&room={room}&up=1"), &hash).await.expect("a session");
            closed(&older).await;
            ws.pump();
            assert!(!ws.closed, "the socket's older key");
            // a key without up=1 stands for nothing
            ws.send(r#"{"t":"wtmk"}"#);
            let k4 = move_answer(&mut ws, 4)["k"].as_str().unwrap().to_string();
            let plain = dial(udp, &format!("wk={k4}&gid=rustwtmove0001&room={room}"), &hash).await.expect("a session");
            closed(&plain).await;
            ws.pump();
            assert!(!ws.closed, "a key without up=1");
            assert_eq!(healthz(port)["players"], players, "no player made or lost by any refusal");
            // the fifth ask of one socket: none (MOVE_KEYS_A_SOCKET); the other player's move: its own seat, 3 s after
            // nothing of its ticket was looked at, said in a short `mv`, its WebSocket closed without a word
            ws.send(r#"{"t":"wtmk"}"#);
            assert_eq!(move_answer(&mut ws, 5)["mv"], 0, "a socket's fifth ask");
            // (adapt-03) the second secret. A session with the right key and the right identity that says the wrong thing
            // first (the key itself: all a reader of the address has): refused at once, the key spent, nobody moved
            ws2.send(r#"{"t":"wtmk"}"#);
            let ka = move_answer(&mut ws2, 1)["k"].as_str().unwrap().to_string();
            assert!(!ws2.texts.iter().any(|m| m.contains("\"wtk\"") && m.contains("\"s\"")) && !move_secret(&ws2, 1).contains(&ka), "the key's message carries no secret, and the secret is not the key");
            let mut thief = Page::open(udp, &format!("wk={ka}&gid=rustwtmove0002&room={room}&up=1"), &hash).await.expect("a session");
            thief.say(&format!(r#"{{"t":"wts","s":"{ka}"}}"#)).await;
            assert_ne!(closed(&thief.s).await.1, "still open", "a wrong second secret");
            let mut late = Page::open(udp, &format!("wk={ka}&gid=rustwtmove0002&room={room}&up=1"), &hash).await.expect("a session");
            late.say(&move_secret(&ws2, 1)).await;
            assert_ne!(closed(&late.s).await.1, "still open", "the right secret after the key was spent");
            // a session that says an input, or nothing, first: no seat; gone inside MOVE_PROOF_MS and the second's sweep
            ws2.send(r#"{"t":"wtmk"}"#);
            let kb = move_answer(&mut ws2, 2)["k"].as_str().unwrap().to_string();
            let silent = Page::open(udp, &format!("wk={kb}&gid=rustwtmove0002&room={room}&up=1"), &hash).await.expect("a session");
            tokio::time::sleep(Duration::from_millis(1000)).await;
            ws2.pump();
            assert!(!ws2.closed && silent.s.close_reason().is_none(), "a session that has not proved the secret holds no seat: the WebSocket plays on");
            assert_ne!(closed(&silent.s).await.1, "still open", "a session that never says the secret is closed");
            ws2.pump();
            assert!(!ws2.closed, "and its WebSocket is untouched");
            assert_eq!(healthz(port)["players"], players, "no player made or lost by a missing or wrong secret");
            // (adapt-03) the Origin: a key asked by a WebSocket of one Origin, shown by a session of another (here: of
            // none) with the right secret and identity: refused
            let q3 = format!("t={}&gid=rustwtmove0003", ticket_for(&key, room, 60_000.0));
            let mut ws3 = Ws::open_from(port, &q3, Some("https://site.example"));
            ws3.send(r#"{"t":"wire","v":4,"wt":1}"#);
            ws3.first("init", 5000);
            let players = healthz(port)["players"].clone();
            ws3.send(r#"{"t":"wtmk"}"#);
            let ko = move_answer(&mut ws3, 1)["k"].as_str().unwrap().to_string();
            let mut cross = Page::open(udp, &format!("wk={ko}&gid=rustwtmove0003&room={room}&up=1"), &hash).await.expect("a session");
            cross.say(&move_secret(&ws3, 1)).await;
            assert_ne!(closed(&cross.s).await.1, "still open", "a session from another Origin than the key's socket");
            ws3.pump();
            assert!(!ws3.closed, "and that socket plays on");
            ws2.send(r#"{"t":"wtmk"}"#);
            let k = move_answer(&mut ws2, 3)["k"].as_str().unwrap().to_string();
            let mut p = Page::open(udp, &format!("wk={k}&gid=rustwtmove0002&room={room}&up=1"), &hash).await.expect("the session");
            p.say(&move_secret(&ws2, 3)).await;
            let mv = p.text("mv").await;
            assert!(mv["tick"].as_u64().unwrap_or(0) > 0, "the seat said on the session: {mv}");
            assert_eq!(mv["ack"], 1);
            tokio::time::sleep(Duration::from_millis(300)).await;
            ws2.pump();
            assert!(!ws2.closed, "the WebSocket is the seat's until `sw`");
            p.say(r#"{"t":"sw","tick":1}"#).await;
            p.text("swd").await;
            wait("the WebSocket's close", 3000, || {
                ws2.pump();
                ws2.closed
            });
            assert!(!ws2.texts.iter().any(|m| m.contains("\"error\"")), "closed quietly: {:?}", ws2.texts.last());
            assert_eq!(healthz(port)["players"], players, "the same seat: nobody added");
            // the used key again: refused, the session that moved plays on
            let replay = dial(udp, &format!("wk={k}&gid=rustwtmove0002&room={room}&up=1"), &hash).await.expect("a session");
            closed(&replay).await;
            assert!(p.s.close_reason().is_none(), "the moved session is untouched by a replay of its key");
            ws.pump();
            assert!(!ws.closed, "and the first player still plays on its WebSocket");
        });
    }));
    let _ = std::fs::remove_dir_all(&dir);
    if let Err(e) = res {
        std::panic::resume_unwind(e);
    }
}

#[test]
fn wt_packet_cutoff() {
    let Ok(base) = std::env::var("TB_WT_BASE") else {
        eprintln!("wt_packet_cutoff skipped: set TB_WT_BASE=<base.game.shapes.json>");
        return;
    };
    let dir = std::env::temp_dir().join(format!("tb-wt-cut-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    let hash = cert(&dir, "a");
    let live = |n: &str| dir.join(n).to_str().unwrap().to_string();
    let key = ticket::b64u(&ticket::sha256(&[format!("{:?}{}", Instant::now(), std::process::id()).as_bytes()])) + "0123456789";
    let rt = tokio::runtime::Builder::new_multi_thread().worker_threads(2).enable_all().build().unwrap();
    let res = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
        rt.block_on(async {
            let udp = free_udp();
            let (srv, port) = serve(&base, &key, udp, &[("WT_CERT", live("a.pem")), ("WT_KEY", live("a.key"))]);
            wait("the listener", 5000, || srv.1.lock().unwrap().contains("WebTransport on udp"));
            let room = "pub-wnam-ctf-rscut1";
            let stats = |port: u16| healthz(port)["wtStats"].clone();
            for (fast, gid) in [(false, "rustwtcut0001"), (true, "rustwtcut0002")] {
                let q = format!("t={}&gid={gid}", ticket_for(&key, room, 60_000.0));
                let mut ws = Ws::open(port, &q);
                ws.first("init", 5000);
                let mut p = Page::open(udp, &format!("{}&room={room}&up=1", hand(&mut ws, &q)), &hash).await.expect("the session");
                p.text("init").await;
                let players = healthz(port)["players"].clone();
                // a message of 4096 bytes announced, then its bytes one at a time, each in a packet of its own
                p.send.write_all(&[0u8, 0, 16, 0, 0]).await.unwrap();
                let t = Instant::now();
                let mut sent = 0u32;
                while t.elapsed() < Duration::from_secs(5) && p.s.close_reason().is_none() && sent < 4000 {
                    if p.send.write_all(b"x").await.is_err() {
                        break;
                    }
                    sent += 1;
                    if fast {
                        // (about 1,000 a second: the timer's steps are too coarse for it)
                        let w = Instant::now();
                        while w.elapsed() < Duration::from_micros(950) {
                            tokio::task::yield_now().await;
                        }
                    } else {
                        tokio::time::sleep(Duration::from_millis(10)).await;
                    }
                }
                let secs = t.elapsed().as_secs_f64();
                eprintln!("  wt_packet_cutoff: {} {sent} one-byte writes in {secs:.1} s ({:.0} a second); {}", if fast { "fast:" } else { "a page's pace:" }, sent as f64 / secs, stats(port));
                if !fast {
                    assert!(p.s.close_reason().is_none() && stats(port)["flooded"] == 0, "under the limit: open, nothing counted");
                    p.s.close(1000, b"");
                    continue;
                }
                let c = closed(&p.s).await;
                assert!(p.s.close_reason().is_some(), "over 600 packets a second for two seconds: dropped");
                assert!((1.9..4.5).contains(&secs), "after two seconds over the limit, not at once: {secs:.1} s");
                assert_ne!(c.0, 1000, "not the room's close: {c:?}");
                assert_eq!(stats(port)["flooded"], 1, "counted as flooded: {}", stats(port));
                // the room never saw a message from it: no budget line, nothing refused, the seat held
                let mut lines = vec![];
                while let Some((k, b)) = p.next(200).await {
                    if k == 0 {
                        lines.push(String::from_utf8_lossy(&b).into_owned());
                    }
                }
                assert!(!lines.iter().any(|l| l.contains("Too many messages")), "the room's budget didn't fire");
                assert_eq!(healthz(port)["rejectsMin"], 0, "no reject of the room's: {}", healthz(port)["rejects"]);
                assert_eq!(healthz(port)["players"], players, "the seat is held, as after any drop");
            }
        })
    }));
    let _ = std::fs::remove_dir_all(&dir);
    if let Err(e) = res {
        std::panic::resume_unwind(e);
    }
}

/// 500 clients opening and closing sessions with every kind of abuse while four pages play (TB_WT_SOAK=<seconds>)
#[test]
fn wt_soak() {
    let (Ok(base), Some(secs)) = (std::env::var("TB_WT_BASE"), std::env::var("TB_WT_SOAK").ok().and_then(|s| s.parse::<u64>().ok())) else {
        eprintln!("wt_soak skipped: set TB_WT_BASE=<base.game.shapes.json> and TB_WT_SOAK=<seconds>");
        return;
    };
    let dir = std::env::temp_dir().join(format!("tb-wt-soak-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    cert(&dir, "a");
    let live = |n: &str| dir.join(n).to_str().unwrap().to_string();
    let key = ticket::b64u(&ticket::sha256(&[format!("{:?}{}", Instant::now(), std::process::id()).as_bytes()])) + "0123456789";
    let rt = tokio::runtime::Builder::new_multi_thread().worker_threads(4).enable_all().build().unwrap();
    let res = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
        rt.block_on(async {
            let udp = free_udp();
            // (every client here is one address: the per-address limits off, the process's own on)
            let (srv, port) = serve(&base, &key, udp, &[("WT_CERT", live("a.pem")), ("WT_KEY", live("a.key")), ("TB_HOST_GUARD", "0".into())]);
            wait("the listener", 5000, || srv.1.lock().unwrap().contains("WebTransport on udp"));
            let pid = srv.0.id();
            let raw = Arc::new(Raw::new());
            let room = "pub-wnam-ctf-rssoak1";
            let (rss0, fd0) = (rss_mb(pid), fds(pid));
            // four pages that play throughout
            let got = Arc::new(std::sync::atomic::AtomicU64::new(0));
            let mut pages = vec![];
            let mut keep = vec![];
            for i in 0..4 {
                let q = format!("t={}&gid=rustwtsoak{i:04}", ticket_for(&key, room, 3_600_000.0));
                let mut ws = Ws::open(port, &q);
                ws.first("init", 5000);
                let s = dial_with(&raw.wt, udp, &format!("{}&room={room}&up=1", hand(&mut ws, &q))).await.expect("a page's session");
                let (send, recv) = s.open_bi().await.unwrap();
                keep.push((ws, send, recv));
                let (s2, got) = (s.clone(), got.clone());
                tokio::spawn(async move {
                    let mut seq = 100u32;
                    // (a packet every other tick, as a page on a lossy link sends them: under the room's message budget)
                    let mut tick = tokio::time::interval(Duration::from_millis(34));
                    loop {
                        tokio::select! {
                            d = s2.read_datagram() => { if d.is_err() { return; } got.fetch_add(1, std::sync::atomic::Ordering::Relaxed); }
                            _ = tick.tick() => { seq += 1; let mut b = vec![1u8]; b.extend_from_slice(&seq.to_le_bytes()); b.push((seq / 15 % 2 * 8) as u8); let _ = s2.send_datagram(b.into()); }
                        }
                    }
                });
                pages.push(s);
            }
            tokio::time::sleep(Duration::from_secs(2)).await;
            let (rss1, fd1) = (rss_mb(pid), fds(pid));
            eprintln!("  wt_soak: empty {rss0:.1} MB {fd0} descriptors; four pages playing {rss1:.1} MB {fd1} descriptors");
            // the crowd
            let stop = Arc::new(std::sync::atomic::AtomicBool::new(false));
            let burst: u64 = std::env::var("TB_WT_SOAK_BURST").ok().and_then(|v| v.parse().ok()).unwrap_or(0);
            let born = Instant::now();
            let done = Arc::new(std::sync::atomic::AtomicU64::new(0));
            let mut crowd = vec![];
            for n in 0..500u64 {
                let (raw, stop, done, key) = (raw.clone(), stop.clone(), done.clone(), key.clone());
                crowd.push(tokio::spawn(async move {
                    let mut x = 0x9e3779b97f4a7c15u64.wrapping_mul(n + 1);
                    let mut rnd = move |m: u64| { x ^= x << 13; x ^= x >> 7; x ^= x << 17; x % m };
                    while !stop.load(std::sync::atomic::Ordering::Relaxed) {
                        // (TB_WT_SOAK_BURST=<seconds>: every so often the whole crowd holds back 4 s and then comes at
                        // once, as it does by itself on a stalled machine: the most connections and the most memory at once)
                        if burst > 0 && born.elapsed().as_secs() % burst < 4 {
                            tokio::time::sleep(Duration::from_millis(4000 - born.elapsed().as_millis() as u64 % (burst * 1000)).max(Duration::from_millis(1))).await;
                            continue;
                        }
                        tokio::time::sleep(Duration::from_millis(rnd(400))).await;
                        let gid = format!("rustwtcrowd{n:04}x{}", rnd(1_000_000));
                        let good = format!("t={}&gid={gid}&room={room}&up=1", ticket_for(&key, room, 60_000.0));
                        match rnd(10) {
                            // a wrong ticket; a wrong path
                            0 => { if let Ok(s) = dial_with(&raw.wt, udp, &format!("t=bad&gid={gid}&up=1")).await { let _ = tokio::time::timeout(Duration::from_secs(3), s.closed()).await; } }
                            1 => { let _ = tokio::time::timeout(Duration::from_secs(3), raw.wt.connect(format!("https://127.0.0.1:{udp}/nope?x=1").parse::<url::Url>().unwrap())).await; }
                            // nobody's seat, then a message too big, or garbage on the stream
                            2 | 3 => { if let Ok(s) = dial_with(&raw.wt, udp, &good).await { if let Ok((mut w, _r)) = s.open_bi().await { let junk = vec![if rnd(2) == 0 { 0u8 } else { 0xff }; 2000 + rnd(6000) as usize]; let _ = tokio::time::timeout(Duration::from_secs(2), w.write_all(&junk)).await; } let _ = tokio::time::timeout(Duration::from_secs(3), s.closed()).await; } }
                            // oversized datagrams; a flood of small ones
                            4 => { if let Ok(s) = dial_with(&raw.wt, udp, &good).await { for _ in 0..60 { let _ = s.send_datagram(vec![7u8; 100 + rnd(900) as usize].into()); } let _ = tokio::time::timeout(Duration::from_secs(2), s.closed()).await; } }
                            5 => { if let Ok(s) = dial_with(&raw.wt, udp, &good).await { for _ in 0..2000 { let _ = s.send_datagram(vec![0x22u8, 1, 2].into()); } let _ = tokio::time::timeout(Duration::from_secs(2), s.closed()).await; } }
                            // a connection that says nothing, held; one that fills its streams before CONNECT
                            6 => { if let Ok(c) = raw.quic(udp).await { tokio::time::sleep(Duration::from_millis(500 + rnd(6000))).await; drop(c); } }
                            7 => { if let Ok(c) = raw.quic(udp).await { for _ in 0..2 { if let Ok(Ok((mut w, _r))) = tokio::time::timeout(Duration::from_millis(500), c.open_bi()).await { let _ = tokio::time::timeout(Duration::from_millis(800), w.write_all(&vec![0x41u8; 200_000])).await; } } let _ = tokio::time::timeout(Duration::from_millis(500), c.open_uni()).await; drop(c); } }
                            // a session opened and dropped at once, with and without a stream
                            8 => { if let Ok(s) = dial_with(&raw.wt, udp, &good).await { drop(s); } }
                            _ => { if let Ok(s) = dial_with(&raw.wt, udp, &good).await { let _ = s.open_bi().await; tokio::time::sleep(Duration::from_millis(rnd(1500))).await; s.close(1000, b""); } }
                        }
                        done.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
                    }
                }));
            }
            // (TB_WT_SOAK_EVERY: seconds between the lines, 5)
            let every: u64 = std::env::var("TB_WT_SOAK_EVERY").ok().and_then(|v| v.parse().ok()).filter(|v| *v > 0).unwrap_or(5);
            let t0 = Instant::now();
            let (mut rss_max, mut fd_max, mut conns_max, mut slow) = (0f64, 0usize, 0u64, u64::MAX);
            let mut last = got.load(std::sync::atomic::Ordering::Relaxed);
            let mut rows = vec![];
            while t0.elapsed() < Duration::from_secs(secs) {
                tokio::time::sleep(Duration::from_secs(every)).await;
                let (r, f, h) = (rss_mb(pid), fds(pid), healthz(port));
                let now = got.load(std::sync::atomic::Ordering::Relaxed);
                let per = (now - last) / every / 4;
                last = now;
                rss_max = rss_max.max(r);
                fd_max = fd_max.max(f);
                conns_max = conns_max.max(h["wtStats"]["conns"].as_u64().unwrap_or(0));
                slow = slow.min(per);
                rows.push(r);
                eprintln!("  wt_soak: {:>4.0} s  {r:>6.1} MB  {f:>4} descriptors  {per:>2} snapshots/s a page  {} sessions tried  {}", t0.elapsed().as_secs_f64(), done.load(std::sync::atomic::Ordering::Relaxed), h["wtStats"]);
                assert!(!h.is_null(), "/healthz answers");
            }
            stop.store(true, std::sync::atomic::Ordering::Relaxed);
            for c in &crowd {
                c.abort();
            }
            tokio::time::sleep(Duration::from_secs(12)).await;
            let (rss2, fd2, h) = (rss_mb(pid), fds(pid), healthz(port));
            eprintln!("  wt_soak: after  {rss2:.1} MB  {fd2} descriptors  {}; most {rss_max:.1} MB, {fd_max} descriptors, {conns_max} connections; slowest spell {slow} snapshots/s a page", h["wtStats"]);
            assert!(done.load(std::sync::atomic::Ordering::Relaxed) > 500, "the crowd came");
            assert!(conns_max <= 400, "never more connections than the process's limit: {conns_max}");
            assert!(rss_max < rss1 + 120.0, "memory bounded: {rss_max:.1} MB");
            // (the most is a high-water mark, reached when the most connections were open at once; what a leak would
            // show is growth after it: the last quarter's most against the three quarters before it)
            let q = rows.len() * 3 / 4;
            let (a, b) = (rows[..q.max(1)].iter().cloned().fold(0.0, f64::max), rows[q..].iter().cloned().fold(0.0, f64::max));
            eprintln!("  wt_soak: memory's most in the first three quarters {a:.1} MB, in the last {b:.1} MB");
            assert!(b < a + 6.0, "memory flat at the end: {a:.1} MB then {b:.1} MB");
            assert!(fd_max <= fd1 + 2 * 400 + 16, "descriptors bounded: {fd_max}");
            assert!(fd2 <= fd1 + 4, "descriptors back: {fd2} (were {fd1})");
            assert!(h["wtStats"]["conns"] == 4 && h["wtStats"]["sessions"] == 4, "only the four pages left: {}", h["wtStats"]);
            assert!(pages.iter().all(|p| p.close_reason().is_none()) && slow >= 30, "the pages played throughout: slowest {slow} a second");
            drop(keep);
        })
    }));
    let _ = std::fs::remove_dir_all(&dir);
    if let Err(e) = res {
        std::panic::resume_unwind(e);
    }
}
