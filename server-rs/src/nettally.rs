//! A room's bandwidth, counted (server/netTally.ts, shared/netMeter.ts "Bandwidth from real
//! traffic", the Rust mirror). Each seated socket counts what it is handed and what it reads (bytes and messages, by
//! spectator or player; every socket here is a WebSocket), the room takes those counts into its running totals, and
//! once a second (60 ticks) files how far the totals moved under the room's size, with the seconds of each kind of
//! socket open. The minute report carries the sums as `net` (6 buckets of 11 numbers), with `netSw` and `netBuild`.

/// shared/netMeter.ts NET_BUCKETS: 1-2, 3-4, 5-8, 9-12, 13+ people playing, then spectators
pub const NET_SPEC: usize = 5;
pub const NET_W: usize = 11;
pub const NET_LEN: usize = 6 * NET_W;
const NF_SECS: usize = 0;
const NF_DOWN: usize = 1;
const NF_UP: usize = 2;
const NF_MDOWN: usize = 3;
const NF_MUP: usize = 4;
pub fn net_bucket(people: usize) -> usize {
    match people {
        0..=2 => 0,
        3..=4 => 1,
        5..=8 => 2,
        9..=12 => 3,
        _ => 4,
    }
}
fn net_at(bucket: usize, tp: usize, field: usize) -> usize {
    bucket * NET_W + 1 + tp * 5 + field
}

/// the running totals' slots, as netTally.ts: (spectator ? 2 : 0) + (WebTransport ? 1 : 0), plus 4 for bytes up, 8
/// messages down, 12 messages up
const UP: usize = 4;
const MD: usize = 8;
const MU: usize = 12;

/// one socket's counts since the room last took them (by spectator or player: slot 0 or 2, WebSocket)
#[derive(Default, Clone)]
pub struct SockMeter {
    pub c: [f64; 16],
    /// the socket's player is on the spectators now (set by the room before it sends and as messages arrive)
    pub spec: bool,
    /// a WebTransport session (wt.rs), not a WebSocket
    pub wt: bool,
}
impl SockMeter {
    /// a length as the TypeScript counts it: a text message's UTF-16 units, a binary one's bytes
    fn len(op: u8, payload: &[u8]) -> f64 {
        if op == 1 && !payload.is_ascii() {
            std::str::from_utf8(payload).map_or(payload.len(), |s| s.encode_utf16().count()) as f64
        } else {
            payload.len() as f64
        }
    }
    pub fn down(&mut self, op: u8, payload: &[u8]) {
        let s = if self.spec { 2 } else { 0 } + self.wt as usize;
        self.c[s] += Self::len(op, payload);
        self.c[MD + s] += 1.0;
    }
    pub fn up(&mut self, op: u8, payload: &[u8]) {
        let s = if self.spec { 2 } else { 0 } + self.wt as usize;
        self.c[UP + s] += Self::len(op, payload);
        self.c[MU + s] += 1.0;
    }
}

#[derive(Clone)]
pub struct NetTally {
    c: [f64; 16],
    last: [f64; 16],
    acc: [f64; NET_LEN],
    any: bool,
    k: u32,
    /// (live-cost-room) the bytes down already given to /healthz totals.kinds: WebSocket, WebTransport
    cost_seen: [f64; 2],
}
impl Default for NetTally {
    fn default() -> Self {
        NetTally { c: [0.0; 16], last: [0.0; 16], acc: [0.0; NET_LEN], any: false, k: 0, cost_seen: [0.0; 2] }
    }
}
impl NetTally {
    /// (live-cost-room) payload bytes down taken into the totals since the last call, players' and spectators':
    /// (WebSocket, WebTransport); the counts move when the room takes its sockets' (once a second, and as one leaves)
    pub fn down_moved(&mut self) -> (u64, u64) {
        let now = [self.c[0] + self.c[2], self.c[1] + self.c[3]];
        let d = ((now[0] - self.cost_seen[0]).max(0.0) as u64, (now[1] - self.cost_seen[1]).max(0.0) as u64);
        self.cost_seen = now;
        d
    }
    /// a socket's counts into the room's totals (before each sample, and when the socket leaves the room)
    pub fn take_from(&mut self, m: &mut SockMeter) {
        for i in 0..16 {
            self.c[i] += m.c[i];
        }
        m.c = [0.0; 16];
    }
    /// once a tick: true every 60 ticks, when the room takes its sockets' counts and samples (netTally.ts tick)
    pub fn due(&mut self) -> bool {
        self.k += 1;
        if self.k < 60 {
            return false;
        }
        self.k = 0;
        true
    }
    /// the totals' movement since the last sample, filed under the room's size now, with `secs` of each open socket
    pub fn sample(&mut self, n: [u32; 4], secs: f64) {
        let people = (n[0] + n[1]) as usize;
        let b = net_bucket(people.max(1));
        for s in 0..4 {
            let bucket = if s >= 2 { NET_SPEC } else { b };
            let tp = s & 1;
            let down = self.c[s] - self.last[s];
            if n[s] == 0 && down == 0.0 {
                continue;
            }
            self.acc[net_at(bucket, tp, NF_SECS)] += n[s] as f64 * secs;
            self.acc[net_at(bucket, tp, NF_DOWN)] += down;
            self.acc[net_at(bucket, tp, NF_UP)] += self.c[UP + s] - self.last[UP + s];
            self.acc[net_at(bucket, tp, NF_MDOWN)] += self.c[MD + s] - self.last[MD + s];
            self.acc[net_at(bucket, tp, NF_MUP)] += self.c[MU + s] - self.last[MU + s];
            self.any = true;
        }
        if people > 0 {
            self.acc[b * NET_W] += secs;
        }
        if n[2] + n[3] > 0 {
            self.acc[NET_SPEC * NET_W] += secs;
        }
        self.last = self.c;
    }
    /// this report's numbers (bytes whole, seconds to a tenth), or None with nothing counted; starts over
    pub fn take(&mut self) -> Option<Vec<f64>> {
        if !self.any {
            return None;
        }
        let out = self.acc.iter().enumerate().map(|(i, v)| {
            let f = i % NET_W;
            if f == 0 || f == 1 || f == 6 { crate::room::js_round(v * 10.0) / 10.0 } else { crate::room::js_round(*v) }
        }).collect();
        self.acc = [0.0; NET_LEN];
        self.any = false;
        Some(out)
    }
}

/// the wire switches this process grants a page that asks (netTally.ts NET_SW, in its order): wire 5, the age flag,
/// the scoreboard as changes, one ping a second, a lossy link's packet every other tick (BUNDLE_EVERY 2), redundant
/// inputs, acked deltas, WebTransport (the switch, TB_WT: whether or not it listens here), writes batched a tick
pub fn net_sw() -> String {
    format!("w5 age sd ps b2 red ack {}cork", if std::env::var("TB_WT").as_deref() != Ok("0") { "wt " } else { "" })
}

/// the build this process runs, for the bandwidth hours (netBuild, 12 characters of [\w.-]): `rs-` and the commit
/// it was started as (boxinfo.rs build_label); empty when unknown
pub fn net_build() -> String {
    let c: String = crate::boxinfo::build_label().chars().filter(|c| c.is_ascii_alphanumeric() || *c == '_' || *c == '.' || *c == '-').collect();
    if c.is_empty() || c == "unknown" { String::new() } else { format!("rs-{}", &c[..c.len().min(9)]) }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// (live-cost-room) bytes down moved since the last call, by transport, spectators with players; up not counted
    #[test]
    fn down_moved_by_transport() {
        let mut t = NetTally::default();
        assert_eq!(t.down_moved(), (0, 0));
        let mut p = SockMeter::default();
        let mut w = SockMeter { wt: true, ..Default::default() };
        let mut s = SockMeter { spec: true, ..Default::default() };
        p.down(2, &[0; 60]);
        p.up(2, &[0; 6]);
        w.down(2, &[0; 50]);
        s.down(2, &[0; 40]);
        t.take_from(&mut p);
        t.take_from(&mut w);
        t.take_from(&mut s);
        assert_eq!(t.down_moved(), (100, 50));
        assert_eq!(t.down_moved(), (0, 0));
        w.down(2, &[0; 7]);
        t.take_from(&mut w);
        t.sample([1, 1, 1, 0], 1.0);
        assert_eq!(t.down_moved(), (0, 7));
    }

    /// netTally.ts's rule: a second of a 5-8 room filed under bucket 2, spectators under bucket 5 with a room second
    #[test]
    fn buckets_and_seconds() {
        let mut t = NetTally::default();
        let mut p = SockMeter::default();
        let mut s = SockMeter { spec: true, ..Default::default() };
        p.down(2, &[0; 60]);
        p.down(1, b"{\"t\":\"x\"}");
        p.up(2, &[0; 6]);
        s.down(2, &[0; 60]);
        t.take_from(&mut p);
        t.take_from(&mut s);
        for _ in 0..59 {
            assert!(!t.due());
        }
        assert!(t.due());
        t.sample([6, 0, 1, 0], 1.0);
        let v = t.take().unwrap();
        assert_eq!(v.len(), NET_LEN);
        assert_eq!(v[2 * NET_W], 1.0);
        assert_eq!(v[net_at(2, 0, NF_SECS)], 6.0);
        assert_eq!(v[net_at(2, 0, NF_DOWN)], 69.0);
        assert_eq!(v[net_at(2, 0, NF_UP)], 6.0);
        assert_eq!(v[net_at(2, 0, NF_MDOWN)], 2.0);
        assert_eq!(v[net_at(2, 0, NF_MUP)], 1.0);
        assert_eq!(v[NET_SPEC * NET_W], 1.0);
        assert_eq!(v[net_at(NET_SPEC, 0, NF_SECS)], 1.0);
        assert_eq!(v[net_at(NET_SPEC, 0, NF_DOWN)], 60.0);
        assert!(t.take().is_none());
        // (a WebTransport session's counts are filed apart, netTally.ts tp 1)
        let mut w = SockMeter { wt: true, ..Default::default() };
        w.down(2, &[0; 40]);
        w.up(2, &[0; 19]);
        t.take_from(&mut w);
        t.sample([1, 1, 0, 0], 1.0);
        let v = t.take().unwrap();
        assert_eq!((v[net_at(0, 1, NF_SECS)], v[net_at(0, 1, NF_DOWN)], v[net_at(0, 1, NF_UP)], v[net_at(0, 0, NF_DOWN)]), (1.0, 40.0, 19.0, 0.0));
        // (a quiet second with sockets open still counts their seconds; a text message counts UTF-16 units)
        let mut q = SockMeter::default();
        q.down(1, "é😀".as_bytes());
        t.take_from(&mut q);
        t.sample([1, 0, 0, 0], 1.0);
        let v = t.take().unwrap();
        assert_eq!(v[net_at(0, 0, NF_DOWN)], 3.0);
        assert_eq!(v[0], 1.0);
    }

    #[test]
    fn build_name() {
        let b = net_build();
        assert!(b.is_empty() || (b.starts_with("rs-") && b.len() <= 12), "{b}");
    }
}
