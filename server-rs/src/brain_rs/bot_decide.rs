//! bot.ts's think and decide (W1): Bot.think (bot.ts:767), decide (861), and the parts decide hands off to its own
//! methods: followPath (1705), hazardPush (1546), mateBerth (1462, with stillMate, throwHitsMate, pushPast,
//! padMateBlocks), carrierBerth (4887), juke2 (5777) and ctUnstick (2242: no contraptions on a played map, so it only
//! keeps its books). Statement for statement, the same order of random draws and lazy caches as the TypeScript; the
//! switches as the game has them (BOT_OFF empty, perfLive PERF_ON, botPerfLive THINKK and EFFORT on, STAGGER off,
//! BOT_THINK_K 4, BOT_FAR_K 6, THINK_CAP 6). One floor, top-down, capture the flag and neutral flag only (world::plays):
//! no mode keys or aims, no egg, no contraptions, no gravity, no test shot; the hazards pack's line, look ahead and reflex
//! (segHazard, trapCircles, hazardDodge: hazards.rs) where a map has one.
#![allow(clippy::too_many_arguments)]

use super::bot::{x3, Bot, Ctx, Job, Role, Skill, Target, Xy};
use super::bot_fns::{ball_fits, features_of, gate_blocks, hole_reach, hyp2, line_clear, line_vel, portal_takes, pu, spikes_near, spikes_on, throw_hits_spike};
use super::arrive::{arrive_keys, ARRIVE};
use super::bot_think::{enemy_within, far_from_action, grab_seen, other_team, rethink_sig, search_spent, see_balls, seen_vel, turn, THINK_CAP};
use super::consts::{KEY_ACTION, KEY_DOWN, KEY_LEFT, KEY_RIGHT, KEY_UP, PHYS, TICK_RATE};
use super::drive::{hazards_near, keys_toward, layer_change_ahead, line_want, mover_of, route_line, safe_keys, sat_top, Mover, SpikeAt, TUNE};
use super::flags::BOT_FLAGS;
use super::jsnum::{self, hypot};
use super::map::{cell_features, cell_layer, cell_x, cell_y, stack_cell, Clearance, Grid, SEARCH_BUDGET};
use super::moves::MOVES;
use super::view::{FeatType, ParsedMap};
use super::bot_route::{gate_spot, mate_coming, PlanIn};
use super::w1_pending as pending;
use super::world::Room;

/// bot.ts LINE_PUSH (linepush): no enemy this near, and the room past a spike's popping edge our way must keep
const LINE_PUSH_NEAR: f64 = 3.5;
const LINE_PUSH_ROOM: f64 = 0.1;

/// bot.ts:162 LOOK_TICKS
const LOOK_TICKS: f64 = 24.0;
/// botPerfLive.ts BOT_THINK_K (TB_BOT_THINK_K unset), BOT_FAR_K
const BOT_THINK_K: i64 = 4;
const BOT_FAR_K: i64 = 6;
/// bot.ts:178 PU_YIELD.chase
const PU_YIELD_CHASE: f64 = 8.0;
/// bot.ts:93 JUKE_BTN, :95 JUKE_GATE_R
const JUKE_BTN: f64 = 14.0;
const JUKE_GATE_R: f64 = PHYS.ball_radius + 0.72;
const TICK: f64 = TICK_RATE as f64;

/// bot.ts:48 armedFc: a carrier holding a bomb that goes off on the tag that would pop it
fn armed_fc(room: &Room, me: usize, t: i64) -> bool {
    let p = &room.players[me];
    p.carrying >= 0 && (p.pu[pu::BLAST] > t || p.pu[pu::FREEZE] > t || p.pu[pu::SHOCK] > t)
}
fn mode_of(room: &Room) -> &str {
    room.map.def["mode"].as_str().unwrap_or("ctf")
}
/// spikesNear's list as botDrive.ts hazardsNear takes it
fn spike_ats(m: &ParsedMap, list: &[usize]) -> Vec<SpikeAt> {
    list.iter().map(|&i| (m.features[i].cx, m.features[i].cy, m.features[i].hole)).collect()
}
/// `x || 1`
#[inline]
fn or1(x: f64) -> f64 {
    if x == 0.0 || x.is_nan() {
        1.0
    } else {
        x
    }
}


/* ---------- BR_TRACE=<tick>[-<tick>][:<id>]: the step lines tools/brain-trace-tsrc.sh's twin prints ---------- */
struct TraceSpec {
    a: i64,
    z: i64,
    id: Option<u8>,
}
fn trace_spec() -> Option<&'static TraceSpec> {
    static SPEC: std::sync::OnceLock<Option<TraceSpec>> = std::sync::OnceLock::new();
    SPEC.get_or_init(|| {
        let v = std::env::var("BR_TRACE").ok()?;
        let (ticks, id) = match v.split_once(':') {
            Some((t, i)) => (t.to_string(), Some(i.parse().ok()?)),
            None => (v.clone(), None),
        };
        let (a, z) = match ticks.split_once('-') {
            Some((a, z)) => (a.parse().ok()?, z.parse().ok()?),
            None => {
                let a = ticks.parse().ok()?;
                (a, a)
            }
        };
        Some(TraceSpec { a, z, id })
    })
    .as_ref()
}
fn tracing(t: i64, id: u8) -> bool {
    trace_spec().is_some_and(|s| t >= s.a && t <= s.z && s.id.map_or(true, |i| i == id))
}
/// a number as the twin prints it (an integer plainly, else 17 digits)
pub fn tf(x: f64) -> String {
    if x == 0.0 && x.is_sign_negative() {
        "-0".into()
    } else if x.is_nan() {
        "NaN".into()
    } else if x.is_infinite() {
        if x > 0.0 { "inf".into() } else { "-inf".into() }
    } else if x.fract() == 0.0 && x.abs() < 1e15 {
        format!("{}", x as i64)
    } else {
        format!("{:.16e}", x)
    }
}
fn tb(b: bool) -> String {
    if b { "1".into() } else { "0".into() }
}
fn tt(t: Option<&Target>) -> String {
    t.map_or("null".into(), |t| format!("{},{},{},{}", tf(t.x), tf(t.y), tb(t.slow), tb(t.direct)))
}
fn to(x: Option<f64>) -> String {
    x.map_or("null".into(), tf)
}
macro_rules! tr {
    ($t:expr, $id:expr, $tag:expr $(, $v:expr)*) => {
        if tracing($t, $id) {
            let v: Vec<String> = vec![$($v),*];
            println!("TR {} {} {} {}", $t, $id, $tag, v.join(" "));
        }
    };
}

/// followPath's answer (bot.ts followOut)
pub struct FollowOut {
    pub aim_x: f64,
    pub aim_y: f64,
    pub line_slow: bool,
    pub line_cell: i64,
    /// padline: the pad or bomb's middle and the way (cx, cy, ux, uy)
    pub line_in: Option<(f64, f64, f64, f64)>,
}

impl Bot {
    /// bot.ts:767 think: the keys this bot presses this tick (decide, then Space and the aim from botPowers.ts, a hop
    /// (botHop.ts), Boost (botBoost.ts) and a kick (botKick.ts: Rally's and Hockey's, never a flag game's)). The books of
    /// what a think cost (botCost.ts) are left out: they only matter with MOVES.budget, which is off.
    pub fn think(&mut self, cx: &mut Ctx, me: usize) -> u32 {
        if !pending::READY {
            return 0;
        }
        // (every tick, before anything: who's at rest, for mateBerth)
        see_balls(cx.books, cx.room);
        let d = self.decide(cx, me);
        let sk = *self.skill(cx.room);
        let k = self.power_keys_of(cx, me, &sk, d);
        // (a mode whose bots press Jump and Boost themselves: hopKeys and boostKeys leave them, s2.rs)
        if super::s2::bot_hops(cx.room) {
            return super::s2::kick_keys(cx, me, k) as u32;
        }
        let k = super::hop::hop_keys(cx, me, k, sk.tactics as f64);
        // (the meter: empty as the fields block says (fields.rs), else the copy's full start: boost_keys reads only m <= 0)
        let meter = if cx.room.fields.boost_empty(cx.room.players[me].id) { 0.0 } else { BOOST_START };
        let k = super::boost::boost_keys(cx.room, me, k, sk.tactics as f64, meter);
        // (and a kick of the big ball: botKick.ts kickKeys, Hockey's in a mini-game, s2.rs)
        super::s2::kick_keys(cx, me, k) as u32
    }

    /// botPowers.ts powerKeys with this bot's state and the team's jobs as the TypeScript reads them
    fn power_keys_of(&mut self, cx: &mut Ctx, me: usize, sk: &Skill, keys: i64) -> i64 {
        let room = cx.room;
        // (the mode steered this tick, Space included: Dungeon's bots climbing out of the lava, botSpace)
        if self.mode_steered && room.players[me].alive && room.players[me].body.is_some() && super::s2_m3::bot_space(&cx.books.s2.m3, room.players[me].id) {
            return keys;
        }
        let jobs: Vec<Option<(Job, i32)>> = room
            .players
            .iter()
            .enumerate()
            .map(|(i, p)| if i == me { self.job.map(|j| (j.job, j.slot)) } else { cx.bot_of(p.id).and_then(|b| b.job.map(|j| (j.job, j.slot))) })
            .collect();
        let job = self.job.map(|j| j.job);
        let mut st = std::mem::take(&mut self.pw4);
        let k = pending::power_keys(cx, &mut st, me, sk.tactics, job, &|i| jobs.get(i).copied().flatten(), keys as u32);
        self.pw4 = st;
        k as i64
    }

    /// bot.ts:861 decide
    pub fn decide(&mut self, cx: &mut Ctx, me: usize) -> i64 {
        let room: &Room = cx.room;
        let mp = &room.players[me];
        let Some(mb) = mp.body.as_ref().filter(|_| mp.alive) else { return 0 };
        super::seen::place_see(cx);
        grab_seen(cx.books, room, None, 0);
        // (the new modes may steer their bots outright: room.mode?.botKeys, scope 2's s2.rs)
        let mode_keys = super::s2::mode_keys(self, cx, me);
        self.mode_steered = mode_keys.is_some();
        if let Some(k) = mode_keys {
            self.keys = k as u32;
            return k;
        }
        if mb.pw.frozen > 0.0 {
            self.keys = 0;
            return 0;
        }
        let t = room.tick;
        let mode = mode_of(room);
        let nf = mode == "nf";
        let ctf = mode == "ctf";
        if BOT_FLAGS.intercept && (nf || (ctf && BOT_FLAGS.interceptctf)) {
            super::intercept::record_seen(cx);
        }
        if t < self.next_think && !(self.stretched && self.rethink(room, me)) {
            return self.keys as i64;
        }
        // (PERF_ON: the room's full thinks a tick are capped)
        if !turn(&mut cx.books.thinks, t, self.think_late, THINK_CAP) {
            self.think_late = true;
            return self.keys as i64;
        }
        self.think_late = false;
        tr!(t, mp.id, "full", tf(self.next_think as f64));
        self.thought_at = t;
        let sk: Skill = *self.skill(room);
        let m: &ParsedMap = &room.map;
        let far = sk.tactics >= 2 && far_from_action(room, me);
        let think_k = sk.tactics >= 2 && m.gravity == 0.0;
        let k0 = if far { BOT_FAR_K } else if think_k { BOT_THINK_K } else { 0 };
        let (lo, hi) = if k0 != 0 { (k0, k0) } else { (sk.think[0], sk.think[1]) };
        let r0 = (cx.rng.random() * (hi - lo + 1) as f64).floor() as i64;
        self.next_think = t + lo + r0;
        self.stretched = far || think_k;
        if self.stretched {
            self.seen = rethink_sig(room, me);
        }
        self.kiss = false;
        self.sack = false;
        self.no_grab = None;
        let g = cx.data.grid(m);
        // Multi-layer maps: routes run on the stacked grid, cells there by layer; what's near us (spikes, gates, pads,
        // enemies to dodge) is what's on our own layer (one layer: the plain map and layer 0)
        let fl = mb.floor as i64;
        let lv: &ParsedMap = m.layer_view(fl);
        let spikes_here_c = spikes_on(m, &g, fl);
        let spikes_here: &[usize] = &spikes_here_c;
        let pos = (mb.x, mb.y);
        let vel = (mb.vx, mb.vy);
        if sk.noise != 0.0 && t >= self.noise_at {
            let a = cx.rng.random() * std::f64::consts::PI * 2.0;
            let r = cx.rng.random();
            self.noise_x = jsnum::cos(a) * r;
            self.noise_y = jsnum::sin(a) * r;
            self.noise_at = t + 30 + (cx.rng.random() * 30.0).floor() as i64;
        }

        let smart = sk.tactics >= 2 && (ctf || nf);
        if smart {
            let job = pending::team_job(cx, me, &|b| b.level.is_some_and(|l| super::bot::skill_of(l).tactics >= 2), sk.react, x3(&sk));
            self.role = if matches!(job.job, Job::Defend | Job::Chase | Job::Anti) { Role::Defense } else { Role::Offense };
            self.job = Some(job);
        } else {
            self.job = None;
            let (mut first, mut n_mates) = (None, 0);
            for p in &room.players {
                if p.team == mp.team && p.is_bot() {
                    n_mates += 1;
                    if first.is_none() {
                        first = Some(p.id);
                    }
                }
            }
            self.role = if n_mates >= 2 && first == Some(mp.id) { Role::Defense } else { Role::Offense };
        }
        if self.level == super::world::Level::Trainee {
            self.role = Role::Defense;
        }
        tr!(t, mp.id, "job", self.job.map_or("null".into(), |j| super::team::job_name(j.job).to_string()), self.job.map_or("null".into(), |j| j.slot.to_string()), (if self.role == Role::Defense { "defense" } else { "offense" }).to_string(), tf(self.next_think as f64), tf(self.noise_x), tf(self.noise_y));

        self.action = sk.tactics >= 1 && (self.rolling_bomb(cx, me, &sk) || self.power_action(cx, me));
        tr!(t, mp.id, "act", tb(self.action));
        // (or say where to go: room.mode?.botTarget, scope 2's s2.rs; None undefined, Some(None) null: hold still)
        let mode_aim = super::s2::mode_aim(self, cx, me);
        let no_mode = mode_aim.is_none();
        let mut aim: Option<Target> = mode_aim.flatten();
        if no_mode && self.shot.is_some_and(|s| s.fly >= 0) {
            aim = self.shot_step(cx, me);
        }
        if no_mode && aim.is_none() && sk.tactics >= 2 {
            aim = self.gate_tap(cx, me, &sk);
        }
        if no_mode && aim.is_none() && sk.tactics >= 1 {
            aim = self.hunt(cx, me, &sk);
        }
        if no_mode && aim.is_none() {
            aim = if !smart {
                self.pick_target(cx, me, &sk)
            } else if nf {
                self.nf_target(cx, me, &sk)
            } else {
                self.smart_target(cx, me, &sk)
            };
        }
        let giving = (smart || (sk.tactics >= 1 && (ctf || nf))) && aim.is_some() && (ctf || (nf && BOT_FLAGS.nfgiveway));
        let aim0 = match aim {
            // (bots-bombskill: else a blast that throws us where we go, bomb_skill.rs)
            Some(a) if sk.tactics >= 1 && no_mode => Some(self.bomb_play(cx, me, &a).or_else(|| if super::flags::bb(super::flags::BB_SKILL) { self.bomb_skill(cx, me, &a) } else { None }).unwrap_or(a)),
            _ => aim,
        };
        let aim_h = match aim0 {
            Some(a) if sk.tactics >= 1 && BOT_FLAGS.puhunt && no_mode => Some(self.pu_hunt(cx, me, &sk).unwrap_or(a)),
            _ => aim0,
        };
        let aim1 = match aim_h {
            Some(a) if sk.tactics >= 1 && BOT_FLAGS.puway && no_mode => Some(self.pu_way(cx, me, &a).unwrap_or(a)),
            _ => aim_h,
        };
        let aim_py = match aim1 {
            Some(a) if BOT_FLAGS.puyield && no_mode && mp.carrying < 0 && (ctf || nf) && !self.enemy_carrier_near(cx, me, PU_YIELD_CHASE) => Some(self.orb_lane_clear(cx, me).unwrap_or(a)),
            _ => aim1,
        };
        let given = match aim_py {
            Some(a) if giving => Some(self.give_way(cx, me, &a)),
            _ => aim_py,
        };
        let job_now = self.job.map(|j| j.job);
        let mut st = std::mem::take(&mut self.pw4);
        let hinted = pending::power_target(cx, &mut st, me, sk.tactics, job_now, given);
        self.pw4 = st;
        let pt = hinted.or(given);
        let target0 = match pt {
            None => None,
            Some(tg) => match super::orbwait::orb_wait(room, me, Some((tg.x, tg.y))) {
                None => Some(tg),
                Some((x, y, slow, direct)) => Some(Target { x, y, slow, direct: direct.unwrap_or(tg.direct), uid: cx.books.uid(), ..tg }),
            },
        };
        let target = match target0 {
            Some(t0) if BOT_FLAGS.gatespot && smart && x3(&sk) && mp.carrying < 0 && !room.gate_buttons.is_empty() && no_mode => Some(gate_spot(cx, me, t0)),
            _ => target0,
        };
        // (bots-unstick: a bot still too long with no reason to takes a real move, unstick.rs; switches off by default)
        let target = if m.gravity == 0.0 && no_mode && (ctf || nf) { super::unstick::apply(self, cx, me, &sk, target) } else { target };
        tr!(t, mp.id, "aim", tt(aim.as_ref()), tt(aim0.as_ref()), tt(aim_h.as_ref()), tt(aim1.as_ref()), tt(aim_py.as_ref()), tt(target0.as_ref()), tt(target.as_ref()));
        // gatesack (Elite and Expert, sack.rs): a pop in a deadly gate worth it, straight at the spot
        if BOT_FLAGS.gatesack && smart && no_mode && m.gravity == 0.0 && g.s == 0 {
            if let Some(sg) = super::sack::sack_goal(cx, me, sk.tactics, nf) {
                let mvr = mover_of(room, me, 0);
                let (ex, ey) = (sg.x - pos.0, sg.y - pos.1);
                let ed = hypot(ex, ey).max(1e-6);
                let top = sat_top(&mvr);
                tr!(t, mp.id, "sack", tf(sg.x), tf(sg.y));
                self.path.clear();
                self.repath = 0;
                self.next_think = t + 1;
                let k = keys_toward(vel.0, vel.1, ex / ed * mvr.max, ey / ed * mvr.max, 0.3, top) | if self.action { KEY_ACTION } else { 0 };
                self.keys = k as u32;
                return k;
            }
        }
        // intercept (Elite and Expert): a carrier coming fast that we can meet within the second
        let shot_flying = self.shot.is_some_and(|s| s.fly >= 0);
        let job_is = |j: Job| self.job.is_some_and(|a| a.job == j);
        if BOT_FLAGS.intercept && smart && (nf || BOT_FLAGS.interceptctf) && mp.carrying < 0 && no_mode && !shot_flying && !job_is(Job::Button) && !job_is(Job::Regrab) {
            if let Some(ic) = super::intercept::intercept_for(cx, me, sk.tactics >= 3, nf) {
                self.ic_at = t;
                tr!(t, mp.id, "ic", tf(ic.keys as f64));
                let c0 = cx.data.clearance(m);
                let mut keys = ic.keys;
                if let Some(c0) = c0.as_deref() {
                    let (p0, v0) = (pos, vel);
                    let want = (
                        (if keys & KEY_RIGHT != 0 { 1.0 } else if keys & KEY_LEFT != 0 { -1.0 } else { 0.0 }) * room.phys.max_speed,
                        (if keys & KEY_DOWN != 0 { 1.0 } else if keys & KEY_UP != 0 { -1.0 } else { 0.0 }) * room.phys.max_speed,
                    );
                    let mut near = Vec::new();
                    spikes_near(m, &spikes_on(m, &g, 0), p0.0, p0.1, 7.0, &mut near);
                    let mut hz = Vec::new();
                    hazards_near(room, me, m, 0, p0.0, p0.1, &spike_ats(m, &near), false, None, &mut hz);
                    keys = safe_keys(c0, &mover_of(room, me, 0), p0.0, p0.1, v0.0, v0.1, keys, sk.think[1] as f64, LOOK_TICKS, None, 0.0, want, &hz, sk.thresh, true);
                }
                let k = keys | if self.action { KEY_ACTION } else { 0 };
                self.keys = k as u32;
                return k;
            }
        }
        let Some(target) = target else {
            let k = if self.action { KEY_ACTION } else { 0 };
            self.keys = k as u32;
            return k;
        };
        // (clearcap: is our way to the cap clear of every enemy's reach?)
        if BOT_FLAGS.clearcap {
            self.clear_cap(cx, me, &sk);
        }
        // (botMoves.ts capgo, Elite and Expert carrying)
        if MOVES.capgo && sk.tactics >= 2 && mp.carrying >= 0 && (ctf || (nf && BOT_FLAGS.clearcap)) && m.gravity == 0.0 && no_mode {
            let cg = if nf { self.cap_go_nf(cx, me, &sk) } else { self.cap_go(cx, me, &sk) };
            tr!(t, mp.id, "capgo", tf(cg as f64));
            if cg >= 0 {
                self.next_think = t + 2;
                let k = cg | if self.action { KEY_ACTION } else { 0 };
                self.keys = k as u32;
                return k;
            }
        }
        // a pad shot's lineup or flight (shotStep): its own keys
        if self.shot_at == t && self.shot_target.is_some_and(|s| s.uid == target.uid) && self.shot_keys >= 0 {
            if self.shot.is_some_and(|s| s.fly < 0) {
                self.next_think = t + 1;
            }
            let k = self.shot_keys | if self.action { KEY_ACTION } else { 0 };
            self.keys = k as u32;
            return k;
        }
        // (a gravity map: plan over the tiles a ball can stand on and steer along it, G1's s2_grav.rs)
        if m.gravity != 0.0 {
            let k = self.gravity_steer(cx, me, &target) | if self.action { KEY_ACTION } else { 0 };
            self.keys = k as u32;
            return k;
        }

        let (mx, my) = (pos.0.floor() as i64, pos.1.floor() as i64);
        let tx = jsnum::max(0.0, jsnum::min((m.w - 1) as f64, target.x.floor())) as i64;
        let ty = jsnum::max(0.0, jsnum::min((m.h - 1) as f64, target.y.floor())) as i64;
        let tl = if g.s != 0 { super::bot_route::target_layer(room, me, &target, fl) } else { 0 };
        let tk = stack_cell(&g, tl, tx, ty);
        // Standing on the button that opens the enemy gate as our opener: take the job of holding it
        if !smart && self.hold_btn.is_none() && mp.carrying < 0 && self.is_opener_cx(cx, me) {
            let ot = other_team(mp.team);
            let btn = lv.by_cell.get((my * m.w as i64 + mx) as usize).into_iter().flatten().map(|&i| &m.features[i]).find(|f| {
                f.kind == FeatType::Button && f.targets.as_ref().is_some_and(|ts| ts.iter().any(|&ti| m.features[ti].kind == FeatType::Gate && m.features[ti].team == ot))
            });
            if let Some(btn) = btn {
                self.hold_btn = Some(btn.i);
                self.hold_until = t + 20 * 60;
            }
        }
        // Holding a button: stay on it while our carrier is near its gates or a teammate is coming through
        if let Some(bi) = self.hold_btn {
            let btn = &m.features[bi];
            let ot = other_team(mp.team);
            let enemy_flag = m.flags.iter().map(|&i| &m.features[i]).find(|f| f.team == ot);
            let carrier_id = enemy_flag.and_then(|f| room.carrier_of(f.i));
            let carrier = carrier_id.filter(|&id| id != 0).and_then(|id| room.player(id));
            let carrier_near = carrier.and_then(|c| c.body.as_ref()).is_some_and(|cb| btn.targets.as_deref().unwrap_or(&[]).iter().any(|&gi| hyp2(cb.x - m.features[gi].cx, cb.y - m.features[gi].cy) < 7.0));
            let on_it = hyp2(pos.0 - btn.cx, pos.1 - btn.cy) < 2.5;
            let why = carrier_near || mate_coming(room, me, btn, 10.0);
            if on_it && t < self.hold_until && why {
                self.wait_at = Some(Xy { x: btn.cx, y: btn.cy });
                self.path.clear();
                self.repath = 0;
            } else {
                self.hold_btn = None;
            }
        }
        let here0 = stack_cell(&g, fl, mx, my);
        // thrown off the route: plan again from here
        if !self.path.is_empty() && !self.path.contains(&(here0 as i32)) {
            let k0 = self.path[0] as i64;
            if jsnum::max((cell_x(&g, k0) - mx).abs() as f64, (cell_y(&g, k0) - my).abs() as f64) > 2.0 || cell_layer(&g, k0) != fl {
                self.repath = 0;
            }
        }
        let plan_due = self.hold_btn.is_none() && (t >= self.repath || tk != self.path_target as i64);
        let plan_now = plan_due && search_spent(cx.books, cx.data, t) < (if self.path_wait { 2.0 } else { 1.0 }) * SEARCH_BUDGET;
        self.path_wait = plan_due && !plan_now;
        if plan_now {
            let pi = PlanIn { tactics: sk.tactics as f64, dodge: sk.dodge, pos, vel, target: &target, mx, my, tx, ty, tk, tl, here0 };
            self.plan_route(cx, me, t, &pi);
        }
        tr!(t, mp.id, "plan", tb(plan_due), tb(plan_now), self.path.len().to_string(), self.path.iter().take(4).map(|k| k.to_string()).collect::<Vec<_>>().join(","), tf(self.repath as f64), tf(self.path_target as f64), self.wait_at.map_or("null".into(), |w| format!("{},{},0,0", tf(w.x), tf(w.y))));
        let here = here0 as i32;
        let at = self.path.iter().position(|&k| k == here);
        match at {
            Some(a) if a > 0 => {
                self.path.drain(0..a);
            }
            None if sk.tactics >= 2 => {
                let mut j: i64 = -1;
                let n = jsnum::min(10.0, self.path.len() as f64 - 1.0);
                let mut i = 0usize;
                while (i as f64) < n {
                    let k = self.path[i] as i64;
                    if cell_layer(&g, k) == fl && jsnum::max((cell_x(&g, k) - mx).abs() as f64, (cell_y(&g, k) - my).abs() as f64) <= 1.0 {
                        j = i as i64;
                    }
                    i += 1;
                }
                if j > 0 {
                    self.path.drain(0..j as usize);
                }
            }
            _ => {}
        }
        while self.path.len() > 1 && self.path[0] == here {
            self.path.remove(0);
        }

        let (mut aim_x, mut aim_y) = (self.wait_at.map_or(target.x, |w| w.x), self.wait_at.map_or(target.y, |w| w.y));
        let (mut line_slow, mut line_cell) = (false, -1i64);
        let mut line_in: Option<(f64, f64, f64, f64)> = None;
        if self.path.len() > 1 {
            let fp = self.follow_path(cx, me, t, &sk, &g, fl, pos, vel, mx, my, here as i64);
            aim_x = fp.aim_x;
            aim_y = fp.aim_y;
            line_slow = fp.line_slow;
            line_cell = fp.line_cell;
            line_in = fp.line_in;
        }
        if target.direct && self.wait_at.is_none() {
            aim_x = target.x;
            aim_y = target.y;
        }
        // Elite and Expert drive a racing line along the route (botDrive.ts)
        let drive = m.gravity == 0.0 && !layer_change_ahead(&g, &self.path, fl, 5) && sk.tactics >= 2;
        let clr: Option<std::rc::Rc<Clearance>> = if drive { cx.data.clearance_l(m, fl) } else { None };
        let mv: Option<Mover> = if clr.is_some() { Some(mover_of(room, me, fl)) } else { None };
        // (spikegap is off: the line is drawn on the plain clearance)
        let mut want: Option<(f64, f64)> = None;
        self.drive.line = None;
        if let (Some(c), Some(mvr)) = (clr.as_deref(), mv.as_ref()) {
            if line_cell < 0 && !line_slow && !(target.direct && self.wait_at.is_none()) {
                let goal = self.wait_at.map_or((target.x, target.y), |w| (w.x, w.y));
                let end_v = if self.wait_at.is_some() || target.slow { 0.5 } else { f64::INFINITY };
                let team = mp.team;
                let hz = cx.data.hz.clone();
                let ok = |ax: f64, ay: f64, bx: f64, by: f64| line_clear(room, team, ax, ay, bx, by, lv, None) && !hz.as_deref().is_some_and(|z| super::hazards::seg_hazard(z, fl, team, ax, ay, bx, by, t as f64, &room.feat));
                let line = route_line(&mut self.drive, &g, &self.path, fl, c, super::bot::ClearOf::Plain(fl as u8), mvr, pos.0, pos.1, Some(goal), end_v, PHYS.ball_radius + TUNE.margin, &ok, false, vel.0, vel.1, None);
                if let Some(line) = line.filter(|l| l.x.len() > 1) {
                    let (wx, wy, sg) = line_want(&line, c, mvr, pos.0, pos.1, vel.0, vel.1, 0.0);
                    self.drive.want.x = wx;
                    self.drive.want.y = wy;
                    if !sg.is_nan() {
                        self.drive.want.seg = sg;
                    }
                    want = Some((wx, wy));
                    self.drive.line = Some(line);
                }
            }
        }
        tr!(t, mp.id, "follow", tf(aim_x), tf(aim_y), tb(line_slow), tf(line_cell as f64), to(want.map(|w| w.0)), to(want.map(|w| w.1)));
        let (mut dx, mut dy) = (aim_x - pos.0, aim_y - pos.1);
        let d = or1(hyp2(dx, dy));
        dx /= d;
        dy /= d;
        if let Some(w) = want {
            let wl = hyp2(w.0, w.1);
            if wl > 1e-3 {
                dx = w.0 / wl;
                dy = w.1 / wl;
            }
        }
        let (dx0, dy0) = (dx, dy);
        tr!(t, mp.id, "dx0", tf(dx), tf(dy));
        let v2 = vel.0 * vel.0 + vel.1 * vel.1;
        // (spikegap off: never on a gap's line)
        let on_line = false;
        let holding = self.holding(room, me);
        // (not in the mini-games, where everyone is on one side and the way is exact: bot.ts 1128, 1134)
        let mini = mode == "mini";
        if m.gravity == 0.0 && !holding && !mini {
            let mb2 = self.mate_berth(cx, me, pos, vel, dx, dy, t);
            dx = mb2.0;
            dy = mb2.1;
            tr!(t, mp.id, "mate", tf(dx), tf(dy));
        }
        if m.gravity == 0.0 && !holding && !mini {
            let cb = self.carrier_berth(cx, me, fl as u8, pos, dx, dy);
            dx = cb.0;
            dy = cb.1;
            tr!(t, mp.id, "carrier", tf(dx), tf(dy));
        }
        let mut hazard_near;
        {
            // (botMoves.ts linepush: on the racing line with no enemy near, a spike only pushes when our way really clips it)
            let tight = MOVES.linepush && want.is_some() && sk.tactics >= 2 && !enemy_within(room, me, pos.0, pos.1, LINE_PUSH_NEAR);
            let hp = self.hazard_push(cx, me, &sk, &g, fl, spikes_here, pos, vel, mx, my, v2, on_line, line_cell, &target, dx, dy, tight);
            dx = hp.0;
            dy = hp.1;
            hazard_near = hp.2;
            tr!(t, mp.id, "push", tf(dx), tf(dy), tb(hazard_near));
        }
        // Body-blocked: pressing toward the goal but barely moving: slide off to one side for a moment
        let speed_now = hyp2(vel.0, vel.1);
        if speed_now < 1.2 && d > 1.2 {
            self.blocked += 3.0;
        } else {
            self.blocked = jsnum::max(0.0, self.blocked - 2.0);
        }
        if self.blocked > 40.0 {
            self.sidestep = (t + 45) as f64;
            self.side_sign = -self.side_sign;
            self.blocked = 0.0;
        }
        if (t as f64) < self.sidestep {
            let (px, py) = (-dy * self.side_sign, dx * self.side_sign);
            dx = dx * 0.4 + px;
            dy = dy * 0.4 + py;
        }
        // Carriers juke
        let carrier = room.holds(mp);
        let fear_hunter = sk.tactics >= 1 && !(mp.pu[pu::HUNTER] > t);
        let (mut juked, mut juke_k) = (false, -1i64);
        if carrier && mp.carrying >= 0 && sk.juke != 0 && m.gravity == 0.0 && !self.kiss && !self.clear && !(MOVES.armed && sk.tactics >= 3 && armed_fc(room, me, t)) {
            let dl0 = or1(hyp2(dx, dy));
            // (spikegap off: no make; commitjuke off: never jukeFar)
            let jx = match (clr.as_deref(), mv.as_ref()) {
                (Some(c), Some(mvr)) if MOVES.juke && sk.tactics >= 3 => self.juke2(cx, me, c, mvr, fl, dx / dl0, dy / dl0),
                _ => None,
            };
            if let Some(jk) = jx {
                self.juke_at = t;
                juke_k = jk;
                dx = (if jk & KEY_RIGHT != 0 { 1.0 } else { 0.0 }) - (if jk & KEY_LEFT != 0 { 1.0 } else { 0.0 });
                dy = (if jk & KEY_DOWN != 0 { 1.0 } else { 0.0 }) - (if jk & KEY_UP != 0 { 1.0 } else { 0.0 });
                juked = true;
            }
            let j = if jx.is_some() { None } else { self.juke_dir(cx, me, dx / dl0, dy / dl0, sk.juke, sk.juke_steps + if nf && x3(&sk) { 1 } else { 0 }, None, None) };
            if let Some(j) = j {
                dx = j.0;
                dy = j.1;
                juked = true;
            }
        }
        if carrier || fear_hunter {
            for (oi, o) in room.players.iter().enumerate() {
                let Some(ob) = o.body.as_ref() else { continue };
                if o.team == mp.team || !o.alive || ob.floor as i64 != fl {
                    continue;
                }
                let hunter = fear_hunter && o.pu[pu::HUNTER] > t && !(o.carrying >= 0 && !carrier);
                if !carrier && !hunter {
                    continue;
                }
                if (juked || self.kiss || self.clear) && !hunter {
                    continue;
                }
                let ov = super::seen::place_vel(cx, oi);
                let (ex, ey) = (pos.0 - (ob.x + ov.0 * 0.25), pos.1 - (ob.y + ov.1 * 0.25));
                let ed = hyp2(ex, ey);
                let r = if hunter { 5.0 } else { 4.0 };
                if ed < r && ed > 0.01 {
                    let w = ((r - ed) / r) * (if hunter { 3.2 } else { 2.2 }) * jsnum::max(sk.dodge, if hunter { 1.0 } else { 0.0 });
                    dx += (ex / ed) * w;
                    dy += (ey / ed) * w;
                }
            }
        }
        tr!(t, mp.id, "juke", tf(dx), tf(dy), tb(juked), tf(juke_k as f64));
        // Duel: keep off their flag stand while grabbing it would only make a standoff
        if let Some(ng) = self.no_grab {
            let f = &m.features[ng];
            let (gx, gy) = (pos.0 - f.cx, pos.1 - f.cy);
            let gd = hyp2(gx, gy);
            if gd < 1.9 && gd > 0.01 {
                hazard_near = true;
                dx += (gx / gd) * (1.9 - gd) * 2.5;
                dy += (gy / gd) * (1.9 - gd) * 2.5;
            }
        }
        // Closed gates pop on touch: keep clear of them like spikes
        let mut gate_berth = 1.8;
        if sk.tactics >= 2 {
            for o in &room.players {
                let Some(q) = o.body.as_ref() else { continue };
                if o.team == mp.team || !o.alive {
                    continue;
                }
                if (q.x - pos.0).abs() < 2.2 && (q.y - pos.1).abs() < 2.2 {
                    gate_berth = 2.5;
                    break;
                }
            }
        }
        for cy in (my - 2)..=(my + 2) {
            for cx2 in (mx - 2)..=(mx + 2) {
                if cx2 < 0 || cy < 0 || cx2 >= m.w as i64 || cy >= m.h as i64 {
                    continue;
                }
                for &i in &lv.by_cell[(cy * m.w as i64 + cx2) as usize] {
                    let f = &m.features[i];
                    if f.kind != FeatType::Gate || !gate_blocks(room.feat[i].s, mp.team) {
                        continue;
                    }
                    let (gx, gy) = (pos.0 - f.cx, pos.1 - f.cy);
                    let gd = hyp2(gx, gy);
                    if gd < 3.0 {
                        hazard_near = true;
                    }
                    if gd < gate_berth && gd > 0.01 {
                        dx += (gx / gd) * (gate_berth - gd) * 2.0;
                        dy += (gy / gd) * (gate_berth - gd) * 2.0;
                    }
                }
            }
        }
        tr!(t, mp.id, "gates", tf(dx), tf(dy), tb(hazard_near), tf(gate_berth));
        let dl = or1(hyp2(dx, dy));
        let goal = self.wait_at.map_or((target.x, target.y), |w| (w.x, w.y));
        let dist = if line_slow { hyp2(aim_x - pos.0, aim_y - pos.1) } else { hyp2(goal.0 - pos.0, goal.1 - pos.1) };
        let slow = if self.wait_at.is_some() || line_slow { true } else { target.slow };
        let maxs = room.phys.max_speed;
        let speed = if slow && dist < 0.3 { 0.0 } else { maxs * if slow && dist < 2.0 { jsnum::min(1.0, dist / 2.0) } else { 1.0 } };
        let (ux, uy) = (dx / dl, dy / dl);
        let mut full = speed >= maxs * 0.99 && !hazard_near;
        let (mut wx, mut wy);
        let on_want = want.is_some() && dx == dx0 && dy == dy0;
        if let (true, Some(w)) = (on_want, want) {
            let wl = hyp2(w.0, w.1);
            let k = if speed < maxs && wl > speed { speed / wl } else { 1.0 };
            wx = w.0 * k;
            wy = w.1 * k;
            full = false;
        } else {
            let sp = match want {
                Some(w) => jsnum::min(speed, hyp2(w.0, w.1)),
                None => speed,
            };
            if sp < speed {
                full = false;
            }
            let axis = |u: f64| if full && u.abs() > 0.38 { jsnum::sign(u) * sp } else { u * sp };
            wx = axis(ux);
            wy = axis(uy);
        }
        let (mut ex, mut ey) = (wx - vel.0, wy - vel.1);
        self.steer.ux = ux;
        self.steer.uy = uy;
        self.steer.wx = wx;
        self.steer.wy = wy;
        self.steer.t = t;
        self.steer.look = 0.0;
        self.steer.why = if speed < maxs * 0.95 { 1 } else if on_want { 2 } else { 3 };
        let mut th = sk.thresh;
        // lined up on a pad or bomb whose throw runs into a still teammate: brake short of it until they move
        if let Some(li) = line_in.filter(|_| !holding && t >= self.mate_off_until) {
            if self.throw_hits_mate(cx, me, fl as u8, li.0, li.1, li.2, li.3) {
                if self.pad_hold_since < 0 {
                    self.pad_hold_since = t;
                }
                if t - self.pad_hold_since > TICK_RATE {
                    self.push_past(self.pad_mate, t);
                } else {
                    self.steer.why = 4;
                    line_in = None;
                    wx = 0.0;
                    wy = 0.0;
                    ex = -vel.0;
                    ey = -vel.1;
                }
            } else {
                self.pad_hold_since = -1;
            }
        } else {
            self.pad_hold_since = -1;
        }
        if let Some(li) = line_in {
            self.steer.why = 5;
            let lv2 = line_vel(pos.0 - li.0, pos.1 - li.1, vel.0, vel.1, li.2, li.3, maxs);
            ex = lv2.0 - vel.0;
            ey = lv2.1 - vel.1;
            th = 0.12;
        }
        // thrown fast the right way, far from where we're going: keep the speed instead of braking
        if sk.tactics >= 2 && full && !slow && dist > 4.0 && hyp2(vel.0, vel.1) > maxs * 1.2 {
            if jsnum::sign(vel.0) == jsnum::sign(ux) && ux.abs() > 0.2 && ex * vel.0 < 0.0 {
                ex = 0.0;
            }
            if jsnum::sign(vel.1) == jsnum::sign(uy) && uy.abs() > 0.2 && ey * vel.1 < 0.0 {
                ey = 0.0;
            }
        }
        // (commit is off, botFlags.ts)
        let mut keys: i64 = if sk.tactics >= 2 {
            let top = match mv.as_ref() {
                Some(mvr) => sat_top(mvr),
                None => {
                    if MOVES.sat {
                        maxs
                    } else {
                        f64::INFINITY
                    }
                }
            };
            keys_toward(vel.0, vel.1, vel.0 + ex, vel.1 + ey, th, top)
        } else {
            0
        };
        tr!(t, mp.id, "keys", tf(keys as f64), tf(ex), tf(ey), tf(th), tf(wx), tf(wy));
        // arrive (botArrive.ts, Expert): on the last straight run to a spot we roll through, the keys that bring the ball through it
        // (flag games with no gravity and no mode target only: what its ladder measured, batch 12)
        if MOVES.arrive && sk.tactics >= 3 && (ctf || nf) && m.gravity == 0.0 && no_mode && want.is_some() && dx == dx0 && dy == dy0 && !slow && line_in.is_none() && !juked && juke_k < 0 && !hazard_near && dist < ARRIVE.far {
            if let (Some(mvr), Some(l)) = (mv.as_ref(), self.drive.line.as_ref()) {
                if l.x.len() == 2 && l.x[1] == goal.0 && l.y[1] == goal.1 {
                    keys = arrive_keys(pos.0, pos.1, vel.0, vel.1, goal.0, goal.1, mvr.acc * 60.0, mvr.max, (1.0 / mvr.damp - 1.0) * 60.0);
                }
            }
        }
        self.steer.k0 = keys as u32;
        self.steer.juke = if juke_k >= 0 { juke_k as i32 } else { -1 };
        if juke_k >= 0 {
            keys = juke_k;
        }
        if sk.tactics < 2 {
            if ex > th {
                keys |= KEY_RIGHT;
            } else if ex < -th {
                keys |= KEY_LEFT;
            }
            if ey > th {
                keys |= KEY_DOWN;
            } else if ey < -th {
                keys |= KEY_UP;
            }
        }
        // Elite and Expert look ahead (botDrive.ts safeKeys)
        if hyp2(vel.0, vel.1) < 0.4 && hyp2(wx, wy) > 1.0 {
            self.drive.stall += 1.0;
        } else {
            self.drive.stall = jsnum::max(0.0, self.drive.stall - 1.0);
        }
        if self.drive.stall > 24.0 {
            self.drive.free = 24.0;
            self.drive.stall = 0.0;
        }
        if self.drive.free > 0.0 {
            self.drive.free -= 1.0;
        } else if let (true, Some(c), Some(mvr), false) = (drive, clr.as_deref(), mv.as_ref(), self.sack) {
            let mut near = Vec::new();
            spikes_near(m, spikes_here, pos.0, pos.1, 7.0, &mut near);
            let mut list = Vec::new();
            hazards_near(room, me, lv, fl, pos.0, pos.1, &spike_ats(m, &near), line_cell < 0 && !target.direct, Some((&g, &self.path)), &mut list);
            if let Some(z) = cx.data.hz.as_deref() {
                super::hazards::trap_circles(z, fl, mp.team, pos.0, pos.1, t as f64, &room.feat, &mut list);
            }
            // (contraptions' motors where each arm will be over the look ahead: contraptions.ts ctBotHazards, brain-props)
            super::s2_mini_props::ct_bot_hazards(&cx.books.s2.props, t as f64, pos.0, pos.1, PHYS.ball_radius, LOOK_TICKS, fl, &mut list);
            let kl = keys;
            let line = self.drive.line.as_ref().map(|l| (l, c));
            keys = safe_keys(c, mvr, pos.0, pos.1, vel.0, vel.1, keys, sk.think[1] as f64, LOOK_TICKS, line, 0.0, (wx, wy), &list, sk.thresh, juked && BOT_FLAGS.jukelook);
            self.steer.look = if keys != kl { 1.0 } else { 0.0 };
        }
        if fl == 0 {
            keys = self.ct_unstick(room, me, keys, super::s2_mini_props::touching(cx, mp.id));
        }
        // the hazards pack's reflex (botHazards.ts hazardDodge)
        if let Some(z) = cx.data.hz.as_deref() {
            if let Some(dz) = super::hazards::hazard_dodge(z, fl, mp.team, pos.0, pos.1, vel.0, vel.1, t as f64, &room.feat, dx, dy, room.phys.accel, room.phys.max_speed, Some(keys)) {
                keys = super::hazards::keys_for(dz.0, dz.1);
            }
        }
        tr!(t, mp.id, "look", tf(keys as f64));
        // rookies fumble the odd key
        if sk.slip != 0.0 && cx.rng.random() < sk.slip {
            keys = 0;
        }
        tr!(t, mp.id, "end", tf(keys as f64));
        if self.action {
            keys |= KEY_ACTION;
        }
        self.keys = keys as u32;
        keys
    }

    /// bot.ts:2242 ctUnstick: pressing against a prop and going nowhere (`touch`: ctTouching, the props block's touching
    /// list; None on a map without props): step off it sideways for a moment (off glass straight back, for a run-up)
    fn ct_unstick(&mut self, room: &Room, me: usize, keys: i64, touch: Option<(f64, f64, bool)>) -> i64 {
        if room.tick < self.ct_until {
            return self.ct_keys as i64;
        }
        let b = room.players[me].body.as_ref().unwrap();
        let at = if keys != 0 && hypot(b.vx, b.vy) < 0.6 { touch } else { None };
        let Some(at) = at else {
            self.ct_since = -1;
            if room.tick - self.ct_free_at > 300 {
                self.ct_tries = 0.0;
            }
            return keys;
        };
        self.ct_free_at = room.tick;
        if self.ct_since < 0 {
            self.ct_since = room.tick;
        }
        if room.tick - self.ct_since < 75 {
            return keys;
        }
        let (mut ax, mut ay) = (b.x - at.0, b.y - at.1);
        let l0 = hypot(ax, ay);
        let l = if l0 == 0.0 || l0.is_nan() { 1.0 } else { l0 };
        ax /= l;
        ay /= l;
        let side = if at.2 {
            0.0
        } else if room.tick & 64 != 0 {
            1.0
        } else {
            -1.0
        };
        let (dx, dy) = (ax - ay * side, ay + ax * side);
        let kx = if dx > 0.35 {
            KEY_RIGHT
        } else if dx < -0.35 {
            KEY_LEFT
        } else {
            0
        };
        let ky = if dy > 0.35 {
            KEY_DOWN
        } else if dy < -0.35 {
            KEY_UP
        } else {
            0
        };
        self.ct_keys = (kx | ky) as u32;
        self.ct_tries += 1.0;
        self.ct_until = room.tick + if at.2 { 60 } else { 40 * jsnum::min(4.0, self.ct_tries) as i64 };
        self.ct_since = -1;
        self.ct_keys as i64
    }

    /// bot.ts:1402 stillMate: a teammate person's ball at rest (or within the last second) that we'd shove
    fn still_mate(&self, cx: &mut Ctx, me: usize, pi: usize, fl: u8) -> bool {
        let room = cx.room;
        let (m, p) = (&room.players[me], &room.players[pi]);
        if pi == me || p.is_bot() || p.team != m.team || !p.alive || p.spare {
            return false;
        }
        let Some(pb) = p.body.as_ref() else { return false };
        if pb.floor != fl {
            return false;
        }
        let rest = see_balls(cx.books, room).rest_of(p.id).unwrap_or(-1_000_000_000);
        room.tick - rest <= TICK_RATE
    }
    /// bot.ts:1413 throwHitsMate: a pad or bomb about to throw us from (x, y) along (ux, uy) into a still teammate
    fn throw_hits_mate(&mut self, cx: &mut Ctx, me: usize, fl: u8, x: f64, y: f64, ux: f64, uy: f64) -> bool {
        let room = cx.room;
        for pi in 0..room.players.len() {
            if !self.still_mate(cx, me, pi, fl) {
                continue;
            }
            let p = &room.players[pi];
            let q0 = p.body.as_ref().unwrap();
            let pv = seen_vel(see_balls(cx.books, room), p.id);
            let q = (q0.x + pv.0 * 0.2, q0.y + pv.1 * 0.2);
            let (rx, ry) = (q.0 - x, q.1 - y);
            let along = rx * ux + ry * uy;
            if !(0.0..=10.0).contains(&along) {
                continue;
            }
            if (rx * -uy + ry * ux).abs() < PHYS.ball_radius * 2.0 + 0.3 && ball_fits(room.map.layer_view(fl as i64), x, y, q.0 - ux * PHYS.ball_radius * 2.0, q.1 - uy * PHYS.ball_radius * 2.0) {
                self.pad_mate = p.id as i32;
                return true;
            }
        }
        false
    }
    /// bot.ts:1441 pushPast: stop going round for two seconds and leave this teammate alone for five
    fn push_past(&mut self, id: i32, t: i64) {
        self.mate_off_until = t + 2 * TICK_RATE;
        self.pass_mate = id;
        self.pass_until = t + 5 * TICK_RATE;
        self.mate_since = -1;
        self.pad_hold_since = -1;
        self.pad_avoid_since = -1;
    }
    /// bot.ts:1451 padMateBlocks: hazardPush's pad and bomb check of a still teammate in its throw
    fn pad_mate_blocks(&mut self, cx: &mut Ctx, me: usize, fl: u8, x: f64, y: f64, ux: f64, uy: f64) -> bool {
        let t = cx.room.tick;
        if t < self.mate_off_until || self.holding(cx.room, me) || !self.throw_hits_mate(cx, me, fl, x, y, ux, uy) {
            return false;
        }
        if self.pad_avoid_since < 0 || t - self.pad_avoid_at > 30 {
            self.pad_avoid_since = t;
        }
        self.pad_avoid_at = t;
        if t - self.pad_avoid_since > 2 * TICK_RATE {
            self.push_past(self.pad_mate, t);
            return false;
        }
        true
    }
    /// bot.ts:1462 mateBerth: a still teammate in our way is gone round on its far side (dx, dy as bent)
    fn mate_berth(&mut self, cx: &mut Ctx, me: usize, pos: (f64, f64), vel: (f64, f64), dx: f64, dy: f64, t: i64) -> (f64, f64) {
        let room = cx.room;
        let fl = room.players[me].body.as_ref().map_or(0, |b| b.floor);
        let (mut ox, mut oy) = (dx, dy);
        let dl = or1(hyp2(dx, dy));
        let (ux, uy) = (dx / dl, dy / dl);
        let r2 = PHYS.ball_radius * 2.0;
        let lane = r2 + 0.3;
        let reach = 2.4 + hyp2(vel.0, vel.1) * 0.25;
        let sp = hyp2(vel.0, vel.1);
        let (vx, vy) = if sp > 0.5 { (vel.0 / sp, vel.1 / sp) } else { (0.0, 0.0) };
        let mut bent: i64 = -1;
        for pi in 0..room.players.len() {
            if !self.still_mate(cx, me, pi, fl) {
                continue;
            }
            let p = &room.players[pi];
            let passing = (p.id as i32 == self.pass_mate && t < self.pass_until) || t < self.mate_off_until;
            let q0 = p.body.as_ref().unwrap();
            let pv = seen_vel(see_balls(cx.books, room), p.id);
            let q = (q0.x + pv.0 * 0.2, q0.y + pv.1 * 0.2);
            let (rx, ry) = (q.0 - pos.0, q.1 - pos.1);
            if rx.abs() > reach || ry.abs() > reach {
                continue;
            }
            let dist = hyp2(rx, ry);
            if dist > reach {
                continue;
            }
            let (along, side) = (rx * ux + ry * uy, rx * -uy + ry * ux);
            let ahead = !passing && side.abs() < lane && (along > 0.0 || dist < r2 + 0.08);
            let (a_v, s_v) = (rx * vx + ry * vy, rx * -vy + ry * vx);
            let sliding = sp > (if passing { 1.0 } else { 0.5 }) && a_v > 0.0 && s_v.abs() < r2 + 0.2 && a_v < r2 + 0.3 + (sp * sp) / (2.0 * room.phys.accel) + sp * 0.1;
            if !ahead && !sliding {
                continue;
            }
            let round = |sg: f64| {
                let (bx, by) = (q.0 - uy * sg * (r2 + 0.1), q.1 + ux * sg * (r2 + 0.1));
                ball_fits(room.map.layer_view(fl as i64), bx - ux, by - uy, bx + ux * 2.0, by + uy * 2.0)
            };
            let mut sg = if side >= 0.0 { -1.0 } else { 1.0 };
            // (mateside)
            let drift = vel.0 * -uy + vel.1 * ux;
            if p.id as i32 == self.side_mate && t - self.side_at <= 15 {
                sg = self.side_sg;
            } else if side.abs() < 0.3 && drift.abs() > 0.5 {
                sg = if drift >= 0.0 { 1.0 } else { -1.0 };
            }
            if !round(sg) {
                sg = -sg;
                if !round(sg) {
                    continue;
                }
            }
            if ahead {
                let k = ((lane - side.abs()) / lane) * (1.6 + (reach - dist) * 0.8);
                ox += -uy * sg * k;
                oy += ux * sg * k;
            }
            if sliding {
                let sg_v = if s_v >= 0.0 { -1.0 } else { 1.0 };
                ox += -vx * (1.5 + sp * 0.3) - vy * sg_v * 1.2;
                oy += -vy * (1.5 + sp * 0.3) + vx * sg_v * 1.2;
            }
            if ahead {
                bent = p.id as i64;
                self.side_mate = p.id as i32;
                self.side_sg = sg;
                self.side_at = t;
            }
        }
        if bent < 0 {
            self.mate_since = -1;
            return (ox, oy);
        }
        if vel.0 * vel.0 + vel.1 * vel.1 < 1.44 {
            if self.mate_since < 0 {
                self.mate_since = t;
            } else if t - self.mate_since > TICK_RATE {
                self.push_past(bent as i32, t);
                ox = dx;
                oy = dy;
            }
        } else {
            self.mate_since = -1;
        }
        (ox, oy)
    }

    /// bot.ts:1546 hazardPush: the pushes off spikes along our speed, closed gates, pads and bombs that would throw us
    /// into a spike (or a still teammate), a live bomb's berth, portals not meant, spikes and black holes close by:
    /// (dx, dy, hazard near)
    fn hazard_push(&mut self, cx: &mut Ctx, me: usize, sk: &Skill, g: &Grid, fl: i64, spikes_here: &[usize], pos: (f64, f64), vel: (f64, f64), mx: i64, my: i64, v2: f64, on_line: bool, line_cell: i64, target: &Target, mut dx: f64, mut dy: f64, tight: bool) -> (f64, f64, bool) {
        let room = cx.room;
        let m = &room.map;
        let lv: &ParsedMap = m.layer_view(fl);
        let mp = &room.players[me];
        let mut hazard_near = false;
        let mut near = Vec::new();
        if v2 > 1.0 && !on_line && !self.sack {
            let sp = v2.sqrt();
            let spike_clear = PHYS.ball_radius + PHYS.spike_outer + if tight { LINE_PUSH_ROOM } else { 0.3 };
            spikes_near(m, spikes_here, pos.0, pos.1, 10.0, &mut near);
            for &si in &near {
                let s = &m.features[si];
                let (rx, ry) = (s.cx - pos.0, s.cy - pos.1);
                if rx * rx + ry * ry > 100.0 {
                    continue;
                }
                let tc = jsnum::max(0.0, jsnum::min(0.7, (rx * vel.0 + ry * vel.1) / v2));
                if tc <= 0.0 {
                    continue;
                }
                let (cxx, cyy) = (pos.0 + vel.0 * tc - s.cx, pos.1 + vel.1 * tc - s.cy);
                let miss = hyp2(cxx, cyy);
                let clear = if s.hole { spike_clear + 0.9 } else { spike_clear };
                if miss >= clear {
                    continue;
                }
                hazard_near = true;
                let (mut nx, mut ny) = (cxx, cyy);
                if miss < 0.05 {
                    nx = -vel.1;
                    ny = vel.0;
                }
                let nl = or1(hyp2(nx, ny));
                let w = ((clear - miss) / clear) * (1.5 + sp / 5.0) * (1.0 - tc / 1.2) * 2.2;
                dx += (nx / nl) * w - (vel.0 / sp) * w * 0.6;
                dy += (ny / nl) * w - (vel.1 / sp) * w * 0.6;
            }
        }
        if v2 > 1.0 {
            let sp = v2.sqrt();
            let clear = PHYS.ball_radius + 0.55 + 0.25;
            let reach = jsnum::min(8.0, (sp * 0.7).ceil() + 1.0) as i64;
            for cy in (my - reach)..=(my + reach) {
                for cx2 in (mx - reach)..=(mx + reach) {
                    if cx2 < 0 || cy < 0 || cx2 >= m.w as i64 || cy >= m.h as i64 {
                        continue;
                    }
                    for &i in &lv.by_cell[(cy * m.w as i64 + cx2) as usize] {
                        let f = &m.features[i];
                        if f.kind != FeatType::Gate || !gate_blocks(room.feat[i].s, mp.team) {
                            continue;
                        }
                        let (rx, ry) = (f.cx - pos.0, f.cy - pos.1);
                        let tc = jsnum::max(0.0, jsnum::min(0.7, (rx * vel.0 + ry * vel.1) / v2));
                        if tc <= 0.0 {
                            continue;
                        }
                        let (qx, qy) = (pos.0 + vel.0 * tc - f.cx, pos.1 + vel.1 * tc - f.cy);
                        let miss = hyp2(qx, qy);
                        if miss >= clear {
                            continue;
                        }
                        hazard_near = true;
                        let w = ((clear - miss) / clear) * (1.0 + sp / 6.0) * (1.0 - tc / 1.2) * 1.6;
                        dx -= (vel.0 / sp) * w;
                        dy -= (vel.1 / sp) * w;
                    }
                }
            }
        }
        let spike_safe = sk.tactics >= 2;
        if v2 > 0.5 {
            let sp = v2.sqrt();
            let pads: Vec<usize> = features_of(m, &[FeatType::Boost, FeatType::Bomb]).map(|f| f.i).collect();
            for fi in pads {
                let f = &m.features[fi];
                if f.layer.unwrap_or(0) as i64 != fl {
                    continue;
                }
                // (bots-bombskill: the bomb our throw is planned on, its flight already checked: bomb_skill.rs)
                if target.direct && self.bomb_skill.aim == Some(fi) {
                    continue;
                }
                if (f.cx - pos.0).abs() > 3.0 || (f.cy - pos.1).abs() > 3.0 || room.feat[f.i].s == 0 {
                    continue;
                }
                if f.kind == FeatType::Boost && f.team != 0 && f.team != mp.team {
                    continue;
                }
                let touch = if f.kind == FeatType::Boost { room.phys.boost_radius + PHYS.ball_radius } else { PHYS.bomb_trigger };
                let (rx, ry) = (f.cx - pos.0, f.cy - pos.1);
                let tc = jsnum::max(0.0, jsnum::min(0.6, (rx * vel.0 + ry * vel.1) / v2));
                let (qx, qy) = (pos.0 + vel.0 * tc - f.cx, pos.1 + vel.1 * tc - f.cy);
                if hyp2(qx, qy) >= touch + 0.25 {
                    continue;
                }
                let (mut ux, mut uy) = (vel.0 / sp, vel.1 / sp);
                if f.kind == FeatType::Bomb {
                    let ql = or1(hyp2(qx, qy));
                    let k = PHYS.bomb_impulse * (1.0 - PHYS.bomb_trigger / PHYS.bomb_radius);
                    let (bx, by) = (vel.0 + (qx / ql) * k, vel.1 + (qy / ql) * k);
                    let bl = or1(hyp2(bx, by));
                    ux = bx / bl;
                    uy = by / bl;
                }
                let (mut mx2, mut my2) = (ux, uy);
                if f.kind == FeatType::Bomb {
                    let (ex, ey) = (pos.0 - f.cx, pos.1 - f.cy);
                    let bq = ex * vel.0 + ey * vel.1;
                    let cq = ex * ex + ey * ey - touch * touch;
                    let disc = bq * bq - v2 * cq;
                    if disc >= 0.0 {
                        let te = jsnum::max(0.0, (-bq - disc.sqrt()) / v2);
                        let (px, py) = (ex + vel.0 * te, ey + vel.1 * te);
                        let pl = or1(hyp2(px, py));
                        let k = PHYS.bomb_impulse * (1.0 - PHYS.bomb_trigger / PHYS.bomb_radius);
                        let (bx, by) = (vel.0 + (px / pl) * k, vel.1 + (py / pl) * k);
                        let bl = or1(hyp2(bx, by));
                        mx2 = bx / bl;
                        my2 = by / bl;
                    }
                }
                let hits_spike = spike_safe && throw_hits_spike(lv, spikes_here, f.cx, f.cy, ux, uy);
                if !hits_spike && !self.pad_mate_blocks(cx, me, fl as u8, f.cx, f.cy, mx2, my2) {
                    continue;
                }
                hazard_near = true;
                let side = if qx * -vel.1 + qy * vel.0 >= 0.0 { 1.0 } else { -1.0 };
                let w = 2.0 + (0.6 - tc) * 5.0;
                dx += (-vel.1 / sp) * side * w;
                dy += (vel.0 / sp) * side * w;
            }
        }
        if sk.tactics >= 2 && !target.direct {
            for f in features_of(m, &[FeatType::Bomb]) {
                if room.feat[f.i].s == 0 || f.layer.unwrap_or(0) as i64 != fl || stack_cell(g, fl, f.x as i64, f.y as i64) == line_cell {
                    continue;
                }
                let (bx, by) = (pos.0 - f.cx, pos.1 - f.cy);
                let bd = hyp2(bx, by);
                // (bots-bombs calm: only a bomb our next 0.6 s would really touch pushes us off it)
                if bd < 1.7 && bd > 0.01 && super::flags::bb(super::flags::BB_CALM) && v2 > 0.25 {
                    let tc = jsnum::max(0.0, jsnum::min(0.6, (-bx * vel.0 - by * vel.1) / v2));
                    if hyp2(bx + vel.0 * tc, by + vel.1 * tc) > PHYS.bomb_trigger + 0.3 {
                        continue;
                    }
                }
                if bd < 1.7 && bd > 0.01 {
                    hazard_near = true;
                    dx += (bx / bd) * (1.7 - bd) * 1.6;
                    dy += (by / bd) * (1.7 - bd) * 1.6;
                }
            }
        }
        // portalpush: a portal that would take us now and isn't the trip our route means
        if sk.tactics >= 1 && mp.portal_ready <= room.tick && !target.direct {
            for f in features_of(m, &[FeatType::Portal]) {
                if (f.to.is_none() && f.exits.is_empty()) || f.layer.unwrap_or(0) as i64 != fl || f.i as i32 == mp.portal_lock || room.feat[f.i].s == 0 || !portal_takes(f, mp.team) {
                    continue;
                }
                let (bx, by) = (pos.0 - f.cx, pos.1 - f.cy);
                if bx.abs() > 1.4 || by.abs() > 1.4 {
                    continue;
                }
                let bd = hyp2(bx, by);
                if bd >= 1.4 || bd < 0.01 {
                    continue;
                }
                let pk = stack_cell(g, fl, f.x as i64, f.y as i64);
                let mut meant = pk == line_cell;
                let mut i = 0;
                while i < self.path.len().min(8) && !meant {
                    if self.path[i] as i64 == pk {
                        meant = true;
                    }
                    i += 1;
                }
                if meant {
                    continue;
                }
                hazard_near = true;
                dx += (bx / bd) * (1.4 - bd) * 1.8;
                dy += (by / bd) * (1.4 - bd) * 1.8;
            }
        }
        if !self.sack {
            let r = hole_reach(m, spikes_here, room.phys.hole_radius);
            spikes_near(m, spikes_here, pos.0, pos.1, r, &mut near);
            for &si in &near {
                let s = &m.features[si];
                let (sx, sy) = (pos.0 - s.cx, pos.1 - s.cy);
                let sd = hyp2(sx, sy);
                if sd < 3.2 && !(on_line && !s.hole) {
                    hazard_near = true;
                }
                if sd < 1.9 && sd > 0.01 && !(on_line && !s.hole) {
                    let push = (1.9 - sd) * 1.6;
                    dx += (sx / sd) * push;
                    dy += (sy / sd) * push;
                }
                let hr = s.hole_r.unwrap_or(room.phys.hole_radius);
                if s.hole && sd < hr && sd > 0.01 {
                    hazard_near = true;
                    let push = ((hr - sd) / hr) * 2.6 * jsnum::min(1.6, s.hole_k.unwrap_or(1.0));
                    dx += (sx / sd) * push;
                    dy += (sy / sd) * push;
                }
            }
        }
        (dx, dy, hazard_near)
    }

    /// bot.ts:1705 followPath: the point to aim at a few cells ahead (the line pulled tight), and a pad or bomb launch
    /// lined up (padline)
    fn follow_path(&mut self, cx: &mut Ctx, me: usize, t: i64, sk: &Skill, g: &Grid, fl: i64, pos: (f64, f64), vel: (f64, f64), mx: i64, my: i64, here: i64) -> FollowOut {
        let room = cx.room;
        let m = &room.map;
        let lv: &ParsedMap = m.layer_view(fl);
        let team = room.players[me].team;
        let (mut line_slow, mut line_cell) = (false, -1i64);
        let mut line_in = None;
        let (mut k, mut prev, mut jump) = (here, here, false);
        let far = if sk.tactics >= 2 { 6 } else { 2 };
        let is_pad = |n: i64, bombs: bool| cell_features(m, g, n).is_some_and(|c| c.iter().any(|&fi| m.features[fi].kind == FeatType::Boost || (bombs && m.features[fi].kind == FeatType::Bomb)));
        let last = jsnum::min(far as f64, self.path.len() as f64 - 1.0);
        let mut i = 0usize;
        while i as f64 <= last {
            let n = self.path[i] as i64;
            // (a stair onto another layer is a step like any other, straight across it to the cell past it; any other
            // change of layer is a portal trip)
            let stair = g.links.as_ref().and_then(|l| l.get(&k)).is_some_and(|l| l.contains(&n));
            // (a stair changes layer only crossed from the cell before it: aim across it only from there, or from its own
            // cell on that side of its middle line)
            if stair && k != here {
                let (kx, ky) = (cell_x(g, k), cell_y(g, k));
                let (sx2, sy2) = ((kx + cell_x(g, n)) as f64 / 2.0, (ky + cell_y(g, n)) as f64 / 2.0);
                if mx as f64 != sx2 || my as f64 != sy2 || (pos.0 - sx2 - 0.5) * (kx as f64 - sx2) + (pos.1 - sy2 - 0.5) * (ky as f64 - sy2) <= 0.0 {
                    break;
                }
            }
            if !stair && (jsnum::max((cell_x(g, n) - cell_x(g, k)).abs() as f64, (cell_y(g, n) - cell_y(g, k)).abs() as f64) > 1.0 || cell_layer(g, n) != cell_layer(g, k)) {
                jump = true;
                break;
            }
            if i > 0 && !(stair && cell_layer(g, n) != fl) && !ball_fits(lv, pos.0, pos.1, cell_x(g, n) as f64 + 0.5, cell_y(g, n) as f64 + 0.5) {
                break;
            }
            if i > 1 && is_pad(n, true) {
                break;
            }
            if i > 2 && !line_clear(room, team, pos.0, pos.1, cell_x(g, n) as f64 + 0.5, cell_y(g, n) as f64 + 0.5, lv, None) {
                break;
            }
            // (nor across a hazard about to be dangerous, or a crumbling floor: hazards.rs segHazard)
            if i > 0 && cx.data.hz.as_deref().is_some_and(|z| super::hazards::seg_hazard(z, fl, team, pos.0, pos.1, cell_x(g, n) as f64 + 0.5, cell_y(g, n) as f64 + 0.5, t as f64, &room.feat)) {
                break;
            }
            prev = k;
            k = n;
            i += 1;
        }
        let (mut aim_x, mut aim_y) = (cell_x(g, k) as f64 + 0.5, cell_y(g, k) as f64 + 0.5);
        if jump && k != here && is_pad(k, true) {
            line_cell = k;
            let (lx, ly) = ((cell_x(g, k) - cell_x(g, prev)) as f64, (cell_y(g, k) - cell_y(g, prev)) as f64);
            let ll = or1(hyp2(lx, ly));
            if sk.tactics >= 2 {
                let lu = if BOT_FLAGS.padline { Bot::through_line(cx, pos, vel, (aim_x, aim_y), lx / ll, ly / ll) } else { Bot::through(cx, pos, vel, (aim_x, aim_y), lx / ll, ly / ll) };
                if lu.lined {
                    line_in = Some((aim_x, aim_y, lx / ll, ly / ll));
                    if sk.tactics >= 3 {
                        self.next_think = t + 1;
                    }
                }
                aim_x = lu.x;
                aim_y = lu.y;
                line_slow = lu.slow;
            } else {
                aim_x += (lx / ll) * 1.5;
                aim_y += (ly / ll) * 1.5;
            }
        }
        if BOT_FLAGS.padline && line_cell < 0 && sk.tactics >= 2 {
            let n_end = jsnum::min(9.0, self.path.len() as f64 - 1.0);
            let mut i = 1usize;
            while (i as f64) < n_end {
                let (n, nn) = (self.path[i] as i64, self.path[i + 1] as i64);
                if cell_layer(g, n) != fl {
                    break;
                }
                if jsnum::max((cell_x(g, nn) - cell_x(g, n)).abs() as f64, (cell_y(g, nn) - cell_y(g, n)).abs() as f64) <= 1.0 && cell_layer(g, nn) == fl {
                    i += 1;
                    continue;
                }
                if !is_pad(n, true) {
                    break;
                }
                let p0 = self.path[i - 1] as i64;
                let (lx, ly) = ((cell_x(g, n) - cell_x(g, p0)) as f64, (cell_y(g, n) - cell_y(g, p0)) as f64);
                let ll = or1(hyp2(lx, ly));
                let (ccx, ccy, ux, uy) = (cell_x(g, n) as f64 + 0.5, cell_y(g, n) as f64 + 0.5, lx / ll, ly / ll);
                if !ball_fits(lv, pos.0, pos.1, ccx - ux, ccy - uy) || !line_clear(room, team, pos.0, pos.1, ccx - ux, ccy - uy, lv, None) {
                    break;
                }
                let lu = Bot::through_line(cx, pos, vel, (ccx, ccy), ux, uy);
                if !lu.lined {
                    break;
                }
                line_cell = n;
                line_in = Some((ccx, ccy, ux, uy));
                if sk.tactics >= 3 {
                    self.next_think = t + 1;
                }
                aim_x = lu.x;
                aim_y = lu.y;
                break;
            }
        }
        let _ = (mx, my);
        FollowOut { aim_x, aim_y, line_slow, line_cell, line_in }
    }

    /// bot.ts:4887 carrierBerth (clearlane): off the way our carrier is rolling (dx, dy as bent)
    fn carrier_berth(&mut self, cx: &mut Ctx, me: usize, fl: u8, pos: (f64, f64), dx: f64, dy: f64) -> (f64, f64) {
        let room = cx.room;
        let mp = &room.players[me];
        let (mut ox, mut oy) = (dx, dy);
        let lane = PHYS.ball_radius * 2.0 + 0.35;
        for (ci, c) in room.players.iter().enumerate() {
            if ci == me || c.team != mp.team || c.carrying < 0 || !c.alive {
                continue;
            }
            let Some(cb) = c.body.as_ref() else { continue };
            if cb.floor != fl {
                continue;
            }
            let cp = (cb.x, cb.y);
            let cv = seen_vel(see_balls(cx.books, room), c.id);
            let sp = hyp2(cv.0, cv.1);
            if sp < 0.5 || (cp.0 - pos.0).abs() > 8.0 || (cp.1 - pos.1).abs() > 8.0 {
                continue;
            }
            let (rx, ry, ux, uy) = (pos.0 - cp.0, pos.1 - cp.1, cv.0 / sp, cv.1 / sp);
            let along = rx * ux + ry * uy;
            if along < -0.3 || along > sp * 0.8 + lane {
                continue;
            }
            let side = rx * -uy + ry * ux;
            if side.abs() >= lane {
                continue;
            }
            let mut bumping = false;
            for o in &room.players {
                let Some(q) = o.body.as_ref() else { continue };
                if o.team == mp.team || !o.alive {
                    continue;
                }
                if hypot(q.x - pos.0, q.y - pos.1) < 1.4 && hypot(q.x - cp.0, q.y - cp.1) < 3.0 {
                    bumping = true;
                    break;
                }
            }
            if bumping {
                continue;
            }
            let sg = if side >= 0.0 { 1.0 } else { -1.0 };
            let soon = 1.0 - jsnum::max(0.0, along) / (sp * 0.8 + lane);
            let k = ((lane - side.abs()) / lane) * (1.5 + soon * 2.5);
            ox += -uy * sg * k;
            oy += ux * sg * k;
        }
        (ox, oy)
    }

    /// bot.ts:5777 juke2: botJuke.ts jukeKeys for a carrier: the enemies within 6 tiles we can see, on our floor and
    /// on the ground, as reach boxes; the spikes, gates, pads and bombs near as the look ahead knows them. None: nobody
    /// near (else the keys)
    fn juke2(&mut self, cx: &mut Ctx, me: usize, c: &Clearance, mv: &Mover, fl: i64, gx: f64, gy: f64) -> Option<i64> {
        let room = cx.room;
        let (t, p, m) = (room.tick, &room.phys, &room.map);
        let mp = &room.players[me];
        let mb = mp.body.as_ref().unwrap();
        let (pos, vel) = ((mb.x, mb.y), (mb.vx, mb.vy));
        let mut foes: Vec<super::juke::Foe> = Vec::new();
        for (oi, o) in room.players.iter().enumerate() {
            let Some(ob) = o.body.as_ref() else { continue };
            if o.team == mp.team || !o.alive || o.air_z > 0.0 || !room.can_see(me, oi) || ob.floor as i64 != fl || ob.pw.frozen > 0.0 {
                continue;
            }
            if (ob.x - pos.0).abs() > 6.0 || (ob.y - pos.1).abs() > 6.0 {
                continue;
            }
            let v = super::seen::place_vel(cx, oi);
            let tile = super::w3shared::on_team_tile(m.layer_view(fl), ob.x, ob.y, o.team);
            let a = (if o.pu[pu::GRIP] > t { p.grip_accel } else { p.accel }) * if tile { 1.5 } else { 1.0 };
            foes.push(super::juke::Foe { x: ob.x, y: ob.y, vx: v.0, vy: v.1, a, m: if tile { p.speed_tile_max } else { p.max_speed } });
        }
        if foes.is_empty() {
            return None;
        }
        let g = cx.data.grid(m);
        let mut near = Vec::new();
        spikes_near(m, &spikes_on(m, &g, fl), pos.0, pos.1, 12.0, &mut near);
        let mut hz = Vec::new();
        hazards_near(room, me, m.layer_view(fl), fl, pos.0, pos.1, &spike_ats(m, &near), true, None, &mut hz);
        for gf in &m.features {
            if gf.kind != FeatType::Gate || gf.layer.unwrap_or(0) as i64 != fl || !gate_blocks(room.feat[gf.i].s, mp.team) {
                continue;
            }
            if (gf.cx - pos.0).abs() < 12.0 && (gf.cy - pos.1).abs() < 12.0 {
                hz.extend_from_slice(&[gf.cx, gf.cy, JUKE_GATE_R, 0.0]);
            }
        }
        for b in &m.features {
            let Some(targets) = b.targets.as_ref().filter(|ts| !ts.is_empty()) else { continue };
            if b.kind != FeatType::Button || b.layer.unwrap_or(0) as i64 != fl {
                continue;
            }
            let mut near_btn = false;
            for (oi, o) in room.players.iter().enumerate() {
                let Some(q) = o.body.as_ref() else { continue };
                if o.team == mp.team || !o.alive || !room.can_see(me, oi) {
                    continue;
                }
                if (q.x - b.cx).abs() < JUKE_BTN && (q.y - b.cy).abs() < JUKE_BTN {
                    near_btn = true;
                    break;
                }
            }
            for &gi in targets {
                let gf = &m.features[gi];
                if gf.kind != FeatType::Gate || (gf.cx - pos.0).abs() > 12.0 || (gf.cy - pos.1).abs() > 12.0 {
                    continue;
                }
                let code = match gf.gate_default {
                    Some(super::view::Gate::All) => 1,
                    Some(super::view::Gate::Red) => 2,
                    Some(super::view::Gate::Blue) => 3,
                    _ => 0,
                };
                if near_btn || gate_blocks(code, mp.team) {
                    hz.extend_from_slice(&[gf.cx, gf.cy, JUKE_GATE_R, 0.0]);
                }
            }
        }
        // portals ready to take us now, on this floor, to this floor (botMoves.ts jukeportal)
        let mut portals: Vec<f64> = Vec::new();
        let way_f = Bot::way_field(cx, me);
        if MOVES.jukeportal && mp.portal_ready <= t {
            for f in &m.features {
                if f.kind != FeatType::Portal || f.layer.unwrap_or(0) as i64 != fl || room.feat[f.i].s == 0 || f.i as i32 == mp.portal_lock || !portal_takes(f, mp.team) {
                    continue;
                }
                if (f.cx - pos.0).abs() > 7.0 || (f.cy - pos.1).abs() > 7.0 {
                    continue;
                }
                let reach = PHYS.ball_radius + p.portal_radius - 0.05;
                if let Some(w) = way_f.as_ref() {
                    if Bot::portal_useless(m, w, f, fl) == Some(true) {
                        hz.extend_from_slice(&[f.cx, f.cy, reach, 0.0]);
                        continue;
                    }
                }
                if !f.exits.is_empty() {
                    let e = &f.exits[0];
                    if f.exits.len() == 1 && e.to_layer.unwrap_or(0) as i64 == fl && e.pair.map_or(true, |pi| room.feat[pi].s != 0) {
                        portals.extend_from_slice(&[f.cx, f.cy, reach, e.to.0 as f64 + 0.5, e.to.1 as f64 + 0.5]);
                    }
                } else if let Some(to) = f.to {
                    if f.to_layer.unwrap_or(0) as i64 == fl && f.pair.map_or(true, |pi| room.feat[pi].s != 0) {
                        // (a free portal lands at its pair's exact point, f.toAt: B1b)
                        let (lx, ly) = f.to_at.unwrap_or((to.0 as f64 + 0.5, to.1 as f64 + 0.5));
                        portals.extend_from_slice(&[f.cx, f.cy, reach, lx, ly]);
                    }
                }
            }
        }
        // (jukefield, jukekeep, jukestep: off)
        let risk = self.nf_depth_cost(cx, me);
        let rf = risk.as_ref().map(|r| move |x: f64, y: f64| r.at(m, x, y, fl));
        let from = jsnum::max(0.0, (mp.shield_until - t) as f64) as i64;
        let j = super::juke::juke_keys(c, mv.acc, mv.max, mv.damp, p, pos.0, pos.1, vel.0, vel.1, gx, gy, &foes, &hz, from, &portals, None, None, t, None, rf.as_ref().map(|f| f as &dyn Fn(f64, f64) -> f64), &mut cx.data.cost);
        j.map(|j| j.keys as i64)
    }
}

/// botBoost.ts BOOST.start: the meter the brain's copy never spends
const BOOST_START: f64 = 66.0;
