// Ported from Box2D v3.2.0 (src/physics_world.c, src/solver.c, src/solver.h), MIT License, Copyright (c) 2022 Erin
// Catto; the notice in full is floor/LICENSE-box2d.txt. b2_tbIntegrate is ours (native/box2d/tb2.c).
//! One step with no contacts: b2World_Step's context, tb2.c's planck integration, b2Solve's sub-step loop (integrate
//! velocities, then integrate positions, each sub-step; the contact stages between them have nothing to solve in this
//! piece) and b2FinalizeBodiesTask. Each function names its C lines; the float operations are the C's, in its order.

use super::contact::{GRAPH_COLOR_COUNT, OVERFLOW_INDEX};
use super::math::*;
use super::{BodyType, Floor, Set, Softness, ENABLE_SLEEP, IS_BULLET, IS_FAST, IS_SPEED_CAPPED};
use super::{ALLOW_FAST_ROTATION, B2_PI, LOCK_ANGULAR_Z, LOCK_LINEAR_X, LOCK_LINEAR_Y};

/// B2_MAX_ROTATION, constants.h 57
const B2_MAX_ROTATION: f32 = 0.25 * B2_PI;
/// B2_TIME_TO_SLEEP, constants.h 82
const B2_TIME_TO_SLEEP: f32 = 0.5;

/// b2MakeSoft, solver.h 242-277
pub fn make_soft(hertz: f32, zeta: f32, h: f32) -> Softness {
    if hertz == 0.0 {
        return Softness { bias_rate: 0.0, mass_scale: 0.0, impulse_scale: 0.0 };
    }
    let omega = 2.0 * B2_PI * hertz;
    let a1 = 2.0 * zeta + h * omega;
    let a2 = h * omega * a1;
    let a3 = 1.0 / (1.0 + a2);
    Softness { bias_rate: omega / a1, mass_scale: a2 * a3, impulse_scale: a3 }
}

struct Ctx {
    dt: f32,
    inv_dt: f32,
    h: f32,
    sub_steps: i32,
    gravity: V2,
    max_linear_velocity: f32,
    enable_sleep: bool,
    enable_continuous: bool,
}

/// test only (TB_FLOOR_SNAPTEST=<k>[,1], snap.rs): before every k-th step of world w, its snapshot, two steps of drift
/// (the room's pre-solve not asked), then the snapshot restored twice and the floor's scratch put back; the run goes on
/// as if nothing happened, so a recorded game replays to its frozen answer only if the restore put back everything the
/// step reads. Plant 1: the restore loses every contact's warm-start impulses (the control: games must then differ)
fn snap_check(fl: &mut Floor, w: i32, dt: f32, sub_step_count: i32) {
    let k = fl.worlds[w as usize].as_ref().unwrap().steps_taken + 1;
    if k % fl.snaptest.0 as u64 != 0 {
        return;
    }
    static SAID: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);
    if !SAID.swap(true, std::sync::atomic::Ordering::Relaxed) {
        eprintln!("floor snaptest: on, every {} steps a world's snapshot, 2 steps of drift, 2 restores (plant {})", fl.snaptest.0, fl.snaptest.1);
    }
    let s = super::snap::write(fl, w).unwrap();
    let keep: Vec<f32> = super::scratch().to_vec();
    let counters = (fl.steps, fl.cur_step);
    fl.snaptest_busy = true;
    world_step(fl, w, dt, sub_step_count);
    world_step(fl, w, dt, sub_step_count);
    fl.snaptest_busy = false;
    (fl.steps, fl.cur_step) = counters;
    super::scratch().copy_from_slice(&keep);
    assert_eq!(super::snap::restore(fl, w, &s), 1, "floor snaptest: world {w} step {k}: the restore did not take");
    assert_eq!(super::snap::restore(fl, w, &s), 1, "floor snaptest: world {w} step {k}: the second restore did not take");
    if fl.snaptest.1 == 1 {
        let c = &mut fl.worlds[w as usize].as_mut().unwrap().c;
        for sim in c.colors.iter_mut().flat_map(|x| x.sims.iter_mut()).chain(c.awake_sims.iter_mut()) {
            for p in sim.manifold.points.iter_mut() {
                p.normal_impulse = 0.0;
                p.tangent_impulse = 0.0;
            }
        }
    } else {
        assert!(super::snap::write(fl, w).unwrap() == s, "floor snaptest: world {w} step {k}: the restored world's snapshot is not the snapshot");
    }
}
/// b2World_Step, physics_world.c 884-990 (the broad phase pairs and b2Collide have nothing to do in this piece), with
/// patch-box2d.sh's two calls after b2Collide (lines 45, 66): b2_tbRecolor (no contacts) and b2_tbIntegrate
pub fn world_step(fl: &mut Floor, w: i32, dt: f32, sub_step_count: i32) {
    fl.steps += 1;
    if w < 0 || w as usize >= super::MAX_WORLDS || fl.worlds[w as usize].is_none() {
        return;
    }
    if fl.snaptest.0 != 0 && !fl.snaptest_busy {
        snap_check(fl, w, dt, sub_step_count);
    }
    let wd = fl.worlds[w as usize].as_mut().unwrap();
    wd.steps_taken += 1;
    fl.cur_step = (w, wd.steps_taken);
    let lanes = super::solve::engine_lanes();
    if let Some(name) = super::solve::lanes_unimplemented(lanes) {
        fl.unimplemented(name);
    } else if let Some(name) = super::solve::lanes_note(lanes) {
        fl.note(name);
    }
    if fl.fault != 0 && fl.fault_first_step == 0 {
        // (tests only, a planted fault: the step from the same state once without it, then with it; the first step
        // whose bodies read other bits, as the tee reads them, is where the fault matters)
        let k = fl.fault;
        let (bodies0, world0, shapes0) = (fl.bodies.a.clone(), fl.worlds[w as usize].clone(), fl.shapes.a.clone());
        fl.fault = 0;
        step_inner(fl, w, dt, sub_step_count);
        let hs: Vec<i32> = (0..fl.bodies.a.len() as i32).filter(|&h| fl.bodies.get(h).is_some_and(|b| b.world == w)).collect();
        let contacts_truth: Vec<Vec<u32>> = hs.iter().map(|&h| super::contact::body_contacts(fl, h, 256).iter().map(|x| x.to_bits()).collect()).collect();
        let joints_truth = joint_words(fl, w);
        let truth = std::mem::replace(&mut fl.bodies.a, bodies0);
        fl.worlds[w as usize] = world0;
        fl.shapes.a = shapes0;
        fl.fault = k;
        step_inner(fl, w, dt, sub_step_count);
        let contacts_now: Vec<Vec<u32>> = hs.iter().map(|&h| super::contact::body_contacts(fl, h, 256).iter().map(|x| x.to_bits()).collect()).collect();
        let read = |b: &super::Body| {
            let awake = b.set == Set::Awake;
            let vel = if awake { [b.v.x, b.v.y, b.w] } else { [0.0; 3] };
            [b.p.x, b.p.y, angle_of(b.q), vel[0], vel[1], vel[2]].map(f32::to_bits)
        };
        let differs = truth.iter().zip(&fl.bodies.a).any(|(x, y)| match (x, y) {
            (Some(x), Some(y)) => x.world == w && (read(x) != read(y) || x.set != y.set),
            _ => false,
        });
        if differs || contacts_truth != contacts_now || joints_truth != joint_words(fl, w) {
            fl.fault_first_step = fl.steps;
        }
        return;
    }
    step_inner(fl, w, dt, sub_step_count);
}

/// every joint of world w, its tee words (joint.rs peek), by id
fn joint_words(fl: &Floor, w: i32) -> Vec<[u32; super::joint::JN]> {
    let c = &fl.worlds[w as usize].as_ref().unwrap().c;
    (0..c.j.joints.len() as i32).filter(|&id| c.j.joints[id as usize].is_some()).map(|id| super::joint::peek(fl, w, id)).collect()
}

fn step_inner(fl: &mut Floor, w: i32, dt: f32, sub_step_count: i32) {
    // physics_world.c 946 b2UpdateBroadPhasePairs (M1b, contact.rs)
    super::contact::update_pairs(fl, w);
    super::tree::on_update_pairs(fl, w);
    let wd = fl.worlds[w as usize].as_mut().unwrap();
    // physics_world.c 941-955
    let sub_steps = if 1 > sub_step_count { 1 } else { sub_step_count };
    let (inv_dt, h, inv_h) = if dt > 0.0 {
        let inv_dt = 1.0 / dt;
        (inv_dt, dt / sub_steps as f32, sub_steps as f32 * inv_dt)
    } else {
        (0.0, 0.0, 0.0)
    };
    wd.inv_h = inv_h;
    wd.inv_dt = inv_dt;
    // physics_world.c 963-968 and patch-box2d.sh 33 (the rigid softness)
    let contact_hertz = min_f(wd.contact_hertz, 0.125 * inv_h);
    wd.contact_softness = make_soft(contact_hertz, wd.contact_damping_ratio, h);
    wd.static_softness = make_soft(2.0 * contact_hertz, wd.contact_damping_ratio, h);
    wd.rigid_softness = make_soft(2.0 * contact_hertz, wd.rigid_zeta, h);
    let ctx = Ctx {
        dt,
        inv_dt,
        h,
        sub_steps,
        gravity: wd.gravity,
        max_linear_velocity: wd.max_linear_speed,
        enable_sleep: wd.enable_sleep,
        enable_continuous: wd.enable_continuous,
    };
    // physics_world.c 981-987 (patch-box2d.sh 45, 66): b2Collide, b2_tbRecolor, b2_tbIntegrate
    super::contact::collide(fl, w);
    super::contact::recolor(fl, w);
    tb_integrate(fl, w, dt);
    if dt > 0.0 {
        solve(fl, w, &ctx);
    }
}

/// b2_tbIntegrate, tb2.c 1031-1048: world flag 2, every awake dynamic body, the whole step's gravity and damping once
fn tb_integrate(fl: &mut Floor, w: i32, dt: f32) {
    let wd = fl.worlds[w as usize].as_ref().unwrap();
    if wd.tb_flags & 2 == 0 {
        return;
    }
    let g = wd.tb_gravity;
    let awake = wd.awake.clone();
    for h in awake {
        let b = fl.bodies.get_mut(h).unwrap();
        if b.ty != BodyType::Dynamic {
            continue;
        }
        let k = 1.0 / (1.0 + dt * b.b_lin);
        b.v.x = (b.v.x + dt * g.x * b.b_gs) * k;
        b.v.y = (b.v.y + dt * g.y * b.b_gs) * k;
        if b.b_ang != 0.0 {
            b.w = b.w / (1.0 + dt * b.b_ang);
        }
    }
}

/// b2Solve, solver.c 1288-1330 (stepIndex, no awake body: nothing) and b2SolverTask's stage order, solver.c 1060-1205:
/// per sub-step, integrate velocities, [warm start, solve], integrate positions, [relax]; then [restitution, store
/// impulses] (the bracketed stages are the contacts', a later piece); then b2FinalizeBodiesTask
fn solve(fl: &mut Floor, w: i32, ctx: &Ctx) {
    let wd = fl.worlds[w as usize].as_mut().unwrap();
    wd.step_index += 1;
    if wd.awake.is_empty() {
        return;
    }
    let awake = wd.awake.clone();
    let sctx = super::solve::Ctx {
        inv_h: wd.inv_h,
        contact_speed: wd.contact_speed,
        restitution_threshold: wd.restitution_threshold,
        contact: wd.contact_softness,
        stat: wd.static_softness,
        rigid: wd.rigid_softness,
        warm: wd.enable_warm_starting,
    };
    // solver.c 1060-1205 b2SolverTask: prepare contacts, then per sub-step integrate velocities, warm start, solve
    // (push), integrate positions, relax; then restitution (world restitutionIterations 2, types.c 19) and store
    // The overflow colour (overflow.rs) runs single-threaded before the colours in every stage: solver.c 1085-1086
    // (prepare), 1108-1109 (warm start), 1127-1128 (push), 1155-1156 (relax), 1179 (restitution), 1198 (store)
    // Joints (joint.rs): solver.c 1068-1086 their prepare first (the colours' in colour order, 1464-1540
    // b2PrepareJointsTask), the overflow joints' after the overflow contacts' prepare; in each sub-step stage the
    // overflow joints before the overflow contacts (1108, 1127, 1155), then per active colour (colours 0..22 holding
    // contacts or joints, index order, 1355-1383) its joint blocks before its contact blocks (1519-1534)
    let jctx = super::joint::Ctx { h: ctx.h, inv_h: wd.inv_h, warm: wd.enable_warm_starting };
    let with_contacts: Vec<usize> = {
        let c = &fl.worlds[w as usize].as_ref().unwrap().c;
        (0..GRAPH_COLOR_COUNT - 1).filter(|&k| !c.colors[k].sims.is_empty()).collect()
    };
    let mut joints = super::joint::take(fl, w);
    // the contacts' lane list of colour k (solve::prepare keeps only the colours with contacts, in index order)
    let lane_of = |k: usize| with_contacts.iter().position(|&x| x == k);
    for k in 0..GRAPH_COLOR_COUNT - 1 {
        super::joint::prepare(fl, w, &mut joints[k], &jctx);
    }
    let (mut colors, any_restitution) = super::solve::prepare(fl, w, &sctx);
    let (mut over, over_restitution) = super::overflow::prepare(fl, w, &sctx);
    super::joint::prepare(fl, w, &mut joints[OVERFLOW_INDEX], &jctx);
    let any_restitution = any_restitution || over_restitution;
    // planted fault 16 (tests only): the colours' joints solved after every colour's contacts in the solve stage
    let fault16 = fl.fault == 16;
    for _ in 0..ctx.sub_steps {
        for &h in &awake {
            integrate_velocities(fl, h, ctx);
        }
        super::joint::warm_start(fl, &joints[OVERFLOW_INDEX]);
        super::overflow::warm_start(fl, &mut over);
        for k in 0..GRAPH_COLOR_COUNT - 1 {
            super::joint::warm_start(fl, &joints[k]);
            if let Some(ci) = lane_of(k) {
                super::solve::warm_start(fl, &mut colors[ci]);
            }
        }
        super::joint::solve(fl, &mut joints[OVERFLOW_INDEX], &jctx, true);
        super::overflow::push(fl, &mut over, &sctx);
        for k in 0..GRAPH_COLOR_COUNT - 1 {
            if !fault16 {
                super::joint::solve(fl, &mut joints[k], &jctx, true);
            }
            if let Some(ci) = lane_of(k) {
                super::solve::push(fl, &mut colors[ci], &sctx);
            }
        }
        if fault16 {
            for k in 0..GRAPH_COLOR_COUNT - 1 {
                super::joint::solve(fl, &mut joints[k], &jctx, true);
            }
        }
        for &h in &awake {
            integrate_positions(fl, h, ctx);
        }
        super::joint::solve(fl, &mut joints[OVERFLOW_INDEX], &jctx, false);
        super::overflow::relax(fl, &mut over, &sctx);
        for k in 0..GRAPH_COLOR_COUNT - 1 {
            super::joint::solve(fl, &mut joints[k], &jctx, false);
            if let Some(ci) = lane_of(k) {
                super::solve::relax(fl, &mut colors[ci], &sctx);
            }
        }
    }
    if any_restitution {
        for _ in 0..2 {
            super::overflow::restitution(fl, &mut over, &sctx);
            for lanes in colors.iter_mut() {
                super::solve::restitution(fl, lanes, &sctx);
            }
        }
    }
    super::overflow::store(fl, w, &over);
    super::solve::store(fl, w, &colors);
    super::joint::put_back(fl, w, joints);
    // b2FinalizeBodiesTask (a fast non-bullet's b2SolveContinuous inside), then solver.c 1269-1285 b2BulletBodyTask:
    // the fast bullets' b2SolveContinuous after every body is finalized
    // solver.c 1490-1508, 1621-1644 (island.rs): last step's split candidate split, the awake island bits
    let mut pass = super::island::begin_finalize(fl, w);
    let mut bullets = Vec::new();
    for &h in &awake {
        if finalize(fl, h, ctx) {
            bullets.push(h);
        }
        // solver.c 682-701 (island.rs)
        let t = fl.bodies.get(h).unwrap().sleep_time;
        super::island::finalize_body(fl, w, h, t, B2_TIME_TO_SLEEP, &mut pass);
    }
    // solver.c 1849-1853: the trees refit before the bullets
    super::tree::on_refit(fl, w);
    for &h in &bullets {
        super::ccd::solve_continuous(fl, h, ctx.dt, ctx.gravity);
    }
    super::tree::on_bullets(fl, &bullets);
    // solver.c 1966-2020 (island.rs): the island sleep pass, last
    if ctx.enable_sleep {
        super::island::sleep_islands(fl, w, &pass);
    }
}

/// b2IntegrateVelocitiesTask, solver.c 40-82
fn integrate_velocities(fl: &mut Floor, h: i32, ctx: &Ctx) {
    let fault = fl.fault;
    let b = fl.bodies.get_mut(h).unwrap();
    let gravity = ctx.gravity;
    let hh = ctx.h;
    let mut v = b.v;
    let mut w = b.w;
    let linear_damping = 1.0 / (1.0 + hh * b.linear_damping);
    let angular_damping = 1.0 / (1.0 + hh * b.angular_damping);
    let gravity_scale = if b.inv_mass > 0.0 { b.gravity_scale } else { 0.0 };
    let linear_velocity_delta = add(mul_sv(hh * b.inv_mass, b.force), mul_sv(hh * gravity_scale, gravity));
    let mut angular_velocity_delta = hh * b.inv_inertia * b.torque;
    if fault == 1 {
        // planted fault 1 (tests only): the product grouped the other way
        angular_velocity_delta = hh * (b.inv_inertia * b.torque);
    }
    v = mul_add(linear_velocity_delta, linear_damping, v);
    w = angular_velocity_delta + angular_damping * w;
    b.v = v;
    b.w = w;
}

/// b2IntegratePositionsTask, solver.c 88-133
fn integrate_positions(fl: &mut Floor, h: i32, ctx: &Ctx) {
    let fault = fl.fault;
    let b = fl.bodies.get_mut(h).unwrap();
    let hh = ctx.h;
    let max_linear_speed = ctx.max_linear_velocity;
    let mut max_angular_speed = B2_MAX_ROTATION * ctx.inv_dt;
    let max_linear_speed_squared = max_linear_speed * max_linear_speed;
    let mut max_angular_speed_squared = max_angular_speed * max_angular_speed;
    let mut v = b.v;
    let mut w = b.w;
    v.x = if b.flags & LOCK_LINEAR_X != 0 { 0.0 } else { v.x };
    v.y = if b.flags & LOCK_LINEAR_Y != 0 { 0.0 } else { v.y };
    w = if b.flags & LOCK_ANGULAR_Z != 0 { 0.0 } else { w };
    if dot(v, v) > max_linear_speed_squared {
        let ratio = max_linear_speed / length(v);
        v = mul_sv(ratio, v);
        b.flags |= IS_SPEED_CAPPED;
    }
    if fault == 2 {
        // planted fault 2 (tests only): the rotation cap's constant one step smaller (0.24 pi)
        let planted = (0.24 * B2_PI) * ctx.inv_dt;
        max_angular_speed = planted;
        max_angular_speed_squared = planted * planted;
    }
    if w * w > max_angular_speed_squared && b.flags & ALLOW_FAST_ROTATION == 0 {
        let ratio = max_angular_speed / abs_f(w);
        w *= ratio;
        b.flags |= IS_SPEED_CAPPED;
    }
    b.v = v;
    b.w = w;
    b.dp = mul_add(b.dp, hh, b.v);
    b.dq = integrate_rotation(b.dq, hh * b.w);
}

/// b2FinalizeBodiesTask, solver.c 556-720 (body state part: the move events, fat boxes and islands are later pieces)
/// returns true for a fast bullet (its b2SolveContinuous runs after every body is finalized)
fn finalize(fl: &mut Floor, h: i32, ctx: &Ctx) -> bool {
    let b = fl.bodies.get_mut(h).unwrap();
    let time_step = ctx.dt;
    let inv_time_step = ctx.inv_dt;
    let v = b.v;
    let w = b.w;
    b.center = offset_pos(b.center, b.dp);
    b.q = normalize_rot(mul_rot(b.dq, b.q));
    let max_velocity = length(v) + abs_f(w) * b.max_extent;
    let max_delta_position = length(b.dp) + abs_f(b.dq.s) * b.max_extent;
    let position_sleep_factor = 0.5f32;
    let sleep_velocity = max_f(max_velocity, position_sleep_factor * inv_time_step * max_delta_position);
    b.dp = V2_ZERO;
    b.dq = ROT_IDENTITY;
    b.p = offset_pos(b.center, neg(rotate_vector(b.q, b.local_center)));
    b.force = V2_ZERO;
    b.torque = 0.0;
    b.flags &= !(IS_FAST | IS_SPEED_CAPPED);
    let mut fast = false;
    if !ctx.enable_sleep || b.flags & ENABLE_SLEEP == 0 || sleep_velocity > b.sleep_threshold {
        b.sleep_time = 0.0;
        let safety_factor = b.safety_factor;
        let max_motion = max_f(max_delta_position, max_velocity * time_step);
        if b.ty == BodyType::Dynamic && ctx.enable_continuous && max_motion > safety_factor * b.min_extent {
            b.flags |= IS_FAST;
            fast = true;
        } else {
            b.center0 = b.center;
            b.rotation0 = b.q;
        }
    } else {
        b.center0 = b.center;
        b.rotation0 = b.q;
        b.sleep_time += time_step;
    }
    let bullet = b.flags & IS_BULLET != 0;
    if fast && !bullet {
        super::ccd::solve_continuous(fl, h, ctx.dt, ctx.gravity);
    }
    // solver.c 703-747: a slow body's shape boxes (a fast body's are b2SolveContinuous's, ccd.rs)
    if !fast {
        super::contact::refresh_body_boxes(fl, h, false);
    }
    fast && bullet
}
