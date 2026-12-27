//! The room's world from its map, in Rust: physics.ts createWorld's walls (the map's traced loops as
//! closed chains, mapgrid.rs) and B3World.buildShapes' chains (a capsule of planck's skin per edge, with planck's ghost
//! vertices for the chain joins), as the same physics calls the TypeScript room makes. `tb-rooms walls <trace>...`
//! checks them, call by call, against recorded rooms' setups.
use crate::mapgrid::{trace_walls, P};

/// planck's skin on edges and chains: 2 × Settings.linearSlop (b2/world.ts planckSkin)
pub const SKIN: f64 = 0.01;
pub const CAT_WALL: f64 = 1.0;

/// a physics call as the trace records it: the name and its arguments as JavaScript numbers
#[derive(Clone, Debug, PartialEq)]
pub struct Call {
    pub name: &'static str,
    pub a: Vec<f64>,
}

/// one wall edge's ghost data (b2/world.ts shapeEdge: p, q, v0, v3, has v0, has v3)
pub type Edge = [f64; 10];

/// the walls body: its creation, the chain fixture's def, and per edge a def and a capsule; with each capsule's edge
/// data (in order of the shapes made). `body`: the handle the body will get (the calls' handle arguments).
pub fn wall_calls(world: f64, body: f64, loops: &[Vec<P>], friction: f64, restitution: f64) -> (Vec<Call>, Vec<Edge>) {
    let lf: Vec<Vec<(f64, f64)>> = loops.iter().map(|lp| lp.iter().map(|p| (p.0 as f64, p.1 as f64)).collect()).collect();
    wall_calls_f(world, body, &lf, friction, restitution)
}
/// wall_calls for loops whose points need not be whole (a map with wall pieces: wallpieces.rs)
pub fn wall_calls_f(world: f64, body: f64, loops: &[Vec<(f64, f64)>], friction: f64, restitution: f64) -> (Vec<Call>, Vec<Edge>) {
    let mut c = vec![Call { name: "tb_body_create", a: vec![world, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 1.0, 1.0] }];
    let mut edges = vec![];
    let def = Call { name: "tb_def", a: vec![0.0, friction, restitution, CAT_WALL, 65535.0, 0.0, 0.0] };
    for lp in loops {
        // (createFixture: buildShapes' def for the fixture, then one per edge)
        c.push(def.clone());
        // planck's loop: the first vertex again at the end; edge i from vertex i to i + 1
        let mut v: Vec<(f64, f64)> = lp.clone();
        v.push(v[0]);
        let count = v.len();
        for i in 0..count - 1 {
            let (p, q) = (v[i], v[i + 1]);
            if p == q {
                continue;
            }
            c.push(def.clone());
            c.push(Call { name: "tb_shape_capsule", a: vec![body, p.0, p.1, q.0, q.1, SKIN] });
            // planck ChainShape.getChildEdge on a loop: the previous vertex wraps to count - 2, the next to 1
            let v0 = if i > 0 { v[i - 1] } else { v[count - 2] };
            let v3 = if i < count - 2 { v[i + 2] } else { v[1] };
            edges.push([p.0, p.1, q.0, q.1, v0.0, v0.1, v3.0, v3.1, 1.0, 1.0]);
        }
    }
    (c, edges)
}

/// `tb-rooms walls <trace> <shapes.json>`: the walls body's calls made here from the map, against the recorded setup's
pub fn check(trace: &str, shapes: &str) -> bool {
    let js: serde_json::Value = serde_json::from_str(&std::fs::read_to_string(shapes).expect("shapes")).unwrap();
    let grid: Vec<Vec<char>> = js["map"]["tiles"].as_array().unwrap().iter().map(|r| r.as_str().unwrap().chars().collect()).collect();
    let (h, w) = (grid.len() as i32, grid[0].len() as i32);
    let loops = trace_walls(&grid, w, h);
    let ph = &js["phys"];
    let (mine, edges) = wall_calls(0.0, 0.0, &loops, ph["wallFriction"].as_f64().unwrap(), ph["wallRestitution"].as_f64().unwrap());
    let setup = crate::setup::Setup::read(trace);
    // the recorded calls from the walls body's creation up to the next body
    let calls = setup.calls_named();
    let start = calls.iter().position(|(n, _)| n == "tb_body_create").expect("no body");
    let end = calls[start + 1..].iter().position(|(n, _)| n == "tb_body_create").map(|i| start + 1 + i).unwrap_or(calls.len());
    let rec: Vec<(String, Vec<f64>)> = calls[start..end].to_vec();
    let same_len = rec.len() == mine.len();
    let mut first = None;
    for (i, (r, m)) in rec.iter().zip(mine.iter()).enumerate() {
        if r.0 != m.name || r.1 != m.a {
            first = Some(format!("call {i}: recorded {}{:?}, here {}{:?}", r.0, r.1, m.name, m.a));
            break;
        }
    }
    // and the edges' ghost data against the room's shape table
    let rec_edges: Vec<Edge> = js["shapes"].as_array().unwrap().iter().filter_map(|s| s["edge"].as_array().map(|a| { let mut e = [0f64; 10]; for (i, x) in a.iter().enumerate() { e[i] = x.as_f64().unwrap(); } e })).collect();
    let edges_same = rec_edges == edges;
    let ok = same_len && first.is_none() && edges_same;
    say!("{}: {} loops, {} wall calls here, {} recorded, {}{}", js["map"]["id"], loops.len(), mine.len(), rec.len(), if ok { "identical" } else { "DIFFERENT" }, first.map(|f| format!("; {f}")).unwrap_or_else(|| if edges_same { String::new() } else { format!("; edge data differs ({} here, {} recorded)", edges.len(), rec_edges.len()) }));
    ok
}

/// one chain fixture more on a body (createFixture with a Chain: its def, then per edge a def and a capsule), an open
/// one (planck's ChainShape: no ghost vertex before the first edge or after the last) or a loop; drawn walls (drawn.rs)
pub fn chain_calls(body: f64, pts: &[(f64, f64)], closed: bool, friction: f64, restitution: f64) -> (Vec<Call>, Vec<Edge>) {
    let def = Call { name: "tb_def", a: vec![0.0, friction, restitution, CAT_WALL, 65535.0, 0.0, 0.0] };
    let mut c = vec![def.clone()];
    let mut edges = vec![];
    let mut v: Vec<(f64, f64)> = pts.to_vec();
    if closed {
        v.push(v[0]);
    }
    let count = v.len();
    for i in 0..count.saturating_sub(1) {
        let (p, q) = (v[i], v[i + 1]);
        if p == q {
            continue;
        }
        c.push(def.clone());
        c.push(Call { name: "tb_shape_capsule", a: vec![body, p.0, p.1, q.0, q.1, SKIN] });
        let (v0, h0) = if i > 0 { (v[i - 1], 1.0) } else if closed { (v[count - 2], 1.0) } else { ((0.0, 0.0), 0.0) };
        let (v3, h3) = if i < count - 2 { (v[i + 2], 1.0) } else if closed { (v[1], 1.0) } else { ((0.0, 0.0), 0.0) };
        edges.push([p.0, p.1, q.0, q.1, v0.0, v0.1, v3.0, v3.1, h0, h3]);
    }
    (c, edges)
}
