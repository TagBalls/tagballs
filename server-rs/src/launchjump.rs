use super::*;

/// the least upward part of a launch's way (a unit vector) that counts as up
pub const UP_MIN: f64 = 0.2;

/// what is launching balls now (Room.launch): a map bomb (its feature) or a powerup's blast
#[derive(Default, Clone, Copy, Debug, PartialEq)]
pub enum Launch {
    #[default]
    None,
    Bomb(usize),
    Blast,
}

#[cfg(test)]
thread_local! {
    /// a test's control: launch-jump off on this thread
    pub(crate) static OFF_TRY: std::cell::Cell<bool> = const { std::cell::Cell::new(false) };
}

#[cfg_attr(tb_units, tb_units::units)] impl Room {
    /// does this room play launch-jump (feel 7 on a gravity map that plays the feel, the phys not saying no)
    pub(crate) fn launch_jump_on(&self) -> bool {
        #[cfg(test)]
        if OFF_TRY.with(|c| c.get()) {
            return false;
        }
        self.grav.as_ref().map_or(false, |g| g.feel7)
    }
    /// ball i was launched along the unit way (ux, uy) (screen y down) by a launch whose reach around (cx, cy) is `reach`
    /// (None: no guard, a powerup's blast): its jumps back when the way is up enough and it came from outside the reach
    pub(crate) fn launch_jump(&mut self, i: usize, uy: f64, guard: Option<(f64, f64, f64)>) {
        if !self.launch_jump_on() || uy * self.world_g() > -UP_MIN * self.world_g().abs() {
            return;
        }
        if let Some((cx, cy, reach)) = guard {
            let p = &self.players[i];
            let (dx, dy) = (p.ppx - cx, p.ppy - cy);
            if dx * dx + dy * dy < reach * reach {
                return;
            }
        }
        self.players[i].gj.jump.give_air();
    }
}
