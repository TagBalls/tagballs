//! A room's channel to its BotBrain (src/server/botBrainBox.ts): a WebSocket client to the Worker's /api/__host/brain
//! with the shared host key in `x-tb-host-key`, non-blocking, pumped once a tick. Plain ws:// only: on a box it goes to
//! a local proxy that holds the TLS to the Worker. Any failure is a close; the link holds the bots still
//! until the next try (BRAIN.retry ticks), where the TypeScript room would think for them.
use std::io::{ErrorKind, Read, Write};
use std::net::TcpStream;

pub struct Channel {
    sock: TcpStream,
    open: bool,
    inbuf: Vec<u8>,
    outbuf: Vec<u8>,
    mask_seed: u32,
}

/// ws://host:port/path?query as the host and port, and the path asked for: the host ends at the path or, with none, at
/// the query (ws://host:port?room=x asks for /?room=x; it once took "port?room=x" as the port, and never connected)
fn split_url(url: &str) -> Option<(&str, String)> {
    let rest = url.strip_prefix("ws://")?;
    Some(match rest.find(['/', '?']) {
        Some(i) if rest[i..].starts_with('?') => (&rest[..i], format!("/{}", &rest[i..])),
        Some(i) => (&rest[..i], rest[i..].to_string()),
        None => (rest, "/".to_string()),
    })
}

impl Channel {
    /// connect to ws://host:port/path?query (the key is sent as the header, never logged)
    pub fn connect(url: &str, key: &str) -> Option<Channel> {
        let (hostport, path) = split_url(url)?;
        let sock = TcpStream::connect(hostport).ok()?;
        let _ = sock.set_nodelay(true);
        sock.set_nonblocking(true).ok()?;
        let req = format!("GET {path} HTTP/1.1\r\nHost: {hostport}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: dGJyYWlubGluazEyMzQ1Ng==\r\nSec-WebSocket-Version: 13\r\nx-tb-host-key: {key}\r\n\r\n");
        Some(Channel { sock, open: false, inbuf: vec![], outbuf: req.into_bytes(), mask_seed: 0x2545f491 })
    }
    /// a message for the brain (text: the roster; binary: a state), masked as a client's frames are
    pub fn send(&mut self, text: bool, d: &[u8]) {
        let op = if text { 1 } else { 2 };
        self.outbuf.push(0x80 | op);
        if d.len() < 126 {
            self.outbuf.push(0x80 | d.len() as u8);
        } else if d.len() < 65536 {
            self.outbuf.push(0x80 | 126);
            self.outbuf.extend_from_slice(&(d.len() as u16).to_be_bytes());
        } else {
            self.outbuf.push(0x80 | 127);
            self.outbuf.extend_from_slice(&(d.len() as u64).to_be_bytes());
        }
        self.mask_seed ^= self.mask_seed << 13;
        self.mask_seed ^= self.mask_seed >> 17;
        self.mask_seed ^= self.mask_seed << 5;
        let m = self.mask_seed.to_be_bytes();
        self.outbuf.extend_from_slice(&m);
        self.outbuf.extend(d.iter().enumerate().map(|(i, b)| b ^ m[i & 3]));
    }
    /// write what's waiting and read what came: the brain's binary messages (its keys); Err: the channel is gone
    pub fn pump(&mut self) -> Result<Vec<Vec<u8>>, ()> {
        while !self.outbuf.is_empty() {
            match self.sock.write(&self.outbuf) {
                Ok(0) => return Err(()),
                Ok(n) => { self.outbuf.drain(..n); }
                Err(e) if e.kind() == ErrorKind::WouldBlock => break,
                Err(_) => return Err(()),
            }
        }
        let mut buf = [0u8; 16384];
        loop {
            match self.sock.read(&mut buf) {
                Ok(0) => return Err(()),
                Ok(n) => self.inbuf.extend_from_slice(&buf[..n]),
                Err(e) if e.kind() == ErrorKind::WouldBlock => break,
                Err(_) => return Err(()),
            }
        }
        if !self.open {
            let Some(end) = self.inbuf.windows(4).position(|w| w == b"\r\n\r\n") else { return Ok(vec![]) };
            let head = String::from_utf8_lossy(&self.inbuf[..end]).to_string();
            if !head.starts_with("HTTP/1.1 101") {
                return Err(());
            }
            self.inbuf.drain(..end + 4);
            self.open = true;
        }
        let mut out = vec![];
        loop {
            let b = &self.inbuf;
            if b.len() < 2 {
                break;
            }
            let op = b[0] & 15;
            let masked = b[1] & 0x80 != 0;
            let (mut len, mut o) = ((b[1] & 127) as usize, 2usize);
            if len == 126 {
                if b.len() < 4 { break; }
                len = u16::from_be_bytes([b[2], b[3]]) as usize;
                o = 4;
            } else if len == 127 {
                if b.len() < 10 { break; }
                len = u64::from_be_bytes(b[2..10].try_into().unwrap()) as usize;
                o = 10;
            }
            // (a frame past 16 MB is never the brain's: the channel is closed rather than `o + len` wrapping into a
            // slice that panics)
            if len > 1 << 24 {
                return Err(());
            }
            let mo = o;
            if masked { o += 4; }
            if b.len() < o + len {
                break;
            }
            let mut p = b[o..o + len].to_vec();
            if masked {
                let m = [b[mo], b[mo + 1], b[mo + 2], b[mo + 3]];
                for (i, x) in p.iter_mut().enumerate() { *x ^= m[i & 3]; }
            }
            self.inbuf.drain(..o + len);
            match op {
                2 => out.push(p),
                8 => return Err(()),
                // (a ping: pong it back; text: nothing the room needs)
                9 => { self.outbuf.extend_from_slice(&[0x8a, 0x80, 0, 0, 0, 0]); }
                _ => {}
            }
        }
        Ok(out)
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn urls() {
        assert_eq!(super::split_url("ws://127.0.0.1:9000?room=kb1"), Some(("127.0.0.1:9000", "/?room=kb1".to_string())));
        assert_eq!(super::split_url("ws://127.0.0.1:9000/?room=kb1"), Some(("127.0.0.1:9000", "/?room=kb1".to_string())));
        assert_eq!(super::split_url("ws://h:1/api/__host/brain?room=x"), Some(("h:1", "/api/__host/brain?room=x".to_string())));
        assert_eq!(super::split_url("ws://h:1"), Some(("h:1", "/".to_string())));
        assert_eq!(super::split_url("wss://h:1"), None);
    }
}
