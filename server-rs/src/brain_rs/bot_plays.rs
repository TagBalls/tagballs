//! bot.ts's plays in Rust (W4's share): puClaim (3371) with puGuard (3488), attack (5986) with grabSafety (5107),
//! defend (4661) with padBlock (4744), clearTarget (2905) and enemyTo (3273), and escortFor (4595). Statement for
//! statement with the TypeScript, one floor, top-down (world::plays refuses the rest). W1 has decide's own plays
//! (bot_plays_w1.rs), W2 the pad shots (shotGrab, boostGrab: bot_shots.rs), W3 the targets that call these and the
//! helpers they share (predict, hoverSpot, powerupNear, yieldsOrb: bot_targets.rs), W5 the snipes and bombTrap.
//! Switches that are off in the TypeScript are not ported, and the build stops if one is turned on: grabescape
//! (grabEscape), puteam (puClaim's team claims, PU_CLAIMS) and purace (orbEta). Each Target a TS object literal makes
//! gets a new uid. Proof: `tb-rooms brain-plays` (plays_check.rs) on the TypeScript's logged calls.
#![allow(clippy::too_many_arguments)]

use super::bot::{x3, Assignment, Bot, Ctx, Job, Skill, Target};
use super::bot_fns::{ball_fits, features_of, pu, solid_at, throw_hits_spike};
use super::bot_plays_w1::orb_kind;
use super::bot_route::{enemy_near, route_to};
use super::consts::{pu_index, PHYS};
use super::escape::touch_time;
use super::flags::BOT_FLAGS;
use super::jsnum::{atan2, hypot, max, min, round, sign};
use super::map::{field_at, route_down, Field};
use super::moves::MOVES;
use super::powers::pu_value;
use super::seen::place_vel;
use super::shots::SHOT_N;
use super::team::js_sort;
use super::view::{FeatType, Feature};
use super::world::Room;
use std::sync::atomic::{AtomicU64, Ordering};

/// which branches of these plays ran (plays_check.rs prints the ones no call reached)
pub static COV: [AtomicU64; 61] = [const { AtomicU64::new(0) }; 61];
pub const COV_NAMES: [&str; 61] = ["puClaim yields to a person", "puClaim same kind running", "puClaim not worth it", "puClaim safe: enemy near", "puClaim mate nearer", "puClaim enemy first", "puClaim picks one", "puClaim picks one not up", "puGuard kept plan", "puGuard pad or bomb on the way", "puGuard new plan", "attack ours carries", "attack shotGrab", "attack powerup", "attack clearway knock", "attack grabSafety waits", "attack waits for an escape", "attack juke past guard", "attack the stand", "grabSafety safe", "grabSafety regrab go", "grabSafety two on one", "grabSafety duel go", "grabSafety boostGrab", "grabSafety blast or shock", "grabSafety tagball", "grabSafety helper edge", "grabSafety bait powerup", "grabSafety bait edge", "grabSafety powerup", "grabSafety wait edge", "edge spot", "edge hover", "clearTarget kept plan", "clearTarget new plan", "padBlock run-up", "padBlock exit lane", "padBlock landing", "defend padBlock", "defend guard: own mark", "defend guard: nearest", "defend guard: clear", "defend guard: powerup", "defend guard: post", "defend markearly", "defend mark: get between", "defend mark: bump", "defend clear", "defend powerup", "defend post", "escort blocker on first chaser", "escort ahead", "escort second chaser", "escort first chaser later", "escort spot ahead off line", "escort spot ahead", "escort no route", "block into a spike", "block bump", "block line: wall", "block on their line"];
macro_rules! cov {
    ($n:expr) => {
        COV[$n].fetch_add(1, Ordering::Relaxed);
    };
}

// (the switches that are off: their branches are not here; turning one on needs its port first)
const _: () = assert!(!BOT_FLAGS.grabescape, "bot_plays.rs: grabEscape (BOT_FLAGS.grabescape) is not ported");
const _: () = assert!(!BOT_FLAGS.puteam, "bot_plays.rs: puClaim's team claims (BOT_FLAGS.puteam) are not ported");
const _: () = assert!(!MOVES.purace, "bot_plays.rs: orbEta (MOVES.purace) is not ported");

/// bot.ts:196 PU_TEAM (only its `fresh` would be read with puteam on)
/// bot.ts:222 PAD_BLOCK
const PB_NEAR: f64 = 12.0;
const PB_SECS: f64 = 2.2;
const PB_EXIT_TICK: f64 = 7.0;
/// bot.ts:219 MARK_EARLY
const MARK_EARLY: f64 = 26.0;
/// bot.ts:226 DUEL_WAIT
const DUEL_WAIT: f64 = 60.0;

/// bot.ts puClaim's opt (pugrab): worth: the least a kind must be worth to our job (0.5 without); max_d: the most
/// travel to it; safe: none with an enemy as near it as we are; chase: read the chase job's worth table (kinds: 'chase')
#[derive(Clone, Copy, Debug, Default)]
pub struct PuOpt {
    pub worth: Option<f64>,
    pub max_d: Option<f64>,
    pub safe: bool,
    pub chase: bool,
}
/// bot.ts:3485 Bot.guardPlan: a bomb or pad set off before an orb behind it
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct GuardPlan {
    pub orb: usize,
    pub fi: usize,
    pub ux: f64,
    pub uy: f64,
    pub until: i64,
}
/// bot.ts:2904 Bot.clearPlan: a boost or bomb by our flag set off before an attacker gets there
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct ClearPlan {
    pub fi: usize,
    pub ux: f64,
    pub uy: f64,
    pub until: i64,
}

fn pos_of(room: &Room, i: usize) -> (f64, f64) {
    let b = room.players[i].body.as_ref().expect("a ball with a body");
    (b.x, b.y)
}
fn vel_of(room: &Room, i: usize) -> (f64, f64) {
    let b = room.players[i].body.as_ref().expect("a ball with a body");
    (b.vx, b.vy)
}
fn dist(a: (f64, f64), b: (f64, f64)) -> f64 {
    hypot(a.0 - b.0, a.1 - b.1)
}
/// a TS object literal { x, y, slow?, direct? }
fn tg(cx: &mut Ctx, x: f64, y: f64, slow: bool, direct: bool) -> Target {
    Target { x, y, slow, direct, uid: cx.books.uid(), ..Target::default() }
}
/// room.mapDef.mode as the TS compares it (`=== 'ctf'`: a def without one is not)
fn mode_of(room: &Room) -> &str {
    room.map.def["mode"].as_str().unwrap_or("")
}
/// bot.ts:3625 Bot.dirOf: the way in for launch index i, (dx+1)*3+(dy+1)
fn dir_of(i: usize) -> (f64, f64) {
    let (dx, dy) = ((i as i64 / 3 - 1) as f64, (i as i64 % 3 - 1) as f64);
    let l = hypot(dx, dy);
    let l = if l == 0.0 || l.is_nan() { 1.0 } else { l };
    (dx / l, dy / l)
}
/// a field's value at cell k as a number (a typed-array read)
fn fk(f: &[f32], k: usize) -> f64 {
    f.get(k).map_or(f64::NAN, |&v| v as f64)
}
/// the cell k's middle
fn cell_mid(w: i32, k: usize) -> (f64, f64) {
    ((k % w as usize) as f64 + 0.5, (k / w as usize) as f64 + 0.5)
}

impl Bot {
    /// a player's bot job as bot.ts reads `p.bot instanceof Bot ? p.bot.job : ...`: Some(job) for a bot (this one's own
    /// when it is me: the thinking bot is out of cx.bots), None for a person
    fn bot_job(&self, cx: &Ctx, me: usize, i: usize) -> Option<Option<Assignment>> {
        if i == me {
            return Some(self.job);
        }
        cx.bot_of(cx.room.players[i].id).map(|b| b.job)
    }

    /// bot.ts:3371 puClaim: a powerup to go for now (up, or up by the time we get there or soon after) within `reach`
    /// tiles of travel, or with `via` no more than `reach` out of the way there; not one a teammate playing the same plan
    /// is nearer, nor one an enemy reaches clearly first; `back`: a defender's leash ((at, enemyD)). puteam and purace are
    /// off (asserted above), so no team claims and no exact race.
    pub fn pu_claim(&mut self, cx: &mut Ctx, me: usize, sk: &Skill, mut reach: f64, via: Option<(f64, f64)>, back: Option<((f64, f64), f64)>, opt: PuOpt) -> Option<Target> {
        let room = cx.room;
        let t = room.tick;
        let pos = pos_of(room, me);
        let tps = room.phys.max_speed * 1.15;
        let early = if x3(sk) { 100.0 } else { 60.0 };
        if x3(sk) {
            reach *= 1.6;
        }
        let mt = room.players[me].team;
        let (mut best, mut bs, mut best_f): (Option<(f64, f64, bool, f64)>, f64, Option<usize>) = (None, f64::INFINITY, None);
        for f in &room.map.features {
            if f.kind != FeatType::Powerup {
                continue;
            }
            let st = room.feat[f.i];
            let d = Bot::travel(cx, f, pos.0, pos.1, cx.room.players[me].body.as_ref().map_or(0, |b| b.floor) as i64);
            if d > reach + if via.is_some() { 40.0 } else { 0.0 } || opt.max_d.is_some_and(|m| d > m) {
                continue;
            }
            let eta = (d / tps) * 60.0;
            let up = st.s != 0;
            if !up && (st.u == 0 || (st.u - t) as f64 - eta > early) {
                continue;
            }
            let mut cost = d;
            if let Some(v) = via {
                let left = hypot(v.0 - f.cx, v.1 - f.cy) * 1.1 + d - hypot(v.0 - pos.0, v.1 - pos.1);
                if left > reach {
                    continue;
                }
                cost = left;
            }
            if let Some((at, enemy_d)) = back {
                let home = hypot(at.0 - f.cx, at.1 - f.cy) * 1.15;
                if d + home > enemy_d - 4.0 {
                    continue;
                }
            }
            /* (puyield: a person on our team could take it) */
            if self.yields_orb(cx, me, f, d) {
                cov!(0); continue;
            }
            let kind = if up { orb_kind(room, f.i) } else { None };
            if let Some(k) = kind {
                if pu_index(k).is_some_and(|i| room.players[me].pu[i] > t + 5 * 60) {
                    cov!(1); continue;
                }
            }
            let worth = match kind {
                Some(k) => pu_value(self.skill(room).tactics, room.players[me].carrying >= 0, self.job.map(|j| j.job), k, if opt.chase { Some(Job::Chase) } else { None }),
                None => 1.0,
            };
            if worth < opt.worth.unwrap_or(0.5) {
                cov!(2); continue;
            }
            if opt.safe && !room.players.is_empty() {
                let mine_d = hypot(pos.0 - f.cx, pos.1 - f.cy) + 1.0;
                if room.players.iter().any(|o| o.team != mt && o.alive && o.body.as_ref().is_some_and(|b| hypot(b.x - f.cx, b.y - f.cy) < mine_d)) {
                    cov!(3); continue;
                }
            }
            cost /= worth;
            let my_eta = eta;
            let arrive = max(my_eta, if up { 0.0 } else { (st.u - t) as f64 });
            let mut lose = false;
            for (oi, o) in room.players.iter().enumerate() {
                if oi == me || !o.alive || o.carrying >= 0 {
                    continue;
                }
                let Some(b) = o.body.as_ref() else { continue };
                let q = (b.x, b.y);
                if (q.0 - f.cx).abs() > d + 2.0 || (q.1 - f.cy).abs() > d + 2.0 {
                    continue;
                }
                let od = Bot::travel(cx, f, q.0, q.1, b.floor as i64);
                if o.team == mt {
                    /* a teammate playing the same plan, free to go and nearer takes it */
                    if let Some(ob) = cx.bot_of(o.id) {
                        let oj = ob.job.map(|j| j.job);
                        if ob.skill(room).tactics >= 2 && (oj == Some(Job::Attack) || oj == Some(Job::Escort)) && od + 0.5 < d {
                            cov!(4); lose = true;
                            break;
                        }
                    }
                } else {
                    let o_arrive = max((od / tps) * 60.0, if up { 0.0 } else { (st.u - t) as f64 });
                    if if up { o_arrive + 20.0 < arrive } else { od + 3.0 < d } {
                        cov!(5); lose = true;
                        break;
                    }
                }
            }
            if lose {
                continue;
            }
            if cost < bs {
                cov!(6); if !up { cov!(7); }
                bs = cost;
                best = Some((f.cx, f.cy, !up && d < 2.0, f.layer.unwrap_or(0) as f64));
                best_f = Some(f.i);
            }
        }
        let best = best.map(|b| Target { x: b.0, y: b.1, slow: b.2, l: Some(b.3), uid: cx.books.uid(), ..Target::default() });
        /* Expert: a live bomb or pad guarding it is set off first (puGuard) */
        if let Some(bf) = best_f {
            if x3(sk) {
                return self.pu_guard(cx, me, bf).or(best);
            }
        }
        best
    }

    /// bot.ts:3488 puGuard: a powerup in a pocket a live bomb (or a boost pad) sits in front of: set it off first from
    /// the side whose throw lands safely, then take the powerup while it's down; kept 3 s (guardPlan)
    pub fn pu_guard(&mut self, cx: &mut Ctx, me: usize, orb: usize) -> Option<Target> {
        let room = cx.room;
        let m = &room.map;
        let t = room.tick;
        let (pos, vel) = (pos_of(room, me), vel_of(room, me));
        let o = &m.features[orb];
        if let Some(p0) = self.guard_plan {
            if p0.orb == orb && t < p0.until && room.feat[p0.fi].s != 0 {
                let f = &m.features[p0.fi];
                cov!(8); return Some(Bot::through(cx, pos, vel, (f.cx, f.cy), p0.ux, p0.uy));
            }
        }
        self.guard_plan = None;
        if m.gravity != 0.0 || o.layer.unwrap_or(0) != 0 || hypot(o.cx - pos.0, o.cy - pos.1) < 1.2 {
            return None;
        }
        let g = cx.data.grid(m);
        let mt = room.players[me].team;
        /* the last few cells of our way to it */
        let mut way: Option<Vec<usize>> = None;
        let (mut best, mut bs): (Option<(usize, f64, f64)>, f64) = (None, f64::INFINITY);
        for f in features_of(m, &[FeatType::Bomb, FeatType::Boost]) {
            if f.layer.unwrap_or(0) != 0 || room.feat[f.i].s == 0 || (f.kind == FeatType::Boost && f.team != 0) {
                continue;
            }
            let fo = hypot(f.cx - o.cx, f.cy - o.cy);
            if fo > 3.2 {
                continue;
            }
            if hypot(o.cx - pos.0, o.cy - pos.1) < fo + 0.3 {
                continue;
            }
            if way.is_none() {
                /* (TS `fieldTo(...)!`: a map without a field would throw there; none on the maps the brain plays) */
                let r = match cx.data.field_to(m, o.cx, o.cy, None) {
                    Some(fd) => route_down(m, &fd, pos.0, pos.1, 80),
                    None => vec![],
                };
                way = Some(r[r.len().saturating_sub(8)..].to_vec());
            }
            let k = (f.y * m.w + f.x) as usize;
            if !way.as_ref().unwrap().contains(&k) {
                continue;
            }
            cov!(9); if f.kind == FeatType::Bomb {
                let mut bad = false;
                for (oi, p) in room.players.iter().enumerate() {
                    if p.team != mt || oi == me || !p.alive {
                        continue;
                    }
                    let Some(b) = p.body.as_ref() else { continue };
                    let od = hypot(b.x - f.cx, b.y - f.cy);
                    if od < PHYS.bomb_radius && od > 0.1 && (p.carrying >= 0 || throw_hits_spike(m, &g.spikes, b.x, b.y, (b.x - f.cx) / od, (b.y - f.cy) / od)) {
                        bad = true;
                    }
                }
                if bad {
                    continue;
                }
            }
            let oi = (sign(round(o.cx - f.cx)) + 1.0) * 3.0 + sign(round(o.cy - f.cy)) + 1.0;
            for i in 0..9usize {
                if i == 4 || (f.kind == FeatType::Boost && i as f64 != oi) {
                    continue;
                }
                let u = dir_of(i);
                if !ball_fits(m, f.cx - u.0 * 2.2, f.cy - u.1 * 2.2, f.cx, f.cy) {
                    continue;
                }
                let thrown = if f.kind == FeatType::Boost { u } else { (-u.0, -u.1) };
                if throw_hits_spike(m, &g.spikes, f.cx, f.cy, thrown.0, thrown.1) {
                    continue;
                }
                let sc = hypot(f.cx - u.0 * 2.2 - pos.0, f.cy - u.1 * 2.2 - pos.1) + if u.0 != 0.0 && u.1 != 0.0 { 1.5 } else { 0.0 };
                if sc < bs {
                    bs = sc;
                    best = Some((f.i, u.0, u.1));
                }
            }
        }
        let (fi, ux, uy) = best?;
        cov!(10); self.guard_plan = Some(GuardPlan { orb, fi, ux, uy, until: t + 180 });
        let f = &m.features[fi];
        Some(Bot::through(cx, pos, vel, (f.cx, f.cy), ux, uy))
    }

    /// bot.ts:5986 attack: our job is their flag: hover while ours carries it, an Expert pad shot grab, a powerup on the
    /// way, a second attacker knocking the guard off for the grabber, grab safety, waiting for an escape pad or bomb,
    /// the juke past the nearest guard, else the stand
    pub fn attack(&mut self, cx: &mut Ctx, me: usize, sk: &Skill, job: &Assignment, theirs: usize, enemies: &[usize]) -> Target {
        let room = cx.room;
        let m = &room.map;
        let t = room.tick;
        let pos = pos_of(room, me);
        let th = &m.features[theirs];
        let stand = (th.cx, th.cy);
        /* someone of ours has it (we haven't replanned yet): wait by their stand */
        if room.carrier_of(theirs).is_some() {
            cov!(11); return self.hover_spot(cx, me, th);
        }
        let d = hypot(stand.0 - pos.0, stand.1 - pos.1);
        if sk.tactics >= 3 {
            if let Some(sg) = self.shot_grab(cx, me, theirs, enemies) {
                cov!(12); return sg;
            }
        }
        if d > 5.0 {
            if let Some(p) = self.pu_claim(cx, me, sk, if x3(sk) { 12.0 } else { 10.0 }, Some(stand), None, PuOpt::default()) {
                cov!(13); return p;
            }
        }
        let guards: Vec<usize> = enemies.iter().copied().filter(|&e| dist(pos_of(room, e), stand) < 3.0).collect();
        /* Elite and Expert: a second attacker clears the way for the grabber coming in */
        if job.slot > 0 && !guards.is_empty() {
            let mt = room.players[me].team;
            let mut gr: Option<usize> = None;
            for (i, p) in room.players.iter().enumerate() {
                if p.team == mt && p.alive && p.body.is_some() && self.bot_job(cx, me, i).flatten().is_some_and(|j| j.job == Job::Attack && j.slot == 0) {
                    gr = Some(i);
                }
            }
            if let Some(gp) = gr.map(|i| pos_of(room, i)) {
                if dist(gp, stand) < 11.0 && dist(gp, stand) < d + 1.0 {
                    let (mut g, mut gs) = (None, f64::INFINITY);
                    for &e in &guards {
                        let q = pos_of(room, e);
                        let sc = dist(q, gp) + dist(q, stand);
                        if sc < gs {
                            gs = sc;
                            g = Some(e);
                        }
                    }
                    if let Some(g) = g {
                        if dist(pos_of(room, g), pos) < 9.0 {
                            cov!(14); return self.predict(cx, me, g, sk);
                        }
                    }
                }
            }
        }
        /* Elite and Expert: no grab a defender would tag the moment the grab shield ends (grabSafety) */
        if d < 9.0 {
            if let Some(gs) = self.grab_safety(cx, me, sk, job, theirs, enemies) {
                cov!(15); return gs;
            }
        } else {
            self.grab_wait = 0.0;
        }
        if !guards.is_empty() && d < 7.0 {
            let mt = room.players[me].team;
            let me_p = &room.players[me];
            let mates = room.players.iter().enumerate().any(|(i, p)| i != me && p.team == mt && p.alive && p.body.as_ref().is_some_and(|b| hypot(b.x - stand.0, b.y - stand.1) < 5.0));
            let regrab = ((t - self.ret_at) as f64) < 180.0;
            if !mates && !regrab && !(me_p.pu[pu::GRIP] > t) && !(me_p.pu[pu::BLAST] > t) {
                let (mut ready, mut soonest) = (false, f64::INFINITY);
                for f in &m.features {
                    let r = match f.kind {
                        FeatType::Boost => 8.0,
                        FeatType::Bomb => 6.0,
                        _ => 0.0,
                    };
                    if r == 0.0 || (f.kind == FeatType::Boost && f.team != 0 && f.team != mt) {
                        continue;
                    }
                    if hypot(f.cx - stand.0, f.cy - stand.1) > r {
                        continue;
                    }
                    let st = room.feat[f.i];
                    if st.s != 0 {
                        ready = true;
                    } else {
                        soonest = min(soonest, (st.u - t) as f64);
                    }
                }
                if !ready && soonest <= 240.0 && self.waited < 300.0 {
                    cov!(16); self.waited += 1.0;
                    return self.hover_spot(cx, me, th);
                }
            }
            /* juke: aim past the flag on the side away from the nearest guard */
            let (mut g, mut gd) = (guards[0], f64::INFINITY);
            for &e in &guards {
                let dd = dist(pos_of(room, e), stand);
                if dd < gd {
                    gd = dd;
                    g = e;
                }
            }
            if gd < 2.2 && d > 0.8 {
                let (ux, uy) = ((stand.0 - pos.0) / d, (stand.1 - pos.1) / d);
                let q = pos_of(room, g);
                let side = if (q.0 - stand.0) * -uy + (q.1 - stand.1) * ux > 0.0 { -1.0 } else { 1.0 };
                let (x, y) = (stand.0 - uy * side * 0.5, stand.1 + ux * side * 0.5);
                if !solid_at(m, x, y) {
                    cov!(17); return tg(cx, x, y, false, false);
                }
            }
        }
        cov!(18); tg(cx, stand.0, stand.1, false, false)
    }

    /// bot.ts:5107 grabSafety (Elite and Expert): before the last tiles in, whether a defender would touch us when the
    /// grab shield ends; unsafe: a pad through the flag, a Rolling Bomb/Shock/TagBall on them, a teammate's knock, a
    /// bait, a powerup close by, or waiting out of reach. None: safe, grab. (grabescape is off: grabEscape not ported)
    pub fn grab_safety(&mut self, cx: &mut Ctx, me: usize, sk: &Skill, _job: &Assignment, theirs: usize, enemies: &[usize]) -> Option<Target> {
        let room = cx.room;
        let m = &room.map;
        let t = room.tick;
        let (pos, vel) = (pos_of(room, me), vel_of(room, me));
        let th = &m.features[theirs];
        let stand = (th.cx, th.cy);
        let d = hypot(stand.0 - pos.0, stand.1 - pos.1);
        let sp = hypot(vel.0, vel.1);
        let vmax = room.phys.max_speed;
        let t_a = d / max(vmax, sp);
        let shield = room.timing.grab_shield / 60.0;
        /* our way out: where we're rolling, or straight on past the flag */
        let (ox, oy) = if sp > 1.0 { (vel.0 / sp, vel.1 / sp) } else { ((stand.0 - pos.0) / max(0.1, d), (stand.1 - pos.1) / max(0.1, d)) };
        let acc = room.phys.accel;
        let (mut worst, mut wg): (Option<usize>, f64) = (None, f64::INFINITY);
        for &e in enemies {
            let eb = &room.players[e];
            if eb.carrying >= 0 {
                continue;
            }
            let Some(b) = eb.body.as_ref() else { continue };
            let (frozen, stun) = (b.pw.frozen, b.pw.stun);
            let q = (b.x, b.y);
            let ev = place_vel(cx, e);
            let ds = hypot(q.0 - stand.0, q.1 - stand.1);
            if ds > 9.0 {
                continue;
            }
            let tt = max(0.0, t_a + shield - max(frozen, stun) / 60.0);
            let v0 = if ds > 0.3 { (ev.0 * (stand.0 - q.0) + ev.1 * (stand.1 - q.1)) / ds } else { 0.0 };
            let t_top = max(0.0, (vmax - v0) / acc);
            let reach = max(0.0, if tt <= t_top { v0 * tt + 0.5 * acc * tt * tt } else { v0 * t_top + 0.5 * acc * t_top * t_top + vmax * (tt - t_top) });
            let toward = if ds > 0.3 { ((q.0 - stand.0) * ox + (q.1 - stand.1) * oy) / ds } else { 0.0 };
            let out = max(sp, vmax * 0.6) * shield * if toward > 0.5 { 0.2 } else { 1.0 };
            let mut gap = ds - reach + out - PHYS.ball_radius * 2.0;
            let (lx, ly) = (stand.0 - pos.0, stand.1 - pos.1);
            let al = ((q.0 - pos.0) * lx + (q.1 - pos.1) * ly) / max(0.01, d * d);
            if al > 0.0 && al < 1.0 && ((q.0 - pos.0) * ly - (q.1 - pos.1) * lx).abs() / max(0.1, d) < 1.3 {
                gap = min(gap, 0.0);
            }
            if gap < wg {
                wg = gap;
                worst = Some(e);
            }
        }
        let mt = room.players[me].team;
        let solo = mode_of(room) == "ctf" && !room.players.iter().enumerate().any(|(i, p)| i != me && p.team == mt);
        let w = match worst {
            Some(w) if !(wg >= 0.35) => w,
            _ => {
                if !solo {
                    self.grab_wait = 0.0;
                }
                cov!(19); return None;
            }
        };
        /* a teammate right by the stand to regrab, or a regrab just after a drop: two on one, go */
        let mates: Vec<usize> = room.players.iter().enumerate().filter(|(i, p)| *i != me && p.team == mt && p.alive && p.body.is_some() && p.carrying < 0).map(|(i, _)| i).collect();
        let wq = pos_of(room, w);
        let wd = dist(wq, stand);
        let strict = sk.tactics >= 3;
        if ((t - self.ret_at) as f64) < 120.0 && !(strict && wd < 1.6) {
            cov!(20); return None;
        }
        if mates.iter().any(|&p| {
            let q = pos_of(room, p);
            if strict {
                dist(q, wq) < 2.2 && dist(q, stand) < 4.5
            } else {
                dist(q, stand) < 4.5
            }
        }) {
            cov!(21); return None;
        }
        if super::unstick::wait_done(self, t, sk) {
            return None;
        }
        self.grab_wait += 1.0;
        /* Duel: alone, waiting gets nothing: after a moment, go */
        if solo && self.grab_wait > DUEL_WAIT {
            cov!(22); return None;
        }
        if let Some(bg) = Bot::boost_grab(cx, me, theirs) {
            cov!(23); return Some(bg);
        }
        let me_p = &room.players[me];
        if (me_p.pu[pu::BLAST] > t || me_p.pu[pu::SHOCK] > t) && wd < 4.0 {
            cov!(24); return Some(self.predict(cx, me, w, sk));
        }
        if me_p.pu[pu::HUNTER] > t {
            cov!(25); return Some(self.predict(cx, me, w, sk));
        }
        let helper = mates.iter().any(|&p| {
            let q = pos_of(room, p);
            dist(q, wq) < 6.0 && dist(q, stand) < 10.0
        });
        if helper {
            cov!(26); return Some(self.edge(cx, me, theirs, pos, stand, d, wq, wd, 4.6));
        }
        if x3(sk) && self.grab_wait < 600.0 {
            if let Some(p) = self.powerup_near(cx, me, sk, 6.0) {
                cov!(27); return Some(p);
            }
            cov!(28); let r = if self.grab_wait % 240.0 < 150.0 { 3.6 } else { 5.0 };
            return Some(self.edge(cx, me, theirs, pos, stand, d, wq, wd, r));
        }
        if let Some(p) = self.powerup_near(cx, me, sk, 8.0) {
            cov!(29); return Some(p);
        }
        cov!(30); Some(self.edge(cx, me, theirs, pos, stand, d, wq, wd, 5.0))
    }
    /// grabSafety's edge(r): the side we're on, r tiles out from the stand, clear of the walls, stepped round away from
    /// the defender
    fn edge(&mut self, cx: &mut Ctx, me: usize, theirs: usize, pos: (f64, f64), stand: (f64, f64), d: f64, wq: (f64, f64), wd: f64, r: f64) -> Target {
        let room = cx.room;
        let m = &room.map;
        let (mut ux, mut uy) = ((pos.0 - stand.0) / max(0.1, d), (pos.1 - stand.1) / max(0.1, d));
        let (wx, wy) = ((wq.0 - stand.0) / max(0.1, wd), (wq.1 - stand.1) / max(0.1, wd));
        if ux * wx + uy * wy > 0.7 {
            let (sx, sy) = (-wy, wx);
            let sg = if ux * sx + uy * sy >= 0.0 { 1.0 } else { -1.0 };
            ux = ux * 0.5 + sx * sg * 0.85;
            uy = uy * 0.5 + sy * sg * 0.85;
        }
        let ul = hypot(ux, uy);
        let ul = if ul == 0.0 || ul.is_nan() { 1.0 } else { ul };
        let mut rr = r;
        while rr >= 2.0 {
            let (x, y) = (stand.0 + (ux / ul) * rr, stand.1 + (uy / ul) * rr);
            if !solid_at(m, x, y) && ball_fits(m, x, y, stand.0, stand.1) {
                cov!(31); return tg(cx, x, y, true, false);
            }
            rr -= 0.5;
        }
        cov!(32); let th = &m.features[theirs];
        let mut h = self.hover_spot(cx, me, th);
        h.slow = true;
        h.uid = cx.books.uid();
        h
    }

    /// bot.ts:3273 enemyTo: how far (travel) the nearest enemy without a flag is from our flag
    pub fn enemy_to(room: &Room, me: usize, d_mine: Option<&Field>, mine: &Feature) -> f64 {
        let mt = room.players[me].team;
        let mut best = f64::INFINITY;
        for o in &room.players {
            if o.team == mt || !o.alive || o.carrying >= 0 {
                continue;
            }
            let Some(b) = o.body.as_ref() else { continue };
            best = min(best, field_at(&room.map, d_mine.map(|f| &f[..]), b.x, b.y, mine.cx, mine.cy, b.floor as i64));
        }
        best
    }

    /// bot.ts:2905 clearTarget: a boost or bomb by our flag an attacker could use, set off now so it's down when they
    /// get here, when we get there well first and the throw lands us safely near our flag; kept 4 s (clearPlan)
    pub fn clear_target(&mut self, cx: &mut Ctx, me: usize, mine: usize, d_mine: Option<&Field>, guard: bool) -> Option<Target> {
        let d_mine = d_mine?;
        let room = cx.room;
        let m = &room.map;
        let t = room.tick;
        let (pos, vel) = (pos_of(room, me), vel_of(room, me));
        let mf = &m.features[mine];
        let enemy_d = Bot::enemy_to(room, me, Some(d_mine), mf);
        if let Some(p0) = self.clear_plan {
            if t < p0.until && room.feat[p0.fi].s != 0 && enemy_d > 6.0 {
                cov!(33); let f = &m.features[p0.fi];
                return Some(Bot::through(cx, pos, vel, (f.cx, f.cy), p0.ux, p0.uy));
            }
        }
        self.clear_plan = None;
        if enemy_d > 40.0 || enemy_d < 9.0 {
            return None;
        }
        let g = cx.data.grid(m);
        let mt = room.players[me].team;
        let (mut best, mut bs): (Option<(usize, f64, f64)>, f64) = (None, f64::INFINITY);
        for f in &m.features {
            if (f.kind != FeatType::Boost && f.kind != FeatType::Bomb) || room.feat[f.i].s == 0 || f.layer.unwrap_or(0) != 0 {
                continue;
            }
            if f.kind == FeatType::Boost && f.team != 0 {
                continue;
            }
            if hypot(f.cx - mf.cx, f.cy - mf.cy) > 9.0 {
                continue;
            }
            /* a boost back up before they'd get here isn't worth it */
            let reach_e = (enemy_d / (room.phys.max_speed * 1.15)) * 60.0;
            if f.kind == FeatType::Boost && reach_e > room.timing.boost_cooldown * 0.6 {
                continue;
            }
            let d = Bot::travel(cx, f, pos.0, pos.1, cx.room.players[me].body.as_ref().map_or(0, |b| b.floor) as i64);
            let back = hypot(f.cx - mf.cx, f.cy - mf.cy);
            if d + 4.0 > enemy_d || (guard && d + back + 6.0 > enemy_d) {
                continue;
            }
            if enemy_near(room, mt, f, if f.kind == FeatType::Bomb { PHYS.bomb_radius } else { 4.0 }) {
                continue;
            }
            /* someone of ours nearer it does it */
            let mut mate = false;
            for (oi, o) in room.players.iter().enumerate() {
                if oi == me || o.team != mt || !o.alive {
                    continue;
                }
                let Some(b) = o.body.as_ref() else { continue };
                if !cx.bot_of(o.id).is_some_and(|ob| ob.job.is_some_and(|j| j.job == Job::Defend)) {
                    continue;
                }
                if Bot::travel(cx, f, b.x, b.y, b.floor as i64) + 0.5 < d {
                    mate = true;
                }
            }
            if mate {
                continue;
            }
            let key = (f.y * m.w + f.x) as usize;
            let ls = if f.kind == FeatType::Boost { cx.data.launches(m) } else { cx.data.bomb_throws(m) };
            let Some(l) = ls.iter().find(|e| e.0 == key).map(|e| &e.1) else { continue };
            for i in 0..9usize {
                if l.land[i] < 0 {
                    continue;
                }
                let u = dir_of(i);
                /* where we'd come from must be open floor */
                if solid_at(m, f.cx - u.0 * 1.2, f.cy - u.1 * 1.2) || solid_at(m, f.cx - u.0 * 2.2, f.cy - u.1 * 2.2) {
                    continue;
                }
                let thrown = if f.kind == FeatType::Boost { u } else { (-u.0, -u.1) };
                if throw_hits_spike(m, &g.spikes, f.cx, f.cy, thrown.0, thrown.1) {
                    continue;
                }
                /* a bomb throws teammates near it too: not into a spike */
                if f.kind == FeatType::Bomb {
                    let mut bad = false;
                    for (oi, o) in room.players.iter().enumerate() {
                        if o.team != mt || oi == me || !o.alive {
                            continue;
                        }
                        let Some(b) = o.body.as_ref() else { continue };
                        let od = hypot(b.x - f.cx, b.y - f.cy);
                        if od < PHYS.bomb_radius && od > 0.1 && throw_hits_spike(m, &g.spikes, b.x, b.y, (b.x - f.cx) / od, (b.y - f.cy) / od) {
                            bad = true;
                        }
                    }
                    if bad {
                        continue;
                    }
                }
                let k = l.land[i] as usize;
                let sc = fk(d_mine, k) + d * 0.5;
                if fk(d_mine, k) > 14.0 {
                    continue;
                }
                if sc < bs {
                    bs = sc;
                    best = Some((f.i, u.0, u.1));
                }
            }
        }
        let (fi, ux, uy) = best?;
        cov!(34); self.clear_plan = Some(ClearPlan { fi, ux, uy, until: t + 240 });
        let f = &m.features[fi];
        Some(Bot::through(cx, pos, vel, (f.cx, f.cy), ux, uy))
    }

    /// bot.ts:4744 padBlock (Expert): an attacker lining up a boost pad whose flight reaches our flag: on its run-up
    /// spot when we're there first, else in the pad's exit lane, else where the flight lands
    pub fn pad_block(&mut self, cx: &mut Ctx, me: usize, mine: usize, threats: &[usize]) -> Option<Target> {
        let room = cx.room;
        let m = &room.map;
        let p = &room.phys;
        // (not on multi-layer maps)
        if m.gravity != 0.0 || m.is_layered() {
            return None;
        }
        let fi = m.flags.iter().position(|&f| f == mine)?;
        let (pos, mv) = (pos_of(room, me), vel_of(room, me));
        let touch = p.boost_radius + PHYS.ball_radius;
        let n = SHOT_N as f64;
        for &e in threats {
            let q = pos_of(room, e);
            let v = place_vel(cx, e);
            let sp = hypot(v.0, v.1);
            let et = room.players[e].team;
            let shots = cx.data.pad_shots_for(m, p, et, true)?;
            for ps in shots.iter() {
                let f = &m.features[ps.pad];
                if f.team != 0 && f.team != et {
                    continue;
                }
                let (dx, dy) = (f.cx - q.0, f.cy - q.1);
                let d = hypot(dx, dy);
                if d > PB_NEAR || d < 0.3 {
                    continue;
                }
                let run = max(0.0, d - touch) / max(sp, 3.0);
                if run > PB_SECS {
                    continue;
                }
                if if sp > 1.0 { (v.0 * dx + v.1 * dy) / (sp * d) < 0.7 } else { d > 3.0 } {
                    continue;
                }
                let (ux, uy) = (dx / d, dy / d);
                let a0 = round((atan2(uy, ux) / (std::f64::consts::PI * 2.0)) * n);
                let mut hits = false;
                let mut da = -2.0;
                while da <= 2.0 && !hits {
                    let a = (((a0 + da) % n) + n) % n;
                    let a = a as usize;
                    hits = ps.n[a] > 0 && ps.flag_t[fi][a] >= 0;
                    da += 1.0;
                }
                if !hits {
                    continue;
                }
                /* the run-up spot just before the pad: ours when we're there first */
                let (bx, by) = (f.cx - ux * (touch + 0.9), f.cy - uy * (touch + 0.9));
                let mine_t = touch_time(pos.0, pos.1, mv.0, mv.1, bx, by, p.accel, p.max_speed);
                if mine_t + 0.15 < run {
                    cov!(35); return Some(tg(cx, bx, by, false, false));
                }
                let a = (((a0 % n) + n) % n) as usize;
                if ps.n[a] > 0 {
                    let na = ps.n[a] as f64;
                    let k = min(PB_EXIT_TICK, na - 1.0);
                    let (ex, ey) = (ps.x[a][k as usize] as f64, ps.y[a][k as usize] as f64);
                    if touch_time(pos.0, pos.1, mv.0, mv.1, ex, ey, p.accel, p.max_speed) <= run + k / 60.0 + 0.1 {
                        cov!(36); return Some(tg(cx, ex, ey, false, false));
                    }
                    let ft = ps.flag_t[fi][a] as f64;
                    let land = if ft >= 0.0 { min(ft, na - 1.0) } else { na - 1.0 } as usize;
                    cov!(37); return Some(tg(cx, ps.x[a][land] as f64, ps.y[a][land] as f64, false, false));
                }
            }
        }
        None
    }

    /// bot.ts:4661 defend: padBlock first (Expert); the flag guard (slot 0) meets the nearest attacker (man-marking),
    /// clears a pad or bomb, takes a powerup on a leash, else stands just in front; the others mark one attacker each on
    /// its way in (markearly), else clear, a powerup, or a post on the way in
    pub fn defend(&mut self, cx: &mut Ctx, me: usize, sk: &Skill, job: &Assignment, mine: usize, theirs: usize, enemies: &[usize], d_mine: Option<&Field>) -> Target {
        let room = cx.room;
        let m = &room.map;
        let pos = pos_of(room, me);
        let mf = &m.features[mine];
        let stand = (mf.cx, mf.cy);
        let threats: Vec<usize> = enemies.iter().copied().filter(|&e| room.players[e].carrying < 0).collect();
        let mut near: Vec<(usize, f64)> = threats.iter().map(|&e| (e, dist(pos_of(room, e), stand))).collect();
        js_sort(&mut near, |a, b| a.1 - b.1);
        /* the way in from their flag to ours, for posts along it */
        let route = match d_mine {
            Some(f) => route_to(m, f, &m.features[theirs]),
            None => vec![],
        };
        let post = |cx: &mut Ctx, d: f64| -> Target {
            for &k in &route {
                if fk(d_mine.unwrap(), k) <= d {
                    let (x, y) = cell_mid(m.w, k);
                    return tg(cx, x, y, true, false);
                }
            }
            tg(cx, stand.0, stand.1, true, false)
        };
        if BOT_FLAGS.padblock && x3(sk) {
            if let Some(pb) = self.pad_block(cx, me, mine, &threats) {
                cov!(38); return pb;
            }
        }
        let t = room.tick;
        let mt = room.players[me].team;
        if job.slot == 0 {
            if let Some(&(ne, nd)) = near.first() {
                /* man-marking: an attacker a teammate already marks is theirs, unless about to grab or dangerous */
                if let Some(lm) = job.mark.and_then(|id| room.pidx(id)) {
                    let p = &room.players[lm];
                    if p.alive && p.carrying < 0 && p.body.as_ref().is_some_and(|b| hypot(b.x - stand.0, b.y - stand.1) < 9.0) {
                        cov!(39); return self.predict(cx, me, lm, sk);
                    }
                }
                let nid = room.players[ne].id;
                let marked = room.players.iter().enumerate().any(|(oi, o)| oi != me && o.team == mt && o.alive && cx.bot_of(o.id).is_some_and(|b| b.job.is_some_and(|j| j.job == Job::Defend && j.mark == Some(nid))));
                let np = &room.players[ne];
                if nd < 3.2 || (nd < 7.0 && (!marked || np.pu[pu::HUNTER] > t || np.pu[pu::GRIP] > t)) {
                    cov!(40); return self.predict(cx, me, ne, sk);
                }
            }
            if let Some(cl) = self.clear_target(cx, me, mine, d_mine, true) {
                cov!(41); return cl;
            }
            let ed = Bot::enemy_to(room, me, d_mine, mf);
            if let Some(p) = self.pu_claim(cx, me, sk, 10.0, None, Some((stand, ed)), PuOpt::default()) {
                cov!(42); return p;
            }
            cov!(43); return post(cx, 2.0);
        }
        /* the others mark one attacker each: in front of them on their way to our flag */
        if let Some(mk) = job.mark.and_then(|id| room.pidx(id)) {
            let p = &room.players[mk];
            if p.alive && p.carrying < 0 {
                if let Some(b) = p.body.as_ref() {
                    let mp = (b.x, b.y);
                    let dm = d_mine.map(|f| &f[..]);
                    let md = field_at(m, dm, mp.0, mp.1, stand.0, stand.1, 0);
                    let mv = place_vel(cx, mk);
                    let coming = (stand.0 - mp.0) * mv.0 + (stand.1 - mp.1) * mv.1 > 0.0;
                    let my_d = field_at(m, dm, pos.0, pos.1, stand.0, stand.1, 0);
                    if BOT_FLAGS.markearly && x3(sk) && md >= 14.0 && md < MARK_EARLY && coming && d_mine.is_some() && hypot(mv.0, mv.1) > 2.0 {
                        let f = d_mine.unwrap();
                        let out = max(8.0, min(md - 4.0, my_d + 3.0));
                        for k in route_down(m, f, mp.0, mp.1, 80) {
                            if fk(f, k) <= out {
                                let (x, y) = cell_mid(m.w, k);
                                cov!(44); return tg(cx, x, y, false, false);
                            }
                        }
                    }
                    if md < 10.0 || (md < 14.0 && coming) {
                        if my_d + 0.5 >= md && d_mine.is_some() && hypot(mp.0 - pos.0, mp.1 - pos.1) > 1.5 {
                            let f = d_mine.unwrap();
                            for k in route_down(m, f, mp.0, mp.1, 40) {
                                if fk(f, k) <= md - 1.5 {
                                    let (x, y) = cell_mid(m.w, k);
                                    cov!(45); return tg(cx, x, y, false, false);
                                }
                            }
                        }
                        if my_d < 15.0 {
                            cov!(46); return self.predict(cx, me, mk, sk);
                        }
                    }
                }
            }
        }
        if let Some(cl) = self.clear_target(cx, me, mine, d_mine, false) {
            cov!(47); return cl;
        }
        let ed = Bot::enemy_to(room, me, d_mine, mf);
        if let Some(p) = self.pu_claim(cx, me, sk, 12.0, None, Some((stand, ed)), PuOpt::default()) {
            cov!(48); return p;
        }
        /* nobody to mark: wait at a chokepoint on their way in */
        cov!(49); post(cx, 6.0 + job.slot as f64 * 2.0)
    }

    /// bot.ts:4595 escortFor: the first escort body-blocks the chaser soonest on our carrier (bumping them into a spike
    /// when one is just behind them); a second goes ahead on the way home and knocks off anyone waiting there; with
    /// nobody near, a spot ahead off the carrier's line
    pub fn escort_for(&mut self, cx: &mut Ctx, me: usize, sk: &Skill, job: &Assignment, c: usize, enemies: &[usize], d_mine: &Field, mine: usize) -> Target {
        let room = cx.room;
        let m = &room.map;
        let t = room.tick;
        let pos = pos_of(room, me);
        let cp = pos_of(room, c);
        let cv = place_vel(cx, c);
        let route = route_down(m, d_mine, cp.0, cp.1, 40);
        /* chasers: seconds until each could be on the carrier */
        let mut chasers: Vec<(usize, f64)> = vec![];
        for &o in enemies {
            if room.players[o].carrying >= 0 {
                continue;
            }
            let q = pos_of(room, o);
            let v = place_vel(cx, o);
            let d = dist(q, cp);
            if d > 10.0 {
                continue;
            }
            let close = ((cp.0 - q.0) * (v.0 - cv.0) + (cp.1 - q.1) * (v.1 - cv.1)) / max(0.1, d);
            chasers.push((o, d / max(1.5, close + 2.0)));
        }
        js_sort(&mut chasers, |a, b| a.1 - b.1);
        /* enemies on the way home ahead of the carrier, or by our stand */
        let mf = &m.features[mine];
        let (mut ahead, mut ad): (Option<usize>, f64) = (None, f64::INFINITY);
        for &o in enemies {
            if room.players[o].carrying >= 0 || chasers.iter().any(|c| c.0 == o && c.1 < 1.2) {
                continue;
            }
            let q = pos_of(room, o);
            let mut d = if dist(q, (mf.cx, mf.cy)) < 5.0 { 1.0 } else { f64::INFINITY };
            let mut i = 4;
            while i < route.len() {
                d = min(d, dist(q, cell_mid(m.w, route[i])));
                i += 2;
            }
            if d < 2.5 && d < ad {
                ad = d;
                ahead = Some(o);
            }
        }
        let mt = room.players[me].team;
        let others = room.players.iter().enumerate().any(|(i, p)| i != me && p.team == mt && p.alive && cx.bot_of(p.id).is_some_and(|b| b.job.is_some_and(|j| j.job == Job::Escort && j.slot < job.slot)));
        let blocker = job.slot == 0 || !others;
        let first = chasers.first().copied();
        if blocker {
            if let Some(f) = first {
                if f.1 < 2.5 {
                    cov!(50); return self.block(cx, me, sk, f.0, pos, cp, cv, t);
                }
            }
        }
        if let Some(a) = ahead {
            cov!(51); return self.predict(cx, me, a, sk);
        }
        if !blocker && !chasers.is_empty() {
            cov!(52); let e = chasers.get(1).unwrap_or(&chasers[0]).0;
            return self.block(cx, me, sk, e, pos, cp, cv, t);
        }
        if let Some(f) = first {
            cov!(53); return self.block(cx, me, sk, f.0, pos, cp, cv, t);
        }
        /* nobody near: a spot ahead on their way home, off their line by a tile so we don't slow them */
        if !route.is_empty() {
            let k = route[(route.len() - 1).min(if blocker { 6 } else { 12 })];
            let c = cell_mid(m.w, k);
            let (nx, ny) = (-cv.1, cv.0);
            let nl = hypot(nx, ny);
            if nl > 0.5 && !solid_at(m, c.0 + nx / nl, c.1 + ny / nl) {
                cov!(54); return tg(cx, c.0 + nx / nl, c.1 + ny / nl, false, false);
            }
            cov!(55); return tg(cx, c.0, c.1, false, false);
        }
        cov!(56); tg(cx, mf.cx, mf.cy, false, false)
    }
    /// escortFor's block(e): bump them (from the far side of a spike just behind them) once close, else stand on their
    /// line in to where the carrier will be
    fn block(&mut self, cx: &mut Ctx, me: usize, sk: &Skill, e: usize, pos: (f64, f64), cp: (f64, f64), cv: (f64, f64), t: i64) -> Target {
        let room = cx.room;
        let m = &room.map;
        let q = pos_of(room, e);
        if dist(q, cp) < 3.0 || dist(q, pos) < 2.5 {
            let g = cx.data.grid(m);
            for &si in &g.spikes {
                let sp = &m.features[si];
                let d = dist(q, (sp.cx, sp.cy));
                if d > 3.5 || d < 0.3 {
                    continue;
                }
                let (ux, uy) = ((sp.cx - q.0) / d, (sp.cy - q.1) / d);
                if (pos.0 - q.0) * -ux + (pos.1 - q.1) * -uy > 0.0 && throw_hits_spike(m, &g.spikes, q.0, q.1, ux, uy) {
                    cov!(57); return tg(cx, q.0 - ux * 0.6, q.1 - uy * 0.6, false, true);
                }
            }
            cov!(58); return self.predict(cx, me, e, sk);
        }
        let (fx, fy) = (cp.0 + cv.0 * 0.3, cp.1 + cv.1 * 0.3);
        let to_e = hypot(q.0 - fx, q.1 - fy);
        let r = if room.players[me].pu[pu::REPEL] > t { 1.2 } else { 1.8 };
        let k = min(0.6, r / max(0.1, to_e));
        let (x, y) = (fx + (q.0 - fx) * k, fy + (q.1 - fy) * k);
        if solid_at(m, x, y) {
            cov!(59); self.predict(cx, me, e, sk)
        } else {
            cov!(60); tg(cx, x, y, false, false)
        }
    }
}
