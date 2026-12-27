use std::io::{ErrorKind, Read, Write};
use std::net::{Shutdown, TcpListener, TcpStream, ToSocketAddrs};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

/// connections carried at once (the brain's sockets, one per room with bots, and World's calls)
const MAX_CONNS: usize = 256;
/// a request head past this is refused (World's and the brain's are under 1 KB)
const HEAD_MAX: usize = 16 * 1024;
const CONNECT_MS: u64 = 5_000;
/// after the room stops sending, how long the upstream's answer may still take
const LINGER_S: u64 = 15;

/// where the connections go: the upstream's host for the Host header and the certificate, its address, and TLS or not
#[derive(Debug, PartialEq)]
pub struct Upstream {
    pub tls: bool,
    pub host: String,
    pub port: u16,
}

/// https://name[:port] (or http://), no path
pub fn upstream_of(url: &str) -> Option<Upstream> {
    let (tls, rest) = if let Some(r) = url.strip_prefix("https://") { (true, r) } else { (false, url.strip_prefix("http://")?) };
    let rest = rest.trim_end_matches('/');
    if rest.is_empty() || rest.contains('/') || rest.contains('@') {
        return None;
    }
    let (host, port) = match rest.rsplit_once(':') {
        Some((h, p)) => (h, p.parse::<u16>().ok()?),
        None => (rest, if tls { 443 } else { 80 }),
    };
    if host.is_empty() || !host.chars().all(|c| c.is_ascii_alphanumeric() || c == '.' || c == '-') {
        return None;
    }
    Some(Upstream { tls, host: host.to_ascii_lowercase(), port })
}

impl Upstream {
    /// the Host header's value: the name, with the port only when it isn't the scheme's own
    pub fn authority(&self) -> String {
        if self.port == if self.tls { 443 } else { 80 } { self.host.clone() } else { format!("{}:{}", self.host, self.port) }
    }
}

/// the request head with its Host line's value replaced (one added when there was none); None: not a request head
pub fn rewrite_host(head: &str, authority: &str) -> Option<String> {
    let mut lines = head.split("\r\n");
    let first = lines.next()?;
    if first.split(' ').count() != 3 || !first.ends_with("HTTP/1.1") {
        return None;
    }
    let mut out = String::with_capacity(head.len() + 32);
    out.push_str(first);
    out.push_str("\r\n");
    out.push_str("Host: ");
    out.push_str(authority);
    out.push_str("\r\n");
    for l in lines {
        if l.is_empty() || l.split_once(':').map_or(false, |(k, _)| k.trim().eq_ignore_ascii_case("host")) {
            continue;
        }
        out.push_str(l);
        out.push_str("\r\n");
    }
    out.push_str("\r\n");
    Some(out)
}

pub(crate) fn tls_config() -> Result<Arc<rustls::ClientConfig>, String> {
    use rustls::pki_types::{pem::PemObject, CertificateDer};
    let path = std::env::var("TB_CA_FILE").unwrap_or_else(|_| "/etc/ssl/certs/ca-certificates.crt".into());
    let mut roots = rustls::RootCertStore::empty();
    let certs = CertificateDer::pem_file_iter(&path).map_err(|e| format!("{path}: {e}"))?;
    for c in certs {
        let c = c.map_err(|e| format!("{path}: {e}"))?;
        let _ = roots.add(c);
    }
    if roots.is_empty() {
        return Err(format!("{path}: no certificates"));
    }
    let mut cfg = rustls::ClientConfig::builder_with_provider(Arc::new(rustls::crypto::ring::default_provider()))
        .with_safe_default_protocol_versions()
        .map_err(|e| e.to_string())?
        .with_root_certificates(roots)
        .with_no_client_auth();
    cfg.alpn_protocols = vec![b"http/1.1".to_vec()];
    Ok(Arc::new(cfg))
}

/// the head of what the room sent (up to the blank line) and what came after it in the same reads
fn read_head(c: &mut TcpStream) -> Option<(String, Vec<u8>)> {
    let mut buf = Vec::with_capacity(1024);
    let mut chunk = [0u8; 4096];
    loop {
        let n = c.read(&mut chunk).ok()?;
        if n == 0 {
            return None;
        }
        buf.extend_from_slice(&chunk[..n]);
        if let Some(end) = buf.windows(4).position(|w| w == b"\r\n\r\n") {
            let head = String::from_utf8(buf[..end].to_vec()).ok()?;
            return Some((head, buf[end + 4..].to_vec()));
        }
        if buf.len() > HEAD_MAX {
            return None;
        }
    }
}

fn connect(up: &Upstream) -> Option<TcpStream> {
    let addrs = (up.host.as_str(), up.port).to_socket_addrs().ok()?;
    for a in addrs {
        if let Ok(s) = TcpStream::connect_timeout(&a, Duration::from_millis(CONNECT_MS)) {
            let _ = s.set_nodelay(true);
            return Some(s);
        }
    }
    None
}

/// plain both ways (a local run's http:// upstream)
fn carry_plain(mut client: TcpStream, mut up: TcpStream, first: &[u8], ws: bool) {
    if up.write_all(first).is_err() {
        return;
    }
    let (Ok(mut c2), Ok(mut u2)) = (client.try_clone(), up.try_clone()) else { return };
    let t = std::thread::spawn(move || {
        let _ = std::io::copy(&mut u2, &mut c2);
        let _ = c2.shutdown(Shutdown::Write);
    });
    let _ = std::io::copy(&mut client, &mut up);
    if ws {
        let _ = up.shutdown(Shutdown::Both);
    } else {
        let _ = up.set_read_timeout(Some(Duration::from_secs(LINGER_S)));
    }
    let _ = t.join();
    let _ = up.shutdown(Shutdown::Both);
}

/// TLS to the upstream: the handshake and the first bytes on this thread, then the room to the upstream here and the
/// upstream to the room on a second thread, one connection state between them under a lock (each direction's socket
/// reads happen outside it)
fn carry_tls(mut client: TcpStream, up: TcpStream, first: &[u8], cfg: Arc<rustls::ClientConfig>, host: &str, ws: bool) {
    let Ok(name) = rustls::pki_types::ServerName::try_from(host.to_string()) else { return };
    let Ok(conn) = rustls::ClientConnection::new(cfg, name) else { return };
    let mut s = rustls::StreamOwned::new(conn, up);
    if s.write_all(first).and_then(|_| s.flush()).is_err() {
        return;
    }
    let rustls::StreamOwned { conn, sock } = s;
    let conn = Arc::new(Mutex::new(conn));
    let (Ok(mut up_r), Ok(mut up_w2), Ok(mut c_w)) = (sock.try_clone(), sock.try_clone(), client.try_clone()) else { return };
    let mut up_w = sock;
    let conn2 = conn.clone();
    let t = std::thread::spawn(move || {
        let mut raw = vec![0u8; 16384];
        let mut plain = vec![0u8; 16384];
        loop {
            let n = match up_r.read(&mut raw) {
                Ok(0) | Err(_) => break,
                Ok(n) => n,
            };
            let mut out = Vec::new();
            let mut done = false;
            {
                let Ok(mut c) = conn2.lock() else { break };
                let mut rd = &raw[..n];
                while !rd.is_empty() {
                    if c.read_tls(&mut rd).is_err() {
                        done = true;
                        break;
                    }
                    if c.process_new_packets().is_err() {
                        done = true;
                        break;
                    }
                }
                loop {
                    match c.reader().read(&mut plain) {
                        Ok(0) => {
                            done = true;
                            break;
                        }
                        Ok(k) => out.extend_from_slice(&plain[..k]),
                        Err(e) if e.kind() == ErrorKind::WouldBlock => break,
                        Err(_) => {
                            done = true;
                            break;
                        }
                    }
                }
                while c.wants_write() {
                    if c.write_tls(&mut up_w2).is_err() {
                        done = true;
                        break;
                    }
                }
            }
            if !out.is_empty() && c_w.write_all(&out).is_err() {
                break;
            }
            if done {
                break;
            }
        }
        let _ = c_w.shutdown(Shutdown::Write);
    });
    let mut buf = vec![0u8; 16384];
    loop {
        let n = match client.read(&mut buf) {
            Ok(0) | Err(_) => break,
            Ok(n) => n,
        };
        let Ok(mut c) = conn.lock() else { break };
        if c.writer().write_all(&buf[..n]).is_err() {
            break;
        }
        let mut bad = false;
        while c.wants_write() {
            if c.write_tls(&mut up_w).is_err() {
                bad = true;
                break;
            }
        }
        if bad {
            break;
        }
    }
    // (the room is done: a brain socket it closed is closed upstream at once; a request's answer still on its way comes
    // through, the upstream given at most LINGER_S more)
    let close = |up_w: &mut TcpStream| {
        if let Ok(mut c) = conn.lock() {
            c.send_close_notify();
            while c.wants_write() {
                if c.write_tls(up_w).is_err() {
                    break;
                }
            }
        }
    };
    if ws {
        close(&mut up_w);
        let _ = up_w.shutdown(Shutdown::Both);
        let _ = t.join();
        return;
    }
    let _ = up_w.set_read_timeout(Some(Duration::from_secs(LINGER_S)));
    let _ = t.join();
    close(&mut up_w);
    let _ = up_w.shutdown(Shutdown::Both);
}

fn one(mut client: TcpStream, up: &Upstream, cfg: Option<Arc<rustls::ClientConfig>>) {
    let _ = client.set_nodelay(true);
    let _ = client.set_read_timeout(Some(Duration::from_secs(10)));
    let Some((head, rest)) = read_head(&mut client) else { return };
    let _ = client.set_read_timeout(None);
    let Some(head) = rewrite_host(&head, &up.authority()) else {
        let _ = client.write_all(b"HTTP/1.1 400 Bad Request\r\ncontent-length: 0\r\nconnection: close\r\n\r\n");
        return;
    };
    let Some(sock) = connect(up) else {
        let _ = client.write_all(b"HTTP/1.1 502 Bad Gateway\r\ncontent-length: 0\r\nconnection: close\r\n\r\n");
        return;
    };
    // (a WebSocket: the brain's channel, long-lived, closed upstream as soon as the room closes it)
    let ws = head.lines().any(|l| l.split_once(':').map_or(false, |(k, v)| k.trim().eq_ignore_ascii_case("upgrade") && v.trim().eq_ignore_ascii_case("websocket")));
    let mut first = head.into_bytes();
    first.extend_from_slice(&rest);
    match cfg {
        Some(cfg) => carry_tls(client, sock, &first, cfg, &up.host, ws),
        None => carry_plain(client, sock, &first, ws),
    }
}

pub fn run(listen: &str, upstream: &str) {
    let Some(up) = upstream_of(upstream) else {
        eprintln!("tls-proxy: the upstream must be https://name[:port] or http://name[:port], got {upstream}");
        std::process::exit(64);
    };
    let cfg = if up.tls {
        match tls_config() {
            Ok(c) => Some(c),
            Err(e) => {
                eprintln!("tls-proxy: the roots: {e}");
                std::process::exit(78);
            }
        }
    } else {
        None
    };
    let l = match TcpListener::bind(listen) {
        Ok(l) => l,
        Err(e) => {
            eprintln!("tls-proxy: listen on {listen}: {e}");
            std::process::exit(71);
        }
    };
    println!("tls-proxy: {listen} to {}://{}", if up.tls { "https" } else { "http" }, up.authority());
    let up = Arc::new(up);
    let live = Arc::new(AtomicUsize::new(0));
    for c in l.incoming() {
        let Ok(c) = c else { continue };
        if live.load(Ordering::Relaxed) >= MAX_CONNS {
            drop(c);
            continue;
        }
        live.fetch_add(1, Ordering::Relaxed);
        let (up, cfg, live) = (up.clone(), cfg.clone(), live.clone());
        let spawned = std::thread::Builder::new().stack_size(256 * 1024).spawn(move || {
            one(c, &up, cfg);
            live.fetch_sub(1, Ordering::Relaxed);
        });
        if spawned.is_err() {
            eprintln!("tls-proxy: no thread for a connection");
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn upstreams() {
        assert_eq!(upstream_of("https://example.com"), Some(Upstream { tls: true, host: "example.com".into(), port: 443 }));
        assert_eq!(upstream_of("https://Example.com/"), Some(Upstream { tls: true, host: "example.com".into(), port: 443 }));
        assert_eq!(upstream_of("http://host.docker.internal:8787"), Some(Upstream { tls: false, host: "host.docker.internal".into(), port: 8787 }));
        assert_eq!(upstream_of("https://a.b:8443").unwrap().authority(), "a.b:8443");
        assert_eq!(upstream_of("https://a.b").unwrap().authority(), "a.b");
        assert_eq!(upstream_of("ftp://a.b"), None);
        assert_eq!(upstream_of("https://a.b/x"), None);
        assert_eq!(upstream_of("https://u@a.b"), None);
        assert_eq!(upstream_of("https://"), None);
    }
    #[test]
    fn host_rewritten() {
        let h = "GET /api/__host/brain?room=x HTTP/1.1\r\nHost: 127.0.0.1:8899\r\nUpgrade: websocket\r\nx-tb-host-key: k";
        assert_eq!(rewrite_host(h, "example.com").unwrap(), "GET /api/__host/brain?room=x HTTP/1.1\r\nHost: example.com\r\nUpgrade: websocket\r\nx-tb-host-key: k\r\n\r\n");
        // (no Host: one added; a lower-case host line replaced, never kept twice)
        assert_eq!(rewrite_host("POST /api/__host/report HTTP/1.1\r\ncontent-length: 2", "a.b").unwrap(), "POST /api/__host/report HTTP/1.1\r\nHost: a.b\r\ncontent-length: 2\r\n\r\n");
        assert_eq!(rewrite_host("GET / HTTP/1.1\r\nhost: x\r\nHOST: y", "a.b").unwrap(), "GET / HTTP/1.1\r\nHost: a.b\r\n\r\n");
        assert_eq!(rewrite_host("hello", "a.b"), None);
        assert_eq!(rewrite_host("GET / HTTP/1.0", "a.b"), None);
    }
}
