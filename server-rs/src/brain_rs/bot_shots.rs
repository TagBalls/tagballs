//! bot.ts's pad shots in Rust (brain_rs): shotStep (taking the shot in Bot.shot: the run-up, the lineup, the flight),
//! shotGrab (Expert: a pad shot that takes their flag at boost speed), boostGrab (a pad whose launch passes their
//! stand), fastLineup (botLineup.ts with the spikes, pads and bombs near to keep out of), viaOk and travel. The same
//! numbers and the same Bot fields as the TypeScript. (snipeRun, snipeStep, snipeMeet and padBox go with snipe2, W4's:
//! they share its queue and its grid of the carrier's way.) Proof: `tb-rooms brain-calls` (route_check.rs) on the
//! TypeScript's logged calls.
#![allow(clippy::too_many_arguments)]

use super::bot::{Bot, Ctx, Shot, ShotKind, Target};
use super::consts::PHYS;
use super::drive::{keys_toward, mover_of};
use super::jsnum::{self, hypot};
use super::lineup::{lineup_keys, Lineup};
use super::map::{field_at, Field};
use super::moves::MOVES;
use super::seen::place_vel;
use super::shots::{shot_dir, PadShots, SHOT_N};
use super::view::{FeatType, Feature};
use super::bot_fns::{ball_fits, line_clear, solid_at};
use super::world::Room;

/// bot.ts LINEUP_TOL (degrees)
pub const LINEUP_TOL: f64 = 1.5;

#[inline]
fn pos_vel(room: &Room, me: usize) -> ((f64, f64), (f64, f64)) {
    let b = room.players[me].body.as_ref().unwrap();
    ((b.x, b.y), (b.vx, b.vy))
}

impl Bot {
    /// a new Target (its own identity, as a TypeScript object literal)
    fn new_target(cx: &mut Ctx, x: f64, y: f64, slow: bool, direct: bool) -> Target {
        Target { x, y, slow, direct, uid: cx.books.uid(), ..Target::default() }
    }

    /// bot.ts:3285 travel: the travel cost from (x, y) to feature f (its field; the straight line without one)
    pub fn travel(cx: &mut Ctx, f: &Feature, x: f64, y: f64, l: i64) -> f64 {
        let m = &cx.room.map;
        let fd: Option<Field> = cx.data.field_to(m, f.cx, f.cy, Some(f.layer.unwrap_or(0)));
        field_at(m, fd.as_deref(), x, y, f.cx, f.cy, l)
    }

    /// bot.ts:5862 viaOk: what a shot rolls over is as it was when worked out (its chained pads ours and up, no gate on it
    /// shut to us)
    pub fn via_ok(room: &Room, me: usize, s: &PadShots, a: usize) -> bool {
        let team = room.players[me].team;
        let v = &s.via[a];
        let mut i = 0;
        while i < v.len() {
            let h = &room.map.features[v[i] as usize];
            let st = room.feat[h.i].s;
            if h.kind == FeatType::Boost && ((h.team != 0 && h.team != team) || st == 0) {
                return false;
            }
            if h.kind == FeatType::Gate && (st == 1 || (st == 2 && team != 1) || (st == 3 && team != 2)) {
                return false;
            }
            i += 2;
        }
        true
    }

    /// bot.ts:5847 fastLineup: botLineup.ts lineupKeys onto pad f along (ux, uy), keeping off the spikes, other pads and
    /// bombs near
    pub fn fast_lineup(cx: &mut Ctx, me: usize, fi: usize, ux: f64, uy: f64, touch: f64, pos: (f64, f64), vel: (f64, f64), tol: f64) -> Option<Lineup> {
        let room = cx.room;
        let m = &room.map;
        let c = cx.data.clearance(m)?;
        let g = cx.data.grid(m);
        let mut avoid: Vec<f64> = Vec::new();
        for &si in &g.spikes {
            let s = &m.features[si];
            if (s.cx - pos.0).abs() < 9.0 && (s.cy - pos.1).abs() < 9.0 {
                avoid.extend_from_slice(&[s.cx, s.cy, PHYS.ball_radius + PHYS.spike_outer + if s.hole { 0.5 } else { 0.08 }]);
            }
        }
        // (the ground's boosts and bombs in the map's order, listed once: ParsedMap.pads0)
        let pads = m.pads0.get_or_init(|| m.features.iter().enumerate().filter(|(_, h)| h.layer.unwrap_or(0) == 0 && matches!(h.kind, FeatType::Boost | FeatType::Bomb)).map(|(k, _)| k as u32).collect());
        for &hi in pads.iter() {
            let h = &m.features[hi as usize];
            if h.i == fi || room.feat[h.i].s == 0 {
                continue;
            }
            if (h.cx - pos.0).abs() > 9.0 || (h.cy - pos.1).abs() > 9.0 {
                continue;
            }
            avoid.extend_from_slice(&[h.cx, h.cy, if h.kind == FeatType::Boost { room.phys.boost_radius + PHYS.ball_radius + 0.05 } else { PHYS.bomb_trigger + 0.1 }]);
        }
        let mv = mover_of(room, me, 0);
        let f = &m.features[fi];
        lineup_keys(&c, mv.acc, mv.max, mv.damp, pos.0, pos.1, vel.0, vel.1, f.cx, f.cy, ux, uy, touch, &avoid, tol, 180, &mut cx.data.cost)
    }

    /// bot.ts:5560 shotStep: taking the shot in self.shot (the run-up behind the pad, steering along the shot's way till
    /// the pad throws us: keys in shot_keys; then coasting along the flight). None: the shot is off.
    pub fn shot_step(&mut self, cx: &mut Ctx, me: usize) -> Option<Target> {
        let room = cx.room;
        let m = &room.map;
        let sh0 = self.shot?;
        let team = room.players[me].team;
        let shots = cx.data.pad_shots_for(m, &room.phys, team, sh0.kind == ShotKind::Snipe);
        let Some(s) = shots.as_ref().and_then(|l| if sh0.pi >= 0 { l.get(sh0.pi as usize) } else { None }) else {
            self.shot = None;
            return None;
        };
        let f = &m.features[s.pad];
        let t = room.tick;
        let a = sh0.a as usize;
        let n = s.n[a] as i64;
        let (pos, vel) = pos_vel(room, me);
        let sp = hypot(vel.0, vel.1);
        if sh0.fly < 0 && room.feat[f.i].s == 0 {
            if sp > room.phys.max_speed * 1.6 && hypot(pos.0 - f.cx, pos.1 - f.cy) < 3.0 {
                self.shot.as_mut().unwrap().fly = t - 1;
            } else {
                self.shot = None;
                return None;
            }
        }
        let fly = self.shot.unwrap().fly;
        if fly >= 0 {
            let k = t - fly;
            let j = jsnum::min((n - 1) as f64, jsnum::max(0.0, (k - 1) as f64));
            let (xa, ya) = (&s.x[a], &s.y[a]);
            let at = |v: &Vec<f32>, i: f64| if i >= 0.0 && (i as usize) < v.len() { v[i as usize] as f64 } else { f64::NAN };
            if k >= n || hypot(pos.0 - at(xa, j), pos.1 - at(ya, j)) > 1.5 {
                self.shot = None;
                return None;
            }
            self.shot_keys = 0;
            self.shot_at = t;
            let tg = Self::new_target(cx, at(xa, (n - 1) as f64), at(ya, (n - 1) as f64), false, true);
            self.shot_target = Some(tg);
            return Some(tg);
        }
        if t > sh0.until {
            self.shot = None;
            return None;
        }
        let (ux, uy) = shot_dir(a);
        let (nx, ny) = (-uy, ux);
        let (rx, ry) = (pos.0 - f.cx, pos.1 - f.cy);
        let al = rx * ux + ry * uy;
        let off = rx * nx + ry * ny;
        let touch = room.phys.boost_radius + PHYS.ball_radius;
        let back = s.back[a] as f64;
        let vn = vel.0 * nx + vel.1 * ny;
        let va = vel.0 * ux + vel.1 * uy;
        if MOVES.lineup && self.skill(cx.room).tactics >= 3 && rx * rx + ry * ry < 64.0 {
            let lu = Self::fast_lineup(cx, me, f.i, ux, uy, touch, pos, vel, LINEUP_TOL);
            if let Some(lu) = lu.filter(|l| l.err <= LINEUP_TOL) {
                self.shot_keys = lu.keys as i64;
                self.shot_at = t;
                let tg = Self::new_target(cx, f.cx + ux * 2.0, f.cy + uy * 2.0, false, true);
                self.shot_target = Some(tg);
                return Some(tg);
            }
        }
        {
            let sh = self.shot.as_mut().unwrap();
            if sh.lined && !(al < -touch + 0.05 && off.abs() < 0.8) {
                sh.lined = false;
            }
            if !sh.lined && al > -back - 0.4 && al < -jsnum::min(1.6, back - 0.2) && off.abs() < 0.35 && vn.abs() < 0.6 && va > -0.5 {
                sh.lined = true;
            }
        }
        if self.shot.unwrap().lined {
            let s0 = jsnum::max(0.0, va) + 1.5;
            let c = jsnum::max(-1.5, jsnum::min(1.5, -off * 3.0));
            self.shot_keys = keys_toward(vel.0, vel.1, ux * s0 + nx * c, uy * s0 + ny * c, 0.05, f64::INFINITY);
            self.shot_at = t;
            let tg = Self::new_target(cx, f.cx + ux * 2.0, f.cy + uy * 2.0, false, true);
            self.shot_target = Some(tg);
            return Some(tg);
        }
        let dd = hypot(rx, ry);
        if dd < touch + 2.5 && sp > 0.3 {
            let tc = jsnum::max(0.0, jsnum::min(0.5, -(rx * vel.0 + ry * vel.1) / (sp * sp)));
            if hypot(rx + vel.0 * tc, ry + vel.1 * tc) < touch + 0.25 {
                let dl = if dd == 0.0 || dd.is_nan() { 1.0 } else { dd };
                let (ux0, uy0) = (rx / dl, ry / dl);
                let vr = vel.0 * ux0 + vel.1 * uy0;
                self.shot_keys = keys_toward(vel.0, vel.1, vel.0 - ux0 * vr + ux0 * 2.0, vel.1 - uy0 * vr + uy0 * 2.0, 0.05, f64::INFINITY);
                self.shot_at = t;
                let tg = Self::new_target(cx, pos.0 + ux0, pos.1 + uy0, false, true);
                self.shot_target = Some(tg);
                return Some(tg);
            }
        }
        let lb = jsnum::min(back, 2.4);
        let (lx, ly) = (f.cx - ux * lb, f.cy - uy * lb);
        let far = jsnum::min(touch + 0.3, lb - 0.3);
        {
            let sh = self.shot.as_mut().unwrap();
            if sh.round != 0 && !(al > -far - 0.3 && hypot(rx, ry) < 8.0) {
                sh.round = 0;
            }
        }
        let round = self.shot.unwrap().round;
        if round != 0 || (al > -far && off.abs() < 1.6 && hypot(rx, ry) < 6.0) {
            let sides: [f64; 2] = if round != 0 {
                [round as f64, -(round as f64)]
            } else if off.abs() > 0.3 {
                [jsnum::sign(off), -jsnum::sign(off)]
            } else {
                [1.0, -1.0]
            };
            for sg in sides {
                let (x, y) = (f.cx - ux * 1.4 + nx * sg * 2.0, f.cy - uy * 1.4 + ny * sg * 2.0);
                if solid_at(m, x, y) || !ball_fits(m, x, y, f.cx - ux * 2.0, f.cy - uy * 2.0) {
                    continue;
                }
                self.shot.as_mut().unwrap().round = sg as i32;
                let tg = Self::new_target(cx, x, y, false, false);
                self.shot_target = Some(tg);
                return Some(tg);
            }
            self.shot.as_mut().unwrap().round = 0;
        }
        let dl = hypot(pos.0 - lx, pos.1 - ly);
        let direct = dl < 3.0 && al < -touch - 0.3 && ball_fits(m, pos.0, pos.1, lx, ly) && line_clear(room, team, pos.0, pos.1, lx, ly, m, None);
        let tg = Self::new_target(cx, lx, ly, dl < 2.5, direct);
        self.shot_target = Some(tg);
        Some(tg)
    }

    /// bot.ts:5876 shotGrab (Expert): a pad shot through their guarded stand, safe from everyone of theirs past the grab's
    /// shield and ending on our way home; enemies: their balls (indices into room.players)
    pub fn shot_grab(&mut self, cx: &mut Ctx, me: usize, theirs: usize, enemies: &[usize]) -> Option<Target> {
        let room = cx.room;
        let m = &room.map;
        let t = room.tick;
        if self.shot.is_some_and(|s| s.kind != ShotKind::Grab) {
            self.shot = None;
        }
        if self.shot.is_some() {
            if let Some(tg) = self.shot_step(cx, me) {
                return Some(tg);
            }
        }
        if t < self.shot_next {
            return None;
        }
        self.shot_next = t + 6;
        let team = room.players[me].team;
        let shots = cx.data.pad_shots_for(m, &room.phys, team, false);
        let th = &m.features[theirs];
        let j = m.flags.iter().position(|&i| i == theirs);
        let mine = m.flags.iter().map(|&i| &m.features[i]).find(|f| f.team == team);
        let (Some(shots), Some(j), Some(mine)) = (shots, j, mine) else { return None };
        let (pos, _) = pos_vel(room, me);
        let d_stand = hypot(th.cx - pos.0, th.cy - pos.1);
        if !enemies.iter().any(|&e| {
            let b = room.players[e].body.as_ref().unwrap();
            room.players[e].carrying < 0 && hypot(b.x - th.cx, b.y - th.cy) < 5.0
        }) {
            return None;
        }
        let d_mine = cx.data.field_to(m, mine.cx, mine.cy, Some(mine.layer.unwrap_or(0)));
        let home0 = field_at(m, d_mine.as_deref(), th.cx, th.cy, mine.cx, mine.cy, 0);
        let (vmax, acc) = (room.phys.max_speed, room.phys.accel);
        let shield = room.timing.grab_shield;
        let mut best: Option<(usize, usize)> = None;
        let mut bs = f64::INFINITY;
        for (pi, s) in shots.iter().enumerate() {
            let f = &m.features[s.pad];
            if f.team != 0 && f.team != team {
                continue;
            }
            let d = Self::travel(cx, f, pos.0, pos.1, cx.room.players[me].body.as_ref().map_or(0, |b| b.floor) as i64);
            if d > 16.0 || d > d_stand + 8.0 {
                continue;
            }
            let eta = (d / vmax) * 60.0 + 30.0;
            let st = &room.feat[f.i];
            if st.s == 0 && ((st.u - t) as f64) > eta {
                continue;
            }
            for a in 0..SHOT_N {
                let ft = s.flag_t[j][a];
                if ft < 0 || (s.flag_t[j][(a + 1) % SHOT_N] < 0 && s.flag_t[j][(a + SHOT_N - 1) % SHOT_N] < 0) {
                    continue;
                }
                if !Self::via_ok(room, me, s, a) {
                    continue;
                }
                let n = s.n[a] as f64;
                let (xa, ya) = (&s.x[a], &s.y[a]);
                let mut risk = false;
                for &e in enemies {
                    if room.players[e].carrying >= 0 {
                        continue;
                    }
                    let q = room.players[e].body.as_ref().map(|b| (b.x, b.y)).unwrap();
                    let ev = place_vel(cx, e);
                    let es = hypot(ev.0, ev.1);
                    let mut k = ft as f64 + shield;
                    while k < n && !risk {
                        let tau = k / 60.0;
                        let reach = 1.05 + jsnum::min(vmax * tau, es * tau + 0.5 * acc * tau * tau);
                        let (dx, dy) = (xa[k as usize] as f64 - q.0, ya[k as usize] as f64 - q.1);
                        if dx * dx + dy * dy < reach * reach {
                            risk = true;
                        }
                        k += 3.0;
                    }
                    if risk {
                        break;
                    }
                }
                if risk {
                    continue;
                }
                let last = (n as usize) - 1;
                let (ex, ey) = (xa[last] as f64, ya[last] as f64);
                let prog = home0 - field_at(m, d_mine.as_deref(), ex, ey, mine.cx, mine.cy, 0);
                if prog < 3.0 {
                    continue;
                }
                let tau_e = n / 60.0;
                for &e in enemies {
                    let q = room.players[e].body.as_ref().map(|b| (b.x, b.y)).unwrap();
                    if hypot(ex - q.0, ey - q.1) < 2.5 + jsnum::min(vmax * tau_e, 0.5 * acc * tau_e * tau_e + vmax * 0.5 * tau_e) {
                        risk = true;
                    }
                }
                if risk {
                    continue;
                }
                let same = self.shot.is_some_and(|sh| sh.pi == pi as i32 && sh.a == a as f64);
                let sc = d - prog * 0.5 + jsnum::max(0.0, 2.2 - s.back[a] as f64) * 3.0 - if same { 2.0 } else { 0.0 };
                if sc < bs {
                    bs = sc;
                    best = Some((pi, a));
                }
            }
        }
        let Some((bpi, ba)) = best else {
            self.shot = None;
            return None;
        };
        if !self.shot.is_some_and(|sh| sh.pi == bpi as i32 && sh.a == ba as f64) {
            let pad = &m.features[shots[bpi].pad];
            let d = Self::travel(cx, pad, pos.0, pos.1, cx.room.players[me].body.as_ref().map_or(0, |b| b.floor) as i64);
            self.shot = Some(Shot { pi: bpi as i32, a: ba as f64, kind: ShotKind::Grab, until: t + jsnum::round((d / vmax) * 60.0 * 1.6) as i64 + 240, fly: -1, lined: false, round: 0, go: 0 });
        }
        self.shot_step(cx, me)
    }

    /// bot.ts:5949 boostGrab: a boost pad (ours or neutral, up) whose throw passes their stand: line up behind it, then
    /// roll straight over it
    pub fn boost_grab(cx: &mut Ctx, me: usize, theirs: usize) -> Option<Target> {
        let room = cx.room;
        let m = &room.map;
        if m.gravity != 0.0 {
            return None;
        }
        let (pos, _) = pos_vel(room, me);
        let team = room.players[me].team;
        let fl = room.players[me].body.as_ref().map_or(0, |b| b.floor);
        let th = &m.features[theirs];
        let launches = cx.data.launches(m);
        let mut best: Option<(f64, f64, bool, bool)> = None;
        let mut bs = f64::INFINITY;
        for f in &m.features {
            if f.kind != FeatType::Boost || (f.team != 0 && f.team != team) || room.feat[f.i].s == 0 {
                continue;
            }
            if f.layer.unwrap_or(0) != fl {
                continue;
            }
            let pd = hypot(f.cx - th.cx, f.cy - th.cy);
            if !(1.5..=10.0).contains(&pd) {
                continue;
            }
            let key = (f.cy.floor() * m.w as f64 + f.cx.floor()) as usize;
            let Some((_, l)) = launches.iter().find(|e| e.0 == key) else { continue };
            for dir in 0..9usize {
                if dir == 4 || l.land[dir] < 0 {
                    continue;
                }
                let (dx, dy) = ((dir / 3) as f64 - 1.0, (dir % 3) as f64 - 1.0);
                let ul = hypot(dx, dy);
                let (ux, uy) = (dx / ul, dy / ul);
                let along = (th.cx - f.cx) * ux + (th.cy - f.cy) * uy;
                if along < 1.0 || along > l.len[dir] as f64 {
                    continue;
                }
                let off = ((th.cx - f.cx) * -uy + (th.cy - f.cy) * ux).abs();
                if off > 0.55 {
                    continue;
                }
                let (lx, ly) = (f.cx - ux * 2.5, f.cy - uy * 2.5);
                if solid_at(m, lx, ly) || !ball_fits(m, lx, ly, f.cx, f.cy) {
                    continue;
                }
                let cost = hypot(lx - pos.0, ly - pos.1);
                if cost > 14.0 || cost >= bs {
                    continue;
                }
                bs = cost;
                let behind = (pos.0 - f.cx) * ux + (pos.1 - f.cy) * uy;
                let side = ((pos.0 - f.cx) * -uy + (pos.1 - f.cy) * ux).abs();
                best = Some(if behind < -0.6 && behind > -4.0 && side < 0.45 { (f.cx + ux * 2.0, f.cy + uy * 2.0, false, true) } else { (lx, ly, true, false) });
            }
        }
        best.map(|(x, y, slow, direct)| Self::new_target(cx, x, y, slow, direct))
    }
}
