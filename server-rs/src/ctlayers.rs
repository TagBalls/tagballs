//! Props on a multi-layer map's floors (shared/contraptions.ts with `cw.layered`, physics.ts createWorld's pre-solve):
//! a contraption, a movable block, an anvil or a movable drawn shape may lie on any layer (Contraption.layer, the
//! object's or the drawn list's layer). Its kinematic parts (glass panes, motors) are solid only for balls on its floor
//! (buildContraptions' lm on a kinematic body's fixtures), its dynamic bodies are on its floor in the pre-solve
//! (ctFloorOf: sim.rs SimFloors `props`), a see-saw's reach is read on its floor's grid, a crate presses only buttons on
//! its floor (ctButtonsPressed), a blast budges only the props on its floor (ctBlast's floor), and a sticky or slick
//! prop holds only a ball on the ground (applyInput: `!floorOf(pw.layer)`). Crates change floor as balls do (crateFloors,
//! after the step): over a stair's middle line its way up or down where the crate fits (stairCross from where it was
//! before the step, ctBefore's lv.pre), and into a neutral portal on its floor that it moves toward, out past the exit
//! keeping its speed, on the exit's layer.
use super::*;

/// a multi-layer map's views' grids (None on a map with one layer)
pub(crate) fn views(map: &Value) -> Option<Vec<Vec<Vec<char>>>> {
    crate::room::layers::layered(map).then(|| crate::room::traps::layered::views(map).1)
}
/// a movable block's or an anvil's layer as movableProps gives it (`o.layer ? { layer: o.layer } : {}`): a whole layer
/// the map has, else (a truthy other one) a layer not followed here
pub(crate) fn obj_layer(def: &Value, v: &Value) -> (u8, bool) {
    if !truthy(v) {
        return (0, false);
    }
    let n = def["layers"].as_array().map_or(0, |a| a.len()).min(crate::room::layers::MAX_LAYERS - 1);
    match v.as_f64().filter(|l| l.fract() == 0.0 && *l >= 1.0 && *l <= n as f64) {
        Some(l) => (l as u8, false),
        None => (0, true),
    }
}

/// buildContraptions' floor masks on a multi-layer map (after the hazards' movers: layers.rs build_layered): a
/// kinematic part's shapes solid only on its prop's floor (`kin ? lm : {}`), any other part's on the ground (tagFloor 0
/// tags what isn't a dynamic body)
pub(crate) fn floor_masks(cw: &CtWorld, shapes: &[Value], lm: &mut HashMap<i32, u8>) {
    for lv in &cw.list {
        for &sh in &lv.shapes {
            let kin = shapes.iter().find(|s| s["h"].as_i64() == Some(sh as i64)).map_or(false, |s| s["type"] == "kinematic");
            let dynamic = shapes.iter().find(|s| s["h"].as_i64() == Some(sh as i64)).map_or(false, |s| s["type"] == "dynamic");
            if kin {
                lm.insert(sh, 1 << lv.l);
            } else if !dynamic {
                lm.insert(sh, 1);
            }
        }
    }
}
/// ctFloorOf for the pre-solve: each prop's dynamic bodies (its body, a bridge's planks, a launcher's cannonballs) on
/// its floor
pub(crate) fn body_floors(cw: &CtWorld, sim: &crate::sim::Sim) -> HashMap<i32, u8> {
    let mut out = HashMap::new();
    for lv in &cw.list {
        for h in std::iter::once(lv.body).chain(lv.planks.iter().copied()).chain(lv.shots.iter().copied()) {
            if h >= 0 && sim.bodies[h as usize].dynamic {
                out.insert(h, lv.l);
            }
        }
    }
    out
}

#[cfg_attr(tb_units, tb_units::units)] impl Room {
    /// ctBefore on a multi-layer map: each crate in play noted where it is before the step
    pub(crate) fn crate_pre(&mut self) {
        let Some(cw) = self.ct.as_ref().filter(|cw| cw.layered) else { return };
        let mut pre = cw.pre.clone();
        pre.resize(cw.list.len(), None);
        for lv in &cw.list {
            if lv.kind == "crate" && lv.body >= 0 && self.sim.body(lv.body).active {
                let b = self.sim.body(lv.body);
                pre[lv.i] = Some((b.px, b.py));
            }
        }
        self.ct.as_mut().unwrap().pre = pre;
    }
    /// crateFloors, after the step (ctAfter, after the cannonballs): each crate in play over a stair's middle line its
    /// way, where it fits on the floor it goes to, changes floor; then one moving at 0.3 tiles a second or more into a
    /// neutral portal on its floor (within 0.6 of its middle, moving toward it) comes out past the exit, keeping its
    /// speed, on the exit's layer
    pub(crate) fn crate_floors(&mut self) {
        if !self.ct.as_ref().map_or(false, |cw| cw.layered) {
            return;
        }
        let n = self.ct.as_ref().unwrap().list.len();
        for li in 0..n {
            let (kind, h, l0, reach, pre) = {
                let lv = &self.ct.as_ref().unwrap().list[li];
                (lv.kind, lv.body, lv.l, lv.reach, self.ct.as_ref().unwrap().pre.get(li).copied().flatten())
            };
            if kind != "crate" || h < 0 || !self.sim.body(h).active {
                continue;
            }
            let (px, py, ang, vx, vy) = { let b = self.sim.body(h); (b.px, b.py, b.angle, b.vx, b.vy) };
            let r = 0.5f64.min(reach * 0.6);
            let mut l = l0;
            if let Some((x0, y0)) = pre {
                l = self.stair_cross(x0, y0, px, py, l, r);
            }
            let sp = js_hypot(vx, vy);
            if sp >= 0.3 {
                // (team portals take only balls)
                let trip = self.feats.iter().find_map(|f| {
                    let to = f.to.filter(|_| f.kind == crate::room::FeatKind::Portal && f.team == 0 && f.layer == l)?;
                    let (dx, dy) = (f.cx - px, f.cy - py);
                    (dx * dx + dy * dy <= 0.36 && dx * vx + dy * vy > 0.0).then_some((to, f.to_layer))
                });
                if let Some((to, tl)) = trip {
                    let go = reach + 0.9;
                    self.sim.set_transform(h, to.0 + 0.5 + (vx / sp) * go, to.1 + 0.5 + (vy / sp) * go, ang);
                    l = tl;
                }
            }
            if l != l0 {
                self.ct.as_mut().unwrap().list[li].l = l;
                if let Some(fl) = self.sim.floors.as_mut() {
                    fl.props.insert(h, l);
                }
            }
        }
    }
}
