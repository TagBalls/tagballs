//! The box around the room process (roomHost.ts and roomProcs.ts): how many rooms it takes (MAX_ROOMS, per process;
//! none new while the machine has under MIN_FREE_MB free or the unit's memory is 90% used), several processes on one
//! box (PROCS: each leaves its counts in STATE_DIR/<port>.json every second, and each /healthz answers for the whole
//! box: its own plus every other process's that wrote in the last 3 s and isn't finishing its games), and the machine's
//! numbers /healthz gives (load, cores, memory, the unit's memory against its cap).
use serde_json::{json, Value};
use std::time::{SystemTime, UNIX_EPOCH};

/// roomHost.ts ROOMS_PER_CORE (Node's, measured with Expert bots thinking in the room; the Rust room's bots think in
/// the brain, so a box can take more once the room benchmark says so: MAX_ROOMS)
const ROOMS_PER_CORE: usize = 10;

pub struct BoxInfo {
    pub procs: usize,
    pub state_dir: String,
    pub max_rooms: usize,
    pub min_free_mb: f64,
    pub cores: usize,
    pub id: String,
    pub region: String,
    pub port: u16,
    pub started: std::time::Instant,
    /// the CPU %, of one core, over the last 10 s at least (roomHost.ts cpuPct): the last reading's time and CPU
    /// seconds, and the % it gave
    cpu: std::sync::Mutex<(std::time::Instant, f64, Option<f64>)>,
}

/// this process's counts (roomProcs.ts Counts)
#[derive(Clone, Copy)]
pub struct Counts {
    pub rooms: usize,
    pub players: usize,
    pub max: usize,
    pub full: bool,
    pub draining: bool,
}

fn ms() -> f64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map_or(0.0, |d| d.as_millis() as f64)
}
/// /proc/meminfo's field, MB (Linux; None elsewhere)
fn meminfo(k: &str) -> Option<f64> {
    let s = std::fs::read_to_string("/proc/meminfo").ok()?;
    let l = s.lines().find(|l| l.starts_with(&format!("{k}:")))?;
    Some((l.split_whitespace().nth(1)?.parse::<f64>().ok()? / 1024.0).round())
}
/// hostGuard.ts cgroupMem: the process's memory against its cgroup's limit (systemd MemoryMax), MB
pub fn cgroup_mem() -> Option<(f64, f64)> {
    let cg = std::fs::read_to_string("/proc/self/cgroup").ok()?;
    let path = cg.lines().find_map(|l| l.strip_prefix("0::"))?;
    let dir = format!("/sys/fs/cgroup{}", if path == "/" { "" } else { path });
    let max: f64 = std::fs::read_to_string(format!("{dir}/memory.max")).ok()?.trim().parse().ok()?;
    let cur: f64 = std::fs::read_to_string(format!("{dir}/memory.current")).ok()?.trim().parse().ok()?;
    Some(((cur / 1048576.0).round(), (max / 1048576.0).round()))
}
/// this process's resident memory, MB (Linux's /proc/self/statm)
fn rss_mb() -> Option<f64> {
    let s = std::fs::read_to_string("/proc/self/statm").ok()?;
    let pages: f64 = s.split_whitespace().nth(1)?.parse().ok()?;
    Some((pages * 4096.0 / 1e6).round())
}
extern "C" {
    fn getloadavg(l: *mut f64, n: i32) -> i32;
    fn getrusage(who: i32, usage: *mut [i64; 18]) -> i32;
}
/// this process's CPU time so far, s (getrusage RUSAGE_SELF: user and system; a timeval is a seconds word and a
/// microseconds one, the second masked to its low 32 bits, which is all of it on Linux and macOS)
fn cpu_secs() -> Option<f64> {
    let mut u = [0i64; 18];
    (unsafe { getrusage(0, &mut u) } == 0).then(|| u[0] as f64 + (u[1] & 0xffff_ffff) as f64 / 1e6 + u[2] as f64 + (u[3] & 0xffff_ffff) as f64 / 1e6)
}
pub const BUILD: &str = env!("TB_BUILD");
pub fn build_label() -> &'static str {
    static L: std::sync::OnceLock<String> = std::sync::OnceLock::new();
    L.get_or_init(|| pick_label(std::env::var("TB_BUILD_LABEL").ok().as_deref(), BUILD))
}
/// a runtime label wins when it is 7 to 40 lowercase hex, optionally with -dirty; else the compiled-in one
pub fn pick_label(runtime: Option<&str>, compiled: &str) -> String {
    let ok = |s: &str| {
        let h = s.strip_suffix("-dirty").unwrap_or(s);
        (7..=40).contains(&h.len()) && h.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
    };
    match runtime.map(str::trim) {
        Some(r) if ok(r) => r.to_string(),
        _ => compiled.to_string(),
    }
}
fn load1() -> Option<f64> {
    let mut l = [0f64; 3];
    (unsafe { getloadavg(l.as_mut_ptr(), 3) } >= 1).then(|| (l[0] * 100.0).round() / 100.0)
}

impl BoxInfo {
    pub fn from_env(port: u16) -> BoxInfo {
        let procs = std::env::var("PROCS").ok().and_then(|v| v.parse::<usize>().ok()).unwrap_or(1).max(1);
        let cores = std::thread::available_parallelism().map_or(1, |n| n.get());
        let max_rooms = std::env::var("MAX_ROOMS").ok().and_then(|v| v.parse::<usize>().ok()).filter(|&n| n > 0).unwrap_or((ROOMS_PER_CORE * cores / procs).max(1));
        let region = std::env::var("REGION").unwrap_or_else(|_| "wnam".into());
        BoxInfo {
            procs,
            state_dir: std::env::var("STATE_DIR").unwrap_or_else(|_| "/run/tagballs-rooms".into()),
            max_rooms,
            min_free_mb: std::env::var("MIN_FREE_MB").ok().and_then(|v| v.parse::<f64>().ok()).unwrap_or(200.0).max(0.0),
            cores,
            id: std::env::var("HOST_ID").unwrap_or_else(|_| format!("box-{region}")),
            region,
            port,
            started: std::time::Instant::now(),
            cpu: std::sync::Mutex::new((std::time::Instant::now(), cpu_secs().unwrap_or(0.0), None)),
        }
    }
    /// roomHost.ts lowMemory: the machine under MIN_FREE_MB free, or the unit's memory over 90% of its cap
    pub fn low_memory(&self) -> bool {
        meminfo("MemAvailable").map_or(false, |f| f < self.min_free_mb) || cgroup_mem().map_or(false, |(cur, max)| cur > max * 0.9)
    }
    /// why no new room can open here now (roomHost.ts full): the memory, or the process's rooms at MAX_ROOMS
    pub fn refuse_new(&self, rooms: usize) -> Option<(&'static str, String)> {
        if self.low_memory() {
            Some(("memory", format!("under {} MB free", self.min_free_mb)))
        } else if rooms >= self.max_rooms {
            Some(("full", format!("full ({})", self.max_rooms)))
        } else {
            None
        }
    }
    pub fn counts(&self, rooms: usize, players: usize) -> Counts {
        Counts { rooms, players, max: self.max_rooms, full: rooms >= self.max_rooms || self.low_memory(), draining: false }
    }
    /// roomProcs.ts shareCounts: this process's counts for the box's others (PROCS > 1; never breaks the rooms)
    pub fn share(&self, c: Counts) {
        if self.procs == 1 {
            return;
        }
        let _ = std::fs::create_dir_all(&self.state_dir);
        let tmp = format!("{}/{}.json.tmp", self.state_dir, self.port);
        let body = json!({ "at": ms(), "rooms": c.rooms, "players": c.players, "max": c.max, "full": c.full, "draining": c.draining }).to_string();
        if std::fs::write(&tmp, body).is_ok() {
            let _ = std::fs::rename(&tmp, format!("{}/{}.json", self.state_dir, self.port));
        }
    }
    /// roomProcs.ts boxCounts: this process's plus the others' fresh ones
    pub fn box_counts(&self, me: Counts) -> Value {
        let mut out = json!({ "rooms": me.rooms, "players": me.players, "max": me.max, "full": me.full, "draining": me.draining });
        if self.procs == 1 {
            return out;
        }
        out["procs"] = json!(self.procs);
        out["here"] = json!({ "rooms": me.rooms, "max": me.max });
        let (mut rooms, mut players, mut max, mut full) = (me.rooms, me.players, me.max, me.full);
        if let Ok(dir) = std::fs::read_dir(&self.state_dir) {
            for f in dir.flatten() {
                let name = f.file_name().to_string_lossy().to_string();
                let Some(p) = name.strip_suffix(".json") else { continue };
                if p.parse::<u16>().ok() == Some(self.port) || !p.bytes().all(|b| b.is_ascii_digit()) {
                    continue;
                }
                let Some(o) = std::fs::read_to_string(f.path()).ok().and_then(|s| serde_json::from_str::<Value>(&s).ok()) else { continue };
                if ms() - o["at"].as_f64().unwrap_or(0.0) > 3000.0 || o["draining"].as_bool() == Some(true) {
                    continue;
                }
                rooms += o["rooms"].as_u64().unwrap_or(0) as usize;
                players += o["players"].as_u64().unwrap_or(0) as usize;
                max += o["max"].as_u64().unwrap_or(0) as usize;
                full &= o["full"].as_bool() == Some(true);
            }
        }
        out["rooms"] = json!(rooms);
        out["players"] = json!(players);
        out["max"] = json!(max);
        out["full"] = json!(full);
        out
    }
    /// this process's CPU, % of one core, read again once the last reading is 10 s old (None until then)
    fn cpu_pct(&self) -> Option<f64> {
        let mut c = crate::panics::lock(&self.cpu);
        let dt = c.0.elapsed().as_secs_f64();
        if dt >= 10.0 {
            if let Some(now) = cpu_secs() {
                c.2 = Some(((now - c.1) / dt * 1000.0).round() / 10.0);
                *c = (std::time::Instant::now(), now, c.2);
            }
        }
        c.2
    }
    /// /healthz's answer (roomHost.ts status, the parts a Rust process has): who and where, the protocol World matches
    /// a page's against, the box's counts, the machine's numbers; the guard's are added by net.rs
    pub fn health(&self, me: Counts) -> Value {
        let mut v = json!({ "ok": !me.draining, "id": self.id, "region": self.region, "port": self.port, "proto": crate::worldcalls::PROTOCOL_VERSION, "runsOn": "rust", "build": build_label(), "binary": BUILD, "cores": self.cores, "up": self.started.elapsed().as_secs() });
        v["cpu"] = json!(self.cpu_pct());
        for (k, x) in self.box_counts(me).as_object().unwrap() {
            v[k] = x.clone();
        }
        v["load"] = json!(load1());
        v["mem"] = json!(rss_mb());
        v["memTotal"] = json!(meminfo("MemTotal"));
        v["memFree"] = json!(meminfo("MemAvailable"));
        v["memLow"] = json!(self.low_memory());
        if let Some((cur, max)) = cgroup_mem() {
            v["cgMem"] = json!(cur);
            v["cgMax"] = json!(max);
        }
        v
    }
}

#[cfg(test)]
mod label_tests {
    use super::pick_label;
    #[test]
    fn runtime_label_wins_compiled_is_the_fallback() {
        assert_eq!(pick_label(Some("8bc7df36"), "1c5a0480"), "8bc7df36");
        assert_eq!(pick_label(Some("8bc7df36-dirty\n"), "1c5a0480"), "8bc7df36-dirty");
        assert_eq!(pick_label(None, "1c5a0480"), "1c5a0480");
        assert_eq!(pick_label(Some(""), "1c5a0480"), "1c5a0480");
        assert_eq!(pick_label(Some("boot"), "1c5a0480"), "1c5a0480");
        assert_eq!(pick_label(Some("8BC7DF36"), "1c5a0480"), "1c5a0480");
        assert_eq!(pick_label(Some("abc12"), "1c5a0480"), "1c5a0480");
    }
    #[test]
    fn health_reports_both() {
        let b = super::BoxInfo::from_env(1);
        let h = b.health(super::Counts { rooms: 0, players: 0, max: 1, full: false, draining: false });
        assert_eq!(h["build"], super::build_label());
        assert_eq!(h["binary"], super::BUILD);
    }
}
