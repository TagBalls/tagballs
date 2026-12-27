use super::*;

/// spectators.ts MAX_SPECTATORS_BY_KIND: every kind 16 today (a public game and a custom one are this room's kinds;
/// cups, scrims and hangouts aren't ported)
pub const MAX_SPECTATORS: usize = 16;
/// spectators.ts SPECTATORS_FULL_MSG (a join refused) and SPECTATE_FULL_LINE (a player's own move refused)
pub const SPECTATORS_FULL_MSG: &str = "This game has all the spectators it can take.";
pub const SPECTATE_FULL_LINE: &str = "Spectators are full in this game.";

#[cfg_attr(tb_units, tb_units::units)] impl Room {
    /// Room.spectatorCount: the people spectating who take a place
    pub fn spectator_count(&self) -> usize {
        self.players.iter().filter(|p| p.team == 0 && p.bot.is_none() && !p.ext.staff && !p.ext.admin).count()
    }
    /// Room.maxSpectators
    pub fn max_spectators(&self) -> usize {
        MAX_SPECTATORS
    }
    /// Room.spectatorsFull
    pub fn spectators_full(&self) -> bool {
        self.spectator_count() >= self.max_spectators()
    }
}
