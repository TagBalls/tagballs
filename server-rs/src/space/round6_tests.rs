//! round 6 (space-01 r6): controls for the two real defects and the probes that contradict each other
use super::*;

fn g20(cells: &[(usize, usize, char)]) -> Vec<Vec<char>> {
    let mut g = vec![vec!['.'; 20]; 20];
    for &(x, y, c) in cells {
        g[y][x] = c;
    }
    g
}

/// the ball's contacts this tick: (other's user_data, normal from the ball, deepest dist, total impulse)
fn contacts(s: &Space, h: RigidBodyHandle) -> Vec<(u128, [f32; 3], f32, f32)> {
    let c = s.w.bodies[h].colliders()[0];
    let mut out = vec![];
    for pair in s.w.narrow_phase.contact_pairs_with(c) {
        let other = if pair.collider1 == c { pair.collider2 } else { pair.collider1 };
        for m in pair.manifolds() {
            if m.points.is_empty() {
                continue;
            }
            let n = m.data.normal;
            let n = if pair.collider1 == c { [n.x, n.y, n.z] } else { [-n.x, -n.y, -n.z] };
            let d = m.points.iter().map(|p| p.dist).fold(f32::MAX, f32::min);
            let imp: f32 = m.points.iter().map(|p| p.data.impulse).sum();
            out.push((s.w.colliders[other].user_data, n, d, imp));
        }
    }
    out
}

/// control for defect a: a drop beside a diagonal's slant against the same drop beside a straight wall's face, the
/// centre 0.495 off the face, each speed, soft CCD on and off; prints how many of 12 phases sink below 0.425 and the
/// first such tick
#[test]
#[ignore]
fn r6_drop_beside_a_face_control() {
    let diag = g20(&[(12, 5, '9')]);
    let straight = g20(&[(13, 5, '#')]);
    let hard = g20(&[(12, 5, '9'), (6, 9, '#'), (7, 9, '#'), (6, 10, '#'), (7, 10, '#')]);
    for (name, g, p) in [("diag", &diag, [12.15f32, 5.85]), ("straight", &straight, [12.505, 5.5]), ("hardgrid", &hard, [12.15, 5.85])] {
        for ccd in [true, false] {
            for vz in [13.4f32, 30.0, 60.0, 120.0] {
                let mut sunk = vec![];
                for k in 0..12 {
                    let (mut s, _) = Space::from_grid(g);
                    let h = s.add_ball([p[0], p[1], 4.0 + k as f32 * vz * DT / 12.0], [0.0, 0.0, -vz]);
                    if !ccd {
                        s.w.bodies[h].set_soft_ccd_prediction(0.0);
                    }
                    for t in 0..120 {
                        s.step();
                        let z = s.w.bodies[h].translation().z;
                        if z < BALL_RADIUS - 0.05 {
                            sunk.push((k, t, z));
                            break;
                        }
                    }
                }
                println!("R6 drop {name:8} ccd {ccd:5} vz {vz:5}: sunk {:2} of 12, first {:?}", sunk.len(), sunk.first());
            }
        }
    }
    for (name, g, p, k) in [("hardgrid", &hard, [12.15f32, 5.85], 3)] {
        let vz = 30.0f32;
        let (mut s, _) = Space::from_grid(g);
        let h = s.add_ball([p[0], p[1], 4.0 + k as f32 * vz * DT / 12.0], [0.0, 0.0, -vz]);
        for t in 0..14 {
            let before = contacts(&s, h);
            s.step();
            let (b, v) = (s.w.bodies[h].translation(), s.w.bodies[h].linvel());
            if b.z < 1.6 {
                println!("R6 tick {name} {t}: p ({:.4} {:.4} {:.4}) v ({:.3} {:.3} {:.3}) contacts before {:?} after {:?}", b.x, b.y, b.z, v.x, v.y, v.z, before, contacts(&s, h));
            }
        }
    }
}

fn pos(s: &Space, h: RigidBodyHandle) -> [f32; 3] {
    let t = s.w.bodies[h].translation();
    [t.x, t.y, t.z]
}
/// a floor (plane, cuboid or quad trimesh, `kind` 0 1 2) with cuboid walls and prisms 0..1: the reviews' ideals
fn ideal(kind: u8, walls: &[(f32, f32, f32, f32)], prisms: &[[(f32, f32); 3]]) -> Space {
    let mut s = Space::empty();
    let floor = match kind {
        0 => ColliderBuilder::new(SharedShape::halfspace(Vector::Z)),
        1 => ColliderBuilder::cuboid(300.0, 300.0, 0.5).translation(Vector::new(50.0, 50.0, -0.5)),
        _ => {
            let v = vec![Vector::new(-200.0, -200.0, 0.0), Vector::new(300.0, -200.0, 0.0), Vector::new(300.0, 300.0, 0.0), Vector::new(-200.0, 300.0, 0.0)];
            ColliderBuilder::trimesh_with_flags(v, vec![[0, 1, 2], [0, 2, 3]], TriMeshFlags::FIX_INTERNAL_EDGES).expect("quad")
        }
    };
    s.w.colliders.insert(floor.friction(WALL_FRICTION).restitution(RESTITUTION));
    for &(x0, x1, y0, y1) in walls {
        let c = ColliderBuilder::cuboid((x1 - x0) * 0.5, (y1 - y0) * 0.5, WALL_HEIGHT * 0.5).translation(Vector::new((x0 + x1) * 0.5, (y0 + y1) * 0.5, WALL_HEIGHT * 0.5));
        s.w.colliders.insert(c.friction(WALL_FRICTION).restitution(RESTITUTION));
    }
    for t in prisms {
        let pts: Vec<Vector> = t.iter().flat_map(|&(x, y)| [Vector::new(x, y, 0.0), Vector::new(x, y, WALL_HEIGHT)]).collect();
        s.w.colliders.insert(ColliderBuilder::convex_hull(&pts).unwrap().friction(WALL_FRICTION).restitution(RESTITUTION));
    }
    s
}

/// control for r3_coast_speed (set aside: its reference is one quad trimesh). At the game's gravity (29.353; this
/// test's first form, measured at 20, showed the quad and cuboid lagging their own velocity, and that lag is gone at
/// 29.353: handover-01 worker 14, box 2) the Space's coast is checked against two ideals that are not the probe's: a
/// bare halfspace and one cuboid. Asserts at 6.25, 18.75 and 45.96, spin and none, straight and diagonal: the Space
/// follows its velocity (lag over 15 ticks <= 0.05, r3_position_follows_velocity's bound) and coasts the plane's and
/// the cuboid's distance within 0.01 and their end speed within 0.01; and the quad is the odd one out where the probe
/// fails (45.96: over 1 tile further than the plane), so the probe's failure is its reference's. Fails if the Space's
/// floor contact changes (friction, restitution, plane, filter: shown by the `coastfric` mutation, handover-01 w15)
#[test]
fn r6_coast_reference_is_the_odd_one_out() {
    let open = vec![vec!['.'; 120]; 120];
    let r2 = std::f32::consts::FRAC_1_SQRT_2;
    let mut bad = vec![];
    for spin in [true, false] {
        for v in [6.25f32, 18.75, 45.96] {
            for d in [[0.0f32, 1.0], [r2, r2]] {
                let mut row = vec![];
                for (name, mut s) in [("Space", Space::from_grid(&open).0), ("plane", ideal(0, &[], &[])), ("cuboid", ideal(1, &[], &[])), ("quad", ideal(2, &[], &[]))] {
                    let p0 = [5.5f32, 5.5, BALL_RADIUS - 0.00014];
                    let h = s.add_ball(p0, [d[0] * v, d[1] * v, 0.0]);
                    if spin {
                        s.w.bodies[h].set_angvel(Vector::new(-d[1] * v / BALL_RADIUS, d[0] * v / BALL_RADIUS, 0.0), true);
                    }
                    let mut l15 = 0.0f32;
                    for t in 1..=90 {
                        let a = pos(&s, h);
                        s.step();
                        let b = pos(&s, h);
                        let lv = s.w.bodies[h].linvel();
                        if t <= 15 {
                            l15 += (lv.x * d[0] + lv.y * d[1]) * DT - ((b[0] - a[0]) * d[0] + (b[1] - a[1]) * d[1]);
                        }
                    }
                    let e = pos(&s, h);
                    let lv = s.w.bodies[h].linvel();
                    row.push((name, l15, (e[0] - p0[0]) * d[0] + (e[1] - p0[1]) * d[1], lv.x * d[0] + lv.y * d[1]));
                }
                println!("R6 coast spin {spin} v {v} dir {d:?}: {row:?}");
                let (sp, pl, cu, qu) = (row[0], row[1], row[2], row[3]);
                if sp.1.abs() > 0.05 {
                    bad.push(format!("spin {spin} v {v} {d:?}: Space lags {:.4}", sp.1));
                }
                for r in [pl, cu] {
                    if (sp.2 - r.2).abs() > 0.01 || (sp.3 - r.3).abs() > 0.01 {
                        bad.push(format!("spin {spin} v {v} {d:?}: Space {:.4} / {:.4} against {} {:.4} / {:.4}", sp.2, sp.3, r.0, r.2, r.3));
                    }
                }
                if v > 40.0 && qu.2 - pl.2 < 1.0 {
                    bad.push(format!("spin {spin} v {v} {d:?}: the quad is no longer off the plane ({:.4} against {:.4}): rerun r3_coast_speed", qu.2, pl.2));
                }
            }
        }
    }
    assert!(bad.is_empty(), "{bad:#?}");
}

/// control for r4_filter_tick_by_tick: its bad reads are all on tick 0, and on tick 0 a ball added at rest height
/// falls freely on the probe's own ideal (cuboid floor) and on a plane too: Rapier's first contact, not the filter
#[test]
fn r6_filter_probe_tick0_is_the_ideals_own() {
    use super::review4_probe::grid as g4;
    let mut cells = vec![];
    for x in (20..60).step_by(3) {
        cells.push((x, 20usize, ' '));
    }
    for y in 30..40 {
        for x in 10..50 {
            if (x + y) % 2 == 0 {
                cells.push((x, y, ' '));
            }
        }
    }
    let g = g4(70, 60, &cells);
    let r2 = std::f32::consts::FRAC_1_SQRT_2;
    let c10 = (10f32).to_radians();
    let (mut bad_t0, mut bad_later, mut ideal_t0_free, mut t0_not_ideal) = (0, 0, 0, 0);
    for (p, d) in [([15.0f32, 20.5], [1.0f32, 0.0]), ([15.0, 20.0], [1.0, 0.0]), ([15.0, 21.0], [1.0, 0.0]), ([15.0, 20.2], [c10.cos(), c10.sin() * 0.2]), ([8.0, 30.5], [1.0, 0.0]), ([8.0, 28.0], [r2, r2]), ([8.0, 31.0], [1.0, 0.0]), ([8.0, 41.0], [r2, -r2])] {
        for v in [1.0f32, 6.25, 18.75, 33.75, 45.961941] {
            let (mut s, _) = Space::from_grid(&g);
            let sp = s.support.clone().unwrap();
            let mut this_t0 = false;
            let h = s.add_ball([p[0], p[1], BALL_RADIUS], [d[0] * v, d[1] * v, 0.0]);
            s.w.bodies[h].set_angvel(Vector::new(-d[1] * v / BALL_RADIUS, d[0] * v / BALL_RADIUS, 0.0), true);
            for t in 0..((40.0 / v) / DT).min(400.0) as u32 {
                if !s.w.bodies[h].is_enabled() {
                    break;
                }
                let (a, va) = (pos(&s, h), s.w.bodies[h].linvel().z);
                let lvl = sp.level([a[0], a[1], a[2].max(a[2] - va * DT)]);
                s.step();
                let push = s.w.bodies[h].linvel().z - va + GRAVITY * DT;
                let bad = if lvl.is_none() { push > 1e-3 } else { (a[2] - BALL_RADIUS).abs() < 0.01 && va.abs() < 0.05 && push < GRAVITY * DT * 0.5 };
                if bad && t == 0 {
                    bad_t0 += 1;
                    this_t0 = true;
                } else if bad {
                    bad_later += 1;
                }
            }
            for kind in [1u8, 0] {
                let mut s = ideal(kind, &[], &[]);
                let h = s.add_ball([p[0], p[1], BALL_RADIUS], [d[0] * v, d[1] * v, 0.0]);
                s.w.bodies[h].set_angvel(Vector::new(-d[1] * v / BALL_RADIUS, d[0] * v / BALL_RADIUS, 0.0), true);
                s.step();
                if s.w.bodies[h].linvel().z + GRAVITY * DT < GRAVITY * DT * 0.5 {
                    ideal_t0_free += 1;
                } else if this_t0 {
                    t0_not_ideal += 1;
                }
            }
        }
    }
    println!("R6 filter control: Space bad on tick 0 {bad_t0}, later {bad_later}; ideal (cuboid and plane, 80 runs) unsupported on tick 0: {ideal_t0_free}; a Space tick-0 bad where an ideal held: {t0_not_ideal}");
    assert!(bad_later == 0 && bad_t0 > 0 && t0_not_ideal == 0);
}

/// control for r4_rest_spots "ball on a ball": a ball set exactly on another stays balanced on the probe's ideal floor
/// and on a plane as on the Space (the reviewer's round 4 "Held" records the stack holding at 1.42367)
#[test]
fn r6_ball_on_a_ball_stays_on_the_ideal() {
    let mut tops = vec![];
    for (name, mut s) in [("Space", Space::from_grid(&vec![vec!['.'; 40]; 30]).0), ("cuboid", ideal(1, &[], &[])), ("plane", ideal(0, &[], &[]))] {
        let _a = s.add_ball([5.5, 5.5, BALL_RADIUS], [0.0; 3]);
        let b = s.add_ball([5.5, 5.5, 3.0 * BALL_RADIUS + 0.01], [0.0; 3]);
        for _ in 0..300 {
            s.step();
        }
        tops.push((name, pos(&s, b)[2]));
    }
    println!("R6 ball on a ball after 300 ticks: {tops:?}");
    assert!(tops.iter().all(|t| t.1 > 1.4));
}

/// control for r3_drop_fast "diag open half" (12.2, 5.8): the ball is placed overlapping the slant (centre 0.424 from
/// it, radius 0.475) at tick 0; the same placement on the ideal (plane floor and one prism) dropped the same way
#[test]
fn r6_drop_fast_placement_overlaps_the_slant() {
    let p = [12.2f32, 5.8];
    let d = ((p[1] - 5.0) - (p[0] - 12.0)) * std::f32::consts::FRAC_1_SQRT_2;
    let g = g20(&[(12, 5, '9'), (14, 5, ' ')]);
    for vz in [13.4f32, 30.0] {
        let mut rows = vec![];
        for k in 0..12 {
            let z0 = 3.0 + k as f32 * vz * DT / 12.0;
            let mut ends = vec![];
            for mut s in [Space::from_grid(&g).0, ideal(0, &[], &[[(12.0, 5.0), (13.0, 5.0), (13.0, 6.0)]])] {
                let h = s.add_ball([p[0], p[1], z0], [0.0, 0.0, -vz]);
                for _ in 0..300 {
                    s.step();
                }
                ends.push(pos(&s, h)[2]);
            }
            rows.push(ends);
        }
        println!("R6 drop fast diag open half vz {vz}: centre {d:.4} from the slant; end z (Space, ideal) {rows:?}");
    }
    assert!(d < BALL_RADIUS);
}

#[test]
fn r6_trace_edge_landing() {
    let mut got = std::collections::BTreeMap::new();
    let mut g = vec![vec!['.'; 30]; 30];
    for row in g.iter_mut().take(13).skip(8) {
        for c in row.iter_mut().take(13).skip(10) {
            *c = '#';
        }
    }
    let h_peak = JUMP_SPEED * JUMP_SPEED / (2.0 * GRAVITY);
    let tf = (2.0 * h_peak / GRAVITY).sqrt();
    let vx = 6.25f32;
    for x in [10.0f32, 11.5] {
        for kind in ["space", "space rim 2 ticks", "space no rim rule", "ideal"] {
            for ccd in [true, false] {
                let mut s = if kind == "ideal" {
                    let mut s = ideal(1, &[(10.0, 13.0, 8.0, 13.0)], &[]);
                    s.support = None;
                    s
                } else {
                    let (mut s, _) = Space::from_grid(&g);
                    if kind != "space" {
                        let mut sup = (**s.support.as_ref().unwrap()).clone();
                        sup.rim_ticks = if kind == "space no rim rule" { 0.0 } else { 2.0 };
                        s.support = Some(std::sync::Arc::new(sup));
                    }
                    s
                };
                let h = s.add_ball([x - vx * tf, 10.5, 1.0 + BALL_RADIUS + h_peak], [vx, 0.0, 0.0]);
                if !ccd {
                    s.w.bodies[h].set_soft_ccd_prediction(0.0);
                }
                let (mut first, mut shown, mut landed, mut peak) = (None, 0, false, f32::MIN);
                for t in 0..300 {
                    s.step();
                    let (b, v) = (s.w.bodies[h].translation(), s.w.bodies[h].linvel());
                    let c: Vec<_> = contacts(&s, h).into_iter().filter(|c| c.3 != 0.0).collect();
                    if !c.is_empty() && first.is_none() {
                        first = Some(t);
                        let top = c.iter().fold(c[0], |m, k| if k.3 > m.3 { *k } else { m });
                        got.insert(((x * 10.0) as i32, kind, ccd, "first"), [top.0 as f32, b.x, top.1[2]]);
                    }
                    if first.is_some() && shown < 3 {
                        shown += 1;
                        println!("R7 edge x {x} {kind} ccd {ccd} tick {t}: p ({:.4} {:.4} {:.4}) v ({:.3} {:.3} {:.3}) {c:?}", b.x, b.y, b.z, v.x, v.y, v.z);
                    }
                    if v.z > 0.0 {
                        landed = true;
                    }
                    if landed {
                        peak = peak.max(b.z);
                    }
                    if t == 29 {
                        // compared at tick 30, the landing's bounce done and the ball still on the 3-tile top (later
                        // it rolls off the top's far edge and, at gravity 29.353, off the 30-tile map's end)
                        got.insert(((x * 10.0) as i32, kind, ccd, "t150"), [b.x, b.y, b.z]);
                    }
                }
                let e = pos(&s, h);
                println!("R7 edge x {x} {kind} ccd {ccd}: first contact tick {first:?} bounce peak {peak:.4} end ({:.3} {:.3} {:.3})", e[0], e[1], e[2]);
                let m = got[&((x * 10.0) as i32, kind, ccd, "t150")];
                got.insert(((x * 10.0) as i32, kind, ccd, "end"), [peak, m[0], m[1]]);
            }
        }
    }
    let near = |a: [f32; 3], b: [f32; 3]| (a[0] - b[0]).abs() < 0.001 && (a[1] - b[1]).abs() < 0.02 && (a[2] - b[2]).abs() < 0.001;
    for ccd in [true, false] {
        assert!(near(got[&(100, "space", ccd, "end")], got[&(100, "ideal", false, "end")]), "edge landing, Space ccd {ccd} against the ideal without soft CCD");
        let f = got[&(100, "space", ccd, "first")];
        // the first contact is made with the centre over the tile after the step, its normal upright (no kick)
        assert!(f[1] >= 10.0 && f[2] < -0.99, "edge landing: first contact {f:?} (user_data, centre x, normal z)");
        assert!(near(got[&(115, "space", ccd, "end")], got[&(115, "ideal", ccd, "end")]) || got[&(115, "space", ccd, "end")][1] > 30.0, "mid-top landing ccd {ccd}");
    }
}

/// control for defect c (r5_paths_against_plane_floor_ideal, diagonal pressed rolling 0.072 at 26.52): the same glide
/// on two ideals that differ only in the shape behind the same slant (plane floor; the probe's long prism, or the
/// Space's own face piece: the run's slant 1 tile deep, ends cut at 45 degrees), unfiltered. Prints the three
/// distances (Space vs prism, Space vs piece, piece vs prism) for every speed
#[test]
fn r6_diagonal_pressed_rolling_shape_control() {
    use super::review4_probe::grid as g4;
    let r2 = std::f32::consts::FRAC_1_SQRT_2;
    let diag = g4(60, 50, &(0..30).map(|k| (10 + k, 5 + k, '9')).collect::<Vec<_>>());
    let prism = [(10.0f32, 5.0f32), (40.0, 35.0), (40.0, 5.0)];
    // geometry.rs face_piece for the run a (10,5) to b (40,35), n (-r2, r2), t (r2, r2), depth 1
    let back = |p: (f32, f32), along: f32| (p.0 + r2 + r2 * along, p.1 - r2 + r2 * along);
    let piece = [(10.0f32, 5.0f32), (40.0, 35.0), back((40.0, 35.0), -1.0), back((10.0, 5.0), 1.0)];
    let glide = |s: &mut Space, v: f32| -> Vec<[f32; 3]> {
        let (d, nrm) = ([r2, r2], [-r2, r2]);
        let p = [10.0 + r2 * 3.3 - r2 * (BALL_RADIUS + 0.0005), 5.0 + r2 * 3.3 + r2 * (BALL_RADIUS + 0.0005), BALL_RADIUS];
        let h = s.add_ball(p, [d[0] * v, d[1] * v, 0.0]);
        s.w.bodies[h].set_angvel(Vector::new(-d[1] * v / BALL_RADIUS, d[0] * v / BALL_RADIUS, 0.0), true);
        (0..((25.0 / v) / DT) as u32)
            .map(|_| {
                let b = &mut s.w.bodies[h];
                let m = b.mass();
                b.reset_forces(true);
                b.add_force(Vector::new(-nrm[0] * 37.5 * m, -nrm[1] * 37.5 * m, 0.0), true);
                s.step();
                pos(s, h)
            })
            .collect()
    };
    let apart = |a: &[[f32; 3]], b: &[[f32; 3]]| a.iter().zip(b).map(|(p, q)| ((p[0] - q[0]).powi(2) + (p[1] - q[1]).powi(2) + (p[2] - q[2]).powi(2)).sqrt()).fold(0.0f32, f32::max);
    for v in [6.25f32, 18.75, 26.516504, 33.75, 45.961941] {
        let a = glide(&mut Space::from_grid(&diag).0, v);
        let b = glide(&mut ideal(0, &[], &[prism]), v);
        let mut sp = Space::empty();
        sp.w.colliders.insert(ColliderBuilder::new(SharedShape::halfspace(Vector::Z)).friction(WALL_FRICTION).restitution(RESTITUTION));
        let pts: Vec<Vector> = piece.iter().flat_map(|&(x, y)| [Vector::new(x, y, 0.0), Vector::new(x, y, WALL_HEIGHT)]).collect();
        sp.w.colliders.insert(ColliderBuilder::convex_hull(&pts).unwrap().friction(WALL_FRICTION).restitution(RESTITUTION));
        let c = glide(&mut sp, v);
        // the Space without its corner segments, then with only the slant's piece and the floor plane
        let strip = |keep_corners: bool| {
            let (mut s, _) = Space::from_grid(&diag);
            let sup = s.support.clone().unwrap();
            let nf = sup.faces.len() as u128;
            let slant = sup.faces.iter().position(|f| f.dir == 5).unwrap() as u128;
            for &w in &s.walls.clone() {
                let ud = s.w.colliders[w].user_data;
                let corner = ud >= 16 + nf;
                let other_face = ud >= 16 && ud < 16 + nf && ud != 16 + slant;
                if (!keep_corners && corner) || (keep_corners && (corner || other_face)) {
                    s.w.colliders[w].set_enabled(false);
                }
            }
            s
        };
        let e = glide(&mut strip(false), v);
        let f = glide(&mut strip(true), v);
        println!("R6 diag pressed rolling v {v:6.2}: Space vs prism {:.4}, Space vs piece {:.4}, piece vs prism {:.4}; no corners vs prism {:.4}; slant piece only vs prism {:.4}", apart(&a, &b), apart(&a, &c), apart(&c, &b), apart(&e, &b), apart(&f, &b));
        // round 7: the same ideal with the prism inserted before the floor (the solver meets the two contacts in the
        // other order), and with 40 far-away statics inserted first (pairs that never touch: the order the contact
        // graph holds the two real pairs in)
        let mut rev = Space::empty();
        rev.w.colliders.insert(ColliderBuilder::convex_hull(&prism.iter().flat_map(|&(x, y)| [Vector::new(x, y, 0.0), Vector::new(x, y, WALL_HEIGHT)]).collect::<Vec<_>>()).unwrap().friction(WALL_FRICTION).restitution(RESTITUTION));
        rev.w.colliders.insert(ColliderBuilder::new(SharedShape::halfspace(Vector::Z)).friction(WALL_FRICTION).restitution(RESTITUTION));
        let r = glide(&mut rev, v);
        println!("R7 diag pressed rolling v {v:6.2}: ideal (prism first) vs ideal (floor first) {:.4}; Space vs prism-first ideal {:.4}", apart(&r, &b), apart(&a, &r));
        // round 7: the Space builds its planes first, so it meets the probe's floor-first ideal
        assert!(apart(&a, &b) <= 0.0001, "diagonal pressed rolling at {v}: Space {:.4} from the floor-first ideal (bound 0.0001)", apart(&a, &b));
    }
}

/// trace for r3_drop_fast "diag open half" (12.2, 5.8): every phase at 13.4 and 30; the first that is reported out
/// is traced tick by tick
#[test]
#[ignore]
fn r6_trace_drop_fast() {
    let g = g20(&[(12, 5, '9'), (14, 5, ' ')]);
    let mut traced = false;
    for vz in [13.4f32, 30.0] {
        for k in 0..12 {
            let run = |trace: bool| {
                let (mut s, _) = Space::from_grid(&g);
                let h = s.add_ball([12.2, 5.8, 3.0 + k as f32 * vz * DT / 12.0], [0.0, 0.0, -vz]);
                for t in 0..300 {
                    let before = if trace { contacts(&s, h) } else { vec![] };
                    s.step();
                    if s.out.contains(&h) {
                        return Some(t);
                    }
                    let (b, v) = (s.w.bodies[h].translation(), s.w.bodies[h].linvel());
                    if trace && b.z < 1.6 && t < 80 {
                        println!("R6 dropfast {vz} k{k} {t}: p ({:.4} {:.4} {:.4}) v ({:.3} {:.3} {:.3}) before {before:?} after {:?}", b.x, b.y, b.z, v.x, v.y, v.z, contacts(&s, h));
                    }
                }
                None
            };
            let out = run(false);
            println!("R6 dropfast {vz} k{k}: out at tick {out:?}");
            if out.is_some() && !traced {
                traced = true;
                run(true);
            }
        }
    }
}

/// the Space of a map with the rim's swept test following `ticks` ticks of path (0: no rim rule)
fn space_rim(g: &[Vec<char>], ticks: f32) -> Space {
    let (mut s, _) = Space::from_grid(g);
    let mut sup = (**s.support.as_ref().unwrap()).clone();
    sup.rim_ticks = ticks;
    s.support = Some(std::sync::Arc::new(sup));
    s
}

/// review4_probe's glide (a press of m*37.5 toward `press` every tick), whole path
fn glide4(s: &mut Space, p: [f32; 3], d: [f32; 2], v: f32, vz0: f32, press: [f32; 2], ticks: u32) -> Vec<[f32; 3]> {
    let h = s.add_ball(p, [d[0] * v, d[1] * v, vz0]);
    s.w.bodies[h].set_angvel(Vector::new(-d[1] * v / BALL_RADIUS, d[0] * v / BALL_RADIUS, 0.0), true);
    (0..ticks)
        .map(|_| {
            let b = &mut s.w.bodies[h];
            let m = b.mass();
            b.reset_forces(true);
            b.add_force(Vector::new(press[0] * 37.5 * m, press[1] * 37.5 * m, 0.0), true);
            s.step();
            pos(s, h)
        })
        .collect()
}

/// control for r4_along_a_seamed_wall_face and r4_along_a_diagonal_run, pressed jumps: the Space against the probe's
/// ideal (cuboid floor) and against two other ideals of the same map (plane floor; for the diagonal also the map's own
/// shape, one prism per '9' tile, where the probe's ideal is one long triangle 30 tiles deep): the most apart of each
/// pair, and the first tick two paths are 0.05 apart with both positions
#[test]
#[ignore]
fn r7_along_pressed_jump_control() {
    use super::review4_probe::{grid as g4, rect};
    let speeds = [6.25f32, 18.75, 26.516504, 33.75, 45.961941];
    let first_apart = |a: &[[f32; 3]], b: &[[f32; 3]]| a.iter().zip(b).enumerate().find(|(_, (p, q))| ((p[0] - q[0]).powi(2) + (p[1] - q[1]).powi(2) + (p[2] - q[2]).powi(2)).sqrt() > 0.05).map(|(t, (p, q))| (t, *p, *q));
    let apart = |a: &[[f32; 3]], b: &[[f32; 3]]| a.iter().zip(b).map(|(p, q)| ((p[0] - q[0]).powi(2) + (p[1] - q[1]).powi(2) + (p[2] - q[2]).powi(2)).sqrt()).fold(0.0f32, f32::max);
    // seamed face
    let mut cells = vec![];
    let mut walls = vec![(10.0f32, 11.0f32, 5.0f32, 46.0f32)];
    for y in 5..46usize {
        let w = 46 - y;
        cells.extend(rect(10, 10 + w, y, y + 1, '#'));
        if w > 1 {
            walls.push((11.0, (10 + w) as f32, y as f32, y as f32 + 1.0));
        }
    }
    let g = g4(70, 60, &cells);
    for &v in &speeds {
        let ticks = ((30.0 / v) / DT) as u32;
        let p = [10.0 - BALL_RADIUS - 0.0005, 7.3, BALL_RADIUS + 0.001];
        let run = |s: &mut Space| glide4(s, p, [0.0, 1.0], v, JUMP_SPEED, [1.0, 0.0], ticks);
        let sp = run(&mut Space::from_grid(&g).0);
        let cu = run(&mut ideal(1, &walls, &[]));
        let pl = run(&mut ideal(0, &walls, &[]));
        let (r2t, r0) = (run(&mut space_rim(&g, 2.0)), run(&mut space_rim(&g, 0.0)));
        println!("R7 along seamed jump v {v:6.2}: Space-cuboid {:.4} Space-plane {:.4} cuboid-plane {:.4}; rim 2 ticks-cuboid {:.4} no rim rule-cuboid {:.4}; first apart Space-cuboid {:?} cuboid-plane {:?}", apart(&sp, &cu), apart(&sp, &pl), apart(&cu, &pl), apart(&r2t, &cu), apart(&r0, &cu), first_apart(&sp, &cu), first_apart(&cu, &pl));
    }
    // diagonal run
    let r2 = std::f32::consts::FRAC_1_SQRT_2;
    let cells: Vec<(usize, usize, char)> = (0..30).map(|k| (10 + k, 5 + k, '9')).collect();
    let g = g4(60, 50, &cells);
    let long = [(10.0f32, 5.0f32), (40.0, 35.0), (40.0, 5.0)];
    let tiles: Vec<[(f32, f32); 3]> = (0..30).map(|k| geometry::diag('9', 10 + k, 5 + k).0.map(|(x, y)| (x as f32, y as f32))).collect();
    let (u, n) = ([r2, r2], [-r2, r2]);
    for &v in &speeds {
        let ticks = ((25.0 / v) / DT) as u32;
        let p = [10.0 + u[0] * 3.3 + n[0] * (BALL_RADIUS + 0.0005), 5.0 + u[1] * 3.3 + n[1] * (BALL_RADIUS + 0.0005), BALL_RADIUS + 0.001];
        let run = |s: &mut Space| glide4(s, p, u, v, JUMP_SPEED, [-n[0], -n[1]], ticks);
        let sp = run(&mut Space::from_grid(&g).0);
        let cu = run(&mut ideal(1, &[], &[long]));
        let pl = run(&mut ideal(0, &[], &[long]));
        let tl = run(&mut ideal(1, &[], &tiles));
        let (r2t, r0) = (run(&mut space_rim(&g, 2.0)), run(&mut space_rim(&g, 0.0)));
        println!("R7 along diag jump v {v:6.2}: Space-probe {:.4} Space-plane {:.4} Space-tiles {:.4} probe-plane {:.4} probe-tiles {:.4}; rim 2 ticks-probe {:.4} no rim rule-probe {:.4}; first apart Space-probe {:?} probe-tiles {:?} Space-tiles {:?}", apart(&sp, &cu), apart(&sp, &pl), apart(&sp, &tl), apart(&cu, &pl), apart(&cu, &tl), apart(&r2t, &cu), apart(&r0, &cu), first_apart(&sp, &cu), first_apart(&cu, &tl), first_apart(&sp, &tl));
    }
}

/// trace for defect c: which statics touch a ball pressed rolling along a run of '9' tiles (r5_paths' case), how many
/// ticks each, with the face's direction and the centre's (s, d) the first time
#[test]
#[ignore]
fn r7_trace_diagonal_pressed_contacts() {
    use super::review4_probe::grid as g4;
    let r2 = std::f32::consts::FRAC_1_SQRT_2;
    let g = g4(60, 50, &(0..30).map(|k| (10 + k, 5 + k, '9')).collect::<Vec<_>>());
    for v in [6.25f32, 26.516504] {
        let (mut s, _) = Space::from_grid(&g);
        let sup = s.support.clone().unwrap();
        let (d, nrm) = ([r2, r2], [-r2, r2]);
        let p = [10.0 + r2 * 3.3 - r2 * (BALL_RADIUS + 0.0005), 5.0 + r2 * 3.3 + r2 * (BALL_RADIUS + 0.0005), BALL_RADIUS];
        let h = s.add_ball(p, [d[0] * v, d[1] * v, 0.0]);
        s.w.bodies[h].set_angvel(Vector::new(-d[1] * v / BALL_RADIUS, d[0] * v / BALL_RADIUS, 0.0), true);
        let mut seen: std::collections::BTreeMap<u128, (u32, String)> = Default::default();
        for t in 0..((25.0 / v) / DT) as u32 {
            let b = &mut s.w.bodies[h];
            let m = b.mass();
            b.reset_forces(true);
            b.add_force(Vector::new(-nrm[0] * 37.5 * m, -nrm[1] * 37.5 * m, 0.0), true);
            s.step();
            let q = pos(&s, h);
            for c in contacts(&s, h) {
                let e = seen.entry(c.0).or_insert((0, String::new()));
                e.0 += 1;
                if e.1.is_empty() {
                    let i = c.0 as usize - 16;
                    let what = sup.faces.get(i).map_or(format!("corner {:?}", sup.corners.get(i - sup.faces.len()).map(|c| c.0)), |f| {
                        let (px, py) = (q[0] - f.a[0] as f32, q[1] - f.a[1] as f32);
                        format!("face dir {} a {:?} s {:.3} d {:.3}", f.dir, f.a, px * f.t[0] + py * f.t[1], px * f.n[0] + py * f.n[1])
                    });
                    e.1 = if c.0 >= 16 { format!("tick {t} {what} normal {:?} dist {:.4} imp {:.4}", c.1, c.2, c.3) } else { format!("tick {t}") };
                }
            }
        }
        println!("R7 diag contacts v {v}: {seen:?}");
    }
}

/// control for r3_drop_fast "diag open half" (12.2, 5.8, the ball overlapping the slant by 0.051): the sideways speed
/// the slant's top edge gives the falling ball and where it is after the probe's 300 ticks, on the Space and on the
/// ideal (the probe's 20 x 20 map has no wall around it; the ideal's floor is 600 wide): a ball whose ideal end is off
/// the 20 x 20 map would leave the map there too, which r3_drop_fast counts as "through the floor"
#[test]
fn r7_drop_fast_edge_kick_control() {
    let g = g20(&[(12, 5, '9'), (14, 5, ' ')]);
    let off = |e: [f32; 3]| !(0.0..20.0).contains(&e[0]) || !(0.0..20.0).contains(&e[1]);
    for vz in [13.4f32, 30.0] {
        let mut rows = vec![];
        let mut ideal_off = 0;
        let mut space_out = 0;
        for k in 0..12 {
            let z0 = 3.0 + k as f32 * vz * DT / 12.0;
            let mut row = vec![];
            for (i, mut s) in [Space::from_grid(&g).0, ideal(0, &[], &[[(12.0, 5.0), (13.0, 5.0), (13.0, 6.0)]]), ideal(1, &[], &[[(12.0, 5.0), (13.0, 5.0), (13.0, 6.0)]])].into_iter().enumerate() {
                let h = s.add_ball([12.2, 5.8, z0], [0.0, 0.0, -vz]);
                let mut kick = 0.0f32;
                let mut out_at = None;
                for t in 0..300 {
                    s.step();
                    if s.out.contains(&h) {
                        out_at.get_or_insert(t);
                        break;
                    }
                    let v = s.w.bodies[h].linvel();
                    kick = kick.max((v.x * v.x + v.y * v.y).sqrt());
                }
                let e = pos(&s, h);
                if i == 0 && out_at.is_some() {
                    space_out += 1;
                }
                if i > 0 && off(e) {
                    ideal_off += 1;
                }
                row.push(format!("{} kick {kick:.3} end ({:.2} {:.2} {:.3}) out {out_at:?}", ["space", "plane", "cuboid"][i], e[0], e[1], e[2]));
            }
            rows.push(row.join(" | "));
        }
        println!("R7 drop fast edge kick vz {vz}: Space out {space_out} of 12, ideal ends off the map {ideal_off} of 24\n  {}", rows.join("\n  "));
        assert!(ideal_off == 24, "the ideal keeps a kicked ball on the 20 x 20 map: the probe's claim would hold");
    }
}

#[test]
fn r7_wall_top_edge_owner_rule() {
    let mut g = vec![vec!['.'; 30]; 30];
    for row in g.iter_mut().take(13).skip(8) {
        for c in row.iter_mut().take(13).skip(10) {
            *c = '#';
        }
    }
    let h_peak = JUMP_SPEED * JUMP_SPEED / (2.0 * GRAVITY);
    let mut bad = vec![];
    for x0 in [9.9f32, 9.95, 10.05, 10.1] {
        let (mut s, _) = Space::from_grid(&g);
        let h = s.add_ball([x0, 10.5, 1.0 + BALL_RADIUS + h_peak], [0.0, 0.0, 0.0]);
        let (mut wide, mut most) = (0.0f32, 0.0f32);
        for _ in 0..240 {
            s.step();
            let v = s.w.bodies[h].linvel();
            wide = wide.max(v.y.abs());
            most = most.max(v.x.abs());
        }
        let e = pos(&s, h);
        println!("R7 edge rule x {x0}: end ({:.4} {:.4} {:.4}), most |vy| {wide:.5}, most |vx| {most:.3}", e[0], e[1], e[2]);
        for (name, band_rim) in [("side piece over the band (control)", false), ("ideal (one cuboid)", true)] {
            let mut c = if band_rim {
                let mut c = ideal(1, &[(10.0, 13.0, 8.0, 13.0)], &[]);
                c.support = None;
                c
            } else {
                let (mut c, _) = Space::from_grid(&g);
                let mut sup = (**c.support.as_ref().unwrap()).clone();
                sup.band_rim = false;
                c.support = Some(std::sync::Arc::new(sup));
                c
            };
            let hc = c.add_ball([x0, 10.5, 1.0 + BALL_RADIUS + h_peak], [0.0, 0.0, 0.0]);
            let mut most = 0.0f32;
            for _ in 0..240 {
                c.step();
                most = most.max(c.w.bodies[hc].linvel().x.abs());
            }
            let ec = pos(&c, hc);
            println!("R7 edge rule x {x0} {name}: end ({:.4} {:.4} {:.4}), most |vx| {most:.3}", ec[0], ec[1], ec[2]);
        }
        let ok = if x0 >= 10.0 { (e[0] - x0).abs() < 0.01 && (e[2] - 1.0 - BALL_RADIUS).abs() < 0.01 } else { e[0] < 10.0 - BALL_RADIUS + 0.01 && (e[2] - BALL_RADIUS).abs() < 0.02 };
        if !ok || (e[1] - 10.5).abs() > 0.001 || wide > 0.01 {
            bad.push(format!("x {x0}: end {e:?} most |vy| {wide}"));
        }
    }
    assert!(bad.is_empty(), "{bad:#?}");
}

/// trace for r4_along_a_seamed_wall_face's pressed jump at 18.75: the Space and the probe's ideal tick by tick (position,
/// velocity, contacts: user_data in the Space, collider index in the ideal)
#[test]
#[ignore]
fn r7_trace_along_seamed() {
    use super::review4_probe::{grid as g4, rect};
    let mut cells = vec![];
    let mut walls = vec![(10.0f32, 11.0f32, 5.0f32, 46.0f32)];
    for y in 5..46usize {
        let w = 46 - y;
        cells.extend(rect(10, 10 + w, y, y + 1, '#'));
        if w > 1 {
            walls.push((11.0, (10 + w) as f32, y as f32, y as f32 + 1.0));
        }
    }
    let g = g4(70, 60, &cells);
    let v = 18.75f32;
    let p = [10.0 - BALL_RADIUS - 0.0005, 7.3, BALL_RADIUS + 0.001];
    let mut sp = Space::from_grid(&g).0;
    let mut cu = ideal(1, &walls, &[]);
    let hs = sp.add_ball(p, [0.0, v, JUMP_SPEED]);
    let hc = cu.add_ball(p, [0.0, v, JUMP_SPEED]);
    for s in [&mut sp, &mut cu] {
        let h = s.w.bodies.iter().next().unwrap().0;
        s.w.bodies[h].set_angvel(Vector::new(-v / BALL_RADIUS, 0.0, 0.0), true);
    }
    for t in 0..42 {
        for (s, h) in [(&mut sp, hs), (&mut cu, hc)] {
            let b = &mut s.w.bodies[h];
            let m = b.mass();
            b.reset_forces(true);
            b.add_force(Vector::new(37.5 * m, 0.0, 0.0), true);
            s.step();
        }
        let line = |s: &Space, h: RigidBodyHandle, space: bool| {
            let (b, v, w) = (s.w.bodies[h].translation(), s.w.bodies[h].linvel(), s.w.bodies[h].angvel());
            let c: Vec<_> = contacts(s, h).into_iter().filter(|c| c.3 != 0.0 || c.2 < 0.01).map(|c| (if space { c.0 } else { 999 }, c.1.map(|k| (k * 100.0).round() / 100.0), (c.2 * 1e4).round() / 1e4, (c.3 * 1e3).round() / 1e3)).collect();
            format!("p ({:.4} {:.4} {:.4}) v ({:.3} {:.3} {:.3}) w ({:.2} {:.2} {:.2}) {c:?}", b.x, b.y, b.z, v.x, v.y, v.z, w.x, w.y, w.z)
        };
        println!("R7 along t {t}: Space {}\n                ideal {}", line(&sp, hs, true), line(&cu, hc, false));
    }
}

/// control for the r4_along pressed jump's landing on the wall top (tick 37 of r7_trace_along_seamed): the same
/// ball state over a wide block of wall (x 10..40, y 5..45) on the Space and the ideal (cuboid floor, one cuboid
/// block), with and without its spin and its horizontal speed: the landing tick's height and every contact the tick
/// before (speculative ones too)
#[test]
#[ignore]
fn r7_top_landing_control() {
    use super::review4_probe::{grid as g4, rect};
    let g = g4(70, 60, &rect(10, 40, 5, 45, '#'));
    for (name, v, w) in [("as traced", [20.156f32, 17.429, -4.458], [-39.47f32, 2.75, -6.92]), ("no spin", [20.156, 17.429, -4.458], [0.0, 0.0, 0.0]), ("no x", [0.0, 17.429, -4.458], [-39.47, 2.75, -6.92]), ("straight down", [0.0, 0.0, -4.458], [0.0, 0.0, 0.0])] {
        for kind in ["space", "ideal"] {
            let mut s = if kind == "space" { Space::from_grid(&g).0 } else { ideal(1, &[(10.0, 40.0, 5.0, 45.0)], &[]) };
            let h = s.add_ball([14.9857, 18.1009, 1.5243], v);
            s.w.bodies[h].set_angvel(Vector::new(w[0], w[1], w[2]), true);
            s.step();
            let c0 = contacts(&s, h);
            let p0 = pos(&s, h);
            s.step();
            println!("R7 top landing {name:13} {kind}: after tick 0 z {:.4} contacts {c0:?}; after tick 1 z {:.4} contacts {:?}", p0[2], pos(&s, h)[2], contacts(&s, h));
        }
    }
}

/// round 8 control for r7_top_landing_control: the traced landing state (and the same 1.0 lower onto the floor) on
/// each surface: the Space (filtered plane), a bare halfspace (no hook), a cuboid; spin as traced, none, only its
/// horizontal part, only its z part; ball friction as built and 0. Prints z and vz after each of 3 ticks and the
/// first tick's contacts. Asserts: the Space equals the bare halfspace bit for bit (the filter and the plane are not the
/// cause), on the top and on the floor; its ball moves as its velocity says (x 1.000); with xy spin the cuboid's ball
/// moves under 0.9 of its velocity in x on the landing tick (velocity unchanged): the box reference's own lag
#[test]
fn r8_spin_landing_control() {
    use super::review4_probe::{grid as g4, rect};
    let block = g4(70, 60, &rect(10, 40, 5, 45, '#'));
    let open = g4(70, 60, &[]);
    let (p, v) = ([14.9857f32, 18.1009, 1.5243], [20.156f32, 17.429, -4.458]);
    for (lvl, dz) in [("top", 0.0f32), ("floor", -WALL_HEIGHT)] {
        for (sname, w) in [("as traced", [-39.47f32, 2.75, -6.92]), ("none", [0.0, 0.0, 0.0]), ("xy only", [-39.47, 2.75, 0.0]), ("z only", [0.0, 0.0, -6.92])] {
            for fr in [FLOOR_FRICTION, 0.0] {
                let mut rows = vec![];
                let mut got: Vec<([f32; 3], f32)> = vec![];
                for kind in ["space", "halfspace", "cuboid"] {
                    let mut s = match (kind, lvl) {
                        ("space", "top") => Space::from_grid(&block).0,
                        ("space", _) => Space::from_grid(&open).0,
                        ("halfspace", _) => {
                            let mut s = Space::empty();
                            let c = ColliderBuilder::new(SharedShape::halfspace(Vector::Z)).translation(Vector::new(0.0, 0.0, WALL_HEIGHT + dz));
                            s.w.colliders.insert(c.friction(WALL_FRICTION).restitution(RESTITUTION));
                            s
                        }
                        _ => {
                            let mut s = Space::empty();
                            let c = ColliderBuilder::cuboid(15.0, 20.0, 0.5).translation(Vector::new(25.0, 25.0, WALL_HEIGHT + dz - 0.5));
                            s.w.colliders.insert(c.friction(WALL_FRICTION).restitution(RESTITUTION));
                            s
                        }
                    };
                    let h = s.add_ball([p[0], p[1], p[2] + dz], v);
                    s.w.bodies[h].set_angvel(Vector::new(w[0], w[1], w[2]), true);
                    let bc = s.w.bodies[h].colliders()[0];
                    s.w.colliders[bc].set_friction(fr);
                    let mut zs = vec![];
                    let mut c0 = vec![];
                    for t in 0..3 {
                        let vel = |s: &Space| { let l = s.w.bodies[h].linvel(); [l.x, l.y, l.z] };
                        let (q0, v0) = (pos(&s, h), vel(&s));
                        s.step();
                        if t == 0 {
                            c0 = contacts(&s, h);
                            // the tick's move against its own velocity (start and end mean): 1.0 is a position that follows velocity
                            let (q1, v1) = (pos(&s, h), vel(&s));
                            let ratio = |k: usize, a: f32, b: f32| (q1[k] - q0[k]) / ((a + b) * 0.5 * DT);
                            got.push((q1, ratio(0, v0[0], v1[0])));
                            zs.push(format!("tick 0 move/velocity x {:.3} y {:.3} z {:.3}", ratio(0, v0[0], v1[0]), ratio(1, v0[1], v1[1]), ratio(2, v0[2], v1[2])));
                        }
                        let b = &s.w.bodies[h];
                        zs.push(format!("z {:.4} vz {:.3} vxy ({:.3} {:.3}) w ({:.2} {:.2} {:.2})", b.translation().z - dz, b.linvel().z, b.linvel().x, b.linvel().y, b.angvel().x, b.angvel().y, b.angvel().z));
                    }
                    rows.push(format!("{kind:9}: {} | c0 {c0:?}", zs.join(" ; ")));
                }
                println!("R8 spin landing {lvl} spin {sname} ball friction {fr}:\n  {}", rows.join("\n  "));
                assert_eq!(got[0].0, got[1].0, "{lvl} {sname} {fr}: the Space against a bare halfspace");
                // with xy spin no contact acts on the landing tick (velocity unchanged), so a position that follows
                // velocity moves exactly 1.0 of it; without, the contact changes the velocity inside the tick
                if w[0] != 0.0 {
                    assert!((got[0].1 - 1.0).abs() < 0.001, "{lvl} {sname} {fr}: the Space's move against its velocity {}", got[0].1);
                    assert!(got[2].1 < 0.9, "{lvl} {sname} {fr}: the cuboid's move against its velocity {}", got[2].1);
                }
            }
        }
    }
}

/// round 8 trace for r5_paths "diagonal run jump press false v 6.25" (2.25 from the plane-floor ideal): the Space and
/// that ideal tick by tick from 2 ticks before the paths are 0.001 apart to 12 after (position, velocity, spin,
/// contacts: user_data in the Space, collider index in the ideal), then every 20th tick
#[test]
#[ignore]
fn r8_trace_diag_jump() {
    use super::review4_probe::grid as g4;
    let r2 = std::f32::consts::FRAC_1_SQRT_2;
    let g = g4(60, 50, &(0..30).map(|k| (10 + k, 5 + k, '9')).collect::<Vec<_>>());
    let long = [(10.0f32, 5.0f32), (40.0, 35.0), (40.0, 5.0)];
    let v = 6.25f32;
    let p = [10.0 + r2 * 3.3 - r2 * (BALL_RADIUS + 0.0005), 5.0 + r2 * 3.3 + r2 * (BALL_RADIUS + 0.0005), BALL_RADIUS + 0.001];
    let mut sp = Space::from_grid(&g).0;
    let mut pl = ideal(0, &[], &[long]);
    let mut hs = vec![];
    for s in [&mut sp, &mut pl] {
        let h = s.add_ball(p, [r2 * v, r2 * v, JUMP_SPEED]);
        s.w.bodies[h].set_angvel(Vector::new(-r2 * v / BALL_RADIUS, r2 * v / BALL_RADIUS, 0.0), true);
        hs.push(h);
    }
    let line = |s: &Space, h: RigidBodyHandle, space: bool| {
        let (b, v, w) = (s.w.bodies[h].translation(), s.w.bodies[h].linvel(), s.w.bodies[h].angvel());
        let off = (b.y - b.x + 5.0) * r2;
        let c: Vec<_> = contacts(s, h).into_iter().filter(|c| c.3 != 0.0 || c.2 < 0.01).map(|c| (if space { c.0 } else { 999 }, c.1.map(|k| (k * 1000.0).round() / 1000.0), (c.2 * 1e4).round() / 1e4, (c.3 * 1e3).round() / 1e3)).collect();
        format!("p ({:.4} {:.4} {:.4}) off slant {off:.4} v ({:.3} {:.3} {:.3}) w ({:.2} {:.2} {:.2}) {c:?}", b.x, b.y, b.z, v.x, v.y, v.z, w.x, w.y, w.z)
    };
    let mut split: Option<u32> = None;
    let mut hist: std::collections::VecDeque<String> = Default::default();
    for t in 0..((25.0 / v) / DT) as u32 {
        sp.step();
        pl.step();
        let (a, b) = (pos(&sp, hs[0]), pos(&pl, hs[1]));
        let d = ((a[0] - b[0]).powi(2) + (a[1] - b[1]).powi(2) + (a[2] - b[2]).powi(2)).sqrt();
        let row = format!("R8 diag jump t {t} apart {d:.5}: Space {}\n                      ideal {}", line(&sp, hs[0], true), line(&pl, hs[1], false));
        if split.is_none() && d > 0.001 {
            split = Some(t);
            for r in hist.drain(..) {
                println!("{r}");
            }
        }
        match split {
            Some(s0) if t <= s0 + 12 || t % 20 == 0 => println!("{row}"),
            None => {
                hist.push_back(row);
                if hist.len() > 2 {
                    hist.pop_front();
                }
            }
            _ => {}
        }
    }
    println!("R8 diag jump: first 0.001 apart at tick {split:?}");
}

/// round 8 control for r3_rest_600 "diag open half" (12.3, 5.75 in a '9' tile under a '#': the ball starts 0.157 into
/// the slant and 0.25 into the wall above, a 45 degree wedge): the end height, overlap and sleep on the Space and on
/// the ideal (plane floor, the '#' as a cuboid, the '9' as a prism) built floor first and walls first, ball friction as
/// built and 0
#[test]
#[ignore]
fn r8_rest_wedge_control() {
    let g = g20(&[(12, 5, '9'), (12, 6, '#')]);
    let tri = [(12.0f32, 5.0f32), (13.0, 5.0), (13.0, 6.0)];
    for fr in [FLOOR_FRICTION, 0.0] {
        for kind in ["space", "ideal floor first", "ideal walls first"] {
            let mut s = match kind {
                "space" => Space::from_grid(&g).0,
                "ideal floor first" => ideal(0, &[(12.0, 13.0, 6.0, 7.0)], &[tri]),
                _ => {
                    let mut s = Space::empty();
                    let c = ColliderBuilder::cuboid(0.5, 0.5, WALL_HEIGHT * 0.5).translation(Vector::new(12.5, 6.5, WALL_HEIGHT * 0.5));
                    s.w.colliders.insert(c.friction(WALL_FRICTION).restitution(RESTITUTION));
                    let pts: Vec<Vector> = tri.iter().flat_map(|&(x, y)| [Vector::new(x, y, 0.0), Vector::new(x, y, WALL_HEIGHT)]).collect();
                    s.w.colliders.insert(ColliderBuilder::convex_hull(&pts).unwrap().friction(WALL_FRICTION).restitution(RESTITUTION));
                    s.w.colliders.insert(ColliderBuilder::new(SharedShape::halfspace(Vector::Z)).friction(WALL_FRICTION).restitution(RESTITUTION));
                    s
                }
            };
            let h = s.add_ball([12.3, 5.75, BALL_RADIUS], [0.0, 0.0, 0.0]);
            let bc = s.w.bodies[h].colliders()[0];
            s.w.colliders[bc].set_friction(fr);
            let mut low = f32::MAX;
            let mut asleep_at = None;
            for t in 0..600 {
                s.step();
                low = low.min(pos(&s, h)[2]);
                if asleep_at.is_none() && s.w.bodies[h].is_sleeping() {
                    asleep_at = Some(t);
                }
            }
            let e = pos(&s, h);
            let (slant, wall) = ((e[0] - e[1] - 7.0).abs() * std::f32::consts::FRAC_1_SQRT_2, 6.0 - e[1]);
            println!("R8 rest wedge {kind:18} ball friction {fr}: end ({:.4} {:.4} {:.5}) z-r {:.5} lowest z-r {:.5} overlap slant {:.4} wall {:.4} asleep at {asleep_at:?}", e[0], e[1], e[2], e[2] - BALL_RADIUS, low - BALL_RADIUS, BALL_RADIUS - slant, BALL_RADIUS - wall);
        }
    }
}

/// round 8 control for r5_paths "diagonal run jump press false v 6.25": the unpressed jump comes down past the slant's
/// top edge with its side 0.0005 off the slant (the edge is never reached); the plane-floor ideal is kicked off the
/// slant by a speculative rim contact a tick before (r8_trace_diag_jump, tick 44, gap 0.052). Distances from the
/// Space to that ideal with soft CCD on and off, to the ideal with the prism's restitution 0 (Min), and from the
/// Space with soft CCD off and with the rim over 2 ticks, at every speed
#[test]
#[ignore]
fn r8_diag_jump_reference_control() {
    use super::review4_probe::grid as g4;
    let r2 = std::f32::consts::FRAC_1_SQRT_2;
    let g = g4(60, 50, &(0..30).map(|k| (10 + k, 5 + k, '9')).collect::<Vec<_>>());
    let long = [(10.0f32, 5.0f32), (40.0, 35.0), (40.0, 5.0)];
    let apart = |a: &[[f32; 3]], b: &[[f32; 3]]| a.iter().zip(b).map(|(p, q)| ((p[0] - q[0]).powi(2) + (p[1] - q[1]).powi(2) + (p[2] - q[2]).powi(2)).sqrt()).fold(0.0f32, f32::max);
    for v in [6.25f32, 18.75, 26.516504, 33.75, 45.961941] {
        let p = [10.0 + r2 * 3.3 - r2 * (BALL_RADIUS + 0.0005), 5.0 + r2 * 3.3 + r2 * (BALL_RADIUS + 0.0005), BALL_RADIUS + 0.001];
        let run = |s: &mut Space, ccd: bool| {
            let h = s.add_ball(p, [r2 * v, r2 * v, JUMP_SPEED]);
            s.w.bodies[h].set_angvel(Vector::new(-r2 * v / BALL_RADIUS, r2 * v / BALL_RADIUS, 0.0), true);
            if !ccd {
                s.w.bodies[h].set_soft_ccd_prediction(0.0);
            }
            (0..((25.0 / v) / DT) as u32).map(|_| {
                s.step();
                pos(s, h)
            }).collect::<Vec<_>>()
        };
        let sp = run(&mut Space::from_grid(&g).0, true);
        let sp_no = run(&mut Space::from_grid(&g).0, false);
        let sp_r2 = run(&mut space_rim(&g, 2.0), true);
        let id = run(&mut ideal(0, &[], &[long]), true);
        let id_no = run(&mut ideal(0, &[], &[long]), false);
        let mut id_e0 = ideal(0, &[], &[long]);
        let hs: Vec<ColliderHandle> = id_e0.w.colliders.iter().map(|(h, _)| h).collect();
        for c in hs {
            id_e0.w.colliders[c].set_restitution(0.0);
            id_e0.w.colliders[c].set_restitution_combine_rule(CoefficientCombineRule::Min);
        }
        let id_e0 = run(&mut id_e0, true);
        let e = |a: &[[f32; 3]]| a[a.len() - 1];
        println!("R8 diag jump ref v {v:6.2}: Space-ideal {:.4} Space-ideal no ccd {:.4} Space-ideal e0 {:.4} | Space no ccd-ideal no ccd {:.4} Space rim 2-ideal {:.4} | ideal-ideal e0 {:.4} | ends Space {:?} ideal {:?} ideal no ccd {:?} ideal e0 {:?}", apart(&sp, &id), apart(&sp, &id_no), apart(&sp, &id_e0), apart(&sp_no, &id_no), apart(&sp_r2, &id), apart(&id, &id_e0), e(&sp), e(&id), e(&id_no), e(&id_e0));
    }
}

/// round 9: the build order (geometry::ORDER) is kept. With it, a ball resting in r3_rest_600's wedge (a '9' slant under a
/// '#') stays within 0.005 of the floor over 600 ticks and a ball pressed rolling along a slant equals the floor-first
/// ideal (round 7, bound 0.0001) at 26.52 and 45.96; round 8's order (faces before walls) sinks in the wedge (control:
/// the test can see the order). Box 1, round 9 trace: ORDER -0.00094; round 8's order -0.01158; planes last -0.01966
#[test]
fn r9_build_order() {
    use super::geometry::{build_in, Part::*, ORDER};
    use super::review4_probe::grid as g4;
    assert_eq!(ORDER, [Floor, Top, Walls, Slabs, Faces, Corners], "geometry::ORDER changed: rerun this test's measurements");
    let r2 = std::f32::consts::FRAC_1_SQRT_2;
    let g = g20(&[(12, 5, '9'), (12, 6, '#')]);
    let diag = g4(60, 50, &(0..30).map(|k| (10 + k, 5 + k, '9')).collect::<Vec<_>>());
    let prism = [(10.0f32, 5.0f32), (40.0, 35.0), (40.0, 5.0)];
    let glide = |s: &mut Space, v: f32| -> Vec<[f32; 3]> {
        let p = [10.0 + r2 * 3.3 - r2 * (BALL_RADIUS + 0.0005), 5.0 + r2 * 3.3 + r2 * (BALL_RADIUS + 0.0005), BALL_RADIUS];
        let h = s.add_ball(p, [r2 * v, r2 * v, 0.0]);
        s.w.bodies[h].set_angvel(Vector::new(-r2 * v / BALL_RADIUS, r2 * v / BALL_RADIUS, 0.0), true);
        (0..((25.0 / v) / DT) as u32).map(|_| {
            let b = &mut s.w.bodies[h];
            let m = b.mass();
            b.reset_forces(true);
            b.add_force(Vector::new(r2 * 37.5 * m, -r2 * 37.5 * m, 0.0), true);
            s.step();
            pos(s, h)
        }).collect()
    };
    let apart = |a: &[[f32; 3]], b: &[[f32; 3]]| a.iter().zip(b).map(|(p, q)| ((p[0] - q[0]).powi(2) + (p[1] - q[1]).powi(2) + (p[2] - q[2]).powi(2)).sqrt()).fold(0.0f32, f32::max);
    let wedge = |o: &[super::geometry::Part]| {
        let (mut s, _) = build_in(&g, o);
        let h = s.add_ball([12.3, 5.75, BALL_RADIUS], [0.0, 0.0, 0.0]);
        let mut low = f32::MAX;
        for _ in 0..600 {
            s.step();
            low = low.min(pos(&s, h)[2]);
        }
        low - BALL_RADIUS
    };
    let (now, r8) = (wedge(&ORDER), wedge(&[Floor, Top, Faces, Corners, Walls, Slabs]));
    let pr: Vec<f32> = [26.516504f32, 45.961941].iter().map(|&v| apart(&glide(&mut build_in(&diag, &ORDER).0, v), &glide(&mut ideal(0, &[], &[prism]), v))).collect();
    println!("R9 build order: wedge lowest z-r {now:.5} (round 8's order {r8:.5}); pressed roll vs floor-first ideal {pr:?}");
    assert!(now.abs() <= 0.005, "wedge sinks {now:.5} with ORDER (bound 0.005)");
    assert!(r8.abs() > 0.005, "control: round 8's order no longer sinks in the wedge ({r8:.5}): the test no longer sees the order");
    assert!(pr.iter().all(|&d| d <= 0.0001), "pressed roll off the floor-first ideal: {pr:?}");
}
