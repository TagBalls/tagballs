//! Spike blocks and on/off switches (shared/spikeBlocks.ts, part of the hazards pack, traps.rs): yellow blocks (£)
//! with their spikes always out, blue (¢) and green (¥) blocks of which one color is out at a time, floor switches (¡)
//! you roll onto, press switches (¿) you jump into (top-down) or hit from below (gravity), and timer switches (©) that
//! swap on their own clock. One map-wide state in one feature ('spikesw', the last): s bit 0 = green out (else blue),
//! s >> 1 = 1 + the switch that flipped it last, u = the tick it flipped; a timer switch XORs its clock on top.
//! A yellow block may instead go in and out on its own clock ('timed': out `on`, in `off`, its flicker at the end of the
//! in time) or by its linked buttons ('wired': in while one is held, `inv` out while held), through a feature of its
//! own ('sblock', after every other one, set from its buttons by traps_tick as a wired laser's is). A press switch in 'hit' mode is pressed from any
//! side by a ball meeting it at SW_HIT_SPEED or more along the contact normal (its velocity before the step).
use std::collections::HashMap;
use serde_json::Value;

pub const SPIKE_HIT: f64 = 0.06;
/// ticks the spikes take to go in (safe from the first)
pub const SPIKE_RETRACT: f64 = 8.0;
/// ticks after a swap before a switch can swap again
pub const SW_REST: u32 = 30;
pub const SW_PRESS_TOUCH: f64 = 0.07;
pub const SW_FLOOR_INSET: f64 = 0.12;
/// a hard-hit switch: the least speed (tiles/s) along the contact normal that presses it
pub const SW_HIT_SPEED: f64 = 4.0;
/// SPIKE_DEFAULTS (seconds)
const WARN: f64 = 0.5;
const BLUE: f64 = 3.0;
const GREEN: f64 = 3.0;
/// a timed yellow block's defaults (seconds out, in)
const Y_ON: f64 = 2.0;
const Y_OFF: f64 = 2.0;

pub const SPIKE_TILE_CHARS: &str = "£¢¥¡¿©";

fn t(s: f64) -> i64 {
    crate::objects::jround(s * 60.0) as i64
}
fn md(a: i64, b: i64) -> i64 {
    ((a % b) + b) % b
}

#[derive(Clone, Debug)]
pub struct Block {
    pub n: usize,
    pub l: i64,
    pub x: i64,
    pub y: i64,
    /// 0 yellow, 1 blue, 2 green
    pub col: u8,
    pub warn: i64,
    /// (yellow) always out, on its own clock, or by its buttons
    pub mode: BMode,
    /// (wired) its own feature: s 1 while a linked button is held, u the tick that changed
    pub feat: Option<usize>,
}
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum BMode {
    Out,
    /// ticks out, in, and into the cycle at tick 0
    Timed { on: i64, off: i64, phase: i64 },
    /// inv: out while a button is held (else in while one is held)
    Wired { inv: bool },
}
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum SwKind {
    Floor,
    Press,
    Timer,
}
#[derive(Clone, Debug)]
pub struct Switch {
    pub n: usize,
    pub l: i64,
    pub x: i64,
    pub y: i64,
    pub kind: SwKind,
    /// (press) a hard hit from any side presses it, not a jump
    pub hit: bool,
}
#[derive(Clone, Debug)]
pub struct SpikeSys {
    /// the on/off feature (-1: none)
    pub feat: i64,
    pub blocks: Vec<Block>,
    pub switches: Vec<Switch>,
    /// the first timer switch's clock: blue, green, phase (ticks)
    pub timer: Option<(i64, i64, i64)>,
    pub pressable: bool,
    pub block_at: HashMap<i64, usize>,
    pub w: i64,
    pub h: i64,
}

/// a hazard tile's settings as these read them (seconds)
pub struct Opt {
    pub on: Option<f64>,
    pub off: Option<f64>,
    pub phase: Option<f64>,
    pub warn: Option<f64>,
    pub mode: Option<String>,
    pub inv: bool,
    /// (wired) its own feature (block_feat)
    pub feat: Option<usize>,
}

/// the cells of yellow blocks set to 'wired', layer by layer, row by row (each gets an 'sblock' feature, after every
/// other feature: traps.rs add_features)
pub fn wired_cells(views: &[&Vec<Vec<char>>], w: i64, h: i64, mode: &dyn Fn(i64, i64, i64) -> Option<String>) -> Vec<(i64, i64, i64)> {
    let mut out = vec![];
    for (l, v) in views.iter().enumerate() {
        for y in 0..h {
            for x in 0..w {
                if v.get(y as usize).and_then(|r| r.get(x as usize)) == Some(&'£') && mode(l as i64, x, y).as_deref() == Some("wired") {
                    out.push((l as i64, x, y));
                }
            }
        }
    }
    out
}
/// the buttons MapDef.links ties to cell (x, y) of layer l (a link's cell [x, y] or [x, y, layer]; its button the first
/// button feature on the button's cell of its layer) take feature fi as a target
pub fn link_feature(map: &Value, features: &mut [Value], fi: usize, x: i64, y: i64, l: i64) {
    let lay = |c: &Value| c.get(2).and_then(|v| v.as_i64()).unwrap_or(0);
    for lk in map["links"].as_array().into_iter().flatten() {
        if !lk["targets"].as_array().into_iter().flatten().any(|c| c[0].as_i64() == Some(x) && c[1].as_i64() == Some(y) && lay(c) == l) {
            continue;
        }
        let b = &lk["button"];
        let Some(bi) = features.iter().position(|f| f["type"] == "button" && f["x"].as_i64() == b[0].as_i64() && f["y"].as_i64() == b[1].as_i64() && f["layer"].as_i64().unwrap_or(0) == lay(b)) else { continue };
        let Some(list) = features[bi]["targets"].as_array_mut() else { continue };
        if !list.iter().any(|v| v.as_u64() == Some(fi as u64)) {
            list.push(serde_json::json!(fi));
        }
    }
}
/// a wired block's own feature: the 'sblock' one on its cell and layer
pub fn block_feat(feats: &[Value], x: i64, y: i64, l: i64) -> Option<usize> {
    feats.iter().position(|f| f["type"] == "sblock" && f["x"].as_i64() == Some(x) && f["y"].as_i64() == Some(y) && f["layer"].as_i64().unwrap_or(0) == l)
}

/// buildSpikes: the blocks and switches of each layer's grid, and whether the map has the on/off feature (made at the
/// first piece's cell by `add`); None when there are none and nothing needs the state
pub fn build(views: &[&Vec<Vec<char>>], w: i64, h: i64, opts: &dyn Fn(i64, i64, i64) -> Opt, need: bool, add: &mut dyn FnMut(i64, i64, i64) -> i64) -> Option<SpikeSys> {
    let (mut blocks, mut switches) = (vec![], vec![]);
    let mut timer = None;
    for (l, v) in views.iter().enumerate() {
        let l = l as i64;
        for y in 0..h {
            for x in 0..w {
                let Some(&c) = v.get(y as usize).and_then(|r| r.get(x as usize)) else { continue };
                if !SPIKE_TILE_CHARS.contains(c) {
                    continue;
                }
                let o = opts(l, x, y);
                let col = match c {
                    '£' => Some(0),
                    '¢' => Some(1),
                    '¥' => Some(2),
                    _ => None,
                };
                if let Some(col) = col {
                    let mut warn = 0.max(t(o.warn.unwrap_or(WARN)));
                    let mode = match (col, o.mode.as_deref()) {
                        (0, Some("timed")) => {
                            let (on, off) = (1.max(t(o.on.unwrap_or(Y_ON))), 1.max(t(o.off.unwrap_or(Y_OFF))));
                            warn = warn.min(off);
                            BMode::Timed { on, off, phase: t(o.phase.unwrap_or(0.0)) }
                        }
                        (0, Some("wired")) => BMode::Wired { inv: o.inv },
                        _ => BMode::Out,
                    };
                    let feat = if matches!(mode, BMode::Wired { .. }) { o.feat } else { None };
                    blocks.push(Block { n: blocks.len(), l, x, y, col, warn, mode, feat });
                } else {
                    let kind = match c {
                        '¡' => SwKind::Floor,
                        '¿' => SwKind::Press,
                        _ => SwKind::Timer,
                    };
                    let hit = kind == SwKind::Press && o.mode.as_deref() == Some("hit");
                    switches.push(Switch { n: switches.len(), l, x, y, kind, hit });
                    if kind == SwKind::Timer && timer.is_none() {
                        timer = Some((1.max(t(o.on.unwrap_or(BLUE))), 1.max(t(o.off.unwrap_or(GREEN))), t(o.phase.unwrap_or(0.0))));
                    }
                }
            }
        }
    }
    if blocks.is_empty() && switches.is_empty() && !need {
        return None;
    }
    let mut block_at = HashMap::new();
    for b in &blocks {
        block_at.insert(b.l * w * h + b.y * w + b.x, b.n);
    }
    let first = switches.first().map(|s| (s.x, s.y, s.l)).or_else(|| blocks.first().map(|b: &Block| (b.x, b.y, b.l))).unwrap_or((0, 0, 0));
    let feat = if !switches.is_empty() || need || blocks.iter().any(|b| b.col != 0) { add(first.0, first.1, first.2) } else { -1 };
    let pressable = switches.iter().any(|s| s.kind != SwKind::Timer);
    Some(SpikeSys { feat, blocks, switches, timer, pressable, block_at, w, h })
}

/// spikeColor: the color out at tick t (1 blue, 2 green) and the tick it last changed (-inf: not since the start); a
/// replay of a tick before the latest swap sees the color before it
pub fn spike_color(sys: &SpikeSys, t: f64, st: Option<(u32, u32)>) -> (u8, f64) {
    let s = if sys.feat >= 0 { st } else { None };
    let mut green = s.map_or(0, |s| s.0 & 1);
    let mut since = s.map_or(0.0, |s| s.1 as f64);
    if let Some((_, u)) = s {
        if u > 0 && t < u as f64 {
            green ^= 1;
            since = f64::NEG_INFINITY;
        }
    }
    if let Some((blue, gr, phase)) = sys.timer {
        let k = md(t as i64 + phase, blue + gr);
        let in_green = k >= blue;
        if in_green {
            green ^= 1;
        }
        let b = t - (if in_green { k - blue } else { k }) as f64;
        if b > since {
            since = b;
        }
    }
    (if green != 0 { 2 } else { 1 }, since)
}
/// colorStage: 0 in (safe), 1 flickering before it comes out (safe), 2 out (pops), 3 going in (safe)
pub fn color_stage(col: u8, warn: f64, out: u8, since: f64, t: f64) -> u8 {
    let d = t - since;
    if col == out {
        return if d < warn { 1 } else { 2 };
    }
    if d < SPIKE_RETRACT { 3 } else { 0 }
}
/// blockStage; fs: any feature's state (a wired block's buttons)
pub fn block_stage(sys: &SpikeSys, b: &Block, t: f64, st: Option<(u32, u32)>, fs: &dyn Fn(usize) -> Option<(u32, u32)>) -> u8 {
    if b.col == 0 {
        return yellow_stage(b, t, fs);
    }
    let (out, since) = spike_color(sys, t, st);
    color_stage(b.col, b.warn as f64, out, since, t)
}
/// a yellow block's stage (colorStage's numbers): a timed one out for `on`, flickering for the last `warn` of its in
/// time, going in for SPIKE_RETRACT; a wired one out (or, inv, in) until a linked button is held, flickering for `warn`
/// after the change that brings it out
pub fn yellow_stage(b: &Block, t: f64, fs: &dyn Fn(usize) -> Option<(u32, u32)>) -> u8 {
    match b.mode {
        BMode::Out => 2,
        BMode::Timed { on, off, phase } => {
            let cyc = on + off;
            let k = md(t.floor() as i64 + phase, cyc);
            if k < on {
                2
            } else if k >= cyc - b.warn {
                1
            } else if ((k - on) as f64) < SPIKE_RETRACT {
                3
            } else {
                0
            }
        }
        BMode::Wired { inv } => {
            let (held, since) = b.feat.and_then(|f| fs(f)).map_or((false, 0), |(s, u)| (s == 1, u));
            let d = t - since as f64;
            if held == inv {
                if since > 0 && d < b.warn as f64 { 1 } else { 2 }
            } else if since > 0 && d < SPIKE_RETRACT {
                3
            } else {
                0
            }
        }
    }
}
/// boxGap2: the squared gap from a point to a tile's square (0 inside it)
pub fn box_gap2(x: f64, y: f64, bx: f64, by: f64) -> f64 {
    let dx = (x - bx).max(0.0).max(bx - x - 1.0);
    let dy = (y - by).max(0.0).max(by - y - 1.0);
    dx * dx + dy * dy
}
/// spikeBlockHit: the block whose spikes pop this ball at tick t, and whether nothing a ball may have changed decides it
pub fn block_hit(sys: &SpikeSys, t: f64, st: Option<(u32, u32)>, fs: &dyn Fn(usize) -> Option<(u32, u32)>, bx: f64, by: f64, r: f64, l: i64) -> Option<(usize, bool)> {
    let (w, base) = (sys.w, l * sys.w * sys.h);
    for y in (by - r - 1.0).floor() as i64..=(by + r + 1.0).floor() as i64 {
        for x in (bx - r - 1.0).floor() as i64..=(bx + r + 1.0).floor() as i64 {
            if x < 0 || y < 0 || x >= w || y >= sys.h {
                continue;
            }
            let Some(&n) = sys.block_at.get(&(base + y * w + x)) else { continue };
            let b = &sys.blocks[n];
            let touch = box_gap2(b.x as f64, b.y as f64, bx, by) < (r + SPIKE_HIT) * (r + SPIKE_HIT);
            if !touch || block_stage(sys, b, t, st, fs) != 2 {
                continue;
            }
            let sure = match b.mode {
                BMode::Wired { .. } => false,
                _ => b.col == 0 || !sys.pressable,
            };
            return Some((n, sure));
        }
    }
    None
}
/// switchTouch: floor, its centre on the tile and rolling; press, touching the block in the air (top-down) or under it
/// moving up (gravity; dy this tick's move, below 0 up); a hard-hit one, touched from any side by a ball whose velocity
/// before the step (vx, vy) meets it at SW_HIT_SPEED or more along the normal from the block's nearest point
pub fn switch_touch(s: &Switch, gravity: bool, bx: f64, by: f64, r: f64, in_air: bool, dy: f64, vx: f64, vy: f64) -> bool {
    let (sx, sy) = (s.x as f64, s.y as f64);
    if s.kind == SwKind::Floor {
        if in_air {
            return false;
        }
        let e = SW_FLOOR_INSET;
        return bx > sx + e && bx < sx + 1.0 - e && by > sy + e && by < sy + 1.0 - e;
    }
    if s.kind != SwKind::Press || box_gap2(sx, sy, bx, by) > (r + SW_PRESS_TOUCH) * (r + SW_PRESS_TOUCH) {
        return false;
    }
    if s.hit {
        return hit_speed(sx, sy, bx, by, vx, vy) >= SW_HIT_SPEED;
    }
    if !gravity {
        return in_air;
    }
    by > sy + 1.0 && bx > sx - 0.2 && bx < sx + 1.2 && dy < -0.002
}
/// how fast a ball at (bx, by) moving (vx, vy) closes on the tile at (sx, sy), along the normal from the tile's nearest
/// point to the ball's centre (0 for a centre on or in the tile)
pub fn hit_speed(sx: f64, sy: f64, bx: f64, by: f64, vx: f64, vy: f64) -> f64 {
    let (nx, ny) = (bx - bx.max(sx).min(sx + 1.0), by - by.max(sy).min(sy + 1.0));
    let d = (nx * nx + ny * ny).sqrt();
    if d < 1e-9 {
        return 0.0;
    }
    -(vx * nx + vy * ny) / d
}
/// swappedBy: the state after a swap by switch n
pub fn swapped_by(s: u32, n: usize) -> u32 {
    ((s & 1) ^ 1) | ((n as u32 + 1) << 1)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sys_of(rows: &[&str], opt: &dyn Fn(i64, i64) -> Opt) -> (SpikeSys, usize) {
        let g: Vec<Vec<char>> = rows.iter().map(|r| r.chars().collect()).collect();
        let (w, h) = (g[0].len() as i64, g.len() as i64);
        let mut made = 0;
        let mut add = |_x: i64, _y: i64, _l: i64| {
            made += 1;
            7
        };
        let s = build(&[&g], w, h, &|_l, x, y| opt(x, y), false, &mut add).unwrap();
        (s, made)
    }
    fn o(mode: Option<&str>, on: Option<f64>, off: Option<f64>, phase: Option<f64>, warn: Option<f64>, inv: bool, feat: Option<usize>) -> Opt {
        Opt { on, off, phase, warn, mode: mode.map(String::from), inv, feat }
    }
    const NOF: &dyn Fn(usize) -> Option<(u32, u32)> = &|_| None;

    #[test]
    fn timed_phases_and_offset() {
        // out 1.5 s, in 1.25 s, 0.5 s flicker, offsets 0 and 13 ticks
        let (s, made) = sys_of(&["££"], &|x, _| o(Some("timed"), Some(1.5), Some(1.25), Some(if x == 1 { 13.0 / 60.0 } else { 0.0 }), None, false, None));
        assert_eq!(made, 0, "a yellow-only map makes no on/off feature");
        let (a, b) = (&s.blocks[0], &s.blocks[1]);
        assert_eq!(a.mode, BMode::Timed { on: 90, off: 75, phase: 0 });
        let st = |b: &Block, t: f64| block_stage(&s, b, t, None, NOF);
        assert_eq!((st(a, 0.0), st(a, 89.0), st(a, 90.0), st(a, 97.0), st(a, 98.0), st(a, 134.0), st(a, 135.0), st(a, 164.0), st(a, 165.0)), (2, 2, 3, 3, 0, 0, 1, 1, 2));
        // the offset block runs 13 ticks ahead
        for t in 0..400 {
            assert_eq!(st(b, t as f64), st(a, (t + 13) as f64));
        }
        // control: an always-out yellow block never changes
        let (c, _) = sys_of(&["£"], &|_, _| o(None, Some(1.5), Some(1.25), None, None, false, None));
        assert!((0..400).all(|t| block_stage(&c, &c.blocks[0], t as f64, None, NOF) == 2));
        assert_eq!(c.blocks[0].mode, BMode::Out);
        // a flicker longer than the in time is cut to it
        let (d, _) = sys_of(&["£"], &|_, _| o(Some("timed"), Some(1.0), Some(0.25), None, Some(2.0), false, None));
        assert_eq!(d.blocks[0].warn, 15);
    }

    #[test]
    fn telegraph_is_fair() {
        // a ball resting against the block's left face: safe through the flicker, popped on the first out tick
        let (s, _) = sys_of(&[".£"], &|_, _| o(Some("timed"), Some(1.0), Some(1.0), None, Some(0.4), false, None));
        let r = 0.475;
        let (bx, by) = (1.0 - r - 0.03, 0.5);
        let hit = |t: f64| block_hit(&s, t, None, NOF, bx, by, r, 0).is_some();
        assert!(hit(0.0) && hit(59.0));
        assert!(!hit(60.0) && !hit(95.0), "in");
        assert!(!hit(96.0) && !hit(119.0), "the 24-tick flicker is safe");
        assert!(hit(120.0), "out after the flicker");
        assert_eq!(block_stage(&s, &s.blocks[0], 96.0, None, NOF), 1);
        // control: a ball a hair further than the reach is never hit
        assert!(!(0..240).any(|t| block_hit(&s, t as f64, None, NOF, 1.0 - r - SPIKE_HIT - 0.001, by, r, 0).is_some()));
        // sure: a timed block needs no word from the room
        assert_eq!(block_hit(&s, 0.0, None, NOF, bx, by, r, 0).unwrap().1, true);
    }

    #[test]
    fn wired_by_buttons() {
        // its own feature (3, or 4 for the inv one): s 1 while a linked button is held, u the tick it changed
        let (s, _) = sys_of(&["£££"], &|x, _| o(Some("wired"), None, None, None, Some(0.5), x == 1, if x == 2 { None } else { Some(3 + x as usize) }));
        let (a, b, c) = (&s.blocks[0], &s.blocks[1], &s.blocks[2]);
        let at = |v: (u32, u32)| move |_k: usize| Some(v);
        assert_eq!((block_stage(&s, a, 50.0, None, &at((0, 0))), block_stage(&s, b, 50.0, None, &at((0, 0)))), (2, 0), "out until held; inv in until held");
        let held = at((1, 100));
        assert_eq!((block_stage(&s, a, 100.0, None, &held), block_stage(&s, a, 108.0, None, &held)), (3, 0));
        assert_eq!((block_stage(&s, b, 100.0, None, &held), block_stage(&s, b, 129.0, None, &held), block_stage(&s, b, 130.0, None, &held)), (1, 1, 2));
        // released: flicker 30 ticks, then out
        let off = at((0, 300));
        assert_eq!((block_stage(&s, a, 300.0, None, &off), block_stage(&s, a, 329.0, None, &off), block_stage(&s, a, 330.0, None, &off)), (1, 1, 2));
        // control: a wired block with no feature is always out
        assert!((0..400).all(|t| block_stage(&s, c, t as f64, None, &held) == 2));
        // sure: never for a wired one (a button may have changed since)
        assert_eq!(block_hit(&s, 50.0, None, &at((0, 0)), 0.5, -0.45, 0.475, 0).unwrap().1, false);
    }

    #[test]
    fn channels_unchanged() {
        // blue and green still follow the map-wide state; a mode on them is ignored
        let (s, made) = sys_of(&["¢¥¡"], &|_, _| o(Some("timed"), Some(1.0), Some(1.0), None, None, false, None));
        assert_eq!(made, 1);
        assert!(s.blocks.iter().all(|b| b.mode == BMode::Out));
        assert_eq!((block_stage(&s, &s.blocks[0], 50.0, Some((0, 0)), NOF), block_stage(&s, &s.blocks[1], 50.0, Some((0, 0)), NOF)), (2, 0));
        assert_eq!(block_stage(&s, &s.blocks[1], 50.0, Some((swapped_by(0, 0), 10)), NOF), 2);
    }

    #[test]
    fn hit_threshold() {
        let (s, _) = sys_of(&["¿.¿"], &|x, _| o(if x == 0 { Some("hit") } else { None }, None, None, None, None, false, None));
        let (h, j) = (&s.switches[0], &s.switches[1]);
        assert!(h.hit && !j.hit);
        let r = 0.475;
        let left = (0.0 - r - 0.02, 0.5);
        let t = |sw: &Switch, g: bool, p: (f64, f64), air: bool, v: (f64, f64)| switch_touch(sw, g, p.0, p.1, r, air, 0.0, v.0, v.1);
        // straight in from the left, top-down, on the ground
        assert!(t(h, false, left, false, (4.01, 0.0)));
        assert!(!t(h, false, left, false, (3.99, 0.0)), "under the line");
        assert!(!t(h, false, left, false, (2.7, 0.0)), "a gentle roll");
        assert!(!t(h, false, left, false, (-6.0, 0.0)), "moving away");
        assert!(!t(h, false, left, false, (0.0, 6.0)), "sliding along the face");
        // a corner at 45 degrees: the speed along the normal counts
        let d = (r + 0.02) / 2f64.sqrt();
        assert!(t(h, false, (-d, -d), false, (4.3, 4.3)));
        assert!(!t(h, false, (-d, -d), false, (2.7, 2.7)));
        // gravity: a jump from below at 5.5, a tap hop at 3.4, standing on top, a side hit at run speed
        let below = (0.5, 1.0 + r + 0.02);
        assert!(t(h, true, below, true, (0.0, -5.5)));
        assert!(!t(h, true, below, true, (0.0, -3.4)));
        assert!(!t(h, true, (0.5, -r - 0.01), false, (0.0, 0.0)));
        assert!(t(h, true, left, false, (6.5, 0.0)));
        // out of reach: nothing
        assert!(!t(h, false, (-r - 0.2, 0.5), false, (8.0, 0.0)));
        // control: a plain press switch keeps its rule (top-down: a jump, any speed; gravity: from below moving up)
        let jl = (2.0 - r - 0.02, 0.5);
        assert!(!t(j, false, jl, false, (8.0, 0.0)));
        assert!(t(j, false, jl, true, (0.5, 0.0)));
    }

    /// FNV-1a over 10,000 ticks of every rule above with scripted buttons and hits; scripts/spike-retract-test.ts
    /// computes the same number with shared/spikeBlocks.ts (the page's drawing and guesses)
    pub fn mirror_hash() -> u32 {
        let (s, _) = sys_of(&["£££££"], &|x, _| match x {
            0 => o(Some("timed"), Some(1.5), Some(1.25), Some(0.2), Some(0.5), false, None),
            1 => o(Some("timed"), Some(0.35), Some(0.1), Some(3.0), Some(0.4), false, None),
            2 => o(Some("wired"), None, None, None, Some(0.4), false, Some(10)),
            3 => o(Some("wired"), None, None, None, Some(0.0), true, Some(11)),
            _ => o(None, None, None, None, None, false, None),
        });
        let sw = Switch { n: 0, l: 0, x: 5, y: 5, kind: SwKind::Press, hit: true };
        let (mut h, mut x) = (0x811c9dc5u32, 1u32);
        let (mut a, mut b) = ((0u32, 0u32), (0u32, 0u32));
        let eat = |h: &mut u32, v: u8| {
            *h ^= v as u32;
            *h = h.wrapping_mul(16777619);
        };
        for t in 1..=10_000u32 {
            x = (x * 75 + 74) % 65537;
            if x % 97 == 0 {
                a = (a.0 ^ 1, t);
            }
            if x % 89 == 3 {
                b = (b.0 ^ 1, t);
            }
            let fs = |k: usize| if k == 10 { Some(a) } else if k == 11 { Some(b) } else { None };
            for bl in &s.blocks {
                eat(&mut h, block_stage(&s, bl, t as f64, None, &fs));
            }
            let bx = 4.0 + (x % 3000) as f64 / 1000.0;
            let by = 4.0 + ((x / 7) % 3000) as f64 / 1000.0;
            let (vx, vy) = (((x % 1300) as f64 - 650.0) / 100.0, (((x / 3) % 1300) as f64 - 650.0) / 100.0);
            eat(&mut h, switch_touch(&sw, t % 2 == 0, bx, by, 0.475, false, 0.0, vx, vy) as u8);
        }
        h
    }
    #[test]
    fn mirror_hash_is_kept() {
        let h = mirror_hash();
        eprintln!("spike mirror hash {h}");
        assert_eq!(h, MIRROR_HASH);
    }
    const MIRROR_HASH: u32 = 3918480517;
}
