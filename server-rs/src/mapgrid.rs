//! shared/map.ts's wall tracing, ported: every solid tile's outline as directed edges, the edges two
//! solid tiles share cancelling, what's left joined into closed loops (the sharpest turn toward the solid at a pinch
//! point) and simplified. The same loops, in the same order, as parseMap's (`tb-rooms loops`).
use std::collections::HashMap;

pub type P = (i32, i32);

/// map.ts isSolidChar (a cell off the map is wall)
pub fn is_solid(c: char) -> bool {
    matches!(c, '#' | '=' | '~' | '&' | '$' | '+' | '¦' | '£' | '¢' | '¥' | '¿' | '©')
}
fn tile_outline(c: char, x: i32, y: i32) -> Option<Vec<P>> {
    let (tl, tr, br, bl) = ((x, y), (x + 1, y), (x + 1, y + 1), (x, y + 1));
    if is_solid(c) {
        return Some(vec![tl, tr, br, bl]);
    }
    match c {
        '7' => Some(vec![tl, tr, bl]),
        '9' => Some(vec![tl, tr, br]),
        '3' => Some(vec![tr, br, bl]),
        '1' => Some(vec![tl, br, bl]),
        _ => None,
    }
}
const SIDE: [P; 4] = [(0, -1), (1, 0), (0, 1), (-1, 0)];

/// a Map that keeps insertion order as JavaScript's does (a deleted key set again goes to the end)
struct Ordered {
    list: Vec<Option<(P, P)>>,
    at: HashMap<i64, usize>,
}
impl Ordered {
    fn has(&self, k: i64) -> bool {
        self.at.contains_key(&k)
    }
    fn delete(&mut self, k: i64) {
        if let Some(i) = self.at.remove(&k) {
            self.list[i] = None;
        }
    }
    fn set(&mut self, k: i64, v: (P, P)) {
        if let Some(&i) = self.at.get(&k) {
            self.list[i] = Some(v);
        } else {
            self.at.insert(k, self.list.len());
            self.list.push(Some(v));
        }
    }
}

pub fn trace_walls(grid: &[Vec<char>], w: i32, h: i32) -> Vec<Vec<P>> {
    let hh = (h + 3) as i64;
    let np = (w as i64 + 3) * hh;
    let key = |p: P| (p.0 as i64 + 1) * hh + (p.1 as i64 + 1);
    let ek = |a: P, b: P| key(a) * np + key(b);
    let eff = |x: i32, y: i32| if x < 0 || y < 0 || x >= w || y >= h { '#' } else { grid[y as usize][x as usize] };
    let mut edges = Ordered { list: vec![], at: HashMap::new() };
    for y in -1..=h {
        for x in -1..=w {
            let c = eff(x, y);
            let Some(poly) = tile_outline(c, x, y) else { continue };
            let solid = is_solid(c);
            for i in 0..poly.len() {
                if solid && is_solid(eff(x + SIDE[i].0, y + SIDE[i].1)) {
                    continue;
                }
                let (a, b) = (poly[i], poly[(i + 1) % poly.len()]);
                let rev = ek(b, a);
                if edges.has(rev) {
                    edges.delete(rev);
                } else {
                    edges.set(ek(a, b), (a, b));
                }
            }
        }
    }
    let on_frame = |p: P| p.0 == -1 || p.1 == -1 || p.0 == w + 1 || p.1 == h + 1;
    let frame_keys: Vec<i64> = edges.at.iter().filter(|(_, &i)| edges.list[i].map(|(a, b)| on_frame(a) && on_frame(b)).unwrap_or(false)).map(|(&k, _)| k).collect();
    for k in frame_keys {
        edges.delete(k);
    }
    // the edges in the Map's order, by index
    let es: Vec<(P, P)> = edges.list.iter().flatten().copied().collect();
    let mut from: HashMap<i64, Vec<usize>> = HashMap::new();
    for (i, e) in es.iter().enumerate() {
        from.entry(key(e.0)).or_default().push(i);
    }
    let mut used = vec![false; es.len()];
    let mut loops = vec![];
    for start in 0..es.len() {
        if used[start] {
            continue;
        }
        let mut pts: Vec<P> = vec![];
        let mut e = Some(start);
        while let Some(ei) = e {
            if used[ei] {
                break;
            }
            used[ei] = true;
            let (a, b) = es[ei];
            pts.push(a);
            let d = (b.0 - a.0, b.1 - a.1);
            let mut options: Vec<usize> = from.get(&key(b)).map(|v| v.iter().copied().filter(|&o| !used[o]).collect()).unwrap_or_default();
            if options.len() > 1 {
                let turn = |o: usize| {
                    let (oa, ob) = es[o];
                    let n = (ob.0 - oa.0, ob.1 - oa.1);
                    -(d.0 * n.1 - d.1 * n.0)
                };
                options.sort_by_key(|&o| turn(o));
            }
            e = options.first().copied();
        }
        let simple = simplify(pts);
        if simple.len() >= 3 {
            loops.push(simple);
        }
    }
    loops
}

fn simplify(pts: Vec<P>) -> Vec<P> {
    let mut out = pts;
    let mut changed = true;
    while changed && out.len() > 3 {
        changed = false;
        let mut res: Vec<P> = vec![];
        let n = out.len();
        for i in 0..n {
            let a = *res.last().unwrap_or(&out[n - 1]);
            let b = out[i];
            let c = out[(i + 1) % n];
            let cross = (b.0 - a.0) * (c.1 - b.1) - (b.1 - a.1) * (c.0 - b.0);
            let dot = (b.0 - a.0) * (c.0 - b.0) + (b.1 - a.1) * (c.1 - b.1);
            if cross == 0 && dot > 0 && res.len() + (n - i) > 3 {
                changed = true;
                continue;
            }
            res.push(b);
        }
        out = res;
    }
    out
}

/// `tb-rooms loops <dump.json>` (tools/loops-dump.ts): every map's grid traced here against parseMap's loops
pub fn check(path: &str) {
    let js: serde_json::Value = serde_json::from_str(&std::fs::read_to_string(path).expect("dump")).unwrap();
    let maps = js["maps"].as_array().unwrap();
    let (mut same, mut first) = (0, None::<String>);
    let t0 = std::time::Instant::now();
    for m in maps {
        let (w, h) = (m["w"].as_i64().unwrap() as i32, m["h"].as_i64().unwrap() as i32);
        let grid: Vec<Vec<char>> = m["grid"].as_array().unwrap().iter().map(|r| r.as_str().unwrap().chars().collect()).collect();
        let want: Vec<Vec<P>> = m["loops"].as_array().unwrap().iter().map(|l| l.as_array().unwrap().iter().map(|p| (p[0].as_i64().unwrap() as i32, p[1].as_i64().unwrap() as i32)).collect()).collect();
        let got = trace_walls(&grid, w, h);
        if got == want {
            same += 1;
        } else if first.is_none() {
            first = Some(format!("{}: {} loops here, {} in TypeScript", m["id"], got.len(), want.len()));
        }
    }
    say!("{path}: {} maps traced, {same} with the same loops as parseMap, {:.1} ms{}", maps.len(), t0.elapsed().as_secs_f64() * 1000.0, first.map(|f| format!("; first difference: {f}")).unwrap_or_default());
}
