//! Contraptions' crates (shared/contraptions.ts, the 'free' family of dynamic props) as the TypeScript room plays them:
//! a map's crates (MapDef.contraptions kind 'crate') and its movable wall blocks (MapDef.objects kind 'block' with
//! params.mov: movable.ts, built as crates with their box for a body), on the ground of a top-down map.
//! - Read (readContraptions): each contraption cleaned (cleanContraption), at most CT_MAX, dynamic bodies kept to
//!   CT_PROPS (80 on TagBalls' own Bowling alley, BIG_CT), the movable blocks after them. Only crates with a box body;
//!   any other kind or body keeps the map out (map_ok), as do anvils and movable drawn shapes.
//! - Built (buildContraptions, physics.ts createWorld: after the hazards' bodies, before the ball pit and loadMap's
//!   own bodies): a static ground body, then per crate in map order a dynamic body with its box (planck's hull), its
//!   mass by planck's sums (resetMassData), its drag (setLinearDamping then setAngularDamping), every call as the
//!   facade (b2/world.ts) makes it, so the native module sees the same bits.
//! - Each tick: after the step (ctAfter) a crate all but stopped stops (a metal one only once no ball leans on it);
//!   crates resting on buttons press them (ctButtonsPressed: room.rs update_switches, nobody's team); a blast pushes
//!   metal ones (ctBlast: room.rs explode); a Grapple hooks a crate (physics.ts hookCast with crates, crateRope); the
//!   field holding still at the end stops them too (heldTick).
//! - The snapshot's props block (ctSnapRecs, ctSnapBytes): each crate's sync slot (SLOT_FREE) when it changed past
//!   what anyone can see, or at its keyframe, after every other block: wire 2's (0xC7: the angle from its start,
//!   speeds in 256ths) in the room's body, wire 3's (0xC8: the body's own float32 state) for pages that said v 3 or up.
//! - A material (cad.ts CAD_MATS but sticky and slick, whose pull isn't ported): its friction, bounce and weight
//!   (metal 8 times as dense, more drag), and propMat's rule on what it touches (the world's pre-solve: sim.rs).
//! On a side-view gravity map (cw.grav): every dynamic prop's gravity is a force in every substep (B3World.subGravity,
//! ct_sub_gravity: its own once-a-step gravity off from its first step in play, the force its facade mass × its
//! gravity scale), a crate has a little air (0.1, 0.3) for drag, an anvil dropper's anvil stays in play held by its
//! gravity scale and falls when let go (a push of 3 down; a zone dropper goes when a ball is under it within `len`; a
//! deadly one pops the balls it falls on at 3 tiles/s or more), cannonballs keep their speed (no drag) and live out
//! their life ('time'); props count as walls for a wall jump (gravity.rs wall_side_of), a sticky or slick one grips by
//! its own material (sticky_grip), and a Ground Pound shoves them (an impulse of 0.6 of their mass).
//! The Party mini-games build on the same list: `CtWorld.list` by contraption index (body, kind, family, home), and
//! Room's ct_* helpers below (groupD.ts resetProps's order, brainProps.ts propsOut, ctTouching).
// (the mini-games' API below is for the Party ports that build on it)
#![allow(dead_code)]
use super::{js_hypot, js_round, Room};
use crate::objects::truthy;
pub use ctread::{Ct, CtBody, Fam, Part};
use ctread::{fin, mat_code};
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};

/// cleanContraption and the bodies' parts (ctread.rs); glass panes (ctglass.rs)
#[path = "ctread.rs"]
pub mod ctread;
#[path = "ctglass.rs"]
pub mod ctglass;
#[path = "ctmotor.rs"]
pub mod ctmotor;
#[path = "cthinge.rs"]
pub mod cthinge;
#[path = "ctdrop.rs"]
pub mod ctdrop;
#[path = "ctfree.rs"]
pub mod ctfree;
#[path = "ctshot.rs"]
pub mod ctshot;
/// (props on a multi-layer map's floors: ctlayers.rs)
#[path = "ctlayers.rs"]
pub mod ctlayers;

/// contraptions per map; dynamic bodies per map; sync slots
pub const CT_MAX: usize = 64;
pub const CT_PROPS: usize = 24;
pub const CT_SLOTS: usize = 128;
/// every slot is sent at least this often
pub const CT_KEYFRAME: u32 = 30;
/// a crate slower than this (tiles/s and rad/s) stops
const SETTLE: f64 = 0.02;
/// a ball's mass (radius 0.475, density 1)
pub const BALL_MASS: f64 = std::f64::consts::PI * 0.475 * 0.475;
const RAD: f64 = std::f64::consts::PI / 180.0;
/// the props' collision category; walls' and ramp lips'
pub(crate) const CAT_PROP: i32 = 0x40;
pub(crate) const CAT_WALL: i32 = 0x1;
pub(crate) const CAT_LIP: i32 = 0x10;
/// metal: density times its weight's, drag times
pub(crate) const METAL_DENS: f64 = 8.0;
const METAL_DRAG: f64 = 1.4;
/// contraptions.ts MAT_REST by code
pub(crate) const MAT_REST: [f64; 7] = [1.1, 0.0, 0.02, 0.02, 0.2, 0.03, 1.25];
/// contraptions.ts ICE_FRICTION, METAL_REST
const ICE_FRICTION: f64 = 0.01;
const METAL_REST: f64 = 0.03;
/// movable.ts MOV_WEIGHTS
const MOV_WEIGHTS: [f64; 3] = [0.4, 1.0, 3.0];
/// the crate's default drag (CT.crate.dflt.damp)
const CRATE_DAMP: f64 = 1.5;
/// the sync slot kinds (SLOT_FREE, SLOT_GLASS) and the block marks
pub const SLOT_MOTOR: u8 = 0;
pub const SLOT_HINGE: u8 = 1;
pub const SLOT_SLIDE: u8 = 2;
pub const SLOT_BRIDGE: u8 = 5;
pub const SLOT_DROP: u8 = 8;
pub const SLOT_SHOT: u8 = 9;
pub const SLOT_FREE: u8 = 3;
pub const SLOT_GLASS: u8 = 4;
/// (the ball pit's balls, ctSyncBodies' dots: pit.rs)
pub const SLOT_DOT: u8 = 7;
const MARK: u8 = 0xc7;
const MARK3: u8 = 0xc8;

/// contraptions.ts readContraptions (BIG_CT: TagBalls' Bowling alley takes 80) with movableProps' blocks after; Err:
/// movables this room doesn't read (an anvil, a movable drawn shape)
pub fn read_contraptions(def: &Value) -> Result<Vec<Ct>, &'static str> {
    let mv = movable_props(def)?;
    let Some(raw) = def["contraptions"].as_array().filter(|a| !a.is_empty()) else { return Ok(mv) };
    let rows = def["tiles"].as_array().map_or(&[][..], |v| &v[..]);
    let (w, h) = (rows.iter().map(|r| r.as_str().map_or(0, crate::objects::js_len)).max().unwrap_or(0) as f64, rows.len() as f64);
    let layers = def["layers"].as_array().map_or(0, |a| a.len());
    let big = if def["author"] == "TagBalls" && def["id"] == "mini-alley" { 80 } else { 0 };
    let mut out: Vec<Ct> = vec![];
    let mut ids: HashSet<String> = HashSet::new();
    let mut props = 0;
    for r in raw {
        if out.len() >= CT_MAX.max(big) {
            break;
        }
        let Some(mut c) = ctread::clean(r, w, h, layers) else { continue };
        let n = ctread::prop_count(&c);
        if n > 0 && props + n > CT_PROPS.max(big) {
            continue;
        }
        props += n;
        if c.id.is_empty() || ids.contains(&c.id) {
            let mut k = out.len();
            while ids.contains(&format!("c{k}")) {
                k += 1;
            }
            c.id = format!("c{k}");
        }
        ids.insert(c.id.clone());
        out.push(c);
    }
    out.extend(mv);
    Ok(out)
}

/// movableProps: the map's movable blocks (movablesOf's objects, its raw objects as the TypeScript reads them) as
/// crates with their box; anvils and movable drawn shapes aren't played here
fn movable_props(def: &Value) -> Result<Vec<Ct>, &'static str> {
    let objs = def["objects"].as_array().map_or(&[][..], |v| &v[..]);
    let any = mov_drawn(def) || objs.iter().any(|o| o["kind"] == "anvil" || (o["kind"] == "block" && truthy(&o["params"]["mov"])));
    if !any || !def["tiles"].is_array() {
        return Ok(vec![]);
    }
    let m = crate::cad::movables_of(def);
    let mut out = vec![];
    // (movable drawn shapes first: each a crate whose body is its shape about the middle of its area, its weight its
    // setting's, its material its own)
    if !m.drawn.is_empty() {
        let rows = def["tiles"].as_array().map_or(&[][..], |v| &v[..]);
        let (w, h) = (rows.iter().map(|r| r.as_str().map_or(0, crate::objects::js_len)).max().unwrap_or(0) as f64, rows.len() as f64);
        for &(l, i) in &m.drawn {
            let list = if l == 0 { &def["drawn"] } else { &def["layers"][l - 1]["drawn"] };
            let Some(n) = crate::cad::clean_cad(&list[i], &mut 0, 0) else { return Err("movable drawn shapes") };
            let (mut a, mut x, mut y) = (0.0, 0.0, 0.0);
            for f in crate::cad::resolve_node(&n, w, h, 0) {
                if !f.closed || f.ghost {
                    continue;
                }
                let sw = if cthinge::ring_mass(&f.pts).0 < 0.0 { -1.0 } else { 1.0 };
                for r in std::iter::once(&f.pts).chain(f.holes.iter().flatten()) {
                    let (ra, cx, cy, _) = cthinge::ring_mass(r);
                    a += ra * sw;
                    x += cx * sw;
                    y += cy * sw;
                }
            }
            if !(a > 1e-6) {
                continue;
            }
            let (px, py) = (ctread::snap64(x / a), ctread::snap64(y / a));
            let bare = crate::cad::CadNode { mov: 0, mat: None, ..n.clone() };
            let Ok(node) = crate::cad::transform_node(&bare, &crate::cad::translate(-px, -py)) else { return Err("movable drawn shapes") };
            let mass = MOV_WEIGHTS.get(n.mov as usize - 1).copied().unwrap_or(1.0);
            out.push(Ct { id: format!("~d{l}_{i}"), kind: "crate", x: px, y: py, angle: 0.0, body: Some(CtBody::Cad { node: Box::new(node), ox: 0.0, oy: 0.0 }), mass: Some(mass), mat: n.mat.map_or(0, |m| m as u8 + 1), layer: l as u8, ..Default::default() });
        }
    }
    for id in &m.objs {
        let Some(o) = objs.iter().find(|q| q["id"] == *id) else { continue };
        let (Some(x), Some(y), Some(a)) = (fin(&o["x"]), fin(&o["y"]), fin(&o["angle"])) else { return Err("movable blocks") };
        let size = |k: &str, d: f64| -> Result<f64, &'static str> { if o[k].is_null() { Ok(d) } else { fin(&o[k]).ok_or("movable blocks") } };
        // (its layer: a whole one of the map's, ctlayers.rs; any other truthy one isn't followed)
        let (layer, odd) = ctlayers::obj_layer(def, &o["layer"]);
        if o["kind"] == "anvil" {
            // (an anvil: its shape seen from above (a gravity map's side-on one isn't played), solid metal, heavy)
            let path = anvil_path(size("w", ANVIL_W)?, size("h", ANVIL_H)?, super::gravity::map_gravity(def) > 0.0);
            let Some(node) = crate::cad::clean_cad(&json!({ "path": path }), &mut 0, 0) else { return Err("anvils") };
            let id = format!("~o{}", id.as_str().map_or_else(|| id.to_string(), String::from));
            out.push(Ct { id, kind: "crate", x, y, angle: a, body: Some(CtBody::Cad { node: Box::new(node), ox: 0.0, oy: 0.0 }), mat: 6, mass: Some(ANVIL_MASS), anvil: true, odd, layer, ..Default::default() });
            continue;
        }
        // (MOV_WEIGHTS[params.mov ?? 2] ?? 1: a key 1 to 3, as a number or its text)
        let mv = &o["params"]["mov"];
        let key = if mv.is_null() { Some(2.0) } else { mv.as_f64().or_else(|| mv.as_str().and_then(|s| s.parse::<f64>().ok()).filter(|_| mv.as_str().map_or(false, |s| matches!(s, "1" | "2" | "3")))) };
        let mass = match key { Some(k) if k == 1.0 || k == 2.0 || k == 3.0 => MOV_WEIGHTS[k as usize - 1], _ => 1.0 };
        let id = format!("~o{}", id.as_str().map_or_else(|| id.to_string(), String::from));
        let body = CtBody::Bar { w: size("w", 2.0)?, h: size("h", 1.0)?, ox: 0.0, oy: 0.0 };
        out.push(Ct { id, kind: "crate", x, y, angle: a, body: Some(body), mat: mat_code(&o["params"]["mat"]), mass: Some(mass), odd, layer, ..Default::default() });
    }
    Ok(out)
}

/// movable.ts ANVIL_MASS; contraptions.ts ANVIL_W, ANVIL_H
const ANVIL_MASS: f64 = 2.2;
const ANVIL_W: f64 = 1.6;
const ANVIL_H: f64 = 0.9;
/// contraptions.ts anvilPath: an anvil's outline in its own frame, w along its arrow and h across, at 1/256 of a tile
fn anvil_path(w: f64, h: f64, side: bool) -> Value {
    let q = |u: f64, v: f64| json!([js_round(u * w * 256.0) / 256.0, js_round(v * h * 256.0) / 256.0]);
    let pts: &[(f64, f64)] = if side {
        &[(-0.5, -0.5), (0.5, -0.5), (0.5, -0.32), (0.28, -0.26), (0.2, 0.28), (0.38, 0.5), (-0.3, 0.5), (-0.14, 0.28), (-0.2, -0.26), (-0.4, -0.3), (-0.5, -0.4)]
    } else {
        &[(-0.5, -0.5), (0.16, -0.5), (0.27, -0.25), (0.5, -0.05), (0.5, 0.05), (0.27, 0.25), (0.16, 0.5), (-0.5, 0.5)]
    };
    let mut cmds = vec![];
    for (i, p) in pts.iter().enumerate() {
        let xy = q(p.0, p.1);
        cmds.push(json!([if i == 0 { "M" } else { "L" }, xy[0], xy[1]]));
    }
    cmds.push(json!(["Z"]));
    Value::Array(cmds)
}

/// any contraption or movable on this map (contraptionsOf non-empty, or a raw list the TypeScript reads to none)
pub fn has_props(def: &Value) -> bool {
    def["contraptions"].as_array().map_or(false, |a| !a.is_empty()) || def["objects"].as_array().map_or(false, |a| a.iter().any(|o| o["kind"] == "anvil" || (o["kind"] == "block" && truthy(&o["params"]["mov"])))) || mov_drawn(def)
}
/// movable.ts hasMovables' drawn part: a movable drawn shape on the ground or on any layer (a layer's alone was missed
/// before rs-lprops: no props were built, so the shape was neither a wall nor a prop)
fn mov_drawn(def: &Value) -> bool {
    let any = |l: &Value| l.as_array().map_or(false, |a| a.iter().any(|n| truthy(&n["mov"])));
    any(&def["drawn"]) || def["layers"].as_array().map_or(false, |ls| ls.iter().any(|l| any(&l["drawn"])))
}

/// one contraption this room plays: a crate with a box body, or a glass pane of a bar, cross, disc or arm, of any
/// material but sticky and slick (their pull isn't ported), on the ground, every setting read as the TypeScript reads it
fn played(c: &Ct) -> bool {
    // (on any floor of a multi-layer map: ctlayers.rs)
    if c.odd {
        return false;
    }
    match ctread::fam_of(c.kind) {
        // (a crate of any body: ctfree.rs)
        Fam::Free => c.kind == "crate",
        Fam::Glass => matches!(ctread::body_of(c), CtBody::Bar { .. } | CtBody::Cross { .. } | CtBody::Disc { .. } | CtBody::Arm { .. }),
        // (motors of every body: ctmotor.rs; hinges, slides and rope bridges: cthinge.rs)
        Fam::Motor | Fam::Hinge | Fam::Slide | Fam::Bridge => true,
        // (anvil droppers on a top-down map: ctdrop.rs)
        Fam::Drop => true,
        // (cannonball launchers on a top-down map: ctshot.rs)
        Fam::Launch => true,
    }
}

/// a map whose props this room plays (rotations.rs lets `contraptions` and movable blocks through on it): none, or
/// only the ones `played` takes, on any floor (top-down or side-view gravity: the gravity branches are cw.grav's, and
/// B3World.subGravity's force, ct_sub_gravity; a multi-layer map's floors, ctlayers.rs), beside every tile and free
/// object (on one floor since rust-gravity-14, on a multi-layer map since rs-lprops)
pub fn map_ok(def: &Value) -> bool {
    map_ok_with(def, "")
}
/// map_ok for a mini-game's own map (rotations.rs: Curling's bumper posts; every tile is taken now, so `_allow` is moot)
pub fn map_ok_with(def: &Value, _allow: &str) -> bool {
    if !has_props(def) {
        return true;
    }
    let Ok(list) = read_contraptions(def) else { return false };
    // (past MOVABLE_MAX a movable stays a wall, as movable.ts says: the walls take whatever movables_of leaves out)
    // (a multi-layer map's props on its floors, every layer's tiles read: ctlayers.rs; a gravity map's: cw.grav)
    if def["layers"].as_array().is_none() && !def["layers"].is_null() {
        return false;
    }
    // (every tile and free object beside them: rust-gravity-14 on one floor, rs-lprops on a multi-layer map)
    list.iter().all(played)
}
/// a map with glass panes (feat custom-glass), motors (custom-motors), or hinges, slides, rope bridges or anvil
/// droppers (custom-hinges)
pub fn has_glass(def: &Value) -> bool {
    read_contraptions(def).map_or(false, |l| l.iter().any(|c| c.kind == "glass"))
}
pub fn has_motors(def: &Value) -> bool {
    read_contraptions(def).map_or(false, |l| l.iter().any(|c| ctread::fam_of(c.kind) == Fam::Motor))
}
/// a crate whose body isn't a plain box, a sticky or slick prop, or an anvil (custom-props)
pub fn has_props_more(def: &Value) -> bool {
    read_contraptions(def).map_or(false, |l| l.iter().any(|c| (c.kind == "crate" && !matches!(c.body, None | Some(CtBody::Bar { .. }))) || c.mat == 3 || c.mat == 4))
}
/// a cannonball launcher (custom-launchers); a movable drawn shape (custom-movables)
pub fn has_launchers(def: &Value) -> bool {
    read_contraptions(def).map_or(false, |l| l.iter().any(|c| c.kind == "launcher"))
}
pub fn has_movable_shapes(def: &Value) -> bool {
    !crate::cad::movables_of(def).drawn.is_empty()
}
pub fn has_hinges(def: &Value) -> bool {
    read_contraptions(def).map_or(false, |l| l.iter().any(|c| matches!(ctread::fam_of(c.kind), Fam::Hinge | Fam::Slide | Fam::Bridge | Fam::Drop)))
}

/// one live prop (contraptions.ts Live), by contraption index
#[derive(Clone, Debug)]
pub struct CtLive {
    pub i: usize,
    pub kind: &'static str,
    pub fam: Fam,
    pub c: Ct,
    /// its body (-1 none) and shapes in the order made (tb2 handles)
    pub body: i32,
    pub shapes: Vec<i32>,
    /// a crate's polygon's centroid (planck's)
    pub centroid: (f64, f64),
    /// where it starts: the anchor and angle (radians)
    pub hx: f64,
    pub hy: f64,
    pub ha: f64,
    /// its floor (0, the ground)
    pub l: u8,
    /// the body's mass and centre (body frame), as the facade has them (0 for a kinematic body)
    pub mass: f64,
    pub cx: f64,
    pub cy: f64,
    /// its solid parts in its own frame and its reach
    pub parts: Vec<Part>,
    pub reach: f64,
    /// glass: the tick it regrows (0 whole, -1 broken for good)
    pub until: i64,
    /// a wired motor's clock, its button's feature and last state (toggle), on (toggle)
    pub clock: Option<ctmotor::Clock>,
    pub btn: Option<usize>,
    pub btn_was: bool,
    pub on: bool,
    /// gears: the leader's index
    pub lead: Option<usize>,
    /// a motor's angle and spin after the build's placeMotors (the facade's cache)
    pub pose0: Option<(f64, f64)>,
    /// sliders and trampolines: the way it moves (a unit vector)
    pub ux: f64,
    pub uy: f64,
    /// each dynamic polygon's centroid (planck's m_centroid), by shape
    pub cents: Vec<(i32, (f64, f64))>,
    /// a bridge's planks (bodies), each one's length, and where each was made (x, y, angle)
    pub planks: Vec<i32>,
    pub chords: Vec<f64>,
    pub plank0: Vec<(f64, f64, f64)>,
    /// an anvil dropper: 0 held, 1 dropping, 2 down, and the tick it dropped
    pub drop: (u8, i64),
    /// a launcher's cannonballs (bodies) and the tick each was fired (0: not out)
    pub shots: Vec<i32>,
    pub shot_at: Vec<i64>,
    /// the masses of a bridge's planks and a launcher's cannonballs, as the facade keeps them (subGravity's)
    pub bmass: Vec<f64>,
    /// and their centres of mass in their own frames, as the facade keeps them (getWorldCenter: ctTouching)
    pub bcent: Vec<(f64, f64)>,
    /// its body's linear damping as the facade keeps it (getLinearDamping: a band's push reads it), and its planks' or
    /// cannonballs'
    pub ldamp: f64,
    pub bdamp: f64,
}

/// one sync slot: its kind (SLOT_*) and its contraption
#[derive(Clone, Copy, Debug)]
pub struct Slot {
    pub t: u8,
    pub li: usize,
    /// a cannonball's index in its launcher
    pub k: usize,
}

/// the map's live props (contraptions.ts CtWorld)
#[derive(Default)]
pub struct CtWorld {
    pub list: Vec<CtLive>,
    pub ground: i32,
    pub slots: Vec<Slot>,
    /// each slot's last state sent (slotKey's numbers)
    sent: Vec<Option<Vec<i64>>>,
    /// buttons a held press came from a crate (Room.buttonHolds' crate flag)
    pub(crate) hold_crate: HashSet<usize>,
    /// hooks on a crate: the hook as the room holds it (it goes with the ball, a stand-in's swap too), the crate and
    /// the point in its frame
    hooks: Vec<((f64, f64, f64, u32), usize, f64, f64)>,
    /// the balls an anvil popped as it slammed down (ctPops, after the step)
    pub anvil_pops: Vec<u8>,
    /// a gravity map's pull (MapDef.gravity; 0 top-down): cw.gravity, the props' gravity branches
    pub grav: f64,
    /// B3World.subGravity: the props whose own gravity is off (their pull a force in every substep), and each prop's
    /// gravity scale as the facade keeps it (setGravityScale; 1 unless set)
    subg: HashSet<i32>,
    gscale: HashMap<i32, f64>,
    /// this tick's props block: wire 2's length at the end of the room's body, and wire 3's bytes
    props2: usize,
    props3: Vec<u8>,
    /// a multi-layer map: each crate's place before the step (ctBefore's lv.pre: ctlayers.rs), and the map's views
    pub(crate) pre: Vec<Option<(f64, f64)>>,
    pub(crate) layered: bool,
}

/// the pre-solve's book of props (sim.rs): the crates' shapes (a hook cast may catch one), every prop shape (ctTouching),
/// the dynamic ones with a material, propMat's numbers (PHYS), the glass panes' shapes and what breaks them
#[derive(Default, Clone)]
pub struct PropBook {
    /// crates' shapes (ctIsCrate)
    pub shapes: HashMap<i32, usize>,
    /// every contraption's shape, dynamic or kinematic (ctTouching)
    pub touch: HashMap<i32, usize>,
    pub mats: HashMap<i32, u8>,
    /// each prop polygon's centroid in its body's frame (planck's m_centroid: b2/world.ts ghostSkip reads it)
    pub centroids: HashMap<i32, (f64, f64)>,
    pub rubber: f64,
    pub cushion: (f64, f64),
    pub sticky: f64,
    pub ray: bool,
    pub ray_ct: Option<usize>,
    /// kinematic contraptions' shapes (userData sub 'ct'), their contraption index and, for a glass pane, its hit speed
    pub kin: HashMap<i32, (usize, Option<f64>)>,
    /// glass panes hit hard enough this step (contraption indexes, in the order hit), broken after it
    pub breaks: Vec<usize>,
    /// sticky and slick props, in list order, and PHYS's sticky numbers (ctStickyTick in apply_input: ctfree.rs)
    pub sticky_props: Vec<ctfree::StickyProp>,
    pub sticky_nums: ctfree::StickyNums,
}
impl PropBook {
    /// propMat (registered before the world's own pre-solve listener): a dynamic prop's material on what it touches;
    /// (friction, restitution) as it leaves them
    pub fn prop_mat(&self, sa: i32, sb: i32, fr: &mut f64, rest: &mut f64) {
        let mt = self.mats.get(&sa).copied().filter(|m| *m != 0).or_else(|| self.mats.get(&sb).copied()).unwrap_or(0);
        match mt {
            1 => {
                *rest = self.rubber;
                *fr = 0.1;
            }
            2 => {
                *rest = self.cushion.0;
                *fr = self.cushion.1;
            }
            3 | 4 => *rest = self.sticky,
            5 => *fr = ICE_FRICTION,
            6 => *rest = METAL_REST,
            _ => {}
        }
    }
    /// glassHit (registered first): a contact with a glass pane whose other body is dynamic and comes in at its hit
    /// speed or more (along the normal, from the manifold) breaks it after the step and goes through it; a pane
    /// breaking this step lets everything through. va, vb: each body's speed and whether it's dynamic. true: disable
    #[allow(clippy::too_many_arguments)]
    pub fn glass_hit(&mut self, sa: i32, sb: i32, va: (f64, f64, bool), vb: (f64, f64, bool), nx: f64, ny: f64, count: usize) -> bool {
        let (a_ct, (gi, hit)) = match self.kin.get(&sa) {
            Some(&g) => (true, g),
            None => match self.kin.get(&sb) {
                Some(&g) => (false, g),
                None => return false,
            },
        };
        let Some(hit) = hit else { return false };
        if self.breaks.contains(&gi) {
            return true;
        }
        let o = if a_ct { vb } else { va };
        if !o.2 || count == 0 {
            return false;
        }
        // (the normal points from A to B: the speed into the pane)
        let s = if a_ct { -1.0 } else { 1.0 };
        let vn = (o.0 * nx + o.1 * ny) * s;
        if vn >= hit {
            self.breaks.push(gi);
            return true;
        }
        false
    }
}
/// planck's Polygon.computeMass: (mass, centre x, centre y, inertia about the origin)
pub(crate) fn poly_mass(v: &[(f64, f64)], density: f64) -> (f64, f64, f64, f64) {
    let n = v.len();
    let (mut sx, mut sy) = (0.0, 0.0);
    for p in v {
        sx += p.0;
        sy += p.1;
    }
    sx *= 1.0 / n as f64;
    sy *= 1.0 / n as f64;
    let k_inv3 = 1.0 / 3.0;
    let (mut area, mut i_, mut cx, mut cy) = (0.0, 0.0, 0.0, 0.0);
    for i in 0..n {
        let (e1x, e1y) = (v[i].0 - sx, v[i].1 - sy);
        let w = if i + 1 < n { v[i + 1] } else { v[0] };
        let (e2x, e2y) = (w.0 - sx, w.1 - sy);
        let d = e1x * e2y - e1y * e2x;
        let ta = 0.5 * d;
        area += ta;
        cx += ta * k_inv3 * e1x + ta * k_inv3 * e2x;
        cy += ta * k_inv3 * e1y + ta * k_inv3 * e2y;
        let intx2 = e1x * e1x + e2x * e1x + e2x * e2x;
        let inty2 = e1y * e1y + e2y * e1y + e2y * e2y;
        i_ += 0.25 * k_inv3 * d * (intx2 + inty2);
    }
    let mass = density * area;
    cx *= 1.0 / area;
    cy *= 1.0 / area;
    let (mx, my) = (cx + sx, cy + sy);
    let inertia = density * i_ + mass * ((mx * mx + my * my) - (cx * cx + cy * cy));
    (mass, mx, my, inertia)
}

/// planck's computeCentroid (b2/geom.ts) of a polygon's vertices
pub(crate) fn poly_centroid(v: &[(f64, f64)]) -> (f64, f64) {
    let n = v.len();
    let (mut cx, mut cy, mut area) = (0.0, 0.0, 0.0);
    let inv3 = 1.0 / 3.0;
    for i in 0..n {
        let p2 = v[i];
        let p3 = if i + 1 < n { v[i + 1] } else { v[0] };
        let (e1x, e1y) = (p2.0 - 0.0, p2.1 - 0.0);
        let (e2x, e2y) = (p3.0 - 0.0, p3.1 - 0.0);
        let d = e1x * e2y - e1y * e2x;
        let ta = 0.5 * d;
        area += ta;
        let (tx, ty) = (1.0 * 0.0 + 1.0 * p2.0 + 1.0 * p3.0, 1.0 * 0.0 + 1.0 * p2.1 + 1.0 * p3.1);
        cx += ta * inv3 * tx;
        cy += ta * inv3 * ty;
    }
    let k = 1.0 / area;
    (cx * k, cy * k)
}

/// buildContraptions: the props' bodies, after the hazards' (Room::build), each shape in the room's shape table; None
/// on a map without any. Kinematic ones' shapes (glass) go in `own_mats` with their material code (fixtureMat: a
/// contraption's, never the tile's)
pub fn build(w: i32, map: &Value, base: &Value, grid: &[Vec<char>], shapes: &mut Vec<Value>, own_mats: &mut Vec<(i32, u8)>) -> Option<CtWorld> {
    let list = read_contraptions(map).unwrap_or_else(|e| panic!("contraptions aren't ported here: {e}"));
    if list.is_empty() {
        return None;
    }
    let ph = &base["phys"];
    let wall_rest = ph["wallRestitution"].as_f64().unwrap_or(0.0);
    let wall_fr = ph["wallFriction"].as_f64().unwrap_or(0.0);
    let slop = base["planckSlop"].as_f64().unwrap_or(0.005);
    let mut cw = CtWorld { ground: unsafe { crate::tb2::tb_body_create(w, 0, 0.0, 0.0, 0.0, 0.0, 0.0, 1.0, 1) }, grav: super::gravity::map_gravity(map), ..Default::default() };
    let grav = cw.grav > 0.0;
    // (a multi-layer map: each layer's own grid, a see-saw's reach read on its floor's: ctlayers.rs)
    let views = ctlayers::views(map);
    cw.layered = views.is_some();
    for (i, c) in list.into_iter().enumerate() {
        let fam = ctread::fam_of(c.kind);
        let parts = ctread::solid_parts_of(&c);
        let reach = ctread::reach_of(&parts);
        let ha = c.angle * RAD;
        let clock = ctmotor::first_clock(&c).filter(|_| fam == Fam::Motor);
        let mut lv = CtLive { i, kind: c.kind, fam, hx: c.x, hy: c.y, ha, l: c.layer, body: -1, shapes: vec![], centroid: (0.0, 0.0), mass: 0.0, cx: 0.0, cy: 0.0, parts, reach, until: 0, clock, btn: None, btn_was: false, on: false, lead: None, pose0: None, ux: 0.0, uy: 0.0, cents: vec![], planks: vec![], chords: vec![], plank0: vec![], drop: (0, 0), shots: vec![], shot_at: vec![], bmass: vec![], bcent: vec![], ldamp: 0.0, bdamp: 0.0, c };
        if fam == Fam::Glass {
            ctglass::build_glass(w, &mut lv, wall_fr, wall_rest, slop, shapes, own_mats);
            cw.list.push(lv);
            continue;
        }
        if fam == Fam::Motor {
            ctmotor::build_motor(w, &mut lv, wall_fr, wall_rest, slop, shapes, own_mats);
            cw.list.push(lv);
            continue;
        }
        if fam == Fam::Hinge || fam == Fam::Slide {
            let g = views.as_ref().and_then(|v| v.get(lv.l as usize)).map_or(grid, |v| &v[..]);
            cthinge::build_jointed(w, &mut lv, cw.ground, wall_fr, wall_rest, g, slop, shapes);
            cw.list.push(lv);
            continue;
        }
        if fam == Fam::Launch {
            ctshot::build_launcher(w, &mut lv, grav, shapes);
            cw.list.push(lv);
            continue;
        }
        if fam == Fam::Drop {
            ctdrop::build_drop(w, &mut lv, wall_fr, wall_rest, slop, grav, shapes);
            cw.list.push(lv);
            continue;
        }
        if fam == Fam::Bridge {
            cthinge::build_bridge(w, &mut lv, cw.ground, wall_fr, shapes);
            cw.list.push(lv);
            continue;
        }
        if !matches!(lv.c.body, None | Some(CtBody::Bar { .. })) {
            ctfree::build_free(w, &mut lv, wall_rest, slop, grav, shapes);
            cw.list.push(lv);
            continue;
        }
        let c = &lv.c;
        let metal = c.mat == 6;
        let dens = 0.6 * c.mass.unwrap_or(1.0) * if metal { METAL_DENS } else { 1.0 };
        let fr = match c.mat { 5 => 0.0, 1 => 0.1, 6 => 0.12, _ => 0.2 };
        let rest = if c.mat != 0 { MAT_REST[c.mat as usize - 1] } else { wall_rest };
        // (box(ox, oy, w / 2, h / 2): its corners, then planck's hull of them)
        let Some(Part::Poly(corners)) = lv.parts.first() else { panic!("a crate's body isn't a box") };
        let hull = super::traps::planck_hull(corners, slop * slop);
        let flat: Vec<f32> = hull.iter().flat_map(|p| [p.0 as f32, p.1 as f32]).collect();
        // (resetMassData over its one fixture, then applyMass: the inertia about its centre)
        let (m, mx, my, mi) = poly_mass(&hull, dens);
        let (cx, cy) = ((mx * m) / m, (my * m) / m);
        let ic = (mi - m * (cx * cx + cy * cy)).max(0.0);
        let drag = c.damp.unwrap_or(CRATE_DAMP) * if c.mat == 5 { 0.15 } else if metal { METAL_DRAG } else { 1.0 };
        let (h, sh) = unsafe {
            let h = crate::tb2::tb_body_create(w, 2, c.x as f32, c.y as f32, ha as f32, 0.0, 0.0, 1.0, 0);
            crate::tb2::tb_body_set_mass(h, 1.0, 0.0, 0.0, 0.0);
            crate::tb2::tb_def(dens as f32, fr as f32, rest as f32, CAT_PROP, 0xffff & !CAT_LIP, 0, 18);
            let sh = crate::tb2::tb_shape_polygon(h, flat.as_ptr(), hull.len() as i32, crate::world::SKIN as f32);
            crate::tb2::tb_shape_set_fast(sh, 1);
            crate::tb2::tb_body_set_mass(h, m as f32, cx as f32, cy as f32, ic as f32);
            // (setLinearDamping, then setAngularDamping: the facade sends both each time; a gravity map's crate a little
            // air instead of the floor's drag)
            let (ld, ad) = if grav { (0.1, 0.3) } else { (drag, drag * 1.5) };
            crate::tb2::tb_body_set_damping(h, ld as f32, 0.0);
            crate::tb2::tb_body_set_damping(h, ld as f32, ad as f32);
            lv.ldamp = ld;
            (h, sh)
        };
        let poly: Vec<[f64; 2]> = hull.iter().map(|p| [p.0, p.1]).collect();
        shapes.push(json!({ "h": sh, "body": h, "type": "dynamic", "bullet": false, "kind": "prop", "id": null, "friction": fr, "restitution": rest, "sensor": false, "fast": true, "round": false, "shape": "polygon", "radius": null, "edge": null, "poly": poly }));
        lv.body = h;
        lv.shapes = vec![sh];
        lv.centroid = poly_centroid(&hull);
        lv.cents = vec![(sh, lv.centroid)];
        lv.mass = m;
        lv.cx = cx;
        lv.cy = cy;
        cw.list.push(lv);
    }
    // (gears: each follower's leader)
    cw.gear_leads();
    // (the sync slots, in map order: each wired motor's, free prop's, glass pane's)
    for lv in &cw.list {
        if cw.slots.len() >= CT_SLOTS {
            break;
        }
        if lv.fam == Fam::Drop {
            cw.slots.push(Slot { t: SLOT_FREE, li: lv.i, k: 0 });
            cw.slots.push(Slot { t: SLOT_DROP, li: lv.i, k: 0 });
            continue;
        }
        if lv.fam == Fam::Launch {
            for k in 0..lv.shots.len() {
                cw.slots.push(Slot { t: SLOT_SHOT, li: lv.i, k });
            }
            continue;
        }
        let t = match lv.fam { Fam::Motor if lv.clock.is_some() => SLOT_MOTOR, Fam::Hinge => SLOT_HINGE, Fam::Slide => SLOT_SLIDE, Fam::Free => SLOT_FREE, Fam::Glass => SLOT_GLASS, Fam::Bridge if !lv.planks.is_empty() => SLOT_BRIDGE, _ => continue };
        cw.slots.push(Slot { t, li: lv.i, k: 0 });
    }
    cw.sent = vec![None; cw.slots.len()];
    // (motors start where tick 0 has them)
    ctmotor::place_first(&mut cw);
    Some(cw)
}

impl CtWorld {
    /// a prop body's gravity scale as the facade keeps it (1 unless set): the predictor's rows, predict_props.rs
    pub(crate) fn gscale_of(&self, h: i32) -> f64 {
        self.gscale.get(&h).copied().unwrap_or(1.0)
    }
    /// ctSyncBodies with no contraptions yet: a world of its own, its ground made now
    pub fn with_ground(ground: i32) -> CtWorld {
        CtWorld { ground, ..Default::default() }
    }
    /// ctSyncBodies' dots: n slots after the others, the first's index; None past CT_DOT_SLOTS (255)
    pub fn sync_dots(&mut self, n: usize) -> Option<usize> {
        if self.slots.len() + n > 255 {
            return None;
        }
        let first = self.slots.len();
        for k in 0..n {
            self.slots.push(Slot { t: SLOT_DOT, li: k, k: 0 });
            self.sent.push(None);
        }
        Some(first)
    }
}

#[cfg_attr(tb_units, tb_units::units)] impl Room {
    /// B3World.subGravity, before each step on a gravity map: every dynamic prop in play (crates, hinged and sliding
    /// props, anvils, a bridge's planks, cannonballs) pulled by the world's gravity as a force (mass × its gravity
    /// scale) applied in every substep, its own once-a-step gravity off from the first step it's in play
    pub(crate) fn ct_sub_gravity(&mut self) {
        let g = self.ct.as_ref().map_or(0.0, |cw| cw.grav);
        if g == 0.0 {
            return;
        }
        let mut hs = self.ct_dyn_bodies();
        let cw = self.ct.as_mut().unwrap();
        // (the world's moving bodies in their order: each body's force is its own, so the order changes nothing)
        hs.sort_by_key(|x| x.0);
        for (h, mass) in hs {
            let b = &self.sim.bodies[h as usize];
            if !b.dynamic || !b.active {
                continue;
            }
            if cw.subg.insert(h) {
                unsafe { crate::tb2::tb_body_set_gravity_scale(h, 0.0) };
            }
            let k = mass * cw.gscale.get(&h).copied().unwrap_or(1.0);
            if k != 0.0 {
                unsafe { crate::tb2::tb_body_apply_force_center(h, 0.0, (g * k) as f32, 0) };
            }
        }
    }
    /// every dynamic prop body (crates, hinged and sliding props, anvils, a bridge's planks, cannonballs) and its mass as
    /// the facade keeps it
    pub(crate) fn ct_dyn_bodies(&self) -> Vec<(i32, f64)> {
        let Some(cw) = self.ct.as_ref() else { return vec![] };
        let mut hs: Vec<(i32, f64)> = vec![];
        for lv in &cw.list {
            if matches!(lv.fam, Fam::Glass | Fam::Motor) {
                continue;
            }
            if lv.body >= 0 {
                hs.push((lv.body, lv.mass));
            }
            for (k, &h) in lv.planks.iter().chain(lv.shots.iter()).enumerate() {
                hs.push((h, lv.bmass[k]));
            }
        }
        hs
    }
    /// B3Body.setGravityScale for a prop: the facade keeps it, the world gets 0 once its gravity is a force
    pub(crate) fn ct_set_gscale(&mut self, h: i32, g: f64) {
        let Some(cw) = self.ct.as_mut() else { return };
        cw.gscale.insert(h, g);
        let e = if cw.subg.contains(&h) { 0.0 } else { g };
        unsafe { crate::tb2::tb_body_set_gravity_scale(h, e as f32) };
    }
    /// the props after the world is made (Room::build): the facade's cached state as createBody left it (the numbers
    /// as given, not read back), and the pre-solve's book
    pub(crate) fn ct_take(&mut self, cw: Option<CtWorld>, base: &Value) {
        let Some(cw) = cw else { return };
        let ph = &base["phys"];
        let n = |k: &str| ph[k].as_f64().unwrap_or(0.0);
        let mut book = PropBook { rubber: n("rubberRestitution"), cushion: (n("cushionRestitution"), n("cushionFriction")), sticky: n("stickyRestitution"), ..Default::default() };
        book.sticky_nums = ctfree::StickyNums { zone: n("stickyZone"), pull: n("stickyPull"), slick_pull: n("slickPull"), drag: n("stickyDrag"), slick_drag: n("slickDrag"), snap: n("stickySnap") };
        let mut cw = cw;
        for lv in cw.list.iter_mut() {
            // (a bridge's planks: the facade's cache as each was made; every shape a dynamic prop's)
            for (k, &h) in lv.planks.iter().enumerate() {
                let (x, y, a) = lv.plank0[k];
                let b = &mut self.sim.bodies[h as usize];
                (b.px, b.py, b.angle, b.vx, b.vy, b.w) = (x, y, a, 0.0, 0.0, 0.0);
                b.damping = lv.bdamp;
            }
            for &h in &lv.shots {
                self.sim.bodies[h as usize].damping = lv.bdamp;
            }
            if lv.body >= 0 && !matches!(lv.fam, Fam::Glass | Fam::Motor) {
                self.sim.bodies[lv.body as usize].damping = lv.ldamp;
            }
            // (a launcher's cannonballs: at the anchor, out of play; its button, when it's fired by one)
            for &h in &lv.shots {
                let b = &mut self.sim.bodies[h as usize];
                (b.px, b.py, b.angle, b.vx, b.vy, b.w, b.active) = (lv.hx, lv.hy, 0.0, 0.0, 0.0, 0.0, false);
            }
            if let Some(wire) = lv.c.wire.filter(|_| lv.fam == Fam::Launch && lv.c.trig != Some("timer")) {
                lv.btn = ctmotor::wire_button(&self.feats, wire);
            }
            if lv.body < 0 {
                for &sh in &lv.shapes {
                    book.touch.insert(sh, lv.i);
                }
                for &(sh, cen) in &lv.cents {
                    book.centroids.insert(sh, cen);
                }
                continue;
            }
            if let Some(wire) = lv.c.wire.filter(|_| lv.clock.is_some() || (lv.fam == Fam::Drop && lv.c.trig == Some("button"))) {
                lv.btn = ctmotor::wire_button(&self.feats, wire);
            }
            let b = &mut self.sim.bodies[lv.body as usize];
            b.px = lv.hx;
            b.py = lv.hy;
            b.angle = lv.pose0.map_or(lv.ha, |p| p.0);
            b.vx = 0.0;
            b.vy = 0.0;
            b.w = lv.pose0.map_or(0.0, |p| p.1);
            // (a dropper's anvil starts out of play: the build's setActive(false); on a gravity map held by its gravity)
            if lv.fam == Fam::Drop {
                cw.gscale.insert(lv.body, 0.0);
            }
            if lv.fam == Fam::Drop && cw.grav <= 0.0 {
                b.active = false;
            }
            if lv.c.mat == 3 || lv.c.mat == 4 {
                book.sticky_props.push(ctfree::StickyProp { body: lv.body, rings: ctfree::sticky_rings(&lv.parts), reach: lv.reach, hold: lv.c.mat == 3 });
            }
            for &sh in &lv.shapes {
                book.touch.insert(sh, lv.i);
                if lv.fam == Fam::Glass || lv.fam == Fam::Motor {
                    book.kin.insert(sh, (lv.i, (lv.fam == Fam::Glass).then(|| lv.c.hit.unwrap_or(5.0))));
                    continue;
                }
                if lv.kind == "crate" {
                    book.shapes.insert(sh, lv.i);
                }
                if let Some(&(_, cen)) = lv.cents.iter().find(|q| q.0 == sh) {
                    book.centroids.insert(sh, cen);
                }
                if lv.c.mat != 0 {
                    book.mats.insert(sh, lv.c.mat);
                }
            }
        }
        self.sim.props = Some(Box::new(book));
        self.ct = Some(Box::new(cw));
    }

    /// ctAfter: glass hit hard enough breaks; a crate all but stopped stops (so nothing creeps on the wire forever); a
    /// metal one only once no ball leans on it
    pub(crate) fn ct_after(&mut self) {
        if self.ct.is_none() {
            return;
        }
        self.glass_after();
        // (cannonballs that hit a wall this step are gone: ctshot.rs)
        self.shots_after();
        // (a multi-layer map: crates between floors, ctlayers.rs)
        self.crate_floors();
        let cw = self.ct.as_ref().unwrap();
        let mut list: Vec<i32> = vec![];
        for lv in &cw.list {
            if !lv.planks.is_empty() {
                list.extend(lv.planks.iter().copied());
                continue;
            }
            if lv.body < 0 || lv.fam == Fam::Motor || lv.fam == Fam::Glass {
                continue;
            }
            // (a prop on a spring stops only at rest; a metal one only once nothing pushes it)
            let b = self.sim.body(lv.body);
            if cthinge::springy(lv, b.px, b.py, b.angle) || (lv.c.mat == 6 && self.ct_ball_on(lv.body)) {
                continue;
            }
            list.push(lv.body);
        }
        for h in list {
            let b = self.sim.body(h);
            let (vx, vy, w) = (b.vx, b.vy, b.w);
            if vx.abs() + vy.abs() < SETTLE && w.abs() < SETTLE {
                if vx != 0.0 || vy != 0.0 {
                    self.sim.set_velocity(h, 0.0, 0.0);
                }
                if w != 0.0 {
                    self.sim.set_angular_velocity(h, 0.0);
                }
            }
        }
    }
    /// ballOn: a ball touching this body now
    fn ct_ball_on(&self, h: i32) -> bool {
        let info = |s: i32| self.sim.shapes.get(s as usize).and_then(|x| x.as_ref());
        self.sim.contacts.values().any(|c| {
            c.touching && c.enabled && {
                let (a, b) = (info(c.sa), info(c.sb));
                (a.map_or(false, |x| x.body == h) && b.map_or(false, |x| x.kind == crate::sim::Kind::Ball)) || (b.map_or(false, |x| x.body == h) && a.map_or(false, |x| x.kind == crate::sim::Kind::Ball))
            }
        })
    }
    /// heldTick: every prop still with the field
    pub(crate) fn ct_still(&mut self) {
        let Some(cw) = self.ct.as_ref() else { return };
        let hs: Vec<i32> = cw.list.iter().rev().flat_map(|lv| lv.shots.iter().rev().copied().chain(lv.planks.iter().rev().copied()).chain(std::iter::once(lv.body))).filter(|&h| h >= 0 && self.sim.body(h).dynamic).collect();
        for h in hs {
            self.sim.set_velocity(h, 0.0, 0.0);
            self.sim.set_angular_velocity(h, 0.0);
        }
    }

    /// Room.crateOn: ctButtonsPressed (a crate resting on a button, on its floor, within buttonRadius of its box),
    /// then the buttons a map script holds (mapScriptRoom.ts pressInto); None on a map with neither
    pub(crate) fn crate_presses(&self) -> Option<Vec<usize>> {
        let mut out: Option<Vec<usize>> = None;
        if let Some(cw) = self.ct.as_ref() {
            let mut on: Vec<usize> = vec![];
            let br = self.phys.button_radius;
            for lv in cw.list.iter().filter(|lv| lv.kind == "crate" && lv.body >= 0) {
                let b = self.sim.body(lv.body);
                let (px, py, a) = (b.px, b.py, b.angle / RAD);
                let r = lv.reach + br + 1.0;
                let (y0, y1) = (0f64.max((py - r).floor()), ((self.h - 1) as f64).min((py + r).floor()));
                let (x0, x1) = (0f64.max((px - r).floor()), ((self.w - 1) as f64).min((px + r).floor()));
                for (fi, f) in self.feats.iter().enumerate() {
                    // (a button on the crate's floor: ctButtonsPressed's layer, among the cells of the room's map, the
                    // ground's view on a multi-layer map: so only a crate on the ground presses one, a ground one)
                    if f.kind != super::FeatKind::Button || on.contains(&fi) || f.layer != lv.l || f.layer != 0 {
                        continue;
                    }
                    let (fx, fy) = (f.x as f64, f.y as f64);
                    if fx < x0 || fx > x1 || fy < y0 || fy > y1 {
                        continue;
                    }
                    if ctread::near_body(&lv.parts, px, py, a, f.cx, f.cy, br) {
                        on.push(fi);
                    }
                }
            }
            out = Some(on);
        }
        if let Some(held) = self.script_crate() {
            let o = out.get_or_insert_with(Vec::new);
            for b in held {
                if !o.contains(&b) {
                    o.push(b);
                }
            }
        }
        out
    }
    /// a held press that came from a crate (Room.buttonHolds' crate flag): kept per button
    pub(crate) fn ct_hold_crate(&mut self, fi: usize, crate_: bool) {
        if let Some(cw) = self.ct.as_mut() {
            if crate_ {
                cw.hold_crate.insert(fi);
            } else {
                cw.hold_crate.remove(&fi);
            }
        }
    }
    pub(crate) fn ct_held_by_crate(&self, fi: usize) -> bool {
        self.ct.as_ref().map_or(false, |c| c.hold_crate.contains(&fi))
    }


    /// ctBlast: a blast on metal props, the push a ball there would get as an impulse of a ball's mass at the prop's
    /// middle (other props ignore blasts); floor -1: every floor
    pub(crate) fn ct_blast(&mut self, x: f64, y: f64, radius: f64, strength: f64, floor: i32) {
        let Some(cw) = self.ct.as_ref() else { return };
        let mut hits: Vec<(i32, f64, f64, f64, f64)> = vec![];
        for lv in &cw.list {
            if lv.c.mat != 6 || lv.fam != Fam::Free || !self.sim.body(lv.body).active || (floor >= 0 && lv.l as i32 != floor) {
                continue;
            }
            let (px, py) = self.ct_center(lv);
            let (dx, dy) = (px - x, py - y);
            let d = js_hypot(dx, dy);
            // (measured to its near side, so a big one feels a blast at its edge)
            let dd = 0f64.max(d - lv.reach * 0.5);
            if dd > radius {
                continue;
            }
            let k = strength * (1.0 - dd / radius) * BALL_MASS;
            let (nx, ny) = if d > 1e-4 { (dx / d, dy / d) } else { (0.0, -1.0) };
            hits.push((lv.body, nx * k, ny * k, px, py));
        }
        for (h, ix, iy, px, py) in hits {
            self.sim.apply_impulse(h, ix, iy, px, py);
        }
    }
    /// B3Body.getWorldCenter of a prop (its cached state; JavaScript's cos and sin)
    fn ct_center(&self, lv: &CtLive) -> (f64, f64) {
        let b = self.sim.body(lv.body);
        let (c, s) = (crate::jsmath::cos(b.angle), crate::jsmath::sin(b.angle));
        (b.px + c * lv.cx - s * lv.cy, b.py + s * lv.cx + c * lv.cy)
    }

    /// the snapshot's props block (ctSnapRecs, then ctSnapBytes): wire 2's at the end of the room's body, wire 3's
    /// kept for the pages on it (body_f32)
    pub(crate) fn ct_snap(&mut self) {
        let t = self.tick;
        let Some(cw) = self.ct.as_mut() else { return };
        cw.props2 = 0;
        cw.props3.clear();
        // (each record: its slot, kind, wire 2's numbers and wire 3's)
        let mut recs: Vec<(usize, u8, Vec<f64>, Vec<f64>)> = vec![];
        let r = |x: f64, k: f64| js_round(x * k) as i64;
        for j in 0..cw.slots.len() {
            let Slot { t: ty, li, k: sk } = cw.slots[j];
            // (a dot, the ball pit's: its wire state, sent on a change every few ticks, at once on a jolt, and at its own
            // keyframe: pit.rs)
            if ty == SLOT_DOT {
                let pw = self.pit.as_mut().unwrap();
                let v = super::pit::dot_state(&self.sim.bodies[pw.balls[li] as usize], pw.ox, pw.oy);
                let key = v.to_vec();
                let kf = (t as u64 + j as u64 * 7) % super::pit::KEYFRAME == 0;
                if cw.sent[j].as_ref() == Some(&key) && !kf {
                    continue;
                }
                if !kf && cw.sent[j].is_some() && (t as u64 + j as u64) % super::pit::EVERY != 0 {
                    if let Some(was) = pw.dot_sent[li] {
                        if (((v[2] - was[2]).abs() + (v[3] - was[3]).abs()) as f64) < super::pit::DOT_JOLT * 256.0 {
                            continue;
                        }
                    }
                }
                pw.dot_sent[li] = Some(v);
                cw.sent[j] = Some(key);
                let f: Vec<f64> = v.iter().map(|&x| x as f64).collect();
                recs.push((j, ty, f.clone(), f));
                continue;
            }
            let lv = &cw.list[li];
            let (v, key, abs) = match ty {
                SLOT_MOTOR => {
                    // (rate, t0, m0: as whole numbers on the wire, int8, uint32 and int32)
                    let k = lv.clock.unwrap();
                    let v = vec![k.rate, k.t0, k.m0];
                    let key = vec![k.rate as i64, k.t0 as i64, k.m0 as i64];
                    (v.clone(), key, v)
                }
                SLOT_SHOT => {
                    // (out or not, the tick it was fired, place and speed; all 0 when it isn't out)
                    let at = lv.shot_at[sk];
                    if at == 0 {
                        (vec![0.0; 6], vec![0], vec![0.0; 6])
                    } else {
                        let b = &self.sim.bodies[lv.shots[sk] as usize];
                        let v = vec![1.0, at as f64, b.px, b.py, b.vx, b.vy];
                        let key = vec![1, at, r(v[2], 2048.0), r(v[3], 2048.0), r(v[4], 64.0), r(v[5], 64.0)];
                        (v.clone(), key, v)
                    }
                }
                SLOT_DROP => {
                    let v = vec![lv.drop.0 as f64, lv.drop.1 as f64];
                    (v.clone(), vec![lv.drop.0 as i64, lv.drop.1], v)
                }
                SLOT_HINGE | SLOT_SLIDE => {
                    let b = &self.sim.bodies[lv.body as usize];
                    let v = if ty == SLOT_HINGE { vec![b.angle - lv.ha, b.w] } else { vec![(b.px - lv.hx) * lv.ux + (b.py - lv.hy) * lv.uy, b.vx * lv.ux + b.vy * lv.uy] };
                    let key = vec![r(v[0], 2048.0), r(v[1], 64.0)];
                    (v, key, vec![b.px, b.py, b.angle, b.vx, b.vy, b.w])
                }
                SLOT_BRIDGE => {
                    let (mut v, mut abs) = (vec![], vec![]);
                    for &h in &lv.planks {
                        let b = &self.sim.bodies[h as usize];
                        v.extend([b.angle, b.w]);
                        abs.extend([b.px, b.py, b.angle, b.vx, b.vy, b.w]);
                    }
                    let key = v.iter().enumerate().map(|(i, x)| r(*x, if i & 1 == 1 { 16.0 } else { 1024.0 })).collect();
                    (v, key, abs)
                }
                SLOT_FREE => {
                    let b = &self.sim.bodies[lv.body as usize];
                    let v = vec![b.px, b.py, b.angle - lv.ha, b.vx, b.vy, b.w, lv.l as f64];
                    let key = vec![r(v[0], 2048.0), r(v[1], 2048.0), r(v[2], 2048.0), r(v[3], 64.0), r(v[4], 64.0), r(v[5], 64.0), lv.l as i64];
                    (v, key, vec![b.px, b.py, b.angle, b.vx, b.vy, b.w, lv.l as f64])
                }
                _ => {
                    // (SLOT_GLASS: 0 whole, 65535 broken for good, else the ticks to its regrowing, 1 to 65534)
                    let u = lv.until;
                    let v = if u == 0 { 0.0 } else if u < 0 { 65535.0 } else { 1f64.max(65534f64.min((u - t as i64) as f64)) };
                    let key = vec![if v == 0.0 { 0 } else if v == 65535.0 { 2 } else { 1 }];
                    (vec![v], key, vec![v])
                }
            };
            let kf = (t as u64 + j as u64 * 7) % CT_KEYFRAME as u64 == 0;
            if cw.sent[j].as_ref() == Some(&key) && !kf {
                continue;
            }
            cw.sent[j] = Some(key);
            recs.push((j, ty, v, abs));
        }
        if recs.is_empty() {
            return;
        }
        let q16 = |v: f64| js_round(v * 256.0).max(-32768.0).min(32767.0) as i16;
        let mut p2 = vec![MARK, recs.len() as u8];
        let mut p3 = vec![MARK3, recs.len() as u8];
        for (j, ty, v, s) in &recs {
            p2.push(*j as u8);
            p3.push(*j as u8);
            match *ty {
                SLOT_FREE => {
                    for k in 0..3 {
                        p2.extend_from_slice(&(v[k] as f32).to_le_bytes());
                    }
                    for k in 3..6 {
                        p2.extend_from_slice(&q16(v[k]).to_le_bytes());
                    }
                    p2.push(v[6] as u8);
                    for x in &s[..6] {
                        p3.extend_from_slice(&(*x as f32).to_le_bytes());
                    }
                    p3.push(s[6] as u8);
                }
                SLOT_HINGE | SLOT_SLIDE => {
                    p2.extend_from_slice(&(v[0] as f32).to_le_bytes());
                    p2.extend_from_slice(&q16(v[1]).to_le_bytes());
                    for x in s {
                        p3.extend_from_slice(&(*x as f32).to_le_bytes());
                    }
                }
                SLOT_BRIDGE => {
                    // (wire 2: each plank's angle in 8192ths of a radian, its spin in 16ths; wire 3: each plank's state)
                    p2.push((v.len() / 2) as u8);
                    for k in 0..v.len() / 2 {
                        p2.extend_from_slice(&(js_round(v[k * 2] * 8192.0).max(-32768.0).min(32767.0) as i16).to_le_bytes());
                        p2.push(js_round(v[k * 2 + 1] * 16.0).max(-128.0).min(127.0) as i8 as u8);
                    }
                    p3.push((s.len() / 6) as u8);
                    for x in s {
                        p3.extend_from_slice(&(*x as f32).to_le_bytes());
                    }
                }
                SLOT_SHOT => {
                    // (wire 2: speeds in 256ths; wire 3: every number a float32)
                    for p in [&mut p2, &mut p3] {
                        p.push(v[0] as u8);
                        p.extend_from_slice(&(v[1] as i64 as u32).to_le_bytes());
                        p.extend_from_slice(&(v[2] as f32).to_le_bytes());
                        p.extend_from_slice(&(v[3] as f32).to_le_bytes());
                    }
                    p2.extend_from_slice(&q16(v[4]).to_le_bytes());
                    p2.extend_from_slice(&q16(v[5]).to_le_bytes());
                    p3.extend_from_slice(&(v[4] as f32).to_le_bytes());
                    p3.extend_from_slice(&(v[5] as f32).to_le_bytes());
                }
                SLOT_DOT => {
                    for p in [&mut p2, &mut p3] {
                        p.extend_from_slice(&(v[0] as u16).to_le_bytes());
                        p.extend_from_slice(&(v[1] as u16).to_le_bytes());
                        p.extend_from_slice(&(v[2] as i16).to_le_bytes());
                        p.extend_from_slice(&(v[3] as i16).to_le_bytes());
                    }
                }
                SLOT_DROP => {
                    for p in [&mut p2, &mut p3] {
                        p.push(v[0] as u8);
                        p.extend_from_slice(&(v[1] as i64 as u32).to_le_bytes());
                    }
                }
                SLOT_MOTOR => {
                    for p in [&mut p2, &mut p3] {
                        p.push(v[0] as i8 as u8);
                        p.extend_from_slice(&(v[1] as i64 as u32).to_le_bytes());
                        p.extend_from_slice(&(v[2] as i64 as i32).to_le_bytes());
                    }
                }
                _ => {
                    p2.extend_from_slice(&(v[0] as u16).to_le_bytes());
                    p3.extend_from_slice(&(v[0] as u16).to_le_bytes());
                }
            }
        }
        cw.props2 = p2.len();
        cw.props3 = p3;
        self.body.extend_from_slice(&p2);
    }
    /// the room's body less this tick's props block, and the block: wire 2's or wire 3's
    pub fn body_parts(&self, f32: bool) -> (&[u8], &[u8]) {
        match self.ct.as_ref().filter(|c| c.props2 > 0) {
            Some(c) => {
                let at = self.body.len() - c.props2;
                (&self.body[..at], if f32 { &c.props3 } else { &self.body[at..] })
            }
            None => (&self.body, &[]),
        }
    }
    /// the body a page on wire 3 gets (its props block as float32 states), None when it's the room's own
    pub fn body_f32(&self) -> Option<Vec<u8>> {
        let (b, p) = self.body_parts(true);
        if p.is_empty() {
            return None;
        }
        let mut out = b.to_vec();
        out.extend_from_slice(p);
        Some(out)
    }

    /// grapplePress caught a crate: the point it caught in the crate's frame (a 64th of a tile, as the state carries
    /// it), kept with the hook as the room now holds it
    pub(crate) fn ct_hook_caught(&mut self, i: usize, ci: usize, hx: f64, hy: f64) {
        let Some(hook) = self.players[i].hook else { return };
        let Some(lv) = self.ct.as_ref().and_then(|c| c.list.get(ci)) else { return };
        let b = self.sim.body(lv.body);
        let (c, s) = (crate::jsmath::cos(b.angle), crate::jsmath::sin(b.angle));
        let (dx, dy) = (hx - b.px, hy - b.py);
        let (lx, ly) = (js_round((c * dx + s * dy) * 64.0) / 64.0, js_round((-s * dx + c * dy) * 64.0) / 64.0);
        // (the hooks still out, then this one)
        let out: Vec<(f64, f64, f64, u32)> = self.players.iter().filter_map(|p| p.hook).collect();
        let cw = self.ct.as_mut().unwrap();
        cw.hooks.retain(|e| out.contains(&e.0) && e.0 != hook);
        cw.hooks.push((hook, ci, lx, ly));
    }
    /// (a predictor's room, predict_props.rs) a ball's hook as the page has it: on that crate at that point of its
    /// frame, or (None) on no crate
    pub(crate) fn ct_hook_told(&mut self, k: usize, on: Option<(usize, f64, f64)>) {
        let Some(hook) = self.players[k].hook else { return };
        let Some(cw) = self.ct.as_mut() else { return };
        cw.hooks.retain(|e| e.0 != hook);
        if let Some((ci, lx, ly)) = on {
            cw.hooks.push((hook, ci, lx, ly));
        }
    }
    /// a ball's hook on a crate: the crate and the point in its frame (None: no hook, or one on a wall)
    pub(crate) fn ct_hook_of(&self, k: usize) -> Option<(usize, f64, f64)> {
        let hook = self.players[k].hook?;
        self.ct.as_ref()?.hooks.iter().find(|e| e.0 == hook).map(|e| (e.1, e.2, e.3))
    }
    /// hookRopes for a hook on a crate: let go when the crate is gone, at its time or well past the rope; else the
    /// crate's rope (crateRope)
    pub(crate) fn ct_rope(&mut self, k: usize, ci: usize, lx: f64, ly: f64) {
        let Some((_, _, len, end)) = self.players[k].hook else { return };
        let Some(cb) = self.ct_body(ci) else {
            self.players[k].hook = None;
            return;
        };
        let bh = self.players[k].h;
        let (qx, qy) = (self.sim.body(bh).px, self.sim.body(bh).py);
        let (ax, ay) = {
            let b = self.sim.body(cb);
            let (c, s) = (crate::jsmath::cos(b.angle), crate::jsmath::sin(b.angle));
            (b.px + c * lx - s * ly, b.py + s * lx + c * ly)
        };
        let d = js_hypot(ax - qx, ay - qy);
        if self.tick >= end || d > len + super::GRAPPLE_BREAK_PAST {
            self.players[k].hook = None;
            return;
        }
        let moves = self.players[k].frozen == 0 && !self.airborne(k);
        self.crate_rope(k, ci, ax, ay, len, moves);
    }
    /// crateRope: the hook's rope with a far end that gives, the pull shared by the two masses (a ball that can't move
    /// leaves it all to the crate), the crate pulled at the hook's point
    fn crate_rope(&mut self, k: usize, ci: usize, hx: f64, hy: f64, len: f64, moves: bool) {
        let bh = self.players[k].h;
        let (qx, qy, vx, vy) = { let b = self.sim.body(bh); (b.px, b.py, b.vx, b.vy) };
        let (dx, dy) = (hx - qx, hy - qy);
        let d = js_hypot(dx, dy);
        let rest = len - super::GRAPPLE_SLACK;
        if d <= rest || d < 1e-6 {
            return;
        }
        let (nx, ny) = (dx / d, dy / d);
        let lv = self.ct.as_ref().unwrap().list[ci].clone();
        let (wcx, wcy) = self.ct_center(&lv);
        let cb = self.sim.body(lv.body);
        let (cvx, cvy) = (cb.vx - cb.w * (hy - wcy), cb.vy + cb.w * (hx - wcx));
        let apart = (cvx - vx) * nx + (cvy - vy) * ny;
        // (physics.ts ropeDv)
        let mut dv = (super::TETHER_SPRING * (d.min(len) - rest) + super::TETHER_DAMPING * apart) * crate::sim::DT;
        let most = if d < len { (len - d) / crate::sim::DT } else { -(super::TETHER_REEL.min((d - len) * super::TETHER_BIAS)) };
        if apart - dv > most {
            dv = apart - most;
        }
        if !(dv > 0.0) {
            return;
        }
        let mb = if moves { self.players[k].mass } else { 0.0 };
        let mc = lv.mass;
        let (kb, kc) = if mb != 0.0 { (mc / (mb + mc), mb / (mb + mc)) } else { (0.0, 1.0) };
        if kb != 0.0 {
            self.sim.set_velocity(bh, vx + nx * dv * kb, vy + ny * dv * kb);
        }
        let imp = dv * kc * mc;
        self.sim.apply_impulse(lv.body, -nx * imp, -ny * imp, hx, hy);
    }

    // ---- the API for mini-games (groupC.ts, groupD.ts, brainProps.ts) ----

    /// ctBodyOf: a crate's body while it's in play
    pub fn ct_body(&self, i: usize) -> Option<i32> {
        let lv = self.ct.as_ref()?.list.get(i)?;
        (lv.kind == "crate" && self.sim.body(lv.body).active).then_some(lv.body)
    }
    /// a prop's state as the facade caches it: (x, y, angle in radians, vx, vy, spin)
    pub fn ct_pose(&self, i: usize) -> Option<(f64, f64, f64, f64, f64, f64)> {
        let lv = self.ct.as_ref()?.list.get(i).filter(|lv| lv.body >= 0)?;
        let b = self.sim.body(lv.body);
        Some((b.px, b.py, b.angle, b.vx, b.vy, b.w))
    }
    /// B3Body.setTransform, setLinearVelocity, setAngularVelocity, setActive on a prop (each only when it changes, as
    /// the facade does)
    pub fn ct_place(&mut self, i: usize, x: f64, y: f64, angle: f64) {
        if let Some(h) = self.ct.as_ref().and_then(|c| c.list.get(i)).map(|lv| lv.body).filter(|h| *h >= 0) {
            self.sim.set_transform(h, x, y, angle);
        }
    }
    pub fn ct_speed(&mut self, i: usize, vx: f64, vy: f64, w: f64) {
        if let Some(h) = self.ct.as_ref().and_then(|c| c.list.get(i)).map(|lv| lv.body).filter(|h| *h >= 0) {
            self.sim.set_velocity(h, vx, vy);
            self.sim.set_angular_velocity(h, w);
        }
    }
    pub fn ct_set_active(&mut self, i: usize, on: bool) {
        if let Some(h) = self.ct.as_ref().and_then(|c| c.list.get(i)).map(|lv| lv.body).filter(|h| *h >= 0) {
            self.sim.set_active(h, on);
        }
    }
    pub fn ct_home_all(&mut self) {
        let n = self.ct.as_ref().map_or(0, |c| c.list.len());
        for i in 0..n {
            let lv = &self.ct.as_ref().unwrap().list[i];
            if lv.fam == Fam::Glass {
                self.ct.as_mut().unwrap().list[i].until = 0;
                self.ct_set_active(i, true);
                continue;
            }
            if lv.fam != Fam::Free {
                continue;
            }
            let (hx, hy, ha) = (lv.hx, lv.hy, lv.ha);
            self.ct_place(i, hx, hy, ha);
            self.ct_speed(i, 0.0, 0.0, 0.0);
            self.ct_set_active(i, true);
        }
    }
    /// brainProps.ts propsOut: {"c":[[i, x, y, angle, vx, vy, spin] every crate],"g":[[i, until] every glass pane],
    /// "t":[[id, x, y, glass] each live ball touching a prop]}, numbers as JavaScript writes them
    pub fn ct_props_x(&self) -> Value {
        let jn = super::statemsg::jn;
        let (mut c, mut g, mut t): (Vec<Value>, Vec<Value>, Vec<Value>) = (vec![], vec![], vec![]);
        if let Some(cw) = self.ct.as_ref() {
            for lv in cw.list.iter().filter(|lv| lv.body >= 0) {
                if lv.kind == "crate" {
                    let b = self.sim.body(lv.body);
                    c.push(json!([lv.i, jn(b.px), jn(b.py), jn(b.angle), jn(b.vx), jn(b.vy), jn(b.w)]));
                } else if lv.fam == Fam::Glass {
                    g.push(json!([lv.i, lv.until]));
                }
            }
            // (room.players' order: the joining order)
            for p in self.players.iter().filter(|p| p.alive && p.h >= 0) {
                if let Some((x, y, glass)) = self.ct_touching(p.h) {
                    t.push(json!([p.id, jn(x), jn(y), glass as u8]));
                }
            }
        }
        json!({ "c": c, "g": g, "t": t })
    }
    /// ctTouching: the middle of a prop this ball's body is pressed against (its newest touching contact first)
    pub fn ct_touching(&self, ball: i32) -> Option<(f64, f64, bool)> {
        let cw = self.ct.as_ref()?;
        let book = self.sim.props.as_ref()?;
        let mine = |s: i32| self.sim.shapes.get(s as usize).and_then(|x| x.as_ref()).map_or(false, |x| x.body == ball);
        let mut best: Option<(u64, usize, i32)> = None;
        for c in self.sim.contacts.values() {
            if !c.touching || !c.enabled {
                continue;
            }
            let other = if mine(c.sa) { c.sb } else if mine(c.sb) { c.sa } else { continue };
            // (the body touched: a shape still in the world, on a body; planck's contact list never holds another)
            let Some(body) = self.sim.shapes.get(other as usize).and_then(|x| x.as_ref()).map(|x| x.body).filter(|&h| h >= 0) else { continue };
            if let Some(&ci) = book.touch.get(&other) {
                if best.map_or(true, |b| c.made > b.0) {
                    best = Some((c.made, ci, body));
                }
            }
        }
        let (_, ci, body) = best?;
        // (the touched body's own centre, getWorldCenter: a bridge's plank or a cannonball has its own body, and the
        // prop none (body -1): never read that)
        let lv = &cw.list[ci];
        let (x, y) = if body == lv.body {
            self.ct_center(lv)
        } else {
            let k = lv.planks.iter().chain(lv.shots.iter()).position(|&h| h == body)?;
            let b = self.sim.body(body);
            let (cx, cy) = lv.bcent[k];
            let (c, s) = (crate::jsmath::cos(b.angle), crate::jsmath::sin(b.angle));
            (b.px + c * cx - s * cy, b.py + s * cx + c * cy)
        };
        Some((x, y, lv.fam == Fam::Glass))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    /// a room on a map from server-rs/maps with one person and a bot a side, its brain on (the props block, ct_props_x,
    /// every tick)
    fn room_on(map: &str) -> Room {
        room_on_with(map, false)
    }
    /// room_on without the gate (Room::from_map_unchecked_for_tests), for a test on a map the gate refuses until M6
    fn room_on_unchecked(map: &str) -> Room {
        room_on_with(map, true)
    }
    fn room_on_with(map: &str, unchecked: bool) -> Room {
        let map: Value = serde_json::from_str(&std::fs::read_to_string(format!("{}/maps/{map}", env!("CARGO_MANIFEST_DIR"))).unwrap()).unwrap();
        let mut base: Value = serde_json::from_str(include_str!("../tests/room-base.json")).unwrap();
        base["players"] = json!([{ "name": "A", "team": 1 }]);
        base["fillTo"] = json!(2);
        let mut room = if unchecked { Room::from_map_unchecked_for_tests(&map, &base, &[1]) } else { Room::from_map(&map, &base, &[1]).expect("map engine") };
        room.brain = Some(crate::brain::Link::new());
        assert!(room.players.iter().any(|p| p.bot.is_some()) && room.props_brain_ok());
        room
    }
    /// the person's ball, out of the way of everything else, held still at (x, y)
    fn ball_at(room: &mut Room, x: f64, y: f64) -> i32 {
        let h = room.players.iter().find(|p| p.bot.is_none()).unwrap().h;
        room.sim.set_transform(h, x, y, 0.0);
        room.sim.set_velocity(h, 0.0, 0.0);
        h
    }
    /// ctTouching (the brain's props block) on a prop with no body of its own: a launcher's cannonball and a bridge's
    /// plank each have their own; the middle is that body's (ce.other.getWorldCenter()), never the prop's body -1 (a
    /// room with bots on such a map closed on the panic). A pane broken under a ball: its touch gone at once.
    #[test]
    fn touching_a_cannonball_a_plank_or_a_broken_pane() {
        let r = 0.475;
        // (a cannonball out, against the ball)
        let mut room = room_on_unchecked("shots-ctf.json");
        let lv = room.ct.as_ref().unwrap().list.iter().find(|lv| lv.fam == Fam::Launch).unwrap().clone();
        assert!(lv.body < 0 && !lv.shots.is_empty());
        let shot = lv.shots[0];
        let br = match ctread::body_of(&lv.c) { CtBody::Disc { r, .. } => r, _ => 0.45 };
        let (x, y) = (18.0, 12.0);
        let ball = ball_at(&mut room, x, y);
        room.sim.set_active(shot, true);
        room.sim.set_transform(shot, x + r + br - 0.02, y, 0.0);
        room.sim.set_velocity(shot, 0.0, 0.0);
        room.sim.step();
        let (tx, ty, glass) = room.ct_touching(ball).expect("touching the cannonball");
        let b = room.sim.body(shot);
        assert_eq!((tx, ty, glass), (b.px, b.py, false));
        let id = room.players.iter().find(|p| p.h == ball).unwrap().id;
        let t = room.ct_props_x()["t"].clone();
        assert!(t.as_array().unwrap().iter().any(|e| e[0] == json!(id)), "{t}");
        for _ in 0..30 {
            room.step();
        }
        // (the brain's ticks sent the props block: ct_props_x ran in the room's own step)
        assert!(room.brain.as_ref().unwrap().props_sent.starts_with("{\"c\":"));
        // (a pane: touched, then broken while touched)
        let mut room = room_on_unchecked("shots-ctf.json");
        let lv = room.ct.as_ref().unwrap().list.iter().find(|lv| lv.fam == Fam::Glass).unwrap().clone();
        let ball = ball_at(&mut room, lv.hx + 0.3, lv.hy);
        room.sim.step();
        let (tx, ty, glass) = room.ct_touching(ball).expect("touching the pane");
        assert!(glass && (tx - lv.hx).abs() < 1e-6 && (ty - lv.hy).abs() < 1e-6, "{tx} {ty}");
        room.sim.props.as_mut().unwrap().breaks.push(lv.i);
        room.glass_after();
        assert_eq!(room.ct.as_ref().unwrap().list[lv.i].until, 120);
        assert_eq!(room.ct_touching(ball), None);
        for _ in 0..30 {
            room.step();
        }
        // (a bridge's plank under the ball, on a gravity map: a top-down map's bridge isn't read)
        let mut room = room_on_unchecked("grav-sbg.json");
        let lv = room.ct.as_ref().unwrap().list.iter().find(|lv| lv.fam == Fam::Bridge).unwrap().clone();
        assert!(lv.body < 0 && lv.planks.len() > 2);
        let k = lv.planks.len() / 2;
        let p = lv.planks[k];
        let (pb, (cx, cy)) = (room.sim.body(p).clone(), lv.bcent[k]);
        let (c, s) = (crate::jsmath::cos(pb.angle), crate::jsmath::sin(pb.angle));
        let (wx, wy) = (pb.px + c * cx - s * cy, pb.py + s * cx + c * cy);
        let ball = ball_at(&mut room, wx + s * (r + 0.13), wy - c * (r + 0.13));
        room.sim.step();
        let (tx, ty, _) = room.ct_touching(ball).expect("touching the plank");
        let pb = room.sim.body(p);
        let (c, s) = (crate::jsmath::cos(pb.angle), crate::jsmath::sin(pb.angle));
        assert_eq!((tx, ty), (pb.px + c * cx - s * cy, pb.py + s * cx + c * cy));
        for _ in 0..30 {
            room.step();
        }
    }
    #[test]
    fn crates_read_as_node_reads_them() {
        let def = json!({ "id": "t", "mode": "ctf", "tiles": ["......", "......", "......"], "contraptions": [
            { "id": "a", "kind": "crate", "x": 1.5, "y": 1.5, "angle": -90, "body": { "k": "bar", "w": 1.96, "h": 1.96 }, "mass": 3, "mat": "metal" },
            { "kind": "crate", "x": 9, "y": 1 },
            { "kind": "nope", "x": 1, "y": 1 },
            { "id": "a", "kind": "crate", "x": 2.01, "y": 1, "damp": 0.333, "body": { "k": "what" } }] });
        let l = read_contraptions(&def).unwrap();
        // (sizes in 64ths of a tile: the editor's 1.96 reads as 1.953125 on both rooms)
        assert_eq!(l.len(), 2);
        let w = |c: &Ct| match ctread::body_of(c) { CtBody::Bar { w, .. } => w, _ => 0.0 };
        assert_eq!((l[0].angle, w(&l[0]), l[0].mat, l[0].mass), (270.0, 1.953125, 6, Some(3.0)));
        assert_eq!((l[1].id.as_str(), l[1].x, w(&l[1]), l[1].damp), ("c1", 2.015625, 0.96, Some(0.33)));
        assert!(map_ok(&def));
        let mut d2 = def.clone();
        // (an act named after an Object.prototype key: kept, so the wired motor never turns; a see-saw's tilt as a list)
        d2["contraptions"][1] = json!({ "kind": "spinner", "x": 1, "y": 1, "wire": [1, 1], "act": "constructor" });
        assert!(map_ok(&d2) && read_contraptions(&d2).unwrap()[1].act == Some("constructor"));
        for (tilt, t45) in [(json!([45]), true), (json!(["45"]), true), (json!([[" 0x2d "]]), true), (json!(" 45 "), true), (json!([45, 0]), false), (json!({ "a": 45 }), false), (json!([true]), false), (json!([]), false)] {
            d2["contraptions"][1] = json!({ "kind": "seesaw", "x": 1, "y": 1, "tilt": tilt });
            assert!(map_ok(&d2));
            assert_eq!(read_contraptions(&d2).unwrap()[1].tilt45, t45, "{tilt}");
        }
        // (glass: bars, crosses, discs and arms; a gear isn't played yet)
        d2["contraptions"][1] = json!({ "kind": "glass", "x": 1, "y": 1, "body": { "k": "cross", "w": 2, "h": 0.3, "n": 3 } });
        assert!(map_ok(&d2) && has_glass(&d2));
        d2["contraptions"][1] = json!({ "kind": "glass", "x": 1, "y": 1, "body": { "k": "gear", "r": 1, "n": 8 } });
        assert!(!map_ok(&d2));
        // (every tile and free object with its props, on a map of one floor, rust-gravity-14, and on a multi-layer one)
        let mut d3 = def.clone();
        d3["tiles"] = json!(["..O...", "......", "......"]);
        assert!(map_ok(&d3));
        d3["layers"] = json!([{ "tiles": ["..w...", "......", "......"] }]);
        d3["objects"] = json!([{ "id": "b", "kind": "bumper", "x": 4, "y": 1, "layer": 1 }, { "id": "w", "kind": "water", "x": 2, "y": 1 }]);
        assert!(map_ok(&d3));
        let d4 = json!({ "id": "t", "mode": "ctf", "tiles": ["......"], "objects": [{ "id": "b", "kind": "block", "x": 2, "y": 0.5, "angle": 0, "params": { "mov": 3, "mat": "ice" } }] });
        let l4 = read_contraptions(&d4).unwrap();
        assert_eq!((l4[0].id.as_str(), l4[0].body.clone(), l4[0].mass, l4[0].mat), ("~ob", Some(CtBody::Bar { w: 2.0, h: 1.0, ox: 0.0, oy: 0.0 }), Some(3.0), 5));
        // (planck's polygon mass of a unit box about its centre)
        let (m, cx, cy, i) = poly_mass(&[(0.5, -0.5), (0.5, 0.5), (-0.5, 0.5), (-0.5, -0.5)], 2.0);
        assert_eq!((m, cx.abs() < 1e-15, cy.abs() < 1e-15), (2.0, true, true));
        assert!((i - 2.0 / 6.0).abs() < 1e-12);
        assert!(ctread::near_body(&[Part::Poly(vec![(-0.5, -0.5), (0.5, -0.5), (0.5, 0.5), (-0.5, 0.5)])], 3.0, 3.0, 45.0, 3.9, 3.0, 0.3));
    }
}
