//! The rest of what roomHost.ts's /healthz and host report give, for a Rust process (hostGuard.ts LoopDelay and
//! Steal): the loop's own pause (eldP99, eldMax: here the lateness of each tick's start, the one thing the loop waits
//! on, in 10 s windows, the worst of the last six) and the machine's CPU steal over the last minute (/proc/stat, a
//! sample every 10 s, the oldest of the last seven against the newest).

/// hostGuard.ts LoopDelay, read from the tick loop: each tick's start behind its time (ms)
#[derive(Default)]
pub struct LoopDelay {
    cur: Vec<f64>,
    wins: Vec<(f64, f64)>,
}
impl LoopDelay {
    pub fn note(&mut self, late_ms: f64) {
        if self.cur.len() < 100_000 {
            self.cur.push(late_ms.max(0.0));
        }
    }
    /// every 10 s: the window's p99 and max kept (the last six)
    pub fn roll(&mut self) {
        if !self.cur.is_empty() {
            self.cur.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
            let n = self.cur.len();
            // (the nearest-rank 99th percentile, as an HDR histogram's percentile reads)
            let p99 = self.cur[((0.99 * n as f64).ceil() as usize).clamp(1, n) - 1];
            self.wins.push((p99, self.cur[n - 1]));
            self.cur.clear();
        }
        if self.wins.len() > 6 {
            self.wins.remove(0);
        }
    }
    /// the worst p99 and max of the windows, ms to two decimals (None before the first window)
    pub fn read(&self) -> (Option<f64>, Option<f64>) {
        if self.wins.is_empty() {
            return (None, None);
        }
        let r = |x: f64| (x * 100.0).round() / 100.0;
        (Some(r(self.wins.iter().map(|w| w.0).fold(0.0, f64::max))), Some(r(self.wins.iter().map(|w| w.1).fold(0.0, f64::max))))
    }
}

/// hostGuard.ts cpuJiffies: /proc/stat's first line, steal and the total of user nice system idle iowait irq softirq steal
pub fn cpu_jiffies(stat: &str) -> Option<(f64, f64)> {
    let line = stat.lines().find(|l| l.starts_with("cpu ") || l.starts_with("cpu\t"))?;
    let v: Vec<f64> = line.split_whitespace().skip(1).map(|x| x.parse::<f64>()).collect::<Result<_, _>>().ok()?;
    if v.len() < 8 {
        return None;
    }
    Some((v[7], v[..8].iter().sum()))
}

/// /proc/stat's first line: idle plus iowait (the CPUs doing nothing), the same total as cpu_jiffies
pub fn cpu_idle(stat: &str) -> Option<f64> {
    let line = stat.lines().find(|l| l.starts_with("cpu ") || l.starts_with("cpu\t"))?;
    let v: Vec<f64> = line.split_whitespace().skip(1).map(|x| x.parse::<f64>()).collect::<Result<_, _>>().ok()?;
    (v.len() >= 8).then(|| v[3] + v[4])
}

/// hostGuard.ts Steal; also the machine's busy share (cpuMachine)
#[derive(Default)]
pub struct Steal {
    samples: Vec<(f64, f64)>,
    idle: Vec<f64>,
}
impl Steal {
    pub fn sample(&mut self, stat: Option<String>) {
        let Some(j) = stat.as_deref().and_then(cpu_jiffies) else { return };
        self.samples.push(j);
        self.idle.push(stat.as_deref().and_then(cpu_idle).unwrap_or(f64::NAN));
        if self.samples.len() > 7 {
            self.samples.remove(0);
            self.idle.remove(0);
        }
    }
    pub fn pct(&self) -> Option<f64> {
        if self.samples.len() < 2 {
            return None;
        }
        let (s0, t0) = self.samples[0];
        let (s1, t1) = self.samples[self.samples.len() - 1];
        (t1 > t0).then(|| ((s1 - s0) / (t1 - t0) * 10_000.0).round() / 100.0)
    }
    /// cpuMachine (shared/capacity.ts, World's weighted capacity): the share of all the machine's vCPUs busy between
    /// the last two samples (10 s apart), percent to two decimals: everything but idle and iowait, so steal counts as
    /// busy (time the machine could not give us). None before two samples or off Linux (no /proc/stat).
    pub fn machine_pct(&self) -> Option<f64> {
        let n = self.samples.len();
        if n < 2 {
            return None;
        }
        let (dt, di) = (self.samples[n - 1].1 - self.samples[n - 2].1, self.idle[n - 1] - self.idle[n - 2]);
        (dt > 0.0 && di.is_finite() && di >= 0.0).then(|| (((1.0 - di / dt) * 10_000.0).round() / 100.0).clamp(0.0, 100.0))
    }
}

/// Restarts (roomHost.ts noteRun, restarts): each start noted in the unit's state directory; a start whose run
/// before it on this port didn't end cleanly (a finished drain or SIGINT) is a restart (a crash, an out-of-memory kill,
/// a reboot). `restarts` counts the last day's on this port and its rolling-deploy sibling (port ^ 1).
const DAY_MS: f64 = 86_400_000.0;
fn read_json(file: &str) -> Option<serde_json::Value> {
    serde_json::from_str(&std::fs::read_to_string(file).ok()?).ok()
}
pub fn note_run(state: &str, port: u16, started_ms: f64, clean: bool) {
    if state.is_empty() {
        return;
    }
    let _ = std::fs::create_dir_all(state);
    if !clean {
        let last = read_json(&format!("{state}/run-{port}.json"));
        if last.as_ref().map_or(false, |l| l["clean"].as_bool() != Some(true)) {
            let mut list: Vec<f64> = read_json(&format!("{state}/restarts-{port}.json")).and_then(|v| v.as_array().map(|a| a.iter().filter_map(|x| x.as_f64()).collect())).unwrap_or_default();
            list.push(started_ms);
            list.retain(|t| *t > started_ms - DAY_MS);
            let skip = list.len().saturating_sub(50);
            let _ = std::fs::write(format!("{state}/restarts-{port}.json"), serde_json::json!(list[skip..]).to_string());
        }
    }
    let _ = std::fs::write(format!("{state}/run-{port}.json"), serde_json::json!({ "at": started_ms, "clean": clean }).to_string());
}
pub fn restarts(state: &str, port: u16, now_ms: f64) -> Option<usize> {
    if state.is_empty() {
        return None;
    }
    Some([port, port ^ 1].iter().map(|p| read_json(&format!("{state}/restarts-{p}.json")).and_then(|v| v.as_array().map(|a| a.iter().filter(|x| x.as_f64().map_or(false, |t| t > now_ms - DAY_MS)).count())).unwrap_or(0)).sum())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn restarts_counted() {
        let dir = std::env::temp_dir().join(format!("tb-restarts-{}", std::process::id()));
        let d = dir.to_str().unwrap();
        let _ = std::fs::remove_dir_all(&dir);
        assert_eq!(restarts("", 8890, 1e12), None);
        note_run(d, 8890, 1e12, false);
        assert_eq!(restarts(d, 8890, 1e12), Some(0));
        // (killed: the next start is a restart; a clean end then a start isn't)
        note_run(d, 8890, 1e12 + 1000.0, false);
        assert_eq!(restarts(d, 8890, 1e12 + 1000.0), Some(1));
        note_run(d, 8890, 1e12 + 2000.0, true);
        note_run(d, 8890, 1e12 + 3000.0, false);
        assert_eq!(restarts(d, 8891, 1e12 + 3000.0), Some(1));
        assert_eq!(restarts(d, 8890, 1e12 + 2.0 * DAY_MS), Some(0));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn loop_delay_windows() {
        let mut d = LoopDelay::default();
        assert_eq!(d.read(), (None, None));
        for i in 0..600 {
            d.note(if i == 7 { 12.5 } else { (i % 10) as f64 * 0.1 });
        }
        d.roll();
        assert_eq!(d.read(), (Some(0.9), Some(12.5)));
        for _ in 0..8 {
            d.note(0.2);
            d.roll();
        }
        // (the 12.5 ms window has gone after six more)
        assert_eq!(d.read(), (Some(0.2), Some(0.2)));
    }

    /// hostGuard.ts's own case (box-guard-test.ts): steal 25 of 1000 jiffies a sample apart
    #[test]
    fn steal_from_proc_stat() {
        assert_eq!(cpu_jiffies("cpu  100 0 50 800 10 0 0 40 0 0\ncpu0 1 2 3 4 5 6 7 8\n"), Some((40.0, 1000.0)));
        assert_eq!(cpu_jiffies("cpu  1 2 3\n"), None);
        let mut s = Steal::default();
        s.sample(Some("cpu  100 0 50 800 10 0 0 40 0 0\n".into()));
        assert_eq!(s.pct(), None);
        s.sample(Some("cpu  600 0 100 1225 10 0 0 65 0 0\n".into()));
        assert_eq!(s.pct(), Some(2.5));
        s.sample(None);
        assert_eq!(s.pct(), Some(2.5));
    }

    /// cpuMachine: busy is everything but idle and iowait over the last two samples; none before two, none off Linux
    #[test]
    fn cpu_machine_from_proc_stat() {
        assert_eq!(cpu_idle("cpu  100 0 50 800 10 0 0 40 0 0\n"), Some(810.0));
        assert_eq!(cpu_idle("cpu  1 2 3\n"), None);
        let mut s = Steal::default();
        assert_eq!(s.machine_pct(), None);
        s.sample(None);
        assert_eq!(s.machine_pct(), None);
        s.sample(Some("cpu  100 0 50 800 10 0 0 40 0 0\n".into()));
        assert_eq!(s.machine_pct(), None);
        // (+1000 jiffies: user 300, system 50, idle 400, iowait 25, steal 225: busy 575 of 1000)
        s.sample(Some("cpu  400 0 100 1200 35 0 0 265 0 0\n".into()));
        assert_eq!(s.machine_pct(), Some(57.5));
        // (only the last two count: +200 all idle)
        s.sample(Some("cpu  400 0 100 1400 35 0 0 265 0 0\n".into()));
        assert_eq!(s.machine_pct(), Some(0.0));
        // (an unreadable sample is skipped, the last two kept)
        s.sample(Some("garbage".into()));
        assert_eq!(s.machine_pct(), Some(0.0));
        // (8 samples: the window keeps 7, the newest pair still read)
        for i in 1..=8 {
            s.sample(Some(format!("cpu  {} 0 100 {} 35 0 0 265 0 0\n", 400 + i * 100, 1400 + i * 100)));
        }
        assert_eq!(s.machine_pct(), Some(50.0));
        assert_eq!(s.samples.len(), 7);
        assert_eq!(s.idle.len(), 7);
    }
}
