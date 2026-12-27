use std::ops::{Add, AddAssign, Sub, SubAssign};

macro_rules! unit {
    ($t:ident) => {
        #[derive(Copy, Clone, Debug, Default, PartialEq, Eq, PartialOrd, Ord, Hash)]
        pub struct $t(u32);
        impl $t {
            pub const ZERO: $t = $t(0);
            pub const ONE: $t = $t(1);
            /// a number read from the wire (a page's message, a test's input), or a constant
            pub const fn from_wire(v: u32) -> $t {
                $t(v)
            }
            /// the number as the wire carries it
            pub const fn wire(self) -> u32 {
                self.0
            }
            pub fn is_zero(self) -> bool {
                self.0 == 0
            }
            pub fn saturating_sub(self, o: $t) -> $t {
                $t(self.0.saturating_sub(o.0))
            }
            pub fn wrapping_sub(self, o: $t) -> $t {
                $t(self.0.wrapping_sub(o.0))
            }
            /// `k` of this span (a count, not a unit: k times a window)
            pub fn times(self, k: u32) -> $t {
                $t(self.0 * k)
            }
            /// as u64, for a compare that must not wrap
            pub fn wide(self) -> u64 {
                self.0 as u64
            }
        }
        impl Add for $t {
            type Output = $t;
            fn add(self, o: $t) -> $t {
                $t(self.0 + o.0)
            }
        }
        impl Sub for $t {
            type Output = $t;
            fn sub(self, o: $t) -> $t {
                $t(self.0 - o.0)
            }
        }
        impl AddAssign for $t {
            fn add_assign(&mut self, o: $t) {
                self.0 += o.0;
            }
        }
        impl SubAssign for $t {
            fn sub_assign(&mut self, o: $t) {
                self.0 -= o.0;
            }
        }
        impl std::fmt::Display for $t {
            fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
                self.0.fmt(f)
            }
        }
    };
}
unit!(Tick);
unit!(Num);

impl Num {
    /// a throw's `seq` from its JSON message: the input number of the page's throw tick's head (client.ts eggThrew,
    /// ttWire; at rate 60 the page's tick itself). A whole number up to u32::MAX, a fraction rounded up (seq > ack for
    /// a whole ack reads the same), anything else (NaN, infinite, 0 or less) 0: no wait
    pub fn from_json_seq(v: f64) -> Num {
        if v.is_finite() && v > 0.0 {
            Num(v.ceil().min(u32::MAX as f64) as u32)
        } else {
            Num(0)
        }
    }
}

impl Tick {
    /// the room's own tick counter (Room.tick, 60 a second) as a Tick
    pub const fn room(t: u32) -> Tick {
        Tick(t)
    }
    /// real time to ticks, rounded up (a hold of 4.8 ticks is 5: minping.rs, as room.ts); negative or NaN is 0
    pub fn from_ms_ceil(ms: f64) -> Tick {
        Tick((ms * 60.0 / 1000.0).ceil().max(0.0) as u32)
    }
    /// ticks to real time
    pub fn ms(self) -> f64 {
        self.0 as f64 * 1000.0 / 60.0
    }
}

#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub struct Rate(u32);
impl Rate {
    pub const ONE: Rate = Rate(1);
    /// from sim.sub_n (0 read as 1)
    pub fn of(sub_n: u32) -> Rate {
        Rate(sub_n.max(1))
    }
    /// numbers a tick
    pub fn n(self) -> u32 {
        self.0
    }
    /// ticks to input numbers: exact, t n (a span of ticks is that many ticks of numbers; a tick's first number)
    pub fn nums(self, t: Tick) -> Num {
        Num(t.0 * self.0)
    }
    /// sub-step `k` (0 to n - 1, tickrate.rs owed) of tick `t`: the number t n + k
    pub fn at(self, t: Tick, k: u32) -> Num {
        debug_assert!(k < self.0);
        Num(t.0 * self.0 + k)
    }
    /// an input number to the tick it belongs to: rounded down, q / n (number t n + k, k < n, is in tick t)
    pub fn tick_of(self, q: Num) -> Tick {
        Tick(q.0 / self.0)
    }
    /// a span of numbers to ticks, rounded up (a part tick is a tick: a wait is never shortened)
    pub fn ticks_ceil(self, q: Num) -> Tick {
        Tick(q.0.div_ceil(self.0))
    }
}

/// The room's rate (tickrate.rs: sim.sub_n)
pub fn rate(room: &crate::room::Room) -> Rate {
    Rate::of(room.sim.sub_n)
}

pub const THROW_WAIT_MOST: Tick = Tick(30);
pub fn throw_waits(seq: Num, played: Num, rate: Rate) -> bool {
    !seq.is_zero() && !played.is_zero() && seq > played && seq - played < rate.nums(THROW_WAIT_MOST)
}

/// tests only: a test's numbers as a page sends them, and back
#[cfg(test)]
pub mod t {
    use super::Num;
    pub fn qn(v: u32) -> Num {
        Num::from_wire(v)
    }
    pub fn nl(l: &[(u32, u32)]) -> Vec<(Num, u32)> {
        l.iter().map(|e| (Num::from_wire(e.0), e.1)).collect()
    }
    pub fn ql(l: &[(Num, u32)]) -> Vec<(u32, u32)> {
        l.iter().map(|e| (e.0.wire(), e.1)).collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn conversions_and_rate_one_is_identity() {
        for v in [0u32, 1, 59, 60, 1000, 123_456] {
            assert_eq!(Rate::ONE.nums(Tick(v)), Num(v));
            assert_eq!(Rate::ONE.tick_of(Num(v)), Tick(v));
            assert_eq!(Rate::ONE.ticks_ceil(Num(v)), Tick(v));
        }
        let r = Rate::of(4);
        assert_eq!(r.nums(Tick(1000)), Num(4000));
        assert_eq!((r.tick_of(Num(4003)), r.tick_of(Num(4004))), (Tick(1000), Tick(1001)));
        assert_eq!((r.ticks_ceil(Num(4)), r.ticks_ceil(Num(5))), (Tick(1), Tick(2)));
        assert_eq!(Rate::of(0), Rate::ONE);
        assert_eq!(Tick::from_ms_ceil(80.0), Tick(5));
        assert_eq!(Tick::from_ms_ceil(-3.0), Tick(0));
        assert_eq!((Num::from_json_seq(1004.0), Num::from_json_seq(f64::NAN), Num::from_json_seq(-2.0)), (Num(1004), Num(0), Num(0)));
        assert!(throw_waits(Num(1004), Num(1000), Rate::ONE) && !throw_waits(Num(1000), Num(1000), Rate::ONE) && !throw_waits(Num(1030), Num(1000), Rate::ONE));
        assert!(throw_waits(Num(4016), Num(4000), r) && throw_waits(Num(4119), Num(4000), r) && !throw_waits(Num(4120), Num(4000), r));
    }
}
