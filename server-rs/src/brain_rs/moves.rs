//! botMoves.ts MOVES: the switches as the game has them (benches set the TypeScript ones; the game never does). Checked against
//! the TypeScript values by brain_rs/w3check.rs.

/// botMoves.ts MOVES
#[derive(Clone, Copy, Debug)]
pub struct Moves {
    pub sat: bool,
    pub lineup: bool,
    pub capgo: bool,
    pub juke: bool,
    pub snipe: bool,
    pub armed: bool,
    pub bombtrap: bool,
    pub jukeportal: bool,
    pub jukefield: bool,
    pub purace: bool,
    pub gatethreat: bool,
    pub jukekeep: bool,
    pub budget: bool,
    pub grapplestep: bool,
    pub jukestep: bool,
    pub snipestep: bool,
    pub bombsnipe: bool,
    pub linepush: bool,
    pub arrive: bool,
}
pub const MOVES: Moves = Moves {
    sat: true,
    lineup: true,
    capgo: true,
    juke: true,
    snipe: true,
    armed: true,
    bombtrap: true,
    jukeportal: true,
    jukefield: false,
    purace: false,
    gatethreat: true,
    jukekeep: false,
    budget: false,
    grapplestep: true,
    jukestep: false,
    snipestep: true,
    bombsnipe: true,
    linepush: false,
    arrive: true,
};

/// every switch by its TypeScript name (the harness compares them)
pub fn move_list() -> Vec<(&'static str, bool)> {
    vec![("sat", MOVES.sat), ("lineup", MOVES.lineup), ("capgo", MOVES.capgo), ("juke", MOVES.juke), ("snipe", MOVES.snipe), ("armed", MOVES.armed), ("bombtrap", MOVES.bombtrap), ("jukeportal", MOVES.jukeportal), ("jukefield", MOVES.jukefield), ("purace", MOVES.purace), ("gatethreat", MOVES.gatethreat), ("jukekeep", MOVES.jukekeep), ("budget", MOVES.budget), ("grapplestep", MOVES.grapplestep), ("jukestep", MOVES.jukestep), ("snipestep", MOVES.snipestep), ("bombsnipe", MOVES.bombsnipe), ("linepush", MOVES.linepush), ("arrive", MOVES.arrive)]
}

/// botMoves.ts atTop: is an axis's wanted speed w top speed (top: the mover's per-axis top speed) or more, the way it's
/// pointing?
pub fn at_top(w: f64, top: f64) -> bool {
    w >= top * 0.995 || w <= -top * 0.995
}
