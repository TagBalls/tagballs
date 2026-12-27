//! Bot level caps as the Node room has them (server/botPolicy.ts, roomHeal.ts capLevel, bot.ts botLevelOf).
//! The bot policy: before the bots think each tick, a room whose count of bots on a team changed reads the table's
//! level for that count (BOT_POLICY: Expert up to 8 bots, Elite from 9), and every bot plays at its own level or that
//! one, whichever is lower: the level its brain is told (the roster), the players list's `botLevel` and the Games
//! list's hover card (`who`). On for every room the server hosts (host.ts makeRoom: BOT_POLICY_LIVE), so `serve` turns
//! it on; a recording says `botPolicy` (trace-record.ts POLICY=1). The eased cap (Room.botEased, roomHeal.ts) goes on
//! top on Node, but Room.healCheck never sets it in a room that keeps real time (roomHost.ts sets realClock on every
//! Dedicated room), so a Dedicated room's bots are never eased: none here.
use super::*;

/// botPolicy.ts BOT_POLICY: bots in the room -> the strongest level they play at (a count between rows takes the row
/// below it; past the last, the last)
const BOT_POLICY: [(u32, &str); 8] = [(1, "expert"), (2, "expert"), (3, "expert"), (4, "expert"), (6, "expert"), (8, "expert"), (9, "elite"), (12, "elite")];

/// policyLevel: the strongest level for a room with `bots` bots
pub fn policy_level(bots: u32) -> &'static str {
    let mut out = BOT_POLICY[0].1;
    for (n, l) in BOT_POLICY {
        if bots >= n {
            out = l;
        }
    }
    out
}

/// roomHeal.ts's RANK (a level it doesn't know: none)
fn rank(l: &str) -> Option<u8> {
    ["trainee", "rookie", "regular", "elite", "expert"].iter().position(|x| *x == l).map(|k| k as u8)
}

/// capLevel: a bot's level under a cap, the lower of the two
pub fn cap_level<'a>(l: &'a str, cap: Option<&'a str>) -> &'a str {
    match (cap.and_then(rank), rank(l)) {
        (Some(c), Some(o)) if c < o => cap.unwrap(),
        _ => l,
    }
}

/// the policy's state (Room.botPolicy, botPolicyOn, policyN, policyLog)
#[derive(Default)]
pub struct BotCaps {
    /// botPolicyOn: rooms the server hosts
    pub on: bool,
    /// botPolicy: the cap now (none: no bots)
    pub policy: Option<&'static str>,
    /// policyN: the bot count it was read for (-1: never)
    pub n: Option<u32>,
    /// policyLog: the last line logged
    pub log: String,
}

#[cfg_attr(tb_units, tb_units::units)] impl Room {
    /// botLevelOf / shownBotLevel: a bot's own level as it plays and as players see it
    pub fn shown_bot_level(&self, own: &str) -> String {
        self.shown_bot_level_str(own).to_string()
    }
    /// shown_bot_level, borrowed (the players list, every tick)
    pub fn shown_bot_level_str<'a>(&'a self, own: &'a str) -> &'a str {
        cap_level(own, self.caps.policy)
    }
    /// botPolicyTick, at the start of the inputs (before the bots think): no change in the count, nothing
    pub(crate) fn bot_policy_tick(&mut self) {
        if !self.caps.on || self.sandbox.is_some() {
            return;
        }
        let n = self.players.iter().filter(|p| p.bot.is_some() && p.team != 0).count() as u32;
        if self.caps.n == Some(n) {
            return;
        }
        self.caps.n = Some(n);
        let cap = if n > 0 { Some(policy_level(n)) } else { None };
        self.caps.policy = cap;
        // (a room-log line when that lowers a level)
        let (mut lowered, mut from) = (0, String::new());
        for p in self.players.iter().filter(|p| p.team != 0) {
            if let Some(own) = &p.bot {
                if cap.is_some() && cap_level(own, cap) != own.as_str() {
                    lowered += 1;
                    from = own.clone();
                }
            }
        }
        let log = if lowered > 0 { format!("{n}:{}", cap.unwrap_or("")) } else { String::new() };
        if !log.is_empty() && log != self.caps.log {
            warn_line!("{n} bots, the bot policy plays {lowered} of them at {}, not {from}", cap.unwrap_or(""));
        }
        self.caps.log = log;
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn table() {
        let want = [(0, "expert"), (1, "expert"), (5, "expert"), (8, "expert"), (9, "elite"), (10, "elite"), (12, "elite"), (20, "elite")];
        for (n, l) in want {
            assert_eq!(policy_level(n), l, "{n} bots");
        }
        assert_eq!(cap_level("expert", Some("elite")), "elite");
        assert_eq!(cap_level("regular", Some("elite")), "regular");
        assert_eq!(cap_level("expert", None), "expert");
        assert_eq!(cap_level("odd", Some("elite")), "odd");
    }
}
