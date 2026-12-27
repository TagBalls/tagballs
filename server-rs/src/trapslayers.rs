//! The hazards on a multi-layer map (shared/traps.ts buildTraps with every layer's view, map.ts parseLayered,
//! trapWorld.ts buildTrapWorld's lm masks): each layer's hazard tiles with that layer's own `traps` settings (layers.rs
//! layer_def), its crumbling floor patches (their features come with its tiles: layers.rs build_layered), the hazard
//! objects and tracks each on its own layer, links by [x, y, layer] cells, and the spike blocks and switches of every
//! layer. Each hazard keeps its layer (Base.l, Shock.l; the crumbling and shock floors' cells are keyed l * w * h +
//! y * w + x): a ball meets only its own floor's (traps.rs trap_hit_on, trap_steps_on, spike_rules, shock_tick), a beam
//! is cast on its layer's grid, a crusher or platform is solid only on its floor and a moving floor carries only the
//! balls on it.
use super::*;
use serde_json::Value;

/// each layer's own settings (layer_def: its tiles and LAYER_FIELDS, `traps` among them) and grid (wall pieces' and
/// drawn walls' cells as wall: the view's grid, as castWall reads it)
pub(crate) fn views(map: &Value) -> (Vec<Value>, Vec<Vec<Vec<char>>>) {
    let n = crate::room::layers::layer_count(map);
    (0..n)
        .map(|l| {
            let def = crate::room::layers::layer_def(map, l);
            let mut grid: Vec<Vec<char>> = def["tiles"].as_array().map_or(vec![], |rows| rows.iter().map(|r| r.as_str().unwrap_or("").chars().collect()).collect());
            let _ = crate::wallpieces::shape_grid(&def, &mut grid);
            (def, grid)
        })
        .unzip()
}
/// cleanTracks with the map's layers (a track's layer one of them)
fn raw_tracks(map: &Value, grid: &[Vec<char>]) -> Vec<tracks::RawTrack> {
    let (w, h) = map_wh(grid);
    tracks::clean_tracks(&map["tracks"], w as f64, h as f64, map["layers"].as_array().map_or(0, |a| a.len()) as i64)
}
/// an object or a track on a layer the map has (buildTraps: `l && !views[l]` is skipped)
fn on_map(l: i64, n: usize) -> bool {
    l == 0 || (l > 0 && (l as usize) < n)
}
fn has_any(defs: &[Value], grids: &[Vec<Vec<char>>]) -> bool {
    defs.iter().zip(grids).any(|(d, g)| has_tile(d, g))
}

/// the map's tracks and movers in buildTraps' order (each layer's ¬ tiles row by row, then the objects), each on its
/// layer, without their features
pub(crate) fn movers_of(map: &Value, defs: &[Value], grids: &[Vec<Vec<char>>]) -> (Vec<Track>, Vec<Mover>) {
    let tracks: Vec<Track> = raw_tracks(map, &grids[0]).iter().enumerate().map(|(i, r)| tracks::resolve_track(r, i)).collect();
    let mut out = vec![];
    let (w, h) = map_wh(&grids[0]);
    for (l, grid) in grids.iter().enumerate() {
        for y in 0..h {
            for x in 0..w {
                if grid.get(y as usize).and_then(|r| r.get(x as usize)) != Some(&'¬') {
                    continue;
                }
                let o = tile_opt(&defs[l], x, y);
                let (ux, uy) = tracks::unit_of((o.dir.unwrap_or(2) * 45) as f64);
                out.push(mover(Base { l: l as i64, x: x as f64 + 0.5, y: y as f64 + 0.5, ux, uy, o, cell: Some(y * w + x), ..Default::default() }, MoverKind::Crusher, 0.49, 0.49));
            }
        }
    }
    for (_, o) in hazard_objects(map) {
        let kind = match o.kind {
            "crusher" => MoverKind::Crusher,
            "platform" => MoverKind::Platform,
            "mfloor" => MoverKind::Mfloor,
            _ => continue,
        };
        if !on_map(o.layer, grids.len()) {
            continue;
        }
        let p = Opt::of(&o.params, None);
        let (ux, uy) = tracks::unit_of(o.angle);
        let track = p.track.as_ref().and_then(|id| tracks.iter().position(|t| &t.id == id));
        let (dw, dh) = match kind {
            MoverKind::Crusher => (1.0, 1.0),
            MoverKind::Platform => (3.0, 0.5),
            MoverKind::Mfloor => (3.0, 2.0),
        };
        let (hw, hh) = (o.w.unwrap_or(dw) / 2.0, o.h.unwrap_or(dh) / 2.0);
        out.push(mover(Base { l: o.layer, x: o.x, y: o.y, ux, uy, track, at: p.at.unwrap_or(0.0), rev: p.rev, spd: p.spd, o: p, feat: None, cell: None }, kind, hw, hh));
    }
    (tracks, out)
}

/// buildTrapWorld's movers on a multi-layer map (after the objects' bodies and the belts: layers.rs build_layered): a
/// kinematic body each solid one, as traps.rs mover_bodies makes it, its shape solid only for balls on its floor (lm)
pub(crate) fn mover_bodies(w: i32, map: &Value, ph: &Value, slop: f64, shapes: &mut Vec<Value>, lm: &mut HashMap<i32, u8>) {
    let (defs, grids) = views(map);
    let (tracks, movers) = movers_of(map, &defs, &grids);
    let rest = ph["wallRestitution"].as_f64().unwrap_or(0.0);
    for m in &movers {
        if !m.solid {
            continue;
        }
        let (x, y) = mover_at(&tracks, m, 0.0, None);
        let pts = planck_hull(&box_corners(0.0, 0.0, m.b.ux, m.b.uy, m.hw, m.hh), slop * slop);
        let flat: Vec<f32> = pts.iter().flat_map(|p| [p.0 as f32, p.1 as f32]).collect();
        let (h, sh) = unsafe {
            let h = crate::tb2::tb_body_create(w, 1, x as f32, y as f32, 0.0, 0.0, 0.0, 1.0, 0);
            crate::tb2::tb_def(0.0, 0.0, rest as f32, 1, 65535, 0, 2);
            (h, crate::tb2::tb_shape_polygon(h, flat.as_ptr(), pts.len() as i32, 0.01))
        };
        let poly: Vec<[f64; 2]> = pts.iter().map(|p| [p.0, p.1]).collect();
        shapes.push(serde_json::json!({ "h": sh, "body": h, "type": "kinematic", "bullet": false, "kind": "wall", "sub": "mover", "id": null, "friction": 0.0, "restitution": rest, "sensor": false, "fast": false, "round": false, "shape": "polygon", "radius": null, "edge": null, "poly": poly, "at": [x, y] }));
        lm.insert(sh, 1 << m.b.l);
    }
}

/// parseLayered's buildTraps features, after every other (the free objects' included): the hazard objects' lasers and
/// traps on their layers, one per track, the buttons linked to them by [x, y, layer], and the spike blocks' on/off
/// state last (the tile lasers, traps and crumbling patches came with each layer's tiles)
pub fn add_features(map: &Value, features: &mut Vec<Value>) {
    let (defs, grids) = views(map);
    let objs = hazard_objects(map);
    let raws = raw_tracks(map, &grids[0]);
    if !has_any(&defs, &grids) && objs.is_empty() && raws.is_empty() {
        return;
    }
    let n = grids.len();
    let (w, h) = map_wh(&grids[0]);
    // (addFeat: the layer after the team, then the object's point and index)
    let add = |features: &mut Vec<Value>, ty: &str, x: i64, y: i64, l: i64, extra: Option<(f64, f64, usize)>| -> usize {
        let i = features.len();
        let mut f = serde_json::json!({ "i": i, "type": ty, "x": x, "y": y, "cx": x as f64 + 0.5, "cy": y as f64 + 0.5, "team": 0 });
        if l != 0 {
            f["layer"] = serde_json::json!(l);
        }
        if let Some((cx, cy, obj)) = extra {
            f["cx"] = serde_json::json!(cx);
            f["cy"] = serde_json::json!(cy);
            f["obj"] = serde_json::json!(obj);
        }
        features.push(f);
        i
    };
    let mut mine: Vec<usize> = vec![];
    for (i, o) in &objs {
        if !on_map(o.layer, n) {
            continue;
        }
        let (cx, cy) = obj_cell(o, w, h);
        if o.kind == "laser" || o.kind == "trap" {
            mine.push(add(features, o.kind, cx, cy, o.layer, Some((o.x, o.y, *i))));
        }
    }
    for rt in raws.iter().enumerate().map(|(i, r)| tracks::resolve_track(r, i)) {
        if !on_map(rt.l, n) {
            continue;
        }
        let (x, y) = ((w - 1).min(rt.xs[0].floor() as i64), (h - 1).min(rt.ys[0].floor() as i64));
        mine.push(add(features, "track", x, y, rt.l, None));
    }
    // (buttons linked to these: MapDef.links by [x, y, layer], the first button on the button's cell of its layer)
    let lay = |c: &Value| c.get(2).and_then(|v| v.as_f64()).unwrap_or(0.0);
    for lk in map["links"].as_array().cloned().unwrap_or_default() {
        let (bx, by, bl) = (lk["button"][0].as_f64(), lk["button"][1].as_f64(), lay(&lk["button"]));
        let Some(b) = features.iter().position(|f| f["type"] == "button" && f["x"].as_f64() == bx && f["y"].as_f64() == by && f["layer"].as_f64().unwrap_or(0.0) == bl) else { continue };
        for c in lk["targets"].as_array().cloned().unwrap_or_default() {
            let tl = lay(&c);
            for &fi in &mine {
                let f = &features[fi];
                if f["x"].as_f64() == c[0].as_f64() && f["y"].as_f64() == c[1].as_f64() && f["layer"].as_f64().unwrap_or(0.0) == tl {
                    let list = features[b]["targets"].as_array_mut().unwrap();
                    if !list.iter().any(|v| v.as_u64() == Some(fi as u64)) {
                        list.push(serde_json::json!(fi));
                    }
                }
            }
        }
    }
    // (the spike blocks' and switches' on/off state, last, at the first piece's cell of its layer: also when a laser or
    // spike trap follows it)
    let mode_switch = |o: &Opt| o.mode.as_deref() == Some("switch");
    let need = grids.iter().enumerate().any(|(l, g)| g.iter().enumerate().any(|(y, row)| row.iter().enumerate().any(|(x, &c)| (c == '¦' || c == '¨') && mode_switch(&tile_opt(&defs[l], x as i64, y as i64)))))
        || objs.iter().any(|(_, o)| (o.kind == "laser" || o.kind == "trap") && on_map(o.layer, n) && mode_switch(&Opt::of(&o.params, None)));
    let opts = |l: i64, x: i64, y: i64| {
        let o = tile_opt(&defs[l as usize], x, y);
        spikes::Opt { on: o.on, off: o.off, phase: o.phase, warn: o.warn, mode: o.mode.clone(), inv: o.inv, feat: None }
    };
    let mut made = None;
    let mut addf = |x: i64, y: i64, l: i64| -> i64 {
        made = Some((x, y, l));
        -1
    };
    let refs: Vec<&Vec<Vec<char>>> = grids.iter().collect();
    let _ = spikes::build(&refs, w, h, &opts, need, &mut addf);
    if let Some((x, y, l)) = made {
        add(features, "spikesw", x, y, l, None);
    }
    // (a wired yellow spike block's own feature, after every other one, its buttons linked as the hazards' are)
    for (l, x, y) in spikes::wired_cells(&refs, w, h, &|l, x, y| tile_opt(&defs[l as usize], x, y).mode) {
        let fi = add(features, "sblock", x, y, l, None);
        spikes::link_feature(map, features, fi, x, y, l);
    }
}

/// buildTraps for a multi-layer map from the room's features (traps.rs index's, every layer's): each hazard resolved
/// with its layer, its feature found where parseLayered put it (a tile's on its cell of its layer, an object's by
/// `obj`, the tracks' in order, the on/off state's by type), the wired ones by the buttons' targets; and TrapRules' wires
pub(crate) fn index(map: &Value, features: &Value) -> Traps {
    let mut tr = Traps::default();
    let Some(feats) = features.as_array() else { return tr };
    let (defs, grids) = views(map);
    if grids.is_empty() || grids[0].is_empty() {
        return tr;
    }
    tr.z = grids.iter().any(|g| g.iter().any(|r| r.contains(&'z')));
    tr.gravity = super::super::gravity::map_gravity(map) > 0.0;
    let objs = hazard_objects(map);
    let raws = raw_tracks(map, &grids[0]);
    if !has_any(&defs, &grids) && objs.is_empty() && raws.is_empty() {
        return tr;
    }
    let n = grids.len();
    let (w, h) = map_wh(&grids[0]);
    tr.on = true;
    tr.w = w;
    tr.h = h;
    tr.tracks = raws.iter().enumerate().map(|(i, r)| tracks::resolve_track(r, i)).collect();
    let ride = |tracks: &[Track], o: &Opt| o.track.as_ref().and_then(|id| tracks.iter().position(|t| &t.id == id));
    let tile_feat = |ty: &str, x: i64, y: i64, l: i64| feats.iter().position(|f| f["type"] == ty && f["x"].as_i64() == Some(x) && f["y"].as_i64() == Some(y) && f["obj"].is_null() && f["layer"].as_i64().unwrap_or(0) == l);
    let laser = |b: Base, deg: f64, start: f64| -> Laser {
        let o = &b.o;
        let mode = laser_mode(o);
        let on = 1.max(t(o.on.unwrap_or(LASER_ON)));
        let off = 1.max(t(o.off.unwrap_or(LASER_OFF)));
        Laser { mode, on, off, phase: t(o.phase.unwrap_or(0.0)), warn: off.min(t(o.warn.unwrap_or(LASER_WARN))), angle: deg, spin: o.spin.unwrap_or(LASER_SPIN), team: o.team.unwrap_or(0), inv: o.inv, start, len: None, wired: false, sw: false, b }
    };
    let trap = |b: Base, hw: f64, hh: f64| -> Trap {
        let o = &b.o;
        let mode = trap_mode(o);
        let warn = t(o.warn.unwrap_or(if mode == TrapMode::Triggered { TRAP_DELAY } else { TRAP_WARN }));
        Trap { mode, on: 1.max(t(o.on.unwrap_or(TRAP_ON))), off: 0.max(t(o.off.unwrap_or(TRAP_OFF))), phase: t(o.phase.unwrap_or(0.0)), warn, inv: o.inv, hw, hh, wired: false, sw: false, b }
    };
    let saw = |b: Base| -> Saw {
        let o = &b.o;
        Saw { r: o.size.unwrap_or(SAW_SIZE), orbit: if b.track.is_some() { 0.0 } else { o.r.unwrap_or(SAW_R) }, spin: o.spin.unwrap_or(SAW_SPIN), phase: t(o.phase.unwrap_or(0.0)), b }
    };
    // tiles, layer by layer, each row by row with the layer's own settings
    for (li, grid) in grids.iter().enumerate() {
        let l = li as i64;
        for y in 0..h {
            for x in 0..w {
                let Some(&c) = grid.get(y as usize).and_then(|r| r.get(x as usize)) else { continue };
                if !TRAP_TILE_CHARS.contains(c) || c == '÷' {
                    continue;
                }
                let o = tile_opt(&defs[li], x, y);
                let (cx, cy, cell) = (x as f64 + 0.5, y as f64 + 0.5, Some(y * w + x));
                match c {
                    '¦' => {
                        let deg = (o.dir.unwrap_or(0) * 45) as f64;
                        let (ux, uy) = tracks::unit_of(deg);
                        let b = Base { l, x: cx, y: cy, ux, uy, o, cell, feat: tile_feat("laser", x, y, l), ..Default::default() };
                        tr.lasers.push(laser(b, deg, 0.0));
                    }
                    '¨' => {
                        let b = Base { l, x: cx, y: cy, ux: 1.0, uy: 0.0, o, cell, feat: tile_feat("trap", x, y, l), ..Default::default() };
                        tr.ptraps.push(trap(b, 0.5, 0.5));
                    }
                    '¤' => {
                        let track = ride(&tr.tracks, &o);
                        let b = Base { l, x: cx, y: cy, ux: 1.0, uy: 0.0, track, at: o.at.unwrap_or(0.0), rev: o.rev, spd: o.spd, o, cell, ..Default::default() };
                        tr.saws.push(saw(b));
                    }
                    'z' if shock_set(&defs[li], x, y) => {
                        let off = 1.max(t(o.off.unwrap_or(SHOCK_OFF)));
                        tr.shock_at.insert(l * w * h + y * w + x, tr.shocks.len());
                        tr.shocks.push(Shock { l, timed: o.mode.as_deref() == Some("timed"), on: 1.max(t(o.on.unwrap_or(SHOCK_ON))), off, phase: t(o.phase.unwrap_or(0.0)), warn: off.min(t(o.warn.unwrap_or(SHOCK_WARN))), pop: o.pop });
                    }
                    _ => {}
                }
            }
        }
    }
    // crumbling floor patches, in the features' order (each layer's came with its tiles), each with its layer's settings
    for f in feats {
        if f["type"].as_str() != Some("crumble") {
            continue;
        }
        let Some(cells) = f["cells"].as_array() else { continue };
        let l = f["layer"].as_i64().unwrap_or(0);
        let Some(def) = defs.get(l as usize) else { continue };
        let o = tile_opt(def, f["x"].as_i64().unwrap_or(0), f["y"].as_i64().unwrap_or(0));
        let off = o.off.unwrap_or(CRUMBLE_OFF);
        let c = Crumble { feat: f["i"].as_u64().unwrap_or(0) as usize, warn: 1.max(t(o.warn.unwrap_or(CRUMBLE_WARN))), off: if off < 0.0 { -1 } else { 1.max(t(off)) }, regrow: t(o.regrow.unwrap_or(CRUMBLE_REGROW)), carrier: o.carrier, brittle: o.brittle, owed: false };
        let k = tr.crumbles.len();
        tr.by_feat.insert(c.feat, (HzKind::Crumble, k));
        for cell in cells {
            tr.at.insert(l * w * h + cell.as_i64().unwrap_or(0), k);
        }
        tr.crumbles.push(c);
    }
    for (k, l) in tr.lasers.iter().enumerate() {
        if let Some(f) = l.b.feat {
            tr.by_feat.insert(f, (HzKind::Laser, k));
        }
    }
    for (k, p) in tr.ptraps.iter().enumerate() {
        if let Some(f) = p.b.feat {
            tr.by_feat.insert(f, (HzKind::Trap, k));
        }
    }
    // free objects, each on its layer
    for (i, o) in &objs {
        if !on_map(o.layer, n) {
            continue;
        }
        let p = Opt::of(&o.params, None);
        let (ux, uy) = tracks::unit_of(o.angle);
        let track = ride(&tr.tracks, &p);
        let feat = feats.iter().position(|f| f["obj"].as_u64() == Some(*i as u64) && f["type"] == o.kind);
        let base = Base { l: o.layer, x: o.x, y: o.y, ux, uy, track, at: p.at.unwrap_or(0.0), rev: p.rev, spd: p.spd, o: p, feat, cell: None };
        match o.kind {
            "laser" => {
                let k = tr.lasers.len();
                tr.lasers.push(laser(base, o.angle, 0.3));
                if let Some(f) = feat {
                    tr.by_feat.insert(f, (HzKind::Laser, k));
                }
            }
            "trap" => {
                let k = tr.ptraps.len();
                tr.ptraps.push(trap(base, o.w.unwrap_or(1.0) / 2.0, o.h.unwrap_or(1.0) / 2.0));
                if let Some(f) = feat {
                    tr.by_feat.insert(f, (HzKind::Trap, k));
                }
            }
            "saw" => tr.saws.push(saw(base)),
            _ => {}
        }
    }
    // crushers, platforms and moving floors (movers_of: the same order)
    tr.movers = movers_of(map, &defs, &grids).1;
    // tracks: a feature each, in order (one on a layer the map hasn't has none)
    let track_feats: Vec<usize> = feats.iter().enumerate().filter(|(_, f)| f["type"] == "track").map(|(i, _)| i).collect();
    let mut tf = track_feats.into_iter();
    for (k, rt) in tr.tracks.iter_mut().enumerate() {
        rt.feat = if on_map(rt.l, n) { tf.next() } else { None };
        if let Some(f) = rt.feat {
            tr.by_feat.insert(f, (HzKind::Track, k));
        }
    }
    // which are wired: a button has them as a target
    let mut wired: Vec<usize> = vec![];
    for f in feats {
        if f["type"] == "button" {
            for t in f["targets"].as_array().into_iter().flatten() {
                if let Some(t) = t.as_u64() {
                    wired.push(t as usize);
                }
            }
        }
    }
    for l in tr.lasers.iter_mut() {
        l.wired = l.b.feat.map_or(false, |f| wired.contains(&f));
    }
    for p in tr.ptraps.iter_mut() {
        p.wired = p.b.feat.map_or(false, |f| wired.contains(&f));
    }
    for rt in tr.tracks.iter_mut() {
        rt.wired = rt.feat.map_or(false, |f| wired.contains(&f));
    }
    // spike blocks and switches of every layer (their on/off feature: the 'spikesw' one)
    let need = tr.lasers.iter().any(|l| l.mode == LaserMode::Switch) || tr.ptraps.iter().any(|p| p.mode == TrapMode::Switch);
    let sw_feat = feats.iter().position(|f| f["type"] == "spikesw").map_or(-1, |i| i as i64);
    let opts = |l: i64, x: i64, y: i64| {
        let o = tile_opt(&defs[l as usize], x, y);
        spikes::Opt { on: o.on, off: o.off, phase: o.phase, warn: o.warn, mode: o.mode.clone(), inv: o.inv, feat: spikes::block_feat(feats, x, y, l) }
    };
    let mut addf = |_x: i64, _y: i64, _l: i64| sw_feat;
    let refs: Vec<&Vec<Vec<char>>> = grids.iter().collect();
    tr.spk = spikes::build(&refs, w, h, &opts, need, &mut addf);
    // (a wired yellow block follows its buttons through its own feature, as a wired laser does)
    for b in tr.spk.iter().flat_map(|s| s.blocks.iter()) {
        if let (spikes::BMode::Wired { .. }, Some(f)) = (&b.mode, b.feat) {
            tr.by_feat.insert(f, (HzKind::Sblock, b.n));
        }
    }
    if tr.spk.is_some() {
        for l in tr.lasers.iter_mut() {
            l.sw = l.mode == LaserMode::Switch;
        }
        for p in tr.ptraps.iter_mut() {
            p.sw = p.mode == TrapMode::Switch;
        }
    }
    // TrapRules: the buttons of each wired feature
    for f in feats {
        if f["type"] != "button" {
            continue;
        }
        let bi = f["i"].as_u64().unwrap_or(0) as usize;
        for t in f["targets"].as_array().into_iter().flatten() {
            let Some(t) = t.as_u64().map(|t| t as usize) else { continue };
            if !tr.by_feat.contains_key(&t) {
                continue;
            }
            match tr.wires.iter_mut().find(|w| w.0 == t) {
                Some(w) => w.1.push(bi),
                None => tr.wires.push((t, vec![bi])),
            }
        }
    }
    // (a still beam's length, once, cast on its own layer's grid: laserBeam's cache)
    tr.grid = grids[0].clone();
    tr.grids = grids;
    for k in 0..tr.lasers.len() {
        let l = &tr.lasers[k];
        if l.mode != LaserMode::Spin && l.b.track.is_none() {
            let (ux, uy) = (l.b.ux, l.b.uy);
            let (x0, y0) = tr.beam_start(k, l.b.x, l.b.y, ux, uy);
            let len = cast_wall(tr.grid_l(l.b.l), w, h, x0, y0, ux, uy, crate::room::js_hypot(w as f64, h as f64) + 2.0, l.b.cell.unwrap_or(-1));
            tr.lasers[k].len = Some(len);
        }
    }
    tr
}
