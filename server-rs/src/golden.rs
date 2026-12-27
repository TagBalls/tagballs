use super::{Event, Room, PHASE_OVERTIME, PHASE_PLAYING};
use std::io::Read;

pub const GOLDEN_ODDS: f64 = 5000.0;

pub fn secure_random() -> f64 {
    let mut b = [0u8; 4];
    match std::fs::File::open("/dev/urandom").and_then(|mut f| f.read_exact(&mut b)) {
        Ok(()) => u32::from_le_bytes(b) as f64 / 4294967296.0,
        // (no generator: never golden)
        Err(_) => 1.0,
    }
}

#[cfg_attr(tb_units, tb_units::units)] impl Room {
    /// Room.goldenOk: a live public game (a ranked-only line would be out: none here), never a private or custom one,
    /// with two signed-in accounts playing on different networks (lan: shared/yourNet.ts lanOf, an IPv6 home by its
    /// /64), so one account with its own guest tab or second account rolls nothing
    fn golden_ok(&self) -> bool {
        if !(self.phase == PHASE_PLAYING || self.phase == PHASE_OVERTIME) || self.is_private || self.custom_game() {
            return false;
        }
        // (the dedicated ranked rooms are out: a Duel room's, duel.rs)
        if self.ranked_room() && !matches!(self.rated_queue().as_str(), Some("ctf") | Some("nf")) {
            return false;
        }
        let mut nets: Vec<&str> = vec![];
        for p in self.players.iter().filter(|p| p.bot.is_none() && p.team != 0 && p.ext.user_id.is_some()) {
            if let Some(lan) = p.ext.rk.lan.as_deref() {
                if !nets.contains(&lan) {
                    nets.push(lan);
                }
            }
        }
        nets.len() >= 2
    }

    pub(crate) fn golden_spawn(&mut self, i: usize) {
        let ok = self.golden_ok();
        let odds = self.golden_odds;
        let p = &mut self.players[i];
        p.ext.golden_life += 1;
        // (the players list goes out when it changes: net.rs)
        p.ext.golden_on = false;
        // (golden_odds 0: never, as in a recording, which turns it off)
        if !ok || odds <= 0.0 || self.players[i].bot.is_some() || !(secure_random() < 1.0 / odds) {
            return;
        }
        let p = &self.players[i];
        match p.ext.user_id {
            None => self.gild(i, None, false),
            Some(user) => self.golden_asks.push((p.id, p.joined, p.ext.golden_life, user)),
        }
    }

    /// World's answer to an account's grant: the credits, or None (one already today, or no answer)
    pub fn golden_answer(&mut self, id: u8, joined: u32, life: u32, credits: Option<u32>) {
        let Some(cr) = credits else { return };
        let Some(i) = self.idx(id).filter(|&i| self.players[i].joined == joined) else { return };
        if self.players[i].ext.golden_life == life && self.players[i].alive {
            self.gild(i, Some(cr), false);
        } else {
            self.events.push(Event::Golden { id, cr: Some(cr), test: false });
        }
    }

    fn gild(&mut self, i: usize, cr: Option<u32>, test: bool) {
        self.players[i].ext.golden_on = true;
        self.events.push(Event::Golden { id: self.players[i].id, cr: cr.filter(|c| *c > 0), test });
    }

    pub(crate) fn golden_command(&mut self, i: usize) -> Option<&'static str> {
        let p = &self.players[i];
        if !p.ext.admin || p.bot.is_some() {
            return Some("Not a command.");
        }
        if !self.is_private {
            return Some("Golden test: custom games only.");
        }
        if !p.alive {
            return Some("Golden test: wait until your ball is in play.");
        }
        self.gild(i, None, true);
        None
    }
}
