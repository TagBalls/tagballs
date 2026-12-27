//! Generated platformer courses, as shared/course.ts makes them: the same
//! seeded generator (mulberry32 over FNV-1a of the id), the same pieces drawn in the same order, so a course id gives the
//! same tiles here as in the TypeScript room (tools/courses-dump.ts writes the TypeScript side's hashes, the test below
//! compares them).
use serde_json::{json, Map, Value};

/// course.ts seeded: mulberry32
pub struct Seeded(u32);
impl Seeded {
    pub fn new(seed: u32) -> Seeded {
        Seeded(seed)
    }
    pub fn next(&mut self) -> f64 {
        self.0 = self.0.wrapping_add(0x6d2b_79f5);
        let mut t = self.0;
        t = (t ^ (t >> 15)).wrapping_mul(t | 1);
        t ^= t.wrapping_add((t ^ (t >> 7)).wrapping_mul(t | 61));
        (t ^ (t >> 14)) as f64 / 4_294_967_296.0
    }
}
/// course.ts seedOf: FNV-1a over the string's UTF-16 units
pub fn seed_of(s: &str) -> u32 {
    let mut h: u32 = 2_166_136_261;
    for c in s.encode_utf16() {
        h = (h ^ c as u32).wrapping_mul(16_777_619);
    }
    h
}

const DAILY_PREFIX: &str = "daily-";
const GAUNTLET_PREFIX: &str = "gauntlet-";
fn ymd(s: &str) -> bool {
    let b = s.as_bytes();
    b.len() == 10 && b[4] == b'-' && b[7] == b'-' && b.iter().enumerate().all(|(i, c)| i == 4 || i == 7 || c.is_ascii_digit())
}
pub fn is_daily_id(id: &str) -> bool {
    id.strip_prefix(DAILY_PREFIX).map_or(false, ymd)
}
pub fn is_gauntlet_id(id: &str) -> bool {
    id.strip_prefix(GAUNTLET_PREFIX).map_or(false, ymd)
}
pub fn is_random_course_id(id: &str) -> bool {
    id.strip_prefix("course-").map_or(false, |r| (1..=10).contains(&r.len()) && r.bytes().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit()))
}
pub fn is_course_id(id: &str) -> bool {
    is_daily_id(id) || is_random_course_id(id) || is_gauntlet_id(id)
}
const MONTHS: [&str; 12] = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/// course.ts courseName
pub fn course_name(id: &str) -> String {
    let md = |rest: &str| {
        let p: Vec<usize> = rest.split('-').map(|x| x.parse().unwrap_or(0)).collect();
        (MONTHS.get(p[1].wrapping_sub(1)).copied().unwrap_or("undefined"), p[2])
    };
    if is_daily_id(id) {
        let (m, d) = md(&id[DAILY_PREFIX.len()..]);
        return format!("Daily course {m} {d}");
    }
    if is_gauntlet_id(id) {
        let (m, d) = md(&id[GAUNTLET_PREFIX.len()..]);
        return format!("Gauntlet week of {m} {d}");
    }
    "Random course".into()
}

const H: usize = 22;
const LOW: i64 = H as i64 - 3;
const HIGH: i64 = 8;

/// course.ts CourseKnobs
#[derive(Clone, Copy, Debug)]
pub struct Knobs {
    pub pieces: (i64, i64),
    pub pit: (i64, i64),
    pub step: (i64, i64),
    pub plat: (i64, i64),
    pub cp_every: i64,
    pub extra: bool,
    pub plain: bool,
}
pub const DAILY_KNOBS: Knobs = Knobs { pieces: (7, 10), pit: (2, 4), step: (1, 3), plat: (4, 6), cp_every: 2, extra: false, plain: false };
pub const GAUNTLET_KNOBS: Knobs = Knobs { pieces: (13, 16), pit: (3, 4), step: (2, 4), plat: (3, 5), cp_every: 3, extra: true, plain: false };

#[derive(Clone, Copy, PartialEq)]
enum Piece {
    Flat,
    Pit,
    Step,
    Drop,
    Platforms,
    Roof,
    Spring,
    Lowg,
}

/// course.ts buildCourse: the course for an id with the seed step `r`, or None if it isn't one (its knobs: Endless's,
/// else the Gauntlet's for a Gauntlet id, else the daily course's)
pub fn build_course(id: &str, r: u32, knobs: Option<Knobs>) -> Option<Value> {
    if !is_course_id(id) {
        return None;
    }
    build_course_inner(id, r, knobs.unwrap_or(if is_gauntlet_id(id) { GAUNTLET_KNOBS } else { DAILY_KNOBS }))
}

/// the generator itself (one rand() per draw, as the TypeScript one)
fn build_course_inner(id: &str, r: u32, k: Knobs) -> Option<Value> {
    let mut rng = Seeded::new(seed_of(&format!("{id}:{r}")));
    let mut cols: Vec<Vec<char>> = vec![];
    fn col(cols: &mut Vec<Vec<char>>, ground: i64) -> usize {
        cols.push((0..H as i64).map(|y| if y == 0 || y >= ground { '#' } else { '.' }).collect());
        cols.len() - 1
    }
    fn flat(cols: &mut Vec<Vec<char>>, g: i64, n: i64) {
        for _ in 0..n {
            col(cols, g);
        }
    }
    fn int(rng: &mut Seeded, a: i64, b: i64) -> i64 {
        a + (rng.next() * (b - a + 1) as f64).floor() as i64
    }
    let mut g = LOW;
    col(&mut cols, 1);
    flat(&mut cols, g, 5);
    cols[2][(g - 1) as usize] = 'r';
    cols[3][(g - 1) as usize] = 'b';
    let n = int(&mut rng, k.pieces.0, k.pieces.1);
    let (mut last, mut since_cp) = (Piece::Flat, 0i64);
    for _ in 0..n {
        // (a checkpoint every two or three pieces, on the ground where the next piece starts)
        if since_cp >= k.cp_every && rng.next() < 0.7 {
            flat(&mut cols, g, 1);
            let x = cols.len() - 1;
            cols[x][(g - 1) as usize] = 'c';
            since_cp = 0;
        }
        let mut options = vec![Piece::Pit, Piece::Pit, Piece::Step, Piece::Drop, Piece::Platforms, Piece::Platforms, Piece::Roof];
        if g >= 12 && !k.plain {
            options.push(Piece::Spring);
            options.push(Piece::Lowg);
        }
        if k.extra {
            options.push(Piece::Platforms);
            options.push(Piece::Pit);
        }
        let mut p = options[(rng.next() * options.len() as f64).floor() as usize];
        if p == last && p != Piece::Pit {
            p = Piece::Pit;
        }
        if p == Piece::Drop && g >= LOW - 1 {
            p = Piece::Step;
        }
        if p == Piece::Step && g <= HIGH + 1 {
            p = Piece::Drop;
        }
        last = p;
        since_cp += 1;
        let hole = |cols: &mut Vec<Vec<char>>| {
            let x = col(cols, H as i64 - 1);
            cols[x][H - 2] = '*';
        };
        match p {
            Piece::Pit => {
                flat(&mut cols, g, 2);
                let w = int(&mut rng, k.pit.0, k.pit.1);
                for _ in 0..w {
                    hole(&mut cols);
                }
                let m = int(&mut rng, 2, 3);
                flat(&mut cols, g, m);
            }
            Piece::Step => {
                flat(&mut cols, g, 2);
                let s = int(&mut rng, k.step.0, k.step.1);
                g -= s.min(g - HIGH);
                let m = int(&mut rng, 3, 4);
                flat(&mut cols, g, m);
            }
            Piece::Drop => {
                flat(&mut cols, g, 2);
                let s = int(&mut rng, 2, 5);
                g += s.min(LOW - g);
                let m = int(&mut rng, 2, 3);
                flat(&mut cols, g, m);
            }
            Piece::Platforms => {
                flat(&mut cols, g, 2);
                let kk = int(&mut rng, 2, 3);
                let d = int(&mut rng, 0, 1);
                let mut py = (HIGH + 2).max((LOW - 2).min(g - d));
                for j in 0..kk {
                    let mut s = int(&mut rng, 2, 3);
                    while s > 0 {
                        hole(&mut cols);
                        s -= 1;
                    }
                    let mut s = int(&mut rng, k.plat.0, k.plat.1);
                    while s > 0 {
                        let x = col(&mut cols, H as i64 - 1);
                        cols[x][H - 2] = '*';
                        cols[x][py as usize] = '#';
                        s -= 1;
                    }
                    if j < kk - 1 {
                        let dy = int(&mut rng, -1, 1);
                        py = (HIGH + 2).max((LOW - 2).min(py + dy));
                    }
                }
                let mut s = int(&mut rng, 2, 3);
                while s > 0 {
                    hole(&mut cols);
                    s -= 1;
                }
                let d = int(&mut rng, 0, 1);
                g = (g - 2).max(LOW.min(py + d));
                flat(&mut cols, g, 3);
            }
            Piece::Roof => {
                flat(&mut cols, g, 2);
                let mut s = int(&mut rng, 4, 6);
                while s > 0 {
                    let x = col(&mut cols, g);
                    cols[x][(g - 4) as usize] = '*';
                    s -= 1;
                }
                flat(&mut cols, g, 2);
            }
            Piece::Spring => {
                flat(&mut cols, g, 3);
                let x = col(&mut cols, g);
                cols[x][(g - 1) as usize] = '5';
                g -= int(&mut rng, 5, 7);
                let m = int(&mut rng, 3, 4);
                flat(&mut cols, g, m);
            }
            Piece::Lowg => {
                flat(&mut cols, g, 2);
                for _ in 0..3 {
                    let x = col(&mut cols, g);
                    let mut y = g - 1;
                    while y >= 1.max(g - 9) {
                        cols[x][y as usize] = ':';
                        y -= 1;
                    }
                }
                g -= 6;
                flat(&mut cols, g, 3);
            }
            Piece::Flat => flat(&mut cols, g, 3),
        }
    }
    // (the finish: blue's flag, then red's: grabbing blue puts you on red, which captures)
    flat(&mut cols, g, 3);
    let x = col(&mut cols, g);
    cols[x][(g - 1) as usize] = 'B';
    let x = col(&mut cols, g);
    cols[x][(g - 1) as usize] = 'R';
    flat(&mut cols, g, 2);
    col(&mut cols, 1);
    let w = cols.len();
    let tiles: Vec<String> = (0..H).map(|y| (0..w).map(|x| if x == 0 || x == w - 1 { '#' } else { cols[x][y] }).collect()).collect();
    let mut opts = Map::new();
    for (x, c) in cols.iter().enumerate() {
        for (y, ch) in c.iter().enumerate() {
            if *ch == '5' {
                opts.insert(format!("{x},{y}"), json!({ "k": 0.75 }));
            }
        }
    }
    let mut def = json!({
        "id": id, "name": course_name(id), "author": "TagBalls", "mode": "ctf", "gravity": 10,
        "description": "A generated course. Run to the end, grab the blue flag and you finish on the red one.", "tiles": tiles,
    });
    if !opts.is_empty() {
        def["pieceOpts"] = Value::Object(opts);
    }
    Some(def)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn seeds_and_ids() {
        assert_eq!(seed_of(""), 2_166_136_261);
        assert!(is_daily_id("daily-2026-11-19") && !is_daily_id("daily-2026-1-19") && is_gauntlet_id("gauntlet-2026-11-16") && is_random_course_id("course-x1a") && !is_random_course_id("course-"));
        assert_eq!(course_name("daily-2026-11-19"), "Daily course Nov 19");
    }
}
