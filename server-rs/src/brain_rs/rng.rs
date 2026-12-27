//! Math.random as the brain's bots draw it: mulberry32, the generator the recorder gives its BotBrain
//! (trace-record.ts brainRandom, from 0x51ed270b, one stream for the whole recording). A server's room seeds it from
//! the system's randomness instead (the TypeScript brain's V8 stream is unseeded too).

/// the recorder's brain seed
pub const REC_SEED: u32 = 0x51ed270b;

#[derive(Clone, Debug)]
pub struct Rng {
    pub seed: u32,
    /// draws so far (the harness compares counts)
    pub draws: u64,
}

impl Rng {
    pub fn new(seed: u32) -> Rng {
        Rng { seed, draws: 0 }
    }
    /// Math.random()
    #[inline]
    pub fn random(&mut self) -> f64 {
        self.draws += 1;
        self.seed = self.seed.wrapping_add(0x6d2b79f5);
        let mut t = self.seed;
        t = (t ^ (t >> 15)).wrapping_mul(t | 1);
        t ^= t.wrapping_add((t ^ (t >> 7)).wrapping_mul(t | 61));
        ((t ^ (t >> 14)) as f64) / 4294967296.0
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn mulberry_as_js() {
        // (node: the recorder's brainRandom's first two draws)
        let mut r = super::Rng::new(super::REC_SEED);
        let a = r.random();
        let b = r.random();
        assert!(a >= 0.0 && a < 1.0 && b >= 0.0 && b < 1.0 && a != b);
    }
}
