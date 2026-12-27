//! bot.ts's snipes and bomb trap in Rust (brain_rs, W5): snipe (2973: a boost pad's launch onto where their carrier will
//! be), snipe2 (3037, Expert: every pad shot near us timed onto their carrier's way home), snipeRun (3143: its lineups,
//! one a think), snipeMeet (3227: when a flight meets their way), snipeStep (3261: waiting at the run-up, then the
//! shot), padBox (61) and bombTrap (3180, Expert: a map bomb set off as their carrier passes). Statement for statement,
//! the same numbers, the same Bot fields; one floor, top-down. bot.ts's module scratch (SNIPE_R, SNIPE_M, SCR.cand) is
//! local here; SNH (the carrier's way by cell, which one bot's snipe2 builds and a later snipeRun of any bot reads) is
//! module state in the TypeScript, so it is per room here (Books.w5). Proof: `tb-rooms brain-snipe` (snipe_check.rs) on
//! the TypeScript's logged calls (tools/brain-snipe-dump.ts).
#![allow(clippy::too_many_arguments)]

use super::bot::{Bot, Ctx, Shot, ShotKind, Target, SNIPE_Q, SNIPE_T};
use super::bot_shots::LINEUP_TOL;
use super::consts::PHYS;
use super::drive::mover_of;
use super::jsnum::{self, hypot};
use super::map::{route_down_into, Field};
use super::moves::MOVES;
use super::race::race_to;
use super::seen::place_vel;
use super::shots::{boost_vel, shot_dir, PadShots, SHOT_N};
use super::view::FeatType;
use super::bot_fns::{ball_fits, hazard_on_line, hyp2, line_clear, solid_at, throw_hits_spike};

/// bot.ts:50 SNIPE_WAIT (s): the longest wait by a pad
const SNIPE_WAIT: f64 = 1.2;
/// bot.ts:50 SNIPE_TRIES: lineups played forward a look at most
const SNIPE_TRIES: i32 = 3;
/// bot.ts:58 SNH_CELL (tiles)
const SNH_CELL: f64 = 1.25;
/// bot.ts:79 SNH.head's length
const SNH_HEAD: usize = 4096;
/// bot.ts:83 BOMB_TRAP
const BOMB_TRAP_REACH: f64 = 3.5;
const BOMB_TRAP_BACK: f64 = 9.0;
/// botCost.ts C_SNIPE
const C_SNIPE: usize = 7;

/// bot.ts:2972 Bot.snipePlan: the pad snipe kept for a moment once picked (feature index, the throw's way, until tick)
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct SnipePlan {
    pub fi: usize,
    pub ux: f64,
    pub uy: f64,
    pub until: i64,
}

/// bot.ts:79 SNH: snipe2's way home by cell (each cell's first tick, the next tick in the same cell); module state in the
/// TypeScript, so per room here
#[derive(Clone, Debug)]
pub struct Snh {
    pub head: Vec<i32>,
    pub next: Vec<i32>,
    pub gw: i64,
    pub gh: i64,
    pub on: bool,
}
impl Default for Snh {
    fn default() -> Snh {
        Snh { head: vec![0; SNH_HEAD], next: vec![0; SNIPE_T], gw: 0, gh: 0, on: false }
    }
}
/// W5's per-room books (Books.w5)
#[derive(Default)]
pub struct W5Books {
    pub snh: Snh,
}

/// bot.ts:61 padBox: the box round all of a pad's flights with any ticks (Float32Array: x0, y0, x1, y1). The TypeScript
/// keeps it per PadShots in a WeakMap; it is a pure function of the shots, so it is worked out here each time.
pub fn pad_box(s: &PadShots) -> [f32; 4] {
    let mut b = [f32::INFINITY, f32::INFINITY, f32::NEG_INFINITY, f32::NEG_INFINITY];
    for a in 0..SHOT_N {
        if s.n[a] == 0 {
            continue;
        }
        let o = a * 4;
        if s.bx[o] < b[0] {
            b[0] = s.bx[o];
        }
        if s.bx[o + 1] < b[1] {
            b[1] = s.bx[o + 1];
        }
        if s.bx[o + 2] > b[2] {
            b[2] = s.bx[o + 2];
        }
        if s.bx[o + 3] > b[3] {
            b[3] = s.bx[o + 3];
        }
    }
    b
}

/// which branches the checks reached (snipe_check.rs prints them; COVER_NAMES)
pub static COVER: [std::sync::atomic::AtomicU64; 24] = [const { std::sync::atomic::AtomicU64::new(0) }; 24];
pub const COVER_NAMES: [&str; 24] = [
    "snipe (not Expert)", "snipe plan kept", "snipe pad slower than running", "snipe pad taken", "snipe2 in flight",
    "snipe2 queue on", "snipe2 waiting", "snipe2 way made", "SNH by cell", "SNH too big (scan)", "snipe2 no home/field/shots",
    "snipeRun more to play", "snipeRun none good", "snipeRun new shot", "snipeRun same shot's go", "snipeRun near dup",
    "snipeStep at run-up", "snipeStep flies", "bombTrap into a hazard", "bombTrap thrown back", "bombTrap bomb taken",
    "snipeMeet met by cell", "snipeMeet met by scan", "snipeMeet too late",
];
#[inline]
fn cov(i: usize) {
    COVER[i].fetch_add(1, std::sync::atomic::Ordering::Relaxed);
}

/// bot.ts:3625 Bot.dirOf: launch way i of 9 (dx = floor(i / 3) - 1, dy = i % 3 - 1), unit length (the middle: 0, 0)
fn dir_of(i: i32) -> (f64, f64) {
    let (dx, dy) = ((i / 3 - 1) as f64, (i % 3 - 1) as f64);
    let l0 = hypot(dx, dy);
    let l = if l0 == 0.0 || l0.is_nan() { 1.0 } else { l0 };
    (dx / l, dy / l)
}

/// a cell index of SNH as the TypeScript computes it (NaN or out of the typed array: no cell)
#[inline]
fn cell_of(v: f64) -> Option<usize> {
    (v.is_finite() && v >= 0.0 && v < SNH_HEAD as f64).then_some(v as usize)
}

impl Bot {
    /// bot.ts:2973 snipe: a boost pad near us whose throw crosses where their carrier E (a player index) will be by
    /// then; Expert: snipe2. Kept for a moment once picked.
    pub fn snipe(&mut self, cx: &mut Ctx, me: usize, e: usize) -> Option<Target> {
        let room = cx.room;
        let m = &room.map;
        let t = room.tick;
        if MOVES.snipe && self.skill(room).tactics >= 3 {
            return self.snipe2(cx, me, e);
        }
        // (not on multi-layer maps)
        if m.gravity != 0.0 || m.is_layered() {
            return None;
        }
        cov(0);
        let pl = &room.players[me];
        let b = pl.body.as_ref().unwrap();
        let (pos, vel) = ((b.x, b.y), (b.vx, b.vy));
        let eb = room.players[e].body.as_ref().unwrap();
        let ep = (eb.x, eb.y);
        let ev = place_vel(cx, e);
        if let Some(sp0) = self.snipe_plan {
            if t < sp0.until && room.feat[sp0.fi].s != 0 {
                cov(1);
                let f = &m.features[sp0.fi];
                return Some(Bot::through(cx, pos, vel, (f.cx, f.cy), sp0.ux, sp0.uy));
            }
        }
        self.snipe_plan = None;
        let mut best: Option<(usize, f64, f64)> = None;
        let mut bt = f64::INFINITY;
        let g = cx.data.grid(m);
        let tps = room.phys.max_speed * 1.1;
        // (launchesFor: made on first ask, as the TypeScript's loop asks)
        let mut launches = None;
        for f in &m.features {
            if f.kind != FeatType::Boost || room.feat[f.i].s == 0 || (f.team != 0 && f.team != pl.team) {
                continue;
            }
            if (f.cx - pos.0).abs() > 6.0 || (f.cy - pos.1).abs() > 6.0 {
                continue;
            }
            let key = (f.y as i64 * m.w as i64 + f.x as i64) as usize;
            let ls = launches.get_or_insert_with(|| cx.data.launches(m));
            let Some((_, l)) = ls.iter().find(|e| e.0 == key) else { continue };
            for i in 0..9 {
                if l.land[i] < 0 {
                    continue;
                }
                let u = dir_of(i as i32);
                if solid_at(m, f.cx - u.0 * 1.2, f.cy - u.1 * 1.2) || solid_at(m, f.cx - u.0 * 2.2, f.cy - u.1 * 2.2) {
                    continue;
                }
                if throw_hits_spike(m, &g.spikes, f.cx, f.cy, u.0, u.1) {
                    continue;
                }
                let tp = (hypot(f.cx - u.0 * 2.2 - pos.0, f.cy - u.1 * 2.2 - pos.1) + 2.2) / tps;
                if tp > 1.6 {
                    continue;
                }
                let bv = boost_vel(&room.phys, u.0, u.1, room.phys.max_speed, false);
                let vb = hypot(bv.0, bv.1);
                let mut s = 1.0;
                while s <= l.len[i] as f64 + 1.5 {
                    let tt = tp + s / vb;
                    let (ccx, ccy) = (ep.0 + ev.0 * tt, ep.1 + ev.1 * tt);
                    if hypot(f.cx + u.0 * s - ccx, f.cy + u.1 * s - ccy) < 1.1 && tt < bt {
                        bt = tt;
                        best = Some((f.i, u.0, u.1));
                        break;
                    }
                    s += 0.5;
                }
            }
        }
        let (fi, ux, uy) = best?;
        let closing = ((ep.0 - pos.0) * (vel.0 - ev.0) + (ep.1 - pos.1) * (vel.1 - ev.1)) / jsnum::max(0.1, hypot(ep.0 - pos.0, ep.1 - pos.1));
        let direct = hypot(ep.0 - pos.0, ep.1 - pos.1) / jsnum::max(0.5, closing + 1.0);
        if bt > direct * 0.8 {
            cov(2);
            return None;
        }
        cov(3);
        self.snipe_plan = Some(SnipePlan { fi, ux, uy, until: t + 70 });
        let f = &m.features[fi];
        Some(Bot::through(cx, pos, vel, (f.cx, f.cy), ux, uy))
    }

    /// bot.ts:3037 snipe2 (Expert): their carrier's way home played forward, every pad shot near us against it; the best
    /// few lined up (snipeRun), waited for at the run-up when early (snipeStep), flown by shotStep
    pub fn snipe2(&mut self, cx: &mut Ctx, me: usize, e: usize) -> Option<Target> {
        let room = cx.room;
        let m = &room.map;
        let t = room.tick;
        let p = &room.phys;
        let ep0 = &room.players[e];
        if m.gravity != 0.0 || m.is_layered() || ep0.body.is_none() || room.players[me].body.is_none() {
            return None;
        }
        let sh = self.shot;
        if sh.is_some_and(|s| s.kind != ShotKind::Snipe) {
            return None;
        }
        if sh.is_some_and(|s| s.fly >= 0) {
            cov(4);
            self.snipe_q.n = 0;
            return self.shot_step(cx, me);
        }
        if self.snipe_q.n > 0 && t - self.snipe_q.at < 6 {
            cov(5);
            return self.snipe_run(cx, me);
        }
        if sh.is_some() && t < self.snipe_at {
            cov(6);
            return self.snipe_step(cx, me);
        }
        self.snipe_at = t + 6;
        let mb = room.players[me].body.as_ref().unwrap();
        let (pos, vel) = ((mb.x, mb.y), (mb.vx, mb.vy));
        let eb = ep0.body.as_ref().unwrap();
        let ep = (eb.x, eb.y);
        let ev = place_vel(cx, e);
        let Some(home) = m.flags.iter().map(|&i| &m.features[i]).find(|f| f.team == ep0.team) else {
            cov(10);
            self.shot = None;
            return None;
        };
        let d_h: Option<Field> = cx.data.field_to(m, home.cx, home.cy, Some(home.layer.unwrap_or(0)));
        let Some(d_h) = d_h else {
            cov(10);
            self.shot = None;
            return None;
        };
        cov(7);
        // (botPerfLive.ts ALLOC2, on: into a kept buffer of 64)
        let mut route = [0i32; 64];
        let rn = route_down_into(m, &d_h, ep.0, ep.1, 60, &mut route);
        // SNIPE_R: Float32Arrays of 64
        let (mut xs, mut ys, mut ss) = ([0f32; 64], [0f32; 64], [0f32; 64]);
        let mut nr = 1usize;
        xs[0] = ep.0 as f32;
        ys[0] = ep.1 as f32;
        ss[0] = 0.0;
        let w = m.w as i64;
        let mut i = 0;
        while i < rn && nr < 64 {
            let k = route[i] as i64;
            let (x, y) = ((k % w) as f64 + 0.5, (k / w) as f64 + 0.5);
            ss[nr] = (ss[nr - 1] as f64 + hyp2(x - xs[nr - 1] as f64, y - ys[nr - 1] as f64)) as f32;
            xs[nr] = x as f32;
            ys[nr] = y as f32;
            nr += 1;
            i += 1;
        }
        let v0 = hyp2(ev.0, ev.1);
        let vtop = jsnum::max(v0, p.max_speed * 1.2);
        let (mut j, mut s, mut v) = (0usize, 0.0f64, v0);
        let (mut bx0, mut by0, mut bx1, mut by1) = (f64::INFINITY, f64::INFINITY, f64::NEG_INFINITY, f64::NEG_INFINITY);
        for k in 0..SNIPE_T {
            v = jsnum::min(vtop, v + p.accel / 60.0);
            s += v / 60.0;
            while (j as i64) < nr as i64 - 2 && (ss[j + 1] as f64) < s {
                j += 1;
            }
            let sl0 = ss[j + 1] as f64 - ss[j] as f64;
            let sl = if sl0 == 0.0 || sl0.is_nan() { 1.0 } else { sl0 };
            let fr = jsnum::min(1.0, jsnum::max(0.0, (s - ss[j] as f64) / sl));
            self.snipe_cx[k] = if nr > 1 { (xs[j] as f64 + (xs[j + 1] as f64 - xs[j] as f64) * fr) as f32 } else { ep.0 as f32 };
            self.snipe_cy[k] = if nr > 1 { (ys[j] as f64 + (ys[j + 1] as f64 - ys[j] as f64) * fr) as f32 } else { ep.1 as f32 };
            let (ck, cyk) = (self.snipe_cx[k] as f64, self.snipe_cy[k] as f64);
            if ck < bx0 {
                bx0 = ck;
            }
            if ck > bx1 {
                bx1 = ck;
            }
            if cyk < by0 {
                by0 = cyk;
            }
            if cyk > by1 {
                by1 = cyk;
            }
        }
        self.snipe_box = [(bx0 - 1.0) as f32, (by0 - 1.0) as f32, (bx1 + 1.0) as f32, (by1 + 1.0) as f32];
        {
            let bb = self.snipe_box.map(|x| x as f64);
            let snh = &mut cx.books.w5.snh;
            let gw = ((bb[2] - bb[0]) / SNH_CELL).floor() as i64 + 1;
            let gh = ((bb[3] - bb[1]) / SNH_CELL).floor() as i64 + 1;
            snh.gw = gw;
            snh.gh = gh;
            snh.on = gw * gh <= SNH_HEAD as i64;
            cov(if snh.on { 8 } else { 9 });
            if snh.on {
                for h in snh.head.iter_mut().take((gw * gh).max(0) as usize) {
                    *h = -1;
                }
                let mut kc = SNIPE_T as i64 - 2;
                while kc >= 0 {
                    let k = kc as usize;
                    let c = ((self.snipe_cy[k] as f64 - bb[1]) / SNH_CELL).floor() * gw as f64 + ((self.snipe_cx[k] as f64 - bb[0]) / SNH_CELL).floor();
                    let ci = cell_of(c);
                    // (a read past the typed array is undefined: 0 when stored; a write there is dropped)
                    snh.next[k] = ci.map_or(0, |c| snh.head[c]);
                    if let Some(c) = ci {
                        snh.head[c] = kc as i32;
                    }
                    kc -= 2;
                }
            }
        }
        let mut t_run = f64::INFINITY;
        let run = p.max_speed * 1.2;
        let mut k = 0;
        while k < SNIPE_T {
            let r = (run * k as f64) / 60.0;
            let (dx, dy) = (self.snipe_cx[k] as f64 - pos.0, self.snipe_cy[k] as f64 - pos.1);
            if dx * dx + dy * dy <= r * r {
                t_run = k as f64 / 60.0;
                break;
            }
            k += 2;
        }
        let team = room.players[me].team;
        let Some(shots) = cx.data.pad_shots_for(m, p, team, true) else {
            cov(10);
            self.shot = None;
            return None;
        };
        let sp = hyp2(vel.0, vel.1);
        let mut cand: Vec<(i32, i32, f64)> = Vec::new();
        for (pi, sh_) in shots.iter().enumerate() {
            let f = &m.features[sh_.pad];
            if f.team != 0 && f.team != team {
                continue;
            }
            if (f.cx - pos.0) * (f.cx - pos.0) + (f.cy - pos.1) * (f.cy - pos.1) > 81.0 {
                continue;
            }
            let ub = pad_box(sh_);
            let bb = self.snipe_box;
            if ub[0] > bb[2] || ub[2] < bb[0] || ub[1] > bb[3] || ub[3] < bb[1] {
                continue;
            }
            for a in 0..SHOT_N {
                if sh_.n[a] == 0 || (sh_.back[a] as f64) < 1.2 {
                    continue;
                }
                let bo = a * 4;
                if sh_.bx[bo] > bb[2] || sh_.bx[bo + 2] < bb[0] || sh_.bx[bo + 1] > bb[3] || sh_.bx[bo + 3] < bb[1] {
                    continue;
                }
                let (ux, uy) = shot_dir(a);
                let (qx, qy) = (f.cx - ux * 1.2, f.cy - uy * 1.2);
                let turn = if sp > 1.0 { (1.0 - (vel.0 * ux + vel.1 * uy) / sp) * 0.35 * jsnum::min(1.0, sp / p.max_speed) } else { 0.0 };
                let tl = hyp2(qx - pos.0, qy - pos.1) / (p.max_speed * 1.1) + 0.25 + turn;
                if tl - 0.05 >= t_run {
                    continue;
                }
                let st = &room.feat[f.i];
                if st.s == 0 && (st.u - t) as f64 > tl * 60.0 {
                    continue;
                }
                if !Self::via_ok(room, me, sh_, a) {
                    continue;
                }
                let Some((tag, _)) = self.snipe_meet(cx, sh_, a, tl, t_run) else { continue };
                if tag >= t_run {
                    continue;
                }
                cand.push((pi as i32, a as i32, tag));
            }
        }
        // (byTag: p.tag - q.tag on finite tags; V8's sort is stable, as sort_by)
        cand.sort_by(|p, q| p.2.partial_cmp(&q.2).unwrap_or(std::cmp::Ordering::Equal));
        let q = &mut self.snipe_q;
        q.n = cand.len().min(SNIPE_Q) as i32;
        for (i, c) in cand.iter().take(q.n as usize).enumerate() {
            q.pi[i] = c.0;
            q.a[i] = c.1;
        }
        q.ci = 0;
        q.tried = 0;
        q.bt = f64::INFINITY;
        q.found = false;
        q.at = t;
        q.t_run = t_run;
        self.snipe_run(cx, me)
    }

    /// bot.ts:3143 snipeRun: snipe2's queued lineups, one a think (snipestep), the plan's tag times carried on by the
    /// ticks since it was made; then the best one becomes the shot (snipeStep), or none
    pub fn snipe_run(&mut self, cx: &mut Ctx, me: usize) -> Option<Target> {
        let room = cx.room;
        let t = room.tick;
        let sh = self.shot;
        let team = room.players[me].team;
        let shots = cx.data.pad_shots_for(&room.map, &room.phys, team, true);
        let (Some(shots), Some(mb)) = (shots, room.players[me].body.as_ref()) else {
            self.snipe_q.n = 0;
            self.shot = None;
            return None;
        };
        let (pos, vel) = ((mb.x, mb.y), (mb.vx, mb.vy));
        let touch = room.phys.boost_radius + PHYS.ball_radius;
        let e = (t - self.snipe_q.at) as f64 / 60.0;
        let per = if MOVES.snipestep { 1 } else { SNIPE_TRIES };
        let mut played = 0;
        while self.snipe_q.ci < self.snipe_q.n && self.snipe_q.tried < SNIPE_TRIES {
            let q = &self.snipe_q;
            let ci = q.ci as usize;
            let (pi, a) = (q.pi[ci], q.a[ci]);
            let mut dup = false;
            let mut cj = 0;
            while cj < ci && !dup {
                dup = q.pi[cj] == pi && (q.a[cj] - a).abs() <= 2;
                cj += 1;
            }
            if dup {
                cov(15);
                self.snipe_q.ci += 1;
                continue;
            }
            if played >= per {
                break;
            }
            self.snipe_q.ci += 1;
            self.snipe_q.tried += 1;
            played += 1;
            let s = &shots[pi as usize];
            let (ux, uy) = shot_dir(a as usize);
            let lu = Self::fast_lineup(cx, me, s.pad, ux, uy, touch, pos, vel, LINEUP_TOL);
            // (`!lu || lu.err > LINEUP_TOL`: an error of NaN goes on)
            let Some(lu) = lu.filter(|l| !(l.err > LINEUP_TOL)) else { continue };
            let lu_t = lu.t as f64;
            let Some((mtag, mk)) = self.snipe_meet(cx, s, a as usize, lu_t / 60.0 + e, f64::INFINITY) else { continue };
            let tag = mtag - e;
            let sc = tag - if sh.is_some_and(|sh| sh.pi == pi && (sh.a - a as f64).abs() <= 2.0) { 0.25 } else { 0.0 };
            let q = &mut self.snipe_q;
            if sc < q.bt {
                q.bt = sc;
                q.found = true;
                q.bpi = pi;
                q.ba = a;
                q.btag = tag;
                q.bgo = t as f64 + jsnum::max(0.0, jsnum::round((mtag - mk as f64 / 60.0 - lu_t / 60.0 - e) * 60.0));
            }
        }
        let q = &mut self.snipe_q;
        if q.ci < q.n && q.tried < SNIPE_TRIES {
            cov(11);
            return if sh.is_some() { self.snipe_step(cx, me) } else { None };
        }
        q.n = 0;
        let t_run = q.t_run - e;
        if !q.found || !(q.btag < t_run - 0.3 || q.btag < t_run * 0.75) || q.btag > SNIPE_WAIT + 1.0 {
            cov(12);
            self.shot = None;
            return None;
        }
        let (bpi, ba, btag, bgo) = (q.bpi, q.ba, q.btag, q.bgo as i64);
        match self.shot.as_mut() {
            Some(s) if s.pi == bpi && s.a == ba as f64 => {
                cov(14);
                s.go = bgo
            }
            _ => {
                cov(13);
                self.shot = Some(Shot { pi: bpi, a: ba as f64, kind: ShotKind::Snipe, until: t + jsnum::round(btag * 60.0) as i64 + 60, fly: -1, lined: false, round: 0, go: bgo })
            }
        }
        self.snipe_step(cx, me)
    }

    /// bot.ts:3227 snipeMeet: when a flight from pad shots `s` along way a, taken tl seconds from now, meets their
    /// carrier's way (snipe_cx/cy): Some((tag time, flight tick)) (SNIPE_M); None: never, or no sooner than `before`
    pub fn snipe_meet(&self, cx: &mut Ctx, s: &PadShots, a: usize, tl: f64, before: f64) -> Option<(f64, i64)> {
        let n = s.n[a] as i64;
        let (ccx, ccy, bb) = (&self.snipe_cx, &self.snipe_cy, self.snipe_box.map(|x| x as f64));
        let r2 = (2.0 * PHYS.ball_radius + 0.1) * (2.0 * PHYS.ball_radius + 0.1);
        cx.data.cost[C_SNIPE] += 1.0;
        let snh = &cx.books.w5.snh;
        let mut k = 0i64;
        while k < n {
            let k0 = jsnum::max(0.0, ((tl + k as f64 / 60.0 - 0.05) * 60.0).ceil());
            if k0 / 60.0 >= before {
                cov(23);
                return None;
            }
            let (fx, fy) = (s.x[a][k as usize] as f64, s.y[a][k as usize] as f64);
            if fx < bb[0] || fx > bb[2] || fy < bb[1] || fy > bb[3] {
                k += 2;
                continue;
            }
            let k0i = k0 as i64;
            if !snh.on {
                let mut kc = if k0i & 1 == 1 { k0i + 1 } else { k0i };
                while kc < SNIPE_T as i64 {
                    let (dx, dy) = (ccx[kc as usize] as f64 - fx, ccy[kc as usize] as f64 - fy);
                    if dx * dx + dy * dy < r2 {
                        cov(22);
                        return Some((kc as f64 / 60.0, k));
                    }
                    kc += 2;
                }
                k += 2;
                continue;
            }
            let (gx, gy) = (((fx - bb[0]) / SNH_CELL).floor() as i64, ((fy - bb[1]) / SNH_CELL).floor() as i64);
            let mut first = SNIPE_T as i64;
            for yy in (gy - 1)..=(gy + 1) {
                if yy < 0 || yy >= snh.gh {
                    continue;
                }
                for xx in (gx - 1)..=(gx + 1) {
                    if xx < 0 || xx >= snh.gw {
                        continue;
                    }
                    let mut kc = snh.head[(yy * snh.gw + xx) as usize] as i64;
                    while kc >= 0 && kc < first {
                        if kc >= k0i {
                            let (dx, dy) = (ccx[kc as usize] as f64 - fx, ccy[kc as usize] as f64 - fy);
                            if dx * dx + dy * dy < r2 {
                                first = kc;
                                break;
                            }
                        }
                        kc = snh.next[kc as usize] as i64;
                    }
                }
            }
            if first < SNIPE_T as i64 {
                cov(21);
                return Some((first as f64 / 60.0, k));
            }
            k += 2;
        }
        None
    }

    /// bot.ts:3261 snipeStep: waiting at the run-up till it's time, then the lineup (shotStep)
    pub fn snipe_step(&mut self, cx: &mut Ctx, me: usize) -> Option<Target> {
        let room = cx.room;
        let sh = self.shot.unwrap();
        if room.tick < sh.go - 3 {
            let team = room.players[me].team;
            let shots = cx.data.pad_shots_for(&room.map, &room.phys, team, true);
            let Some(s) = shots.as_ref().and_then(|l| if sh.pi >= 0 { l.get(sh.pi as usize) } else { None }) else {
                self.shot = None;
                return None;
            };
            let a = sh.a as usize;
            let (ux, uy) = shot_dir(a);
            let lb = jsnum::min(s.back[a] as f64, 2.2);
            let f = &room.map.features[s.pad];
            cov(16);
            return Some(Target { x: f.cx - ux * lb, y: f.cy - uy * lb, slow: true, uid: cx.books.uid(), ..Target::default() });
        }
        cov(17);
        self.shot_step(cx, me)
    }

    /// bot.ts:3180 bombTrap (Expert): a map bomb near us that, set off when we can touch it, throws their carrier E (a
    /// player index; where it will be by then) into a spike or a shut gate, or hard back from its way home: roll
    /// straight through it
    pub fn bomb_trap(&mut self, cx: &mut Ctx, me: usize, e: usize) -> Option<Target> {
        let room = cx.room;
        let m = &room.map;
        let ep0 = &room.players[e];
        let mp = &room.players[me];
        if m.gravity != 0.0 || ep0.body.is_none() || mp.body.is_none() || ep0.carrying < 0 {
            return None;
        }
        let (mb, eb) = (mp.body.as_ref().unwrap(), ep0.body.as_ref().unwrap());
        let pos = (mb.x, mb.y);
        let ep = (eb.x, eb.y);
        let ev = place_vel(cx, e);
        let home = m.flags.iter().map(|&i| &m.features[i]).find(|f| f.team == ep0.team);
        let fl = mb.floor;
        if eb.floor != fl {
            return None;
        }
        let mut t_run = f64::INFINITY;
        let mut k = 0;
        while k <= 90 {
            let kt = k as f64 / 60.0;
            if hypot(ep.0 + ev.0 * kt - pos.0, ep.1 + ev.1 * kt - pos.1) / (room.phys.max_speed * 1.2) <= kt {
                t_run = kt;
                break;
            }
            k += 3;
        }
        let mut best: Option<usize> = None;
        let mut bv = 0.0;
        let mut mv = None;
        let vel = (mb.vx, mb.vy);
        for f in &m.features {
            if f.kind != FeatType::Bomb || f.layer.unwrap_or(0) != fl || room.feat[f.i].s == 0 {
                continue;
            }
            let d_me = hypot(f.cx - pos.0, f.cy - pos.1);
            if d_me > 6.0 || d_me > hypot(f.cx - ep.0, f.cy - ep.1) + 1.0 || !ball_fits(m, pos.0, pos.1, f.cx, f.cy) {
                continue;
            }
            if d_me > 1.3 && !line_clear(room, mp.team, pos.0, pos.1, f.cx - ((f.cx - pos.0) / d_me) * 1.2, f.cy - ((f.cy - pos.1) / d_me) * 1.2, m, None) {
                continue;
            }
            let mv = mv.get_or_insert_with(|| mover_of(room, me, fl as i64));
            let n_t = race_to(None, mv, pos.0, pos.1, vel.0, vel.1, f.cx, f.cy, PHYS.bomb_trigger, 60.0, &mut self.cap_xs, &mut self.cap_ys, &[]);
            if n_t == 0.0 || n_t.is_nan() || n_t / 60.0 > t_run - 0.2 {
                continue;
            }
            let tt = n_t / 60.0;
            let (ccx, ccy) = (ep.0 + ev.0 * tt, ep.1 + ev.1 * tt);
            let (dx, dy) = (ccx - f.cx, ccy - f.cy);
            let d = hypot(dx, dy);
            if d > BOMB_TRAP_REACH || d < 0.3 {
                continue;
            }
            let kk = PHYS.bomb_impulse * (1.0 - d / PHYS.bomb_radius);
            let (nx, ny) = (dx / d, dy / d);
            let (vx, vy) = (ev.0 + nx * kk, ev.1 + ny * kk);
            let mut v = 0.0;
            if hazard_on_line(room, ccx, ccy, vx * 0.5, vy * 0.5, ep0.team) {
                v = 10.0;
                cov(18);
            } else if let Some(home) = home {
                let (hx, hy) = (home.cx - ccx, home.cy - ccy);
                let hl0 = hypot(hx, hy);
                let hl = if hl0 == 0.0 || hl0.is_nan() { 1.0 } else { hl0 };
                let back = (-(nx * hx + ny * hy) / hl) * kk;
                if back > BOMB_TRAP_BACK {
                    cov(19);
                    v = back / BOMB_TRAP_BACK;
                }
            }
            if v > bv {
                bv = v;
                best = Some(f.i);
            }
        }
        let f = &m.features[best?];
        cov(20);
        Some(Target { x: f.cx, y: f.cy, direct: true, uid: cx.books.uid(), ..Target::default() })
    }
}
