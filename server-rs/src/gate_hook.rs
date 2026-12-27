//! tls-gate, the room's side inside the TLS listener (a child module of gametls.rs, so it reaches the listener's own
//! state): sockets the 443 gate passes (gate.rs) enter the listener exactly where an accepted one does (`taken`).
//! The only differences for such a socket: its Host is checked against the gate's public port (none written = 443)
//! and it may name this process, `p<port>.<server>`.
//!
//! Until the certificate on disk is also for `p<port>.<server>` (a wildcard, `*.<server>`), this process does not
//! register with the gate at all, the high TLS port serves as before, and /healthz `gate.why` says so: a server
//! whose certificate has not been reissued yet loses nothing by having TB_TLS_GATE set.

use super::*;

pub(super) const GATE: Token = Token(usize::MAX - 1);
const CERT_RETRY: Duration = Duration::from_secs(5);

pub(super) struct Hook {
    client: crate::gate::Client,
    /// `p<port>.<server>` for each of the listener's names
    names: Vec<String>,
    /// the listener's settings as a socket from the gate is judged: the gate's public port, every name
    pub(super) cfg: Option<Config>,
    tried: Instant,
}

impl Front {
    /// TB_TLS_GATE set: the hook, not registered yet
    pub(super) fn gate_start(&mut self) {
        let (port, _) = crate::net::gate_view();
        let Some(client) = crate::gate::Client::from_env(port, |k| std::env::var(k).ok()) else { return };
        let names = self.cfg.hosts.iter().map(|h| format!("p{port}.{h}")).collect();
        self.gate = Some(Hook { client, names, cfg: None, tried: Instant::now() - CERT_RETRY });
    }
    /// the certificate files read with this process's own names added: on success they are the listener's from here
    fn gate_cert(&mut self) -> bool {
        let Some(h) = self.gate.as_mut() else { return false };
        if h.cfg.is_some() {
            return true;
        }
        if h.tried.elapsed() < CERT_RETRY {
            return false;
        }
        h.tried = Instant::now();
        let mut hosts = self.cfg.hosts.clone();
        hosts.extend(h.names.iter().cloned());
        match load(&self.cfg.cert, &self.cfg.key, &hosts, now_ms()) {
            Ok(l) => {
                self.cfg.hosts = hosts;
                self.seen = mtimes(&self.cfg.cert, &self.cfg.key);
                self.loaded = Some(l);
                let mut g = self.cfg.clone();
                g.port = crate::gate::public_port();
                h.cfg = Some(g);
                say!("game TLS: the certificate names this process; taking sockets from the gate");
                true
            }
            Err(e) => {
                crate::gate::set_why(&format!("certificate: {e}"));
                false
            }
        }
    }
    /// The files on disk stopped being for this process's own name (a renewal without the wildcard) while it was
    /// registered: when they are still good for the server's name, the listener goes back to that name alone and
    /// this process leaves the gate, so its own TLS port takes the renewed certificate instead of serving the old
    /// one until it runs out. `gate_cert` keeps trying, and registers again when a wildcard is back.
    fn gate_fall_back(&mut self) {
        let Some(h) = self.gate.as_mut() else { return };
        if h.cfg.is_none() || self.bad_since.is_none() {
            return;
        }
        let bare: Vec<String> = self.cfg.hosts.iter().filter(|x| !h.names.contains(x)).cloned().collect();
        if let Ok(l) = load(&self.cfg.cert, &self.cfg.key, &bare, now_ms()) {
            self.cfg.hosts = bare;
            self.seen = mtimes(&self.cfg.cert, &self.cfg.key);
            self.loaded = Some(l);
            self.bad_since = None;
            self.said.clear();
            h.cfg = None;
            h.tried = Instant::now();
            if h.client.connected() {
                h.client.close(self.poll.registry());
            }
            crate::gate::set_why("certificate: no longer for this process's name");
            warn_line!("game TLS: the certificate is no longer for this process's own name; it leaves the gate and serves its own TLS port");
        }
    }
    /// each turn of the listener's loop
    pub(super) fn gate_tick(&mut self) {
        self.gate_fall_back();
        if self.gate.is_none() || !self.gate_cert() {
            return;
        }
        let usable = self.loaded.is_some();
        let (_, draining) = crate::net::gate_view();
        let Some(h) = self.gate.as_mut() else { return };
        if !usable {
            // (no certificate in memory: this process could only drop what the gate passed)
            if h.client.connected() {
                h.client.close(self.poll.registry());
            }
            crate::gate::set_why("no usable certificate");
            return;
        }
        h.client.tick(self.poll.registry(), GATE, draining, Instant::now());
        crate::gate::set_why(if h.client.connected() { "" } else { "no gate" });
    }
    /// the gate's connection is readable: its sockets, each taken as an accepted one
    pub(super) fn gate_ready(&mut self) {
        let Some(h) = self.gate.as_mut() else { return };
        let got = h.client.take(self.poll.registry());
        for (sock, addr) in got {
            self.taken(sock, addr, true);
        }
    }
}

/// the settings a connection's request head is checked against: the gate's public port for a socket it passed
pub(super) fn cfg_of<'a>(gate: &'a Option<Hook>, cfg: &'a Config, via: bool) -> &'a Config {
    if via {
        if let Some(c) = gate.as_ref().and_then(|h| h.cfg.as_ref()) {
            return c;
        }
    }
    cfg
}
