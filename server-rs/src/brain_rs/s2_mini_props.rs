//! The map's props (crates, glass) in the Rust brain (M3): src/server/minis/brainProps.ts propsIn, as the brain's copy
//! takes them (propsBrain.ts: the state's last block, kind 9, on a flag, Eggball, Frisbee or Rally map with props; the
//! mini-games whose bots read them, Curling, Bowling, Cannon wars, carry the same JSON in their block's extra).
//! JSON {"c": [[contraption index, x, y, angle, vx, vy, spin], ...], "g": [[index, until], ...], "t": [[ball id, x, y,
//! glass 1/0], ...]}. propsIn's rules: a crate row of 7 numbers moves that crate; a touch row of 4 for a ball the copy
//! has a body for; a glass row sets its regrow tick and the pane is solid only while whole (until 0).
//! For callers: `Props::take(json, ids_with_body)` after each state's block (BrainWorld keeps the last one and puts it
//! back on every state); `crate_at(i)`, `glass_whole(i)`, `touching(id)` (contraptions.ts ctTouching: bot.ts ctUnstick).
//! A props mini-game keeps a `PropsState` (every contraption's home and body, moved by propsIn and the game's resets).
//! Scope 1 reads of them, opened for crates and glass on one floor (props_only, the props games): botMap.ts ctGridCosts
//! (`ct_grid_costs`, map.rs's grid) and bot.ts ctUnstick (bot_decide.rs, the game's touching list through
//! s2_mini::touching). Still closed (any other kind, or props on a flag map): bot.ts decide's ctBotHazards (a motor's arm
//! where it will be over the look ahead, as safeKeys' hazards) and the copy's world under any ray cast the bots make (an
//! egg's wall ray, a hook, a shot) with each crate where this block puts it.
use serde_json::Value;

use super::jsnum::{max, min};
use super::view::ParsedMap;
use super::world::Room;

/// a crate as the block places it (contraption index, place, angle, speed, spin)
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Crate {
    pub i: usize,
    pub x: f64,
    pub y: f64,
    pub angle: f64,
    pub vx: f64,
    pub vy: f64,
    pub spin: f64,
}

/// the props as the copy has them after propsIn (rows the copy keeps; later rows of an index win, as setTransform does)
#[derive(Clone, Debug, Default)]
pub struct Props {
    pub crates: Vec<Crate>,
    /// each glass pane: (index, until: 0 whole, the tick it regrows, -1 broken for good)
    pub glass: Vec<(usize, f64)>,
    /// each ball touching a prop as the step left it (ctTouchSet: a Map by body, the last row of a ball wins)
    pub touch: Vec<(u8, f64, f64, bool)>,
}

fn num(v: &Value) -> f64 {
    v.as_f64().unwrap_or(f64::NAN)
}

impl Props {
    /// propsIn(room, w): `has_body(id)` says whether the copy's ball has a body (a touch row for one without is passed
    /// over). Rows that propsIn passes over (a crate row not 7 long, a touch row not 4 long) are left out here too.
    /// (Which indexes are crates and which glass is the map's contraption list: propsIn moves only a live body, so a
    /// caller with the list drops rows whose index isn't one.)
    pub fn take(json: &str, has_body: &dyn Fn(u8) -> bool) -> Option<Props> {
        let w: Value = serde_json::from_str(json).ok()?;
        Some(Props::take_value(&w, has_body))
    }
    /// propsIn on the block's JSON as parsed (a mini-game's extra)
    pub fn take_value(w: &Value, has_body: &dyn Fn(u8) -> bool) -> Props {
        let mut p = Props::default();
        for e in w["c"].as_array().into_iter().flatten() {
            let Some(a) = e.as_array().filter(|a| a.len() == 7) else { continue };
            let Some(i) = a[0].as_u64() else { continue };
            let c = Crate { i: i as usize, x: num(&a[1]), y: num(&a[2]), angle: num(&a[3]), vx: num(&a[4]), vy: num(&a[5]), spin: num(&a[6]) };
            match p.crates.iter_mut().find(|k| k.i == c.i) {
                Some(k) => *k = c,
                None => p.crates.push(c),
            }
        }
        for e in w["t"].as_array().into_iter().flatten() {
            let Some(a) = e.as_array().filter(|a| a.len() == 4) else { continue };
            let Some(id) = a[0].as_u64().filter(|&id| id < 256 && has_body(id as u8)) else { continue };
            let t = (id as u8, num(&a[1]), num(&a[2]), a[3].as_f64() == Some(1.0));
            match p.touch.iter_mut().find(|k| k.0 == t.0) {
                Some(k) => *k = t,
                None => p.touch.push(t),
            }
        }
        for e in w["g"].as_array().into_iter().flatten() {
            let Some(a) = e.as_array() else { continue };
            let Some(i) = a.first().and_then(|v| v.as_u64()) else { continue };
            let until = a.get(1).map_or(f64::NAN, num);
            match p.glass.iter_mut().find(|k| k.0 == i as usize) {
                Some(k) => k.1 = until,
                None => p.glass.push((i as usize, until)),
            }
        }
        p
    }
    /// where the block puts crate `i` (None: not in the block, where the map starts it)
    pub fn crate_at(&self, i: usize) -> Option<&Crate> {
        self.crates.iter().find(|c| c.i == i)
    }
    /// a glass pane is solid while whole (`!e[1]`: until 0, or NaN as JavaScript's falsy); None: not in the block
    pub fn glass_whole(&self, i: usize) -> Option<bool> {
        self.glass.iter().find(|g| g.0 == i).map(|g| g.1 == 0.0 || g.1.is_nan())
    }
    /// contraptions.ts ctTouching(body): the prop's middle this ball touches and whether it is glass
    pub fn touching(&self, id: u8) -> Option<(f64, f64, bool)> {
        self.touch.iter().find(|t| t.0 == id).map(|t| (t.1, t.2, t.3))
    }
}

#[derive(Clone, Copy, Debug, Default)]
pub struct CtLive {
    /// CT[kind]: a crate (the free family), a glass pane; whether it has a body (a bridge or a launcher has none)
    pub is_crate: bool,
    pub is_glass: bool,
    pub body: bool,
    pub hx: f64,
    pub hy: f64,
    pub ha: f64,
    pub x: f64,
    pub y: f64,
    pub a: f64,
    pub vx: f64,
    pub vy: f64,
    pub until: f64,
}

/// the copy's props for a mini-game that reads them (Herding, Curling, Bowling, Cannon wars): every contraption where
/// the map makes it, moved by propsIn (each block's extra), resetProps and the games' own moves; the block's touching
/// list for ctUnstick
#[derive(Default)]
pub struct PropsState {
    list: Option<Vec<CtLive>>,
    touch: Vec<(u8, f64, f64, bool)>,
}
impl PropsState {
    /// the list (made from the map on first use: contraptionsOf, a body at (c.x, c.y) turned c.angle * RAD, still)
    pub fn live(&mut self, room: &Room) -> &mut Vec<CtLive> {
        self.list.get_or_insert_with(|| {
            use crate::room::contraptions::ctread::{fam_of, Fam, RAD};
            crate::room::contraptions::read_contraptions(&room.map.def)
                .unwrap_or_default()
                .iter()
                .map(|c| {
                    let fam = fam_of(c.kind);
                    let ha = c.angle * RAD;
                    CtLive { is_crate: c.kind == "crate", is_glass: fam == Fam::Glass, body: !matches!(fam, Fam::Bridge | Fam::Launch), hx: c.x, hy: c.y, ha, x: c.x, y: c.y, a: ha, ..Default::default() }
                })
                .collect()
        })
    }
    /// groupD.ts resetProps: every crate back where the map starts it, still; every glass pane whole
    pub fn reset(&mut self, room: &Room) {
        for lv in self.live(room).iter_mut().filter(|l| l.body) {
            if lv.is_crate {
                (lv.x, lv.y, lv.a, lv.vx, lv.vy) = (lv.hx, lv.hy, lv.ha, 0.0, 0.0);
            } else if lv.is_glass {
                lv.until = 0.0;
            }
        }
    }
    /// brainProps.ts propsIn(room, x): each crate row moves that body (any live one), the touching list, each glass
    /// row its regrow tick
    pub fn take(&mut self, room: &Room, x: &Value) {
        let p = Props::take_value(x, &|id| room.players.iter().any(|b| b.id == id && b.body.is_some()));
        let l = self.live(room);
        for c in &p.crates {
            if let Some(lv) = l.get_mut(c.i).filter(|lv| lv.body) {
                (lv.x, lv.y, lv.a, lv.vx, lv.vy) = (c.x, c.y, c.angle, c.vx, c.vy);
            }
        }
        for &(i, until) in &p.glass {
            if let Some(lv) = l.get_mut(i).filter(|lv| lv.body && lv.is_glass) {
                lv.until = until;
            }
        }
        // (ctTouchSet: the whole list replaced, whenever the extra comes)
        self.touch = p.touch;
    }
    /// groupD.ts crates(room): the crates with a body, by contraption index
    pub fn crates(&mut self, room: &Room) -> Vec<(usize, CtLive)> {
        self.live(room).iter().enumerate().filter(|(_, l)| l.is_crate && l.body).map(|(i, l)| (i, *l)).collect()
    }
    /// ctTouching(body) in the copy: the prop's middle this ball touches and whether it is glass
    pub fn touching(&self, id: u8) -> Option<(f64, f64, bool)> {
        self.touch.iter().find(|t| t.0 == id).map(|t| (t.1, t.2, t.3))
    }
}

/// the mini-games whose map's crates and glass the Rust brain takes (s2_mini.rs plays, map.rs map_ok): a map (of one
/// floor or, brain-port-c, of layers) whose every contraption (movable props too) is a crate or a glass pane, and which
/// carries none as a free object list. For those, scope 1's only reads of them are ctGridCosts (`ct_grid_costs`) and ctUnstick's touching list
/// (Props::touching): ctBotHazards answers nothing without a motor or a dropper, and lineClear is the tiles'.
pub fn props_only(def: &Value) -> bool {
    let some = |v: &Value| match v {
        Value::Null => false,
        Value::Array(a) => !a.is_empty(),
        Value::Object(o) => !o.is_empty(),
        Value::Bool(b) => *b,
        _ => true,
    };
    // (a map of layers too, brain-port-c: botMap.ts ctGridCosts reads each contraption off the whole map onto its own
    // floor's grid, ct_grid_costs as well, and the games read the crates by contraption index whatever their floor; a
    // layer's own lists stay out, as map.rs map_ok and world.rs plays_on keep them)
    if some(&def["props"]) || def["layers"].as_array().is_some_and(|ls| ls.iter().any(|l| some(&l["contraptions"]) || some(&l["props"]))) {
        return false;
    }
    match crate::room::contraptions::read_contraptions(def) {
        Ok(l) => !l.is_empty() && l.iter().all(|c| matches!(c.kind, "crate" | "glass")),
        Err(_) => false,
    }
}

/// (brain-port-c) world.rs b1b3_widened's mark on a props game's map read as a flag map (s2_mini.rs plays): its free
/// objects of the kinds a mode's map takes on one floor (MODE_OBJ_KINDS) taken on a top-down map of layers too, each on
/// its own floor as objectCosts reads them (Herding with water, wlmini-herd)
pub const PROPS_LAYERS_MARK: &str = "_brainPropsLayers";

/// whether s2_mini.rs plays marks this props game's map with PROPS_LAYERS_MARK: a top-down map of layers whose
/// contraptions props_only takes
pub fn props_layers(def: &Value) -> bool {
    def["layers"].as_array().is_some_and(|l| !l.is_empty()) && def["gravity"].as_f64().unwrap_or(0.0) == 0.0 && props_only(def)
}

/// contraptions.ts ctGridCosts(m, cost, layer): the planner's costs of the map's contraptions and movable props where
/// the map starts them (intact glass +20, a motor's sweep +0.6, a crate that isn't metal or a turnstile +0.8, anything
/// else +4), on the cells each body comes within 0.3 of (a motor: its reach's disc), never on a wall, never a bridge,
/// only those on this layer. Added in f32 as the Float32Array does. (botMap.ts reads them off the ground's view; a map
/// with layers is not played with contraptions, props_only.)
pub fn ct_grid_costs(m: &ParsedMap, cost: &mut [f32], layer: i64) {
    use crate::room::contraptions::ctread::{body_of, fam_of, near_body, parts_of, reach_of, Fam};
    if off("BR_NOCTGRID") {
        return;
    }
    // (botMap.ts: off the whole map, `m.layers?.[0] ?? m`, on every layer's grid)
    let Ok(list) = crate::room::contraptions::read_contraptions(m.whole.as_deref().unwrap_or(&m.def)) else { return };
    let (w, h) = (m.w as i64, m.h as i64);
    for c in &list {
        let fam = fam_of(c.kind);
        if fam == Fam::Bridge || c.layer as i64 != layer {
            continue;
        }
        let parts = parts_of(&body_of(c));
        let r = reach_of(&parts);
        let add = if fam == Fam::Glass {
            20.0
        } else if fam == Fam::Motor {
            0.6
        } else if (c.kind == "crate" && c.mat != MAT_METAL) || c.kind == "turnstile" {
            0.8
        } else {
            4.0
        };
        let (y0, y1) = (max(0.0, (c.y - r).floor()) as i64, min((h - 1) as f64, (c.y + r).floor()) as i64);
        let (x0, x1) = (max(0.0, (c.x - r).floor()) as i64, min((w - 1) as f64, (c.x + r).floor()) as i64);
        for y in y0..=y1 {
            for x in x0..=x1 {
                let k = (y * w + x) as usize;
                if cost[k] == f32::INFINITY {
                    continue;
                }
                let (px, py) = (x as f64 + 0.5, y as f64 + 0.5);
                let on = if fam == Fam::Motor { (px - c.x).powi(2) + (py - c.y).powi(2) <= r * r } else { near_body(&parts, c.x, c.y, c.angle, px, py, 0.3) };
                if on {
                    cost[k] = (cost[k] as f64 + add) as f32;
                }
            }
        }
    }
}
/// map.ts MAT_CODE of metal (cad.ts CAD_MATS order, from 1)
const MAT_METAL: u8 = 6;

/// Cannon wars' map as s2_mini.rs plays reads it (its game set aside, its crates and glass taken by props_only): a mode's
/// map plays_mode takes once its top-down cannon tiles are set aside, and that plays() takes with them (B1b's top-down
/// cannons, proven on flag games: Cannon wars' bots go at the core and the planner reads the cannons as a flag game's)
pub fn cannons_ok(d2: &Value, settings: &Value, levels: &[&str]) -> bool {
    let mut d3 = d2.clone();
    if let Some(rows) = d3["tiles"].as_array_mut() {
        for r in rows.iter_mut() {
            if let Some(t) = r.as_str() {
                *r = Value::from(t.replace('V', "."));
            }
        }
    }
    super::world::plays_mode(&d3, settings, levels) && super::world::plays(d2, settings, levels) && levels.iter().all(|l| super::world::level_ok(l))
}

// ---------- props on a flag map (brain-props) ----------

/// a check's control switch (BR_NOCTHZ=1: no motors in the look ahead; BR_NOCTTOUCH=1: no touching list on a flag map;
/// BR_NOCTGRID=1: no ctGridCosts), read once
fn off(name: &'static str) -> bool {
    static S: std::sync::OnceLock<[bool; 3]> = std::sync::OnceLock::new();
    let v = S.get_or_init(|| ["BR_NOCTHZ", "BR_NOCTTOUCH", "BR_NOCTGRID"].map(|k| std::env::var(k).is_ok_and(|v| v == "1")));
    match name {
        "BR_NOCTHZ" => v[0],
        "BR_NOCTTOUCH" => v[1],
        _ => v[2],
    }
}

/// a map with props as propsBrain.ts mapHasProps reads it (contraptions.rs has_props: a contraption, an anvil, a movable
/// block or a movable drawn shape)
pub fn flag_props(def: &Value) -> bool {
    crate::room::contraptions::has_props(def)
}

/// the props a flag game of its own (world.rs plays_flag) plays: on a top-down map of one floor, every contraption the
/// map reads (any kind: the copy is never stepped, so its bots read the props only through ctGridCosts where the map
/// starts them, ctBotHazards' motors on their clocks as buildContraptions starts them, and ctUnstick's touching list
/// from the room's block), movables within MOVABLE_MAX (past it they stay walls and blocks, as movable.ts says). A map's
/// `props` list (not a contraption list) is refused.
pub fn flag_ok(def: &Value) -> bool {
    let some = |v: &Value| match v {
        Value::Null => false,
        Value::Array(a) => !a.is_empty(),
        Value::Object(o) => !o.is_empty(),
        Value::Bool(b) => *b,
        _ => true,
    };
    if (some(&def["layers"]) && !LAYERS) || some(&def["props"]) || (def["gravity"].as_f64().unwrap_or(0.0) != 0.0 && !GRAV) {
        return false;
    }
    crate::room::contraptions::read_contraptions(def).is_ok()
}
/// (gravity maps: brain-props piece 1b)
const GRAV: bool = true;
/// (multi-layer maps: brain-props piece 1c)
const LAYERS: bool = true;

/// the map as plays() reads it once its props are set aside (flag_ok): no contraptions, the movables (movable.ts
/// movablesOf: the first MOVABLE_MAX movable drawn shapes, blocks and anvils) out of the objects and drawn walls; past
/// the cap a movable block or shape stays a wall, so it is read as one without `mov`
pub fn without_props(def: &Value) -> Value {
    use super::w3shared::truthy;
    let mut d = def.clone();
    let mv = crate::cad::movables_of(def);
    if let Some(o) = d.as_object_mut() {
        o.remove("contraptions");
    }
    // (objects.ts isMovableObj: by id; an anvil past the cap is no wall either: objects.ts buildObjIndex has no anvil)
    if let Some(a) = d["objects"].as_array_mut() {
        a.retain(|o| !(truthy(o) && (o["kind"] == "anvil" || mv.objs.contains(&o["id"]))));
        for o in a.iter_mut() {
            if o["kind"] == "block" && truthy(&o["params"]["mov"]) {
                o["params"]["mov"] = Value::Bool(false);
            }
        }
    }
    let strip = |a: &mut Vec<Value>, l: usize| {
        let mvd: Vec<usize> = mv.drawn.iter().filter(|x| x.0 == l).map(|x| x.1).collect();
        let mut i = 0usize;
        a.retain(|_| {
            let keep = !mvd.contains(&i);
            i += 1;
            keep
        });
        for n in a.iter_mut() {
            if n.is_object() && truthy(&n["mov"]) {
                n["mov"] = Value::Bool(false);
            }
        }
    };
    if let Some(a) = d["drawn"].as_array_mut() {
        strip(a, 0);
    }
    if let Some(ls) = d["layers"].as_array_mut() {
        for (k, l) in ls.iter_mut().enumerate() {
            if let Some(a) = l["drawn"].as_array_mut() {
                strip(a, k + 1);
            }
        }
    }
    d
}

/// one motor of the copy's world (contraptions.ts Live of the motor family): its home, floor, solid parts and reach,
/// its gear's leader and, wired, the clock buildContraptions starts it on (never moved: the copy is never stepped)
#[derive(Clone, Debug)]
struct Motor {
    c: crate::room::contraptions::ctread::Ct,
    parts: Vec<crate::room::contraptions::ctread::Part>,
    reach: f64,
    lead: Option<usize>,
    clock: Option<(f64, f64, f64)>,
}

/// what the copy keeps of a map's props for scope 1 (S2Books.props): the props block last heard (botBrainWorld.ts
/// this.props, put back on every state), the touching list it gives the balls with a body now (ctTouchSet), and the
/// map's motors by contraption index (None: not a motor)
#[derive(Default)]
pub struct FlagProps {
    last: Option<Value>,
    touch: Vec<(u8, f64, f64, bool)>,
    motors: Option<Vec<Option<Motor>>>,
}

impl FlagProps {
    /// the props block last heard
    pub fn last(&self) -> Option<&Value> {
        self.last.as_ref()
    }
}

/// botBrainWorld.ts state: `if (s.props !== undefined) this.props = ...; if (this.props) propsFromState(room, ...)`
/// (propsIn's touching list: every row of a ball with a body, the last of a ball's winning; a mini-game's own props
/// stay its own: s2_mini touching first)
pub fn flag_state_in(b: &mut FlagProps, room: &Room, blocks: &[u8]) {
    if b.motors.is_none() {
        b.motors = Some(motors_of(&room.map.def));
    }
    if let Some(j) = super::s2_modes::blocks_tail(blocks).props {
        b.last = serde_json::from_str(j).ok();
    }
    if let Some(w) = &b.last {
        b.touch = Props::take_value(w, &|id| room.players.iter().any(|p| p.id == id && p.body.is_some())).touch;
    }
}

/// bot.ts ctUnstick's ctTouching(body) in the copy: the mini-game's props first (s2_mini.rs), else the flag map's block
pub fn touching(cx: &super::bot::Ctx, id: u8) -> Option<(f64, f64, bool)> {
    if cx.books.s2.mini.is_some() {
        return super::s2_mini::touching(cx, id);
    }
    if off("BR_NOCTTOUCH") {
        return None;
    }
    cx.books.s2.props.touch.iter().find(|t| t.0 == id).map(|t| (t.1, t.2, t.3))
}

/// buildContraptions' motors: each one's parts (solidPartsOf), its clock when wired (CLOCK1 with rate 1 for stop and
/// reverse, else 0), and the gears' leaders (byId: the last contraption of an id; a loop is broken where it closes)
fn motors_of(def: &Value) -> Vec<Option<Motor>> {
    use crate::room::contraptions::ctread::{fam_of, reach_of, solid_parts_of, Fam};
    let Ok(list) = crate::room::contraptions::read_contraptions(def) else { return vec![] };
    let mut out: Vec<Option<Motor>> = list
        .iter()
        .map(|c| {
            (fam_of(c.kind) == Fam::Motor).then(|| {
                let parts = solid_parts_of(c);
                let reach = reach_of(&parts);
                let clock = c.wire.map(|_| (0.0, 0.0, if matches!(c.act, Some("stop") | Some("reverse")) { 1.0 } else { 0.0 }));
                Motor { c: c.clone(), parts, reach, lead: None, clock }
            })
        })
        .collect();
    for i in 0..out.len() {
        let Some(g) = out[i].as_ref().and_then(|m| m.c.gear.clone()) else { continue };
        let Some(j) = list.iter().rposition(|q| q.id == g) else { continue };
        if out[j].is_none() {
            continue;
        }
        let (mut k, mut n) = (Some(j), 0);
        while let Some(kk) = k {
            if kk == i || n >= 12 {
                break;
            }
            n += 1;
            k = out[kk].as_ref().and_then(|m| m.lead);
        }
        if k == Some(i) {
            continue;
        }
        out[i].as_mut().unwrap().lead = Some(j);
    }
    out
}

/// ctMotorDeg in the copy: a follower by its leader, else motorDegAt on its clock
fn motor_deg(ms: &[Option<Motor>], i: usize, t: f64, depth: u32) -> f64 {
    let m = ms[i].as_ref().unwrap();
    if let (Some(l), true) = (m.lead, depth < 12) {
        let lc = &ms[l].as_ref().unwrap().c;
        return m.c.angle + m.c.phase.unwrap_or(0.0) + m.c.ratio.unwrap_or(-1.0) * (motor_deg(ms, l, t, depth + 1) - lc.angle);
    }
    let at = m.clock.map_or(t, |(t0, m0, rate)| m0 + rate * (t - t0));
    crate::room::contraptions::ctmotor::motor_deg_at(&m.c, at)
}

/// contraptions.ts ctBotHazards(world, t, px, py, ballR, ticks, floor) in the copy: circles round each motor's body near
/// (px, py) where it will be k ticks on (k from 2 by 4), as [x, y, reach, 16 + k]; the copy's droppers never drop and
/// its launchers never fire (it is never stepped), so they add nothing
#[allow(clippy::too_many_arguments)]
pub fn ct_bot_hazards(b: &FlagProps, t: f64, px: f64, py: f64, ball_r: f64, ticks: f64, floor: i64, out: &mut Vec<f64>) {
    use crate::room::contraptions::ctread::{Part, RAD};
    let Some(ms) = b.motors.as_deref() else { return };
    if off("BR_NOCTHZ") {
        return;
    }
    for (i, m) in ms.iter().enumerate() {
        let Some(m) = m else { continue };
        if m.c.layer as i64 != floor {
            continue;
        }
        if super::jsnum::hypot(m.c.x - px, m.c.y - py) > m.reach + 7.0 {
            continue;
        }
        let (hx, hy) = (m.c.x, m.c.y);
        let mut k = 2.0;
        while k <= ticks {
            let deg = motor_deg(ms, i, t + k, 0);
            let (co, si) = (crate::jsmath::cos(deg * RAD), crate::jsmath::sin(deg * RAD));
            for p in &m.parts {
                let pts = match p {
                    Part::Circle(x, y, r) => {
                        out.extend_from_slice(&[hx + x * co - y * si, hy + x * si + y * co, r + ball_r + 0.1, 16.0 + k]);
                        continue;
                    }
                    Part::Poly(pts) => pts,
                    Part::Wall(w) => &w.pts,
                };
                for j in 0..pts.len() {
                    let (a, bb) = (pts[j], pts[(j + 1) % pts.len()]);
                    let n = max(1.0, (super::jsnum::hypot(bb.0 - a.0, bb.1 - a.1) / 0.5).ceil());
                    let mut s = 0.0;
                    while s < n {
                        let (x, y) = (a.0 + ((bb.0 - a.0) * s) / n, a.1 + ((bb.1 - a.1) * s) / n);
                        out.extend_from_slice(&[hx + x * co - y * si, hy + x * si + y * co, ball_r + 0.12, 16.0 + k]);
                        s += 1.0;
                    }
                }
            }
            k += 4.0;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn props_in_rules() {
        let j = r#"{"c":[[0,1,2,0.5,0,0,0],[1,1,2],[0,3,4,0,1,1,0]],"g":[[2,0],[3,90]],"t":[[5,1,2,1],[6,1,2,0],[5,7,8,0],[9,1,2]]}"#;
        let p = Props::take(j, &|id| id != 6).unwrap();
        assert_eq!(p.crates.len(), 1);
        assert_eq!((p.crates[0].x, p.crates[0].y), (3.0, 4.0));
        assert_eq!(p.touching(5), Some((7.0, 8.0, false)));
        assert_eq!(p.touching(6), None);
        assert_eq!(p.glass_whole(2), Some(true));
        assert_eq!(p.glass_whole(3), Some(false));
    }

    /// props on a flag map (brain-props): a flag game of its own plays them (plays_any), crates, motors, hinges,
    /// movable blocks and anvils, on one floor, top-down or gravity; plays() (the mini-games and the modes ask it) and
    /// plays_mode keep refusing them, and Knockout decides as before (s2b.rs plays)
    #[test]
    fn flag_props_plays() {
        use super::super::world::{plays, plays_any, plays_mode};
        let s = serde_json::json!({});
        let tiles = serde_json::json!(["##########", "#r......b#", "#........#", "##########"]);
        let flag = |extra: Value| {
            let mut d = serde_json::json!({ "id": "f", "mode": "ctf", "tiles": tiles.clone() });
            for (k, v) in extra.as_object().unwrap() {
                d[k] = v.clone();
            }
            d
        };
        let crate_ = serde_json::json!({ "contraptions": [{ "id": "c", "kind": "crate", "x": 4.5, "y": 2.5, "angle": 0 }] });
        let motor = serde_json::json!({ "contraptions": [{ "id": "m", "kind": "spinner", "x": 4.5, "y": 2.5, "angle": 0 }] });
        let hinge = serde_json::json!({ "contraptions": [{ "id": "h", "kind": "seesaw", "x": 4.5, "y": 2.5, "angle": 0 }] });
        let mov = serde_json::json!({ "objects": [{ "id": "b", "kind": "block", "x": 4.5, "y": 2.5, "angle": 0, "w": 1, "h": 1, "params": { "mov": 2 } }] });
        let anvil = serde_json::json!({ "objects": [{ "id": "a", "kind": "anvil", "x": 4.5, "y": 2.5, "angle": 0 }] });
        for e in [&crate_, &motor, &hinge, &mov, &anvil] {
            let d = flag(e.clone());
            assert!(flag_props(&d), "{e}");
            assert!(plays_any(&d, &s, &["expert"]), "{e}");
            assert!(plays_any(&d, &s, &["rookie"]), "{e}");
            assert!(!plays(&d, &s, &["expert"]), "{e}");
            assert!(!plays_mode(&d, &s, &["expert"]), "{e}");
            let mut g = d.clone();
            g["gravity"] = Value::from(11);
            assert!(plays_any(&g, &s, &["expert"]), "{e}");
            let mut k = d.clone();
            k["mode"] = Value::from("knock");
            // (Knockout decides as before, s2b.rs plays: its top-down maps took contraptions already)
            assert_eq!(plays_any(&k, &s, &["elite"]), super::super::s2b::plays(&k), "{e}");
            for m in ["egg", "infect", "race", "rally"] {
                let set_aside = true;
                let mut x = d.clone();
                x["mode"] = Value::from(m);
                assert_eq!(plays_any(&x, &s, &["elite"]), set_aside, "{m} {e}");
            }
        }
        // (a map's `props` list is not a contraption list: refused)
        assert!(!plays_any(&flag(serde_json::json!({ "props": [{ "kind": "crate" }], "contraptions": crate_["contraptions"].clone() })), &s, &["expert"]));
        // (the rest of the map still decides: host rules the copy doesn't take)
        assert!(!plays_any(&flag(crate_.clone()), &serde_json::json!({ "rules": { "noSuchRule": 1 } }), &["expert"]));
        assert!(plays_any(&flag(crate_.clone()), &serde_json::json!({ "rules": { "jump": 1 } }), &["expert"]));
        // (without_props: the movables out, the rest kept)
        let b = without_props(&flag(serde_json::json!({ "objects": [mov["objects"][0].clone(), { "id": "s", "kind": "spike", "x": 2.5, "y": 2.5 }] })));
        assert_eq!(b["objects"].as_array().unwrap().len(), 1);
        assert!(b["contraptions"].is_null());
    }
}
